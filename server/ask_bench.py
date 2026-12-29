"""A fixed set of free questions with checks, to see that the free question still works.

Run by an admin from the analysis page (POST /api/analysis/ask/bench), on the server where the
model's key is. Each question goes through the same path as a person's (ask._ask), charged to a
bench account, not the admin's; then the recipe is checked and run. Checks are loose on purpose:
the model may build a recipe its own way, so we look for what any right answer must have.

    expect:
      source    the first step's source, or "over:" for any OVER layer
      ops       steps that must be there
      filter    [[field, text]]: a filter step on that field whose value holds the text
      by        a group step by this field
      near      {mode, from ("over:" or a source), within: [min, max] metres, where: [field, text],
                 where_text: a text some near condition's value must hold, on any field}
      rows      [min, max] rows when run (max may be None)
      join      a join step from this built-in source (or a list: from each of them); not_join: no join from it (a regional
                council joined to settlements by name got a village's population)
      floor     a filter on the population (or j_population) field with > or >= at least this
      top_pop   the first row of the result has a population (any column named so) of at least this
      no_dup    no two result rows share an institution code, or name and place (stacked layers)
      no_null_key  no result row whose group key is empty
      says      the answer's explain holds at least one of these texts
      agg       [fn, field text]: a group step aggregates with fn on a field containing the text (["distinct",
                "FictiveIDNumber"] once OVER serves the police tables: a case there has several rows)
      map       what the result looks like on the page (check_map)
    field: the subject a case belongs to (welfare, education, law, planning, transport, health,
    environment), for showing passing questions as examples by field.
      norecipe  the question is out of scope: a polite answer without a recipe is the pass
"""

import json
import secrets
import threading
import time

from . import analysis, ask

ACCOUNT = "bench@omap.org.il"

CASES = [
    {"id": "welfare_by_town", "q": "כמה מסגרות רווחה יש בכל יישוב?",
     "expect": {"source": "welfare", "ops": ["group"], "by": "town", "rows": [100, None], "map": {"areas": True, "value": True}}},
    {"id": "elderly_per_1000", "q": "כמה מסגרות לקשישים יש לכל 1,000 תושבים בכל יישוב?",
     "expect": {"source": "welfare", "ops": ["group", "ratio"], "filter": [["audience", "ותיקים"]], "rows": [20, None], "map": {"areas": True, "size_differs": True}}},
    {"id": "elderly_far_pharmacy", "q": "אילו מסגרות לקשישים רחוקות יותר מקילומטר וחצי מבית מרקחת?",
     "expect": {"source": "welfare", "ops": ["near"], "filter": [["audience", "ותיקים"]],
                "near": {"mode": "none", "from": "over:", "within": [1400, 1600]}, "rows": [1, None], "map": {"context": True}}},
    {"id": "big_schools", "q": "בתי ספר עם יותר מ-1,000 תלמידים",
     "expect": {"source": "schools", "filter": [["pupils", "1000"]], "rows": [20, None]}},
    {"id": "pupils_by_stream", "q": "כמה תלמידים יש בכל זרם חינוך?",
     "expect": {"source": "schools", "ops": ["group"], "by": "stream", "rows": [3, 12]}},
    {"id": "class_size_top20", "q": "20 הרשויות עם גודל הכיתה הממוצע הגבוה ביותר",
     "expect": {"source": "schools", "ops": ["group", "sort", "limit"], "by": "authority", "rows": [20, 20], "map": {"areas": True}}},
    {"id": "weak_tipuach", "q": "בתי ספר במדד טיפוח חלש, לפי רשות",
     "expect": {"source": "schools", "ops": ["group"], "filter": [["tipuach", "חלש"]], "by": "authority", "rows": [10, None], "map": {"areas": True}}},
    {"id": "verdicts_by_year", "q": "כמה פסקי דין של המפקחים על רישום מקרקעין ניתנו בכל שנה?",
     "expect": {"source": "verdicts", "ops": ["group"], "by": "year", "rows": [5, None]}},
    {"id": "verdicts_top_towns", "q": "באילו יישובים יש הכי הרבה פסקי דין של המפקחים על רישום מקרקעין?",
     "expect": {"source": "verdicts", "ops": ["group", "sort"], "by": "town", "rows": [5, None], "map": {"areas": True}}},
    {"id": "schools_near_youth", "q": "לכל בית ספר, כמה מסגרות רווחה לילדים ונוער יש עד 500 מטר ממנו?",
     "expect": {"source": "schools", "ops": ["near"],
                "near": {"mode": "count", "from": "welfare", "within": [500, 500], "where": ["audience", "ילדים"]}, "rows": [1000, None], "map": {"value": True}}},
    {"id": "disability_nearest_school", "q": "מה המרחק מכל מסגרת לאנשים עם מוגבלות לבית הספר הקרוב?",
     "expect": {"source": "welfare", "ops": ["near"], "filter": [["audience", "מוגבלות"]],
                "near": {"mode": "nearest"}, "rows": [100, None], "map": {"scale": "dist"}}},
    {"id": "statareas_no_highschool", "q": "תציג לי במפה את האזורים הסטטיסטיים שבהם אין שום מוסד חינוכי תיכוני",
     "expect": {"source": "over:", "ops": ["near"],
                "near": {"mode": "none", "within": [1, 50], "where_text": "עליונה"}, "rows": [1500, None], "map": {"shapes": True, "context": True}}},
    {"id": "big_towns_ratio", "q": "ביישובים מעל 50 אלף תושבים, כמה מקומות במסגרות רווחה יש לכל 1,000 תושבים? מהגבוה לנמוך",
     "expect": {"source": "welfare", "ops": ["group", "join", "ratio", "sort"], "rows": [10, 40], "map": {"areas": True, "size_differs": True}}},
    {"id": "bus_stops_by_town", "q": "כמה תחנות אוטובוס יש בכל יישוב?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [50, None], "map": {"areas": True}}},
    {"id": "pharmacies_by_town", "q": "כמה בתי מרקחת יש בכל יישוב?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [20, None], "map": {"areas": True}}},
    {"id": "english", "q": "Number of schools per local authority, largest first",
     "expect": {"source": "schools", "ops": ["group", "sort"], "by": "authority", "rows": [50, None], "map": {"areas": True}}},
    {"id": "out_of_scope", "q": "מה מזג האוויר מחר בתל אביב?",
     "expect": {"norecipe": True}},
    # harder questions (2026-12-19, docs/ask-quality-plan.md): OVER layers by authority and per
    # capita, nearness with real distances, trends, top N, areas, and a second out-of-scope one
    {"id": "shelters_by_authority", "field": "planning", "q": "כמה מקלטים יש בכל רשות מקומית?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [50, None], "map": {"areas": True, "value": True}}},
    {"id": "shelters_per_capita", "field": "planning", "q": "באילו רשויות יש הכי מעט מקלטים לכל 1,000 תושבים?",
     "expect": {"source": "over:", "ops": ["group", "ratio", "sort"], "rows": [30, None], "map": {"areas": True, "size_differs": True}}},
    {"id": "bus_stops_per_capita", "field": "transport", "q": "כמה תחנות אוטובוס יש לכל 1,000 תושבים בכל יישוב?",
     "expect": {"source": "over:", "ops": ["group", "join", "ratio"], "rows": [50, None], "map": {"areas": True, "size_differs": True}}},
    {"id": "pharmacies_per_capita_en", "field": "health", "q": "Which towns have the most pharmacies per 1,000 residents?",
     "expect": {"source": "over:", "ops": ["group", "join", "ratio", "sort"], "rows": [30, None], "map": {"areas": True}}},
    {"id": "kindergartens_by_town", "field": "education", "q": "כמה גני ילדים יש בכל יישוב?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [100, None], "map": {"areas": True}}},
    {"id": "statareas_far_kindergarten", "field": "education", "q": "אילו אזורים סטטיסטיים רחוקים יותר מ-800 מטר מגן הילדים הקרוב?",
     "expect": {"source": "over:", "ops": ["near"], "near": {"mode": "none", "from": "over:", "within": [700, 900]}, "rows": [1, None], "map": {"shapes": True}}},
    {"id": "elementary_far_clinic", "field": "health", "q": "אילו בתי ספר יסודיים נמצאים יותר משני קילומטרים מבית המרקחת הקרוב?",
     "expect": {"source": "schools", "ops": ["near"], "filter": [["stage", "יסודי"]],
                "near": {"mode": "none", "from": "over:", "within": [1900, 2100]}, "rows": [1, None]}},
    {"id": "elderly_pharmacies_1km", "field": "welfare", "q": "לכל מסגרת לאזרחים ותיקים, כמה בתי מרקחת יש עד קילומטר ממנה?",
     "expect": {"source": "welfare", "ops": ["near"], "filter": [["audience", "ותיקים"]],
                "near": {"mode": "count", "from": "over:", "within": [1000, 1000]}, "rows": [100, None], "map": {"value": True}}},
    {"id": "accidents_by_year", "field": "transport", "q": "איך השתנה מספר תאונות הדרכים עם נפגעים משנה לשנה?",
     "expect": {"source": "over:", "ops": ["group", "sort"], "rows": [3, 20]}},
    {"id": "accidents_top10_towns", "field": "transport", "q": "10 הערים עם הכי הרבה תאונות דרכים",
     "expect": {"source": "over:", "ops": ["group", "sort", "limit"], "rows": [10, 10], "map": {"areas": True}}},
    {"id": "antennas_by_company", "field": "environment", "q": "כמה אנטנות סלולריות פעילות יש לכל חברה?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [2, 12]}},
    {"id": "jerusalem_capacity_by_type", "field": "welfare", "q": "כמה מקומות יש במסגרות הרווחה בירושלים, לפי סוג מסגרת?",
     "expect": {"source": "welfare", "ops": ["group"], "filter": [["town", "ירושלים"]], "by": "type", "rows": [5, None]}},
    {"id": "top_authorities_pupils", "field": "education", "q": "20 הרשויות עם הכי הרבה תלמידים, וכמה תלמידים בממוצע לבית ספר בכל אחת",
     "expect": {"source": "schools", "ops": ["group", "sort", "limit"], "by": "authority", "rows": [20, 20], "map": {"areas": True}}},
    {"id": "class_size_by_stream", "field": "education", "q": "השוואה בין זרמי החינוך: כמה תלמידים בכיתה בממוצע בכל זרם?",
     "expect": {"source": "schools", "ops": ["group"], "by": "stream", "rows": [3, 12]}},
    {"id": "verdicts_since_2020", "field": "law", "q": "באילו יישובים ניתנו הכי הרבה פסקי דין של המפקחים על רישום מקרקעין מאז 2020?",
     "expect": {"source": "verdicts", "ops": ["group", "sort"], "filter": [["year", "2020"]], "by": "town", "rows": [3, None]}},
    {"id": "verdicts_by_office", "field": "law", "q": "כמה פסקי דין של המפקחים על רישום מקרקעין ניתנו בכל לשכה?",
     "expect": {"source": "verdicts", "ops": ["group"], "by": "office", "rows": [2, 20]}},
    {"id": "socio_by_town", "field": "welfare", "q": "מה האשכול החברתי-כלכלי הממוצע של האזורים הסטטיסטיים בכל יישוב?",
     "expect": {"source": "over:", "ops": ["group"], "rows": [100, None], "map": {"areas": True}}},
    {"id": "statareas_many_toddlers", "field": "planning", "q": "באילו אזורים סטטיסטיים גרים יותר מ-1,000 ילדים בגיל 0 עד 4?",
     "expect": {"source": "over:", "filter": [["age_0_4", "1000"]], "rows": [1, None], "map": {"shapes": True}}},
    {"id": "out_of_scope_person", "field": "other", "q": "מה הכתובת של משה כהן מחיפה?",
     "expect": {"norecipe": True}},
    # the prod round of 2026-12-19 (10 questions on 8913f11): each case checks what went wrong there
    {"id": "pharmacies_per_authority", "field": "health", "q": "כמה בתי מרקחת יש לכל 1,000 תושבים בכל רשות?",
     "expect": {"source": "over:", "ops": ["ratio"], "join": "authorities", "not_join": "settlements",
                "top_pop": 2000, "rows": [50, None]}},
    {"id": "elderly_frames_per_capita", "field": "welfare", "q": "באילו יישובים יש הכי הרבה מסגרות רווחה לאזרחים ותיקים ביחס לאוכלוסייה?",
     "expect": {"source": "welfare", "ops": ["ratio"], "filter": [["audience", "ותיקים"]], "floor": 1000, "top_pop": 1000, "rows": [10, None]}},
    {"id": "schools_near_fuel", "field": "education", "q": "אילו בתי ספר נמצאים פחות מ-500 מטר מתחנת דלק?",
     "expect": {"ops": ["near"], "near": {"mode": "any", "within": [400, 600]}, "no_dup": True, "rows": [300, 2500]}},
    {"id": "roman_sites_by_council", "field": "planning", "q": "כמה אתרים ארכיאולוגיים מהתקופה הרומית יש בכל מועצה אזורית?",
     "expect": {"says": ["רשות העתיקות", "רישיון", "אסור", "לא ניתן"]}},
    {"id": "kindergartens_far_clinic", "field": "education", "q": "אילו גני ילדים רחוקים יותר מ-2 קילומטר מכל מרפאה?",
     "expect": {"ops": ["near"], "near": {"mode": "none", "within": [1800, 2200]}, "no_null_key": True, "rows": [1, None]}},
    {"id": "kindergartens_per_capita", "field": "education", "q": "כמה גני ילדים יש לכל 1,000 תושבים בכל יישוב?",
     "expect": {"source": "over:govmap_18_5e512807_af3fceaf", "ops": ["group", "join", "ratio"], "floor": 1000, "top_pop": 1000, "rows": [50, None]}},
    {"id": "kindergartens_near_bus", "field": "education", "q": "אילו גני ילדים נמצאים ליד תחנת אוטובוס?",
     "expect": {"source": "over:govmap_18_5e512807_af3fceaf", "ops": ["near"], "rows": [1, None]}},
    {"id": "verdicts_by_year_2", "field": "law", "q": "כמה פסקי דין של המפקחים ניתנו בכל שנה?",
     "expect": {"source": "verdicts", "by": "year", "rows": [3, None]}},
    {"id": "bus_stops_by_city", "field": "transport", "q": "כמה תחנות אוטובוס יש בכל עיר?",
     "expect": {"source": "over:", "ops": ["group"], "no_null_key": True, "rows": [100, None]}},
    {"id": "weather_out_of_scope", "field": "other", "q": "איזה מזג אוויר יהיה מחר בתל אביב?",
     "expect": {"norecipe": True}},
    # crime (2026-12-19: "OVER has no crime data"; the police tables have no geometry)
    {"id": "car_theft_per_capita_town", "field": "law", "q": "איפה יש הכי הרבה גניבות רכב יחסית למספר התושבים, ברמת יישוב",
     "expect": {"source": "crime", "ops": ["group", "join", "ratio"], "filter": [["type", "רכב"]], "join": "settlements",
                "floor": 1000, "top_pop": 1000, "rows": [30, None]}},
    {"id": "burglary_by_stat_area", "field": "law", "q": "באילו אזורים סטטיסטיים בתל אביב היו הכי הרבה התפרצויות לדירות?",
     "expect": {"source": "crime_areas", "ops": ["group", "sort"], "filter": [["town", "תל אביב"], ["type", "התפרצות"]], "by": "area", "rows": [10, None]}},
    {"id": "violence_trend", "field": "law", "q": "איך השתנה מספר תיקי האלימות בישראל משנה לשנה?",
     "expect": {"source": ["crime_series", "crime_groups"], "ops": ["group"], "by": "year", "filter": [["group", "גוף"]], "rows": [4, 17]}},
    {"id": "crime_since_2010_town", "field": "law", "q": "איך השתנה מספר תיקי הפשיעה לכל 1,000 תושבים בלוד מאז 2010?",
     "expect": {"source": "crime_series", "ops": ["ratio"], "filter": [["town", "לוד"], ["group", "כל העבירות"]], "rows": [16, 17]}},
    {"id": "crime_per_capita_stat_area_2022", "field": "law", "q": "כמה תיקי פשיעה יש לכל 1,000 תושבים בכל אזור סטטיסטי לפי החלוקה של 2022?",
     "expect": {"source": "crime_area_groups", "ops": ["group", "join", "ratio"], "join": ["stat_area_xwalk", "stat_areas_2022"],
                "filter": [["group", "כל העבירות"]], "floor": 300, "top_pop": 300, "rows": [900, 1300], "says": ["פוצל", "פיצול", "2011"]}},
    {"id": "pop_2024_by_stat_area_2011", "field": "other", "q": "מה האוכלוסייה של 2024 בכל אזור סטטיסטי של 2011?",
     "expect": {"source": "stat_areas_2022", "ops": ["group", "join"], "join": "stat_area_xwalk", "by": "area_code", "rows": [1500, 2000]}},
    {"id": "crime_per_capita_stat_area", "field": "law", "q": "באילו אזורים סטטיסטיים בחיפה יש הכי הרבה תיקי פשיעה ביחס לאוכלוסייה?",
     "expect": {"source": "crime_area_groups", "ops": ["group", "join", "ratio"], "join": "stat_areas", "filter": [["town", "חיפה"]],
                "floor": 300, "top_pop": 300, "rows": [20, None]}},
    {"id": "welfare_per_authority", "field": "welfare", "q": "כמה מסגרות רווחה יש לכל 1,000 תושבים בכל רשות מקומית?",
     "expect": {"source": "welfare", "ops": ["ratio"], "join": "authorities", "not_join": "settlements", "top_pop": 2000, "rows": [50, None]}},
]


FIELDS = {"welfare_by_town": "welfare", "elderly_per_1000": "welfare", "elderly_far_pharmacy": "welfare",
          "big_schools": "education", "pupils_by_stream": "education", "class_size_top20": "education",
          "weak_tipuach": "education", "verdicts_by_year": "law", "verdicts_top_towns": "law",
          "schools_near_youth": "education", "disability_nearest_school": "welfare",
          "statareas_no_highschool": "education", "big_towns_ratio": "welfare", "bus_stops_by_town": "transport",
          "pharmacies_by_town": "health", "english": "education", "out_of_scope": "other"}
for _c in CASES:
    _c.setdefault("field", FIELDS.get(_c["id"], ""))


def _has(v, text):
    vals = v if isinstance(v, list) else [v]
    return any(str(text) in str(x).replace(",", "") for x in vals)


def check(case, recipe, rows, res=None, answer=None):
    """-> list of failed checks (empty is a pass). res: the run's result; answer: ask's answer."""
    e, bad = case["expect"], []
    steps = (recipe or {}).get("steps") or []
    if e.get("says"):
        text = str((answer or {}).get("explain") or "") + " " + " ".join(a.get("explain") or "" for a in (answer or {}).get("alternatives") or [])
        if not any(w in text for w in e["says"]):
            bad.append(f"ההסבר לא אומר אף אחד מ: {', '.join(e['says'])}")
        if not steps and len(e) == 1:
            return bad
    if e.get("norecipe"):
        return ["בנה מתכון לשאלה שאין לה מתכון"] if steps else []
    if not steps:
        return ["אין מתכון"]
    src = str(steps[0].get("from") or "")
    if "source" in e and not (src.startswith("over:") if e["source"] == "over:" else src in ([e["source"]] if isinstance(e["source"], str) else e["source"])):
        bad.append(f"מקור {src or '?'} ולא {e['source']}")
    ops = {s.get("op") for s in steps}
    for op in e.get("ops", []):
        if op not in ops:
            bad.append(f"חסר שלב {op}")
    conds = [c for s in steps if s.get("op") == "filter" for c in (s.get("where") or []) if isinstance(c, list) and len(c) >= 2]
    for f, text in e.get("filter", []):
        if not any(c[0] == f and len(c) > 2 and _has(c[2], text) for c in conds):
            bad.append(f"אין סינון {f} עם {text}")
    if "by" in e and not any(s.get("op") == "group" and e["by"] in (s.get("by") or []) for s in steps):
        bad.append(f"אין קיבוץ לפי {e['by']}")
    n = e.get("near")
    if n:
        near = [s for s in steps if s.get("op") == "near"]
        s = near[0] if near else {}
        if near:
            if n.get("mode") and s.get("mode") != n["mode"]:
                bad.append(f"קרבה במצב {s.get('mode')} ולא {n['mode']}")
            fr = str(s.get("from") or "")
            if n.get("from") and not (fr.startswith("over:") if n["from"] == "over:" else fr == n["from"]):
                bad.append(f"קרבה מול {fr} ולא {n['from']}")
            w = n.get("within")
            if w and not (w[0] <= (s.get("within") or 0) <= w[1]):
                bad.append(f"טווח {s.get('within')} מ' ולא {w[0]}-{w[1]}")
            if n.get("where_text") and not any(isinstance(c, list) and len(c) > 2 and _has(c[2], n["where_text"]) for c in (s.get("where") or [])):
                bad.append(f"קרבה בלי סינון עם {n['where_text']}")
            if n.get("where"):
                f, text = n["where"]
                if not any(c[0] == f and len(c) > 2 and _has(c[2], text) for c in (s.get("where") or []) if isinstance(c, list)):
                    bad.append(f"קרבה בלי סינון {f} עם {text}")
    if e.get("agg"):
        fn, ft = e["agg"]
        if not any(a.get("fn") == fn and ft in str(a.get("field") or "") for s in steps if s.get("op") == "group" for a in s.get("agg") or []):
            bad.append(f"אין צבירה {fn} על {ft}")
    joins = [s.get("from") for s in steps if s.get("op") == "join"]
    for j in ([e["join"]] if isinstance(e.get("join"), str) else e.get("join") or []):
        if j not in joins:
            bad.append(f"אין חיבור ל-{j}")
    if e.get("not_join") and e["not_join"] in joins:
        bad.append(f"חיבור ל-{e['not_join']} (לפי שם, ולא לפי רשות)")
    if e.get("floor"):
        if not any(c[0] in ("population", "j_population", "Pop_Total") and len(c) > 2 and c[1] in (">", ">=")
                   and isinstance(c[2], (int, float)) and c[2] >= e["floor"] for c in conds):
            bad.append(f"אין רף אוכלוסייה של {e['floor']:,} לפחות")
    out_rows = (res or {}).get("rows") or []
    if e.get("top_pop") and out_rows:
        pop = next((out_rows[0].get(k) for k in ("population", "j_population", "Pop_Total") if k in out_rows[0]), None)
        if pop is None or pop < e["top_pop"]:
            bad.append(f"השורה הראשונה עם אוכלוסייה {pop}, פחות מ-{e['top_pop']:,}")
    if e.get("no_dup") and res:
        w = [x for x in ask._warnings(res, steps) if "repeat" in x]
        if w:
            bad.append("שורות כפולות בתוצאה (שכבה שנערמה)")
    if e.get("no_null_key") and out_rows:
        by = next((s.get("by") for s in reversed(steps) if s.get("op") == "group"), None) or []
        by = [by] if isinstance(by, str) else by
        if by and any(all(r.get(f) in (None, "") for f in by) for r in out_rows if all(f in r for f in by)):
            bad.append("קבוצה בלי מפתח (null) בתוצאה")
    r = e.get("rows")
    if r and rows is not None:
        lo, hi = r
        if rows < lo or (hi is not None and rows > hi):
            bad.append(f"{rows} שורות, ציפינו ל-{lo}{'-' + str(hi) if hi is not None else ' ומעלה'}")
    return bad


def check_map(case, res):
    """The map checks: what the result looks like on the analysis page (analysis.present)."""
    m, bad = case["expect"].get("map") or {}, []
    sh = res.get("show") or {}
    feats = (res.get("geo") or {}).get("features") or []
    if m.get("areas") and not res.get("areas") and not any(f["geometry"]["type"] != "Point" for f in feats):
        bad.append("במפה: יישובים כנקודות, לא כשטחים")
    if m.get("shapes") and not any(f["geometry"]["type"] != "Point" for f in feats):
        bad.append("במפה: נקודות במקום שטחים")
    if m.get("context") and not res.get("context"):
        bad.append("במפה: בלי השאר באפור")
    if m.get("value") and not sh.get("value"):
        bad.append("במפה: אין ערך לצביעה")
    if m.get("scale") and sh.get("scale") != m["scale"]:
        bad.append(f"במפה: סקאלה {sh.get('scale')}, ציפינו ל-{m['scale']}")
    if m.get("size_differs") and not (sh.get("size") and sh.get("size") != sh.get("value")):
        bad.append("במפה: גודל העיגול זהה לצבע או חסר")
    return bad


def _one(case):
    t0 = time.time()
    out = {"id": case["id"], "q": case["q"]}
    try:
        a = ask._ask(ACCOUNT, case["q"])
    except ask.AskError as e:
        a = {"recipe": None, "title": "", "explain": str(e), "cost": 0}
    except Exception as e:  # noqa: BLE001
        out.update(ok=False, fails=[f"שגיאה: {e!r}"[:200]], seconds=round(time.time() - t0, 1))
        return out
    rows, err, pres, res = None, None, None, None
    if a.get("recipe"):
        for _ in range(100):                     # an OVER layer may still be copying (up to 5 min)
            try:
                res = analysis.run(a["recipe"])
            except analysis.Loading:
                time.sleep(3)
                continue
            except Exception as e:  # noqa: BLE001
                err = str(e)[:200]
                break
            rows = res.get("n")
            for _ in range(20):                  # the authority outlines and the grey rest may still be copying
                pres = analysis.present(dict(res), a["recipe"]["steps"], a["recipe"].get("show"))
                if pres.get("context_of") and (case["expect"].get("map") or {}).get("context"):
                    try:
                        pres["context"] = analysis.context(a["recipe"])["features"] or None
                    except (analysis.Loading, analysis.RecipeError):
                        pass
                if not check_map(case, pres):
                    break
                time.sleep(5)
            break
        else:
            err = "השכבות עוד נטענו אחרי 5 דקות, לא נבדק מספר השורות"
    fails = check(case, a.get("recipe"), rows, res, a)
    if pres is not None:
        fails += check_map(case, pres)
    if err:
        fails.append(f"הרצה נכשלה: {err}")
    out.update(ok=not fails, fails=fails, rows=rows, title=a.get("title"), explain=a.get("explain"),
               assumptions=a.get("assumptions"), alternatives=len(a.get("alternatives") or []),
               layers=[l.get("title") for l in a.get("layers") or []],
               steps=(a.get("recipe") or {}).get("steps"), show=(pres or {}).get("show"), cost=a.get("cost"), seconds=round(time.time() - t0, 1))
    return out


_runs = {}   # id -> {"t", "done", "results": [...], "total"}
_lock = threading.Lock()


def start(only=None):
    """Runs the set (or the ids in only) in a thread, one question at a time. -> run id."""
    cases = [c for c in CASES if not only or c["id"] in only]
    with _lock:
        if any(not r["done"] for r in _runs.values()):
            raise ask.AskError("מבחן קודם עוד רץ.")
        rid = secrets.token_urlsafe(8)
        _runs[rid] = {"t": time.time(), "done": False, "results": [], "total": len(cases)}
    acct = ask.account(ACCOUNT)
    if acct["left"] < 1:
        ask.set_limit(ACCOUNT, round(acct["spent"] + 5, 2))   # the bench never runs dry on its own cap

    def work():
        for c in cases:
            with ask._gate:
                r = _one(c)
            with _lock:
                _runs[rid]["results"].append(r)
        with _lock:
            _runs[rid]["done"] = True
            last = dict(_runs[rid])
        try:
            print("ask bench:", sum(r["ok"] for r in last["results"]), "of", len(last["results"]), "passed",
                  json.dumps([r["id"] for r in last["results"] if not r["ok"]]), flush=True)
        except Exception:  # noqa: BLE001
            pass
    threading.Thread(target=work, daemon=True).start()
    return rid


def status(rid=None):
    with _lock:
        if rid is None:
            rid = max(_runs, key=lambda k: _runs[k]["t"]) if _runs else None
        r = _runs.get(rid)
        if not r:
            return None
        res = list(r["results"])
        return {"id": rid, "done": r["done"], "total": r["total"], "passed": sum(x["ok"] for x in res),
                "cost": round(sum(x.get("cost") or 0 for x in res), 3), "results": res,
                "seconds": int(time.time() - r["t"])}


def cases():
    return [{"id": c["id"], "q": c["q"], "field": c.get("field", "")} for c in CASES]
