// Pure helpers (no Electron needed) so they can be unit-tested with: node test.js
const dec = (s) => s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
const strip = (s) => dec(s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const pad = (rows) => { const n = rows.reduce((a, r) => Math.max(a, r.length), 0); return rows.map((r) => Array.from({ length: n }, (_, i) => (r[i] === undefined || r[i] === null ? "" : r[i]))); };
const infer = (v) => (typeof v === "string" && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v.trim()) ? Number(v) : v);
const fixDate = (v) => (v instanceof Date ? new Date(Math.round(v.getTime() / 60000) * 60000) : v);
const p2 = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` + (d.getHours() || d.getMinutes() ? ` ${p2(d.getHours())}:${p2(d.getMinutes())}` : "");
const txt = (v) => (v instanceof Date ? fmtDate(v) : v === undefined || v === null ? "" : String(v));
const stripMd = (s) => s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/\*(.+?)\*/g, "$1").replace(/`([^`]*)`/g, "$1");
const isRow = (l) => /^\|.*\|$/.test(l.trim());

function textBlocks(text) {
  const out = [], Ls = text.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < Ls.length) {
    const l = Ls[i].trim(); let m;
    if (!l || /^```/.test(l)) { i++; continue; }
    if (isRow(l)) {
      const rows = [];
      while (i < Ls.length && isRow(Ls[i])) {
        const cells = Ls[i].trim().slice(1, -1).split("|").map((c) => stripMd(c.trim()));
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      if (rows.length) out.push({ t: "table", name: "Table " + (out.filter((b) => b.t === "table").length + 1), rows: pad(rows) });
      continue;
    }
    if ((m = l.match(/^(#{1,3})\s+(.*)/))) out.push({ t: "h", l: m[1].length, text: stripMd(m[2]) });
    else if ((m = l.match(/^[-*\u2022]\s+(.*)/))) out.push({ t: "li", text: stripMd(m[1]) });
    else if ((m = l.match(/^>\s?(.*)/))) out.push({ t: "p", text: stripMd(m[1]) });
    else out.push({ t: "p", text: stripMd(l) });
    i++;
  }
  return out;
}

function htmlBlocks(html, loose) {
  if (loose) html = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<div\b/gi, "<p").replace(/<\/div>/gi, "</p>");
  const out = [];
  const imgs = (s) => { for (const m of s.matchAll(/<img\b[^>]*?src="data:image\/(png|jpe?g|gif);base64,([^"]+)"/gi)) out.push({ t: "img", type: m[1].toLowerCase().replace("jpeg", "jpg"), data: Buffer.from(m[2], "base64") }); };
  for (const m of html.matchAll(/<(h[1-6]|p|table|ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase(), inner = m[2];
    if (tag === "table") {
      const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => [...r[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => strip(c[1])));
      if (rows.length) out.push({ t: "table", name: "Table " + (out.filter((b) => b.t === "table").length + 1), rows: pad(rows) });
    } else if (tag === "ul" || tag === "ol") {
      for (const li of inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) { const t = strip(li[1]); if (t) out.push({ t: "li", text: t }); }
    } else {
      imgs(inner);
      const t = strip(inner);
      if (t) out.push(tag === "p" ? { t: "p", text: t } : { t: "h", l: Math.min(3, +tag[1]), text: t });
    }
  }
  if (!out.length && loose) return textBlocks(strip(html));
  return out;
}

function colTypes(rows) {
  return rows[0].map((_, c) => {
    let kind = null;
    for (let r = 1; r < rows.length; r++) {
      const v = rows[r][c];
      if (v === "" || v === null || v === undefined) continue;
      const k = v instanceof Date ? "DATETIME" : typeof v === "number" ? (Number.isInteger(v) && Math.abs(v) < 2e9 ? "LONG" : "DOUBLE") : "LONGTEXT";
      if (!kind) kind = k;
      else if (kind !== k) kind = (kind === "LONG" && k === "DOUBLE") || (kind === "DOUBLE" && k === "LONG") ? "DOUBLE" : "LONGTEXT";
      if (kind === "LONGTEXT") break;
    }
    return kind || "LONGTEXT";
  });
}

function imgSize(b) {
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0x47 && b[1] === 0x49) return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length - 9) {
        if (b[i] !== 0xff) { i++; continue; }
        const mk = b[i + 1];
        if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch (e) {}
  return { w: 600, h: 400 };
}
const fit = ({ w, h }, mw, mh) => { const s = Math.min(1, mw / w, mh / h); return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }; };

const rtfText = (s) => s
  .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|\*)(?:[^{}]|\{[^{}]*\})*\}/g, "")
  .replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? +n + 65536 : +n))
  .replace(/\\(?:par|line)\b ?/g, "\n").replace(/\\tab\b ?/g, "\t")
  .replace(/\\([\\{}])/g, "$1").replace(/\\[a-z]+-?\d* ?/gi, "").replace(/[{}]/g, "");


// ---- PDF layout analysis: turns positioned text items into headings, paragraphs, bullets with fonts ----
const BUL = /^([\u2022\u25CF\u25CB\u25E6\u25AA\u25A0\uF0B7\uF0A7\uF076]\s*|[-*\u2013\u2014]\s+)/;
const fontName = (raw) => {
  if (!raw) return "";
  let s = String(raw).replace(/^[A-Z]{6}\+/, "").split(/[-,]/)[0].replace(/(PSMT|PS|MT)$/, "");
  const map = { Arial: "Arial", TimesNewRoman: "Times New Roman", CourierNew: "Courier New", SegoeUI: "Segoe UI", Calibri: "Calibri", Cambria: "Cambria", Verdana: "Verdana", Tahoma: "Tahoma", Georgia: "Georgia" };
  if (map[s]) return map[s];
  if (/^(sans-serif|serif|monospace)$/i.test(s) || /^g_d\d/.test(s)) return "";
  return s.replace(/([a-z])([A-Z])/g, "$1 $2");
};
function layoutBlocks(items, W, H) {
  const its = items.filter((i) => i.s && i.s.trim()).map((i) => ({ ...i, h: i.h || 10 }));
  if (!its.length) return { blocks: [], page: null };
  its.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of its) {
    const ln = lines.slice(-3).find((l) => Math.abs(l.y - it.y) < 0.45 * Math.max(l.mh, it.h));
    if (ln) { ln.items.push(it); ln.mh = Math.max(ln.mh, it.h); } else lines.push({ y: it.y, mh: it.h, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    const runs = []; let prevEnd = null, text = "";
    for (const it of l.items) {
      let s = it.s;
      if (prevEnd !== null && it.x - prevEnd > 0.18 * it.h && !/^\s/.test(s) && !/\s$/.test(text)) s = " " + s;
      const st = { bold: !!it.b, italic: !!it.i, size: Math.round(it.h * 2) / 2, font: it.f || "" };
      const last = runs[runs.length - 1];
      if (last && last.bold === st.bold && last.italic === st.italic && last.size === st.size && last.font === st.font) last.text += s;
      else runs.push({ text: s, ...st });
      text += s; prevEnd = it.x + it.w;
    }
    l.runs = runs; l.text = text.trim(); l.x0 = l.items[0].x; l.x1 = prevEnd; l.size = Math.max(...runs.map((r) => r.size));
    l.bullet = BUL.test(l.text);
    if (l.bullet) {
      let rm = l.text.match(BUL)[0].length;
      while (rm > 0 && l.runs.length) { const r = l.runs[0], k = Math.min(rm, r.text.length); r.text = r.text.slice(k); rm -= k; if (!r.text.length) l.runs.shift(); else break; }
      if (l.runs.length) l.runs[0].text = l.runs[0].text.replace(/^\s+/, "");
      l.text = l.runs.map((r) => r.text).join("").trim();
    }
  }
  const wt = {};
  lines.forEach((l) => l.runs.forEach((r) => { const k = Math.round(r.size); wt[k] = (wt[k] || 0) + r.text.length; }));
  const body = +Object.keys(wt).sort((a, b) => wt[b] - wt[a])[0] || 10;
  const left = Math.min(...lines.map((l) => l.x0)), right = Math.max(...lines.map((l) => l.x1)), span = Math.max(1, right - left);
  const blocks = []; let cur = null;
  const finish = () => {
    if (!cur) return;
    if (cur.n === 1 && cur.t !== "li") {
      const c = (cur.x0 + cur.x1) / 2;
      if (Math.abs(c - W / 2) < 0.03 * W && cur.x0 > left + 0.08 * W) cur.align = "center";
      else if (cur.x1 > right - 0.02 * span && cur.x0 > left + 0.35 * span) cur.align = "right";
    }
    blocks.push(cur); cur = null;
  };
  lines.forEach((l, i) => {
    const prev = cur && cur.last, head = l.size >= body * 1.2, gap = prev ? prev.y - l.y : 0;
    const reach = prev && prev.x1 >= right - 0.1 * span;
    const cont = prev && !head && !l.bullet && cur.t !== "h" && gap <= 1.7 * Math.max(prev.size, l.size) && reach &&
      (cur.t === "li" ? l.x0 >= cur.x0 - 2 : Math.abs(l.x0 - cur.x0) < 0.05 * W);
    if (cont) {
      const lr = cur.runs[cur.runs.length - 1];
      cur.runs.push({ ...lr, text: " " }, ...l.runs);
      cur.text += " " + l.text; cur.last = l; cur.n++; cur.x1 = Math.max(cur.x1, l.x1);
    } else {
      const g0 = i ? lines[i - 1].y - l.y : 0;
      finish();
      cur = { t: head ? "h" : l.bullet ? "li" : "p", text: l.text, runs: l.runs.slice(), x0: l.x0, x1: l.x1, last: l, n: 1, sb: Math.min(60, Math.round(Math.max(0, g0 - 1.25 * l.size))) };
      if (head) cur.l = l.size >= body * 1.5 ? 1 : l.size >= body * 1.35 ? 2 : 3;
    }
  });
  finish();
  blocks.forEach((b) => { delete b.last; delete b.n; delete b.x0; delete b.x1; });
  const cl = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));
  const page = { w: W, h: H, l: cl(left, 18, 144), r: cl(W - right, 18, 144), t: cl(H - (lines[0].y + lines[0].size * 0.8), 18, 144), b: 54 };
  return { blocks, page };
}

module.exports = { fontName, layoutBlocks,  dec, strip, pad, infer, fixDate, fmtDate, txt, textBlocks, htmlBlocks, colTypes, imgSize, fit, rtfText };
