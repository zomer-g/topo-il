<div dir="rtl">

# נתוני Copernicus Sentinel ב-topo-il: סקירה ורעיונות

מחקר בלבד, 2026-12-05. שום דבר כאן לא מומש. כל טענה על מגבלה או רישיון מפנה למקור ברשימה בסוף (מספר בסוגריים מרובעים, למשל [5]). "בדיקה חיה" פירושה שבדקתי היום ב-curl מהמחשב הזה. מה שלא אומת מסומן **לא אומת**.

## תקציר

- **הדרך הזולה והחזקה ביותר:** סצנות Sentinel-2 L2A ב-AWS (Element 84 Earth Search). הן פתוחות בלי מפתח, ה-STAC וה-COG מחזירים CORS `*`, ובקשות Range עובדות (בדיקה חיה). לכן הדפדפן יכול לחפש סצנות ולקרוא פיקסלים ישירות, בלי עומס על השרת שלנו ובלי מכסה.
- **CDSE (Copernicus Data Space):** טוב לעיבוד חד-פעמי מראש. לא מתאים להגשה חיה מהדפדפן: המכסה החינמית היא 10,000 בקשות ו-10,000 PU בחודש [5], מזהה ה-instance של WMS חשוף לכל מי שרואה את ה-URL [8], ו-CDSE אומרים במפורש שאין לשים פרטי גישה באפליקציה ציבורית [6].
- **רישיון:** נתוני Sentinel חופשיים לכל שימוש, גם מסחרי, כולל הפצה ושינוי, בתנאי שמציינים מקור [1][2]. נוסח הקרדיט לשכבה מעובדת: `Contains modified Copernicus Sentinel data 2026`. החריגים החשובים:
  - מוזאיקת EOX משנים 2018 ואילך היא CC BY-NC-SA, לא מסחרית [17].
  - Google Earth Engine בתשלום לשימוש מסחרי [14].
  - Esri Sentinel-2 Views כפוף לרישיון של Esri ולא לרישיון פתוח [19].
- **מה לא קיים לישראל:** EGMS (תנועות קרקע, InSAR) מכסה רק את מדינות Copernicus [28]. גם OPERA DISP של נאס"א מכסה רק את צפון אמריקה [30]. שכבת שקיעת קרקע בים המלח תחייב עיבוד InSAR עצמאי. זה פרויקט בגודל L.
- **מומלץ לצעד ראשון:** מפת רקע "לוויין שנתי" (Sentinel-2 cloudless) עם בחירת שנה, ואחריה שכבת "צילום אחרון" עם לוח תאריכים שקוראת ישירות מ-AWS. פירוט בסוף המסמך.

---

## 1. המשימות והמוצרים

### Sentinel-1 (מכ"ם SAR, רואה דרך עננים ובלילה)
- **מצב הלוויינים:**
  - S1B הושבת בדצמבר 2021 [34].
  - S1C שוגר ב-5 בדצמבר 2024, ו-S1D ב-4 בנובמבר 2025 [34].
  - מאז 24 ביוני 2026 שניהם במסלול הסופי, ומחזור החזרה הוא שוב 6 ימים [34].
  - כמה מעברים בפועל יש מעל ישראל: **לא אומת**.
- **מוצרים:**
  - GRD ברזולוציה של כ-20x22 מ', על רשת פיקסלים של 10 מ'. SLC הוא המוצר שנדרש ל-InSAR [34].
  - OPERA RTC-S1 של נאס"א: מוצר מתוקן טופוגרפית, 30 מ', COG, כיסוי כמעט גלובלי שכולל את ישראל, פתוח לכל שימוש [31].
- **גישה:** GRD כ-COG ב-AWS, בדלי `sentinel-s1-l1c` [11]. בדיקה חיה: הקריאה אנונימית ו-CORS הוא `*`. עד כמה הבדלי מעודכן: **לא אומת**.
- **הצפות:** שירות GFM של Copernicus מעבד כל סצנת Sentinel-1 בעולם, ומוצר ההצפה זמין תוך פחות מ-8 שעות [42].
- **תנועות קרקע (InSAR):**
  - EGMS מכסה רק את מדינות Copernicus המשתתפות [28]. ישראל לא מופיעה באף רשימת כיסוי. דף ה-FAQ הרשמי החזיר שגיאה, ולכן הקביעה **לא אומתה סופית**.
  - חלופות:
    - ASF HyP3: InSAR לפי דרישה, חינם עד 8,000 קרדיטים למשתמש בחודש [29].
    - COMET LiCSAR/LiCSBAS: יש פריימים מעל ישראל, ועבודה מ-EGU26 משתמשת בהם בנגב המערבי [32].
    - המכון הגיאולוגי (GSI) מנטר בולענים בים המלח ב-InSAR, אבל מלוויינים אחרים (COSMO-SkyMed ועוד) [33].
  - לא נמצא רסטר מהירויות פתוח ומוכן לישראל.

### Sentinel-2 (אופטי, 10 מ')
- **מצב הלוויינים:**
  - S2C החליף את S2A ב-21 בינואר 2025 [35].
  - S2A המשיך מאז במסע מורחב. האם המסע נמשך גם אחרי מרץ 2026: **לא אומת**.
  - זמן חזרה: 5 ימים בקו המשווה, 2 עד 3 ימים בקווי רוחב בינוניים כמו ישראל [35].
  - בדיקה חיה: הסצנה הנקייה האחרונה מעל ירושלים היא S2C_36SXA מ-30.11.2026, עם 4.5% עננות.
- **ערוצים:**
  - 10 מ': B2, B3, B4 ו-B8.
  - 20 מ': B5, B6, B7, B8A, B11 ו-B12.
  - 60 מ': B1, B9 ו-B10 [36].
  - L2A הוא החזרה מתוקנת אטמוספרית, ומגיע עם שכבת סיווג סצנה (SCL: ענן, צל, מים, שלג). Collection-1 עובדה מחדש מ-2015 [36].
- **מדדים:**
  - NDVI = (B8-B4)/(B8+B4)
  - NDWI = (B3-B8)/(B3+B8)
  - NBR = (B8A-B12)/(B8A+B12)
  - dNBR = NBR לפני פחות NBR אחרי
  - NDSI = (B3-B11)/(B3+B11). סף השלג הוא 0.4 ומעלה, יחד עם החזרה אדומה של 0.2 לפחות [41].
- **הערה טכנית:** כל ישראל (34.2 עד 35.9 מזרח) נמצאת באזור UTM 36, כך שכל הגרנולות הן EPSG:32636. ההמרה ל-Web Mercator אחידה.

### Sentinel-3
- SLSTR, טמפרטורת פני קרקע: 1 ק"מ. גרסת NRT זמינה תוך 3 שעות [37].
- OLCI: כ-300 מ'. **לא אומת** בדף מקור.
- טמפרטורת פני הים בים התיכון: מוצר L4 של Copernicus Marine, יומי, ברזולוציה של עד 1/100 מעלה, מ-2008 [38]. Copernicus Marine מציעים WMTS [38]. האם צריך התחברות, ומה הרישיון המדויק: **לא אומת**.

### Sentinel-5P (TROPOMI, איכות אוויר)
- NO2, אירוסולים, CH4 ו-CO.
- מעבר יומי בסביבות 13:30.
- רזולוציה: כ-5.5x3.5 ק"מ ל-NO2. ל-CH4 ול-CO כ-5.5x7 ק"מ [39].
- נתוני NRT נשמרים 5 ימים בלבד [39].
- CAMS (תחזית איכות אוויר בגריד) הוא חלופה מוכנה: רישיון פתוח עם קרדיט [26]. גישה טכנית: **לא נבדקה**.

### שירותי Copernicus נגזרים שכדאי להכיר
- **Copernicus DEM GLO-30:**
  - זהו DSM, כלומר כולל בניינים ועצים. 30 מ', דיוק אנכי מוחלט של פחות מ-4 מ' (LE90) [22].
  - רישיון חופשי לכל שימוש עם קרדיט ארוך [23].
  - בדלי AWS ציבורי `copernicus-dem-30m` [24].
  - בדיקה חיה: האריח N31 E035 קיים (41 MB), אבל **בלי כותרת CORS**. לכן לא ניתן לקרוא אותו מהדפדפן, ויש לעבד אותו מראש.
  - לעומת ה-DEM שלנו (MAPI, 10 מ', DTM): GLO-30 גס מדי לגובה בניינים בודדים. היתרון שלו הוא שהוא מכסה את מה שמחוץ לסקר שלנו.
- **ESA WorldCover:**
  - כיסוי קרקע ב-10 מ', לשנים 2020 ו-2021, ב-CC BY 4.0 [21].
  - בדיקה חיה: הבדלי ב-AWS בלי CORS. צריך להעתיק או לעבד מראש.
- **CLMS:**
  - Burnt Area: 300 מ' יומי, גלובלי [40].
  - Water Bodies: 100 מ' חודשי [40].
  - Snow Cover: חצי הכדור הצפוני ב-1 ק"מ [41].
  - Dynamic Land Cover: רק 2015 עד 2019 [48].
  - HR-VPP: אירופה בלבד [40].
- **Copernicus EMS** (מיפוי חירום):
  - לא מצאתי הפעלת EMSR לישראל. הרשימה לא נטענה, ולכן **לא אומת**.
  - בשריפות 2016 הופעל ה-International Charter, שהוא מנגנון נפרד [43].
- **JRC Global Surface Water:** זה לא Sentinel (זה Landsat). חופשי, עם קרדיט "Source: EC JRC/Google" [25].

---

## 2. דרכי גישה והמגבלות שלהן

| דרך | מפתח? | CORS / דפדפן | מגבלות | שימוש מתאים לנו |
|---|---|---|---|---|
| **Earth Search (AWS)**, `sentinel-2-l2a` ו-`sentinel-2-c1-l2a` | לא | STAC ו-COG עם CORS `*`, Range מחזיר 206, ה-preflight מתיר `range` (בדיקה חיה) | אין מכסה מפורסמת. הבדלים ב-us-west-2 (אורגון), כך שיש השהיה. מילוי ההיסטוריה בקולקציה החדשה נעצר לבקשת ספק הנתונים [10] | **חיפוש סצנות וקריאת פיקסלים ישירות מהדפדפן.** מקור לעיבוד מראש |
| **CDSE Sentinel Hub** (WMS/WMTS/Process) | כן (instance או OAuth) | אפשרי, אבל ה-instance ID חשוף ב-URL [8] | 10,000 בקשות ו-10,000 PU בחודש, 300 לדקה [5]. ‏PU אחד = 512x512 בשלושה ערוצים [7]. חריגה מחזירה 429 | לא להגשה חיה: גולש אחד מרוקן את המכסה. מתאים לניסויים |
| **CDSE S3 / OData / STAC** | כן (טוקן ל-10 דקות) | ה-STAC עם CORS, הקבצים מחזירים 401 בלי טוקן (בדיקה חיה) | 12TB ל-30 יום, 4 חיבורים, 20MB/s [5] | עיבוד מראש בשרת או בסשן ענן, למשל Global Mosaics הרבעוניות [20] |
| **CDSE openEO** | כן | לא רלוונטי | 10,000 קרדיטים בחודש (הגדלה זמנית), 2 משימות במקביל [5] | עיבוד מראש של מדדים |
| **Microsoft Planetary Computer** | לא לאריחים. SAS אנונימי לקבצים | אריחי item מוכנים (PNG) עם CORS `*`, בלי טוקן, cache של שעה (בדיקה חיה) | אין מספרים מפורסמים. התנאים אומרים שתיתכן הגבלת קצב [13]. אין SLA | אריחים מרונדרים מוכנים לסצנה בודדת. גיבוי או אב טיפוס מהיר |
| **Google Earth Engine** | כן | אריחי getMapId צורכים את מכסת הפרויקט | חינם רק לשימוש לא מסחרי. מאפריל 2026: 150 שעות EECU בחודש בדרגה הבסיסית [14][15]. תנאי ה-API מגבילים לפיתוח, מחקר וחינוך [16] | לא מומלץ: נעילה לספק ורישיון לא מסחרי |
| **EOX Sentinel-2 cloudless** | לא | WMTS עם CORS. השנים 2017 עד 2025 קיימות, כולל `_3857` (בדיקה חיה) | 2016: CC BY 4.0. 2018 עד 2025: CC BY-NC-SA 4.0. שימוש מסחרי ברישיון בתשלום [17][18]. רישיון 2017 **לא אומת**. מגבלות קצב **לא אומתו** | **מפת רקע שנתית כבר היום**, כל עוד האתר לא מסחרי |
| **Esri Sentinel-2 Views** | לא | `exportImage` בלי טוקן (בדיקה חיה) | L1C, 14 חודשים אחרונים, רישיון Esri MLA ולא רישיון פתוח [19] | לא מומלץ: הרישיון לא פתוח |
| **ESA WorldCover / COP-DEM ב-AWS** | לא | **בלי CORS** (בדיקה חיה) | אין | רק בעיבוד מראש |

הערות:
- **"Copernicus Browser" ו-EO Browser:** EO Browser הוחלף ב-Planet Insights. משתמשים בנתונים ציבוריים מופנים ל-Copernicus Browser [46]. לא מצאתי שירות אריחים ציבורי ללא מפתח של CDSE.
- **אפליקציית דפדפן עם OAuth של CDSE:** יש סוג לקוח "single-page application" עם רשימת דומיינים מותרים [9]. ובכל זאת, ה-FAQ אומר שאין לשים פרטי גישה באפליקציה ציבורית, ושצריך שירות אימות משלך [6]. המכסה נשארת שלנו, כך שזה לא פותר את בעיית ההגשה.

---

## 3. תנאי שימוש וקרדיט

- **נתוני Sentinel** [1][2][3]:
  - גישה חופשית, מלאה ופתוחה, בכל העולם וללא הגבלת זמן.
  - מותר לשכפל, להפיץ, להציג לציבור, לשנות ולשלב.
  - חובה לציין מקור (סעיף 8(1) בתקנה 1159/2013), חובה לציין שהנתונים שונו (8(3)), ואסור לרמוז על חסות של האיחוד (8(2)).
  - נוסח: `Copernicus Sentinel data [שנה]` לנתונים כמו שהם, `Contains modified Copernicus Sentinel data [שנה]` לנתונים מעובדים (מוזאיקה, NDVI, קטע מאריח).
  - התקנות לא אומרות "מסחרי" במפורש. ה-FAQ של CDSE אומר שאפשר לבנות שירותים מסחריים מעל הנתונים [6].
- **תנאי CDSE** [4]:
  - נתוני Sentinel כפופים להודעה המשפטית שלמעלה.
  - **תוכן אחר בפורטל** מיועד לשימוש לא מסחרי, בלי זכות להפיץ.
  - סעיף 9: שימוש הוגן. פתיחת כמה חשבונות כדי לעקוף מכסות היא הפרה.
  - לא מצאתי סעיף שאוסר במפורש להגיש אתר ציבורי, לשמש proxy או לשמור תוצרים במטמון: **לא אומת לכאן או לכאן**.
  - CDSE מפנים פעילות בהיקף גדול לתנאים מסחריים [44].
  - **מסקנה:** לעבד פעם אחת ולשמור את התוצר אצלנו. זה עומד בבירור בהודעה המשפטית, כי התוצר הוא נתוני Sentinel מעובדים. להגיש דרך המכסה שלנו לכל גולש יהיה בעייתי.
- **Sentinel Hub דרך Planet** (לא דרך CDSE) [45]:
  - קרדיט נפרד: "...processed by Planet Insights Platform".
  - אוסר לאחסן "חלק משמעותי" מהחומר בלי הסכם. לא רלוונטי אם נעבוד דרך CDSE או AWS.
- **EOX cloudless** [17][18]:
  - CC BY-NC-SA 4.0 (2018 עד 2025). הקרדיט:
    `EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data [שנה])`
  - "NC": אם האתר יהפוך מסחרי (פרסומות, מינוי), צריך לעבור לרישיון בתשלום או למוזאיקה שנעבד בעצמנו.
  - האם קישור תרומות (GitHub Sponsors) הופך את האתר למסחרי: שאלה פרשנית, **לא נבדקה**.
  - "SA" חל על יצירות נגזרות מהאריחים עצמם. הצגה מעל ה-DEM שלנו כנראה איננה נגזרת כזו, אבל זו פרשנות שלי ולא ייעוץ משפטי.
- **Copernicus DEM GLO-30** [23]:
  - חופשי לכל שימוש. נוסח הקרדיט למוצר שעובד:
    `produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved`
  - יש להוסיף משפט שלפיו הגופים האחראים ל-Copernicus אינם אחראים לשום שימוש.
  - ישראל לא הייתה ברשימת המדינות המוגבלות (ארמניה, אזרבייג'ן ומולדובה, שהוסרו ב-2023) [22].
- **ESA WorldCover:** CC BY 4.0. הקרדיט:
  `© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium` [21]
- **CAMS:** הקרדיט הוא `Contains modified Copernicus Atmosphere Monitoring Service Information [שנה]`, ובנוסף הצהרה שהנציבות ו-ECMWF אינם אחראים [26].
- **EMS:** הקרדיט הוא `Copernicus Emergency Management Service (© [שנה] European Union), [EMSR...]`. חלק מהמוצרים מוגבלים מטעמי ביטחון [27].
- **ביטחון:** סעיף 13 בתקנה 1159/2013 מונה סכסוך מזוין באזור כשיקול להגבלת הפצה במקור [2]. ההגבלה חלה על ספק הנתונים, לא עלינו.
  - ההיסטוריה של חוק KBA האמריקאי (הגבלת רזולוציה מעל ישראל) נוגעת לספקים מסחריים אמריקאים ברזולוציה גבוהה. היא לא רלוונטית ל-10 מ' של Sentinel. זה מהזיכרון, **לא אומת**.
- **בפועל באתר:** לכל מקור MapLibre יש שדה `attribution`. כל שכבת Sentinel תוסיף את השורה שלה עם השנה של הנתונים המוצגים, כמו ש-`SAT_ATTR` עושה היום ל-Esri. כדאי להוסיף גם פסקה בדף "אודות".

---

## 4. איך זה מתחבר לארכיטקטורה של topo-il

מה שכבר קיים ושימושי:
- **פרוטוקולים מותאמים:**
  - `esri-img://` (`static/js/imagery.js`) כבר מוריד אריחים, חותך מרמת זום גבוהה יותר ומקודד מחדש ב-OffscreenCanvas.
  - `over-mvt://` (`static/js/overlayers.js`) כבר כולל את כל דפוס ההגנה על עומס: עד 6 בקשות במקביל, LRU של 400 אריחים, ביטול בקשות, ועצירה משותפת עם back-off על 429/5xx.
  - פרוטוקול `s2-cog://` חדש יכול להעתיק את שני הדפוסים.
- **אריחים מעובדים מראש:**
  - ה-DEM יושב ב-PMTiles באחסון האובייקטים ומוגש כ-`/dem/{ver}/{z}/{x}/{y}.webp` עם cache לשנה (`app.py`).
  - שכבת Sentinel מעובדת תישב באותו מבנה: `tiles/s2-2026.pmtiles` ונקודת קצה מקבילה.
  - תהליך ההעלאה (`pipeline/upload_tiles.py` עם `UPLOAD_ALLOW`) כבר קיים.
- **עלות ה-egress של xhostd:** שכבה שהדפדפן קורא ישירות מ-AWS לא עולה לנו כלום. שכבה מעובדת מראש עולה באחסון ובתעבורה, כמו ה-DEM.
- **פרוטוקול HTTP/3:** סשן load-lag מצא ש-HTTP/3 בפרודקשן מאט מאוד גופי תשובה. גם שכבת Sentinel שנגיש בעצמנו תסבול מזה עד שהבעיה בפלטפורמה תתוקן.
- **קישור שיתוף:** כל שכבה נרשמת ב-`state.register`. לדוגמה, מפתח `s2` עם `d` (תאריך או שנה), `v` (הדמיה: tc, fc, ndvi) ו-`ba` (לפני/אחרי).
- **אומדן נפח למוזאיקה שנתית (הערכה שלי, לא מדידה):**
  - ישראל וסביבתה, כ-35 אלף קמ"ר של יבשה, ב-10 מ'.
  - ב-z14 (כ-8 מ' לפיקסל ב-32°) זה כ-500 מיליון פיקסלים.
  - ב-WebP באיכות 80, בערך 100 עד 250 MB לשכבה, דומה ל-v2 של ה-DEM.
  - מוזאיקה רבעונית לאורך 10 שנים היא 40 שכבות, כלומר כ-4 עד 10 GB. לכן כדאי להתחיל בשנתי או בעונתי, ולהשאיר את ה"צילום האחרון" לקריאה ישירה מ-AWS.
- **מגבלה מקומית:** המחשב הזה חוסם חלק מספריות ה-DLL של Python. GDAL ו-rasterio עלולים להיחסם. עיבוד מראש יתאים לסשן ענן (כמו ה-TIN של ה-DEM) או למכונה עם GDAL.

---

## 5. רעיונות

כל רעיון: ערך, מקור, גישה, ארכיטקטורה, עלות ומגבלות, רישיון, מאמץ (S/M/L) וסיכונים.

### רעיון 1: מפת רקע "לוויין Sentinel שנתי" עם בחירת שנה
- **ערך:**
  - צילום אחיד בצבע ועדכני משל Esri, שבחלק מהאזורים בן כמה שנים.
  - השוואה בין שנים: בנייה, ייבוש ים המלח, ייעור, שריפות.
  - נראה טוב מאוד על התלת-ממד בזום 8 עד 13, היכן שרוב השימוש באתר.
- **מקור:** EOX cloudless 2017 עד 2025 (מוכן). חלופה: מוזאיקה משלנו מ-L2A, חציון של סצנות עם מעט עננים, או Global Mosaics של CDSE [20].
- **רזולוציה:** 10 מ'. מעל z14 זה מתחיל להיראות מטושטש, ולכן `maxzoom: 14` ו-overzoom.
- **ארכיטקטורה:**
  - **שלב א':** מקור raster רגיל שמפנה ל-WMTS של EOX עם `{year}`, ככפתור "Sentinel" בפאנל מפת הרקע ובורר שנה. אפס עומס עלינו.
  - **שלב ב' (אם צריך רישיון מסחרי או שנה נוכחית):** סקריפט pipeline שמוריד מ-Earth Search את סצנות השנה עם פחות מ-10% עננים, ממסך עם SCL, מחשב חציון, ושומר PMTiles WebP z8 עד 14.
- **עלות ומגבלות:**
  - שלב א': אין עלות, אבל תלות בזמינות של EOX ואין SLA.
  - שלב ב': כ-100 עד 250 MB אחסון לשנה, ותעבורה כמו של ה-DEM.
- **רישיון:**
  - EOX 2018 ומעלה: CC BY-NC-SA. אפשר כל עוד האתר לא מסחרי, עם הקרדיט של EOX.
  - מוזאיקה משלנו: חופשית, עם `Contains modified Copernicus Sentinel data [שנה]`.
- **מאמץ:** S לשלב א', M לשלב ב'.
- **סיכונים:**
  - רישיון NC אם האתר ישנה אופי.
  - EOX עלולים להגביל קצב (**לא אומת**).
  - במוזאיקה משלנו יש תפרים בין גרנולות, ועננים שנשארו בחורף.

### רעיון 2: "הצילום האחרון" עם לוח תאריכים (Sentinel-2 חי)
- **ערך:**
  - לראות את המצב של לפני כמה ימים: שריפה טרייה, שלג בחרמון, הצפה בערבה, חקלאות לפי עונה.
  - המשתמש בוחר תאריך מתוך רשימת מעברים, ורואה אחוז עננות לכל מעבר.
- **מקור:** Sentinel-2 L2A ב-Earth Search. ‏10 מ' (TCI) ו-20 מ' לחלק מהערוצים.
- **ארכיטקטורה (בדפדפן בלבד):**
  - **חיפוש:** בקשת POST ל-STAC, `/v1/search` עם bbox של התצוגה, טווח תאריכים ו-`eo:cloud_cover`. ‏CORS `*` (בדיקה חיה). מקבצים לפי יום, כי מעבר אחד מכסה כמה גרנולות.
  - **רינדור, אפשרות א':** פרוטוקול `s2-cog://` ב-worker:
    - geotiff.js קורא בטווחים את ה-overview המתאים ב-TCI.tif. קובץ לגרנולה הוא כ-286 MB, אבל קוראים רק בלוקים.
    - ממיר מ-UTM 36N ל-Web Mercator (אותו אזור לכל ישראל, נוסחה סגורה), ומחבר כמה גרנולות של אותו יום.
    - הגנות: לכל היותר 6 בקשות במקביל, LRU, ביטול, back-off.
  - **רינדור, אפשרות ב' (אב טיפוס מהיר):** אריחי item מוכנים של Planetary Computer, `/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}?collection=sentinel-2-l2a&item=...&assets=visual`, בלי טוקן (בדיקה חיה). חיבור כמה גרנולות דורש רישום mosaic ב-POST (**לא אומת** שזה עובד בלי טוקן). אין SLA.
- **עלות ומגבלות:**
  - אין עלות לנו.
  - השהיה מאורגון. האריח הראשון כנראה 0.5 עד 2 שניות (**לא נמדד**).
  - דפדפנים חלשים בנייד יתקשו בהמרת הקואורדינטות. אפשר להסתפק ב-z10 עד 14.
- **רישיון:** חופשי. `Contains modified Copernicus Sentinel data 2026`, כי יש חיתוך והמרה.
- **מאמץ:** M באפשרות א'. S עד M באפשרות ב'.
- **סיכונים:**
  - ה-STAC של Element 84 הוא שירות קהילתי בלי SLA. ההיסטוריה ב-`sentinel-2-c1-l2a` חלקית [10].
  - התאמת הצבעים של TCI לא אחידה בין ימים.

### רעיון 3: צלקות שריפה ומעקב צמחייה, על התלת-ממד, עם מחוון לפני/אחרי
- **ערך:**
  - לראות על התבליט היכן נשרף ואיך היער מתאושש. האירועים:
    - שריפות הצפון ורמת הגולן ב-2024: לפי הדיווח כ-37,000 אקר בישראל, כלומר כ-150 אלף דונם [43].
    - שריפות הרי ירושלים באפריל 2025.
    - הכרמל 2016 ו-2010. שריפת 2010 קודמת ל-Sentinel, ולכן תהיה רק ב-Landsat.
  - כלי טבעי למטיילים, לעיתונאים ולרשויות ניקוז.
- **מקור:** Sentinel-2 L2A, ערוצים B8A ו-B12 (20 מ') ל-NBR ו-dNBR, ו-B4/B8 ל-NDVI.
- **ארכיטקטורה:**
  - **עיבוד מראש לכל אירוע:** קטלוג אירועים קטן (JSON) עם אזור ותאריכי לפני/אחרי. סקריפט pipeline מחשב dNBR ומסווג לפי חומרה (סולם USGS). התוצר:
    - PMTiles קטן (מגה-בייטים בודדים לאירוע), או
    - פוליגונים וקטוריים של היקף השריפה, שקלים יותר ונוחים ל-popup עם שטח ותאריך.
  - **מחוון לפני/אחרי:** מפה אחת עם שני מקורות raster (תמונה מאותו מקור לפני ואחרי), ומסכה בצד אחד של קו. ב-MapLibre אין clip לשכבה. האפשרויות:
    - מפה שנייה מסונכרנת עם `clip-path`. זה מכפיל את טעינת ה-DEM ואת ה-GPU, וזה כבד על תלת-ממד.
    - custom layer עם scissor ב-WebGL. **לא נבדק**.
    - כפתור החלפה (toggle) או `raster-opacity` מונפש. פשוט ומספיק לגרסה ראשונה.
- **עלות ומגבלות:** אחסון זניח. העיבוד חד-פעמי לכל אירוע, מתוך Earth Search בלי מכסה.
- **רישיון:** חופשי, עם `Contains modified Copernicus Sentinel data [שנה]`.
- **מאמץ:** M. המחוון האמיתי בתלת-ממד: M עד L.
- **סיכונים:**
  - dNBR מבלבל קציר ושינויים חקלאיים עם שריפה. צריך מסכה של שטחים חקלאיים (WorldCover) ובחירת תאריכים קרובים.
  - צריך לבחור אירועים ידנית.

### רעיון 4: מילוי הטופוגרפיה מעבר לגבול מ-Copernicus DEM GLO-30
- **ערך:**
  - ה-DEM שלנו מסומן כ-no-data מחוץ לסקר (v3).
  - מבט מהחרמון לצד הסורי והלבנוני, מים המלח אל הרי מואב, מאילת לסיני ולעקבה: היום אלה שטחים שטוחים.
  - גם שדה ראייה וניקוז ליד הגבול יהיו נכונים יותר.
  - זה לא Sentinel, אבל זה מוצר Copernicus שמשתלב בדיוק בצינור הקיים.
- **מקור:** GLO-30, אריחים של מעלה על מעלה, COG ב-AWS (בדיקה חיה: N31 E035 קיים).
- **ארכיטקטורה:**
  - עיבוד מראש בלבד, כי אין CORS.
  - ממירים מ-EGM2008 לאפס הישראלי. ההפרש מקומי וקטן, אבל צריך לחשב אותו ולתעד.
  - ממלאים רק פיקסלים עם blue=1 (מחוץ לסקר ולא ים), עם מעבר רך ליד קצה הסקר.
  - בונים `israel-dem-v4.pmtiles` עם `pipeline/07_nodata.py` ו-`05_make_pmtiles.py`.
  - אחר כך מעדכנים `DEM_NAME` ו-`UPLOAD_ALLOW`, ובונים מחדש את ה-GeoTIFF להורדה.
- **עלות ומגבלות:** כמה עשרות MB נוספים ב-PMTiles (**הערכה**). גם גרף הניתוב קורא גבהים מאותם אריחים, אז כדאי לבדוק שלא נשבר.
- **רישיון:** חופשי. בדף "אודות" ובשדה ה-attribution יש לכתוב את נוסח WorldDEM-30 המלא ואת הסרת האחריות [23].
- **מאמץ:** M.
- **סיכונים:**
  - זה DSM: יערות ובניינים יבלטו, ויהיו מדרגות בקצה הסקר.
  - הרזולוציה (30 מ') גסה בעין בזום גבוה. מסמנים אזור "גובה מקורב".
  - רגישות: הצגת שטחים מעבר לגבול. אין מגבלת רישיון, אבל זו החלטה של גיא.

### רעיון 5: קו החוף של ים המלח והכנרת לאורך השנים
- **ערך:**
  - סיפור ויזואלי חזק על התלת-ממד: קווי חוף שנתיים מ-2016 עד 2026.
  - ים המלח יורד בכמטר בשנה [33]. כשהקווים יושבים על מודל הגבהים, רואים את הירידה כמדרגות.
  - הכנרת: גובה המפלס לפי עונה, ואפשר לחבר לנתוני מפלס רשמיים.
  - אפשר לשלב במצב טיסה: טיסה לאורך החוף עם קווי שנים.
- **מקור:** Sentinel-2 L2A, ‏NDWI או MNDWI (B3/B11), סצנה נקייה אחת בשנה (למשל ספטמבר). ‏10 עד 20 מ'.
- **ארכיטקטורה:** עיבוד מראש לקובץ GeoJSON קטן (קווים עם שנה), מוגש סטטית או מוטמע. מעט מאוד נתונים.
- **עלות ומגבלות:** כמעט אפס.
- **רישיון:** חופשי. `Contains modified Copernicus Sentinel data 2016-2026`.
- **מאמץ:** S עד M.
- **סיכונים:**
  - בריכות האידוי בדרום ים המלח ייראו כמים. צריך לחתוך לאגן הצפוני, או לסמן אותן בנפרד.
  - מלח ובוץ בהיר מבלבלים את NDWI. נדרשת בדיקה ידנית.

### רעיון 6: שלג בחרמון, "נכון להיום"
- **ערך:** מבקרים בחרמון ומטיילים בגולן רוצים לדעת אם יש שלג ועד איזה גובה. התלת-ממד ממחיש את קו השלג.
- **מקור:** Sentinel-2 NDSI (B3/B11, 20 מ') [41]. שכבת השלג של CLMS היא 1 ק"מ, גסה מדי לחרמון [41].
- **ארכיטקטורה:**
  - בדפדפן, כמקרה פרטי של רעיון 2: אזור קטן, גרנולה אחת או שתיים (**לא אומת** אילו בדיוק), חישוב NDSI ב-worker ומסכה כחולה-לבנה.
  - או: סקריפט יומי בשרת שמחשב אחוז כיסוי וגובה קו השלג (מול ה-DEM שלנו), ושומר JSON קטן.
- **עלות ומגבלות:** זניח. בחורף העננות גבוהה, כך שתמונה נקייה מגיעה אחת לכמה שבועות. מוצגת עם "נכון ל-[תאריך]".
- **רישיון:** חופשי, עם קרדיט Sentinel.
- **מאמץ:** S אם רעיון 2 כבר קיים, M לבד.
- **סיכונים:**
  - עונתי. חלק גדול מההר בשטח סוריה ולבנון, ושם ה-DEM שלנו ריק (רעיון 4 משלים).
  - עננים נראים כשלג. משתמשים ב-SCL.

### רעיון 7: כיסוי קרקע (WorldCover 10 מ')
- **ערך:**
  - שכבה מידעית: יער, שטח בנוי, חקלאות, צומח נמוך, מים.
  - קלט לכלים קיימים:
    - ניקוז: מקדם נגר לפי כיסוי.
    - שדה ראייה: יער מסתיר.
    - צל ואור.
  - גם מסכה לרעיון 3.
- **מקור:** ESA WorldCover 2021, ‏10 מ', 11 מחלקות [21].
- **ארכיטקטורה:** עיבוד מראש, כי אין CORS. PMTiles של PNG עם פלטה (קטן), או וקטור מפושט ב-z12 ומעלה.
- **עלות ומגבלות:** עשרות MB (**הערכה**).
- **רישיון:** CC BY 4.0, עם הקרדיט של WorldCover [21].
- **מאמץ:** S עד M.
- **סיכונים:** הנתונים מ-2021, בלי עדכון. יש טעויות ידועות בין שיח לעשב בנגב.

### רעיון 8: מסלול טיסה בזמן (time-lapse)
- **ערך:** טיסה מעל אזור כשהצילום מתחלף לפי עונות או שנים: ירוק בחורף וצהוב בקיץ, אגם החולה, ים המלח.
- **מקור:** המוזאיקות של רעיון 1 (שנתי), או רבעוניות של CDSE Global Mosaics [20].
- **ארכיטקטורה:** מצב הטיסה (`flight.js`) מקבל ציר זמן ומחליף את מקור ה-raster עם fade בין שכבות. השכבות מעובדות מראש, ולכן אין עומס חי. אפשר להציג את הרבעוניות רק באזור מוגבל כדי לחסוך נפח.
- **עלות ומגבלות:**
  - לפי מספר השכבות. רבעוני לכל הארץ לאורך 10 שנים הוא GB בודדים (ראו האומדן בסעיף 4).
  - הורדת Global Mosaics מ-CDSE דורשת טוקן, ובתוך מכסת ה-12TB [5].
- **רישיון:** חופשי, עם קרדיט Sentinel. אם משתמשים ב-EOX: NC-SA.
- **מאמץ:** M, אחרי רעיון 1.
- **סיכונים:** כבד לנייד. החלפת מקור תוך כדי טיסה עלולה לגרום להבהוב עד שהאריחים נטענים, ולכן כדאי טעינה מוקדמת.

### רעיון 9: שקיעת קרקע ובולענים (InSAR Sentinel-1)
- **ערך:** גבוה מאוד בים המלח ובערים על החוף, אבל אין מוצר מוכן לישראל.
- **מקור:** Sentinel-1 SLC. אין EGMS [28] ואין OPERA DISP [30].
- **גישה:** HyP3 (חינם עד 8,000 קרדיטים בחודש) [29], ואחריו ניתוח סדרות זמן (MintPy). אפשרות אחרת: LiCSAR/LiCSBAS [32], או שיתוף פעולה עם המכון הגיאולוגי [33].
- **ארכיטקטורה:** עיבוד מראש ארוך (ימים), ותוצר של רסטר מהירות (מ"מ לשנה) כ-PMTiles. מגבלות טכניות:
  - בבולענים המהירים יש איבוד קוהרנטיות.
  - קומפוננטה אנכית דורשת שילוב של מסלול עולה ויורד.
- **עלות ומגבלות:** זמן עבודה רב. הקרדיטים חינמיים עד התקרה.
- **רישיון:**
  - נתוני Sentinel: חופשי.
  - HyP3: מוצרי ASF פתוחים. **לא אומת** הנוסח המדויק לתוצרי HyP3.
- **מאמץ:** L.
- **סיכונים:**
  - מחקרי באופיו. פרשנות שגויה של מפת מהירות עלולה להטעות ("הבית שלי שוקע").
  - מומלץ רק בשיתוף עם מומחה.

### רעיון 10: איכות אוויר (Sentinel-5P NO2)
- **ערך:** מפה של זיהום (מפרץ חיפה, גוש דן, נמל אשדוד). ממוצע חודשי מציג דפוסים יציבים.
- **מקור:** TROPOMI NO2, כ-5.5x3.5 ק"מ [39]. לתחזית "עכשיו": CAMS [26].
- **ארכיטקטורה:** עיבוד מראש של ממוצעים חודשיים לגריד, והצגה כ-raster חצי שקוף. כ-30 פיקסלים לרוחב הארץ, אז הקבצים זעירים.
- **עלות ומגבלות:** זניח.
- **רישיון:**
  - Sentinel: חופשי.
  - CAMS: קרדיט והצהרת אחריות [26].
- **מאמץ:** S עד M.
- **סיכונים:**
  - ההתאמה למפה טופוגרפית חלשה.
  - הרזולוציה גסה, ובמבט תלת-ממדי גושי 5 ק"מ נראים מוזר.
  - קל לפרש לא נכון (עמודת אוויר, לא ריכוז בגובה הקרקע).

### רעיון 11: טמפרטורת פני הים
- **ערך:** לגולשים, לצוללים ולשחיינים: טמפרטורת המים לאורך החוף, ואנומליה לעומת הממוצע הרב-שנתי.
- **מקור:** Copernicus Marine, ‏SST_MED L4, יומי, עד 1/100 מעלה [38]. מבוסס על כמה לוויינים, לא רק Sentinel-3.
- **ארכיטקטורה:** WMTS של Copernicus Marine ישירות בדפדפן, מעל הים. ב-v3 הים מסומן no-data, ולכן השכבה לא נלחמת בתבליט.
- **עלות ומגבלות:** האם WMTS עובד בלי התחברות, ומה מגבלות הקצב: **לא אומת**.
- **רישיון:** שירות Copernicus. קרדיט בסגנון "Generated using E.U. Copernicus Marine Service Information". הנוסח המדויק **לא אומת**.
- **מאמץ:** S.
- **סיכונים:** מחוץ לליבה של אתר טופוגרפי. אין כיסוי לכנרת (**לא אומת**).

### רעיון 12: הצפות מ-Sentinel-1
- **ערך:** נמוך בישראל. שיטפונות הנחלים קצרים וצרים, ו-SAR של 10 עד 20 מ' עם מעבר כל כמה ימים יחמיץ את רובם. מתאים יותר להצפות בעמקים (עמק חפר, החולה) בחורף חריג.
- **מקור:** GFM של Copernicus [42], או GRD/RTC [31].
- **מאמץ:** M.
- **המלצה:** לא עכשיו.

---

## 6. רשימה מדורגת

| # | רעיון | למה | מאמץ |
|---|---|---|---|
| 1 | **מפת רקע Sentinel שנתית** (EOX עכשיו, מוזאיקה משלנו בהמשך) | ערך מיידי לכל משתמש, אפס עומס, משתלב בפאנל מפת הרקע הקיים | S, ואחר כך M |
| 2 | **"הצילום האחרון" עם לוח תאריכים** (Earth Search ישירות מהדפדפן) | עדכניות של ימים, בלי מכסה ובלי שרת. הבסיס לשלג, לשריפות ולאירועים | M |
| 3 | **צלקות שריפה עם לפני/אחרי** | מתאים במיוחד לתלת-ממד ולאירועי 2024 ו-2025. אחסון זניח | M |
| 4 | **מילוי מעבר לגבול מ-GLO-30** | משפר את הליבה (התבליט) בכל טיסה ליד הגבול. רישיון נקי | M |
| 5 | **קווי חוף של ים המלח** | סיפור חזק, מעט מאוד נתונים, מצוין לטיסה | S עד M |

## 7. צעד ראשון מומלץ

1. **אב טיפוס של מפת רקע EOX** (S, כחצי יום):
   - כפתור "Sentinel (שנתי)" בפאנל "מפת רקע".
   - בורר שנה 2017 עד 2025 ב-`tiles.maps.eox.at/wmts/1.0.0/s2cloudless-{year}_3857/default/g/{z}/{y}/{x}.jpg` (בדיקה חיה: 2024 ו-2025 מחזירים 200 עם CORS).
   - שדה `attribution` עם נוסח EOX והשנה, ושמירת השנה בקישור (`b=s2&s2y=2025`).
   - גיא, לפני כן צריך להחליט: האם האתר לא מסחרי בעתיד הנראה לעין? אם לא, מדלגים ישר למוזאיקה משלנו.
2. **ניסוי מדידה לרעיון 2:**
   - סקריפט קטן (`docs/samples` או דף בדיקה) שמחפש ב-STAC ומרנדר אריח z12 אחד מ-TCI.tif ב-geotiff.js.
   - מודדים זמן לאריח ראשון מישראל ובודקים התנהגות בנייד, לפני שמחליטים בין COG ישיר לאריחי Planetary Computer.
3. במקביל, לבדוק אם האריחים של GLO-30 חוצים בצורה נקייה את קצה הסקר. זה קובע אם רעיון 4 שווה M או יותר.

---

## 8. מקורות

ממשיכים לפי המספרים שבגוף המסמך. בדיקות חיות מ-2026-12-05:
- Earth Search STAC ו-COG: ‏`sentinel-cogs.s3.us-west-2.amazonaws.com`, ‏206 ו-`Access-Control-Allow-Origin: *`.
- EOX WMTS לשנים 2024 ו-2025: ‏200 עם CORS.
- אריח `copernicus-dem-30m` של N31 E035: ‏200, בלי CORS.

1. Sentinel Data Legal Notice: https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice
2. תקנה 1159/2013: https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32013R1159
3. תקנה 2021/696 (סעיף 53): https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32021R0696
4. תנאי CDSE: https://dataspace.copernicus.eu/terms-and-conditions
5. מכסות CDSE: https://documentation.dataspace.copernicus.eu/Quotas.html
6. FAQ של CDSE: https://documentation.dataspace.copernicus.eu/FAQ.html
7. Processing Units: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/ProcessingUnit.html (‏429 ו-Retry-After: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/RateLimiting.html)
8. OGC ו-instance ID: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/OGC.html (על הסתרת ה-instance ID, מתוך תקציר חיפוש בלבד: https://forum.sentinel-hub.com/t/how-to-hide-instance-id-in-wms-requests/1589)
9. אימות ולקוח SPA: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Overview/Authentication.html
10. Sentinel-2 COGs ב-AWS: https://registry.opendata.aws/sentinel-2-l2a-cogs/
11. Sentinel-1 ב-AWS: https://registry.opendata.aws/sentinel-1/
12. Planetary Computer Data API: https://planetarycomputer.microsoft.com/docs/quickstarts/using-the-data-api
13. תנאי Planetary Computer (מתקציר חיפוש בלבד): https://planetarycomputer.microsoft.com/terms
14. Earth Engine לא מסחרי: https://earthengine.google.com/noncommercial/
15. דרגות המכסה של Earth Engine: https://developers.google.com/earth-engine/guides/noncommercial_tiers
16. תנאי ה-API של Earth Engine: https://developers.google.com/earth-engine/reference/Additional.API.Terms
17. רישיון EOX: https://cloudless.eox.at/documentation/license
18. מחירון ורישיון מסחרי של EOX: https://cloudless.eox.at/pricing , https://cloudless.eox.at/license-legal/
19. Esri Sentinel-2 Views: https://www.arcgis.com/sharing/rest/content/items/fd61b9e0c69c4e14bebd50a9a968348c?f=json
20. CDSE Global Mosaics: https://dataspace.copernicus.eu/node/1290 , https://dataspace.copernicus.eu/node/883
21. ESA WorldCover: https://esa-worldcover.org/en/data-access , https://registry.opendata.aws/esa-worldcover-vito/
22. Copernicus DEM: https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM
23. רישיון GLO-30: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf
24. Copernicus DEM ב-AWS: https://registry.opendata.aws/copernicus-dem/
25. JRC Global Surface Water: https://global-surface-water.appspot.com/download
26. רישיון CAMS: https://apps.ecmwf.int/datasets/licences/cams
27. תנאי EMS ונוסח הציטוט: https://mapping.emergency.copernicus.eu/terms-and-conditions/ , https://mapping.emergency.copernicus.eu/about/citation-guidelines/
28. כיסוי EGMS: https://land.copernicus.eu/en/events/egms-a-general-introduction/q-a_first-egms-webinar.pdf/@@download/file
29. קרדיטים של HyP3: https://hyp3-docs.asf.alaska.edu/using/credits/
30. OPERA DISP, צפון אמריקה: https://earthdata.nasa.gov/about/nasa-support-snwg/solutions/opera-north-america-disp-product
31. OPERA RTC-S1: https://earthdata.nasa.gov/data/catalog/asf-opera-l2-rtc-s1-v1-1
32. COMET LiCSAR: https://comet.nerc.ac.uk/comet-lics-portal , נגב: https://meetingorganizer.copernicus.org/EGU26/EGU26-13949.html
33. בולענים בים המלח (המכון הגיאולוגי): https://www.gov.il/BlobFolder/reports/baer-et-al-poster/he/Posters_C_sinkhole_poster_baer2.pdf , https://www.mdpi.com/2072-4292/18/2/211
34. מצב Sentinel-1:
    - https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-1/Mission_ends_for_Copernicus_Sentinel-1B_satellite
    - https://www.esa.int/Applications/Observing_the_Earth/Copernicus/Sentinel-1D_reaches_orbit_on_Ariane_6
    - https://sentinels.copernicus.eu/-/sentinel-1c/1d-final-orbital-configuration-achieved
    - מוצרים: https://sentinel.esa.int/web/sentinel/technical-guides/sentinel-1-sar/products-algorithms/level-1-algorithms/ground-range-detected/iw
35. מצב Sentinel-2:
    - https://sentinels.copernicus.eu/-/copernicus-sentinel-2-mission-update-transfer-of-duty-from-sentinel-2a-to-sentinel-2c-on-21-january-2025
    - https://sentinel.esa.int/web/sentinel/missions/sentinel-2/overview
36. ערוצי Sentinel-2 ו-Collection-1: https://sentiwiki.copernicus.eu/web/s2-mission , https://sentiwiki.copernicus.eu/web/s2-processing
37. SLSTR: https://sentiwiki.copernicus.eu/web/slstr-products
38. SST בים התיכון ו-WMTS:
    - https://data.marine.copernicus.eu/product/SST_MED_SST_L4_NRT_OBSERVATIONS_010_004/description
    - https://help.marine.copernicus.eu/en/articles/6478168-how-to-use-wmts-to-visualize-data
39. Sentinel-5P: https://www.earthdata.nasa.gov/data/catalog/ges-disc-s5p-l2-no2-hir-nrt-3 , https://www.earthdata.nasa.gov/data/catalog/ges-disc-s5p-l2-ch4-hir-nrt-3
40. CLMS:
    - Burnt Area: https://land.copernicus.eu/en/products/vegetation/burnt-area-v4-daily-300m
    - HR-VPP: https://sdi.eea.europa.eu/catalogue/srv/api/records/8da5d056-287c-4f2a-8168-03df3a94e427
41. שלג:
    - https://land.copernicus.eu/en/products/snow/snow-cover-extent-northern-hemisphere-v1-0-1km
    - https://www.cesbio.cnrs.fr/multitemp/let-it-snow-development-of-an-operational-snow-cover-product-from-sentinel-2-and-landsat-8-data/
42. GFM: https://global-flood.emergency.copernicus.eu/technical-information/glofas-gfm
43. שריפות:
    - 2024: https://mideastenvironment.apps01.yorku.ca/?p=22122 , https://ynetnews.com/environment/article/rkf0ognb0
    - 2016 (International Charter): https://un-spider.org/es/node/10879
44. CDSE ושימוש בהיקף גדול: https://dataspace.copernicus.eu/about
45. תנאי Planet: https://www.planet.com/terms-of-use/
46. סגירת EO Browser: https://community.planet.com/product-updates/important-update-sunset-of-eo-browser-and-sentinel-hub-dashboard-6426
47. מהדורות EOX: https://eox.at/2024/08/sentinel-2-cloudless-2023/ , https://eox.at/2025/03/sentinel-2-cloudless-2024/
48. Dynamic Land Cover: https://land.copernicus.eu/en/products/global-dynamic-land-cover/copernicus-global-land-service-land-cover-100m-collection-3-epoch-2015-2019-globe

</div>
