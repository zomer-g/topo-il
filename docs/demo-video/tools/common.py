import asyncio, base64, os, json, time
from playwright.async_api import async_playwright
from vt import VT_JS
BASE = "https://topo-il-zomerg.xhostd.app/"
ARGS = ["--disable-quic","--enable-gpu","--use-angle=d3d11","--ignore-gpu-blocklist",
        "--disable-background-timer-throttling","--disable-renderer-backgrounding","--disable-backgrounding-occluded-windows"]
CURSOR_JS = r"""
(() => {
  if (window.__cur) return;
  const mk = () => {
    const c = document.createElement('div'); window.__cur = c;
    c.style.cssText = 'position:fixed;left:-50px;top:-50px;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px)';
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.6L21 10.8z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', e => { c.style.left = e.clientX+'px'; c.style.top = e.clientY+'px'; }, true);
    addEventListener('mousedown', e => {
      const r = document.createElement('div');
      r.style.cssText = `position:fixed;left:${e.clientX-18}px;top:${e.clientY-18}px;width:36px;height:36px;border-radius:50%;border:3px solid #ffcc00;z-index:2147483646;pointer-events:none;transition:all .45s ease-out;opacity:1`;
      document.documentElement.appendChild(r);
      requestAnimationFrame(()=>{ r.style.transform='scale(1.8)'; r.style.opacity='0'; });
      setTimeout(()=>r.remove(), 600);
    }, true);
  };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mk); else mk();
})();
"""
FPS = 30
class Rec:
    """Virtual-time recorder: every frame advances page time by 1/FPS and takes a screenshot."""
    def __init__(self, page, folder):
        self.page, self.folder, self.n, self.cur = page, folder, 0, [960, 540]
    async def start(self):
        os.makedirs(self.folder, exist_ok=True)
        for f in os.listdir(self.folder): os.remove(os.path.join(self.folder, f))
        self.cdp = await self.page.context.new_cdp_session(self.page)
        self.n = 0
        await self.page.evaluate("window.__freeze()")
        self.t0 = time.time()
    async def frame(self, k=1):
        for _ in range(k):
            await self.page.evaluate("window.__step(%f)" % (1000 / FPS))
            r = await self.cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 92})
            with open(os.path.join(self.folder, f"{self.n:05d}.jpg"), "wb") as fh: fh.write(base64.b64decode(r["data"]))
            self.n += 1
    async def hold(self, sec): await self.frame(max(1, round(sec * FPS)))
    async def skip(self, cond, timeout=60, show=False):
        """advance time (without frames unless show) until the JS condition is true"""
        t = time.time()
        while time.time() - t < timeout:
            if await self.page.evaluate(cond): return True
            if show: await self.frame()
            else:
                await self.page.evaluate("window.__step(%f)" % (1000 / FPS)); await asyncio.sleep(0.05)
        print("skip timeout", cond); return False
    async def settle(self, timeout=30, show=False):
        await self.skip("window.__map.loaded() && window.__map.areTilesLoaded()", timeout, show)
    async def move(self, x, y, sec=0.8):
        x0, y0 = self.cur; k = max(1, round(sec * FPS))
        for i in range(1, k + 1):
            t = i / k; s = t * t * (3 - 2 * t)
            await self.page.mouse.move(x0 + (x - x0) * s, y0 + (y - y0) * s); await self.frame()
        self.cur = [x, y]
    async def click(self, x=None, y=None, sec=0.8, after=0.5):
        if x is not None: await self.move(x, y, sec)
        await self.page.mouse.click(*self.cur); await self.hold(after)
    async def click_el(self, sel, sec=0.8, after=0.6):
        box = await self.page.locator(sel).first.bounding_box()
        await self.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, sec, after)
    async def click_ll(self, lng, lat, sec=0.9, after=0.6):
        x, y = await px(self.page, lng, lat); await self.click(x, y, sec, after)
    async def ease(self, opts, extra=0.2):
        await self.page.evaluate("(o)=>window.__map.easeTo(o)", opts)
        await self.hold(opts.get("duration", 3000) / 1000 + extra)
    async def flyto(self, opts, extra=0.2):
        await self.page.evaluate("(o)=>window.__map.flyTo(o)", opts)
        await self.hold(opts.get("duration", 4000) / 1000 + extra)
    async def stop(self):
        await self.page.evaluate("window.__thaw()")
        print(f"{os.path.basename(self.folder)}: {self.n} frames = {self.n / FPS:.1f}s video, took {time.time() - self.t0:.0f}s")

async def launch(p, w=1920, h=1080, mobile=False):
    b = await p.chromium.launch(channel="chrome", headless=True, args=ARGS)
    ctx = await b.new_context(viewport={"width":w,"height":h}, device_scale_factor=1, locale="he-IL",
                              has_touch=mobile, is_mobile=mobile, permissions=["clipboard-read","clipboard-write"])
    await ctx.add_init_script(VT_JS); await ctx.add_init_script(CURSOR_JS)
    page = await ctx.new_page()
    page.on("console", lambda m: m.type == "error" and "404" not in m.text and print("CONSOLE", m.text[:200]))
    return b, page

async def ready(page, extra=2.0, timeout=60):
    await page.wait_for_function("window.__map && performance.getEntriesByName('ready').length", timeout=timeout*1000)
    await idle(page, timeout)
    await asyncio.sleep(extra)

async def idle(page, timeout=60):
    try:
        await page.evaluate("""(t)=>new Promise(r=>{const m=window.__map; const to=setTimeout(r,t);
          const chk=()=>{ if(m.loaded() && m.areTilesLoaded()) {clearTimeout(to); r();} else m.once('idle',()=>{clearTimeout(to); r();}); }; chk(); })""", timeout*1000)
    except Exception as e: print("idle err", e)

async def glide(page, x0,y0,x1,y1, steps=30, dt=0.02):
    for i in range(steps+1):
        t=i/steps; s=t*t*(3-2*t)
        await page.mouse.move(x0+(x1-x0)*s, y0+(y1-y0)*s); await asyncio.sleep(dt)

async def click_el(page, sel, pause=0.6):
    box = await page.locator(sel).first.bounding_box()
    x,y = box["x"]+box["width"]/2, box["y"]+box["height"]/2
    cur = await page.evaluate("()=>[parseFloat(window.__cur?.style.left)||960, parseFloat(window.__cur?.style.top)||540]")
    await glide(page, cur[0],cur[1],x,y, steps=25)
    await asyncio.sleep(0.15)
    await page.mouse.click(x,y)
    await asyncio.sleep(pause)

async def px(page, lng, lat):
    return await page.evaluate("([a,b])=>{const p=window.__map.project([a,b]); const r=window.__map.getCanvas().getBoundingClientRect(); return [p.x+r.left,p.y+r.top]}", [lng,lat])

async def click_ll(page, lng, lat, pause=0.8):
    x,y = await px(page,lng,lat)
    cur = await page.evaluate("()=>[parseFloat(window.__cur?.style.left)||960, parseFloat(window.__cur?.style.top)||540]")
    await glide(page, cur[0],cur[1],x,y, steps=30)
    await asyncio.sleep(0.15); await page.mouse.click(x,y); await asyncio.sleep(pause)

async def ease(page, opts, wait=True):
    d = opts.get("duration", 3000)
    await page.evaluate("(o)=>window.__map.easeTo(o)", opts)
    if wait: await asyncio.sleep(d/1000 + 0.2)
async def fly(page, opts):
    d = opts.get("duration", 4000)
    await page.evaluate("(o)=>window.__map.flyTo(o)", opts)
    await asyncio.sleep(d/1000 + 0.2)
