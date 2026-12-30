// One building model as a file (the download in its card, bldmodels.js): GLB for 3D software, STL for a printer,
// GeoJSON of the floors for GIS, of one building or of all of them. Pure functions, no DOM; tri(rings) gives the triangles of an outline with holes.
// Metres. In GLB and STL the origin is the model's own point and the drawing's 0.00.
export const NOTE = "מודל נפח לפי תוכנית הבניין, לא מדידה של מה שנבנה. ייתכנו טעויות.";
const VOL_NOTE = "מעטפת חיצונית לפי מתאר, עם גבהים שנמדדו מחתכים או משוערים. לא מדידה של המבנה. ייתכנו טעויות.";
const KIND = { basement: "מרתף", ground: "קומת קרקע", upper: "קומה", roof_room: "גג", balcony: "מרפסת" };
const LL = (md, [x, y]) => [+(md.at[0] + x / (111320 * Math.cos((md.at[1] * Math.PI) / 180))).toFixed(7), +(md.at[1] + y / 110900).toFixed(7)];
const turn = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);

/** Each floor is a closed solid: [{ k, tris: [[a, b, c], ...] }], corners counter-clockwise from outside. */
export function solids(md, tri) {
  return md.f.map((f) => {
    const rings = f.r.map((r, i) => (turn(r) > 0 === (i === 0) ? r : r.slice().reverse())), out = [];
    for (const r of rings) r.forEach((p, i) => {
      const q = r[(i + 1) % r.length];
      out.push([[...p, f.b], [...q, f.b], [...q, f.t]], [[...p, f.b], [...q, f.t], [...p, f.t]]);
    });
    for (const [a, b, c] of tri(rings)) out.push([[...a, f.t], [...b, f.t], [...c, f.t]], [[...c, f.b], [...b, f.b], [...a, f.b]]);
    return { k: f.k, tris: out };
  });
}
const normal = ([a, b, c]) => {
  const u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
  return l > 1e-12 ? n.map((v) => v / l) : [0, 0, 1];
};

export function stl(md, tri) {
  const T = solids(md, tri).flatMap((s) => s.tris), buf = new ArrayBuffer(84 + 50 * T.length), v = new DataView(buf);
  [..."omap.org.il " + md.id].forEach((c, i) => i < 80 && v.setUint8(i, c.charCodeAt(0) & 127));
  v.setUint32(80, T.length, true);
  T.forEach((t, i) => [normal(t), ...t].flat().forEach((x, j) => v.setFloat32(84 + 50 * i + 4 * j, x, true)));
  return buf;
}

/** glTF is y up: east is x, up is y, north is -z. One mesh per kind of floor, coloured as on the map. */
export function glb(md, tri, colors, source) {
  const by = {};
  for (const s of solids(md, tri)) (by[s.k] = by[s.k] || []).push(...s.tris);
  const bin = [], J = {
    asset: { version: "2.0", generator: "omap.org.il", copyright: `מפה לעם, omap.org.il. מקור: ${source}` },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: md.name, children: [], extras: { id: md.id, note: md.vol ? VOL_NOTE : NOTE, source, lon: md.at[0], lat: md.at[1], zero_above_sea_m: md.zero } }],
    meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
  };
  let at = 0;
  const put = (a, box) => {
    J.bufferViews.push({ buffer: 0, byteOffset: at, byteLength: a.byteLength, target: 34962 });
    const x = { bufferView: J.bufferViews.length - 1, componentType: 5126, count: a.length / 3, type: "VEC3" };
    if (box) for (const k of ["min", "max"]) x[k] = [0, 1, 2].map((i) => { let m = a[i]; for (let j = i; j < a.length; j += 3) m = Math[k](m, a[j]); return m; });
    J.accessors.push(x); bin.push(a); at += a.byteLength;
    return J.accessors.length - 1;
  };
  const up = ([x, y, z]) => [x, z, -y];
  Object.entries(by).forEach(([k, T], i) => {
    const POSITION = put(new Float32Array(T.flatMap((t) => t.flatMap(up))), true), NORMAL = put(new Float32Array(T.flatMap((t) => { const n = up(normal(t)); return [...n, ...n, ...n]; })));
    J.materials.push({ name: KIND[k] || k, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...(colors[k] || colors.upper).map((c) => +(c ** 2.2).toFixed(4)), 1], metallicFactor: 0, roughnessFactor: .9 } });
    J.meshes.push({ name: KIND[k] || k, primitives: [{ attributes: { POSITION, NORMAL }, material: i }] });
    J.nodes.push({ name: KIND[k] || k, mesh: i }); J.nodes[0].children.push(i + 1);
  });
  J.buffers[0].byteLength = at;
  const enc = new TextEncoder(), raw = enc.encode(JSON.stringify(J)), jl = Math.ceil(raw.length / 4) * 4, buf = new Uint8Array(28 + jl + at), v = new DataView(buf.buffer);
  [0x46546c67, 2, buf.length, jl, 0x4e4f534a].forEach((x, i) => v.setUint32(4 * i, x, true));
  buf.fill(32, 20, 20 + jl); buf.set(raw, 20);
  v.setUint32(20 + jl, at, true); v.setUint32(24 + jl, 0x004e4942, true);
  let o = 28 + jl;
  for (const a of bin) { buf.set(new Uint8Array(a.buffer), o); o += a.byteLength; }
  return buf.buffer;
}

const r2 = (v) => +v.toFixed(2);
/** The floors as areas in WGS84, heights in metres from 0.00 and above the sea. */
export function geojson(md, source) {
  return JSON.stringify({ type: "FeatureCollection", name: md.name, id: md.id, source, note: md.vol ? VOL_NOTE : NOTE, features: floors(md) });
}
/** Many models (all, or one city's) in one file: each floor also says which building it is of, and the building's source and remarks. */
export function geojsonAll(models, source) {
  return JSON.stringify({ type: "FeatureCollection", name: "מודלים של בניינים, מפה לעם (omap.org.il)", note: NOTE, features: featuresOf(models, source) });
}
export function featuresOf(models, source) {
  const plain = (s) => s && s.replace(/<[^>]*>/g, "");
  return models.flatMap((md) => floors(md, { id: md.id, city: md.city || "ירושלים", year: md.year, source: source(md), placed: md.place, zero_estimated: !!md.zest, remark: plain(md.more) }));
}
const floors = (md, more) => md.f.map((f) => ({
  type: "Feature", properties: { ...more, building: md.name, kind: f.k, "סוג": KIND[f.k] || f.k, base_m: r2(f.b), top_m: r2(f.t), base_asl_m: r2(md.zero + f.b), top_asl_m: r2(md.zero + f.t), area_m2: f.a },
  geometry: { type: "Polygon", coordinates: f.r.map((r, i) => { const q = turn(r) > 0 === (i === 0) ? r : r.slice().reverse(); return [...q, q[0]].map((p) => LL(md, p)); }) },
}));
