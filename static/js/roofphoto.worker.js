// Fits building outlines to photos away from the page (roofphoto.js).
import { fit } from "./rooffit.js";
onmessage = ({ data: [id, job] }) => postMessage([id, fit(job)]);
