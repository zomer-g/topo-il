// MAPI geographic names (המרכז למיפוי ישראל, GovMap layer 45): about 10,500 named
// hills, springs, ruins, caves, passes and neighbourhoods that OSM search often lacks.
// Built by pipeline/11_mapi_names.py into static/data/mapi-names.json (~120 KB gzipped),
// loaded on first use. Summit names sit on the DEM's highest point near MAPI's label.
// Plus the CBS settlements (pipeline/15_settlements.py, static/data/settlements.json,
// ~27 KB gzipped, kind "setl"), which MAPI's list often lacks; their English name is
// kept for matching (alt) and the population for ranking (pop).

const MAPI_CREDIT = '<a href="https://www.govmap.gov.il/?lay=45" target="_blank" rel="noopener">המרכז למיפוי ישראל</a>';
const CBS_CREDIT = '<a href="https://www.cbs.gov.il/" target="_blank" rel="noopener">הלמ"ס</a>';
export const CREDIT = "שמות: " + MAPI_CREDIT;
// the credit for the places shown: MAPI, CBS or both
export function credit(list) {
  const setl = list.some((p) => p.kind === "setl"), mapi = list.some((p) => p.kind !== "setl");
  if (!mapi) return "יישובים: " + CBS_CREDIT;
  return "שמות: " + MAPI_CREDIT + (setl ? ", יישובים: " + CBS_CREDIT : "");
}
export const KIND_HE = {
  peak: "פסגה", ridge: "רכס", valley: "בקעה", stream: "נחל", spring: "מעיין", cave: "מערה", ruin: "חורבה",
  pass: "מעלה", cliff: "מצוק", forest: "יער", site: "אתר", nbhd: "שכונה", junction: "צומת", place: "מקום", setl: "יישוב",
};

const getJson = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
});
let loading = null;
export function load() {
  if (!loading) {
    loading = Promise.all([
      getJson("/static/data/mapi-names.json"),
      getJson("/static/data/settlements.json").catch(() => ({ n: [] })),
    ]).then(([d, s]) => {
      const setl = s.n.map(([name, alt, x, y, pop]) => ({
        name, alt, kind: "setl", lng: x / 1e5, lat: y / 1e5, ele: null, pop, key: norm(name),
      }));
      // a MAPI place or neighbourhood with a settlement's name within about 5 km is that settlement
      const near = (p) => setl.some((t) => t.key === p.key && Math.abs(t.lat - p.lat) < 0.05 && Math.abs(t.lng - p.lng) < 0.05);
      const mapi = d.n.map(([name, k, x, y, ele]) => ({
        name, kind: d.kinds[k], lng: x / 1e5, lat: y / 1e5, ele, key: norm(name),
      })).filter((p) => !((p.kind === "place" || p.kind === "nbhd") && near(p)));
      return [...setl, ...mapi];
    }).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

// Hebrew text for matching: no niqqud, apostrophes or quotes, hyphens as spaces
export function norm(s) {
  return s.replace(/[֑-ׇ]/g, "").replace(/['"`׳״’‘“”]/g, "").replace(/[-־_.,()]/g, " ")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

const KIND_RANK = { setl: -1, peak: 0, ridge: 1, spring: 2, ruin: 3, cave: 3, valley: 4, stream: 4, pass: 4, cliff: 4 };
export async function search(q, limit = 6) {
  const all = await load();
  const k = norm(q);
  if (k.length < 2) return [];
  const hits = [];
  for (const p of all) {
    const i = p.key.indexOf(k);
    if (i < 0) continue;
    const score = p.key === k ? 0 : i === 0 ? 1 : p.key[i - 1] === " " ? 2 : 3;
    hits.push([score, KIND_RANK[p.kind] ?? 5, -(p.pop || 0), p]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3].name.length - b[3].name.length);
  // the same name a few hundred metres apart (a spring and the place named after it) once
  const out = [];
  for (const [, , , p] of hits) {
    if (out.some((o) => o.key === p.key && Math.abs(o.lat - p.lat) < 0.02 && Math.abs(o.lng - p.lng) < 0.02)) continue;
    out.push(p);
    if (out.length === limit) break;
  }
  return out;
}

// names of the given kinds within range metres
export async function near(lng, lat, range, kinds) {
  const all = await load();
  const dl = range / 111320, dg = dl / Math.cos(lat * Math.PI / 180);
  return all.filter((p) => kinds.includes(p.kind) && Math.abs(p.lat - lat) <= dl && Math.abs(p.lng - lng) <= dg
    && ((p.lat - lat) / dl) ** 2 + ((p.lng - lng) / dg) ** 2 <= 1);
}
