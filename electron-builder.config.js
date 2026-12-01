// electron-builder settings. The list of dependency folders is built here, so nothing the app needs
// (docx, xlsx, pdfjs-dist, tesseract...) can be left out of the installed app.
const fs = require("fs"), path = require("path");
const root = __dirname, pkg = require("./package.json");
const base = {
  "appId": "com.example.ice",
  "productName": "ICE",
  "files": [
    "main.bundle.js",
    "index.html",
    "renderer.js",
    "logo.png",
    "icon.png"
  ],
  "win": {
    "target": [
      "nsis",
      "portable"
    ],
    "signAndEditExecutable": false
  },
  "nsis": {
    "oneClick": false,
    "perMachine": false,
    "allowToChangeInstallationDirectory": true,
    "createDesktopShortcut": true,
    "createStartMenuShortcut": true,
    "artifactName": "ICE-Setup.exe"
  },
  "portable": {
    "artifactName": "ICE.exe"
  },
  "compression": "maximum",
  "electronLanguages": [
    "en-US"
  ],
  "mac": {
    "target": "dmg",
    "category": "public.app-category.productivity"
  },
  "linux": {
    "target": "AppImage",
    "category": "Office"
  },
  "asar": true,
  "asarUnpack": [
    "node_modules/tesseract.js/**/*",
    "node_modules/tesseract.js-core/**/*",
    "node_modules/@tesseract.js-data/**/*",
    "node_modules/pdfjs-dist/**/*"
  ],
  "npmRebuild": false
};

function dependencyDirs() {
  const seen = new Set(), out = [];
  const find = (name, from) => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const p = path.join(dir, "node_modules", name);
      if (fs.existsSync(path.join(p, "package.json"))) return p;
      if (dir === root) return null;
    }
  };
  const walk = (name, from) => {
    if (name === "canvas") return;   // optional native add-on of pdfjs-dist; not needed here
    const p = find(name, from);
    if (!p || seen.has(p)) return;
    seen.add(p);
    out.push(path.relative(root, p).split(path.sep).join("/"));
    const j = JSON.parse(fs.readFileSync(path.join(p, "package.json"), "utf8"));
    for (const d of Object.keys({ ...j.dependencies, ...j.optionalDependencies })) walk(d, p);
  };
  for (const d of Object.keys(pkg.dependencies || {})) walk(d, root);
  return out;
}
const dirs = dependencyDirs();
console.log("ICE packaging: including " + dirs.length + " dependency folders");
base.files = [...base.files, ...dirs.map((d) => d + "/**/*"), "!node_modules/pdfjs-dist/legacy/**", "!node_modules/pdfjs-dist/web/**", "!node_modules/canvas/**"];
module.exports = base;
