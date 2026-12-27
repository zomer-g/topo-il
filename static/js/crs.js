// Map projections for exports, in plain JS: WGS84 <-> Israeli TM Grid
// (EPSG:2039) and WGS84 <-> UTM 36N (EPSG:32636).
// Transverse Mercator uses the Krueger series (sub-millimetre within a few
// degrees of the central meridian). ITM sits on the Israel 1993 datum (GRS80),
// reached from WGS84 with the EPSG "Israel 1993 to WGS 84 (2)" Helmert
// transformation (coordinate frame, about 0.5 m accuracy), the same one PROJ picks.
const RAD = Math.PI / 180, SEC = RAD / 3600;

function tmerc({ a, f, lat0, lon0, k0, x0, y0 }) {
  const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
  const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64);
  const al = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440,
    61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
  const be = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440,
    17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
  const de = [2 * n - 2 * n2 / 3 - 2 * n3 + 116 * n4 / 45, 7 * n2 / 3 - 8 * n3 / 5 - 227 * n4 / 45,
    56 * n3 / 15 - 136 * n4 / 35, 4279 * n4 / 630];
  const c = 2 * Math.sqrt(n) / (1 + n);
  const L0 = lon0 * RAD;
  function xiEta(lat, lon) {
    const s = Math.sin(lat * RAD), dl = lon * RAD - L0;
    const t = Math.sinh(Math.atanh(s) - c * Math.atanh(c * s));
    const xp = Math.atan2(t, Math.cos(dl)), ep = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
    let xi = xp, eta = ep;
    for (let j = 1; j <= 4; j++) {
      xi += al[j - 1] * Math.sin(2 * j * xp) * Math.cosh(2 * j * ep);
      eta += al[j - 1] * Math.cos(2 * j * xp) * Math.sinh(2 * j * ep);
    }
    return [xi, eta];
  }
  const xi0 = xiEta(lat0, lon0)[0];
  return {
    forward(lat, lon) {
      const [xi, eta] = xiEta(lat, lon);
      return [x0 + k0 * A * eta, y0 + k0 * A * (xi - xi0)];
    },
    inverse(x, y) {
      const xi = (y - y0) / (k0 * A) + xi0, eta = (x - x0) / (k0 * A);
      let xp = xi, ep = eta;
      for (let j = 1; j <= 4; j++) {
        xp -= be[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
        ep -= be[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
      }
      const chi = Math.asin(Math.sin(xp) / Math.cosh(ep));
      let lat = chi;
      for (let j = 1; j <= 4; j++) lat += de[j - 1] * Math.sin(2 * j * chi);
      return [lat / RAD, (L0 + Math.atan2(Math.sinh(ep), Math.cos(xp))) / RAD];
    },
  };
}

// ---- datum: geodetic <-> earth-centred cartesian, 7-parameter Helmert ----
const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
const GRS80 = { a: 6378137, f: 1 / 298.257222101 };
function toCart(lat, lon, { a, f }) {
  const e2 = f * (2 - f), p = lat * RAD, l = lon * RAD, s = Math.sin(p);
  const N = a / Math.sqrt(1 - e2 * s * s);
  return [N * Math.cos(p) * Math.cos(l), N * Math.cos(p) * Math.sin(l), N * (1 - e2) * s];
}
function fromCart([X, Y, Z], { a, f }) {
  const e2 = f * (2 - f), p = Math.hypot(X, Y), lon = Math.atan2(Y, X);
  let lat = Math.atan2(Z, p * (1 - e2));
  for (let i = 0; i < 5; i++) {
    const s = Math.sin(lat), N = a / Math.sqrt(1 - e2 * s * s);
    lat = Math.atan2(Z + e2 * N * s, p);
  }
  return [lat / RAD, lon / RAD];
}
// Israel 1993 -> WGS 84, coordinate frame rotation (EPSG:1074)
const H = { tx: 23.772, ty: 17.49, tz: 17.859, rx: 0.3132 * SEC, ry: 1.85274 * SEC, rz: -1.67299 * SEC, s: -5.4262e-6 };
function helmert([x, y, z]) {
  const { tx, ty, tz, rx, ry, rz, s } = H, m = 1 + s;
  return [tx + m * (x + rz * y - ry * z), ty + m * (-rz * x + y + rx * z), tz + m * (ry * x - rx * y + z)];
}
function helmertInv([X, Y, Z]) {
  const { tx, ty, tz, rx, ry, rz, s } = H, m = 1 + s;
  const x = (X - tx) / m, y = (Y - ty) / m, z = (Z - tz) / m;
  // transpose of the (small-angle) rotation
  return [x - rz * y + ry * z, rz * x + y - rx * z, -ry * x + rx * y + z];
}

const itmTM = tmerc({ ...GRS80, lat0: 31.7343936111111, lon0: 35.2045169444444, k0: 1.0000067, x0: 219529.584, y0: 626907.39 });
/** A northern UTM zone on WGS84: fwd(lng, lat) -> [x, y], inv(x, y) -> [lng, lat]. */
export function utmZone(z) {
  const tm = tmerc({ ...WGS84, lat0: 0, lon0: z * 6 - 183, k0: 0.9996, x0: 500000, y0: 0 });
  return { fwd: (lng, lat) => tm.forward(lat, lng), inv: (x, y) => tm.inverse(x, y).reverse() };
}

export const CRS = {
  itm: {
    epsg: 2039, name: "Israel 1993 / Israeli TM Grid (EPSG:2039)",
    // [lng, lat] (WGS84) -> [x, y] metres
    fwd(lng, lat) {
      const [p, l] = fromCart(helmertInv(toCart(lat, lng, WGS84)), GRS80);
      return itmTM.forward(p, l);
    },
    inv(x, y) {
      const [p, l] = itmTM.inverse(x, y);
      const [la, lo] = fromCart(helmert(toCart(p, l, GRS80)), WGS84);
      return [lo, la];
    },
  },
  utm36: {
    epsg: 32636, name: "WGS 84 / UTM zone 36N (EPSG:32636)",
    ...utmZone(36),
  },
};
