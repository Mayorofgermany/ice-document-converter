const { ipcRenderer, webUtils } = require("electron");
const api = {
  pick: () => ipcRenderer.invoke("pick"),
  folder: () => ipcRenderer.invoke("folder"),
  convert: (o) => ipcRenderer.invoke("convert", o),
  reveal: (p) => ipcRenderer.invoke("reveal", p),
  pathFor: (f) => (webUtils && webUtils.getPathForFile ? webUtils.getPathForFile(f) : f.path),
};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const msg = (t) => { $("msg").textContent = t || ""; };
let list = [], outDir = "";
window.addEventListener("error", (e) => msg("Error: " + e.message));
window.addEventListener("unhandledrejection", (e) => msg("Error: " + ((e.reason && e.reason.message) || e.reason)));
const base = (f) => f.split(/[\\/]/).pop();
const extOf = (f) => (base(f).split(".").pop() || "file").slice(0, 5);

function draw() {
  $("flist").innerHTML = list.map((f, i) => `<li><span class="ext">${esc(extOf(f))}</span><span>${esc(base(f))}</span><button data-i="${i}" title="Remove">\u00d7</button></li>`).join("");
  $("cnt").textContent = list.length ? `${list.length} file${list.length > 1 ? "s" : ""} ready` : "";
  $("clearbtn").style.display = list.length ? "" : "none";
  $("go").disabled = !list.length;
  $("go").textContent = list.length ? `Convert ${list.length} file${list.length > 1 ? "s" : ""}` : "Convert";
}
function add(arr) {
  msg(""); let n = 0;
  for (const f of arr) if (f && !list.includes(f)) { list.push(f); n++; }
  draw();
  if (!n && arr.length) msg("Those files are already in the list.");
}
const pathOf = (f) => { try { return api.pathFor(f) || f.path || ""; } catch (e) { return f.path || ""; } };
async function choose() { try { add(await api.pick()); } catch (e) { msg("Could not open the file picker: " + e.message); } }

document.addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
document.addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("over"); add([...e.dataTransfer.files].map(pathOf)); });
$("drop").addEventListener("click", choose);
$("addbtn").addEventListener("click", choose);
$("clearbtn").addEventListener("click", () => { list = []; $("results").innerHTML = ""; $("summary").textContent = ""; msg(""); draw(); });
$("flist").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { list.splice(+b.dataset.i, 1); draw(); } });
$("outbtn").addEventListener("click", async () => {
  try {
    const d = await api.folder();
    if (d) { outDir = d; $("outpath").textContent = d; }
  } catch (e) { msg("Could not open the folder picker: " + e.message); }
});
$("go").addEventListener("click", async () => {
  const formats = [...document.querySelectorAll(".fmts input:checked")].map((c) => c.value);
  if (!formats.length) { msg("Choose at least one format."); return; }
  msg(""); $("results").innerHTML = ""; $("summary").textContent = "";
  $("go").disabled = true; $("go").textContent = "Converting..."; $("bar").classList.add("on");
  try {
    const res = await api.convert({ files: list, formats, outDir, native: $("optnative").checked, pictures: $("optpics").checked });
    const ok = res.filter((r) => r.ok).length, bad = res.length - ok;
    $("summary").textContent = (ok ? `\u2713 ${ok} file${ok > 1 ? "s" : ""} created` : "") + (ok && bad ? "  \u00b7  " : "") + (bad ? `${bad} failed` : "");
    $("results").innerHTML = res.map((r) => r.ok
      ? `<li class="ok"><span class="mk">\u2713</span><span class="fb" style="--c:${{ docx: "#2B579A", xlsx: "#1D7B45", pptx: "#D24726", accdb: "#A4373A", pdf: "#C62828", png: "#0E7C86", jpg: "#6A3FB5", webp: "#2E6FD8", bmp: "#5B6475" }[r.fmt]}">${esc(r.fmt)}</span><span>${esc(base(r.out))}</span><button class="show" data-p="${esc(r.out)}">Show</button></li>`
      : `<li class="bad"><span class="mk">\u2717</span><span>${esc(r.name)}${r.fmt ? " (" + esc(r.fmt) + ")" : ""}: ${esc(r.msg)}</span></li>`).join("");
  } catch (e) { msg("Conversion failed: " + e.message); }
  $("bar").classList.remove("on"); draw();
});
$("results").addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (b) api.reveal(b.dataset.p); });
