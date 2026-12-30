// Minimal Mapbox Vector Tile reader: point features of chosen layers only,
// enough to list peaks and places from the OpenMapTiles tiles.
// Returns [{ layer, lng, lat, props }].

function reader(buf) {
  let pos = 0;
  const varint = () => {
    let r = 0, s = 0, b;
    do { b = buf[pos++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80);
    return r;
  };
  return {
    get pos() { return pos; }, set pos(v) { pos = v; },
    varint,
    svarint() { const v = varint(); return v % 2 ? -(v + 1) / 2 : v / 2; },
    bytes() { const n = varint(), a = buf.subarray(pos, pos + n); pos += n; return a; },
    skip(wt) {
      if (wt === 0) varint();
      else if (wt === 1) pos += 8;
      else if (wt === 2) pos += varint();
      else if (wt === 5) pos += 4;
      else throw new Error("mvt: wire type " + wt);
    },
    f32() { const v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getFloat32(0, true); pos += 4; return v; },
    f64() { const v = new DataView(buf.buffer, buf.byteOffset + pos, 8).getFloat64(0, true); pos += 8; return v; },
  };
}

const td = new TextDecoder();

function value(buf) {
  const r = reader(buf);
  let v = null;
  while (r.pos < buf.length) {
    const tag = r.varint(), f = tag >> 3, wt = tag & 7;
    if (f === 1) v = td.decode(r.bytes());
    else if (f === 2) v = r.f32();
    else if (f === 3) v = r.f64();
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = r.svarint();
    else if (f === 7) v = !!r.varint();
    else r.skip(wt);
  }
  return v;
}

function layer(buf, want, z, x, y, out) {
  const r = reader(buf);
  let name = "", extent = 4096;
  const keys = [], vals = [], feats = [];
  while (r.pos < buf.length) {
    const tag = r.varint(), f = tag >> 3, wt = tag & 7;
    if (f === 1) name = td.decode(r.bytes());
    else if (f === 2) feats.push(r.bytes());
    else if (f === 3) keys.push(td.decode(r.bytes()));
    else if (f === 4) vals.push(value(r.bytes()));
    else if (f === 5) extent = r.varint();
    else r.skip(wt);
  }
  if (!want.has(name)) return;
  const n = 2 ** z;
  for (const fb of feats) {
    const q = reader(fb);
    let type = 0, tags = null, geom = null;
    while (q.pos < fb.length) {
      const tag = q.varint(), f = tag >> 3, wt = tag & 7;
      if (f === 3) type = q.varint();
      else if (f === 2 || f === 4) {
        const b = q.bytes(), p = reader(b), arr = [];
        while (p.pos < b.length) arr.push(p.varint());
        if (f === 2) tags = arr; else geom = arr;
      } else q.skip(wt);
    }
    if (type !== 1 || !geom || geom.length < 3) continue;
    const props = {};
    if (tags) for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = vals[tags[i + 1]];
    const zz = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);
    const px = zz(geom[1]), py = zz(geom[2]);
    const lng = (x + px / extent) / n * 360 - 180;
    const m = Math.PI - 2 * Math.PI * (y + py / extent) / n;
    out.push({ layer: name, lng, lat: 180 / Math.PI * Math.atan(Math.sinh(m)), props });
  }
}

export function decodePoints(arrayBuffer, layers, z, x, y) {
  const buf = new Uint8Array(arrayBuffer), r = reader(buf), out = [], want = new Set(layers);
  while (r.pos < buf.length) {
    const tag = r.varint();
    if (tag >> 3 === 3 && (tag & 7) === 2) layer(r.bytes(), want, z, x, y, out);
    else r.skip(tag & 7);
  }
  return out;
}

// Line features of chosen layers, for snapping to roads and streams (snapline.js).
// Coordinates are global tile units at zoom z: (x + px / extent) * 4096, the same
// grid for every tile of that zoom, so a vertex shared by two tiles gets one value.
// Returns [{ layer, id, props, lines: [[[gx, gy], ...], ...] }], id only when the tile gives one.
export function decodeLines(arrayBuffer, layers, z, x, y) {
  const buf = new Uint8Array(arrayBuffer), r = reader(buf), out = [], want = new Set(layers);
  while (r.pos < buf.length) {
    const tag = r.varint();
    if (tag >> 3 === 3 && (tag & 7) === 2) lineLayer(r.bytes(), want, x, y, out);
    else r.skip(tag & 7);
  }
  return out;
}

// Polygon features of chosen layers (building footprints, for the viewshed), in the same
// global tile units. Returns [{ layer, props, polys: [[outer ring, hole, ...], ...] }], rings closed.
export function decodePolygons(arrayBuffer, layers, z, x, y) {
  const buf = new Uint8Array(arrayBuffer), r = reader(buf), out = [], want = new Set(layers);
  while (r.pos < buf.length) {
    const tag = r.varint();
    if (tag >> 3 === 3 && (tag & 7) === 2) lineLayer(r.bytes(), want, x, y, out, 3);
    else r.skip(tag & 7);
  }
  const area = (g) => { let a = 0; for (let i = 0, j = g.length - 1; i < g.length; j = i++) a += (g[j][0] - g[0][0]) * (g[i][1] - g[0][1]) - (g[i][0] - g[0][0]) * (g[j][1] - g[0][1]); return a; };
  return out.map(({ layer, id, props, lines }) => {
    // the first ring is an outer one; rings turning the same way start a new polygon, others are holes
    const polys = [];
    let sign = 0;
    for (const g of lines) {
      const a = Math.sign(area(g));
      if (!a) continue;
      if (!sign) sign = a;
      g.push(g[0]);
      if (a === sign) polys.push([g]); else polys[polys.length - 1].push(g);
    }
    return { layer, id, props, polys };
  });
}

function lineLayer(buf, want, x, y, out, geomType = 2) {
  const r = reader(buf);
  let name = "", extent = 4096;
  const keys = [], vals = [], feats = [];
  while (r.pos < buf.length) {
    const tag = r.varint(), f = tag >> 3, wt = tag & 7;
    if (f === 1) name = td.decode(r.bytes());
    else if (f === 2) feats.push(r.bytes());
    else if (f === 3) keys.push(td.decode(r.bytes()));
    else if (f === 4) vals.push(value(r.bytes()));
    else if (f === 5) extent = r.varint();
    else r.skip(wt);
  }
  if (!want.has(name)) return;
  const k = 4096 / extent, ox = x * 4096, oy = y * 4096;
  const zz = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);
  for (const fb of feats) {
    const q = reader(fb);
    let type = 0, tags = null, geom = null, id;
    while (q.pos < fb.length) {
      const tag = q.varint(), f = tag >> 3, wt = tag & 7;
      if (f === 3) type = q.varint();
      else if (f === 1) id = q.varint();
      else if (f === 2 || f === 4) {
        const b = q.bytes(), p = reader(b), arr = [];
        while (p.pos < b.length) arr.push(p.varint());
        if (f === 2) tags = arr; else geom = arr;
      } else q.skip(wt);
    }
    if (type !== geomType || !geom) continue;
    const lines = [];
    let cx = 0, cy = 0, cur = null;
    for (let i = 0; i < geom.length; ) {
      const cmd = geom[i] & 7, cnt = geom[i] >> 3;
      i++;
      if (cmd === 7) continue;
      for (let c = 0; c < cnt && i + 1 < geom.length; c++, i += 2) {
        cx += zz(geom[i]); cy += zz(geom[i + 1]);
        if (cmd === 1) { cur = []; lines.push(cur); }
        if (cur) cur.push([ox + cx * k, oy + cy * k]);
      }
    }
    const props = {};
    if (tags) for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = vals[tags[i + 1]];
    const ls = lines.filter((l) => l.length > 1);
    if (ls.length) out.push({ layer: name, id, props, lines: ls });
  }
}
