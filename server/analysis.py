"""The analysis engine: declarative recipes over our own data, no code and no SQL.

One engine for the /analysis page and the MCP server, both behind xhostd's sign-in
(server/xauth.py). A recipe is a list of steps from a fixed set (source, filter, within,
group, join, near, ratio, sort, limit, select); every name in it is checked against the source's
own field list, so nothing a user sends reaches anything but these Python loops.

Sources are small files we already ship (welfare frames, CBS settlements, schools, the Land
Registry inspectors' verdicts), loaded once on first use, a few MB in memory. Fields the
map never shows (phone numbers, party names) are left out here too.
Plan and decisions: docs/analysis-workspace-research.md, section 9.
"""
from collections import OrderedDict
from contextlib import asynccontextmanager, contextmanager
import asyncio, json, math, re, threading, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_IN = 30000       # rows a source may bring
MAX_OUT = 2000       # rows a result may return
MAX_STEPS = 20
MAX_SECONDS = 15.0   # our own steps of one run, checked inside long loops too (security review H1)
MAX_LIST = 500       # values in one in / not_in condition
_clock = threading.local()
MAX_RUNS, MAX_WAIT, WAIT_S = 3, 2, 25           # recipes running at once here; waiting per person; for how long
_running, _waiting, _slots_lock = set(), {}, threading.Lock()


def _tick():
    """Raises when this thread's run is past its time (a long filter, area or nearness step)."""
    end = getattr(_clock, "end", None)
    if end and time.time() > end:
        raise RecipeError("הניתוח ארוך מדי (יותר מ-15 שניות). צמצמו אותו: אזור קטן יותר, פחות ערכים ברשימה או מרחק קטן יותר.")


def _enter(who):
    with _slots_lock:
        if who in _running or len(_running) >= MAX_RUNS:
            return False
        _running.add(who)
        return True


def _leave(who):
    with _slots_lock:
        _running.discard(who)


@asynccontextmanager
async def slot(who):
    """One running recipe per person and a few on the whole server. The wait is on the event loop, not
    in a worker thread, since those also serve the map's tiles. A person
    may have MAX_WAIT runs waiting; more are refused at once."""
    who = str(who)
    if not _enter(who):
        if _waiting.get(who, 0) >= MAX_WAIT:
            raise RecipeError("ניתוח קודם שלכם עוד רץ. נסו שוב בעוד רגע.")
        _waiting[who] = _waiting.get(who, 0) + 1
        try:
            end = time.monotonic() + WAIT_S
            while not _enter(who):
                if time.monotonic() > end:
                    raise RecipeError("ניתוח קודם שלכם עוד רץ. נסו שוב בעוד רגע." if who in _running
                                      else "השרת עסוק בניתוחים אחרים. נסו שוב בעוד רגע.")
                await asyncio.sleep(0.1)
        finally:
            _waiting[who] -= 1
            if not _waiting[who]:
                del _waiting[who]
    try:
        yield
    finally:
        _leave(who)


@contextmanager
def background():
    """The same few places for a run in a thread of its own (the free question's test runs)."""
    me, end = object(), time.monotonic() + 60
    while not _enter(me):
        if time.monotonic() > end:
            raise RecipeError("השרת עסוק בניתוחים אחרים. נסו שוב בעוד רגע.")
        time.sleep(0.1)
    try:
        yield
    finally:
        _leave(me)


class RecipeError(ValueError):
    """A recipe that cannot run, with a Hebrew message for the person."""


class Loading(RecipeError):
    """An OVER table is still being read; the caller should ask again in a few seconds.
    layers: per table {t, title, read, total, done, secs, still}; why: why the copy is needed."""
    def __init__(self, msg, read=0, total=0, layers=None, why=""):
        super().__init__(msg)
        self.read, self.total, self.layers, self.why = read, total, layers or [], why


# ── town names: one spelling for joins ───────────────────────────────────────

def fold(s):
    s = str(s or "")
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub("[\"'׳״`’]", "", s)
    s = re.sub(r"[-־‐-―_/]", " ", s)
    s = s.replace("יי", "י").replace("וו", "ו")
    return " ".join(s.split())


# ── sources ──────────────────────────────────────────────────────────────────

AUD = {"k": "ילדים ונוער", "y": "נוער וצעירים בסיכון", "e": "אזרחים ותיקים",
       "d": "אנשים עם מוגבלות", "f": "משפחה, נשים והתמכרויות"}
STREAM = {"m": "ממלכתי", "d": "ממלכתי דתי", "h": "חרדי", "a": "ערבי", "b": "בדואי", "z": "דרוזי וצרקסי"}
GENDER = {0: "", 1: "גברים / בנים", 2: "נשים / בנות"}


def _num(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return v
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return None


def _load_welfare():
    w = json.loads((ROOT / "static/data/welfare-frames.json").read_text(encoding="utf-8"))
    ix = {c: i for i, c in enumerate(w["cols"])}
    types, own, orgs = w["types"], w["own"], w["orgs"]
    pick = lambda lst, i: lst[i] if isinstance(i, int) and 0 <= i < len(lst) else ""
    rows = []
    for r in w["f"]:
        rows.append({
            "lng": r[ix["lng"]], "lat": r[ix["lat"]], "name": r[ix["name"]],
            "audience": AUD.get(r[ix["a"]], ""), "type": pick(types, r[ix["t"]]),
            "ownership": pick(own, r[ix["o"]]), "org": pick(orgs, r[ix["org"]]),
            "capacity": _num(r[ix["cap"]]), "gender": GENDER.get(r[ix["g"]], ""),
            "town": r[ix["city"]], "authority": r[ix["auth"]], "approx": bool(r[ix["ap"]]),
        })
    return rows, {"date": w.get("date")}


def _load_settlements():
    s = json.loads((ROOT / "static/data/settlements.json").read_text(encoding="utf-8"))
    rows = [{"town": r[0], "town_en": r[1], "lng": r[2] / 1e5, "lat": r[3] / 1e5, "population": r[4]} for r in s["n"]]
    return rows, {}


def _load_authorities():
    """Local authorities with their own population (pipeline/25_authorities.py): the CBS settlements
    inside each authority's boundary, summed, keyed by the Interior Ministry code. A regional council
    joined to "settlements" by name got the population of a village of the same name (גזר 400)."""
    a = json.loads((ROOT / "static/data/authorities.json").read_text(encoding="utf-8"))
    ix = {c: i for i, c in enumerate(a["cols"])}
    rows = [{"authority": r[ix["name"]], "authority_en": r[ix["eng"]], "kind": r[ix["kind"]],
             "district": r[ix["district"]], "code": r[ix["code"]], "population": r[ix["population"]] or None,
             "settlements": r[ix["settlements"]], "lng": r[ix["lng"]], "lat": r[ix["lat"]]} for r in a["a"]]
    for r in rows:                                  # other sources' spellings (the welfare register's)
        if r["authority"] in AUTH_AKA:
            r["_aka"] = AUTH_AKA[r["authority"]]
    return rows, {}


AUTH_AKA = {"רמת נגב": ["רמת הנגב"], "חוף הכרמל": ["חוף הכרמל-עתלית"], "שבלי - אום אל רנם": ["שבלי - אום אל-גנם"],
            "רג'ר": ["ע'ג'ר", "ע'ג'ר"]}


def _load_schools():
    g = json.loads((ROOT / "plugins/data/shkifut-schools.geojson").read_text(encoding="utf-8"))
    rows = []
    for f in g["features"]:
        p, c = f["properties"], f["geometry"]["coordinates"]
        rows.append({
            "lng": c[0], "lat": c[1], "name": p.get("name"), "stream": STREAM.get(p.get("s"), ""),
            "authority": p.get("auth"), "stage": p.get("stage"), "legal": p.get("legal"),
            "pupils": _num(p.get("n")), "classes": _num(p.get("cls")), "class_size": _num(p.get("avg")),
            "cost": _num(p.get("cost")), "tipuach": p.get("tip") or "",
        })
    return rows, {}


def _load_verdicts():
    g = json.loads((ROOT / "plugins/data/tabu-verdicts.geojson").read_text(encoding="utf-8"))
    rows = []
    for f in g["features"]:
        p, c = f["properties"], f["geometry"]["coordinates"]
        rows.append({"lng": c[0], "lat": c[1], "kind": p.get("type"), "year": _num(p.get("year")),
                     "date": p.get("date"), "town": p.get("city"), "office": p.get("office"),
                     "subject": p.get("subject"), "placed": {"p": "גוש וחלקה", "a": "כתובת", "g": "מרכז הגוש"}.get(p.get("how"), "")})
    return rows, {}


_crime_doc = None


def _crime():
    """static/data/crime.json (pipeline/26_crime.py), read once for both crime sources."""
    global _crime_doc
    if _crime_doc is None:
        _crime_doc = json.loads((ROOT / "static/data/crime.json").read_text(encoding="utf-8"))
    return _crime_doc


def _crime_place(d, i, cache):
    if i not in cache:
        name, town, tcode, auth, acode, kind, lng, lat = d["p"][i]
        cache[i] = {"place": name, "town": town, "town_code": tcode, "authority": auth,
                    "auth_code": acode, "place_kind": kind, "lng": lng, "lat": lat}
    return cache[i]


def _crime_types(d):
    gc = d.get("gc") or [""] * len(d["g"])
    return [{"type": t[0], "type_code": t[2] if len(t) > 2 else "", "group": d["g"][t[1]], "group_code": gc[t[1]]} for t in d["t"]]


def _load_crime():
    """Police cases per year, place and offence type: a town (its CBS name, so a join to
    settlements on town is exact), or the villages of a regional council together (place
    "יישובי <council>", town empty), each with its authority and code for a join to authorities."""
    d, pc = _crime(), {}
    types = _crime_types(d)
    rows = []
    for year, p, t, n in d["y"]:
        r = dict(_crime_place(d, p, pc))
        r["year"], r["cases"] = year, n
        r.update(types[t])
        rows.append(r)
    return rows, {}


def _load_crime_areas():
    """The latest year's police cases per CBS statistical area and offence type (drawn at the town)."""
    d, pc = _crime(), {}
    types = _crime_types(d)
    rows = []
    for a, t, n in d["a"]:
        r = _crime_area(d, a, pc)
        r["cases"] = n
        r.update(types[t])
        rows.append(r)
    return rows, {}


def _crime_area(d, a, pc):
    name, code, p = d["ar"][a][:3]
    r = dict(_crime_place(d, p, pc))
    if len(d["ar"][a]) > 4 and d["ar"][a][3] is not None:      # the 2011 area's middle, else the town
        r["lng"], r["lat"] = d["ar"][a][3], d["ar"][a][4]
    r["area"], r["area_code"], r["year"] = name, code, d["areas_year"]
    return r


ALL_OFFENCES = "כל העבירות"


def _crime_group(d, g):
    if g < 0:
        return {"group": ALL_OFFENCES, "group_code": ""}
    gc = d.get("gc") or [""] * len(d["g"])
    return {"group": d["g"][g], "group_code": gc[g]}


def _load_crime_groups():
    """Distinct cases per year, place and offence group, and ALL_OFFENCES for any offence: summing
    the types of crime counts a case once per type (6% to 35% too many within a group)."""
    d, pc = _crime(), {}
    rows = []
    for year, p, g, n in d.get("yg") or []:
        r = dict(_crime_place(d, p, pc))
        r["year"], r["cases"] = year, n
        r.update(_crime_group(d, g))
        rows.append(r)
    return rows, {}


def _load_crime_area_groups():
    d, pc = _crime(), {}
    rows = []
    for a, g, n in d.get("ag") or []:
        r = _crime_area(d, a, pc)
        r["cases"] = n
        r.update(_crime_group(d, g))
        rows.append(r)
    return rows, {}


def _load_crime_series():
    """Cases per year since 2010, by settlement or regional council and offence group, with that year's
    residents (static/data/crime/places.json, pipeline/34_crime_build.py): the figures of the map tool."""
    d = json.loads((ROOT / "static/data/crime/places.json").read_text(encoding="utf-8"))
    known = {p[2]: p for p in _crime()["p"] if p[2]}
    rows, w = [], d["w"]
    for code, name, kind, _, lng, lat, pop, n, _, _ in d["p"]:
        k = known.get(code)
        base = {"place": k[1] if k else name, "town": (k[1] if k else name) if kind == "t" else "",
                "town_code": code if kind == "t" else "", "authority": k[3] if k else name.replace("מועצה אזורית ", ""),
                "place_kind": "מועצה אזורית" if kind == "c" else "יישוב", "lng": lng, "lat": lat}
        people = next((v for v in pop if v is not None), None)     # 2010 takes 2011, the first published
        for i, year in enumerate(d["years"]):
            if i < len(pop) and pop[i] is not None:
                people = pop[i]
            for g in range(w):
                v = n[i * w + g]
                if v is not None:
                    rows.append({**base, "year": year, "group": d["g"][g - 1] if g else ALL_OFFENCES, "cases": v, "population": people})
    return rows, {}


def _load_stat_areas():
    """CBS 2011 statistical areas with their 2022 population (pipeline/26_crime.py --areas): the
    division the police use, so crime_areas joins it on area_code."""
    a = json.loads((ROOT / "static/data/stat-areas-2011.json").read_text(encoding="utf-8"))
    ix = {c: i for i, c in enumerate(a["cols"])}
    return [{"area_code": r[ix["code"]], "town": r[ix["town"]], "stat": r[ix["stat"]], "population": r[ix["population"]],
             "function": r[ix["function"]], "lng": r[ix["lng"]], "lat": r[ix["lat"]]} for r in a["a"]], {}


def _load_stat_areas_2022():
    """CBS 2022 statistical areas with their 2024 population (pipeline/28_stat_areas.py)."""
    a = json.loads((ROOT / "static/data/stat-areas-2022.json").read_text(encoding="utf-8"))
    return [dict(zip(a["cols"], r)) for r in a["a"]], {}


def _load_stat_area_xwalk():
    """The CBS crosswalk from the 2011 to the 2022 statistical areas (pipeline/28_stat_areas.py):
    one row per pair of areas sharing ground; `moves` is true when the 2011 area's counts move to
    2022 exactly (change 1, 2, 7, 9), false when the area was split."""
    a = json.loads((ROOT / "static/data/stat-area-xwalk.json").read_text(encoding="utf-8"))
    rows = [dict(zip(a["cols"], r)) for r in a["x"]]
    for r in rows:
        r["moves"] = r["change_code"] in (1, 2, 7, 9)
    return rows, {}


T, N, B = "text", "number", "bool"
_CRIME_PLACE = {"place": (T, "מקום"), "town": (T, "יישוב"), "town_code": (T, "סמל יישוב"),
                "authority": (T, "רשות"), "auth_code": (T, "סמל רשות"), "place_kind": (T, "סוג מקום"),
                "group": (T, "קבוצת עבירות"), "group_code": (T, "סמל קבוצת עבירות"),
                "type": (T, "סוג עבירה"), "type_code": (T, "סמל סוג עבירה"),
                "cases": (N, "תיקים")}
SOURCES = {
    "welfare": {
        "label": "מסגרות רווחה בפיקוח משרד הרווחה", "load": _load_welfare,
        "credit": "משרד הרווחה, data.gov.il, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"name": (T, "שם המסגרת"), "audience": (T, "קהל"), "type": (T, "סוג מסגרת"),
                   "ownership": (T, "בעלות"), "org": (T, "ארגון מפעיל"), "capacity": (N, "מקומות"),
                   "gender": (T, "מגדר"), "town": (T, "יישוב"), "authority": (T, "רשות"),
                   "approx": (B, "מיקום משוער")},
    },
    "settlements": {
        "label": "יישובים ואוכלוסייה (הלמ\"ס 2024)", "load": _load_settlements,
        "credit": "הלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"town": (T, "יישוב"), "town_en": (T, "שם באנגלית"), "population": (N, "אוכלוסייה")},
    },
    "authorities": {
        "label": "רשויות מקומיות ואוכלוסייה (גבולות משרד הפנים, אוכלוסיית הלמ\"ס)", "load": _load_authorities,
        "credit": "משרד הפנים (גבולות רשויות, GovMap) והלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"authority": (T, "רשות"), "authority_en": (T, "שם הרשות באנגלית"), "kind": (T, "סוג רשות"),
                   "district": (T, "מחוז"), "code": (T, "סמל רשות"), "population": (N, "אוכלוסייה"),
                   "settlements": (N, "יישובים ברשות")},
    },
    "schools": {
        "label": "בתי ספר (שקיפות בחינוך, שנה אחרונה)", "load": _load_schools,
        "credit": "משרד החינוך, שקיפות בחינוך, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"name": (T, "שם בית הספר"), "stream": (T, "זרם או מגזר"), "authority": (T, "רשות"),
                   "stage": (T, "שלב חינוך"), "legal": (T, "מעמד משפטי"), "pupils": (N, "תלמידים"),
                   "classes": (N, "כיתות"), "class_size": (N, "תלמידים בכיתה"), "cost": (N, "עלות לתלמיד (ש\"ח)"),
                   "tipuach": (T, "מדד טיפוח")},
    },
    "verdicts": {
        "label": "פסקי דין של המפקחים על רישום מקרקעין", "load": _load_verdicts,
        "credit": "רשות רישום והסדר זכויות מקרקעין, gov.il, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"kind": (T, "סוג"), "year": (N, "שנה"), "date": (T, "תאריך"), "town": (T, "יישוב"),
                   "office": (T, "לשכה"), "subject": (T, "נושא"), "placed": (T, "איך מוקם")},
    },
    "crime": {
        "label": "תיקי פשיעה של המשטרה לפי שנה, יישוב וסוג עבירה (2021 עד ספטמבר 2026)", "load": _load_crime,
        "credit": "משטרת ישראל, נתוני פשיעה, data.gov.il", "licence": "gov.il", "max_in": 120000,
        "fields": {"year": (N, "שנה"), **_CRIME_PLACE},
    },
    "crime_series": {
        "label": "תיקי פשיעה של המשטרה לאורך השנים, לפי יישוב או מועצה וקבוצת עבירות, עם תושבים (2010 עד ספטמבר 2026)", "load": _load_crime_series,
        "credit": "משטרת ישראל: תשובות לבקשות חופש מידע (2010 עד 2020) וקובצי data.gov.il (מ-2021), דרך גרסאות לעם; אוכלוסייה: הלמ\"ס", "licence": "gov.il", "max_in": 120000,
        "fields": {"year": (N, "שנה"), "place": (T, "מקום"), "town": (T, "יישוב"), "town_code": (T, "סמל יישוב"), "authority": (T, "רשות"),
                   "place_kind": (T, "סוג מקום"), "group": (T, "קבוצת עבירות"), "cases": (N, "תיקים"), "population": (N, "תושבים באותה שנה")},
    },
    "crime_areas": {
        "label": "תיקי פשיעה של המשטרה לפי אזור סטטיסטי וסוג עבירה (2025)", "load": _load_crime_areas,
        "credit": "משטרת ישראל, נתוני פשיעה, data.gov.il, דרך גרסאות לעם", "licence": "gov.il", "max_in": 120000,
        "fields": {"area": (T, "אזור סטטיסטי"), "area_code": (T, "סמל אזור סטטיסטי (הלמ\"ס 2011)"), "year": (N, "שנה"), **_CRIME_PLACE},
    },
    "crime_groups": {
        "label": "תיקי פשיעה של המשטרה לפי שנה, יישוב וקבוצת עבירות (2021 עד ספטמבר 2026, תיק נספר פעם אחת)", "load": _load_crime_groups,
        "credit": "משטרת ישראל, נתוני פשיעה, data.gov.il, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"year": (N, "שנה"), **{k: v for k, v in _CRIME_PLACE.items() if k not in ("type", "type_code")}},
    },
    "crime_area_groups": {
        "label": "תיקי פשיעה של המשטרה לפי אזור סטטיסטי וקבוצת עבירות (2025, תיק נספר פעם אחת)", "load": _load_crime_area_groups,
        "credit": "משטרת ישראל, נתוני פשיעה, data.gov.il, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"area": (T, "אזור סטטיסטי"), "area_code": (T, "סמל אזור סטטיסטי (הלמ\"ס 2011)"), "year": (N, "שנה"),
                   **{k: v for k, v in _CRIME_PLACE.items() if k not in ("type", "type_code")}},
    },
    "stat_areas": {
        "label": "אזורים סטטיסטיים 2011 ואוכלוסייתם (הלמ\"ס, 2022)", "load": _load_stat_areas,
        "credit": "הלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"area_code": (T, "סמל אזור סטטיסטי (הלמ\"ס 2011)"), "town": (T, "יישוב"), "stat": (T, "מספר האזור ביישוב"),
                   "population": (N, "אוכלוסייה (2022)"), "function": (T, "תפקוד עיקרי")},
    },
    "stat_areas_2022": {
        "label": "אזורים סטטיסטיים 2022 ואוכלוסייתם (הלמ\"ס, 2024)", "load": _load_stat_areas_2022,
        "credit": "הלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"area_code_2022": (T, "סמל אזור סטטיסטי (הלמ\"ס 2022)"), "town_code": (T, "סמל יישוב"), "town": (T, "יישוב"),
                   "stat": (T, "מספר האזור ביישוב"), "population": (N, "אוכלוסייה (2024)"), "function": (T, "תפקוד עיקרי"),
                   "religion": (T, "דת היישוב")},
    },
    "stat_area_xwalk": {
        "label": "מפתח מעבר מאזורים סטטיסטיים 2011 ל-2022 (הלמ\"ס)", "load": _load_stat_area_xwalk,
        "credit": "הלשכה המרכזית לסטטיסטיקה, דרך גרסאות לעם", "licence": "gov.il",
        "fields": {"area_code": (T, "סמל אזור סטטיסטי (הלמ\"ס 2011)"), "area_code_2022": (T, "סמל אזור סטטיסטי (הלמ\"ס 2022)"),
                   "town_code": (T, "סמל יישוב (2011)"), "town": (T, "יישוב (2011)"), "town_code_2022": (T, "סמל יישוב (2022)"),
                   "town_2022": (T, "יישוב (2022)"), "change_code": (N, "סוג השינוי (קוד)"), "change": (T, "סוג השינוי"),
                   "moves": (B, "עובר במדויק ל-2022 (לא פוצל)")},
    },
}

_cache, _lock = {}, threading.Lock()


def _over(sid):
    """(rows, source dict) for "over:<table>", through server/overtab.py."""
    from . import overtab
    try:
        return overtab.table(sid[5:])
    except overtab.Loading as e:
        raise Loading(str(e), e.read, e.total, e.layers)
    except overtab.OverError as e:
        raise RecipeError(str(e))


def source_def(sid):
    """A source's label, credit, licence and fields. For an OVER layer, from its geo-info only
    (real column names and OVER's types), without reading the layer."""
    if isinstance(sid, str) and sid.startswith("over:"):
        from . import overtab
        try:
            d = overtab.describe(sid[5:])
        except overtab.OverError as e:
            raise RecipeError(str(e))
        return {"label": d["label"], "credit": d["credit"], "licence": d["licence"],
                "fields": {f["id"]: (N if f["type"] == "number" else T, f["label"]) for f in d["fields"]}}
    if sid not in SOURCES:
        raise RecipeError(f"אין מקור בשם {sid}")
    return SOURCES[sid]


def source_rows(sid):
    if isinstance(sid, str) and sid.startswith("over:"):
        return _over(sid)[0], {}
    if sid not in SOURCES:
        raise RecipeError(f"אין מקור בשם {sid}")
    with _lock:
        if sid not in _cache:
            rows, meta = SOURCES[sid]["load"]()
            _cache[sid] = (rows[:SOURCES[sid].get("max_in", MAX_IN)], meta)
        return _cache[sid]


def describe_sources():
    out = []
    for sid, s in SOURCES.items():
        out.append({"id": sid, "label": s["label"], "credit": s["credit"], "licence": s["licence"],
                    "fields": [{"id": k, "type": t, "label": l} for k, (t, l) in s["fields"].items()]})
    return out


# ── steps ────────────────────────────────────────────────────────────────────

OPS = {"=", "!=", "in", "not_in", ">", ">=", "<", "<=", "contains", "empty", "not_empty"}
AGGS = {"count", "sum", "avg", "median", "min", "max", "distinct"}
_NAME = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


def _name(x, what):
    if not isinstance(x, str) or not _NAME.match(x):
        raise RecipeError(f"{what}: שם לא תקין")
    return x


class _Vals:
    """The values of an in / not_in condition, folded once (not once per row)."""
    __slots__ = ("raw", "folded")

    def __init__(self, val):
        vals = val if isinstance(val, list) else [val]
        if len(vals) > MAX_LIST:
            raise RecipeError(f"תנאי in: עד {MAX_LIST} ערכים")
        self.raw = {x for x in vals if isinstance(x, (str, int, float, bool)) or x is None}
        self.folded = {fold(x) for x in vals if isinstance(x, str)}


def _prep(op, val):
    return _Vals(val) if op in ("in", "not_in") else val


def _test(v, op, val):
    if op == "empty":
        return v is None or v == ""
    if op == "not_empty":
        return not (v is None or v == "")
    if op in ("in", "not_in"):
        vs = val if isinstance(val, _Vals) else _Vals(val)
        try:
            hit = v in vs.raw
        except TypeError:
            hit = False
        hit = hit or (isinstance(v, str) and fold(v) in vs.folded)
        return hit if op == "in" else not hit
    if op == "contains":
        return isinstance(v, str) and str(val) in v
    if op in ("=", "!="):
        eq = v == val or (isinstance(v, str) and isinstance(val, str) and fold(v) == fold(val))
        return eq if op == "=" else not eq
    a, b = _num(v), _num(val)
    if a is None or b is None:
        return False
    return {">": a > b, ">=": a >= b, "<": a < b, "<=": a <= b}[op]


def _inside(x, y, ring):
    c = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi:
            c = not c
        j = i
    return c


def _area(step):
    """within: bbox [w, s, e, n] or polygon [[lng, lat], ...] (one ring, up to 2,000 points)."""
    if "bbox" in step:
        b = step["bbox"]
        if not (isinstance(b, list) and len(b) == 4 and all(isinstance(v, (int, float)) for v in b)):
            raise RecipeError("within: bbox הוא [מערב, דרום, מזרח, צפון]")
        return lambda r: b[0] <= r["lng"] <= b[2] and b[1] <= r["lat"] <= b[3]
    ring = step.get("polygon")
    if not (isinstance(ring, list) and 3 <= len(ring) <= 2000 and all(isinstance(p, list) and len(p) == 2 for p in ring)):
        raise RecipeError("within: polygon הוא רשימה של 3 עד 2,000 נקודות [lng, lat]")
    ring = [(float(p[0]), float(p[1])) for p in ring]
    return lambda r: r.get("lng") is not None and _inside(r["lng"], r["lat"], ring)


def _agg(fn, vals):
    if fn == "count":
        return len(vals)
    xs = [v for v in (_num(v) for v in vals) if v is not None]
    if fn == "distinct":
        return len({v for v in vals if v not in (None, "")})
    if not xs:
        return None
    if fn == "sum":
        return sum(xs)
    if fn == "avg":
        return sum(xs) / len(xs)
    if fn == "min":
        return min(xs)
    if fn == "max":
        return max(xs)
    xs.sort()
    m = len(xs) // 2
    return xs[m] if len(xs) % 2 else (xs[m - 1] + xs[m]) / 2


def _jkey(v):
    """A join key: names folded; a code is the same key as a number, as text or with leading zeros
    (an authority's 0944 from one layer and 944 or 944.0 from another)."""
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return str(int(v)) if float(v).is_integer() else str(v)
    t = fold(v)
    if re.fullmatch(r"\d+(\.0+)?", t):
        return str(int(float(t)))
    return t


class Table:
    def __init__(self, rows, fields, credits):
        self.rows, self.fields, self.credits = rows, fields, credits   # fields: id -> (type, label)

    def need(self, f, what):
        # field names come from the sources (OVER's are real column names, Hebrew too); only
        # names a recipe makes up (as, prefix) go through _name
        if not isinstance(f, str) or not 0 < len(f) <= 100:
            raise RecipeError(f"{what}: שם שדה לא תקין")
        if f not in self.fields:
            raise RecipeError(f"{what}: אין שדה {f}. יש: {', '.join(self.fields)}")
        return f


def _source(step):
    sid = step.get("from")
    rows, _ = source_rows(sid)
    s = _over(sid)[1] if isinstance(sid, str) and sid.startswith("over:") else source_def(sid)
    fields = dict(s["fields"])
    fields["lng"], fields["lat"] = (N, "קו אורך"), (N, "קו רוחב")
    return Table([dict(r) for r in rows], fields, [s["credit"]])


STEP_OPS = {"source", "filter", "within", "group", "join", "join_within", "near", "ratio", "sort", "limit", "select"}
_isover = lambda x: isinstance(x, str) and x.startswith("over:")


def _tidy(out, steps):
    """The rows of the last group step whose key is empty (no town, no authority) are not a group:
    they are left out and named in the note, instead of heading the result ("SETL_NAME: null, 25")."""
    groups = [st for st in steps if isinstance(st, dict) and st.get("op") == "group"]
    if not groups or not out.get("rows"):
        return out
    by = groups[-1].get("by") or []
    by = [by] if isinstance(by, str) else by
    cols = {c["id"]: c["label"] for c in out.get("columns") or []}
    if not by or any(f not in cols for f in by):
        return out
    empty = lambda r: all(r.get(f) in (None, "") or (isinstance(r.get(f), str) and not r[f].strip()) for f in by)
    gone = [r for r in out["rows"] if empty(r)]
    if not gone:
        return out
    out["rows"] = [r for r in out["rows"] if not empty(r)]
    if out.get("geo"):
        out["geo"]["features"] = [f for f in out["geo"].get("features") or [] if not empty(f.get("properties") or {})]
    out["n"] = max(0, (out.get("n") or 0) - len(gone))
    what = " / ".join(cols[f] for f in by)
    note = f"קבוצה בלי {what} (שורות שאין בהן ערך בשדה הזה) הושמטה מהתוצאה"
    out["note"] = "; ".join(x for x in (out.get("note"), note) if x)
    out["dropped_empty"] = len(gone)
    return out


def _run_over(recipe):
    """A recipe on an OVER layer runs on OVER's PostGIS (stage 2b, server/overtab.py run_remote).
    None when that is not possible here (no key, no scope, or our own datasets in the recipe)."""
    from . import overtab
    steps = recipe["steps"]
    if not _isover(steps[0].get("from")):
        return None
    if any(st.get("op") in ("join", "near") and not _isover(st.get("from")) for st in steps):
        return None                                   # our datasets are not in OVER
    for st in steps:                                  # never send a layer we may not copy
        if st.get("op") in ("source", "join", "join_within", "near"):
            try:
                overtab.meta(str(st.get("from"))[5:] if _isover(st.get("from")) else str(st.get("from")))
            except overtab.OverError as e:
                raise RecipeError(str(e))
    if not overtab.remote_ok():
        return None
    if not {st.get("op") for st in steps} <= overtab.remote_steps():
        return None                                   # a step OVER does not run yet (near): here
    if (any(st.get("op") == "near" for st in steps) and not overtab.near_area_edge()
            and overtab.is_area(str(steps[0]["from"])[5:])):
        return None                                   # OVER measures areas from the middle: here
    try:
        out = overtab.run_remote(recipe)
    except overtab.Unavailable:
        return None
    except overtab.RemoteBusy as e:
        raise Loading(str(e))
    except overtab.OverError as e:
        raise RecipeError(str(e))
    rows = out.get("rows") or []
    out["rows"] = rows[:MAX_OUT]
    out.setdefault("columns", [])
    out.setdefault("credits", [])
    out.setdefault("n", len(rows))
    out.setdefault("truncated", len(rows) > MAX_OUT)
    if out["truncated"]:
        out.setdefault("pick", "first")   # in the order OVER answered
    return out


NEAR_MODES = {"count", "nearest", "none", "any"}
NEAR_MAX = {"count": 10000, "none": 10000, "any": 10000, "nearest": 50000}
_KX, _KY = 111320.0 * math.cos(math.radians(31.5)), 110574.0     # metres per degree around Israel


def _metres(lng1, lat1, lng2, lat2):
    """Haversine distance in metres."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 12742000.0 * math.asin(min(1.0, math.sqrt(a)))


def _rings(g):
    """The rings of a Polygon / MultiPolygon as flat (metre) numpy arrays, grouped by part."""
    import numpy as np
    parts = g["coordinates"] if g.get("type") == "MultiPolygon" else [g["coordinates"]]
    return [[np.array([(x * _KX, y * _KY) for x, y in ring], dtype=float) for ring in part if len(ring) >= 3]
            for part in parts]


def _area_dist(parts, px, py):
    """Metres from each point (flat x, y arrays) to an area: 0 inside it (holes count as outside),
    else the distance to its nearest edge. The flat projection is within ~3% in Israel."""
    import numpy as np
    best = np.full(px.shape, np.inf)
    inside = np.zeros(px.shape, dtype=bool)
    for part in parts:
        if not part:
            continue
        inn = np.zeros(px.shape, dtype=bool)
        for ring in part:                                  # even-odd: an outer ring and its holes
            a, b = ring, np.roll(ring, -1, axis=0)
            ax, ay, bx, by = a[:, 0][:, None], a[:, 1][:, None], b[:, 0][:, None], b[:, 1][:, None]
            cross = ((ay > py) != (by > py)) & (px < (bx - ax) * (py - ay) / np.where(by == ay, 1e-12, by - ay) + ax)
            inn ^= (cross.sum(axis=0) % 2).astype(bool)
            dx, dy = bx - ax, by - ay
            ll = dx * dx + dy * dy
            t = np.clip(((px - ax) * dx + (py - ay) * dy) / np.where(ll == 0, 1, ll), 0, 1)
            d = np.hypot(px - (ax + t * dx), py - (ay + t * dy)).min(axis=0)
            best = np.minimum(best, d)
        inside |= inn
    return np.where(inside, 0.0, best)


def _near(tb, st, i, same=False):
    """near: for every row, the points of another source within `within` metres.
    mode count: how many (and `sum` of a field of theirs); nearest: the distance to the nearest
    (up to `within`, and `take` a field of it); none / any: keep only rows with none / some.
    A k-d tree on a flat projection finds candidates; the haversine distance decides."""
    from scipy.spatial import cKDTree
    if "lng" not in tb.fields:
        raise RecipeError(f"שלב {i}: לטבלה הזו אין מיקום")
    mode = st.get("mode", "count")
    if mode not in NEAR_MODES:
        raise RecipeError(f"שלב {i}: mode הוא count, nearest, none או any")
    r = _num(st.get("within"))
    if r is None or not 1 <= r <= NEAR_MAX[mode]:
        raise RecipeError(f"שלב {i}: within הוא מרחק במטרים, 1 עד {NEAR_MAX[mode]:,}")
    other = _source({"from": st.get("from")})
    conds = st.get("where") or []
    if not isinstance(conds, list):
        raise RecipeError(f"שלב {i}: where הוא [[שדה, פעולה, ערך], ...]")
    cs = []
    for c in conds:
        if not (isinstance(c, list) and 2 <= len(c) <= 3) or c[1] not in OPS:
            raise RecipeError(f"שלב {i}: תנאי לא תקין")
        cs.append((other.need(c[0], f"שלב {i} (where)"), c[1], _prep(c[1], c[2] if len(c) > 2 else None)))
    pts = []
    for n, o in enumerate(other.rows):
        if not n % 2000:
            _tick()
        if o.get("lng") is not None and all(_test(o.get(f), op, v) for f, op, v in cs):
            pts.append(o)
    sum_f = other.need(st["sum"], f"שלב {i} (sum)") if mode == "count" and st.get("sum") else None
    take = other.need(st["take"], f"שלב {i} (take)") if mode == "nearest" and st.get("take") else None
    as_ = _name(st.get("as") or ("near_m" if mode == "nearest" else "near_n"), f"שלב {i} (as)")
    what = st.get("label") if isinstance(st.get("label"), str) and len(st["label"]) <= 60 else None
    src_label = source_def(st.get("from"))["label"] if not _isover(st.get("from")) else _over(st["from"])[1]["label"]
    import numpy as np
    tree = cKDTree([(o["lng"] * _KX, o["lat"] * _KY) for o in pts]) if pts else None
    pad = 1.04                                     # the flat projection is off by up to ~3% in Israel
    keep = []
    # a point row's candidates are measured with numpy in one call, not one by one in Python:
    # a layer measured against itself at 10 km took minutes (it now stops at the time limit)
    P_lng = np.radians([o["lng"] for o in pts]) if pts else None
    P_lat = np.radians([o["lat"] for o in pts]) if pts else None
    P_sum = (np.array([v if v is not None else 0.0 for v in (_num(o.get(sum_f)) for o in pts)], dtype=float)
             if pts and sum_f else None)

    def metres(row, ix):
        """Haversine metres from the row to the points ix (a numpy index array)."""
        p1, l1 = math.radians(row["lat"]), math.radians(row["lng"])
        p2, l2 = P_lat[ix], P_lng[ix]
        a = np.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * np.cos(p2) * np.sin((l2 - l1) / 2) ** 2
        return 12742000.0 * np.arcsin(np.minimum(1.0, np.sqrt(a)))

    def mine(row, o):                              # the row itself, when a source meets itself
        return same and o.get("lng") == row.get("lng") and o.get("lat") == row.get("lat") and all(row.get(k) == v for k, v in o.items())
    def area_hits(row):
        """An area row (an OVER polygon layer keeps its outline in _g) is measured from its
        edge, not its middle: a point inside it is 0 m away."""
        import numpy as np
        parts = _rings(row["_g"])
        allp = np.concatenate([r for part in parts for r in part]) if parts and any(parts) else None
        if allp is None:
            return None
        lo, hi = allp.min(axis=0), allp.max(axis=0)
        c, half = (lo + hi) / 2, float(np.hypot(*(hi - lo)) / 2)
        reach = r if mode != "nearest" else min(r, 2000.0)
        ix = set(tree.query_ball_point(tuple(c), half + reach * pad))
        if mode == "nearest":                              # far ones: the nearest to the middle
            k = min(16, len(pts))
            _, near_ix = tree.query(tuple(c), k=k)
            ix |= {int(j) for j in np.atleast_1d(near_ix) if j < len(pts)}
        ix = [j for j in ix if not mine(row, pts[j])]
        if not ix:
            return []
        px = np.array([pts[j]["lng"] * _KX for j in ix]); py = np.array([pts[j]["lat"] * _KY for j in ix])
        ds = _area_dist(parts, px, py)
        out = [(float(d), pts[j]) for d, j in zip(ds, ix) if d <= r]
        out.sort(key=lambda h: h[0])
        return out if mode == "nearest" else [o for _, o in out]

    for n, row in enumerate(tb.rows):
        if not n % 20:
            _tick()
        if row.get("lng") is None and not row.get("_g"):
            hits = []
        elif tree is None:
            hits = []
        elif isinstance(row.get("_g"), dict) and (hs := area_hits(row)) is not None:
            hits = hs
        elif row.get("lng") is None:
            hits = []
        elif mode == "nearest":
            k = min(9 if same else 8, len(pts))
            ds, ix = tree.query((row["lng"] * _KX, row["lat"] * _KY), k=k, distance_upper_bound=r * pad)
            ix = [ix] if k == 1 else ix
            hits = [(d, pts[j]) for j in ix if j < len(pts) and not mine(row, pts[j])
                    for d in [_metres(row["lng"], row["lat"], pts[j]["lng"], pts[j]["lat"])] if d <= r]
            hits.sort(key=lambda h: h[0])
        else:
            ix = np.asarray(tree.query_ball_point((row["lng"] * _KX, row["lat"] * _KY), r * pad), dtype=int)
            d = metres(row, ix) if len(ix) else np.zeros(0)
            ok = d <= r
            if same:
                for q in np.flatnonzero(ok & (d < 0.5)):   # the row itself (and identical twins) sit at 0 m
                    if mine(row, pts[ix[q]]):
                        ok[q] = False
            n_hit = int(ok.sum())
            hits = n_hit                                    # only its truth is read below
            if mode == "count":
                row[as_] = n_hit
                if sum_f:
                    sm = float(P_sum[ix[ok]].sum()) if n_hit else 0
                    row[as_ + "_sum"] = int(sm) if float(sm).is_integer() else sm
                continue
        if mode == "none":
            if not hits:
                keep.append(row)
        elif mode == "any":
            if hits:
                keep.append(row)
        elif mode == "count":
            row[as_] = len(hits)
            if sum_f:
                row[as_ + "_sum"] = sum(v for v in (_num(h.get(sum_f)) for h in hits) if v is not None)
        else:
            row[as_] = round(hits[0][0]) if hits else None
            if take:
                row[as_ + "_v"] = hits[0][1].get(take) if hits else None
    dist = f"{r / 1000:g} ק\"מ" if r >= 1000 else f"{int(r)} מ'"
    if mode in ("none", "any"):
        tb.rows = keep
    elif mode == "count":
        tb.fields[as_] = (N, what or f"{src_label.split('(')[0].strip()}: מספר עד {dist}"[:60])
        if sum_f:
            tb.fields[as_ + "_sum"] = (N, f"{other.fields[sum_f][1]} בטווח {dist}"[:60])
    else:
        tb.fields[as_] = (N, what or f"מרחק ל{src_label.split('(')[0].strip()} הקרוב (מ')"[:60])
        if take:
            tb.fields[as_ + "_v"] = (other.fields[take][0], f"{other.fields[take][1]} (הקרוב)"[:60])
    tb.credits += [c for c in other.credits if c not in tb.credits]


def validate(recipe):
    """A quick check of a recipe's shape, without reading any source (for links)."""
    if not isinstance(recipe, dict) or not isinstance(recipe.get("steps"), list):
        raise RecipeError("מתכון הוא {\"steps\": [...]}")
    steps = recipe["steps"]
    if not steps or len(steps) > MAX_STEPS:
        raise RecipeError(f"בין 1 ל-{MAX_STEPS} שלבים")
    for i, st in enumerate(steps, 1):
        if not isinstance(st, dict) or st.get("op") not in STEP_OPS:
            raise RecipeError(f"שלב {i}: סוג לא מוכר")
    if steps[0].get("op") != "source":
        raise RecipeError("השלב הראשון הוא source")


def run(recipe, local=False, cap=MAX_OUT):
    """Run a recipe. Returns {columns, rows, geo, credits, n, truncated, ms}. local: never at OVER
    (the grey context of a result); cap: rows out."""
    t0 = time.time()
    if not isinstance(recipe, dict) or not isinstance(recipe.get("steps"), list):
        raise RecipeError("מתכון הוא {\"steps\": [...]}")
    steps = recipe["steps"]
    if not steps or len(steps) > MAX_STEPS:
        raise RecipeError(f"בין 1 ל-{MAX_STEPS} שלבים")
    validate(recipe)
    remote = None if local else _run_over(recipe)
    if remote is not None:
        return _tidy(remote, steps)
    split = None if local else _run_split(steps, cap)
    if split is not None:
        return _tidy(split, steps)
    return _tidy(_run_here(steps, cap), steps)


def _run_here(steps, cap):
    if any(st.get("op") == "join_within" for st in steps):
        raise RecipeError("חיבור מרחבי (שיוך לשטח) רץ בגרסאות לעם, ורק כשהמקור והשטחים הם שכבות משם. כרגע הוא לא זמין.")
    overs = {st.get("from") for st in steps if isinstance(st, dict) and st.get("op") in ("source", "join", "near")
             and isinstance(st.get("from"), str) and st["from"].startswith("over:")}
    if len(overs) > 2:
        raise RecipeError("עד שתי שכבות מגרסאות לעם בניתוח אחד")
    if overs:                             # every OVER layer is read at once, in the background
        from . import overtab
        ops = {st.get("op") for st in steps if isinstance(st, dict)}
        why = ("near" if "near" in ops and "near" not in overtab.remote_steps()
               else "mixed" if any(isinstance(st, dict) and str(st.get("from") or "") in SOURCES for st in steps)
               else "local")
        try:
            overtab.prefetch([s[5:] for s in sorted(overs)])
        except overtab.Loading as e:
            raise Loading(str(e), e.read, e.total, e.layers, why)
        except overtab.OverError as e:
            raise RecipeError(str(e))
    for sid in overs:                     # reading OVER takes seconds; the time limit is for our own steps
        source_rows(sid)
    t0 = time.time()
    prev, _clock.end = getattr(_clock, "end", None), t0 + MAX_SECONDS
    try:
        return _steps(steps, t0, cap)
    finally:
        _clock.end = prev


def _split_at(steps):
    """Where a recipe on an OVER layer stops being something OVER can run: the index of the first
    step that joins or measures against our own datasets, or that OVER does not know (near). None
    when the whole recipe runs at OVER, or nothing before that step is worth running there."""
    from . import overtab
    known = overtab.remote_steps()
    for k, st in enumerate(steps):
        op = st.get("op")
        if op not in known or (op in ("join", "near") and not _isover(st.get("from"))):
            return k if k >= 2 else None
    return None


def _run_split(steps, cap):
    """A recipe that starts with work only OVER can do (join_within, or a layer over the 30,000 rows
    we may copy) and ends with steps only we can do (a join with our population table, near):
    the first part runs at OVER, its result becomes a table here, and the rest runs on it.
    None when the recipe is not of that shape. The part at OVER must give at most 2,000 rows
    (group it there), since that is all OVER returns."""
    from . import overtab
    if not _isover(steps[0].get("from")) or not overtab.remote_ok():
        return None
    k = _split_at(steps)
    if k is None:
        return None
    head, tail = steps[:k], steps[k:]
    try:
        big = (overtab.meta(str(steps[0]["from"])[5:]).get("n") or 0) > MAX_IN
    except overtab.OverError as e:
        raise RecipeError(str(e))
    if not (any(st.get("op") == "join_within" for st in head) or big):
        return None
    if any(st.get("op") == "join_within" for st in tail):
        raise RecipeError("שיוך לשטח (join_within) צריך לבוא לפני שלבים שרצים כאן (חיבור למקור מובנה, קרבה)")
    out = _run_over({"steps": head})
    if out is None:
        return None
    if out.get("truncated") or (out.get("n") or 0) > MAX_OUT:
        raise RecipeError(f"החלק שרץ בגרסאות לעם החזיר {out.get('n'):,} שורות, ואפשר להמשיך כאן עד {MAX_OUT:,}. "
                          "קבצו (group) לפני שלב החיבור או הקרבה, למשל לפי יישוב.")
    t0 = time.time()
    prev, _clock.end = getattr(_clock, "end", None), t0 + MAX_SECONDS
    try:
        res = _steps(tail, t0, cap, tb=_remote_table(out))
    finally:
        _clock.end = prev
    res["engine"] = "split"
    res["split_at"] = k
    return res


def _remote_table(out):
    """OVER's answer (columns, rows, geo) as a Table for the steps that follow here."""
    fields = {}
    for c in out.get("columns") or []:
        if isinstance(c, dict) and isinstance(c.get("id"), str):
            fields[c["id"]] = (N if c.get("type") == "number" else T, str(c.get("label") or c["id"])[:80])
    rows = [dict(r) for r in (out.get("rows") or []) if isinstance(r, dict)]
    for f in (out.get("geo") or {}).get("features") or []:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        i = p.get("_i")
        if not isinstance(i, int) or not 0 <= i < len(rows):
            continue
        if g.get("type") == "Point":
            c = g.get("coordinates") or []
            if len(c) >= 2:
                rows[i]["lng"], rows[i]["lat"] = c[0], c[1]
        elif g.get("type") in ("Polygon", "MultiPolygon"):
            from . import overtab
            x, y = overtab._point(g)
            if x is not None:
                rows[i]["lng"], rows[i]["lat"], rows[i]["_g"] = x, y, g
    if any(r.get("lng") is not None for r in rows):
        fields["lng"], fields["lat"] = (N, "קו אורך"), (N, "קו רוחב")
    return Table(rows, fields, list(out.get("credits") or []))


def _steps(steps, t0, cap, tb=None):
    """Run the steps; tb: a table already made (the part of a split recipe that ran at OVER)."""
    if tb is None and (not isinstance(steps[0], dict) or steps[0].get("op") != "source"):
        raise RecipeError("השלב הראשון הוא source")
    grouped = tb is not None             # rows made at OVER are never the source layer itself
    ordered = None                        # the label of the field the rows were last sorted by
    counts = []                           # rows left after each step, for the builder's step lines
    for i, st in enumerate(steps, 1):
        if time.time() - t0 > MAX_SECONDS:
            raise RecipeError("הניתוח ארוך מדי")
        if not isinstance(st, dict):
            raise RecipeError(f"שלב {i}: לא תקין")
        op = st.get("op")
        if op == "source":
            if tb is not None:
                raise RecipeError(f"שלב {i}: מקור נוסף מצרפים ב-join")
            tb = _source(st)
        elif op == "filter":
            conds = st.get("where")
            if not isinstance(conds, list) or not conds:
                raise RecipeError(f"שלב {i}: where הוא [[שדה, פעולה, ערך], ...]")
            cs = []
            for c in conds:
                if not (isinstance(c, list) and 2 <= len(c) <= 3) or c[1] not in OPS:
                    raise RecipeError(f"שלב {i}: תנאי לא תקין. פעולות: {', '.join(sorted(OPS))}")
                cs.append((tb.need(c[0], f"שלב {i}"), c[1], _prep(c[1], c[2] if len(c) > 2 else None)))
            keep = []
            for n, r in enumerate(tb.rows):
                if not n % 2000:
                    _tick()
                if all(_test(r.get(f), o, v) for f, o, v in cs):
                    keep.append(r)
            tb.rows = keep
        elif op == "within":
            if "lng" not in tb.fields:
                raise RecipeError(f"שלב {i}: לטבלה הזו אין מיקום")
            inside = _area(st)
            keep = []
            for n, r in enumerate(tb.rows):
                if not n % 500:
                    _tick()
                if r.get("lng") is not None and inside(r):
                    keep.append(r)
            tb.rows = keep
        elif op == "group":
            ordered = None
            by = st.get("by") or []
            by = [by] if isinstance(by, str) else by
            by = [tb.need(f, f"שלב {i} (by)") for f in by]
            aggs = st.get("agg") or [{"fn": "count", "as": "count"}]
            spec = []
            for a in aggs:
                fn = a.get("fn") if isinstance(a, dict) else None
                if fn not in AGGS:
                    raise RecipeError(f"שלב {i}: פונקציות: {', '.join(sorted(AGGS))}")
                f = tb.need(a["field"], f"שלב {i}") if fn not in ("count",) else None
                lab = a.get("label") if isinstance(a.get("label"), str) and len(a["label"]) <= 60 else None
                spec.append((_name(a.get("as") or (fn if not f else f"{fn}_{f}"), f"שלב {i} (as)"), fn, f, lab))
            groups = {}
            for r in tb.rows:
                groups.setdefault(tuple(fold(r.get(f)) if isinstance(r.get(f), str) else r.get(f) for f in by), []).append(r)
            out, fields = [], {f: tb.fields[f] for f in by}
            for name, fn, f, lab in spec:
                fields[name] = (N, lab or {"count": "מספר", "sum": "סכום", "avg": "ממוצע", "median": "חציון", "min": "מינימום",
                                    "max": "מקסימום", "distinct": "ערכים שונים"}[fn] + (f" {tb.fields[f][1]}" if f else ""))
            geo = "lng" in tb.fields
            for key, rs in groups.items():
                o = {f: rs[0].get(f) for f in by}
                for name, fn, f, _ in spec:
                    o[name] = _agg(fn, [r.get(f) for r in rs] if f else rs)
                if geo:
                    pts = [(r["lng"], r["lat"]) for r in rs if r.get("lng") is not None]
                    if pts:
                        o["lng"], o["lat"] = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
                out.append(o)
            if geo:
                fields["lng"], fields["lat"] = (N, "קו אורך (מרכז)"), (N, "קו רוחב (מרכז)")
            tb, grouped = Table(out, fields, tb.credits), True
        elif op == "join":
            on = st.get("on")
            if not (isinstance(on, list) and len(on) == 2):
                raise RecipeError(f"שלב {i}: on הוא [שדה כאן, שדה במקור]")
            other = _source({"from": st.get("from")})
            left, right = tb.need(on[0], f"שלב {i}"), other.need(on[1], f"שלב {i}")
            take = st.get("fields") or [f for f in other.fields if f not in ("lng", "lat", right)]
            take = [other.need(f, f"שלב {i}") for f in take]
            pre = st.get("prefix") or ""
            if pre:
                _name(pre + "x", f"שלב {i} (prefix)")
            elif any(f in tb.fields for f in take):
                pre = "j_"                       # two OVER tables both have c1, c2, ...
            names = {f: pre + f for f in take}
            idx, loose = {}, {}
            for r in other.rows:
                idx.setdefault(_jkey(r.get(right)), r)
                if isinstance(r.get(right), str):
                    for name in [r[right]] + list(r.get("_aka") or []):
                        loose.setdefault(_tkey(name), []).append(r)
            for r in tb.rows:
                k = r.get(left)
                m = idx.get(_jkey(k))
                if m is None and isinstance(k, str):  # רמת הנגב / רמת נגב, באקה אל-גרבייה / באקה אל-גרביה
                    c = loose.get(_tkey(k)) or []
                    m = c[0] if len(c) == 1 else None
                for f in take:
                    r[names[f]] = m.get(f) if m else None
                if st.get("geometry") is True and m and m.get("lng") is not None:   # the area's place (as at OVER)
                    r["lng"], r["lat"] = m["lng"], m["lat"]
                    if m.get("_g"):
                        r["_g"] = m["_g"]
            if st.get("geometry") is True and "lng" in other.fields:
                tb.fields.setdefault("lng", other.fields["lng"]); tb.fields.setdefault("lat", other.fields["lat"])
            for f in take:
                tb.fields.setdefault(names[f], other.fields[f])
            tb.credits += [c for c in other.credits if c not in tb.credits]
        elif op == "near":
            _near(tb, st, i, same=st.get("from") == steps[0].get("from") and not grouped)
        elif op == "ratio":
            num_, den = tb.need(st.get("num"), f"שלב {i}"), tb.need(st.get("den"), f"שלב {i}")
            per = _num(st.get("per", 1)) or 1
            name = _name(st.get("as") or "ratio", f"שלב {i} (as)")
            for r in tb.rows:
                a, b = _num(r.get(num_)), _num(r.get(den))
                r[name] = a * per / b if a is not None and b else None
            tb.fields[name] = (N, st.get("label") if isinstance(st.get("label"), str) else f"{tb.fields[num_][1]} ל-{int(per):,} {tb.fields[den][1]}")
        elif op == "sort":
            f = tb.need(st.get("by"), f"שלב {i}")
            ordered = tb.fields[f][1]
            desc = st.get("dir", "desc") != "asc"
            order = st.get("order")
            if isinstance(order, list) and len(order) <= 100:
                pos = {fold(x) if isinstance(x, str) else x: k for k, x in enumerate(order)}
                key = lambda r: pos.get(fold(r.get(f)) if isinstance(r.get(f), str) else r.get(f), len(pos))
                tb.rows.sort(key=key, reverse=desc)
                counts.append(len(tb.rows))
                continue
            has = [r for r in tb.rows if r.get(f) not in (None, "")]
            none = [r for r in tb.rows if r.get(f) in (None, "")]
            has.sort(key=lambda r: (_num(r[f]) if tb.fields[f][0] == N else str(r[f])), reverse=desc)
            tb.rows = has + none
        elif op == "limit":
            n = st.get("n")
            if not isinstance(n, int) or not 1 <= n <= MAX_OUT:
                raise RecipeError(f"שלב {i}: n בין 1 ל-{MAX_OUT}")
            tb.rows = tb.rows[:n]
        elif op == "select":
            keep = [tb.need(f, f"שלב {i}") for f in (st.get("fields") or [])]
            if not keep:
                raise RecipeError(f"שלב {i}: fields ריק")
            for f in ("lng", "lat"):
                if f in tb.fields and f not in keep:
                    keep.append(f)
            tb.fields = {f: tb.fields[f] for f in keep}
        else:
            raise RecipeError(f"שלב {i}: אין פעולה {op}. יש: source, filter, within, group, join, near, ratio, sort, limit, select")
        counts.append(len(tb.rows))
    total = len(tb.rows)
    # a result over the cap: the top rows when they were sorted, else rows spread evenly over the
    # whole result, never the first ones in the source's order (they often lie in one region)
    if total > cap and not ordered:
        rows, pick = [tb.rows[int(j * total / cap)] for j in range(cap)], "spread"
    else:
        rows, pick = tb.rows[:cap], "top"
    cols = [{"id": f, "type": t, "label": l} for f, (t, l) in tb.fields.items() if f not in ("lng", "lat")]
    clean = [{c["id"]: _round(r.get(c["id"])) for c in cols} for r in rows]
    geo = None
    if "lng" in tb.fields:
        shapes = True                     # an area layer's rows carry their outline (_g): drawn instead of points
        feats = [{"type": "Feature",
                  "geometry": r["_g"] if shapes and r.get("_g") else {"type": "Point", "coordinates": [round(r["lng"], 5), round(r["lat"], 5)]},
                  "properties": {**clean[k], "_i": k}} for k, r in enumerate(rows) if r.get("lng") is not None]
        geo = {"type": "FeatureCollection", "features": feats}
    out = {"columns": cols, "rows": clean, "geo": geo, "credits": tb.credits, "n": total,
           "truncated": total > len(rows), "ms": int((time.time() - t0) * 1000), "counts": counts}
    if out["truncated"]:
        out["pick"] = pick                # how the rows shown were chosen: spread, or top by `pick_by`
        if ordered:
            out["pick_by"] = ordered
    return out


# ── how a result is drawn (colour, size, scale, town areas, grey context) ──────

# OVER: local authority boundaries (GovMap 125, 410 rows, Israel only) and the settlements of Judea
# and Samaria (GovMap 200541, 138 rows), each with its name field's label
MUNI = [("govmap_125_eddf0e6e_53d1b1e3", "שם רשות"), ("govmap_200541_b19acb42_c2bd90e1", "שם היישוב")]
_muni = {"at": 0.0, "idx": None, "credit": {}}
_ctx_cache = OrderedDict()
SCALES = {"seq", "dist", "div"}


def _tkey(s):
    """A loose key for a town name: folded, without a cut bracket, the Arabic article and the
    vowel letters ו and י (שוהם / שהם, עספיא / עוספיא, ג'סר א-זרקא / גסר אל זרקא)."""
    s = fold(str(s or "").split("(")[0])
    s = " ".join(w for w in s.split() if w not in ("א", "אל"))
    return re.sub("[וי ]", "", s)


def town_match(sid, typed):
    """The source's own spelling of a town typed by hand: the same folded name, else the same
    loose key, else the one town whose name starts with the typed words (תל אביב: תל אביב - יפו).
    Returns (town, note), note saying which town was taken when it is not what was typed. None or
    several towns raise a RecipeError that says so, with the nearest names."""
    import difflib
    typed = str(typed or "").strip()[:60]
    towns = sorted({r["town"] for r in source_rows(sid)[0] if isinstance(r.get("town"), str) and r["town"].strip()})
    f, k = fold(typed), _tkey(typed)
    exact = [t for t in towns if fold(t) == f]
    if exact:
        return exact[0], None
    same = [t for t in towns if _tkey(t) == k]
    starts = same or [t for t in towns if fold(t).startswith(f + " ")] or [t for t in towns if k and _tkey(t).startswith(k)]
    what = source_def(sid)["label"].split("(")[0].strip()
    if len(starts) == 1:
        return starts[0], f'נמצא היישוב "{starts[0]}"'
    if len(starts) > 1:
        raise RecipeError(f'יש כמה יישובים שמתחילים ב"{typed}" ב{what}: {", ".join(starts[:6])}. כתבו את השם המלא.')
    near = difflib.get_close_matches(f, [fold(t) for t in towns], n=3, cutoff=0.6)
    back = {fold(t): t for t in towns}
    hint = f' אולי התכוונתם ל: {", ".join(back[x] for x in near)}.' if near else ""
    raise RecipeError(f'לא נמצא יישוב בשם "{typed}" ב{what}.{hint}')


def _muni_index():
    """{loose town name: (outline, credit)} from OVER's authority and Judea and Samaria settlement
    outlines, or None while they are read (the first call starts the reads in the background)."""
    from . import overtab
    if _muni["idx"] is not None and time.time() - _muni["at"] < 86400:
        return _muni["idx"]
    idx, ready = {}, True
    for t, label in MUNI:
        try:
            rows, src = overtab.table(t, wait=0)
        except Exception:  # noqa: BLE001  (Loading starts it; an error leaves the points as they are)
            ready = False
            continue
        name = next((f for f, (_, l) in src["fields"].items() if l == label), None)
        one = {}
        for r in rows:
            g = overtab._shape(r.get("_g"), 0.0005) if r.get("_g") else None
            k = _tkey(r.get(name)) if name and r.get(name) else ""
            if g and k:
                one.setdefault(k, []).extend([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"])
        cr = "גבולות: " + src["credit"]
        for k, v in one.items():
            idx.setdefault(k, ({"type": "Polygon", "coordinates": v[0]} if len(v) == 1 else {"type": "MultiPolygon", "coordinates": v}, cr))
    if not ready:
        return _muni["idx"] or (idx or None)
    _muni.update(at=time.time(), idx=idx)
    return idx


def warm_towns():
    """Reads the town outlines in a background thread at startup, so the first result has them."""
    def go():
        time.sleep(20)
        for _ in range(120):
            _muni_index()
            if _muni["at"]:
                return
            time.sleep(5)
    threading.Thread(target=go, daemon=True, name="towns").start()


def _flip_at(steps):
    """The index of the last none / any nearness step, or None."""
    return max((i for i, st in enumerate(steps) if isinstance(st, dict) and st.get("op") == "near"
                and st.get("mode") in ("none", "any")), default=None)


def context(recipe):
    """The rows a none / any nearness step left out, for drawing grey under the result so the answer
    is read against the whole (the statistical areas that do have a high school). It is the same
    recipe up to that step with the opposite mode, so it is exact however many rows the result has.
    Asked by the page after the result is shown (POST /api/analysis/context)."""
    from . import overtab
    steps = recipe.get("steps") if isinstance(recipe, dict) else None
    k = _flip_at(steps or [])
    if k is None:
        raise RecipeError("אין כאן שלב קרבה מסוג אין / יש")
    flip = steps[:k] + [dict(steps[k], mode="any" if steps[k]["mode"] == "none" else "none")]
    key = json.dumps(flip, sort_keys=True, ensure_ascii=False)
    hit = _ctx_cache.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    sub = run({"steps": flip}, cap=6000)
    feats = []
    for f in (sub.get("geo") or {}).get("features") or []:
        g = f["geometry"]
        if g["type"] != "Point":
            g = overtab._shape(g, 0.0006) or None
        if g:
            feats.append({"type": "Feature", "geometry": g, "properties": {"_c": "#b9c2c9", "_r": 3}})
    if len(json.dumps(feats)) > 1_500_000:           # too heavy: the middles only
        feats = [{"type": "Feature", "geometry": {"type": "Point", "coordinates": [x, y]}, "properties": {"_c": "#b9c2c9", "_r": 2.5}}
                 for x, y in (overtab._point(f["geometry"]) for f in feats) if x is not None]
    out = {"type": "FeatureCollection", "features": feats, "n": sub.get("n"), "truncated": sub.get("truncated")}
    _ctx_cache[key] = (time.time(), out)
    while len(_ctx_cache) > 8:
        _ctx_cache.popitem(last=False)
    return out


def present(out, steps, hint=None):
    """Decides how a result is drawn and adds what the map needs: out["show"] {value, size, scale},
    authority outlines for rows grouped by town, out["context_of"] when a grey rest can be asked for. hint (a ready
    recipe's show or the model's) wins where its fields exist."""
    steps = [st for st in steps or [] if isinstance(st, dict)]
    cols = {c["id"]: c for c in out.get("columns") or []}
    nums = [c for c in cols if cols[c]["type"] == N]
    kind, value, ratio_num = {}, None, None
    for st in steps:
        op = st.get("op")
        if op == "group":
            for a in st.get("agg") or []:
                kind[a.get("as")] = a.get("fn")
                value = a.get("as")
        elif op == "ratio":
            kind[st.get("as")] = "ratio"
            value, ratio_num = st.get("as"), st.get("num")
        elif op == "near" and st.get("mode") in ("count", "nearest"):
            kind[st.get("as")] = "near_" + st["mode"]
            value = st.get("as")
    if value not in nums:
        value = None                  # a plain list (or none / any): one colour, unless the hint names one
    amount = lambda f: f in nums and kind.get(f) in ("count", "sum", "near_count")
    size = value if amount(value) else ratio_num if amount(ratio_num) else next((f for f in nums if amount(f)), None)

    def scale(f):
        vals = [r.get(f) for r in out.get("rows") or [] if isinstance(r.get(f), (int, float))] if f else []
        return "dist" if kind.get(f) == "near_nearest" else "div" if vals and min(vals) < 0 < max(vals) else "seq"
    show = {"value": value, "size": size, "scale": scale(value)}
    h = hint if isinstance(hint, dict) else {}
    if h.get("value") in nums:
        show["value"], show["scale"] = h["value"], scale(h["value"])
    if "size" in h and (h["size"] is None or h["size"] in nums):
        show["size"] = h["size"]
    if h.get("scale") in SCALES:
        show["scale"] = h["scale"]
    out["show"] = show
    # rows grouped by a town or authority name: the authority's area instead of a middle point
    by = [f for st in steps if st.get("op") == "group" for f in (st.get("by") or [])]
    town = next((f for f in by if f in cols and cols[f]["type"] == T), None)
    rows = out.get("rows") or []
    if town and rows:
        idx = _muni_index()
        if idx:
            hits = {k: idx.get(_tkey(r.get(town))) for k, r in enumerate(rows) if r.get(town)}
            hits = {k: g for k, g in hits.items() if g}
            if len(hits) >= max(3, 0.3 * len(rows)):
                geo = out.get("geo") or {"type": "FeatureCollection", "features": []}
                have = {f["properties"].get("_i"): f for f in geo["features"]}
                for k, (g, cr) in hits.items():
                    if cr not in out.setdefault("credits", []):
                        out["credits"].append(cr)
                    if k in have:
                        have[k]["geometry"] = g
                    else:
                        geo["features"].append({"type": "Feature", "geometry": g, "properties": {**rows[k], "_i": k}})
                out["geo"], out["areas"] = geo, "רשויות מקומיות"
    if _flip_at(steps) is not None:
        out["context_of"] = True          # the page asks /api/analysis/context for the grey rest
    return out


def _round(v):
    if isinstance(v, float):
        return round(v, 2) if abs(v) < 1000 else round(v)
    return v


def points(sid, bbox, where=None):
    """The source's points in a bbox, as [lng, lat, capacity or pupils or 0, name] rows, for
    counting inside the viewer's own polygons in the browser (the file never comes here)."""
    steps = [{"op": "source", "from": sid}, {"op": "within", "bbox": bbox}]
    if where:
        steps.append({"op": "filter", "where": where})
    field = {"welfare": "capacity", "schools": "pupils"}.get(sid)
    rows, _ = source_rows(sid)
    sd = source_def(sid)
    tb = Table(rows, dict(sd["fields"]), [sd["credit"]])
    inside = _area({"bbox": bbox})
    pts = [r for r in rows if r.get("lng") is not None and inside(r)]
    if where:
        cs = [(tb.need(c[0], "where"), c[1], c[2] if len(c) > 2 else None) for c in where if isinstance(c, list) and len(c) >= 2 and c[1] in OPS]
        pts = [r for r in pts if all(_test(r.get(f), o, v) for f, o, v in cs)]
    return {"rows": [[round(r["lng"], 5), round(r["lat"], 5), _num(r.get(field)) or 0 if field else 0, r.get("name") or r.get("town") or ""] for r in pts[:MAX_IN]],
            "amount": {"welfare": "מקומות", "schools": "תלמידים"}.get(sid, ""), "credit": sd["credit"], "label": sd["label"]}


# ── ready recipes, with parameters ───────────────────────────────────────────

RECIPES = [
    {
        "id": "welfare_per_1000", "title": "מסגרות רווחה ביחס לאוכלוסייה, לפי יישוב",
        "about": "כמה מסגרות וכמה מקומות יש בכל יישוב, ולכל 1,000 תושבים. אפשר לצמצם לקהל אחד.",
        "params": {"audience": {"label": "קהל", "type": "choice", "options": [""] + list(AUD.values()), "default": ""},
                   "min_pop": {"label": "יישובים מעל (תושבים)", "type": "number", "default": 5000}},
        "show": {"value": "per_1000", "size": "frames"},
    },
    {
        "id": "schools_by_authority", "title": "בתי ספר לפי רשות וזרם",
        "about": "מספר בתי הספר, התלמידים, גודל כיתה ממוצע ועלות חציונית לתלמיד בכל רשות. אפשר לצמצם לזרם אחד.",
        "params": {"stream": {"label": "זרם או מגזר", "type": "choice", "options": [""] + list(STREAM.values()), "default": ""}},
        "show": {"value": "median_cost", "size": "pupils"},
    },
    {
        "id": "area_profile", "title": "מה יש באזור",
        "about": "בתוך האזור שבוחרים (מה שמוצג במפה, אזור מצויר או פוליגון): כמה מסגרות רווחה ומקומות, בתי ספר ותלמידים, ופסקי דין.",
        "params": {}, "area": "required",
        "show": {"value": "items", "size": "items", "chart": "bar"},
    },
    {
        "id": "town_profile", "title": "תמונת יישוב",
        "about": "יישוב אחד במבט אחד: כמה מסגרות רווחה, בתי ספר ופסקי דין יש בו, כמה מקומות ותלמידים, ואיך זה לכל 1,000 תושבים לעומת כל הארץ. בתי הספר נספרים לפי הרשות.",
        "params": {"town": {"label": "יישוב", "type": "text", "default": "חיפה"}}, "area": "none",
        "show": {"value": "per_1000", "size": "items", "chart": "bar"},
    },
    {
        "id": "welfare_by_type", "title": "מסגרות רווחה לפי סוג",
        "about": "כמה מסגרות ומקומות יש מכל סוג, בכל הארץ או ביישוב אחד, לכל קהל או לאחד.",
        "params": {"town": {"label": "יישוב (ריק: כל הארץ)", "type": "text", "default": ""},
                   "audience": {"label": "קהל", "type": "choice", "options": [""] + list(AUD.values()), "default": ""}},
        "show": {"value": "frames", "size": "places", "chart": "bar", "nomap": True},
    },
    {
        "id": "schools_by_tipuach", "title": "בתי ספר לפי מדד טיפוח",
        "about": "לכל דרגת טיפוח (מחלש לחזק): כמה בתי ספר ותלמידים, גודל כיתה ממוצע ועלות חציונית לתלמיד. אפשר לצמצם לזרם אחד.",
        "params": {"stream": {"label": "זרם או מגזר", "type": "choice", "options": [""] + list(STREAM.values()), "default": ""}},
        "show": {"value": "median_cost", "size": "pupils", "chart": "bar", "nomap": True},
    },
    {
        "id": "verdicts_by_year", "title": "פסקי דין של המפקחים לפי שנה",
        "about": "כמה פסקי דין ניתנו בכל שנה, בכל הארץ או ביישוב אחד.",
        "params": {"town": {"label": "יישוב (ריק: כל הארץ)", "type": "text", "default": ""}},
        "show": {"value": "verdicts", "size": "verdicts", "chart": "time", "nomap": True},
    },
    {
        "id": "over_table", "title": "שכבה מגרסאות לעם: ספירה וסיכום",
        "about": "כל שכבה עם מיקום מגרסאות לעם: כמה שורות יש לכל ערך של שדה, ואם רוצים גם סכום של שדה מספרי. בלי שדה לקיבוץ מוצגות השורות עצמן. אפשר לצמצם לאזור.",
        "params": {"table": {"label": "שכבה", "type": "over_table", "default": ""},
                   "by": {"label": "קיבוץ לפי (ריק: השורות עצמן)", "type": "over_field", "default": ""},
                   "sum": {"label": "סכום של (לא חובה)", "type": "over_field", "num": True, "default": ""}},
        "show": {"value": "count", "size": "count", "chart": "bar"},
    },
    {
        "id": "verdicts_by_town", "title": "פסקי דין של המפקחים על רישום מקרקעין, לפי יישוב",
        "about": "כמה פסקי דין מוקמו בכל יישוב, משנה מסוימת והלאה.",
        "params": {"since": {"label": "משנה", "type": "number", "default": 2015}},
        "show": {"value": "verdicts", "size": "verdicts"},
    },
]


def recipe_steps(rid, params=None, notes=None):
    """The steps of a ready recipe. notes (a list), when given, gets a line for the viewer, such as
    the town a typed name was matched to."""
    p = params or {}
    notes = notes if notes is not None else []

    def town(sid):
        t, note = town_match(sid, p["town"])
        if note:
            notes.append(note)
        return t
    if rid == "welfare_per_1000":
        aud = p.get("audience") or ""
        steps = [{"op": "source", "from": "welfare"}]
        if aud:
            if aud not in AUD.values():
                raise RecipeError("קהל לא מוכר")
            steps.append({"op": "filter", "where": [["audience", "=", aud]]})
        steps += [
            {"op": "group", "by": ["town"], "agg": [{"fn": "count", "as": "frames", "label": "מסגרות"}, {"fn": "sum", "field": "capacity", "as": "places", "label": "מקומות"}]},
            {"op": "join", "from": "settlements", "on": ["town", "town"], "fields": ["population"]},
            {"op": "filter", "where": [["population", ">=", _num(p.get("min_pop", 5000)) or 0]]},
            {"op": "ratio", "num": "frames", "den": "population", "per": 1000, "as": "per_1000", "label": "מסגרות לכל 1,000 תושבים"},
            {"op": "ratio", "num": "places", "den": "population", "per": 1000, "as": "places_1000", "label": "מקומות לכל 1,000 תושבים"},
            {"op": "sort", "by": "per_1000", "dir": "desc"},
        ]
        return steps
    if rid == "schools_by_authority":
        st = p.get("stream") or ""
        steps = [{"op": "source", "from": "schools"}]
        if st:
            if st not in STREAM.values():
                raise RecipeError("זרם לא מוכר")
            steps.append({"op": "filter", "where": [["stream", "=", st]]})
        steps += [
            {"op": "group", "by": ["authority"], "agg": [{"fn": "count", "as": "schools", "label": "בתי ספר"}, {"fn": "sum", "field": "pupils", "as": "pupils", "label": "תלמידים"},
                                                        {"fn": "avg", "field": "class_size", "as": "avg_class", "label": "תלמידים בכיתה (ממוצע)"},
                                                        {"fn": "median", "field": "cost", "as": "median_cost", "label": "עלות חציונית לתלמיד (ש\"ח)"}]},
            {"op": "sort", "by": "pupils", "dir": "desc"},
        ]
        return steps
    if rid == "welfare_by_type":
        steps = [{"op": "source", "from": "welfare"}]
        where = []
        if p.get("town"):
            where.append(["town", "=", town("welfare")])
        if p.get("audience"):
            if p["audience"] not in AUD.values():
                raise RecipeError("קהל לא מוכר")
            where.append(["audience", "=", p["audience"]])
        if where:
            steps.append({"op": "filter", "where": where})
        return steps + [
            {"op": "group", "by": ["type"], "agg": [{"fn": "count", "as": "frames", "label": "מסגרות"},
                                                   {"fn": "sum", "field": "capacity", "as": "places", "label": "מקומות"},
                                                   {"fn": "distinct", "field": "town", "as": "towns", "label": "יישובים"}]},
            {"op": "sort", "by": "frames", "dir": "desc"},
        ]
    if rid == "schools_by_tipuach":
        steps = [{"op": "source", "from": "schools"}]
        if p.get("stream"):
            if p["stream"] not in STREAM.values():
                raise RecipeError("זרם לא מוכר")
            steps.append({"op": "filter", "where": [["stream", "=", p["stream"]]]})
        return steps + [
            {"op": "group", "by": ["tipuach"], "agg": [{"fn": "count", "as": "schools", "label": "בתי ספר"},
                                                      {"fn": "sum", "field": "pupils", "as": "pupils", "label": "תלמידים"},
                                                      {"fn": "avg", "field": "class_size", "as": "avg_class", "label": "תלמידים בכיתה (ממוצע)"},
                                                      {"fn": "median", "field": "cost", "as": "median_cost", "label": "עלות חציונית לתלמיד (ש\"ח)"}]},
            {"op": "sort", "by": "tipuach", "dir": "asc", "order": ["חלש", "חלש - בינוני", "בינוני", "בינוני - חזק", "חזק", ""]},
        ]
    if rid == "verdicts_by_year":
        steps = [{"op": "source", "from": "verdicts"}]
        if p.get("town"):
            steps.append({"op": "filter", "where": [["town", "=", town("verdicts")]]})
        return steps + [
            {"op": "filter", "where": [["year", "not_empty"]]},
            {"op": "group", "by": ["year"], "agg": [{"fn": "count", "as": "verdicts", "label": "פסקי דין"}]},
            {"op": "sort", "by": "year", "dir": "asc"},
        ]
    if rid == "over_table":
        t = str(p.get("table") or "").strip()
        if not t:
            raise RecipeError("בחרו שכבה מגרסאות לעם")
        sid = "over:" + t
        steps = [{"op": "source", "from": sid}]
        by, sm = str(p.get("by") or ""), str(p.get("sum") or "")
        if by:
            agg = [{"fn": "count", "as": "count", "label": "שורות"}]
            if sm:
                agg.append({"fn": "sum", "field": sm, "as": "total", "label": "סכום"})
            return steps + [{"op": "group", "by": [by], "agg": agg}, {"op": "sort", "by": "total" if sm else "count", "dir": "desc"}]
        fields = list(source_def(sid)["fields"])[:12]
        return steps + [{"op": "select", "fields": fields}]
    if rid == "verdicts_by_town":
        since = _num(p.get("since", 2015)) or 0
        return [
            {"op": "source", "from": "verdicts"},
            {"op": "filter", "where": [["year", ">=", since]]},
            {"op": "group", "by": ["town"], "agg": [{"fn": "count", "as": "verdicts", "label": "פסקי דין"}, {"fn": "min", "field": "year", "as": "first", "label": "שנה ראשונה"},
                                                   {"fn": "max", "field": "year", "as": "last", "label": "שנה אחרונה"}]},
            {"op": "sort", "by": "verdicts", "dir": "desc"},
        ]
    raise RecipeError(f"אין מתכון בשם {rid}")


PROFILE = [  # source, Hebrew name, what to add up, its label, map colour
    ("welfare", "מסגרות רווחה", "capacity", "מקומות", "#c2185b"),
    ("schools", "בתי ספר", "pupils", "תלמידים", "#2e86c1"),
    ("verdicts", "פסקי דין של המפקחים", None, None, "#8e5a00"),
]


PROFILE_MAP = 8000   # points "what is in the area" draws in all (the SDK takes 2 MB of layers)


def area_profile(area):
    t0 = time.time()
    if not area:
        raise RecipeError("מה יש באזור: צריך אזור (מה שמוצג במפה, אזור מצויר או פוליגון)")
    rows, feats, credits, legend, found = [], [], [], [], []
    for sid, name, field, flabel, col in PROFILE:
        steps = [{"op": "source", "from": sid}, dict(area, op="within")]
        sub = run({"steps": steps})
        src = source_rows(sid)[0]
        inside = _area(area)
        pts = [r for r in src if r.get("lng") is not None and inside(r)]
        total = sum(_num(r.get(field)) or 0 for r in pts) if field else None
        rows.append({"source": name, "items": len(pts), "amount": total, "amount_of": flabel})
        found.append((name, col, pts))
        credits += [c for c in sub["credits"] if c not in credits]
    # every point while they fit, else each source's share of the room, spread evenly over its points
    total = sum(len(p) for _, _, p in found)
    for name, col, pts in found:
        room = len(pts) if total <= PROFILE_MAP else max(1, PROFILE_MAP * len(pts) // total)
        pick = pts if room >= len(pts) else [pts[int(j * len(pts) / room)] for j in range(room)]
        for r in pick:
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(r["lng"], 5), round(r["lat"], 5)]},
                          "properties": {"source": name, "name": str(r.get("name") or r.get("town") or "")[:40], "_c": col, "_r": 4}})
        legend.append({"label": name, "color": col, "n": len(pts), "drawn": len(pick)})
    cols = [{"id": "source", "type": T, "label": "מקור"}, {"id": "items", "type": N, "label": "פריטים באזור"},
            {"id": "amount", "type": N, "label": "סכום"}, {"id": "amount_of", "type": T, "label": "מה נסכם"}]
    return {"columns": cols, "rows": rows, "geo": {"type": "FeatureCollection", "features": feats}, "credits": credits,
            "n": len(rows), "truncated": False, "ms": int((time.time() - t0) * 1000), "styled": True, "legend": legend}


TOWN_SRC = [  # source, its town field, Hebrew name, what to add up, its label, map colour
    ("welfare", "town", "מסגרות רווחה", "capacity", "מקומות", "#c2185b"),
    ("schools", "authority", "בתי ספר", "pupils", "תלמידים", "#2e86c1"),
    ("verdicts", "town", "פסקי דין של המפקחים", None, None, "#8e5a00"),
]


def town_profile(typed):
    """One town at a glance, for the staff of a local authority: per source how many items and how
    much (places, pupils), per 1,000 residents, and the same rate for the whole country."""
    t0 = time.time()
    if not str(typed or "").strip():
        raise RecipeError("כתבו שם של יישוב")
    town, note = town_match("settlements", typed)
    pops = {_tkey(r["town"]): r["population"] for r in source_rows("settlements")[0] if r.get("population")}
    country = sum(pops.values()) or 1
    pop = pops.get(_tkey(town)) or 0
    k = _tkey(town)
    rows, feats, legend, credits = [], [], [], [source_def("settlements")["credit"]]
    for sid, tf, name, field, flabel, col in TOWN_SRC:
        src = source_rows(sid)[0]
        mine = [r for r in src if _tkey(r.get(tf)) == k]
        total = sum(_num(r.get(field)) or 0 for r in mine) if field else None
        all_n = len(src)
        rows.append({"source": name, "items": len(mine), "amount": total, "amount_of": flabel,
                     "per_1000": round(len(mine) * 1000 / pop, 2) if pop else None,
                     "country_1000": round(all_n * 1000 / country, 2)})
        pts = [r for r in mine if r.get("lng") is not None]
        for r in pts:
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(r["lng"], 5), round(r["lat"], 5)]},
                          "properties": {"source": name, "name": str(r.get("name") or r.get("subject") or "")[:40], "_c": col, "_r": 5}})
        legend.append({"label": name, "color": col, "n": len(mine), "drawn": len(pts)})
        credits.append(source_def(sid)["credit"])
    cols = [{"id": "source", "type": T, "label": "מקור"}, {"id": "items", "type": N, "label": "ביישוב"},
            {"id": "per_1000", "type": N, "label": "לכל 1,000 תושבים"}, {"id": "country_1000", "type": N, "label": "בכל הארץ, לכל 1,000"},
            {"id": "amount", "type": N, "label": "סכום"}, {"id": "amount_of", "type": T, "label": "מה נסכם"}]
    out = {"columns": cols, "rows": rows, "geo": {"type": "FeatureCollection", "features": feats}, "credits": credits,
           "n": len(rows), "truncated": False, "ms": int((time.time() - t0) * 1000), "styled": True, "legend": legend,
           "town": town, "population": pop}
    out["note"] = "; ".join(x for x in (note, f"{pop:,} תושבים" if pop else "אין נתון אוכלוסייה") if x)
    return out


def run_recipe(rid, params=None, area=None):
    meta = next((r for r in RECIPES if r["id"] == rid), None)
    if not meta:
        raise RecipeError(f"אין מתכון בשם {rid}")
    if rid == "town_profile":
        out = town_profile((params or {}).get("town"))
        out["recipe"] = {"id": rid, "title": f"{meta['title']}: {out['town']}", "show": meta["show"]}
        return out
    if rid == "area_profile":
        out = area_profile(area)
        out["recipe"] = {"id": rid, "title": meta["title"], "show": meta["show"], "steps": [dict(area, op="within")]}
        return out
    notes = []
    steps = recipe_steps(rid, params, notes)
    if area:
        steps.insert(1, dict(area, op="within"))
    out = run({"steps": steps})
    show, title = meta["show"], meta["title"]
    if rid == "over_table":
        p = params or {}
        src = source_def("over:" + str(p.get("table")))
        title = src["label"]
        show = {"value": "total" if p.get("by") and p.get("sum") else "count" if p.get("by") else None,
                "size": "count" if p.get("by") else None, "chart": "bar"}
    out["recipe"] = {"id": rid, "title": title, "show": show, "steps": steps}
    if notes:
        out["note"] = " ".join(notes)
    return out
