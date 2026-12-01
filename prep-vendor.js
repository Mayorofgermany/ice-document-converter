// Copies the few libraries that must exist as real files (PDF reader, text recognition) into ./vendor,
// which is shipped next to the app (resources/vendor). This does not depend on electron-builder's dependency detection.
const fs = require("fs"), path = require("path");
const root = __dirname, vendor = path.join(root, "vendor");
const roots = ["tesseract.js", "@tesseract.js-data/eng", "pdfjs-dist"];
const seen = new Set(), dirs = [];
const find = (name, from) => {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const p = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(p, "package.json"))) return p;
    if (dir === root) return null;
  }
};
const walk = (name, from) => {
  if (name === "canvas") return;                       // optional native add-on of pdfjs-dist, not needed
  const p = find(name, from);
  if (!p || seen.has(p)) return;
  seen.add(p); dirs.push(path.relative(root, p));
  const j = JSON.parse(fs.readFileSync(path.join(p, "package.json"), "utf8"));
  for (const d of Object.keys({ ...j.dependencies, ...j.optionalDependencies })) walk(d, p);
};
roots.forEach((r) => walk(r, root));
if (!dirs.length) { console.error("No libraries found. Run npm install first."); process.exit(1); }
fs.rmSync(vendor, { recursive: true, force: true });
const keep = (src) => {
  const rel = path.relative(root, src).split(path.sep).join("/");
  if (/^node_modules\/pdfjs-dist\/(legacy|web|types|image_decoders)(\/|$)/.test(rel)) return false;
  const m = rel.match(/^node_modules\/@tesseract\.js-data\/eng\/(.+)$/);
  if (m) return /^(package\.json|4\.0\.0_best_int(\/.*)?)$/.test(m[1]);
  return true;
};
for (const d of dirs) fs.cpSync(path.join(root, d), path.join(vendor, d), { recursive: true, filter: keep });
console.log("vendor ready: " + dirs.length + " packages");
