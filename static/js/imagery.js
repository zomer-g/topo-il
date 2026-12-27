// Esri World Imagery with a fallback for places it has no photo at the deepest
// levels. Asked plainly, Esri answers those with a grey "Map data not yet
// available" tile, which the map would show as if it were a photo. Asked with
// blankTile=false it answers 404 instead, and then we take the tile one level up
// (up to MAX_UP levels), cut out the part that covers this tile and enlarge it.
// The source uses "esri-img://{z}/{y}/{x}" (see TILES).
const BASE = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/";
const MAX_UP = 3;
export const TILES = "esri-img://{z}/{y}/{x}";

// Esri's 404 carries no CORS header, so the browser reports it as a failed
// fetch (TypeError). Either way: no photo here, try the level above.
async function get(z, y, x, signal) {
  let r;
  try { r = await fetch(`${BASE}${z}/${y}/${x}?blankTile=false`, { signal }); }
  catch (e) { if (e.name === "AbortError") throw e; return null; }
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`imagery ${r.status}`);
  return r.arrayBuffer();
}

async function load(params, abort) {
  const [z, y, x] = params.url.slice("esri-img://".length).split("/").map(Number);
  const signal = abort.signal;
  const own = await get(z, y, x, signal);
  if (own) return { data: own };
  for (let up = 1; up <= MAX_UP && z - up >= 0; up++) {
    const n = 1 << up;
    const bytes = await get(z - up, y >> up, x >> up, signal);
    if (!bytes) continue;
    const img = await createImageBitmap(new Blob([bytes]));
    const s = img.width / n;   // the part of the parent that covers this tile
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, (x % n) * s, (y % n) * s, s, s, 0, 0, c.width, c.height);
    img.close();
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return { data: await blob.arrayBuffer() };
  }
  // nothing above either (or offline): an error, and the map keeps any tile it has
  throw new Error("no imagery");
}

/** The bytes of one tile as the map would show it (roofphoto.js). */
export const tile = (z, y, x) => load({ url: `esri-img://${z}/${y}/${x}` }, new AbortController()).then((r) => r.data);

/** One tile of an older photo, from Esri's Wayback archive (wallphoto.js); rel is the release's number. */
export async function oldTile(rel, z, y, x) {
  const r = await fetch(`https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/WMTS/1.0.0/default028mm/MapServer/tile/${rel}/${z}/${y}/${x}`);
  if (!r.ok) throw new Error(`imagery ${r.status}`);
  return r.arrayBuffer();
}

export function init() { maplibregl.addProtocol("esri-img", load); }
