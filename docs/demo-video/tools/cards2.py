import asyncio, os, json, pathlib
from playwright.async_api import async_playwright
D = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(D, "cards"); os.makedirs(OUT, exist_ok=True)

# (segment, title, subtitle)
CAPS = [
    ("intro", "ישראל בתלת-ממד", "ים המלח ומצדה, עם הגזמת גובה"),
    ("ui", "הכול במקום אחד", "סרגל ניווט, רשימת כלים, וחיפוש שמוצא מקומות, כלים ושכבות"),
    ("bases", "מפות רקע", "תבליט, צילום אוויר, OSM, וצילום האוויר של 2015"),
    ("timelapse", "לוויין לאורך זמן", "הנפשה של צילומי Sentinel-2 משנת 2016 ועד היום"),
    ("satlayers", "שכבות לוויין עדכניות", "צמחייה, לחות ומכ\"ם מהשבועות האחרונים"),
    ("explore", "הגובה של כל נקודה", "גובה מתחת לסמן, וכרטיס פרטים בלחיצה"),
    ("weather", "טמפרטורה ולחות עכשיו", "תחנות השירות המטאורולוגי ותחנות ביתיות, בזמן אמת"),
    ("section", "חתך גובה לאורך קו", "פרופיל לאורך כל קו: מירושלים אל ים המלח"),
    ("measure", "מדידה", "מרחק ושטח, באוויר או לאורך הדרך, עם עליות וירידות"),
    ("ride", "תכנון מסלול אופניים", "מסלולים עם פרופיל גובה והורדת GPX"),
    ("viewshed", "מה רואים מכאן?", "כל השטח שנראה מקרן הכרמל, ברדיוס 20 ק\"מ"),
    ("peaks", "אילו הרים רואים באופק", "רשימת פסגות ופנורמה שאפשר לגלגל"),
    ("drainage", "נחלים ואגני ניקוז", "ערוצים, קווי פרשת מים ואגן ההיקוות של נקודה"),
    ("sun", "אור וצל לפי השמש", "הצל שההרים מטילים בכל שעה ובכל תאריך"),
    ("realestate", "מחירי דיור וכרטיס חלקה", "מחיר למ\"ר, עסקאות אחרונות, ופשיעה ביחס לסביבה"),
    ("buildings", "גובה בניינים", "גובה הגג מעל פני הים, לפי מספר הקומות"),
    ("over", "אלף שכבות מידע", "כל שכבה גאוגרפית מ\"גרסאות לעם\": מעיינות, שמורות ועוד"),
    ("flightsnap", "טיסה וירטואלית", "לאורך כביש או נחל, עם מבט לכל כיוון, והקלטה לסרטון"),
    ("export", "מודל תלת-ממדי להדפסה", "DXF, OBJ, STL או GeoTIFF לכל שטח שתסמנו"),
    ("share", "שיתוף בקישור", "הקישור שומר את כל התצוגה, ופותח אותה מחדש בדיוק כך"),
]
FONT = "Rubik, 'Segoe UI', Arial, sans-serif"
FONTCSS = "<link rel='stylesheet' href='https://fonts.googleapis.com/css2?family=Rubik:wght@400;500;700&display=block'>"

def cap_html(t, s, phone=False):
    w, h = (1080, 1920) if phone else (1920, 1080)
    top = 330 if phone else 92
    fs1, fs2 = (64, 36) if phone else (50, 27)
    return f"""<html dir="rtl"><head>{FONTCSS}</head><body style="margin:0;width:{w}px;height:{h}px;background:transparent">
<div style="position:absolute;top:{top}px;left:0;right:0;display:flex;justify-content:center">
<div style="direction:rtl;text-align:center;font-family:{FONT};background:rgba(4,78,102,.9);color:#fff;border-radius:22px;padding:16px 38px 18px;box-shadow:0 6px 30px rgba(0,0,0,.35);max-width:{w-120}px">
<div style="font-size:{fs1}px;font-weight:700;line-height:1.15">{t}</div>
<div style="font-size:{fs2}px;opacity:.92;margin-top:6px;line-height:1.3">{s}</div></div></div></body></html>"""

def card_html(bg, lines, phone=False):
    w, h = (1080, 1920) if phone else (1920, 1080)
    bgu = pathlib.Path(bg).as_uri()
    big = 150 if phone else 140
    return f"""<html dir="rtl" style="overflow:hidden"><head>{FONTCSS}</head><body style="margin:0;width:{w}px;height:{h}px;overflow:hidden;font-family:{FONT}">
<div style="position:fixed;top:-40px;left:-40px;width:calc(100% + 80px);height:calc(100% + 80px);background:url('{bgu}') center/cover;filter:blur(6px) brightness(.45)"></div>
<div style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;direction:rtl">
<div style="font-size:{big}px;font-weight:700;text-shadow:0 4px 30px rgba(0,0,0,.5)">{lines[0]}</div>
<div style="font-size:{big*0.32:.0f}px;margin-top:14px;opacity:.95;max-width:{w-160}px">{lines[1]}</div>
<div style="font-size:{big*0.30:.0f}px;margin-top:46px;direction:ltr;background:#065B76;padding:12px 34px;border-radius:40px;font-weight:600">{lines[2]}</div>
</div></body></html>"""

def title_html(bg, t, sub, num, phone=False):
    w, h = (1080, 1920) if phone else (1920, 1080)
    bgu = pathlib.Path(bg).as_uri()
    fs1, fs2 = (104, 44) if phone else (112, 40)
    return f"""<html dir="rtl" style="overflow:hidden"><head>{FONTCSS}</head><body style="margin:0;width:{w}px;height:{h}px;overflow:hidden;font-family:{FONT}">
<div style="position:fixed;top:-40px;left:-40px;width:calc(100% + 80px);height:calc(100% + 80px);background:url('{bgu}') center/cover;filter:blur(5px) brightness(.42)"></div>
<div style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;direction:rtl;padding:0 70px">
<div style="font-size:{fs2*0.8:.0f}px;letter-spacing:2px;background:#065B76;border-radius:30px;padding:6px 22px;margin-bottom:26px;direction:ltr">{num}</div>
<div style="font-size:{fs1}px;font-weight:700;line-height:1.1;text-shadow:0 4px 30px rgba(0,0,0,.6)">{t}</div>
<div style="font-size:{fs2}px;margin-top:22px;opacity:.95;max-width:{w-200}px;line-height:1.35">{sub}</div>
</div></body></html>"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(channel="chrome", headless=True)
        for phone in (False, True):
            w, h = (1080, 1920) if phone else (1920, 1080)
            pg = await b.new_page(viewport={"width": w, "height": h})
            sfx = "_p" if phone else ""
            for seg, t, s in CAPS:
                f = os.path.join(OUT, f"cap_{seg}{sfx}.html"); open(f, "w", encoding="utf-8").write(cap_html(t, s, phone))
                await pg.goto(pathlib.Path(f).as_uri()); await pg.screenshot(path=os.path.join(OUT, f"cap_{seg}{sfx}.png"), omit_background=True)
            for i, (seg, t, sub) in enumerate(CAPS):
                bg = os.path.join(D, "frames", seg, "00000.jpg")
                f = os.path.join(OUT, f"title_{seg}{sfx}.html"); open(f, "w", encoding="utf-8").write(title_html(bg, t, sub, f"{i+1} / {len(CAPS)}", phone))
                await pg.goto(pathlib.Path(f).as_uri()); await asyncio.sleep(0.5)
                await pg.screenshot(path=os.path.join(OUT, f"title_{seg}{sfx}.png"))
            for name, bg, lines in [
                ("open", os.path.join(D, "frames", "intro", "00200.jpg"), ["מפה לעם", "מפה תלת-ממדית של ישראל, עם כלים לטיילים, רוכבים, מתכננים וסקרנים", "omap.org.il"]),
                ("close", os.path.join(D, "frames", "flightsnap", "00400.jpg"), ["מפה לעם", "חינם, בדפדפן, במחשב ובטלפון. בלי הרשמה", "omap.org.il"]),
            ]:
                f = os.path.join(OUT, f"card_{name}{sfx}.html"); open(f, "w", encoding="utf-8").write(card_html(bg, lines, phone))
                await pg.goto(pathlib.Path(f).as_uri()); await asyncio.sleep(0.3)
                await pg.screenshot(path=os.path.join(OUT, f"card_{name}{sfx}.png"))
        await b.close()
    json.dump(CAPS, open(os.path.join(OUT, "caps.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
asyncio.run(main())
