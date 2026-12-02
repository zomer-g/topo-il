// Route files in flight mode: open a KML, KMZ, GPX or GeoJSON file as the flight
// path, and download the planned flight as KML (with a Google Earth tour) or GPX.
//
// Opening a file:
//  - a file this module wrote carries the whole flight (the share-link state) in
//    KML ExtendedData or a GPX extension, and comes back exactly;
//  - a Google Earth tour (gx:Tour, gx:FlyTo with a Camera or LookAt) becomes points
//    with their own height, tilt and speed, and a look direction for the path;
//  - otherwise the longest track (the others can be picked) is thinned to a few
//    dozen points. Heights in the file, when they are above the ground, can be
//    used as each point's height.
// The file is read in the browser only, and is not added to the route-files list
// (tracks.js): the flight path on the map is the file.
import { $, fmt, notify, toast, toastOk, toastErr, call } from "./util.js";
import { parseFile, readXml, simplifyTo, ACCEPT } from "./trackfiles.js";
import * as flight from "./flight.js";
import * as state from "./state.js";

const MAX_PTS = 50;          // points from a file: the share-link budget of the route files
const MAX_PTS_FOLLOW = 160;  // heights above the ground to follow: keep the climbs and dips (a longer link)
const MAX_SIZE = 60e6;
const MAX_ROWS = 8;          // tracks offered when a file has several
const KEY = "topo-il-flight";                               // KML ExtendedData name
const NS = "https://topo-il-zomerg.xhostd.app/ns/flight/1"; // GPX extension namespace
const RAD = Math.PI / 180, R = 6371008.8;

let cur = null;              // the file now flying (see openFile)
let busy = 0;                // our own loads replace the flight: keep the note

export function init() {
  $("fly-input").accept = ACCEPT;
  $("fly-open").onclick = () => $("fly-input").click();
  $("fly-input").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; open(f); };
  $("fly-kml").onclick = () => download("kml");
  $("fly-gpx").onclick = () => download("gpx");
  flight.onReset(() => { if (!busy) { cur = null; render(); } });
  render();
}

// ---------- opening ----------
/** Open files into the flight (the first one; a flight has one path). Also used for drops in flight mode. */
export async function open(files) {
  if (!files.length) return;
  const f = files[0];
  if (f.size > MAX_SIZE) return toastErr(`הקובץ ${f.name} גדול מדי (יותר מ-60 מ"ב)`);
  const done = notify("קורא את " + f.name + "...", { type: "loading" });
  const name = f.name.replace(/\.(kml|kmz|gpx|geojson|json)$/i, "");
  try {
    const doc = await readXml(f);
    const saved = doc && savedFlight(doc);
    if (saved) {
      busy++;
      try { await flight.setState(saved); } finally { busy--; }
      cur = { name, kind: "saved" };
    } else {
      const tour = doc && readTour(doc);
      if (tour) await openTour(name, tour);
      else await openLines(name, await parseFile(f), doc);
    }
  } catch (e) {
    done();
    console.warn("flight file", f.name, e);
    return toastErr(`לא ניתן לפתוח את ${f.name}: ${e.message || "שגיאה"}`);
  }
  done();
  render();
  state.touch();
  const more = files.length > 1 ? " (רק הקובץ הראשון: לטיסה יש מסלול אחד)" : "";
  if (cur.kind === "lines" && cur.lines.length > 1) toastOk(`נבחר המסלול הארוך מתוך ${cur.lines.length}${more}`);
  else toastOk((cur.kind === "tour" ? "הסיור נפתח" : cur.kind === "saved" ? "הטיסה נפתחה" : "הקובץ נפתח") + more);
}

// a file written by download(): the flight's state, exactly as the share link holds it
function savedFlight(doc) {
  let text = "";
  for (const d of doc.getElementsByTagNameNS("*", "Data")) if (d.getAttribute("name") === KEY) text = d.textContent;
  const g = doc.getElementsByTagNameNS(NS, "flight")[0];
  if (!text && g) text = g.textContent;
  if (!text.trim()) return null;
  try {
    const o = JSON.parse(text.trim());
    return o && Array.isArray(o.p) && o.p.length >= 2 ? o : null;
  } catch { return null; }
}

// ---------- tracks ----------
async function openLines(name, r, doc) {
  const lines = r.lines.map((l, i) => ({ name: l.name || (r.lines.length > 1 ? "מסלול " + (i + 1) : ""), coords: l.parts.flat() }))
    .filter((l) => l.coords.length >= 2);
  // only placemarks: fly from one to the next, in the file's order
  if (!lines.length && r.points.length >= 2) lines.push({ name: "נקודות הציון", coords: r.points.map((p) => [p.lng, p.lat]) });
  if (!lines.length) throw new Error("אין בקובץ מסלול לטיסה");
  lines.forEach((l) => (l.len = lengthOf(l.coords)));
  // KML heights relative to the ground are heights above the ground already
  const rel = !!doc && [...doc.getElementsByTagNameNS("*", "altitudeMode")].some((e) => e.textContent.trim() === "relativeToGround");
  let idx = 0;
  lines.forEach((l, i) => { if (l.len > lines[idx].len) idx = i; });
  // keep the look direction chosen, but a look-at point belongs to the previous path
  const lk = document.querySelector("#fly-look button.on").dataset.look;
  cur = { name, kind: "lines", lines, rel, idx, useH: false, look: lk === "target" ? { look: "forward" } : null };
  await pickLine(idx);
}
async function pickLine(i) {
  const l = cur.lines[i];
  cur.idx = i;
  const hasEle = l.coords.filter((q) => Number.isFinite(q[2])).length >= l.coords.length * 0.8;
  // with heights, thinning keeps the climbs and dips too, not only the turns
  const c = hasEle ? thin3d(l.coords, cur.rel ? MAX_PTS_FOLLOW : MAX_PTS) : simplifyTo(l.coords, MAX_PTS);
  cur.pts = c.map((q) => ({ lng: q[0], lat: q[1] }));
  cur.abs = null;
  if (hasEle) {
    const ground = await call("elevations", { points: c.map((q) => [q[0], q[1]]) });
    // heights above sea level; KML heights relative to the ground are above the ground
    const abs = c.map((q, k) => (!Number.isFinite(q[2]) ? null : !cur.rel ? q[2] : Number.isFinite(ground[k]) ? ground[k] + q[2] : null));
    cur.rh = cur.rel ? c.map((q) => (Number.isFinite(q[2]) ? q[2] : null)) : null;
    // heights on the ground (a hike, a ride: GPS noise around the ground) say
    // nothing about a flight; a quarter of the points well above it does
    const agl = abs.map((a, k) => (Number.isFinite(a) && Number.isFinite(ground[k]) ? a - ground[k] : null)).filter(Number.isFinite).sort((a, b) => a - b);
    if (agl.length && agl[Math.floor(agl.length * 0.75)] > 25) { cur.abs = abs; cur.agl = agl; }
  }
  // heights relative to the ground say outright how high to fly: use them
  cur.useH = !!(cur.rel && cur.abs);
  await apply();
}

// ---------- Google Earth tours ----------
// gx:FlyTo views, as camera positions: { lng, lat, alt, mode, heading, tilt, dur }
function readTour(doc) {
  const tour = doc.getElementsByTagNameNS("*", "Tour")[0];
  if (!tour) return null;
  const out = [];
  for (const ft of tour.getElementsByTagNameNS("*", "FlyTo")) {
    const v = ft.getElementsByTagNameNS("*", "Camera")[0] || ft.getElementsByTagNameNS("*", "LookAt")[0];
    if (!v) continue;
    const num = (n, d = 0) => { const x = parseFloat(childText(v, n)); return Number.isFinite(x) ? x : d; };
    let lng = num("longitude", NaN), lat = num("latitude", NaN), alt = num("altitude");
    const heading = num("heading"), tilt = num("tilt");
    const mode = childText(v, "altitudeMode") || "clampToGround";
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (v.localName === "LookAt") {
      // the camera stands back from the looked-at point, along the heading, at range
      const range = num("range", 1000);
      const back = range * Math.sin(tilt * RAD);
      lat -= (back * Math.cos(heading * RAD)) / (RAD * R);
      lng -= (back * Math.sin(heading * RAD)) / (RAD * R * Math.cos(lat * RAD));
      alt += range * Math.cos(tilt * RAD);
    }
    out.push({ lng, lat, alt, mode, heading, tilt, dur: Math.max(0, parseFloat(childText(ft, "duration")) || 0) });
  }
  return out.length >= 2 ? out : null;
}
async function openTour(name, views) {
  // views that stand still (a turn on the spot) add their time to the next move
  const kept = [];
  let acc = 0;
  for (const v of views) {
    acc += v.dur;
    if (kept.length && dist(kept[kept.length - 1], v) < 10) continue;
    kept.push({ ...v, dur: acc });
    acc = 0;
  }
  if (kept.length < 2) throw new Error("המצלמה בסיור לא זזה ממקומה, ואין מסלול לטיסה");
  // a tour that ends where it began is a closed path
  const loop = kept.length > 3 && dist(kept[0], kept[kept.length - 1]) < 30;
  if (loop) kept.pop();
  const n = kept.length;
  // speed: distance over the FlyTo time, the mean of the way in and the way out
  const segV = kept.map((v, i) => (i && v.dur > 0 ? (dist(kept[i - 1], v) / v.dur) * 3.6 : null));
  kept.forEach((v, i) => {
    const s = [segV[i], segV[i + 1]].filter(Number.isFinite);
    v.v = s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
  });
  const lookDir = tourLook(kept);
  const ground = await call("elevations", { points: kept.map((v) => [v.lng, v.lat]) });
  kept.forEach((v, i) => {
    const g = ground[i];
    v.abs = v.mode === "relativeToGround" ? (Number.isFinite(g) ? g + v.alt : null) : v.mode === "clampToGround" ? (Number.isFinite(g) ? g : null) : v.alt;
    v.agl = Number.isFinite(v.abs) && Number.isFinite(g) ? v.abs - g : null;
  });
  // thin to the point budget; each kept view keeps its own values
  const thin = simplifyTo(kept.map((v) => [v.lng, v.lat, 0, v]), MAX_PTS).map((q) => q[3]);
  // not at one point: each view keeps its own direction from the course (the flight
  // blends them), so the path looks along the course and the points turn from it
  const perView = lookDir.look !== "target";
  cur = { name, kind: "tour", look: perView ? { look: "forward", loop } : { ...lookDir, loop }, useH: true, views: views.length };
  cur.pts = thin.map((v) => {
    const p = { lng: v.lng, lat: v.lat };
    if (Number.isFinite(v.v)) p.v = clamp(nice(v.v), 20, 1500);
    if (perView) p.tilt = Math.round(clamp(90 - v.tilt, 2, 70));
    if (perView && Number.isFinite(v.rel)) { const y = Math.round(v.rel / 5) * 5; p.yaw = y === -180 ? 180 : y; }
    return p;
  });
  cur.abs = thin.map((v) => v.abs);
  cur.agl = thin.map((v) => v.agl).filter(Number.isFinite);
  await apply();
}
// one look direction for the whole tour: along the path, to a side, or at one point
function tourLook(vs) {
  const o = vs[0], xy = vs.map((v) => [(v.lng - o.lng) * RAD * R * Math.cos(o.lat * RAD), (v.lat - o.lat) * RAD * R]);
  const n = vs.length, cls = { forward: 0, left: 0, right: 0 };
  for (let i = 0; i < n; i++) {
    const a = xy[Math.max(0, i - 1)], b = xy[Math.min(n - 1, i + 1)];
    const course = Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD;
    const rel = ((vs[i].heading - course + 540) % 360) - 180;
    vs[i].rel = rel;
    if (Math.abs(rel) < 35) cls.forward++;
    else if (rel <= -55 && rel >= -125) cls.left++;
    else if (rel >= 55 && rel <= 125) cls.right++;
  }
  const best = Object.keys(cls).reduce((a, b) => (cls[b] > cls[a] ? b : a));
  if (cls.forward >= 0.7 * n) return { look: "forward" };
  // do the views' rays meet near one point (circling a summit looks to the side,
  // but at one place)? Only when they look in clearly different directions.
  // Least squares over the rays.
  let a11 = 0, a12 = 0, a22 = 0, b1 = 0, b2 = 0;
  const dirs = vs.map((v) => [Math.sin(v.heading * RAD), Math.cos(v.heading * RAD)]);
  xy.forEach(([x, y], i) => {
    const [ux, uy] = dirs[i];
    const m11 = 1 - ux * ux, m12 = -ux * uy, m22 = 1 - uy * uy;
    a11 += m11; a12 += m12; a22 += m22;
    b1 += m11 * x + m12 * y; b2 += m12 * x + m22 * y;
  });
  const det = a11 * a22 - a12 * a12;
  const hs = vs.map((v) => v.heading);
  const spread = Math.max(...hs.map((h) => Math.max(...hs.map((k) => Math.abs(((k - h + 540) % 360) - 180)))));
  if (spread > 60 && Math.abs(det) > 1e-6 * n * n) {
    const tx = (a22 * b1 - a12 * b2) / det, ty = (a11 * b2 - a12 * b1) / det;
    const hits = xy.filter(([x, y], i) => {
      const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy);
      return d > 50 && (dx * dirs[i][0] + dy * dirs[i][1]) / d > Math.cos(25 * RAD);
    }).length;
    if (hits >= 0.75 * n) {
      return { look: "target", at: { lng: o.lng + tx / (RAD * R * Math.cos(o.lat * RAD)), lat: o.lat + ty / (RAD * R) } };
    }
  }
  // otherwise along the path or to a side, when most views agree
  return { look: cls[best] >= 0.5 * n ? best : "forward" };
}

// ---------- into the flight ----------
async function apply() {
  busy++;
  try {
    // heights above the ground (relativeToGround): each point gets the file's
    // height and the camera follows them as they are (flight.js "follow")
    const follow = !!(cur.useH && cur.rh);
    const pts = follow ? cur.pts.map((p, k) => (Number.isFinite(cur.rh[k]) ? { ...p, h: Math.max(2, Math.round(cur.rh[k])) } : p)) : cur.pts;
    await flight.loadPath(pts, { ...(cur.look || {}), f: follow ? 1 : null });
    if (cur.kind === "lines") cur.look = null;   // from now on keep what the user picks
    // heights above sea level: the camera passes each point at the file's height
    if (cur.useH && cur.abs && !follow) flight.fitHeights(cur.abs);
  } finally { busy--; }
  render();
  state.touch();
}

function render() {
  const box = $("fly-file");
  box.hidden = !cur;
  $("fly-open").textContent = cur ? "פתיחת קובץ אחר" : "פתיחת קובץ";
  if (!cur) return box.replaceChildren();
  const p = (text) => { const e = document.createElement("p"); e.className = "fine"; e.textContent = text; return e; };
  const head = document.createElement("p");
  head.className = "fine";
  const b = document.createElement("b");
  b.dir = "auto"; b.textContent = cur.name;
  head.append("מהקובץ ", b, cur.kind === "tour" ? `: סיור של Google Earth (${cur.views} מבטים)` : cur.kind === "saved" ? ": טיסה ששמרתם" : "");
  const out = [head];
  if (cur.kind === "tour") {
    out.push(p(cur.look.look === "target" ? "המצלמה בסיור מביטה אל נקודה אחת, והיא סומנה כנקודת המבט. לכל נקודה נלקחו המהירות והגובה מהסיור."
      : "לכל נקודה נלקחו מהסיור הגובה, הזווית מתחת לאופק, המהירות וכיוון המבט ביחס לכיוון הטיסה."));
  }
  if (cur.kind === "lines" && cur.lines.length > 1) {
    out.push(p(`בקובץ ${cur.lines.length} מסלולים. נבחר הארוך, ואפשר לבחור אחר:`));
    const chips = document.createElement("div");
    chips.className = "chips";
    cur.lines.slice(0, MAX_ROWS).forEach((l, i) => {
      const c = document.createElement("button");
      c.dir = "auto";
      c.textContent = (l.name || "מסלול " + (i + 1)) + " · " + fmt.km(l.len);
      c.classList.toggle("on", i === cur.idx);
      c.onclick = () => i !== cur.idx && pickLine(i);
      chips.append(c);
    });
    out.push(chips);
  }
  if (cur.abs && cur.agl.length) {
    const mean = fmt.m(cur.agl.reduce((a, v) => a + v, 0) / cur.agl.length);
    const btn = document.createElement("button");
    if (cur.useH && cur.rh) {
      out.push(p(`המצלמה עוקבת אחרי הגובה מעל הקרקע שבקובץ (בממוצע ${mean}), כמעט בלי החלקה.`));
      btn.className = "btn quiet"; btn.textContent = "גובה לפי הסרגל";
    } else if (cur.useH) {
      out.push(p(`הגובה של כל נקודה נלקח מהקובץ (בממוצע ${mean} מעל הקרקע).`));
      btn.className = "btn quiet"; btn.textContent = "גובה לפי הסרגל";
    } else {
      out.push(p(`בקובץ יש גבהים, בממוצע ${mean} מעל הקרקע.`));
      btn.className = "btn ghost"; btn.textContent = "שימוש בגבהים מהקובץ";
    }
    btn.onclick = () => { cur.useH = !cur.useH; apply(); };
    const row = document.createElement("div");
    row.className = "row"; row.append(btn);
    out.push(row);
  }
  box.replaceChildren(...out);
}

// ---------- downloading the flight ----------
function download(kind) {
  const P = flight.plan();
  if (!P) return toast("סמנו לפחות שתי נקודות");
  const text = kind === "kml" ? kml(P) : gpx(P);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: kind === "kml" ? "application/vnd.google-earth.kml+xml" : "application/gpx+xml" }));
  a.download = "topo-il-flight." + kind;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toastOk(kind === "kml" ? "קובץ ה-KML הורד" : "קובץ ה-GPX הורד");
}
// the camera path at even steps, at most max samples
function cams(P, max) {
  const n = Math.max(2, Math.min(max, Math.ceil(P.L / 20) + 1));
  return Array.from({ length: n }, (_, i) => ({ d: (P.L * i) / (n - 1), ...P.camera((P.L * i) / (n - 1)) }));
}
// tour stops: about one every 2 seconds of flight, closer where the height changes
// fast (Google Earth flies straight between them), at most 900
function stops(P) {
  let k = 1, out;
  do {
    out = [];
    for (let d = 0; d < P.L;) {
      out.push(d);
      const a = P.camera(d).alt;
      let s = Math.max(30, (P.speedAt(d) / 3.6) * 2) * k;
      while (s > 10 * k && Math.abs(P.camera(Math.min(P.L, d + s)).alt - a) > 15) s /= 2;
      d += s;
    }
    out.push(P.L);
    k *= 1.5;
  } while (out.length > 900);
  return out;
}
const n6 = (v) => +v.toFixed(6), n1 = (v) => +v.toFixed(1);
const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
const TITLE = "טיסה בטופו ישראל";

function kml(P) {
  const line = cams(P, 1500).map((c) => `${n6(c.lng)},${n6(c.lat)},${n1(c.alt)}`).join(" ");
  const ds = stops(P);
  const fly = ds.map((d, i) => {
    const c = P.camera(d);
    const dur = i ? P.timeAt(d) - P.timeAt(ds[i - 1]) : 3;
    return `      <gx:FlyTo><gx:duration>${+dur.toFixed(2)}</gx:duration><gx:flyToMode>${i ? "smooth" : "bounce"}</gx:flyToMode>
        <Camera><longitude>${n6(c.lng)}</longitude><latitude>${n6(c.lat)}</latitude><altitude>${n1(c.alt)}</altitude><heading>${n1(c.bearing)}</heading><tilt>${n1(c.pitch)}</tilt><roll>0</roll><altitudeMode>absolute</altitudeMode></Camera></gx:FlyTo>`;
  }).join("\n");
  const marks = P.points.map((q, i) => {
    const c = P.camera(Math.min(q.d, P.L));
    return `    <Placemark><name>${i + 1}</name><styleUrl>#pt</styleUrl>
      <ExtendedData><Data name="h"><value>${q.h}</value></Data><Data name="tilt"><value>${q.tilt}</value></Data><Data name="v"><value>${q.v}</value></Data><Data name="yaw"><value>${q.yaw}</value></Data></ExtendedData>
      <Point><altitudeMode>absolute</altitudeMode><coordinates>${n6(q.lng)},${n6(q.lat)},${n1(c.alt)}</coordinates></Point></Placemark>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>${TITLE}</name>
  <description>${esc(`אורך ${fmt.km(P.L)}, משך ${clock(P.T)}. בגוגל ארץ: לחיצה כפולה על "סיור הטיסה" מפעילה אותו. נוצר בטופו ישראל, ${location.origin}`)}</description>
  <ExtendedData><Data name="${KEY}"><value>${esc(JSON.stringify({ ver: 1, ...P.state }))}</value></Data></ExtendedData>
  <Style id="path"><LineStyle><color>ffa03f6b</color><width>3</width></LineStyle></Style>
  <Style id="pt"><IconStyle><scale>0.7</scale></IconStyle></Style>
  <gx:Tour>
    <name>סיור הטיסה</name>
    <gx:Playlist>
${fly}
    </gx:Playlist>
  </gx:Tour>
  <Placemark>
    <name>מסלול המצלמה</name>
    <styleUrl>#path</styleUrl>
    <LineString><tessellate>0</tessellate><altitudeMode>absolute</altitudeMode><coordinates>${line}</coordinates></LineString>
  </Placemark>
  <Folder>
    <name>נקודות המסלול</name>
${marks}
  </Folder>
</Document>
</kml>
`;
}

function gpx(P) {
  const t0 = Date.now();
  const time = (d) => new Date(t0 + P.timeAt(d) * 1000).toISOString().replace(/\.\d+Z$/, "Z");
  const trk = cams(P, 1500).map((c) => `<trkpt lat="${n6(c.lat)}" lon="${n6(c.lng)}"><ele>${n1(c.alt)}</ele><time>${time(c.d)}</time></trkpt>`).join("\n");
  const wpt = P.points.map((q, i) => `<wpt lat="${n6(q.lat)}" lon="${n6(q.lng)}"><ele>${n1(P.camera(Math.min(q.d, P.L)).alt)}</ele><name>${i + 1}</name></wpt>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="topo-il" xmlns="http://www.topografix.com/GPX/1/1" xmlns:topoil="${NS}">
<metadata><name>${TITLE}</name><extensions><topoil:flight>${esc(JSON.stringify({ ver: 1, ...P.state }))}</topoil:flight></extensions></metadata>
${wpt}
<trk><name>${TITLE}</name><trkseg>
${trk}
</trkseg></trk>
</gpx>
`;
}

// ---------- helpers ----------
// Douglas-Peucker in metres with the height counted too (a metre up weighs as
// much as 3 m across), loosened until at most max points remain; points without
// a height count as on the line's height
function thin3d(coords, max) {
  const o = coords[0], kx = RAD * R * Math.cos(o[1] * RAD), ky = RAD * R;
  const P = coords.map((q) => [(q[0] - o[0]) * kx, (q[1] - o[1]) * ky, Number.isFinite(q[2]) ? q[2] * 3 : NaN]);
  for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i][2])) P[i][2] = i ? P[i - 1][2] : 0;
  const run = (tol) => {
    const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
    const stack = [[0, P.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      const A = P[a], B = P[b], d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      let md = 0, mi = -1;
      for (let i = a + 1; i < b; i++) {
        const v = [P[i][0] - A[0], P[i][1] - A[1], P[i][2] - A[2]];
        const t = L2 ? Math.max(0, Math.min(1, (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / L2)) : 0;
        const e = Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]);
        if (e > md) { md = e; mi = i; }
      }
      if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return coords.filter((_, i) => keep[i]);
  };
  if (coords.length <= max) return coords;
  // the smallest tolerance that fits: as many of the max points as possible
  let lo = 0.5, hi = 1, out = run(hi);
  while (out.length > max && hi < 1e6) { lo = hi; hi *= 2; out = run(hi); }
  for (let k = 0; k < 14; k++) {
    const mid = (lo + hi) / 2, r = run(mid);
    if (r.length > max) lo = mid; else { hi = mid; out = r; }
  }
  return out;
}
function childText(el, name) {
  for (const c of el.children) if (c.localName === name) return c.textContent.trim();
  return "";
}
function dist(a, b) {
  const x = (b.lng - a.lng) * RAD * R * Math.cos(((a.lat + b.lat) / 2) * RAD), y = (b.lat - a.lat) * RAD * R;
  return Math.hypot(x, y);
}
function lengthOf(c) {
  let s = 0;
  for (let i = 1; i < c.length; i++) s += dist({ lng: c[i - 1][0], lat: c[i - 1][1] }, { lng: c[i][0], lat: c[i][1] });
  return s;
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// round like the sliders do: 2 significant steps of 5
function nice(v) { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)) / 2; return Math.round(v / p) * p; }
function clock(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
