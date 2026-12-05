import asyncio, sys
from common import *
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "frames")
SAMPLES = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "samples"))
SCENES = {}
LINKS = {}
def scene(f): SCENES[f.__name__] = f; return f

async def goto(pg, q, close_sheet=True):
    LINKS[sys._getframe(1).f_code.co_name] = BASE + q
    await pg.goto(BASE + q); await ready(pg, extra=1.5)
    if close_sheet and "m=" not in q:
        await pg.evaluate("(()=>{const b=document.querySelector('#sheet-close'); if(b && b.offsetParent) b.click();})()")
    await pg.mouse.move(1700, 700)

async def ctr(pg, sel):
    b = await pg.locator(sel).first.bounding_box(); return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2

async def box(pg, sel):
    return await pg.evaluate("(s)=>{const c=document.querySelector(s); if(!c||!c.offsetParent) return null; const r=c.getBoundingClientRect(); return [r.left,r.top,r.width,r.height]}", sel)

async def sweep(r, b, sec=2.5):
    if not b: return
    await r.move(b[0] + b[2] * 0.12, b[1] + b[3] * 0.5, 0.8); await r.move(b[0] + b[2] * 0.88, b[1] + b[3] * 0.5, sec)

NOPROG = "(s=>{const e=document.querySelector(s); return !e || e.hidden || getComputedStyle(e).display=='none'})"

@scene
async def intro(pg, r):
    await goto(pg, "?b=sat&x=2#map=11.6/31.30/35.42/-25/74")
    await r.start(); await r.settle()
    await r.ease({"bearing": 35, "zoom": 12.3, "center": [35.36, 31.31], "duration": 7000})
    await r.stop()

@scene
async def layers(pg, r):
    await goto(pg, "#map=13.6/32.787/34.99/-20/62")
    await r.start(); await r.settle(); await r.hold(0.6)
    await r.click_el("#btn-layers", after=0.8)
    await r.click_el('#base button[data-base="sat"]', after=0.3); await r.settle(show=True); await r.hold(0.8)
    await r.click_el('#base button[data-base="osm"]', after=0.3); await r.settle(show=True); await r.hold(0.8)
    await r.click_el('#base button[data-base="terrain"]', after=0.3); await r.settle(show=True); await r.hold(0.5)
    await r.click_el('#l-hillshade', after=0.8)
    await r.click_el('#l-hillshade', after=0.4)
    await r.click_el('#l-bike', after=1.0)
    await r.click_el('#l-buildings', after=0.4)
    await r.click_el("#layers-close", after=0.3)
    await r.ease({"zoom": 15.6, "center": [34.995, 32.81], "pitch": 66, "bearing": 25, "duration": 4000}); await r.settle(show=True); await r.hold(1.0)
    await r.stop()

@scene
async def explore(pg, r):
    await goto(pg, "?b=sat#map=12.6/32.815/35.52/-70/62", close_sheet=False)
    await r.start(); await r.settle(); await r.hold(0.4)
    x1, y1 = await px(pg, 35.475, 32.82); x2, y2 = await px(pg, 35.56, 32.81)
    await r.move(x1, y1, 1.2); await r.move(x2, y2, 2.5)
    await r.click_ll(35.4985, 32.8188, after=2.2)
    await r.stop()

@scene
async def section(pg, r):
    await goto(pg, "?b=sat#map=10.4/31.74/35.36/80/40", close_sheet=False)
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el("#sec-start", after=0.5)
    await r.click_ll(35.21, 31.775, after=0.3)
    await r.click_ll(35.36, 31.76, after=0.3)
    x, y = await px(pg, 35.52, 31.73); await r.move(x, y, 0.9)
    await pg.mouse.dblclick(x, y); await r.hold(1.5)
    b = await pg.evaluate("(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.offsetParent && !c.classList.contains('maplibregl-canvas') && c.getBoundingClientRect().width>200); if(!c) return null; const r=c.getBoundingClientRect(); return [r.left,r.top,r.width,r.height]})()")
    await sweep(r, b)
    await r.hold(0.8)
    await r.stop()

@scene
async def ride(pg, r):
    await goto(pg, "?m=ride&l=chk#map=12.3/31.775/35.17/0/40")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_ll(35.2137, 31.7683, after=0.4)
    await r.click_ll(35.105, 31.765, after=0.3)
    await r.skip("document.querySelector('#ride-routes') && document.querySelector('#ride-routes').children.length>0", timeout=60, show=True)
    await r.settle(show=True); await r.hold(1.5)
    await sweep(r, await box(pg, "#profile-canvas"))
    await r.move(*(await ctr(pg, "#ride-gpx")), 0.8); await r.hold(0.4)
    await pg.mouse.click(*r.cur); await r.hold(1.2)
    await r.stop()

@scene
async def viewshed(pg, r):
    await goto(pg, "?m=sight&b=sat#map=10.8/32.64/35.15/0/20")
    await pg.evaluate("(()=>{const e=document.querySelector('#vs-r'); e.value=20; e.oninput && e.oninput(); e.dispatchEvent(new Event('input'));})()")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_ll(35.0865, 32.6695, after=0.3)
    await r.skip("document.querySelector('#vs-stats') && document.querySelector('#vs-stats').textContent.trim().length>0", timeout=60, show=True)
    await r.settle(show=True); await r.hold(1.0)
    await r.ease({"bearing": 60, "pitch": 60, "zoom": 10.4, "duration": 4500})
    await r.stop()

@scene
async def los(pg, r):
    await goto(pg, "?m=sight#map=11.5/32.66/35.43/0/50")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#sight-tool button[data-tool="los"]', after=0.4)
    await r.click_ll(35.3905, 32.6872, after=0.3)
    await r.click_ll(35.4625, 32.6205, after=0.3)
    await r.skip("document.querySelector('#los-verdict') && document.querySelector('#los-verdict').textContent.trim().length>0", timeout=30, show=True)
    await r.hold(2.5)
    await r.stop()

@scene
async def peaks(pg, r):
    await goto(pg, "?m=sight&b=sat#map=10.8/32.82/35.55/0/30")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#sight-tool button[data-tool="peaks"]', after=0.4)
    await r.click_ll(35.4985, 32.8188, after=0.3)
    await r.skip("document.querySelector('#pk-list') && document.querySelector('#pk-list').children.length>2", timeout=60, show=True)
    await r.settle(show=True); await r.hold(1.2)
    await r.click_el('#pano-open', after=0.5)
    await r.skip("document.querySelector('#pano') && !document.querySelector('#pano').hidden", timeout=20, show=True)
    await r.hold(1.0)
    b = await box(pg, "#pano-canvas")
    if b:
        y = b[1] + b[3] * 0.5
        await r.move(b[0] + b[2] * 0.7, y, 0.6)
        await pg.mouse.down()
        await r.move(b[0] + b[2] * 0.25, y, 3.0)
        await pg.mouse.up()
    await r.hold(1.0)
    await r.stop()

@scene
async def dominance(pg, r):
    await goto(pg, "?m=dominance#map=11.3/31.78/35.15/0/40")
    await r.start(); await r.settle(show=True)
    await r.skip(NOPROG + "('#dom-prog')", timeout=60, show=True)
    await r.settle(show=True); await r.hold(1.0)
    await r.click_el('#dom-method button[data-m="vis"]', after=0.3)
    await r.skip(NOPROG + "('#dom-prog')", timeout=120, show=False)
    await r.settle(show=True); await r.hold(1.0)
    await r.ease({"pitch": 60, "bearing": -25, "duration": 3000})
    await r.stop()

@scene
async def drainage(pg, r):
    await goto(pg, "?m=drainage#map=11.6/31.40/35.33/0/40")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#dr-run', after=0.3)
    await r.skip("document.querySelector('#dr-info') && document.querySelector('#dr-info').textContent.trim().length>0 && " + NOPROG + "('#dr-prog')", timeout=180, show=False)
    await r.settle(show=True); await r.hold(1.5)
    await r.click_ll(35.37, 31.385, after=0.3)
    await r.skip("document.querySelector('#dr-catch-stats') && document.querySelector('#dr-catch-stats').textContent.trim().length>0", timeout=30, show=True)
    await r.hold(1.0)
    await r.ease({"pitch": 55, "bearing": 20, "duration": 3500})
    await r.stop()

@scene
async def realestate(pg, r):
    await goto(pg, "?m=realestate#map=12.2/32.075/34.80/0/0")
    await r.start()
    await r.skip(NOPROG + "('#re-prog')", timeout=90, show=False)
    await r.settle(show=True); await r.hold(1.0)
    await r.click_ll(34.775, 32.08, after=1.5)
    await r.click_el('#re-metric button[data-v="c"]', after=0.3); await r.settle(show=True); await r.hold(1.0)
    await r.click_el('#re-metric button[data-v="p"]', after=0.2)
    await r.click_el('#re-level button[data-v="gush"]', after=0.3)
    await r.skip(NOPROG + "('#re-prog')", timeout=90, show=False)
    await r.settle(show=True); await r.hold(0.8)
    await r.ease({"zoom": 15.3, "center": [34.775, 32.08], "pitch": 50, "bearing": -20, "duration": 3000})
    await r.click_el('#re-level button[data-v="parcel"]', after=0.3)
    await asyncio.sleep(2)
    await r.skip(NOPROG + "('#re-prog') && window.__map.getLayer('x-re-fill') && window.__map.queryRenderedFeatures({layers:['x-re-fill']}).length>20", timeout=120, show=False)
    await r.settle(show=True); await r.hold(1.0)
    await r.click_ll(34.776, 32.081, after=2.0)
    await r.stop()

@scene
async def flight(pg, r):
    await goto(pg, "?m=flight&b=sat#map=11.4/32.70/35.40/0/30")
    await r.start(); await r.settle(); await r.hold(0.3)
    for ll in [(35.30, 32.73), (35.36, 32.70), (35.3905, 32.6872), (35.44, 32.67), (35.50, 32.66)]:
        await r.click_ll(*ll, sec=0.5, after=0.15)
    await r.hold(0.6)
    await r.click_el('#fly-go', after=0.3)
    await r.hold(9)
    await r.stop()

@scene
async def flightfile(pg, r):
    await goto(pg, "?m=flight&b=sat#map=10.6/32.69/35.40/0/30")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.move(*(await ctr(pg, "#fly-open")), 0.8)
    await pg.set_input_files("#fly-input", os.path.join(SAMPLES, "flight-tabor-tour.kml")); await r.hold(0.4)
    await r.settle(show=True); await r.hold(1.2)
    await r.move(*(await ctr(pg, "#fly-kml")), 0.7); await r.hold(0.5)
    await r.move(*(await ctr(pg, "#fly-gpx")), 0.5); await r.hold(0.5)
    await r.click_el('#fly-go', after=0.5)
    await r.hold(2.0)
    await r.click_el('#fly-rec', after=3.0)
    await r.click_el('#fly-rec', after=1.0)
    await r.stop()

@scene
async def files(pg, r):
    await goto(pg, "#map=11.0/31.78/35.12/0/40")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#btn-files', after=0.6)
    await pg.set_input_files("#trk-input", os.path.join(SAMPLES, "sataf-hike.gpx")); await r.hold(0.5)
    await r.settle(show=True); await r.hold(2.0)
    await sweep(r, await box(pg, "#profile-canvas"))
    await r.hold(1)
    await r.stop()

@scene
async def export(pg, r):
    await goto(pg, "?b=sat#map=11.6/30.60/34.85/-30/50")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#btn-export', after=0.6)
    for ll in [(34.76, 30.56), (34.92, 30.56), (34.95, 30.64), (34.79, 30.64)]:
        await r.click_ll(*ll, sec=0.5, after=0.15)
    await r.hold(0.3)
    await r.click_el('#exp-finish', after=0.8)
    await r.click_el('#exp-fmt button:has-text("OBJ")', after=0.8)
    await r.ease({"bearing": 20, "pitch": 60, "duration": 3000})
    await r.click_el('#exp-go', after=0.5)
    await r.skip("!!window.__lastExport", timeout=60, show=False)
    await r.hold(1.5)
    await r.stop()

@scene
async def share(pg, r):
    await goto(pg, "?m=ride&b=sat&ride=a:31.7683,35.2137;b:31.765,35.105#map=11.9/31.77/35.16/-20/50")
    await r.start(); await r.settle(); await r.hold(0.6)
    await r.click_el('#btn-share', after=1.8)
    await r.stop()
    u = await pg.evaluate("navigator.clipboard.readText()")
    LINKS["share_copied"] = u
    await pg.goto("about:blank"); await pg.goto(u); await ready(pg, extra=1.0)
    r2 = Rec(pg, os.path.join(OUT, "share2")); r2.cur = [1700, 700]
    await r2.start(); await r2.settle(); await r2.hold(2.0); await r2.stop()

@scene
async def camera(pg, r):
    await goto(pg, "?b=sat&x=1.5#map=12.5/32.74/35.03/0/60")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#btn-cam', after=0.6)
    await r.ease({"bearing": -60, "pitch": 72, "zoom": 13.0, "duration": 4500})
    await r.stop()

async def dial_to(pg, r, deg, sec=1.6):
    """drag the flight look dial's knob round to deg (0 ahead, 90 right, -90 left)"""
    import math
    b = await pg.evaluate("(()=>{const r=document.querySelector('#fly-dial').getBoundingClientRect(); return [r.left,r.top,r.width,r.height]})()")
    cx, cy, rad = b[0] + b[2] / 2, b[1] + b[3] / 2, b[2] * 40 / 160
    a0 = await pg.evaluate("+document.querySelector('#fly-yaw').value")
    await r.move(cx + rad * math.sin(math.radians(a0)), cy - rad * math.cos(math.radians(a0)), 0.7)
    await pg.mouse.down()
    k = max(1, round(sec * 30))
    for i in range(1, k + 1):
        t = i / k; s = t * t * (3 - 2 * t); a = math.radians(a0 + (deg - a0) * s)
        x, y = cx + rad * math.sin(a), cy - rad * math.cos(a)
        await pg.mouse.move(x, y); r.cur = [x, y]; await r.frame()
    await pg.mouse.up(); await r.hold(0.4)

async def click_anchor(pg, r, k):
    b = await pg.evaluate('''(k)=>{const m=[...document.querySelectorAll('.maplibregl-marker')].filter(e=>e.textContent.trim() && e.offsetParent); const e=m[k]; if(!e) return null; const r=e.getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]}''', k)
    if b: await r.click(b[0], b[1], 0.8, 0.5)
    else: print("no anchor", k)

@scene
async def weather(pg, r):
    await goto(pg, "?b=terrain#map=9.7/31.76/35.17/0/35")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el("#btn-layers", after=0.6)
    await r.click_el("#l-weather", after=0.3)
    await r.skip("document.querySelector('#wx-info') && /תחנות/.test(document.querySelector('#wx-info').textContent)", timeout=30, show=True)
    await r.settle(show=True); await r.hold(1.6)
    await r.click_el("#layers-close", after=0.3)
    await r.ease({"zoom": 10.4, "center": [35.2, 31.78], "pitch": 45, "bearing": -15, "duration": 3000})
    await r.settle(show=True)
    await r.click_ll(35.2217, 31.7806, after=1.8)
    await r.click_ll(35.2961, 31.774, after=2.0)
    await r.stop()

@scene
async def sun(pg, r):
    await goto(pg, "?m=sun&b=sat#map=11.8/31.33/35.33/-20/60")
    await pg.evaluate("(()=>{const d=document.querySelector('#sun-date'); d.value='2026-06-21'; d.dispatchEvent(new Event('change')); d.dispatchEvent(new Event('input'));})()")
    await asyncio.sleep(2)
    await r.start(); await r.settle(); await r.hold(0.4)
    await r.click_el("#sun-play", after=0.2)
    await r.hold(9)
    await r.click_el("#sun-play", after=0.6)
    await r.stop()

@scene
async def buildings(pg, r):
    await goto(pg, "?m=buildings&b=terrain#map=15.6/32.808/34.99/-30/55")
    await r.start()
    await r.skip("document.querySelector('#bld-legend') && document.querySelector('#bld-legend').children.length>0", timeout=60, show=False)
    await asyncio.sleep(3); await r.settle(show=False); await r.hold(1.2)
    await r.ease({"bearing": 30, "pitch": 62, "zoom": 16.0, "duration": 4500})
    await r.settle(show=True)
    x, y = 960, 600
    await r.click(x, y, after=2.2)
    await r.stop()

@scene
async def flightsnap(pg, r):
    await goto(pg, "?m=flight&b=sat#map=11.2/31.40/35.36/0/30")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#fly-draw button[data-draw="snap"]', after=0.4)
    await r.click_el('#fly-snap-kinds button[data-k="r"]', after=0.3)
    await asyncio.sleep(2)
    for ll in [(35.389, 31.47), (35.392, 31.40), (35.393, 31.33)]:
        await r.click_ll(*ll, sec=0.7, after=0.2)
        await r.skip("true", timeout=1)
        await asyncio.sleep(2.5); await r.hold(0.5)
    await r.hold(0.8)
    # point B looks left, out over the Dead Sea; point C to the right, at the cliffs
    await click_anchor(pg, r, 1)
    await dial_to(pg, r, -90)
    await click_anchor(pg, r, 2)
    await dial_to(pg, r, 90)
    await r.hold(0.4)
    await pg.locator('#fly-go').scroll_into_view_if_needed(); await r.hold(0.3)
    await r.click_el('#fly-go', after=0.3)
    await r.hold(10)
    await r.stop()

async def run(names, mobile=False):
    async with async_playwright() as p:
        b, pg = await launch(p, *((390, 844, True) if mobile else (1920, 1080, False)))
        for n in names:
            r = Rec(pg, os.path.join(OUT, n)); r.cur = [1700, 700]
            try:
                await SCENES[n](pg, r)
            except Exception as e:
                print("FAIL", n, repr(e)[:300])
                try: await pg.evaluate("window.__thaw && window.__thaw()")
                except Exception: pass
            await pg.screenshot(path=os.path.join(OUT, n + "_end.png"))
        await b.close()
    lf = os.path.join(OUT, "links.json")
    old = json.load(open(lf, encoding="utf-8")) if os.path.exists(lf) else {}
    old.update(LINKS); json.dump(old, open(lf, "w", encoding="utf-8"), indent=1, ensure_ascii=False)

if __name__ == "__main__":
    asyncio.run(run(sys.argv[1:] or list(SCENES)))
