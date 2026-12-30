// The north button (btn-north): its arrow always points to north on the screen,
// whatever the map's bearing. A press turns the map north up; a second press on
// a map that is already north up looks straight down (computers) or, on phones
// and tablets, makes the map follow the device's compass heading. A press while
// following goes back to north up, and so does turning the map by hand.
// Not kept in the link (it is about the device, not the view).
import { $, toast } from "./util.js";

let map, arrow, following = false, heading = null, lastSet = 0, gotEvent = false, waitT = null;
const touch = matchMedia("(pointer: coarse)").matches;

const norm = (a) => ((a % 360) + 540) % 360 - 180;   // -180..180

function drawArrow() {
  arrow.style.transform = `rotate(${-map.getBearing()}deg)`;
}

function setFollow(on) {
  following = on;
  const b = $("btn-north");
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "המפה מסתובבת לפי כיוון המכשיר. לחיצה: צפון למעלה" : title();
  clearTimeout(waitT);
  if (!on) {
    removeEventListener("deviceorientationabsolute", onOrient);
    removeEventListener("deviceorientation", onOrient);
    heading = null;
  }
}

/** Another view takes the camera (the view from the ground): the map stops following the device. */
export const stop = () => { if (following) setFollow(false); };

const title = () => touch ? "צפון למעלה. לחיצה נוספת: המפה מסתובבת לפי כיוון המכשיר" : "צפון למעלה. לחיצה נוספת: מבט מלמעלה";

function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;          // iOS
  else if (e.absolute && typeof e.alpha === "number") h = 360 - e.alpha;               // Android
  if (h == null) return;
  gotEvent = true;
  h += (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  // smooth: move part of the way, the short way round
  heading = heading == null ? h : heading + norm(h - heading) * 0.3;
  const now = performance.now();
  if (now - lastSet < 80 || Math.abs(norm(heading - map.getBearing())) < 1) return;
  lastSet = now;
  map.jumpTo({ bearing: norm(heading) });
}

async function startFollow() {
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) { toast("המכשיר לא מדווח על כיוון"); return; }
  if (typeof DOE.requestPermission === "function") {          // iOS asks once, on a tap
    try {
      if ((await DOE.requestPermission()) !== "granted") { toast("אין הרשאה לחיישן הכיוון"); return; }
    } catch { toast("אין הרשאה לחיישן הכיוון"); return; }
  }
  gotEvent = false;
  setFollow(true);
  if ("ondeviceorientationabsolute" in window) addEventListener("deviceorientationabsolute", onOrient);
  else addEventListener("deviceorientation", onOrient);
  toast("המפה מסתובבת לפי כיוון המכשיר");
  waitT = setTimeout(() => {
    if (following && !gotEvent) { setFollow(false); toast("המכשיר לא מדווח על כיוון מצפן"); }
  }, 2500);
}

function northUp() {
  map.easeTo({ bearing: 0, duration: 500 });
}

function press() {
  if (following) { setFollow(false); northUp(); toast("צפון למעלה"); return; }
  if (Math.abs(norm(map.getBearing())) > 0.5) { northUp(); return; }
  if (touch) startFollow();
  else map.easeTo({ pitch: 0, duration: 600 });
}

export function init(m) {
  map = m;
  const b = $("btn-north");
  arrow = b.querySelector("svg");
  arrow.style.transition = "none";
  b.title = title();
  b.setAttribute("aria-label", "צפון");
  b.onclick = press;
  map.on("rotate", drawArrow);
  map.on("pitch", drawArrow);
  // turning the map by hand ends following
  map.on("rotatestart", (e) => { if (following && e.originalEvent) setFollow(false); });
  drawArrow();
}
