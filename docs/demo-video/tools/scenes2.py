"""December 2026 cut: the new layout (nav bar, one panel) and brand "מפה לעם".
Reuses the mode scenes of scenes.py that start from a link; the scenes that used the
old floating buttons are rewritten for the nav bar.  python scenes2.py [names]"""
import asyncio, sys
from common import *
import scenes as S
from scenes import scene, goto, ctr, box, sweep, NOPROG, px, OUT, SAMPLES, LINKS, click_anchor, dial_to

NEW = {}
def new(f): NEW[f.__name__] = f; return f

async def nav(r, k, after=0.6):
    await r.click_el(f'#modes [data-nav="{k}"]', after=after)

async def close_sheet(pg, r):
    for sel in ("#tools-close", "#basemap-close", "#sheet-close"):
        if await pg.evaluate("(s)=>{const b=document.querySelector(s); return !!(b && b.offsetParent)}", sel):
            await r.click_el(sel, after=0.3); return

@new
async def intro(pg, r):
    await S.intro(pg, r)

@new
async def ui(pg, r):
    # the nav bar, the tools list, and search that finds tools and MAPI place names
    await goto(pg, "?b=sat#map=9.2/31.45/35.25/-15/45")
    await r.start(); await r.settle(); await r.hold(0.5)
    await nav(r, "tools", after=1.6)
    await r.move(*(await ctr(pg, 'section[data-pane="tools"] [data-mode="flight"]')), 0.6); await r.hold(0.4)
    await r.move(*(await ctr(pg, 'section[data-pane="tools"] [data-mode="drainage"]')), 0.5); await r.hold(0.4)
    await close_sheet(pg, r)
    await r.click_el("#q", after=0.2)
    for ch in "עין עבדת":
        await pg.keyboard.type(ch); await r.hold(0.08)
    await r.hold(0.6); await pg.keyboard.press("Enter")
    await r.skip("(()=>{const l=document.querySelector('#results li'); return !!(l && l.offsetParent)})()", timeout=15, show=True)
    await r.hold(1.4)
    await r.click_el("#results li", after=0.5)
    await r.skip("!window.__map.isMoving()", timeout=20, show=True)
    await r.settle(show=True); await r.hold(1.2)
    await r.stop()

@new
async def bases(pg, r):
    await goto(pg, "#map=14.6/32.068/34.785/-25/55")
    await r.start(); await r.settle(); await r.hold(0.5)
    await nav(r, "layers", after=0.8)
    for b in ("sat", "osm", "m15", "terrain"):
        await r.click_el(f'#base button[data-base="{b}"]', after=0.3); await r.settle(show=True); await r.hold(1.1)
    await close_sheet(pg, r)
    await r.ease({"bearing": 20, "pitch": 62, "duration": 2500})
    await r.stop()

@new
async def timelapse(pg, r):
    # Sentinel-2 yearly mosaics: Harish, a town built from scratch since 2016
    await goto(pg, "?b=s2&y=2016#map=13.3/32.462/35.045/0/30")
    await r.start(); await r.settle(); await r.hold(0.4)
    await nav(r, "layers", after=0.6)
    await r.click_el("#tl-play", after=0.3)
    await close_sheet(pg, r)
    await r.hold(11)
    await r.stop()

@new
async def satlayers(pg, r):
    await goto(pg, "?b=sat#map=11.2/32.62/35.30/0/35")
    await r.start(); await r.settle(); await r.hold(0.4)
    await nav(r, "layers", after=0.6)
    await pg.locator("#sat-s2").scroll_into_view_if_needed(); await r.hold(0.3)
    await r.click_el("#sat-s2", after=0.3)
    await r.settle(show=True); await r.hold(1.0)
    await pg.select_option("#sat-s2-view", "ndvi"); await r.hold(0.3)
    await r.settle(show=True); await r.hold(1.5)
    await close_sheet(pg, r)
    await r.ease({"pitch": 55, "bearing": -20, "duration": 3000})
    await r.stop()

@new
async def explore(pg, r):
    await S.explore(pg, r)

@new
async def weather(pg, r):
    await goto(pg, "?b=terrain#map=9.7/31.76/35.17/0/35")
    await r.start(); await r.settle(); await r.hold(0.3)
    await nav(r, "layers", after=0.6)
    await pg.locator("#l-weather").scroll_into_view_if_needed()
    await r.click_el("#l-weather", after=0.3)
    await r.skip("window.__map.getLayer('x-wx-dot') && window.__map.queryRenderedFeatures({layers:['x-wx-dot']}).length>3", timeout=30, show=True)
    await r.hold(1.0)
    await close_sheet(pg, r)
    await r.ease({"zoom": 10.4, "center": [35.2, 31.78], "pitch": 45, "bearing": -15, "duration": 3000})
    await r.settle(show=True)
    await r.click_ll(35.2217, 31.7806, after=2.0)
    await r.stop()

@new
async def section(pg, r):
    await goto(pg, "?b=sat#map=10.4/31.74/35.36/80/40", close_sheet=False)
    await r.start(); await r.settle(); await r.hold(0.3)
    await nav(r, "tools", after=0.6)
    await r.click_el('section[data-pane="tools"] [data-act="section"]', after=0.5)
    await r.click_ll(35.21, 31.775, after=0.3)
    await r.click_ll(35.36, 31.76, after=0.3)
    x, y = await px(pg, 35.52, 31.73); await r.move(x, y, 0.9)
    await pg.mouse.dblclick(x, y); await r.hold(1.5)
    b = await pg.evaluate("(()=>{const c=[...document.querySelectorAll('canvas')].find(c=>c.offsetParent && !c.classList.contains('maplibregl-canvas') && c.getBoundingClientRect().width>200); if(!c) return null; const r=c.getBoundingClientRect(); return [r.left,r.top,r.width,r.height]})()")
    await sweep(r, b, 2.0)
    await r.hold(0.6)
    await r.stop()

@new
async def measure(pg, r):
    # a walk along roads in the Old City area: legs follow the road network
    await goto(pg, "?m=measure&b=sat#map=14.3/31.776/35.226/-10/45")
    await r.start(); await r.settle(); await r.hold(0.3)
    await r.click_el('#ms-draw button[data-d="r"]', after=0.4)
    await asyncio.sleep(2)
    for ll in [(35.2195, 31.7795), (35.2275, 31.7745), (35.2335, 31.7785)]:
        await r.click_ll(*ll, sec=0.6, after=0.3)
        for _ in range(5): await asyncio.sleep(0.8); await r.hold(0.2)
    await r.settle(show=True); await r.hold(1.8)
    await r.stop()

@new
async def ride(pg, r):
    await S.ride(pg, r)

@new
async def viewshed(pg, r):
    await S.viewshed(pg, r)

@new
async def peaks(pg, r):
    await S.peaks(pg, r)

@new
async def drainage(pg, r):
    await S.drainage(pg, r)

@new
async def sun(pg, r):
    await S.sun(pg, r)

@new
async def realestate(pg, r):
    # prices are a layer now; a click in explore opens the parcel card with deals and crime
    await goto(pg, "?realestate=on:1#map=12.6/32.075/34.79/0/30", close_sheet=False)
    await r.start()
    await r.skip(NOPROG + "('#re-prog')", timeout=90, show=False)
    await r.settle(show=True); await r.hold(1.0)
    await r.ease({"zoom": 14.4, "center": [34.776, 32.081], "pitch": 50, "bearing": -20, "duration": 3000})
    await r.skip(NOPROG + "('#re-prog')", timeout=90, show=False); await r.settle(show=True)
    await r.click_ll(34.776, 32.081, after=0.3)
    await r.skip("document.querySelector('#pc-card') && !document.querySelector('#pc-card').hidden && document.querySelector('#pc-card').textContent.length>80", timeout=40, show=False)
    await r.hold(1.5)
    b = await box(pg, "#pc-card")
    if b: await r.move(b[0] + b[2] / 2, b[1] + 120, 0.6)
    await pg.mouse.wheel(0, 500); await r.hold(1.2)
    await pg.mouse.wheel(0, 500); await r.hold(1.5)
    await r.stop()

@new
async def buildings(pg, r):
    await goto(pg, "?buildings=on:1&b=terrain#map=15.6/32.808/34.99/-30/55", close_sheet=False)
    await r.start()
    await asyncio.sleep(4); await r.settle(show=False); await r.hold(1.0)
    await r.ease({"bearing": 30, "pitch": 62, "zoom": 16.0, "duration": 4500})
    await r.settle(show=True)
    await r.click(960, 600, after=2.2)
    await r.stop()

@new
async def over(pg, r):
    # any of OVER's ~1,400 geographic tables, searched from the layers panel
    await goto(pg, "?b=terrain#map=10.6/31.60/35.15/0/35")
    await r.start(); await r.settle(); await r.hold(0.3)
    await nav(r, "layers", after=0.6)
    await r.click_el("#ov-q", after=0.2)
    for ch in "מעיינות":
        await pg.keyboard.type(ch); await r.hold(0.08)
    await r.skip("document.querySelector('#ov-results') && !document.querySelector('#ov-results').hidden && document.querySelector('#ov-results').children.length>0", timeout=20, show=True)
    await r.hold(1.0)
    await r.click_el("#ov-results li button", after=0.3)
    for _ in range(6): await asyncio.sleep(1); await r.skip("true", timeout=1)
    await r.settle(show=True); await r.hold(1.2)
    await close_sheet(pg, r)
    await r.ease({"pitch": 50, "bearing": 20, "zoom": 12.3, "center": [35.12, 31.76], "duration": 3000})
    await r.settle(show=True); await r.hold(0.8)
    await r.stop()

@new
async def flightsnap(pg, r):
    await S.flightsnap(pg, r)

@new
async def export(pg, r):
    await goto(pg, "?b=sat#map=11.6/30.60/34.85/-30/50")
    await r.start(); await r.settle(); await r.hold(0.3)
    await nav(r, "tools", after=0.5)
    await r.click_el('section[data-pane="tools"] [data-act="export"]', after=0.6)
    for ll in [(34.76, 30.56), (34.92, 30.56), (34.95, 30.64), (34.79, 30.64)]:
        await r.click_ll(*ll, sec=0.5, after=0.15)
    await r.hold(0.3)
    await r.click_el('#exp-finish', after=0.8)
    await r.click_el('#exp-fmt button:has-text("STL")', after=0.6)
    await r.ease({"bearing": 20, "pitch": 60, "duration": 2500})
    await r.stop()

@new
async def share(pg, r):
    await goto(pg, "?m=ride&b=sat&ride=a:31.7683,35.2137;b:31.765,35.105#map=11.9/31.77/35.16/-20/50")
    await r.start(); await r.settle(); await r.hold(0.6)
    await nav(r, "share", after=2.0)
    await r.stop()

async def run(names):
    async with async_playwright() as p:
        b, pg = await launch(p, 1920, 1080, False)
        await pg.context.add_init_script("try{localStorage.setItem('topo-tools-hint','1')}catch(e){}")
        for n in names:
            r = Rec(pg, os.path.join(OUT, n)); r.cur = [1700, 700]
            try:
                await NEW[n](pg, r)
            except Exception as e:
                print("FAIL", n, repr(e)[:300])
                try: await pg.evaluate("window.__thaw && window.__thaw()")
                except Exception: pass
            await pg.screenshot(path=os.path.join(OUT, n + "_end.png"))
        await b.close()

if __name__ == "__main__":
    asyncio.run(run(sys.argv[1:] or list(NEW)))
