// Runs snapline.js's tile decoding and way search off the page (see viaWorker there).
import * as snap from "./snapline.js";

self.onmessage = async ({ data: { id, op, args, tileUrl } }) => {
  try {
    if (op !== "nearestHere" && op !== "routeHere") throw new Error("unknown op " + op);
    snap.setTemplate(tileUrl);
    postMessage({ id, result: await snap[op](...args) });
  } catch (err) {
    postMessage({ id, error: String((err && err.message) || err) });
  }
};
