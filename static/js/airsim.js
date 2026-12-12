// Takeoff and landing simulator: an aircraft flies an instrument procedure of the Israeli AIP
// (פמ"ת) over the 3D map, on a timeline. Ben Gurion (LLBG) and Ramon (LLER) approaches and
// departures, and Haifa's (LLHA) arrival with a visual circuit.
// Data: static/aip/procedures.json from pipeline/19_aip_procedures.py (fixes, runways, legs),
// and the chart pages as static/aip/<chart>.webp, shown in the "דף התוכנית" window.
//
// The flight is computed once per choice (procedure, entry, category, missed approach) by a
// small pilot model stepped every 0.25 s: it steers each leg like an FMS (TF/CF along the
// line, DF direct, CA a course until an altitude, RF an arc round its centre, fly-by turns
// started early by the turn radius at 25° bank), climbs at the category's rate under the
// at-or-below limits, descends to each fix's altitude, follows the glide path after the FAF,
// flares, touches down and brakes; or goes around at the OCA and flies the missed approach.
// No wind, ISA, one performance set per category. For learning only, never for navigation.
//
// Drawing: a MapLibre custom WebGL layer (x-sim-3d) with a low-poly airliner, the flown path
// as a line in the air and a see-through curtain down to sea level (the terrain hides what
// is under the ground); the ground track and fixes are GeoJSON layers.
// Link key `sim`: p procedure id, b entry index, c category (default C), ma=1 missed approach,
// t seconds into the flight, v camera (f follow, k cockpit, o free; default f), x playback
// speed, ch=1 chart window open.
import { $, toast, geojson } from "./util.js";
import { touch } from "./state.js";

const RAD = Math.PI / 180, NM = 1852, FT = 0.3048, KT = 0.514444, G = 9.81, R = 6371008.8;
const DATA_URL = "/static/aip/procedures.json";
const SPEEDS = [1, 2, 4, 8, 16, 32];

// one performance set per approach category (ICAO speeds at the threshold)
const CATS = {
  A: { label: "A: מטוס קל (כמו ססנה 172)", vr: 55, climbIas: 80, app: 80, init: 110, cruise: 110, climb: 700, desc: 700, bank: 20, acc: 1.2, brake: 1.6, len: 8.3, td: 150 },
  B: { label: "B: דו-מנועי קטן (כמו קינג אייר)", vr: 95, climbIas: 150, app: 110, init: 160, cruise: 220, climb: 1500, desc: 1500, bank: 25, acc: 1.6, brake: 2.0, len: 14, td: 250 },
  C: { label: "C: מטוס נוסעים (כמו איירבוס A320)", vr: 140, climbIas: 250, app: 140, init: 210, cruise: 250, climb: 2500, desc: 1800, bank: 25, acc: 2.0, brake: 2.2, len: 37.6, td: 350 },
  D: { label: "D: מטוס רחב-גוף (כמו בואינג 777)", vr: 160, climbIas: 250, app: 150, init: 220, cruise: 250, climb: 2200, desc: 1800, bank: 25, acc: 1.7, brake: 2.2, len: 63.7, td: 400 },
};
const PHASES = [
  ["גלגול המראה", "#475569"], ["טיפוס", "#2563eb"], ["בדרך", "#0e7490"], ["גישה ראשונית", "#7c3aed"],
  ["גישת ביניים", "#c2410c"], ["גישה סופית", "#dc2626"], ["יישור ונגיעה", "#dc2626"], ["גלגול נחיתה", "#475569"],
  ["גישה מוחמצת", "#16a34a"], ["המתנה", "#16a34a"],
];
const P = { roll: 0, climb: 1, enroute: 2, initial: 3, inter: 4, final: 5, flare: 6, rollout: 7, missed: 8, hold: 9 };

let map, data, loading, active = false;
let proc = null, branch = 0, cat = "C", missed = false;
let sim = null;               // the computed flight
let t = 0, playing = false, speed = 4, view = "f", last = 0, raf = 0;
let bOff = 0;                 // follow camera: the user's turn from the heading
let chartOpen = false, chartTab = 0, chartZoom = 1;
let layer = null;             // the custom layer object
let restoring = false;

const exag = () => (map.terrain ? map.terrain.exaggeration : 1);
const wrap180 = (a) => { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const nf = (v) => Math.round(v).toLocaleString("en-US");
export const isPlaying = () => playing;
export const holdsCamera = () => active && !!sim && view !== "o" && (playing || view === "k");

// ---------------------------------------------------------------- geodesy
function dist(a, b) {
  const la1 = a[1] * RAD, la2 = b[1] * RAD, dla = la2 - la1, dlo = (b[0] - a[0]) * RAD;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function brg(a, b) {
  const la1 = a[1] * RAD, la2 = b[1] * RAD, dlo = (b[0] - a[0]) * RAD;
  return (Math.atan2(Math.sin(dlo) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dlo)) / RAD + 360) % 360;
}
function dest(p, b, d) {
  const la1 = p[1] * RAD, lo1 = p[0] * RAD, br = b * RAD, dr = d / R;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(dr) + Math.cos(la1) * Math.sin(dr) * Math.cos(br));
  const lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(dr) * Math.cos(la1), Math.cos(dr) - Math.sin(la1) * Math.sin(la2));
  return [lo2 / RAD, la2 / RAD];
}
// signed cross-track (m, + right of the line) and along-track to b (m) of p on the line a->b
function track(p, a, crs) {
  const d = dist(a, p), b = brg(a, p) - crs;
  return { xte: d * Math.sin(b * RAD), at: d * Math.cos(b * RAD) };
}

// ---------------------------------------------------------------- the flight
const recip = (r) => String(((+r + 17) % 36) + 1).padStart(2, "0");
function rwyOf(ap, r) {
  const a = data.airports[ap], w = a.rwy[r], o = a.rwy[recip(r)];
  return { thr: w.thr, brg: w.brg, len: w.len, elev: w.elev, elev2: o ? o.elev : w.elev };
}
const fixPos = (id) => data.fixes[id];
export function fixLabel(id) {
  if (!id) return "";
  let m = id.match(/^([A-Z]{3})\/R(\d{3})\/([\d.]+)$/);
  if (m) return `${m[1]} R${m[2]}/${m[3]}`;
  if (/^LL[A-Z]{2}\d\d\/[\d.]+$/.test(id)) return "FAF";
  if (/^LL[A-Z]{2}\d\d\//.test(id) || id.includes(">")) return "";
  if (/^(LL26FAP|ER19FAF|ER01FAF)$/.test(id)) return "FAF";
  if (id === "ER19IF") return "IF";
  return id;
}
// names for the timeline: unnamed points of Haifa's circuit get theirs, others none
const CIRCUIT = { dw1: "רגל עם הרוח", dw2: "פנייה לרגל הבסיס", base: "פנייה לסופי" };
function eventName(id) {
  const n = fixLabel(id);
  if (n) return n;
  const m = id.match(/^LLHA\d\d\/(\w+)$/);
  return m ? CIRCUIT[m[1]] : null;
}
function legAlt(l) {
  if (l.alt != null) return l.alt;
  if (l.at != null) return l.at;
  return null;
}
function constraintText(l) {
  const s = [];
  if (l.alt != null) s.push(nf(l.alt));
  else if (l.at != null) s.push(nf(l.at));
  else {
    if (l.min != null) s.push("≥" + nf(l.min));
    if (l.max != null) s.push("≤" + nf(l.max));
  }
  if (l.spd) s.push("MAX " + l.spd + " kt");
  return s.join(" ");
}

// Steps the pilot model through the procedure; returns samples every second and events.
function simulate(p, bi, catKey, goAround) {
  const C = CATS[catKey], ap = data.airports[p.ap], rw = rwyOf(p.ap, p.rwy);
  const dep = p.kind === "sid";
  const fin = p.final || { angle: 3, rdh: 50 };
  const angle = fin.angle || 3;
  let legs = [];
  const tag = (arr, ph) => arr.map((l) => ({ ...l, ph }));
  if (dep) legs = tag(p.legs, P.climb);
  else {
    const br = p.branches && p.branches[bi] ? p.branches[bi].legs : [];
    legs = [...tag(br, P.initial), ...tag(p.legs, P.inter), { pd: "FIN", ph: P.final }];
  }
  const thrElev = rw.elev * FT;
  const oca = p.oca ? p.oca["ABCD".indexOf(catKey)][0] * FT : thrElev + 300 * FT;
  const top = (p.top || 5000) * FT;

  // state
  let pos, hdg, alt, ias, vs = 0, bank = 0, pitch = 0, ground = false, phase, li, legStart;
  let mode = dep ? "dep" : "app";     // dep, app, ma, land, done
  let tdS = 0;                        // flare: along-runway metres where the flare starts
  const out = [], events = [];
  const ev = (name, kind) => events.push({ t: Math.round(time * 10) / 10, name, kind });
  let time = 0;

  if (dep) {
    pos = rw.thr.slice(); hdg = rw.brg; alt = thrElev; ias = 0; ground = true; phase = P.roll; li = 0; legStart = pos.slice();
    ev("תחילת ההמראה", "start");
  } else {
    const l0 = legs[0], l1 = legs[1];
    pos = fixPos(l0.fix).slice();
    const nxt = l1.fix ? fixPos(l1.fix) : rw.thr;
    hdg = brg(pos, nxt); alt = (legAlt(l0) || 5000) * FT;
    ias = Math.min(l0.spd || 250, C.init); phase = l0.ph; li = 1; legStart = pos.slice();
    ev(eventName(l0.fix) || l0.fix, "fix");
  }

  const legTarget = (l) => (l.pd === "FIN" ? rw.thr : l.fix ? fixPos(l.fix) : null);
  // the course of a leg, as flown from the point the aircraft starts it
  function legCourse(l, from) {
    if (l.pd === "CA" || l.pd === "FM") return l.true != null ? l.true : (l.crs || 0) + data.var;
    if (l.pd === "FIN") return rw.brg;
    if (l.pd === "CF" && l.true != null) return l.true;
    const tg = legTarget(l);
    return tg ? brg(from, tg) : hdg;
  }
  const tas = () => ias * (1 + 0.02 * (alt / FT) / 1000);
  const gsMs = () => Math.max(1, tas() * KT);
  const turnRadius = () => { const v = gsMs(); return (v * v) / (G * Math.tan(C.bank * RAD)); };

  function nextLeg() {
    const l = legs[li];
    if (l && l.fix && l.pd !== "FIN" && eventName(l.fix)) ev(eventName(l.fix), l.faf ? "faf" : "fix");
    legStart = l && l.fix ? fixPos(l.fix).slice() : pos.slice();
    li++;
    if (li >= legs.length) {
      if (mode === "ma" || dep) mode = "done";
    } else if (mode !== "ma" && !dep) phase = legs[li].ph;
    if (legs[li] && legs[li].pd === "HM") { phase = P.hold; ev("המתנה ב-" + (fixLabel(legs[li].fix) || legs[li].fix), "hold"); mode = "done"; }
  }

  // altitude cap ahead (departure and missed approach): at-or-below and "at" limits
  function capAhead() {
    let c = top;
    for (let j = li; j < legs.length; j++) {
      const l = legs[j];
      if (l.max != null) c = Math.min(c, l.max * FT);
      if (l.at != null) c = Math.min(c, l.at * FT);
    }
    return c;
  }
  // approach: the next fix that has an altitude, and the distance to it along the legs
  function nextAltTarget() {
    let d = 0, from = pos;
    for (let j = li; j < legs.length; j++) {
      const l = legs[j], tg = legTarget(l);
      if (!tg) continue;
      d += dist(from, tg); from = tg;
      if (l.pd === "FIN") return null;
      const a = legAlt(l);
      if (a != null) return { alt: a * FT, d };
    }
    return null;
  }

  const DT = 0.25;
  let sampleT = 0;
  for (let step = 0; step < 4 * 3600 * 2 && mode !== "done"; step++) {
    const l = legs[li];
    const tg = l ? legTarget(l) : null;
    let want = hdg;
    // ---------------- lateral guidance and leg changes
    if (!ground && l) {
      if (l.pd === "CA") {
        want = legCourse(l);
        if (alt >= (l.min || l.at || 1000) * FT - 25 * FT) nextLeg();
      } else if (l.pd === "RF") {
        const c = fixPos(l.ctr), r = dist(c, tg), cw = l.turn !== "L";
        const th = brg(c, pos), e = dist(c, pos) - r;
        want = th + (cw ? 90 : -90) + (cw ? 1 : -1) * clamp(e * 0.03, -40, 40);
        const left = wrap180(brg(c, tg) - th) * (cw ? 1 : -1);
        if (left <= 0.3) nextLeg();
      } else if (l.pd === "FM") {
        const a0 = fixPos(l.fix), crs = legCourse(l);
        const tr = track(pos, a0, crs);
        want = crs - clamp(tr.xte * 0.03, -45, 45);
        if (tr.at > 6 * NM) mode = "done";
      } else if (l.pd === "HM") {
        want = brg(pos, tg);
        if (dist(pos, tg) < 300) { mode = "done"; }
      } else if (tg) {
        const direct = l.pd === "DF" || (l.pd === "IF");
        let crs, rem;
        if (l.pd === "FIN") {
          const a0 = dest(rw.thr, rw.brg + 180, 12 * NM);
          const tr = track(pos, a0, rw.brg);
          crs = rw.brg; want = crs - clamp(tr.xte * 0.04, -40, 40);
          rem = dist(pos, rw.thr) * Math.cos((brg(pos, rw.thr) - rw.brg) * RAD);
        } else if (direct) {
          crs = brg(pos, tg); want = crs; rem = dist(pos, tg);
        } else {
          crs = l.pd === "CF" && l.true != null ? l.true : brg(legStart, tg);
          const a0 = l.pd === "CF" && l.true != null ? dest(tg, crs + 180, 30 * NM) : legStart;
          const tr = track(pos, a0, crs);
          want = crs - clamp(tr.xte * 0.03, -45, 45);
          rem = dist(pos, tg) * Math.cos(wrap180(brg(pos, tg) - crs) * RAD);
          if (dist(pos, tg) > 600 && Math.abs(wrap180(brg(pos, tg) - crs)) > 60) { want = brg(pos, tg); }
        }
        if (l.pd !== "FIN") {
          // fly-by: start the turn early by the turn radius, fly-over: at the fix
          const n = legs[li + 1];
          let antic = 0;
          if (n && !l.fo && n.pd !== "RF" && n.pd !== "HM") {
            const nt = legTarget(n);
            const nc = n.pd === "CA" || n.pd === "FM" ? legCourse(n) : n.pd === "FIN" ? rw.brg : nt ? brg(tg, nt) : crs;
            const dlt = Math.min(120, Math.abs(wrap180(nc - crs)));
            antic = turnRadius() * Math.tan((dlt / 2) * RAD);
          }
          if (rem <= Math.max(antic, 40) || dist(pos, tg) < 60) nextLeg();
        }
        if (l.turn && Math.abs(wrap180(want - hdg)) > 25 && !l._released) {
          const e = wrap180(want - hdg);
          if (l.turn === "R" && e < 0) want = hdg + 30;
          if (l.turn === "L" && e > 0) want = hdg - 30;
        } else if (l.turn) l._released = true;
      }
    }
    // ---------------- vertical and speed
    const v = gsMs();
    let iasT = ias;
    if (mode === "dep" || mode === "ma") {
      const agl = alt - thrElev;
      if (ground) {
        ias += (C.acc / KT) * DT;
        if (ias >= C.vr) { ground = false; phase = P.climb; ev("התנתקות מהקרקע", "liftoff"); }
        vs = 0; iasT = ias;
      } else {
        const cap = capAhead();
        const climbMs = (C.climb * FT) / 60;
        vs = alt < cap - 15 ? Math.min(climbMs, vs + climbMs * DT / 4) : clamp((cap - alt) / 4, -climbMs, climbMs);
        const lim = l && l.spd ? l.spd : 250;
        iasT = agl < 1000 * FT ? (mode === "ma" ? C.app + 15 : C.vr + 15) : Math.min(lim, mode === "ma" ? C.init : C.climbIas, alt < 10000 * FT ? 250 : 300);
        if (mode === "dep" && phase === P.climb && alt >= Math.min(top, 5000 * FT) - 30 && li > 1) phase = P.enroute;
      }
    } else if (mode === "app") {
      const l2 = legs[li];
      if (l2 && l2.pd === "FIN") {
        // glide path to the threshold crossing height
        const d = dist(pos, rw.thr) * Math.cos((brg(pos, rw.thr) - rw.brg) * RAD);
        const gp = thrElev + fin.rdh * FT + Math.max(0, d) * Math.tan(angle * RAD);
        vs = clamp(-v * Math.tan(angle * RAD) + (gp - alt) * 0.25, -(C.desc * 1.6 * FT) / 60, 0.5);
        iasT = C.app;
        if (goAround && alt <= oca + 1) {
          mode = "ma"; phase = P.missed; ev(p.oca ? "גישה מוחמצת (OCA " + nf(oca / FT) + ")" : "גישה מוחמצת", "ma");
          legs = tag(p.missed || [], P.missed); li = 0; legStart = pos.slice();
          if (!legs.length) mode = "done";
        } else if (d <= 0) {
          mode = "land"; phase = P.flare; tdS = 0; ev("מעל הסף", "thr");
        }
      } else {
        const nt = nextAltTarget();
        if (nt) {
          const tt = nt.d / v;
          vs = clamp((nt.alt - alt) / Math.max(tt, 8), -(C.desc * FT) / 60, (C.climb * FT) / 60);
        } else vs = 0;
        const lim = l2 && l2.spd ? l2.spd : 250;
        iasT = l2 && l2.faf ? C.app + 10 : Math.min(lim, C.init);
      }
    } else if (mode === "land") {
      // flare from the threshold to the touchdown point, then brake on the runway
      const s = Math.max(0, dist(rw.thr, pos) * Math.cos((brg(rw.thr, pos) - rw.brg) * RAD));
      const gnd = (rw.elev + (rw.elev2 - rw.elev) * Math.min(1, s / rw.len)) * FT;
      const tr = track(pos, rw.thr, rw.brg);
      want = rw.brg - clamp(tr.xte * 0.05, -10, 10);
      if (!ground) {
        const f = Math.min(1, s / C.td), h = fin.rdh * FT * (1 - f) ** 2;
        const na = gnd + h;
        vs = (na - alt) / DT; alt = na - vs * DT;   // set below with the step
        iasT = C.app - 5;
        if (f >= 1) { ground = true; phase = P.rollout; ev("נגיעה", "td"); }
      } else {
        vs = 0; alt = gnd;
        const left = Math.max(60, rw.len - s - 150), vv = ias * KT;
        const dec = Math.max(C.brake, (vv * vv) / (2 * left));
        ias = Math.max(0, ias - (dec / KT) * DT); iasT = ias;
        if (ias <= 18) { ev("עצירה", "stop"); mode = "done"; }
      }
    }
    // speed change
    if (!ground) {
      const acc = (ias < iasT ? 1.6 : 1.1) * (catKey === "A" ? 0.6 : 1);
      ias += clamp(iasT - ias, -acc * DT, acc * DT);
    }
    // ---------------- turn
    if (ground) { bank = 0; if (mode === "dep") hdg = rw.brg; else hdg += clamp(wrap180(want - hdg), -2 * DT, 2 * DT); }
    else {
      const e = wrap180(want - hdg);
      const bt = clamp(e * 1.6, -C.bank, C.bank);
      bank += clamp(bt - bank, -6 * DT, 6 * DT);
      hdg = (hdg + ((G * Math.tan(bank * RAD)) / v / RAD) * DT + 360) % 360;
    }
    // ---------------- move
    const gs = ground ? ias * KT : v;
    pos = dest(pos, hdg, gs * DT);
    alt += vs * DT;
    if (mode === "dep" && ground) alt = thrElev;
    const fpa = Math.atan2(vs, Math.max(1, gs)) / RAD;
    const pt = ground ? (mode === "dep" && ias > C.vr - 8 ? 6 : 0) : fpa + (phase >= P.final && phase <= P.flare ? 3 : 4);
    pitch += clamp(pt - pitch, -3 * DT, 3 * DT);
    time += DT;
    if (time >= sampleT - 1e-6) {
      const n = legs[li];
      const nfix = n && n.fix ? n.fix : n && n.pd === "FIN" ? "RWY" + p.rwy : "";
      const ntg = n ? legTarget(n) : null;
      out.push({ lng: pos[0], lat: pos[1], alt, hdg, bank, pitch, ias, gs: gs / KT, vs: (vs / FT) * 60, ph: phase,
        nx: nfix === "RWY" + p.rwy ? nfix : fixLabel(nfix) || nfix, dn: ntg ? dist(pos, ntg) / NM : null, g: ground });
      sampleT += 1;
    }
    if (time > 3 * 3600) break;
  }
  const T = out.length - 1;
  return { s: out, events, T, dep, oca, thrElev, rw, legsShown: legs };
}

// position at time tt, linear between the 1 s samples (headings the short way round)
function at(tt) {
  const s = sim.s, i = clamp(Math.floor(tt), 0, s.length - 1), j = Math.min(s.length - 1, i + 1), f = clamp(tt - i, 0, 1);
  const a = s[i], b = s[j], lin = (k) => a[k] + (b[k] - a[k]) * f;
  return { ...(f < 0.5 ? a : b), lng: lin("lng"), lat: lin("lat"), alt: lin("alt"), bank: lin("bank"), pitch: lin("pitch"),
    ias: lin("ias"), gs: lin("gs"), vs: lin("vs"), hdg: (a.hdg + wrap180(b.hdg - a.hdg) * f + 360) % 360 };
}

// ---------------------------------------------------------------- the aircraft model
// A low-poly airliner in metres (A320-like, 37.6 m long), nose +y, right wing +x, up +z.
// Each vertex: x y z, normal, colour. Flat shading, drawn two-sided.
function buildModel() {
  const v = [];
  const WHITE = [0.96, 0.97, 0.98], GREY = [0.74, 0.77, 0.81], DARK = [0.42, 0.45, 0.5], TAIL = [0.02, 0.36, 0.46], WIN = [0.15, 0.2, 0.28];
  function tri(a, b, c, col) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
    for (const p of [a, b, c]) v.push(...p, ...n, ...col);
  }
  const quad = (a, b, c, d, col) => { tri(a, b, c, col); tri(a, c, d, col); };
  // fuselage: rings along y
  const SIDES = 12;
  const st = [[18.8, 0.15, -0.3], [18.0, 0.9, -0.25], [16.6, 1.6, -0.08], [14.8, 1.98, 0], [-8.5, 1.98, 0], [-13.5, 1.45, 0.45], [-17.6, 0.55, 1.25], [-18.8, 0.12, 1.5]];
  const ring = (y, r, z) => Array.from({ length: SIDES }, (_, k) => {
    const a = (k / SIDES) * 2 * Math.PI; return [Math.sin(a) * r, y, z + Math.cos(a) * r * 1.06];
  });
  for (let i = 0; i < st.length - 1; i++) {
    const A = ring(...st[i]), B = ring(...st[i + 1]);
    for (let k = 0; k < SIDES; k++) {
      const k2 = (k + 1) % SIDES;
      const col = i === 0 && (k <= 2 || k >= SIDES - 2) ? WIN : WHITE;   // cockpit windows on the nose
      quad(A[k], A[k2], B[k2], B[k], col);
    }
  }
  const nose = ring(...st[0]), tail = ring(...st[st.length - 1]);
  for (let k = 0; k < SIDES; k++) { tri([0, 19, -0.3], nose[k], nose[(k + 1) % SIDES], WHITE); tri([0, -19, 1.5], tail[k], tail[(k + 1) % SIDES], WHITE); }
  // a flat slab between two outlines (top and bottom), for wings and tail planes
  function slab(out, th, col) {
    const top = out.map((p) => [p[0], p[1], p[2] + th / 2]), bot = out.map((p) => [p[0], p[1], p[2] - th / 2]);
    quad(top[0], top[1], top[2], top[3], col); quad(bot[0], bot[1], bot[2], bot[3], col);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(top[i], top[j], bot[j], bot[i], col); }
  }
  for (const s of [1, -1]) {
    // wing: root LE, tip LE, tip TE, root TE
    slab([[s * 1.6, 4.2, -1.1], [s * 17.0, -4.4, 0.2], [s * 17.0, -6.3, 0.2], [s * 1.6, -3.2, -1.1]], 0.45, GREY);
    // horizontal tail
    slab([[s * 0.8, -13.4, 0.9], [s * 6.3, -16.6, 1.3], [s * 6.3, -18.2, 1.3], [s * 0.8, -17.4, 0.9]], 0.2, GREY);
    // engine under the wing: a short cylinder
    const ex = s * 5.8, ez = -2.3, er = 1.05;
    const e1 = Array.from({ length: 10 }, (_, k) => { const a = (k / 10) * 2 * Math.PI; return [ex + Math.sin(a) * er, 4.9, ez + Math.cos(a) * er]; });
    const e2 = e1.map((p) => [ex + (p[0] - ex) * 0.85, 0.9, ez + (p[2] - ez) * 0.85]);
    for (let k = 0; k < 10; k++) { const k2 = (k + 1) % 10; quad(e1[k], e1[k2], e2[k2], e2[k], DARK); tri([ex, 4.9, ez], e1[k], e1[k2], [0.2, 0.2, 0.22]); }
    slab([[ex, 3.2, -1.25], [ex, 2.0, -1.0], [ex, -0.4, -1.0], [ex, 0.6, -1.25]], 0.3, GREY);   // pylon (rough)
  }
  // fin: root LE, top LE, top TE, root TE, in the x = 0 plane
  const fin = [[0, -11.8, 1.6], [0, -16.6, 8.6], [0, -18.9, 8.6], [0, -18.6, 1.6]];
  const fl = fin.map((p) => [0.14, p[1], p[2]]), fr = fin.map((p) => [-0.14, p[1], p[2]]);
  quad(fl[0], fl[1], fl[2], fl[3], TAIL); quad(fr[0], fr[1], fr[2], fr[3], TAIL);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(fl[i], fl[j], fr[j], fr[i], TAIL); }
  return new Float32Array(v);
}

// column-major 4x4 helpers
function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
  }
  return o;
}
// rotation in east-north-up for heading (true, clockwise), pitch (nose up) and bank (right wing down)
function rot(h, p, b) {
  const ch = Math.cos(-h * RAD), sh = Math.sin(-h * RAD), cp = Math.cos(p * RAD), sp = Math.sin(p * RAD), cb = Math.cos(b * RAD), sb = Math.sin(b * RAD);
  const Rz = [ch, sh, 0, -sh, ch, 0, 0, 0, 1];          // column-major 3x3
  const Rx = [1, 0, 0, 0, cp, sp, 0, -sp, cp];
  const Ry = [cb, 0, -sb, 0, 1, 0, sb, 0, cb];
  const m3 = (a, c) => { const o = []; for (let col = 0; col < 3; col++) for (let r = 0; r < 3; r++) { let s = 0; for (let k = 0; k < 3; k++) s += a[k * 3 + r] * c[col * 3 + k]; o.push(s); } return o; };
  return m3(m3(Rz, Rx), Ry);
}

const VS_MODEL = `
attribute vec3 a_pos; attribute vec3 a_nrm; attribute vec3 a_col;
uniform mat4 u_mvp; uniform mat3 u_rot; varying vec3 v_col;
void main(){ vec3 n = normalize(u_rot * a_nrm); float l = 0.5 + 0.5 * abs(dot(n, normalize(vec3(-0.35, 0.45, 0.82))));
 v_col = a_col * l; gl_Position = u_mvp * vec4(a_pos, 1.0); }`;
const FS_MODEL = `precision mediump float; varying vec3 v_col; uniform float u_a; void main(){ gl_FragColor = vec4(v_col * u_a, u_a); }`;
const VS_LINE = `attribute vec3 a_pos; attribute vec4 a_col; uniform mat4 u_mvp; varying vec4 v_col;
void main(){ v_col = a_col; gl_Position = u_mvp * vec4(a_pos, 1.0); }`;
const FS_LINE = `precision mediump float; varying vec4 v_col; void main(){ gl_FragColor = vec4(v_col.rgb * v_col.a, v_col.a); }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn("airsim shader", gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return p;
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

function makeLayer() {
  let gl, pm, pl, mbuf, mcount, lbuf, cbuf, lcount = 0, ccount = 0, builtFor = null, builtK = 0;
  function buildPath() {
    const k = exag(), s = sim.s, line = [], cur = [];
    for (const q of s) {
      const m = maplibregl.MercatorCoordinate.fromLngLat([q.lng, q.lat], q.alt * k + 2);
      const z0 = maplibregl.MercatorCoordinate.fromLngLat([q.lng, q.lat], -50).z;
      const c = hex(PHASES[q.ph][1]);
      line.push(m.x, m.y, m.z, ...c, 0.95);
      cur.push(m.x, m.y, m.z, ...c, 0.2, m.x, m.y, z0, ...c, 0.02);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, lbuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(line), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, cbuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cur), gl.STATIC_DRAW);
    lcount = s.length; ccount = s.length * 2; builtFor = sim; builtK = k;
  }
  return {
    id: "x-sim-3d", type: "custom", renderingMode: "3d",
    onAdd(m, g) {
      gl = g;
      pm = program(gl, VS_MODEL, FS_MODEL); pl = program(gl, VS_LINE, FS_LINE);
      const model = buildModel();
      mbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, mbuf); gl.bufferData(gl.ARRAY_BUFFER, model, gl.STATIC_DRAW);
      mcount = model.length / 9;
      lbuf = gl.createBuffer(); cbuf = gl.createBuffer();
    },
    onRemove() { builtFor = null; },
    render(g, args) {
      if (!sim) return;
      const mvp = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args.modelViewProjectionMatrix;
      if (builtFor !== sim || builtK !== exag()) buildPath();
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.CULL_FACE);
      // path: curtain (no depth writes) and the line
      gl.useProgram(pl);
      gl.uniformMatrix4fv(gl.getUniformLocation(pl, "u_mvp"), false, mvp);
      const ap = gl.getAttribLocation(pl, "a_pos"), ac = gl.getAttribLocation(pl, "a_col");
      gl.depthMask(false);
      for (const [buf, mode, n] of [[cbuf, gl.TRIANGLE_STRIP, ccount], [lbuf, gl.LINE_STRIP, lcount]]) {
        if (n < 2) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 28, 0);
        gl.enableVertexAttribArray(ac); gl.vertexAttribPointer(ac, 4, gl.FLOAT, false, 28, 12);
        gl.drawArrays(mode, 0, n);
      }
      gl.disableVertexAttribArray(ac);
      // the aircraft (hidden in the cockpit view)
      if (!(view === "k" && (playing || t > 0))) {
        const q = at(t), k = exag();
        const mc = maplibregl.MercatorCoordinate.fromLngLat([q.lng, q.lat], q.alt * k + (q.g ? 2.6 : 0));
        const u = mc.meterInMercatorCoordinateUnits();
        // never smaller than about 30 pixels on screen, so it can be found from far away
        const mpp = (40075016.686 * Math.cos(q.lat * RAD)) / (512 * 2 ** map.getZoom());
        const sc = (CATS[cat].len / 37.6) * Math.max(1, (34 * mpp) / CATS[cat].len);
        const r = rot(q.hdg, q.pitch, q.bank), s = u * sc;
        const M = new Float32Array([
          r[0] * s, -r[1] * s, r[2] * s, 0,
          r[3] * s, -r[4] * s, r[5] * s, 0,
          r[6] * s, -r[7] * s, r[8] * s, 0,
          mc.x, mc.y, mc.z, 1]);
        gl.useProgram(pm);
        gl.uniformMatrix4fv(gl.getUniformLocation(pm, "u_mvp"), false, mul(mvp, M));
        gl.uniformMatrix3fv(gl.getUniformLocation(pm, "u_rot"), false, new Float32Array(r));
        gl.uniform1f(gl.getUniformLocation(pm, "u_a"), 1);
        gl.depthMask(true);
        gl.bindBuffer(gl.ARRAY_BUFFER, mbuf);
        const a = [["a_pos", 0], ["a_nrm", 12], ["a_col", 24]].map(([n, off]) => {
          const loc = gl.getAttribLocation(pm, n); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 36, off); return loc;
        });
        gl.drawArrays(gl.TRIANGLES, 0, mcount);
        a.forEach((loc) => gl.disableVertexAttribArray(loc));
      }
      gl.depthMask(true);
    },
  };
}

// ---------------------------------------------------------------- map layers
function drawFlat() {
  const s = sim.s, feats = [];
  let seg = null;
  for (const q of s) {
    if (!seg || seg.properties.ph !== q.ph) {
      const prev = seg && seg.geometry.coordinates[seg.geometry.coordinates.length - 1];
      seg = { type: "Feature", properties: { ph: q.ph, c: PHASES[q.ph][1] }, geometry: { type: "LineString", coordinates: prev ? [prev] : [] } };
      feats.push(seg);
    }
    seg.geometry.coordinates.push([q.lng, q.lat]);
  }
  // the missed approach as published, dashed, when the flight lands
  const ma = [];
  if (!sim.dep && !missed && proc.missed) {
    let c = [sim.rw.thr];
    for (const l of proc.missed) if (l.fix) c.push(fixPos(l.fix));
    if (c.length > 1) ma.push({ type: "Feature", properties: { ph: -1, c: "#16a34a" }, geometry: { type: "LineString", coordinates: c } });
  }
  // fixes with their limits
  const seen = new Set(), pts = [];
  const allLegs = [...(proc.branches && proc.branches[branch] ? proc.branches[branch].legs : []), ...proc.legs, ...(missed || !sim.dep ? proc.missed || [] : [])];
  for (const l of allLegs) {
    if (!l.fix || seen.has(l.fix)) continue;
    seen.add(l.fix);
    const name = fixLabel(l.fix);
    pts.push({ type: "Feature", properties: { n: name, c: constraintText(l), k: l.faf ? "faf" : name ? "fix" : "pt" }, geometry: { type: "Point", coordinates: fixPos(l.fix) } });
  }
  const fc = { type: "FeatureCollection", features: feats.filter((f) => f.geometry.coordinates.length > 1).concat(ma) };
  if (map.getSource("x-sim-trk")) { map.getSource("x-sim-trk").setData(fc); map.getSource("x-sim-fix").setData({ type: "FeatureCollection", features: pts }); return; }
  geojson(map, "x-sim-trk", fc, [
    { id: "x-sim-trk-c", type: "line", paint: { "line-color": "#fff", "line-width": 5, "line-opacity": 0.7 }, layout: { "line-join": "round", "line-cap": "round" }, filter: [">=", ["get", "ph"], 0] },
    { id: "x-sim-trk", type: "line", paint: { "line-color": ["get", "c"], "line-width": 2.4, "line-dasharray": [3, 1.6] }, layout: { "line-join": "round" }, filter: [">=", ["get", "ph"], 0] },
    { id: "x-sim-ma", type: "line", paint: { "line-color": "#16a34a", "line-width": 1.8, "line-dasharray": [1, 2] }, filter: ["<", ["get", "ph"], 0] },
  ]);
  geojson(map, "x-sim-fix", { type: "FeatureCollection", features: pts }, [
    { id: "x-sim-fix", type: "circle", paint: { "circle-radius": ["case", ["==", ["get", "k"], "faf"], 5.5, ["==", ["get", "k"], "pt"], 2.5, 4], "circle-color": ["case", ["==", ["get", "k"], "faf"], "#dc2626", "#fff"], "circle-stroke-color": "#111827", "circle-stroke-width": 1.4 } },
    { id: "x-sim-fix-t", type: "symbol", filter: ["!=", ["get", "n"], ""], layout: { "text-field": ["format", ["get", "n"], { "font-scale": 1 }, "\n", {}, ["get", "c"], { "font-scale": 0.82 }], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, 0.9], "text-anchor": "top", "text-allow-overlap": false, "text-optional": true },
      paint: { "text-color": "#111827", "text-halo-color": "#fff", "text-halo-width": 1.6 } },
  ]);
}
function ensure3d() {
  if (!layer) layer = makeLayer();
  if (!map.getLayer("x-sim-3d")) map.addLayer(layer);
}
function clearLayers() {
  for (const id of ["x-sim-3d", "x-sim-fix-t", "x-sim-fix", "x-sim-ma", "x-sim-trk", "x-sim-trk-c"]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of ["x-sim-trk", "x-sim-fix"]) if (map.getSource(id)) map.removeSource(id);
}

// ---------------------------------------------------------------- camera
function zoomFor(D, lat) {
  const tr = map.transform, ts = tr.tileSize || 512;
  const s = maplibregl.MercatorCoordinate.fromLngLat([0, lat], 0).meterInMercatorCoordinateUnits();
  return Math.log2(tr.cameraToCenterDistance / (D * s * ts));
}
function camera(q) {
  const k = exag();
  if (view === "f") {
    map.jumpTo({ center: [q.lng, q.lat], elevation: q.alt * k, bearing: q.hdg + bOff });
  } else if (view === "k") {
    // in the cockpit: the camera a little above the nose, looking ahead and slightly down
    const eye = dest([q.lng, q.lat], q.hdg, CATS[cat].len * 0.45);
    const alt = q.alt + 3, pitch = clamp(84 - q.pitch, 50, 88);
    const cam = maplibregl.MercatorCoordinate.fromLngLat(eye, alt * k);
    const s = cam.meterInMercatorCoordinateUnits();
    let g = 0;
    try { g = map.terrain ? (map.queryTerrainElevation(eye) || 0) / k : 0; } catch { g = 0; }
    const agl = Math.max(30, (alt - g) * k), cosP = Math.cos(pitch * RAD), sinP = Math.sin(pitch * RAD);
    const D = Math.min(20000, Math.max(200, agl / Math.max(cosP, 0.02)));
    const b = q.hdg * RAD, hz = D * sinP * s;
    const center = new maplibregl.MercatorCoordinate(cam.x + Math.sin(b) * hz, cam.y - Math.cos(b) * hz).toLngLat();
    map.jumpTo({ center, elevation: alt * k - D * cosP, zoom: zoomFor(D, q.lat), bearing: q.hdg, pitch, roll: -q.bank * 0.8 });
  }
}
function followStart() {
  const q = at(t);
  bOff = 0;
  map.jumpTo({ center: [q.lng, q.lat], elevation: q.alt * exag(), zoom: zoomFor(450, q.lat), pitch: 68, bearing: q.hdg, roll: 0 });
}
export function fitPath(opts = {}) {
  if (!sim) return;
  let w = 180, s = 90, e = -180, n = -90;
  for (const q of sim.s) { w = Math.min(w, q.lng); e = Math.max(e, q.lng); s = Math.min(s, q.lat); n = Math.max(n, q.lat); }
  const wide = innerWidth > 760;
  map.fitBounds([[w, s], [e, n]], { padding: wide ? { top: 60, bottom: 140, left: chartOpen ? 480 : 60, right: 380 } : { top: 70, bottom: 260, left: 20, right: 20 }, pitch: 45, bearing: 0, duration: opts.instant ? 0 : 900 });
}

// ---------------------------------------------------------------- playback
function show() {
  if (!sim) return;
  const q = at(t);
  $("sim-seek").value = Math.round((t / sim.T) * 1000);
  $("sim-time").textContent = clock(t) + " / " + clock(sim.T);
  const ft = q.alt / FT, above = (q.alt - sim.thrElev) / FT;
  $("sim-ph").textContent = PHASES[q.ph][0];
  $("sim-ph").style.background = PHASES[q.ph][1];
  $("sim-alt").textContent = `${nf(ft)} רגל (${nf(q.alt)} מ') · ${nf(Math.max(0, above))} מעל המסלול`;
  $("sim-spd").textContent = q.g ? `${nf(q.gs)} קשר על הקרקע` : `${nf(q.ias)} קשר (מהירות קרקע ${nf(q.gs)})`;
  $("sim-vs").textContent = q.g || Math.abs(q.vs) < 60 ? "טיסה ישרה" : (q.vs > 0 ? "טיפוס " : "ירידה ") + nf(Math.abs(q.vs)) + " רגל לדקה";
  $("sim-next").textContent = q.nx ? `הבא: ${q.nx}${q.dn != null ? " בעוד " + q.dn.toFixed(1) + " מייל" : ""}` : "";
  map.triggerRepaint();
}
const clock = (s) => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function tick(now) {
  if (!playing) return;
  const dt = Math.min(0.25, (now - last) / 1000); last = now;
  t = Math.min(sim.T, t + dt * speed);
  camera(at(t));
  show();
  if (t >= sim.T) { pause(); touch(); return; }
  raf = requestAnimationFrame(tick);
}
function play() {
  if (!sim) return;
  if (t >= sim.T) t = 0;
  if (!map.terrain) $("btn-3d").click();
  playing = true;
  document.body.classList.add("sim-playing");
  $("sim-bar").classList.add("playing");
  $("sim-go").textContent = "השהיה";
  if (view === "f") followStart();
  last = performance.now();
  raf = requestAnimationFrame(tick);
}
function pause() {
  playing = false;
  cancelAnimationFrame(raf);
  document.body.classList.remove("sim-playing");
  if ($("sim-bar")) $("sim-bar").classList.remove("playing");
  if ($("sim-go")) $("sim-go").textContent = "הפעלה";
}
function seek(tt) {
  t = clamp(tt, 0, sim.T);
  if (view !== "o") camera(at(t));
  show();
  touch();
}

// ---------------------------------------------------------------- the panel
const procsOf = (ap, kind) => data.procs.filter((p) => p.ap === ap && p.kind === kind);
function fillProcs() {
  const ap = document.querySelector("#sim-ap button.on").dataset.ap;
  const kind = document.querySelector("#sim-kind button.on").dataset.kind;
  const hasSid = procsOf(ap, "sid").length > 0;
  document.querySelector('#sim-kind [data-kind="sid"]').disabled = !hasSid;
  const list = procsOf(ap, kind);
  const sel = $("sim-proc");
  sel.innerHTML = "";
  const byRwy = {};
  list.forEach((p) => (byRwy[p.rwy] = byRwy[p.rwy] || []).push(p));
  for (const r of Object.keys(byRwy).sort()) {
    const g = document.createElement("optgroup");
    g.label = (kind === "sid" ? "המראה ממסלול " : "נחיתה במסלול ") + r;
    for (const p of byRwy[r]) { const o = document.createElement("option"); o.value = p.id; o.textContent = p.name; g.appendChild(o); }
    sel.appendChild(g);
  }
}
function fillBranches() {
  const box = $("sim-br-row"), sel = $("sim-br");
  const br = proc.branches || [];
  box.hidden = br.length < 2;
  sel.innerHTML = br.map((b, i) => `<option value="${i}">${fixLabel(b.legs[0].fix) || b.name}</option>`).join("");
  sel.value = String(branch);
  $("sim-ma-row").hidden = proc.kind !== "app" || !proc.missed || !proc.missed.length;
}
function summary() {
  const p = proc, ch = data.charts[p.chart];
  const parts = [];
  if (p.kind === "app") {
    if (p.final && p.final.angle) parts.push(`שיפוע הגלישה ${p.final.angle}°`);
    if (p.oca) { const o = p.oca["ABCD".indexOf(cat)]; parts.push(`גובה מכשולים OCA ${nf(o[0])} רגל (${nf(o[1])} מעל הסף)`); }
  } else parts.push(`טיפוס עד ${nf(p.top)} רגל`);
  parts.push(`משך ${clock(sim.T)}`);
  parts.push(`מרחק ${pathNm().toFixed(0)} מייל ימי`);
  $("sim-sum").innerHTML = `<b>${p.name}</b>, ${data.airports[p.ap].full}. ${parts.join(" · ")}.` +
    (p.note ? `<br>${p.note}.` : "") + (ch && ch.date ? `<br><span class="fine">התרשים בתוקף מ-${ch.date} (עמוד ${ch.page} בפמ"ת).</span>` : "");
  // the fix list: a click jumps there
  const rows = sim.events.map((e) => `<tr data-t="${e.t}"><td>${clock(e.t)}</td><td>${e.name}</td></tr>`).join("");
  $("sim-fixes").innerHTML = `<tbody>${rows}</tbody>`;
  // ticks on the timeline
  $("sim-ticks").innerHTML = sim.events.map((e) => `<i style="inset-inline-start:${((e.t / sim.T) * 100).toFixed(2)}%" class="k-${e.kind}" title="${e.name}"></i>`).join("");
}
function pathNm() {
  let d = 0; const s = sim.s;
  for (let i = 1; i < s.length; i++) d += dist([s[i - 1].lng, s[i - 1].lat], [s[i].lng, s[i].lat]);
  return d / NM;
}

function rebuild(opts = {}) {
  if (!proc) return;
  pause();
  try {
    sim = simulate(proc, branch, cat, missed && proc.kind === "app");
  } catch (e) {
    console.error(e); toast("לא הצלחתי לחשב את הטיסה"); sim = null; return;
  }
  if (!opts.keepT) t = 0;
  t = clamp(t, 0, sim.T);
  ensure3d();
  drawFlat();
  summary();
  $("sim-bar").hidden = false;
  if (chartOpen) showChart();
  show();
  if (!opts.noFit) fitPath();
  touch();
}
function selectProc(id, opts = {}) {
  const p = data.procs.find((x) => x.id === id);
  if (!p) return false;
  proc = p;
  if (!(proc.branches && proc.branches[branch])) branch = 0;
  document.querySelectorAll("#sim-ap button").forEach((b) => b.classList.toggle("on", b.dataset.ap === p.ap));
  document.querySelectorAll("#sim-kind button").forEach((b) => b.classList.toggle("on", b.dataset.kind === p.kind));
  fillProcs();
  $("sim-proc").value = p.id;
  fillBranches();
  rebuild(opts);
  return true;
}

// ---------------------------------------------------------------- the chart window
function showChart() {
  if (!proc) return;
  const keys = [proc.chart, proc.chart2].filter(Boolean);
  chartTab = Math.min(chartTab, keys.length - 1);
  const ch = data.charts[keys[chartTab]];
  const w = $("sim-chart");
  w.hidden = false; chartOpen = true;
  $("sc-title").textContent = `${proc.name} · ${data.airports[proc.ap].name}`;
  $("sc-tabs").hidden = keys.length < 2;
  $("sc-tabs").innerHTML = keys.map((k, i) => `<button data-i="${i}" class="${i === chartTab ? "on" : ""}">${i ? "מעגל ראייה" : "תרשים הגישה"}</button>`).join("");
  const img = $("sc-img");
  if (img.dataset.src !== ch.img) { img.src = ch.img; img.dataset.src = ch.img; }
  img.alt = `דף התוכנית ${ch.title}`;
  img.style.width = chartZoom * 100 + "%";
  $("sc-date").textContent = `${ch.title}${ch.date ? ", בתוקף מ-" + ch.date : ""}, עמוד ${ch.page}`;
  $("sim-chart-btn").classList.add("on");
}
function hideChart() {
  $("sim-chart").hidden = true; chartOpen = false;
  $("sim-chart-btn").classList.remove("on");
  touch();
}
function zoomChart(f, cx, cy) {
  const v = $("sc-view"), old = chartZoom;
  chartZoom = clamp(f === 0 ? 1 : chartZoom * f, 1, 5);
  const img = $("sc-img");
  const rx = cx == null ? v.clientWidth / 2 : cx, ry = cy == null ? v.clientHeight / 2 : cy;
  const px = v.scrollLeft + rx, py = v.scrollTop + ry;
  img.style.width = chartZoom * 100 + "%";
  const k = chartZoom / old;
  v.scrollLeft = px * k - rx; v.scrollTop = py * k - ry;
}

// ---------------------------------------------------------------- module
export function init(m) {
  map = m;
  // the panel
  $("sim-ap").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    document.querySelectorAll("#sim-ap button").forEach((x) => x.classList.toggle("on", x === b));
    if (!procsOf(b.dataset.ap, document.querySelector("#sim-kind button.on").dataset.kind).length)
      document.querySelectorAll("#sim-kind button").forEach((x) => x.classList.toggle("on", x.dataset.kind === "app"));
    fillProcs(); branch = 0; selectProc($("sim-proc").value);
  });
  $("sim-kind").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    document.querySelectorAll("#sim-kind button").forEach((x) => x.classList.toggle("on", x === b));
    fillProcs(); branch = 0; selectProc($("sim-proc").value);
  });
  $("sim-proc").onchange = () => { branch = 0; selectProc($("sim-proc").value); };
  $("sim-br").onchange = () => { branch = +$("sim-br").value; rebuild(); };
  $("sim-cat").innerHTML = Object.entries(CATS).map(([k, c]) => `<option value="${k}">${c.label}</option>`).join("");
  $("sim-cat").value = cat;
  $("sim-cat").onchange = () => { cat = $("sim-cat").value; rebuild({ noFit: true }); };
  $("sim-ma").onchange = () => { missed = $("sim-ma").checked; rebuild({ noFit: true }); };
  $("sim-go").onclick = () => (playing ? pause() : play());
  $("sim-chart-btn").onclick = () => (chartOpen ? hideChart() : (showChart(), touch()));
  $("sim-fixes").addEventListener("click", (e) => { const r = e.target.closest("tr"); if (r) { pause(); seek(+r.dataset.t); } });
  // the dock
  $("sim-play").onclick = () => (playing ? pause() : play());
  $("sim-seek").oninput = () => { pause(); seek((+$("sim-seek").value / 1000) * sim.T); };
  $("sim-x").onclick = () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; $("sim-x").textContent = "×" + speed; touch(); };
  $("sim-view").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]"); if (!b) return;
    view = b.dataset.v;
    document.querySelectorAll("#sim-view button").forEach((x) => x.classList.toggle("on", x === b));
    if (view === "f") followStart();
    if (view === "k") camera(at(t));
    if (view === "o") { map.easeTo({ roll: 0, pitch: Math.min(map.getPitch(), 70), duration: 300 }); }
    map.triggerRepaint();
    touch();
  });
  $("sim-fit").onclick = () => { pause(); view = "o"; document.querySelectorAll("#sim-view button").forEach((x) => x.classList.toggle("on", x.dataset.v === "o")); map.setRoll && map.setRoll(0); fitPath(); touch(); };
  $("sim-chart-open").onclick = () => (chartOpen ? hideChart() : (showChart(), touch()));
  // the chart window: zoom with buttons and the wheel, pan by dragging
  $("sc-close").onclick = hideChart;
  $("sc-in").onclick = () => zoomChart(1.4);
  $("sc-out").onclick = () => zoomChart(1 / 1.4);
  $("sc-fit").onclick = () => zoomChart(0);
  $("sc-tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { chartTab = +b.dataset.i; showChart(); } });
  const v = $("sc-view");
  v.addEventListener("wheel", (e) => { if (!e.ctrlKey && !e.metaKey && chartZoom === 1 && e.deltaY > 0) return; e.preventDefault(); const r = v.getBoundingClientRect(); zoomChart(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  let drag = null;
  v.addEventListener("pointerdown", (e) => { if (e.button) return; drag = { x: e.clientX, y: e.clientY, l: v.scrollLeft, t: v.scrollTop }; v.setPointerCapture(e.pointerId); v.classList.add("drag"); });
  v.addEventListener("pointermove", (e) => { if (!drag) return; v.scrollLeft = drag.l - (e.clientX - drag.x); v.scrollTop = drag.t - (e.clientY - drag.y); });
  const end = () => { drag = null; v.classList.remove("drag"); };
  v.addEventListener("pointerup", end); v.addEventListener("pointercancel", end);
  v.addEventListener("dblclick", (e) => { const r = v.getBoundingClientRect(); zoomChart(chartZoom >= 4 ? 0 : 2, e.clientX - r.left, e.clientY - r.top); });
  // follow camera: a turn by hand keeps its offset from the heading
  map.on("rotate", (e) => { if (active && playing && view === "f" && e.originalEvent) bOff = map.getBearing() - at(t).hdg; });
  document.addEventListener("keydown", (e) => {
    if (!active || !sim || e.target.closest("input, textarea, select, [contenteditable]")) return;
    if (e.code === "Space") { e.preventDefault(); playing ? pause() : play(); }
  });
  // the style can be rebuilt (base map change): put the layers back
  map.on("styledata", () => { if (active && sim && !map.getLayer("x-sim-3d")) { ensure3d(); drawFlat(); } });
}

function loadData() {
  if (data) return Promise.resolve(data);
  if (!loading) loading = fetch(DATA_URL).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then((d) => (data = d));
  return loading;
}

export async function activate() {
  active = true;
  map.setMaxPitch(88);
  try { await loadData(); } catch { toast("לא הצלחתי לטעון את תוכניות הטיסה"); return; }
  if (!active) return;
  if (restoring) return;           // setState picks the procedure
  if (!proc) selectProc("llbg-app-ilsrwy12-12");
  else { ensure3d(); drawFlat(); $("sim-bar").hidden = false; show(); fitPath(); }
}
export function deactivate() {
  pause();
  active = false;
  clearLayers();
  $("sim-bar").hidden = true;
  $("sim-chart").hidden = true;
  if (map.getRoll && map.getRoll()) map.setRoll(0);
  if (map.getPitch() > 80) map.easeTo({ pitch: 70, duration: 400 });
  map.setMaxPitch(80);
}

export function getState() {
  if (!proc) return null;
  const o = { p: proc.id };
  if (branch) o.b = branch;
  if (cat !== "C") o.c = cat;
  if (missed && proc.kind === "app") o.ma = 1;
  if (t > 0.5) o.t = Math.round(t);
  if (view !== "f") o.v = view;
  if (speed !== 4) o.x = speed;
  if (chartOpen) o.ch = 1;
  return o;
}
export async function setState(o, ctx = {}) {
  restoring = true;
  try { await loadData(); } catch { restoring = false; return; }
  restoring = false;
  if (o.c && CATS[o.c]) { cat = o.c; $("sim-cat").value = cat; }
  missed = !!o.ma; $("sim-ma").checked = missed;
  branch = o.b | 0;
  if (o.x && SPEEDS.includes(+o.x)) { speed = +o.x; $("sim-x").textContent = "×" + speed; }
  if (o.v && ["f", "k", "o"].includes(o.v)) { view = o.v; document.querySelectorAll("#sim-view button").forEach((x) => x.classList.toggle("on", x.dataset.v === view)); }
  t = +o.t || 0;
  // a link to a moment of the flight with a following camera opens there, else on the whole path
  const onPlane = t > 0 && view !== "o" && !ctx.camera;
  if (!selectProc(String(o.p || ""), { keepT: true, noFit: !!ctx.camera || onPlane })) selectProc("llbg-app-ilsrwy12-12", { noFit: !!ctx.camera });
  if (o.ch) showChart();
  if (onPlane) { if (view === "f") followStart(); else camera(at(t)); }
}
