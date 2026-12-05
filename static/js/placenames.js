// MAPI geographic names (המרכז למיפוי ישראל, GovMap layer 45): about 10,500 named
// hills, springs, ruins, caves, passes and neighbourhoods that OSM search often lacks.
// Built by pipeline/11_mapi_names.py into static/data/mapi-names.json (~120 KB gzipped),
// loaded on first use. Summit names sit on the DEM's highest point near MAPI's label.

export const CREDIT = 'שמות: <a href="https://www.govmap.gov.il/?lay=45" target="_blank" rel="noopener">המרכז למיפוי ישראל</a>';
export const KIND_HE = {
  peak: "פסגה", ridge: "רכס", valley: "בקעה", stream: "נחל", spring: "מעיין", cave: "מערה", ruin: "חורבה",
  pass: "מעלה", cliff: "מצוק", forest: "יער", site: "אתר", nbhd: "שכונה", junction: "צומת", place: "מקום",
};

let loading = null;
export function load() {
  if (!loading) {
    loading = fetch("/static/data/mapi-names.json").then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then((d) => d.n.map(([name, k, x, y, ele]) => ({
      name, kind: d.kinds[k], lng: x / 1e5, lat: y / 1e5, ele, key: norm(name),
    }))).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

// Hebrew text for matching: no niqqud, apostrophes or quotes, hyphens as spaces
export function norm(s) {
  return s.replace(/[֑-ׇ]/g, "").replace(/['"`׳״’‘“”]/g, "").replace(/[-־_.,()]/g, " ")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

const KIND_RANK = { peak: 0, ridge: 1, spring: 2, ruin: 3, cave: 3, valley: 4, stream: 4, pass: 4, cliff: 4 };
export async function search(q, limit = 6) {
  const all = await load();
  const k = norm(q);
  if (k.length < 2) return [];
  const hits = [];
  for (const p of all) {
    const i = p.key.indexOf(k);
    if (i < 0) continue;
    const score = p.key === k ? 0 : i === 0 ? 1 : p.key[i - 1] === " " ? 2 : 3;
    hits.push([score, KIND_RANK[p.kind] ?? 5, p.name.length, p]);
  }
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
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
