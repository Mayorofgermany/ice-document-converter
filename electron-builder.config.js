// electron-builder settings. The app code is one bundle (main.bundle.js); the PDF reader and text
// recognition libraries are copied to ./vendor by prep-vendor.js and shipped as resources/vendor.
const base = {
  "appId": "com.example.ice",
  "productName": "ICE",
  "files": [
    "main.bundle.js",
    "index.html",
    "renderer.js",
    "logo.png",
    "icon.png",
    "!node_modules/**"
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
  "npmRebuild": false,
  "extraResources": [
    {
      "from": "vendor",
      "to": "vendor"
    }
  ]
};
module.exports = base;
