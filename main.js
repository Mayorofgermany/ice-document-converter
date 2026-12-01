const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os"), { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const L = require("./lib");
// Files that must be real files on disk (not inside app.asar) live in app.asar.unpacked
const vreq = () => (app.isPackaged ? require("module").createRequire(path.join(process.resourcesPath, "vendor", "x.js")) : require);   // PDF reader + text recognition live in resources/vendor
const unpacked = (p) => p.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
const EXT = { docx: ".docx", xlsx: ".xlsx", pptx: ".pptx", accdb: ".accdb", pdf: ".pdf", png: ".png", jpg: ".jpg", webp: ".webp", bmp: ".bmp" };
const COLORS = { docx: "2B579A", xlsx: "1D7B45", pptx: "B83A1B", accdb: "A4373A", pdf: "C62828" };
let cliMode = false;

// ---------- read any file into {title, blocks} ----------
// blocks: {t:"h",l,text} | {t:"p",text} | {t:"li",text} | {t:"img",type,data} | {t:"table",name,rows}
async function zipText(file, re) {
  const Z = await require("jszip").loadAsync(fs.readFileSync(file));
  return { Z, names: Object.keys(Z.files).filter((n) => re.test(n)) };
}
async function pptxBlocks(file) {
  const { Z, names } = await zipText(file, /^ppt\/slides\/slide\d+\.xml$/);
  names.sort((a, b) => parseInt(a.replace(/\D/g, "")) - parseInt(b.replace(/\D/g, "")));
  const out = [];
  for (const n of names) {
    const xml = await Z.files[n].async("string");
    const paras = [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)].map((m) => L.dec([...m[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((x) => x[1]).join("")).trim()).filter(Boolean);
    paras.forEach((t, i) => out.push(i === 0 ? { t: "h", l: 2, text: t } : { t: "li", text: t }));
  }
  return out;
}
async function odtBlocks(file) {
  const { Z } = await zipText(file, /^content\.xml$/);
  const xml = await Z.files["content.xml"].async("string"), out = [];
  for (const m of xml.matchAll(/<text:(h|p)\b([^>]*)>([\s\S]*?)<\/text:\1>/g)) {
    const t = L.strip(m[3].replace(/<text:(tab|line-break)\/>/g, " "));
    if (!t) continue;
    out.push(m[1] === "h" ? { t: "h", l: Math.min(3, +((m[2].match(/outline-level="(\d)"/) || [])[1]) || 1), text: t } : { t: "p", text: t });
  }
  return out;
}
// ---------- OCR, PDF pages/images, old .doc ----------
const IMG = { ".png": "png", ".jpg": "jpg", ".jpeg": "jpg", ".gif": "gif", ".bmp": null, ".tif": null, ".tiff": null, ".webp": null };
let ocrWorker = null;
async function ocr(buf) {
  if (!ocrWorker) {
    const { createWorker } = vreq()("tesseract.js");
    const langPath = unpacked(path.join(path.dirname(vreq().resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int"));
    const workerPath = unpacked(vreq().resolve("tesseract.js/src/worker-script/node/index.js"));
    ocrWorker = await createWorker("eng", 1, { workerPath, langPath, cacheMethod: "none", gzip: true });
  }
  return (await ocrWorker.recognize(buf)).data.text || "";
}
async function imageBlocks(file, ext) {
  const buf = fs.readFileSync(file), blocks = L.textBlocks(await ocr(buf));
  return IMG[ext] ? [{ t: "img", type: IMG[ext], data: buf }, ...blocks] : blocks;
}
async function pdfHost() {
  const pdfDir = unpacked(path.join(path.dirname(vreq().resolve("pdfjs-dist/package.json")), "build"));
  for (const f of ["pdf.js", "pdf.worker.js"]) if (!fs.existsSync(path.join(pdfDir, f))) throw new Error("PDF reader files are missing from the app: " + path.join(pdfDir, f));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-")), page = path.join(dir, "host.html"), u = (f) => pathToFileURL(f).href;
  fs.writeFileSync(page, require("./hostsrc")(u(path.join(pdfDir, "pdf.js")), u(path.join(pdfDir, "pdf.worker.js")), u(path.join(pdfDir, "..", "cmaps")) + "/"));
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: false, contextIsolation: true } });
  const close = () => { w.destroy(); fs.rmSync(dir, { recursive: true, force: true }); };
  try { await w.loadFile(page); } catch (e) { close(); throw e; }
  const call = async (name, ...args) => {
    let r;
    try { r = await w.webContents.executeJavaScript(`window.hostCall ? hostCall(${JSON.stringify(name)}, ${JSON.stringify(args)}) : { error: "PDF reader page did not start" }`); }
    catch (e) { throw new Error("PDF reader failed to start: " + e.message); }
    if (r.error) throw new Error(r.error);
    return r.v;
  };
  return { call, close };
}
async function pdfBlocksRich(file) {
  const h = await pdfHost(), out = [], seen = new Set();
  try {
    const n = await h.call("openPdf", fs.readFileSync(file).toString("base64"));
    for (let i = 1; i <= n; i++) {
      const pg = await h.call("pageData", i);
      if (pg.text.trim().length < 25) {            // scanned page: read it with OCR
        const png = await h.call("renderPage", i);
        out.push(...L.textBlocks(await ocr(Buffer.from(png, "base64"))));
        continue;
      }
      const lay = L.layoutBlocks(pg.items || [], pg.w, pg.h);
      if (!out.page && lay.page) out.page = lay.page;
      out.push(...(lay.blocks.length ? lay.blocks : L.textBlocks(pg.text)));
      for (const im of pg.imgs) if (!seen.has(im.key)) { seen.add(im.key); out.push({ t: "img", type: "png", data: Buffer.from(im.data, "base64") }); }
    }
  } finally { h.close(); }
  return out;
}
async function pdfBlocks(file) { return pdfBlocksRich(file); }
function psRun(script, args, ms) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-")), ps = path.join(dir, "s.ps1");
  fs.writeFileSync(ps, "\ufeff" + script);
  const argv = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, ...Object.entries(args).flatMap(([k, v]) => ["-" + k, v])];
  return new Promise((res, rej) => {
    let log = ""; const c = spawn("powershell.exe", argv); const timer = ms ? setTimeout(() => c.kill(), ms) : null;
    c.stdout.on("data", (x) => (log += x)); c.stderr.on("data", (x) => (log += x));
    c.on("error", (e) => { fs.rmSync(dir, { recursive: true, force: true }); rej(e); });
    c.on("close", (code) => { if (timer) clearTimeout(timer); fs.rmSync(dir, { recursive: true, force: true }); code ? rej(new Error(log.trim() || "Office did not finish (timed out or failed)")) : res(log); });
  });
}
const PS_WORD = `param($In,$Out)
$ErrorActionPreference='Stop'
$w=New-Object -ComObject Word.Application
$w.Visible=$false
$w.DisplayAlerts=0
try{ $d=$w.Documents.Open([string]$In); $d.SaveAs2([string]$Out,[int]16); $d.Close(0) } finally { $w.Quit() }
`;
const PS_NATIVE = `param($In,$Out,$App,$Code)
$ErrorActionPreference='Stop'
if($App -eq 'word'){
  $a=New-Object -ComObject Word.Application
  $a.Visible=$false
  $a.DisplayAlerts=0
  try{ $d=$a.Documents.Open([string]$In,$false,$true); $d.SaveAs2([string]$Out,[int]$Code); $d.Close(0) } finally { $a.Quit() }
}
elseif($App -eq 'excel'){
  $a=New-Object -ComObject Excel.Application
  $a.Visible=$false
  $a.DisplayAlerts=$false
  try{ $w=$a.Workbooks.Open([string]$In); if($Code -eq 'pdf'){ $w.ExportAsFixedFormat(0,[string]$Out) } else { $w.SaveAs([string]$Out,[int]$Code) }; $w.Close($false) } finally { $a.Quit() }
}
else{
  $a=New-Object -ComObject PowerPoint.Application
  try{ $p=$a.Presentations.Open([string]$In,-1,0,0); $p.SaveAs([string]$Out,[int]$Code); $p.Close() } finally { $a.Quit() }
}
`;
// Microsoft Office does the conversion itself (exact look) when it is installed
const NATIVE = [
  { app: "word", ins: [".doc", ".docx", ".rtf", ".odt", ".pdf", ".html", ".htm"], outs: { docx: 16, pdf: 17 } },
  { app: "excel", ins: [".xls", ".xlsx", ".xlsm", ".csv", ".ods"], outs: { xlsx: 51, pdf: "pdf" } },
  { app: "ppt", ins: [".ppt", ".pptx"], outs: { pptx: 24, pdf: 32 } },
];
const nativeFor = (ext, fmt) => (process.platform === "win32" ? NATIVE.find((n) => n.ins.includes(ext) && fmt in n.outs) : null);
async function nativeConvert(file, out, n, fmt) {
  await psRun(PS_NATIVE, { In: file, Out: out, App: n.app, Code: String(n.outs[fmt]) }, 180000);
  if (!fs.existsSync(out)) throw new Error("Office did not create the file");
}
async function docBlocks(file) {
  if (process.platform === "win32") {                 // best quality: let Microsoft Word upgrade it to .docx
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-")), tmp = path.join(dir, "x.docx");
    try { await psRun(PS_WORD, { In: file, Out: tmp }); return L.htmlBlocks((await require("mammoth").convertToHtml({ path: tmp })).value); }
    catch (e) { /* Word not installed: use the built-in reader below */ }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const d = await new (require("word-extractor"))().extract(file);
  return L.textBlocks(d.getBody());
}
async function readDoc(file) {
  const ext = path.extname(file).toLowerCase(), title = path.basename(file, ext);
  let blocks = [], text = null;
  const csv = [".csv", ".tsv"].includes(ext);
  if (csv || [".xlsx", ".xls", ".xlsm", ".ods"].includes(ext)) {
    const X = require("xlsx"), wb = X.readFile(file, { cellDates: true, raw: csv });
    for (const n of wb.SheetNames) {
      let rows = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" });
      rows = rows.map((r) => r.map((v) => L.fixDate(csv ? L.infer(v) : v)));
      if (rows.length) blocks.push({ t: "table", name: n, rows: L.pad(rows) });
    }
  } else if (ext === ".json") {
    let j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(j)) j = [j];
    if (j.length && j.every((o) => o && typeof o === "object" && !Array.isArray(o))) {
      const cols = [...new Set(j.flatMap(Object.keys))];
      const cell = (v) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : v);
      blocks.push({ t: "table", name: title, rows: [cols, ...j.map((o) => cols.map((c) => cell(o[c])))] });
    } else text = JSON.stringify(j, null, 2);
  } else if (ext === ".docx") blocks = L.htmlBlocks((await require("mammoth").convertToHtml({ path: file })).value);
  else if (ext === ".html" || ext === ".htm") blocks = L.htmlBlocks(fs.readFileSync(file, "utf8"), true);
  else if (ext === ".pptx") blocks = await pptxBlocks(file);
  else if (ext === ".odt") blocks = await odtBlocks(file);
  else if (ext === ".rtf") text = L.rtfText(fs.readFileSync(file, "latin1"));
  else if (ext === ".doc") blocks = await docBlocks(file);
  else if (ext === ".ppt") throw new Error("old .ppt files are not supported. Open it in PowerPoint and save it as .pptx first");
  else if (ext === ".pdf") blocks = await pdfBlocks(file);
  else if (ext in IMG) blocks = await imageBlocks(file, ext);
  else text = fs.readFileSync(file, "utf8");
  if (text !== null) blocks = L.textBlocks(text);
  if (!blocks.length) throw new Error("nothing to convert (file is empty)");
  return { title, blocks, src: file, ext, page: blocks.page };
}

// ---------- writers ----------
async function toDocxPictures(d, out) {
  const D = require("docx"), h = await pdfHost();
  try {
    const n = await h.call("openPdf", fs.readFileSync(d.src).toString("base64")), kids = [];
    let sz = { w: 794, h: 1123 };
    for (let i = 1; i <= n; i++) {
      const b = Buffer.from(await h.call("renderPage", i), "base64"), s = L.imgSize(b);
      if (i === 1) sz = s;
      const w = 790, hh = Math.floor((w * s.h) / s.w) - 4;
      kids.push(new D.Paragraph({ pageBreakBefore: i > 1, spacing: { before: 0, after: 0 }, children: [new D.ImageRun({ data: b, type: "png", transformation: { width: w, height: hh } })] }));
    }
    const wT = 11906, hT = Math.round((wT * sz.h) / sz.w);
    fs.writeFileSync(out, await D.Packer.toBuffer(new D.Document({ sections: [{ properties: { page: { size: { width: wT, height: hT }, margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 } } }, children: kids }] })));
  } finally { h.close(); }
}
async function toDocx(d, out) {
  if (d.pictures) return toDocxPictures(d, out);
  const D = require("docx");
  const H = [null, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3];
  const AL = { center: D.AlignmentType.CENTER, right: D.AlignmentType.RIGHT };
  const kids = d.page ? [] : [new D.Paragraph({ text: d.title, heading: D.HeadingLevel.TITLE })];
  for (const b of d.blocks) {
    if (b.t === "table") {
      kids.push(new D.Table({
        width: { size: 100, type: D.WidthType.PERCENTAGE },
        rows: b.rows.map((r, i) => new D.TableRow({
          children: r.map((c) => new D.TableCell({ children: [new D.Paragraph({ alignment: typeof c === "number" ? D.AlignmentType.RIGHT : undefined, children: [new D.TextRun({ text: L.txt(c), bold: i === 0 })] })] })),
        })),
      }), new D.Paragraph(""));
    } else if (b.t === "img") {
      const s = L.fit(L.imgSize(b.data), 600, 800);
      kids.push(new D.Paragraph({ children: [new D.ImageRun({ data: b.data, type: b.type, transformation: { width: s.w, height: s.h } })] }));
    } else if (b.runs) {                          // text read from a PDF: keep fonts, sizes, bold, bullets, alignment
      kids.push(new D.Paragraph({
        alignment: AL[b.align], spacing: { before: (b.sb || 0) * 20, after: 0 }, bullet: b.t === "li" ? { level: 0 } : undefined,
        children: b.runs.map((r) => new D.TextRun({ text: r.text, bold: r.bold, italics: r.italic, size: Math.round(r.size * 2), font: L.fontName(r.font) || undefined, color: "000000" })),
      }));
    } else if (b.t === "h") kids.push(new D.Paragraph({ text: b.text, heading: H[b.l] }));
    else if (b.t === "li") kids.push(new D.Paragraph({ text: b.text, bullet: { level: 0 } }));
    else kids.push(new D.Paragraph({ text: b.text }));
  }
  const pg = d.page, tw = (v) => Math.round(v * 20);
  const props = pg ? { page: { size: { width: tw(pg.w), height: tw(pg.h) }, margin: { top: tw(pg.t), right: tw(pg.r), bottom: tw(pg.b), left: tw(pg.l) } } } : {};
  fs.writeFileSync(out, await D.Packer.toBuffer(new D.Document({ sections: [{ properties: props, children: kids }] })));
}
function toXlsx(d, out) {
  const X = require("xlsx"), wb = X.utils.book_new(), used = new Set();
  const add = (name, rows) => {
    const base = name.replace(/[\[\]:*?\/\\]/g, "_").slice(0, 26) || "Sheet";
    let k = base, i = 1;
    while (used.has(k.toLowerCase())) k = base + "_" + i++;
    used.add(k.toLowerCase());
    const ws = X.utils.aoa_to_sheet(rows, { cellDates: true });
    ws["!cols"] = rows[0].map((_, c) => ({ wch: Math.min(60, Math.max(8, ...rows.slice(0, 200).map((r) => L.txt(r[c]).length + 2))) }));
    X.utils.book_append_sheet(wb, ws, k);
  };
  const tabs = d.blocks.filter((b) => b.t === "table");
  if (tabs.length) tabs.forEach((b) => add(b.name, b.rows));
  else add("Text", d.blocks.filter((b) => b.t !== "img").map((b) => [b.text]));
  X.writeFile(wb, out, { cellDates: true });
}
async function toPptx(d, out) {
  const P = require("pptxgenjs"), p = new P();
  p.layout = "LAYOUT_WIDE";
  const F = "Segoe UI";
  const ts = p.addSlide(); ts.background = { color: "0B1530" };
  ts.addText(d.title, { x: 0.8, y: 2.3, w: 11.7, h: 1.6, fontSize: 44, bold: true, align: "center", color: "FFFFFF", fontFace: F, fit: "shrink" });
  ts.addShape(p.ShapeType.rect, { x: 5.9, y: 4.1, w: 1.5, h: 0.08, fill: { color: "3CCBFF" } });
  const slide = (t) => {
    const s = p.addSlide();
    s.addShape(p.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.2, fill: { color: "0A3FD1" } });
    s.addText(t, { x: 0.5, y: 0.35, w: 12.3, h: 0.9, fontSize: 28, bold: true, color: "0B1530", fontFace: F, fit: "shrink" });
    s.slideNumber = { x: 12.3, y: 7.0, fontSize: 12, color: "666666" };
    return s;
  };
  let cur = d.title, lines = [];
  const flush = () => {
    for (let i = 0; i < lines.length; i += 7) {
      slide(cur + (i ? " (cont.)" : "")).addText(lines.slice(i, i + 7).map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
        { x: 0.7, y: 1.4, w: 11.9, h: 5.4, fontSize: 20, valign: "top", color: "1F2937", fontFace: F, fit: "shrink" });
    }
    lines = [];
  };
  for (const b of d.blocks) {
    if (b.t === "h" && b.l <= 2) { flush(); cur = b.text; }
    else if (b.t === "img") {
      flush();
      const s = L.fit(L.imgSize(b.data), 1100, 520);
      slide(cur).addImage({ data: `image/${b.type === "jpg" ? "jpeg" : b.type};base64,${b.data.toString("base64")}`, x: (13.33 - s.w / 96) / 2, y: 1.4, w: s.w / 96, h: s.h / 96 });
    } else if (b.t === "table") {
      flush();
      const [head, ...body] = b.rows;
      for (let i = 0; i < Math.max(body.length, 1); i += 12) {
        const rows = [head, ...body.slice(i, i + 12)].map((r, ri) => r.map((c) => ({ text: L.txt(c), options: ri === 0 ? { bold: true, color: "FFFFFF", fill: { color: "0A3FD1" } } : {} })));
        slide(b.name + (i ? " (cont.)" : "")).addTable(rows, { x: 0.5, y: 1.4, w: 12.3, fontSize: 12, fontFace: F, border: { pt: 1, color: "BBBBBB" } });
      }
    } else lines.push(b.text);
  }
  flush();
  await p.writeFile({ fileName: out });
}
const PS = `param($Json,$Out)
$ErrorActionPreference='Stop'
try{
  $data=Get-Content -Raw -Encoding UTF8 $Json | ConvertFrom-Json
  if(Test-Path $Out){Remove-Item $Out}
  $conn=$null; $last=''
  foreach($p in 'Microsoft.ACE.OLEDB.16.0','Microsoft.ACE.OLEDB.12.0'){
    try{
      $cat=New-Object -ComObject ADOX.Catalog
      $conn=$cat.Create("Provider=$p;Data Source=$Out;")
      if(-not $conn){ $conn=$cat.ActiveConnection }
      break
    }catch{ $last=$_.Exception.Message; $conn=$null }
  }
  if(-not $conn){ [Console]::Error.WriteLine('ACE_MISSING '+$last); exit 1 }
  foreach($t in @($data.tables)){
    $cols=@($t.columns); $types=@($t.types)
    $defs=(0..($cols.Count-1) | ForEach-Object { $ty=$types[$_]; if($ty -eq 'LONGTEXT'){$ty='MEMO'}; "[$($cols[$_])] $ty" }) -join ','
    $null=$conn.Execute("CREATE TABLE [$($t.name)] ($defs)")
    $rs=New-Object -ComObject ADODB.Recordset
    $rs.Open("SELECT * FROM [$($t.name)]",$conn,1,3)
    foreach($r in @($t.rows)){
      $rs.AddNew()
      for($i=0;$i -lt $cols.Count;$i++){
        $v=$r[$i]
        if($v -ne $null -and "$v" -ne ''){
          switch($types[$i]){
            'LONG'{$rs.Fields.Item($i).Value=[int]$v}
            'DOUBLE'{$rs.Fields.Item($i).Value=[double]$v}
            'DATETIME'{$rs.Fields.Item($i).Value=[datetime]$v}
            default{$rs.Fields.Item($i).Value=[string]$v}
          }
        }
      }
      $rs.Update()
    }
    $rs.Close()
  }
  $conn.Close()
}catch{ [Console]::Error.WriteLine('ERR: '+$_.Exception.Message); exit 1 }
`;
async function toAccdb(d, out) {
  if (process.platform !== "win32") throw new Error("Access output only works on Windows");
  const clean = (s, i, pre) => String(s).replace(/[\[\]!.`]/g, "_").trim().slice(0, 60) || pre + (i + 1);
  const uniq = (arr) => { const seen = new Set(); return arr.map((n) => { let k = n, i = 1; while (seen.has(k.toLowerCase())) k = n + "_" + i++; seen.add(k.toLowerCase()); return k; }); };
  const src = d.blocks.filter((b) => b.t === "table");
  if (!src.length) src.push({ name: "Document", rows: [["LineNo", "Text"], ...d.blocks.filter((b) => b.t !== "img").map((b, i) => [i + 1, b.text])] });
  const names = uniq(src.map((b, i) => clean(b.name, i, "Table")));
  const tables = src.map((b, i) => ({
    name: names[i], types: L.colTypes(b.rows).slice(0, 255),
    columns: uniq(b.rows[0].slice(0, 255).map((c, j) => clean(L.txt(c), j, "Col"))),
    rows: b.rows.slice(1).map((r) => r.slice(0, 255).map((v) => (v instanceof Date ? L.fmtDate(v) : v))),
  }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-")), jf = path.join(dir, "d.json"), ps = path.join(dir, "a.ps1");
  fs.writeFileSync(jf, JSON.stringify({ tables })); fs.writeFileSync(ps, "\ufeff" + PS);
  const run = (exe) => new Promise((res, rej) => {
    let log = ""; const c = spawn(exe, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps, "-Json", jf, "-Out", out]);
    c.stdout.on("data", (x) => (log += x)); c.stderr.on("data", (x) => (log += x));
    c.on("error", rej); c.on("close", (code) => (code ? rej(new Error(log.trim())) : res()));
  });
  try {
    try { await run("powershell.exe"); }
    catch (e) {
      const x86 = path.join(process.env.windir || "C:\\Windows", "SysWOW64", "WindowsPowerShell", "v1.0", "powershell.exe");
      if (/ACE_MISSING/.test(e.message) && fs.existsSync(x86)) await run(x86); else throw e;
    }
  } catch (e) {
    if (/ACE_MISSING/.test(e.message)) throw new Error("Needs the Microsoft Access Database Engine. Install the free 'Microsoft Access Database Engine 2016 Redistributable' (same 32/64-bit type as your Office) and try again. Detail: " + e.message.replace(/ACE_MISSING/, "").trim().slice(0, 160));
    const lines = e.message.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    throw new Error((lines.filter((x) => /^ERR:/.test(x)).pop() || lines.pop() || "unknown Access error").replace(/^ERR:\s*/, ""));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function pdfBuffer(d) {
  const e = (s) => L.txt(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let wide = false, html = "", inList = false;
  const closeList = () => { if (inList) { html += "</ul>"; inList = false; } };
  for (const b of d.blocks) {
    if (b.t === "li") { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${e(b.text)}</li>`; continue; }
    closeList();
    if (b.t === "h") html += `<h${b.l + 1}>${e(b.text)}</h${b.l + 1}>`;
    else if (b.t === "p") html += `<p>${e(b.text)}</p>`;
    else if (b.t === "img") html += `<p><img src="data:image/${b.type === "jpg" ? "jpeg" : b.type};base64,${b.data.toString("base64")}"></p>`;
    else {
      const n = b.rows[0].length; if (n > 7) wide = true;
      html += `<h2>${e(b.name)}</h2><table class="${n > 10 ? "xs" : n > 6 ? "sm" : ""}"><thead><tr>${b.rows[0].map((c) => `<th>${e(c)}</th>`).join("")}</tr></thead><tbody>${b.rows.slice(1).map((r) => `<tr>${r.map((c) => `<td${typeof c === "number" ? ' class="n"' : ""}>${e(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
  }
  closeList();
  const css = "body{font:11pt/1.5 'Segoe UI',Arial,sans-serif;color:#111}h1{font-size:24pt;margin:0 0 14pt;border-bottom:3px solid #0a3fd1;padding-bottom:6pt}h2{font-size:16pt;margin:16pt 0 6pt}h3{font-size:13pt}h4{font-size:11.5pt}p{margin:0 0 7pt}img{max-width:100%;height:auto}ul{margin:0 0 8pt;padding-left:20pt}table{border-collapse:collapse;width:100%;margin:6pt 0 12pt}th,td{border:1px solid #bbb;padding:4pt 6pt;text-align:left;vertical-align:top;word-break:break-word}td.n{text-align:right}th{background:#e8edf8;font-weight:700}thead{display:table-header-group}tr{page-break-inside:avoid}table.sm{font-size:9pt}table.xs{font-size:7.5pt}";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dc-")), f = path.join(dir, "d.html");
  fs.writeFileSync(f, `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css}</style></head><body><h1>${e(d.title)}</h1>${html}</body></html>`);
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false } });
  try {
    await w.loadFile(f);
    return await w.webContents.printToPDF({ pageSize: "A4", landscape: wide, printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
  } finally { w.destroy(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const toPdf = async (d, out) => fs.writeFileSync(out, await pdfBuffer(d));
// Picture output: every page of the document becomes an image (one file, or a folder when there are several pages)
const IMGOUT = { png: 1, jpg: 1, webp: 1, bmp: 1 };
async function toImage(d, out, fmt) {
  const pdf = d.ext === ".pdf" ? fs.readFileSync(d.src) : d.ext in IMG ? null : await pdfBuffer(d);
  const h = await pdfHost();
  try {
    let pages = [];
    if (pdf) { const n = await h.call("openPdf", pdf.toString("base64")); for (let i = 1; i <= n; i++) pages.push(await h.call("renderPage", i)); }
    else pages = [fs.readFileSync(d.src).toString("base64")];
    const ext = EXT[fmt], enc = async (p) => Buffer.from(await h.call("encodeImage", p, fmt, 0.92), "base64");
    if (pages.length === 1) { fs.writeFileSync(out, await enc(pages[0])); return out; }
    const dir = free(out.slice(0, -ext.length)); fs.mkdirSync(dir);
    for (let i = 0; i < pages.length; i++) fs.writeFileSync(path.join(dir, `${d.title} - page ${String(i + 1).padStart(3, "0")}${ext}`), await enc(pages[i]));
    return dir;
  } finally { h.close(); }
}
const W = { docx: toDocx, xlsx: toXlsx, pptx: toPptx, accdb: toAccdb, pdf: toPdf,
  png: (d, o) => toImage(d, o, "png"), jpg: (d, o) => toImage(d, o, "jpg"), webp: (d, o) => toImage(d, o, "webp"), bmp: (d, o) => toImage(d, o, "bmp") };
const free = (p) => { const { dir, name, ext } = path.parse(p); let q = p, i = 1; while (fs.existsSync(q)) q = path.join(dir, `${name} (${i++})${ext}`); return q; };

async function convertFiles({ files, formats, outDir, native = true, pictures = false }) {
  const res = [];
  for (const f of files) {
    const name = path.basename(f), ext = path.extname(f).toLowerCase(), title = path.basename(f, ext);
    let d = null;
    for (const fmt of formats) {
      try {
        const dir = outDir || path.dirname(f); fs.mkdirSync(dir, { recursive: true });
        const out = free(path.join(dir, title + EXT[fmt]));
        if (ext === EXT[fmt]) { fs.copyFileSync(f, out); res.push({ name, fmt, ok: true, out }); continue; }   // same format: identical copy
        const exact = pictures && ext === ".pdf" && fmt === "docx";
        const nat = native && !exact ? nativeFor(ext, fmt) : null;
        if (nat) {
          try { await nativeConvert(f, out, nat, fmt); res.push({ name, fmt, ok: true, out }); continue; }
          catch (e) { console.error("Office route failed, using built-in converter:", e.message); }
        }
        let doc;
        if (exact) doc = { title, blocks: [], src: f, ext, pictures: true };
        else if (fmt in IMGOUT && (ext === ".pdf" || ext in IMG)) doc = { title, blocks: [], src: f, ext };
        else {
          if (!d) { try { d = await readDoc(f); } catch (e) { throw new Error("Can't read file: " + e.message); } }
          doc = d;
        }
        const r = await W[fmt](doc, out);
        res.push({ name, fmt, ok: true, out: typeof r === "string" ? r : out });
      } catch (e) { res.push({ name, fmt, ok: false, msg: e.message }); }
    }
  }
  return res;
}

// ---------- app ----------
const FILTERS = [{ name: "Documents", extensions: ["txt", "md", "csv", "tsv", "json", "xlsx", "xls", "ods", "docx", "odt", "rtf", "html", "htm", "pptx", "pdf", "doc", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"] }, { name: "All files", extensions: ["*"] }];
const win = (e) => BrowserWindow.fromWebContents(e.sender);
ipcMain.handle("pick", async (e) => (await dialog.showOpenDialog(win(e), { properties: ["openFile", "multiSelections"], filters: FILTERS })).filePaths);
ipcMain.handle("folder", async (e) => (await dialog.showOpenDialog(win(e), { properties: ["openDirectory", "createDirectory"] })).filePaths[0] || "");
ipcMain.handle("reveal", (_, p) => shell.showItemInFolder(p));
ipcMain.handle("convert", (_, o) => convertFiles(o));

// Command line:  ICE.exe --convert a.csv b.docx --to pdf,xlsx --out C:\\results
function parseCli(a) {
  const o = { files: [], formats: [], outDir: "", native: !a.includes("--builtin"), pictures: a.includes("--pictures") }; let m = "";
  for (const t of a) {
    if (t === "--builtin" || t === "--pictures") continue;
    if (t === "--convert") m = "f"; else if (t === "--to") m = "t"; else if (t === "--out") m = "o";
    else if (m === "f") o.files.push(path.resolve(t)); else if (m === "t") o.formats.push(...t.split(",")); else if (m === "o") o.outDir = path.resolve(t);
  }
  o.formats = o.formats.filter((x) => EXT[x]); if (!o.formats.length) o.formats = ["pdf"];
  return o;
}
app.whenReady().then(async () => {
  const argv = process.argv.slice(app.isPackaged ? 1 : 2);
  if (argv.includes("--selfcheck")) {            // ICE.exe --selfcheck : shows which parts are installed
    const mods = ["tesseract.js", "pdfjs-dist/package.json", "@tesseract.js-data/eng/package.json"];   // the other libraries are built into main.bundle.js
    const lines = mods.map((n) => { try { vreq().resolve(n); return "OK        " + n; } catch (e) { return "MISSING   " + n; } });
    await dialog.showMessageBox({ title: "ICE installation check", message: "Installation check", detail: lines.join("\n") });
    app.exit(0); return;
  }
  if (argv.includes("--convert")) {
    cliMode = true;
    const res = await convertFiles(parseCli(argv));
    res.forEach((r) => console.log(r.ok ? "OK   " + r.out : "FAIL " + r.name + ": " + r.msg));
    app.exit(res.some((r) => !r.ok) ? 1 : 0); return;
  }
  Menu.setApplicationMenu(null);
  const w = new BrowserWindow({ width: 780, height: 960, minWidth: 520, title: "ICE", icon: path.join(__dirname, "icon.png"), backgroundColor: "#98A8C7", webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false } });
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.loadFile("index.html");
});
app.on("window-all-closed", () => { if (!cliMode) app.quit(); });
app.on("before-quit", () => { if (ocrWorker) ocrWorker.terminate(); });
