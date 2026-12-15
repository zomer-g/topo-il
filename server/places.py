"""Place search while typing: our own index of OSM places, streets, addresses and trails.

The index is an SQLite file with an FTS5 table (pipeline/14_places_index.py), kept in
object storage at places/<PLACES_NAME> and downloaded to /tmp at startup in a background
thread, like the bike graph; until it is ready search() answers nothing. Locally
PLACES_PATH names the file.

Matching: every word of the query at the start of a word of the name, another name
(English, Arabic, old, our aliases) or the settlement. When that finds little, other
spellings are tried (a vav or yod added or dropped, a few phrases written two ways),
for the main kinds always. Ranking: how well the name matches, the kind (settlement
first, bus stops last), OSM importance and the distance from the map centre.

The query text is never logged or stored here.
"""
import math, os, re, sqlite3, threading, time

NIQQUD = re.compile("[֑-ׇ]")
QUOTES = re.compile("['\"`׳״’‘“”]")
SEPS = re.compile("[-־_.,()–—/]")


def norm(s):
    """As norm() in static/js/placenames.js: no niqqud, quotes or apostrophes, hyphens and dashes as spaces."""
    s = NIQQUD.sub("", s or "")
    s = QUOTES.sub("", s)
    s = SEPS.sub(" ", s)
    return re.sub(r"\s+", " ", s).strip().lower()


KIND_RANK = {"setl": 0, "area": 1, "rail": 2, "trail": 2, "nat": 2, "poi": 3, "street": 4, "addr": 4, "stop": 8}
# kinds that also get the other spellings when the query already finds plenty
MAIN = ("setl", "area", "nat", "trail", "rail")
# phrases people write in more than one way (after norm)
SYN = [["בית חולים", "ביח", "ביהח"], ["בית ספר", "ביס", "ביהס"], ["מרכז רפואי", "המרכז הרפואי"],
       ["אוניברסיטת", "אוניברסיטה"]]
# words that say "a railway station": dropped from the query, which then looks at stations
# a house number, maybe with a letter (12, 9א)
HOUSE = re.compile(r"\d{1,4}[א-ת]?")
RAIL = ["תחנת הרכבת", "תחנת רכבת", "תחנה רכבת", "רכבת"]


def variants(words):
    """Other spellings: synonym phrases, and each word with a vav or yod added or dropped
    (אהל / אוהל, קרית / קריית, נוה / נווה)."""
    q = " ".join(words)
    out = []
    for g in SYN:
        for t in g:
            if (" " + q + " ").find(" " + t + " ") >= 0:
                out += [(" " + q + " ").replace(" " + t + " ", " " + a + " ").strip() for a in g if a != t]
                break
    for i, w in enumerate(words):
        if len(w) < 3 or w.isdigit():
            continue
        forms = set()
        for j in range(1, len(w)):
            forms.add(w[:j] + "ו" + w[j:])
            forms.add(w[:j] + "י" + w[j:])
            if w[j] in "וי":
                forms.add(w[:j] + w[j + 1:])
        out += [" ".join(words[:i] + [f] + words[i + 1:]) for f in sorted(forms)]
    return out


def match_class(n, full, nq, words):
    if n == nq or full == nq:
        return 0
    if n.startswith(nq) or full.startswith(nq):
        return 1
    if all((" " + n).find(" " + w) >= 0 for w in words):
        return 2
    return 3


def _candidates(db, words, kinds=None):
    m = " ".join('"%s"*' % w.replace('"', "") for w in words)
    sql = ("select p.id, p.kind, p.name, p.city, p.lng, p.lat, p.imp, p.alt, p.w, p.s, p.e, p.n "
           "from fts join places p on p.id = fts.rowid where fts match ?")
    args = [m]
    if kinds:
        sql += " and p.kind in (%s)" % ",".join("?" * len(kinds))
        args += list(kinds)
    return db.execute(sql + " limit 3000", args).fetchall()


def search_db(db, q, lng=34.9, lat=31.9, limit=8):
    words = norm(q).split()
    if not words or len(" ".join(words)) < 2:
        return []
    has_num = any(w.isdigit() for w in words)
    scored = {}

    def run(ws, penalty, kinds=None, boost=None, tag=None):
        if not ws:
            return
        nq = " ".join(ws)
        for row in _candidates(db, ws, kinds):
            i, k, name, city, x, y, imp, alt, w, s, e, n_ = row
            nn, c = norm(name), norm(city)
            # the name, the name without the article ("קריית יובל" is "קריית היובל"), the other names
            forms = [nn, " ".join(w[1:] if w.startswith("ה") and len(w) >= 4 else w for w in nn.split())]
            forms += [a for a in (alt or "").split("  ") if a]
            # a street for a house number must carry one of the words in its own name, not only
            # in its town ("רמת גן 5" is not every street of Ramat Gan)
            if tag and not any((" " + f).find(" " + x) >= 0 for f in forms for x in ws):
                continue
            match = min(match_class(f, (f + " " + c).strip(), nq, ws) for f in forms)
            kr = KIND_RANK.get(k, 5) - (3 if k == "addr" and has_num else 0) - (3 if boost and k == boost else 0)
            # another spelling costs less for a settlement or neighbourhood than for a street
            pen = penalty * (0.5 if k in ("setl", "area") else 1)
            dist = math.hypot((x - lng) * 95, (y - lat) * 111)
            # importance weighs as much as about two match classes, so a well-known place that only
            # contains the words ("הר תבור", the fortress "מצדה") comes before streets named the same
            # (docs/mobile-ux-plan.md B5)
            score = (match + pen) * 10 + kr * 2 - min(imp or 0, 0.6) * 40 + dist / 100
            if i not in scored or score < scored[i][0]:
                scored[i] = (score, {"name": name, "kind": k, "city": city or "", "lng": x, "lat": y,
                                     "bbox": [w, s, e, n_] if w is not None else None, **(tag or {})})

    q1 = " ".join(words)
    rail = next((r for r in RAIL if (" " + q1 + " ").find(" " + r + " ") >= 0), None)
    if rail:
        rest = (" " + q1 + " ").replace(" " + rail + " ", " ").split()
        run(rest, 0, ("rail",), "rail")
    run(words, 0)
    # a house number OSM does not know ("מודיעין 9, אשקלון"): the streets named by the other
    # words, carrying the number, so the browser can ask OVER's address register for the house
    # (search.js houseLookup); without that answer the street itself is still a fair hit
    nums = [w for w in words if HOUSE.fullmatch(w)]
    if len(nums) == 1 and len(words) > 1:
        rest = [w for w in words if w != nums[0]]
        # unless OSM already has that very number (not just one starting with it: 91 for 9)
        if not any(v[1]["kind"] == "addr" and v[0] < 25 and norm(v[1]["name"]).split()[-1:] == nums[:1]
                   for v in scored.values()):
            run(rest, 0, ("street",), "street", {"num": nums[0]})
    vs = variants(words)[:40]
    strong = sum(1 for v in scored.values() if v[0] < 25)
    for v in vs:
        run(v.split(), 1, None if strong < limit else MAIN)
    return [v[1] for v in sorted(scored.values(), key=lambda t: t[0])[:limit]]


# ---- the file and its loading ----
_status = {"state": "idle", "error": None}
_lock = threading.Lock()
_path = None
_local = threading.local()


def status():
    return dict(_status)


def load_async():
    threading.Thread(target=_load, daemon=True).start()


def _load():
    global _path
    with _lock:
        if _status["state"] in ("loading", "ready"):
            return
        _status["state"] = "loading"
    try:
        t0 = time.time()
        path = os.environ.get("PLACES_PATH")
        if not path:
            from server.tiles import s3, bucket
            name = os.environ.get("PLACES_NAME", "places-il.sqlite")
            path = "/tmp/" + name
            if not os.path.exists(path):
                s3().download_file(bucket(), "places/" + name, path + ".part")
                os.replace(path + ".part", path)
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        n = db.execute("select count(*) from places").fetchone()[0]
        db.close()
        _path = path
        _status["state"] = "ready"
        print(f"places index ready in {time.time()-t0:.1f}s: {n} rows", flush=True)
    except Exception as e:  # search falls back to Nominatim on Enter
        _status["state"] = "error"
        _status["error"] = repr(e)
        print("places index failed", repr(e), flush=True)


def _db():
    db = getattr(_local, "db", None)
    if db is None:
        db = _local.db = sqlite3.connect(f"file:{_path}?mode=ro", uri=True, check_same_thread=False)
    return db


def search(q, lng=34.9, lat=31.9, limit=8):
    if _status["state"] != "ready":
        return None
    return search_db(_db(), q, lng, lat, limit)
