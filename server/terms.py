"""The analysis environment's own privacy policy, its trial-stage notice, and who approved them.

Before the sign-in (and once for anyone already signed in) /analysis shows a page that explains
the trial stage and asks the person to approve the privacy policy of the analysis environment
(/analysis/privacy), a separate page from the site's general policy on the about page. The
approval is kept by e-mail with the policy's version and the time, in storage state/terms.json
(server/keep.py); a new VERSION asks everyone again. Nothing else about the person is kept here.

Before the sign-in we do not know the e-mail yet, so the approval rides through the sign-in in a
short-lived cookie (COOKIE, one hour) and is written down on the first signed-in visit.
"""
import html
import threading
import time
import urllib.parse

from server import keep

VERSION = "2026-12-20"
COOKIE = "omap_terms"

_lock = threading.Lock()
_book = None          # {"v": {email: {"v": version, "t": unix time}}}


def _load():
    global _book
    if _book is None:
        b = keep.must("terms")
        _book = b if isinstance(b, dict) and isinstance(b.get("v"), dict) else {"v": {}}
    return _book


def agreed(email):
    with _lock:
        x = _load()["v"].get((email or "").lower())
        return bool(x and x.get("v") == VERSION)


def record(email):
    email = (email or "").lower()
    if not email:
        return
    with _lock:
        _load()["v"][email] = {"v": VERSION, "t": int(time.time())}
        snap = {"v": dict(_book["v"])}
    keep.save("terms", snap)


TRIAL = ("<p><b>סביבת הניתוח והשאלה החופשית נמצאות בשלב ניסוי.</b> הכלי בעיצומו של תהליך בנייה, "
         "ודברים בו עוד ישתנו, ייעלמו או יתווספו.</p>"
         "<p>נכון להיום, את עלות מודל השפה שמשמש את השאלה החופשית מממן באופן אישי מפעיל האתר, גיא זומר. "
         "לכן יש לכל משתמש תקרת שימוש, ולאתר כולו תקרה יומית.</p>"
         "<p>כשהבנייה תושלם וימצא מודל כלכלי מתאים, הכלי ישוחרר באופן מלא לכל המשתמשים, או למשתמשים "
         "שתהיה דרך לגבות מהם את עלות מודל השפה שהם משתמשים בו.</p>")

# Guy, 2026-12-20: a prominent warning that results may be wrong, before the trial notice everywhere it shows.
RELIABILITY = ("<p><b>אזהרה: התוצאות עלולות להיות לא מדויקות ואף שגויות.</b></p>"
               "<p>הכלי מבוסס על מודל שפה, שמתרגם שאלה לשלבי ניתוח ובוחר את המאגרים בעצמו, והוא טועה. "
               "המאגרים הפתוחים עצמם מתועדים חלקית מאוד: יש בהם כפילויות, טעינות חוזרות של אותו מידע, "
               "ומאגרים דומים אך לא זהים שנראים כאילו הם מתארים את אותו הדבר. כל אלה יוצרים הרבה רעש וטעויות, "
               "גם כשהניתוח נראה סביר.</p>"
               "<p>לכן יש להיזהר מאוד בכל מסקנה שמבוססת על הניתוח הזה. לפני שמסתמכים על תוצאה, "
               "בפרסום, בהחלטה או בכל שימוש אחר, יש לתקף אותה מול חומר הגלם הפתוח: המאגר המקורי שמקושר בכל תוצאה.</p>")

STYLE = ('body{font-family:"Rubik","Noto Sans Hebrew",Arial,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;'
         'line-height:1.65;color:#1d2b36;background:#F6F6F6}main{background:#fff;border:1px solid #E5E7EB;border-radius:10px;padding:8px 24px 20px}'
         'h1{font-size:23px;color:#044E66}h2{font-size:18px;margin-top:22px}.risk{background:#FDECEC;border:2px solid #C62828;border-radius:8px;padding:4px 16px;margin:16px 0;color:#5B1111}.risk b{color:#B71C1C}.trial{background:#FFF7E0;border:1px solid #F0D58A;border-radius:8px;padding:4px 16px;margin:16px 0}'
         'label.agree{display:flex;gap:10px;align-items:flex-start;margin:16px 0;font-weight:500}label.agree input{width:20px;height:20px;margin-top:4px;flex:none}'
         'button{font:inherit;font-size:17px;padding:10px 24px;border-radius:8px;border:0;background:#044E66;color:#fff;cursor:pointer}'
         'a{color:#065B76}.fine{color:#464F5E;font-size:14px}li{margin:6px 0}')


def _page(title, body, tags=""):
    return (f'<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">'
            f'<title>{html.escape(title)}</title>\n{tags}<link rel="icon" href="/static/icons/favicon.svg" type="image/svg+xml">'
            f'<link rel="stylesheet" href="/static/css/fonts.css"><style>{STYLE}</style></head><body><main>{body}</main></body></html>')


def gate_page(title, desc, tags, back, email=None):
    """The page before the analysis: what it is, the trial notice, and the approval of the privacy
    policy (a required box; the form posts to /analysis/agree). email: the person, when signed in."""
    e = html.escape
    who = (f'<p class="fine">נכנסתם בתור <b>{e(email)}</b>.</p>' if email else
           '<p class="fine">אחרי האישור תעברו לכניסה בחשבון Google.</p>')
    head = title.split(" | ")[0]
    body = (f'<p class="fine">מפה לעם · סביבת הניתוח</p><h1>{e(head)}</h1><p>{e(desc)}</p>'
            f'<div class="risk">{RELIABILITY}</div><div class="trial">{TRIAL}</div>'
            '<form method="post" action="/analysis/agree">'
            f'<input type="hidden" name="back" value="{e(back)}">'
            '<label class="agree"><input type="checkbox" name="privacy" value="1" required>'
            '<span>קראתי את <a href="/analysis/privacy" target="_blank" rel="noopener">מדיניות הפרטיות של סביבת הניתוח</a> '
            'והסכמתי לה, והבנתי שהכלי בשלב ניסוי, שתוצאותיו עלולות להיות שגויות ושיש לתקף אותן מול המאגרים המקוריים.</span></label>'
            f'<button type="submit">{"המשך לניתוח" if email else "המשך לכניסה"}</button></form>'
            f'{who}<p class="fine"><a href="/">חזרה למפה</a> (המפה עצמה פתוחה לכולם, בלי כניסה)</p>')
    return _page(title, body, tags)


def privacy_page():
    body = f"""<h1>מדיניות הפרטיות של סביבת הניתוח</h1>
<p class="fine">גרסה {VERSION}. המדיניות הזו חלה על סביבת הניתוח (<span dir="ltr">omap.org.il/analysis</span>), על השאלה החופשית ועל חיבורי MCP. על שאר האתר חלה <a href="/about#privacy">מדיניות הפרטיות הכללית</a>.</p>
<div class="risk">{RELIABILITY}</div>
<div class="trial">{TRIAL}</div>
<h2>מי אחראי</h2>
<p>מפה לעם מופעלת על ידי גיא זומר. לכל שאלה או בקשה: <a href="mailto:guy@z-g.co.il">guy@z-g.co.il</a>.</p>
<h2>כניסה</h2>
<p>סביבת הניתוח פתוחה רק אחרי כניסה בחשבון Google, דרך שירות הכניסה של xhostd, שמארח את האתר. השרת של האתר מקבל ממנו את כתובת הדוא"ל ואת השם, כדי לדעת מי אתם, לשמור על תקרות השימוש ולהציג לכם את החיבורים שלכם.</p>
<h2>מה נשמר באתר</h2>
<ul>
<li>האישור של המדיניות הזו: כתובת הדוא"ל, גרסת המדיניות ומועד האישור.</li>
<li>בשאלה חופשית: מספר השאלות של כל משתמש והעלות המצטברת שלהן, ותקרה אישית אם נקבעה. טקסט השאלה עצמו לא נשמר ולא נרשם ביומן.</li>
<li>בחיבור כלי AI דרך MCP: כתובת הדוא"ל, שם הכלי, מתי חובר, מתי השתמש לאחרונה, מספר הקריאות, וגיבוב (לא האסימון עצמו) של אסימוני הגישה. אפשר לנתק חיבור בכל רגע בעמוד הניתוח, והוא נמחק.</li>
<li>מונים של מספר הבקשות בדקה, בשעה וביממה, בזיכרון השרת בלבד, כדי למנוע עומס.</li>
</ul>
<h2>מה לא נשמר באתר</h2>
<ul>
<li>המתכונים, התוצאות והשאלות. ניתוחים ששומרים ("שמירה") נשמרים רק בדפדפן שלכם, ואזור שמציירים נשמר רק בקישור.</li>
<li>קבצים: בספירה בתוך שכבה מקובץ, הקובץ לא יוצא מהדפדפן. רק התיחום שלו (ארבעה מספרים) נשלח לשרת.</li>
</ul>
<h2>מה נשלח לגורמים אחרים</h2>
<ul>
<li><b>גרסאות לעם (over.org.il):</b> ניתוח של שכבה משם נשלח מהשרת של האתר ורץ שם: המתכון והאזור בלבד, בלי פרטים עליכם.</li>
<li><b>ספק חיצוני של מודל שפה:</b> בשאלה חופשית, טקסט השאלה נשלח מהשרת של האתר לספק שמתרגם אותה לשלבי ניתוח, יחד עם תיאורי שכבות ותוצאות ניסיון של המתכון. לא נשלחים אליו כתובת הדוא"ל, השם או כל פרט אחר עליכם. השרתים של הספק עשויים להיות מחוץ לישראל, והוא פועל לפי התנאים שלו. לכן אל תכתבו בשאלה פרטים אישיים עליכם או על אחרים.</li>
</ul>
<h2>מחיקה ושינויים</h2>
<p>אפשר לבקש בדוא"ל למחוק את הרישומים שלכם (האישור, מוני השאלה החופשית והחיבורים). שינוי במדיניות הזו יקבל גרסה חדשה, ותתבקשו לאשר אותה שוב בכניסה הבאה.</p>
<p class="fine"><a href="/analysis">לסביבת הניתוח</a> · <a href="/">למפה</a></p>"""
    return _page("מדיניות הפרטיות של סביבת הניתוח | מפה לעם", body)


def safe_back(back):
    """Only a path inside the analysis environment may be the return address."""
    b = str(back or "")
    p = urllib.parse.urlsplit(b)
    if p.scheme or p.netloc or not (p.path == "/analysis" or p.path.startswith("/analysis?")):
        return "/analysis"
    return b[:2000]
