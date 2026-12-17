// The analysis workspace (/analysis): ready recipes run on our server behind xhostd's
// sign-in (server/analysis.py), a table, and the map at half screen (an /embed iframe
// driven through our own SDK, static/sdk/omap-embed.js). Plan: docs/analysis-workspace-research.md, 9.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v) => (typeof v === "number" ? v.toLocaleString("he-IL", { maximumFractionDigits: 2 }) : v ?? "");
// eight steps from light to the brand teal, for a value's class on the map
const RAMP = ["#fde0c5", "#facba6", "#f8b58b", "#f59e72", "#e9806b", "#c76a78", "#8f5a87", "#044E66"];

let catalog = null, map = null, last = null, sortBy = null, sortDesc = true;

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: "same-origin", ...opts });
  if (r.status === 401) { location.href = "/xhost-auth/login?return_to=" + encodeURIComponent(location.pathname + location.search); throw new Error("sign in"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof j.detail === "string" ? j.detail : "שגיאה " + r.status);
  return j;
}

function status(t, bad) { const el = $("status"); el.textContent = t; el.classList.toggle("err", !!bad); }

// ---------- recipes and their parameters ----------
function drawParams(rec, given = {}) {
  $("about").textContent = rec.about;
  $("params").innerHTML = Object.entries(rec.params).map(([k, p]) => {
    const v = given[k] ?? p.default;
    if (p.type === "choice") {
      return `<label>${esc(p.label)}<select data-k="${k}">${p.options.map((o) => `<option value="${esc(o)}"${o === String(v) ? " selected" : ""}>${o ? esc(o) : "הכול"}</option>`).join("")}</select></label>`;
    }
    return `<label>${esc(p.label)}<input type="number" data-k="${k}" value="${esc(v)}"></label>`;
  }).join("");
}
function params() {
  const out = {};
  for (const el of $("params").querySelectorAll("[data-k]")) out[el.dataset.k] = el.type === "number" ? Number(el.value) : el.value;
  return out;
}
const current = () => catalog.recipes.find((r) => r.id === $("recipe").value);

// ---------- the link keeps the recipe and its parameters ----------
function toLink() {
  const q = new URLSearchParams({ r: $("recipe").value });
  for (const [k, v] of Object.entries(params())) if (v !== "" && v != null) q.set(k, v);
  if ($("in-view").checked) q.set("v", "1");
  if (!$("wrap").classList.contains("map-on")) q.set("m", "0");
  history.replaceState(null, "", "/analysis?" + q.toString());
}

// ---------- run ----------
async function run() {
  const rec = current();
  $("run").disabled = true;
  status("מריץ...");
  try {
    const body = { recipe_id: rec.id, params: params() };
    if ($("in-view").checked && map) body.bbox = (await map.getView()).bounds;
    last = await api("/api/analysis/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    sortBy = null;
    drawTable();
    await drawMap(true);
    status(`${last.n.toLocaleString("he-IL")} שורות, ${last.ms} אלפיות שנייה.`);
    toLink();
  } catch (e) {
    status(e.message, true);
  } finally {
    $("run").disabled = false;
  }
}

function drawTable() {
  const cols = last.columns, show = last.recipe.show;
  $("result").hidden = false;
  $("res-title").textContent = last.recipe.title;
  $("res-n").textContent = last.truncated ? `מוצגות ${last.rows.length.toLocaleString("he-IL")} מתוך ${last.n.toLocaleString("he-IL")}` : "";
  let rows = last.rows.map((r, i) => ({ r, i }));
  if (sortBy) {
    const num = cols.find((c) => c.id === sortBy)?.type === "number";
    rows.sort((a, b) => {
      const x = a.r[sortBy], y = b.r[sortBy];
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      const d = num ? x - y : String(x).localeCompare(String(y), "he");
      return sortDesc ? -d : d;
    });
  }
  const max = Math.max(0, ...last.rows.map((r) => (typeof r[show.value] === "number" ? r[show.value] : 0)));
  $("tbl").tHead.innerHTML = "<tr>" + cols.map((c) => `<th data-c="${c.id}" scope="col">${esc(c.label)}${sortBy === c.id ? (sortDesc ? " ▼" : " ▲") : ""}</th>`).join("") + "</tr>";
  $("tbl").tBodies[0].innerHTML = rows.map(({ r, i }) => `<tr data-i="${i}">` + cols.map((c) => {
    const v = r[c.id];
    const bar = c.id === show.value && typeof v === "number" && max > 0 ? `<span class="bar" style="width:${Math.round((v / max) * 60)}px"></span>` : "";
    return `<td class="${c.type === "number" ? "n" : ""}">${esc(fmt(v))}${bar}</td>`;
  }).join("") + "</tr>").join("");
  $("credits").textContent = "מקורות: " + last.credits.join("; ");
  $("steps").textContent = JSON.stringify(last.recipe.steps, null, 1);
}

// ---------- the map at half screen ----------
function classes(vals) {
  const xs = vals.filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!xs.length) return () => RAMP[0];
  const cut = RAMP.map((_, k) => xs[Math.min(xs.length - 1, Math.floor(((k + 1) * xs.length) / RAMP.length))]);
  return (v) => (typeof v !== "number" ? "#9aa5ae" : RAMP[cut.findIndex((c) => v <= c)] || RAMP[RAMP.length - 1]);
}
async function drawMap(fit) {
  if (!map || !last || !last.geo) return;
  const show = last.recipe.show;
  const col = classes(last.rows.map((r) => r[show.value]));
  const sizes = last.rows.map((r) => r[show.size]).filter((v) => typeof v === "number");
  const smax = Math.max(1, ...sizes);
  const label = last.columns[0]?.id;
  const feats = last.geo.features.slice(0, 1500).map((f) => {
    const p = f.properties;
    const s = typeof p[show.size] === "number" ? p[show.size] : 0;
    return { type: "Feature", geometry: f.geometry, properties: { [label]: p[label], _i: p._i, _c: col(p[show.value]), _r: 4 + 14 * Math.sqrt(s / smax) } };
  });
  await map.addGeoJSON("ana", { type: "FeatureCollection", features: feats }, { label });
  if (fit && feats.length && !$("in-view").checked) {
    const xs = feats.map((f) => f.geometry.coordinates);
    const b = [Math.min(...xs.map((c) => c[0])), Math.min(...xs.map((c) => c[1])), Math.max(...xs.map((c) => c[0])), Math.max(...xs.map((c) => c[1]))];
    if (b[0] < b[2] && b[1] < b[3]) await map.fitBounds(b, { padding: 40 });
  }
}
async function startMap() {
  if (map || !window.OmapEmbed) return;
  map = await window.OmapEmbed.create($("map"), { view: { lng: 35.0, lat: 31.6, zoom: 6.6 }, height: "100%", card: false, title: "מפת הניתוח", origin: location.origin });
  map.on("click", (e) => {
    const f = (e.features || []).find((x) => x.layer === "ana");
    if (f) mark(f.properties._i, false);
  });
  drawMap(true);
}
function mark(i, fly) {
  for (const tr of $("tbl").tBodies[0].rows) tr.classList.toggle("on", tr.dataset.i === String(i));
  const tr = $("tbl").querySelector(`tr[data-i="${i}"]`);
  if (tr && !fly) tr.scrollIntoView({ block: "nearest" });
  if (fly && map && last.geo) {
    const f = last.geo.features.find((x) => x.properties._i === i);
    if (f) map.flyTo({ lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], zoom: 12 });
  }
}

// ---------- MCP connections ----------
function drawMe(me) {
  $("me").innerHTML = `${esc(me.email)} · <a href="${esc(me.logout)}">יציאה</a>`;
  $("mcp-url").textContent = me.mcp;
  const d = (t) => (t ? new Date(t * 1000).toLocaleDateString("he-IL") : "");
  $("grants").innerHTML = me.grants.length
    ? me.grants.map((g) => `<li>${esc(g.client)} (חובר ב-${d(g.created)}, שימוש אחרון ${d(g.used)}, ${g.calls} קריאות) <button data-g="${esc(g.id)}">ניתוק</button></li>`).join("")
    : "<li>אין עדיין חיבורים.</li>";
}

async function init() {
  const [me, cat] = await Promise.all([api("/api/analysis/me"), api("/api/analysis/catalog")]);
  catalog = cat;
  drawMe(me);
  const q = new URLSearchParams(location.search);
  $("recipe").innerHTML = cat.recipes.map((r) => `<option value="${r.id}">${esc(r.title)}</option>`).join("");
  if (cat.recipes.some((r) => r.id === q.get("r"))) $("recipe").value = q.get("r");
  const given = Object.fromEntries([...q].filter(([k]) => !["r", "v", "m"].includes(k)));
  drawParams(current(), given);
  $("in-view").checked = q.get("v") === "1";
  if (q.get("m") === "0") { $("wrap").classList.remove("map-on"); $("map-toggle").setAttribute("aria-pressed", "false"); }

  $("recipe").onchange = () => { drawParams(current()); run(); };
  $("params").onchange = run;
  $("in-view").onchange = run;
  $("run").onclick = run;
  $("map-toggle").onclick = () => {
    const on = $("wrap").classList.toggle("map-on");
    $("map-toggle").setAttribute("aria-pressed", String(on));
    if (on) startMap();
    toLink();
  };
  $("tbl").tHead.onclick = (e) => {
    const th = e.target.closest("th");
    if (!th) return;
    sortDesc = sortBy === th.dataset.c ? !sortDesc : true;
    sortBy = th.dataset.c;
    drawTable();
  };
  $("tbl").tBodies[0].onclick = (e) => { const tr = e.target.closest("tr"); if (tr) mark(+tr.dataset.i, true); };
  $("mcp-copy").onclick = () => navigator.clipboard.writeText(me.mcp).then(() => { $("mcp-copy").textContent = "הועתק"; });
  $("grants").onclick = async (e) => {
    const b = e.target.closest("button[data-g]");
    if (!b) return;
    await api(`/api/analysis/grants/${encodeURIComponent(b.dataset.g)}/delete`, { method: "POST" });
    drawMe(await api("/api/analysis/me"));
  };
  if ($("wrap").classList.contains("map-on")) startMap().catch(() => status("המפה לא נטענה.", true));
  run();
}

init().catch((e) => status(e.message, true));
