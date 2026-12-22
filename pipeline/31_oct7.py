"""The October 7 and Iron Swords war locations of oct7database.com, for the tool "oct7" (static/js/oct7.js).

oct7database.com is a volunteer database (Dr. Yuval Harpaz and partners), NOT an official source.
Its owners approved showing it in מפה לעם (Guy, 2026-12-22). Their published map
(https://info.oct7database.com/iron_swords_locations, GitHub Pages) carries every person with the
place they were hurt or taken, in a script: PEOPLE, CIRCLES (regional clusters, where exact places
are known to them but not shown) and POLYGONS (neighbourhoods, for people killed or taken at home in
the Gaza border communities, whose addresses were not published). The coordinates are kept only in
their Google sheet, so the published page is the only public source of them; the other columns
(age, residence) come from data/oct7database.csv in their public GitHub repo yuval-harpaz/alarms.

What this keeps (sensitivity rules, docs/oct7-plugin-research.md):
  * people who died (killed, killed in captivity, bodies taken): name, role, front, dates, the
    place as they place it, the death place when it differs, the source link they give, age and
    residence. Placement is never made finer than theirs: a neighbourhood stays the neighbourhood's
    middle with its outline, a cluster stays the cluster's middle.
  * hostages who came back alive (released, rescued, also the one who died after release): NO
    names, no person rows. Only a count per place of abduction (and per front and date).
  * never: notes about captivity, family links, photos, the dogs map.

Output (static/data/oct7.json, force-added past the data/ ignore):
  u   build date, src the page read, n people read
  st  status labels, ro role labels, fr front labels (lists, indexed by the rows)
  p   people who died: {i pid, n name, d event day, x death day (days since 1970, x absent when
      unknown), s status, r role, f front, l place, dl death place (when different), c [lng, lat],
      k precision e exact / a approximate / n neighbourhood / c cluster, dc [lng, lat] death point,
      dk its precision, a area index (neighbourhood), u source url, us source name, ag age, re residence}
  h   abduction places of hostages who survived: {l place, c, k, a?, n count, d first event day,
      f front, rs rescued, ld died after release}
  ar  neighbourhood outlines [{n name, g [[lng, lat]...]}]

Usage: python -I pipeline/31_oct7.py static/data/oct7.json [--cache <dir>]
Rerun monthly (they update almost daily); the tool says the build date.
"""
import csv
import io
import json
import os
import sys
import time
import urllib.request
from datetime import date

PAGE = "https://info.oct7database.com/iron_swords_locations"
CSV = "https://raw.githubusercontent.com/yuval-harpaz/alarms/master/data/oct7database.csv"
HDR = {"User-Agent": "Mozilla/5.0 (omap.org.il pipeline)"}

DEAD = {
    "killed": "רצח או נפילה",
    "kidnapped; killed; returned": "חטיפה ומוות בשבי, הגופה הושבה בהסכם",
    "kidnapped; killed; retrieved": "חטיפה ומוות בשבי, הגופה חולצה",
    "killed; kidnapped; returned": "רצח וחטיפת הגופה, הושבה בהסכם",
    "killed; kidnapped; retrieved": "רצח וחטיפת הגופה, חולצה",
}
ALIVE = {"kidnapped; released", "kidnapped; rescued", "kidnapped; released; died"}
FRONT = {"Gaza": "עזה", "North": "צפון", "West Bank": "יהודה ושומרון", "Home": "עורף", "Other": "אחר",
         "Iran": "איראן", "Jordan": "ירדן", "Accident": "תאונה", "Yemen": "תימן", "Iraq": "עיראק"}


def get(url, cache, name):
    path = cache and os.path.join(cache, name)
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return f.read()
    with urllib.request.urlopen(urllib.request.Request(url, headers=HDR), timeout=120) as r:
        text = r.read().decode("utf-8")
    if path:
        os.makedirs(cache, exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    return text


def array(text, name):
    """The JSON value after `const <name> = ` in the page's script."""
    key = f"const {name} = "
    i = text.find(key)
    if i < 0:
        raise SystemExit(f"{name} not found in the page: their map changed, look at it again")
    v, _ = json.JSONDecoder().raw_decode(text, i + len(key))
    return v


def day(s):
    try:
        y, m, d = (int(x) for x in str(s)[:10].split("-"))
        return (date(y, m, d) - date(1970, 1, 1)).days
    except (ValueError, TypeError):
        return None


def r6(x):
    return round(float(x), 5)


def main():
    out = sys.argv[1]
    cache = sys.argv[sys.argv.index("--cache") + 1] if "--cache" in sys.argv else None
    page = get(PAGE, cache, "iron_swords_locations.html")
    people, circles, polys = array(page, "PEOPLE"), array(page, "CIRCLES"), array(page, "POLYGONS")
    rows = {r["pid"].strip(): r for r in csv.DictReader(io.StringIO(get(CSV, cache, "oct7database.csv")))}

    circ = {c["name_he"]: (r6(c["lon"]), r6(c["lat"])) for c in circles}
    areas, aidx = [], {}
    for p in polys:
        ring = [[r6(x), r6(y)] for x, y in p["ring"]]
        aidx[p["name_he"]] = len(areas)
        areas.append({"n": p["name_he"], "g": ring})

    def middle(ring):
        pts = ring[:-1] if ring[0] == ring[-1] else ring
        return [r6(sum(q[0] for q in pts) / len(pts)), r6(sum(q[1] for q in pts) / len(pts))]

    st, ro, fr = list(DEAD.values()), [], []
    def idx(lst, v):
        if v not in lst:
            lst.append(v)
        return lst.index(v)

    dead, alive, skipped = [], {}, {"status": 0, "place": 0}
    for p in people:
        s = p.get("s", "")
        # where: their own point (red event, blue abduction), else the neighbourhood, else the cluster
        pt, k, a = p.get("red") or p.get("blue"), "e", None
        if pt:
            c = [r6(pt[1]), r6(pt[0])]
            if p.get("ap"):
                k = "a"
        elif p.get("poly") in aidx:
            a = aidx[p["poly"]]
            c, k = middle(areas[a]["g"]), "n"
        elif p.get("circ") in circ:
            c, k = list(circ[p["circ"]]), "c"
        else:
            skipped["place"] += 1
            continue
        front = FRONT.get(p.get("f"), p.get("f") or "לא צוין")
        if s in ALIVE:
            key = (p.get("loc") or "", k, a if a is not None else tuple(c))
            h = alive.get(key)
            if not h:
                h = alive[key] = {"l": p.get("loc") or "", "c": c, "k": k, "n": 0, "d": day(p.get("d")), "f": idx(fr, front), "rs": 0, "ld": 0}
                if a is not None:
                    h["a"] = a
            h["n"] += 1
            d0 = day(p.get("d"))
            if d0 is not None and (h["d"] is None or d0 < h["d"]):
                h["d"] = d0
            h["rs"] += s == "kidnapped; rescued"
            h["ld"] += s == "kidnapped; released; died"
            continue
        if s not in DEAD:
            skipped["status"] += 1
            continue
        o = {"i": p["p"], "n": p.get("n", ""), "d": day(p.get("d")), "s": st.index(DEAD[s]),
             "r": idx(ro, p.get("r") or "לא צוין"), "f": idx(fr, front), "l": p.get("loc", ""), "c": c, "k": k}
        x = day(p.get("dd"))
        if x is not None:
            o["x"] = x
        if a is not None:
            o["a"] = a
        if p.get("dloc") and p.get("dloc") != p.get("loc"):
            o["dl"] = p["dloc"]
        if p.get("white"):
            o["dc"], o["dk"] = [r6(p["white"][1]), r6(p["white"][0])], "e"
        elif p.get("dcirc") in circ:
            o["dc"], o["dk"] = list(circ[p["dcirc"]]), "c"
            o.setdefault("dl", p["dcirc"])
        if str(p.get("url", "")).startswith("https://"):
            o["u"] = p["url"]
            if p.get("src"):
                o["us"] = p["src"]
        row = rows.get(str(p["p"]))
        if row:
            if (row.get("Age") or "").strip().isdigit():
                o["ag"] = int(row["Age"])
            if (row.get("Residence") or "").strip():
                o["re"] = row["Residence"].strip()
        dead.append(o)

    # survivors' places: never fewer than... a count, no names. A place with one survivor is still
    # a count of one, as on their own map (it shows each of them by name).
    data = {"u": date.today().isoformat(), "src": PAGE, "n": len(people), "st": st, "ro": ro, "fr": fr,
            "p": dead, "h": list(alive.values()), "ar": areas}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(people)} people read: {len(dead)} who died, {sum(h['n'] for h in alive.values())} survivors in "
          f"{len(alive)} places, {len(areas)} neighbourhoods; skipped {skipped}; "
          f"{os.path.getsize(out) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
