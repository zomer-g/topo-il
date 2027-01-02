<div dir="rtl">

# תוספי נתונים למפה לעם

תוסף הוא שכבת נתונים שמופיעה ב[מפה לעם](https://omap.org.il) בפאנל "שכבות", תחת "תוספים", ובתיבת החיפוש. כל תוסף הוא קובץ JSON אחד בתיקייה הזאת. אין בו קוד: רק מאיפה הנתונים מגיעים, איך לצייר אותם, מה להראות בלחיצה, ומי צריך לקבל קרדיט.

## איך מציעים תוסף

הסבר מלא בעברית פשוטה, עם מעבדה שבה מדביקים את הקובץ ורואים אותו על המפה בדפדפן שלכם: https://omap.org.il/plugins

1. כותבים קובץ `plugins/<id>.json` לפי הפורמט שלמטה. השם של הקובץ חייב להיות זהה ל-`id`.
2. בודקים אותו: `python -m server.plugins plugins/<id>.json`. אותה בדיקה רצה גם בשרת, וקובץ שנכשל בה פשוט לא מוצג.
3. פותחים Pull Request. גיא בודק את הרישיון, את הקרדיט ואת העומס על השרת של המקור, וממזג.

אפשר גם לנסות שכבה בלי תוסף: בפאנל "שכבות" יש "הוספת שכבה מכתובת" (XYZ, WMS או GeoJSON). שכבה כזו נשמרת בקישור, אבל מי שיפתח את הקישור יתבקש לאשר אותה לפני שהיא נטענת.

## מה מותר

- **נתונים:** אריחי תמונה (`raster`, XYZ או WMS עם `{bbox-epsg-3857}`), אריחים וקטוריים (`vector`, MVT), או קובץ GeoJSON אחד (`geojson`). רק כתובות https, ובלי מפתחות או טוקנים בכתובת, כי הקובץ ציבורי.
- **GeoJSON קטן** (עד 3 מגה-בייט) אפשר לשים בתיקייה `plugins/data/` ולכתוב `"url": "data/<name>.geojson"`. כך הוא מוגש מהשרת של האתר.
- **עיצוב:** עד 6 שכבות MapLibre מהסוגים fill, line, circle, symbol (טקסט בלבד, בגופן של האתר), fill-extrusion, heatmap ו-raster. מותרים `paint`, `layout`, `filter`, `minzoom` ו-`maxzoom`, ומותרות רק תכונות מהסוג של השכבה (`line-*` בשכבת line וכן הלאה). אין תמונות, אייקונים או דפוסים. מותר להשתמש ב[ביטויים](https://maplibre.org/maplibre-style-spec/expressions/) של MapLibre.
- **רישיון:** חובה. אחד מאלה: `public-domain`, `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `ODbL-1.0`, `data.gov.il`, `gov.il` (מידע שפורסם באתרי gov.il), `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `permission` (באישור בכתב של בעל הנתונים).
- **הטמעה באתרים אחרים:** `"embed": true` מבקש שהתוסף יוצג גם במפה המוטמעת (`/embed`). זה עובד רק ברישיונות שמתירים שימוש מסחרי (לא NC ולא `permission`).

## הפורמט

```json
{
  "id": "osm-springs",
  "name": "מעיינות (OSM)",
  "description": "משפט או שניים: מה רואים בשכבה, ממתי הנתונים.",
  "tags": ["מעיין", "מים"],
  "author": {"name": "השם שלכם", "url": "https://github.com/..."},
  "source": {"name": "OpenStreetMap", "url": "https://www.openstreetmap.org/"},
  "license": "ODbL-1.0",
  "license_url": "https://www.openstreetmap.org/copyright",
  "credit": "מעיינות: © תורמי OpenStreetMap",
  "embed": true,
  "updated": "2026-12-08",
  "profiles": ["hike", "hydro"],
  "data": {"type": "geojson", "url": "data/osm-springs.geojson"},
  "layers": [{"type": "circle", "paint": {"circle-color": "#1f78c8", "circle-radius": 5}}],
  "legend": [{"color": "#1f78c8", "label": "מעיין", "kind": "circle"}],
  "card": {
    "title": "name",
    "fallback": "מעיין ללא שם",
    "fields": [{"field": "drink", "label": "מי שתייה", "values": {"1": "כן", "0": "לא"}}, {"field": "ele", "label": "גובה", "unit": "מ'"}],
    "link": {"template": "https://www.openstreetmap.org/{osm}", "label": "ב-OSM"}
  }
}
```

| שדה | חובה | מה זה |
|---|---|---|
| `id` | כן | 3 עד 40 תווים: a-z, ספרות ומקף. זהה לשם הקובץ. |
| `name`, `description` | כן | טקסט רגיל בעברית, בלי HTML (עד 60 ו-400 תווים). |
| `tags` | | מילים נוספות לחיפוש (עד 12). |
| `author`, `source` | כן | `{name, url}`: מי הציע את התוסף, ומאיפה הנתונים. |
| `license`, `license_url`, `credit` | כן | הרישיון, קישור אליו, ושורת הקרדיט שתופיע על המפה. |
| `embed` | | `true` כדי להופיע גם במפות מוטמעות (ראו למעלה). |
| `updated` | | תאריך הנתונים, `YYYY-MM` או `YYYY-MM-DD`. |
| `group` | | הנושא בחלונית השכבות שהתוסף יופיע תחתיו: terrain (שטח ותבליט), hike (טיולים ורכיבה), live (מזג אוויר ועכשיו), city (עיר, בנייה ונדל"ן), agri (חקלאות, יער וקרקע), water (מים וניקוז), sat (צילומי לוויין), law (משפט ופסיקה), sci (מדע וסביבה). בלי השדה: מדע וסביבה. |
| `profiles` | | תחומים שהתוסף יופיע אצלם ב"השכבות שלכם": ride, tree, agri, hydro, hike, plan, edu, geo, eco, avi, law, welfare, env, war, jlm, crime, arch, transit. |
| `data` | כן | `type`; `url` (תבנית אריחים, או קובץ); ולפי הצורך `minzoom`, `maxzoom`, `bounds` [מערב, דרום, מזרח, צפון], `tile_size` (256 או 512, ב-raster), `source_layer` (ב-vector). |
| `layers` | | שכבות MapLibre בלי `id` ובלי `source`. ב-raster אפשר לוותר: תצויר שכבה אחת. |
| `legend` | | עד 20 שורות `{color, label, kind}`, כש-kind הוא fill, line או circle. |
| `card` | | מה רואים בלחיצה במצב חקירה (רק ב-vector וב-geojson): `title` (שם שדה), `fallback`, `fields` (עד 20: `field`, `label`, `unit`, `values` שמתרגם ערכים לטקסט, ו-`format`: `date` או `datetime` לתאריך בשעון ישראל, ממילישניות או מטקסט ISO, או `round0` עד `round2` לעיגול מספר), ו-`link` (`template` של https עם `{field}`, ו-`label`). |

## תוסף פרטי, רק בדפדפן שלכם

שכבה של הארגון שלכם שלא אמורה להיות ציבורית לא צריכה Pull Request. ב[דף פיתוח התוספים](https://omap.org.il/plugins#mine), תחת "התוספים שלי", מוסיפים קובץ תוסף מהמעבדה, מקובץ או מכתובת. הוא נשמר רק בדפדפן שלכם ולא נשלח לאתר, ומופיע תחת "תוספים" עם הסימון "פרטי".

- אפשר להשמיט author, source, license, credit ו-description, ומותר מפתח או טוקן בכתובת.
- מותרת כתובת `http://localhost` לשרת שרץ אצלכם.
- `"credentials": true` בתוך `data` שולח את עוגיות הכניסה שלכם לשרת של הנתונים. השרת צריך לענות `Access-Control-Allow-Origin` עם הכתובת `https://omap.org.il` (לא `*`), `Access-Control-Allow-Credentials: true`, ועוגיות עם `SameSite=None; Secure`. דפדפן שחוסם עוגיות צד שלישי לא ישלח אותן: אז עדיף טוקן בכתובת או רשת פנימית (VPN).
- תוסף פרטי לא מופיע במפה מוטמעת, וקישור שיתוף אליו נפתח רק בדפדפן ששמר אותו.

## פרטיות ועומס

- התוסף נטען רק כשמישהו מסמן אותו. אז הדפדפן של הצופה פונה ישירות לשרת של המקור, והשרת הזה רואה את כתובת ה-IP שלו. לכן גיא מאשר רק מקורות מוכרים.
- שכבה שמצוירת על מפה ציבורית מושכת תעבורה. ודאו שבעל השרת מסכים לזה, ושהשכבה מוגבלת לזום שבו היא סבירה (`minzoom`).

</div>
