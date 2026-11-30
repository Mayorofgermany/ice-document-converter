const L = require("./lib"), assert = require("assert");
let n = 0; const t = (name, f) => { f(); n++; console.log("ok -", name); };
t("markdown: headings, bullets, bold, link", () => { const b = L.textBlocks("# Title\n- **bold** item\n[a](http://x.com) text"); assert.deepStrictEqual(b.map((x) => x.t), ["h", "li", "p"]); assert.strictEqual(b[1].text, "bold item"); assert.strictEqual(b[2].text, "a (http://x.com) text"); });
t("markdown: pipe table becomes a real table", () => { const b = L.textBlocks("| a | b |\n|---|---|\n| 1 | 2 |"); assert.strictEqual(b[0].t, "table"); assert.deepStrictEqual(b[0].rows, [["a", "b"], ["1", "2"]]); });
t("csv numbers stay numbers, leading zeros stay text", () => { assert.strictEqual(L.infer("42"), 42); assert.strictEqual(L.infer("3.5"), 3.5); assert.strictEqual(L.infer("007"), "007"); assert.strictEqual(L.infer("abc"), "abc"); });
t("html: tables, headings, lists, images", () => {
  const png = Buffer.alloc(24); png[0] = 0x89; png[1] = 0x50; png.writeUInt32BE(30, 16); png.writeUInt32BE(20, 20);
  const html = `<h1>Hi &amp; bye</h1><p>One<br/>two</p><ul><li>a</li><li>b</li></ul><table><tr><th>x</th><th>y</th></tr><tr><td>1</td><td>2</td></tr></table><p><img src="data:image/png;base64,${png.toString("base64")}"/></p>`;
  const b = L.htmlBlocks(html);
  assert.deepStrictEqual(b.map((x) => x.t), ["h", "p", "li", "li", "table", "img"]);
  assert.strictEqual(b[0].text, "Hi & bye"); assert.deepStrictEqual(b[4].rows, [["x", "y"], ["1", "2"]]);
  assert.deepStrictEqual(L.imgSize(b[5].data), { w: 30, h: 20 });
});
t("html loose mode (web pages)", () => { const b = L.htmlBlocks("<html><head><style>p{}</style></head><body><div>Hello <b>world</b></div></body></html>", true); assert.strictEqual(b[0].text, "Hello world"); });
t("access column types", () => { assert.deepStrictEqual(L.colTypes([["a", "b", "c", "d"], [1, 1.5, new Date(), "x"], [2, 2, new Date(), 3]]), ["LONG", "DOUBLE", "DATETIME", "LONGTEXT"]); });
t("dates", () => { assert.strictEqual(L.fmtDate(new Date(2024, 2, 5)), "2024-03-05"); assert.strictEqual(L.txt(null), ""); });
t("image fit keeps ratio", () => { assert.deepStrictEqual(L.fit({ w: 1200, h: 600 }, 600, 800), { w: 600, h: 300 }); });
t("rtf", () => { assert.strictEqual(L.rtfText("{\\rtf1{\\fonttbl{\\f0 Arial;}}\\pard Hello\\par World}").trim(), "Hello\nWorld"); });
t("pdf layout: heading, wrapped paragraph, bullet, centering", () => {
  const it = (s, x, y, w, h, f, b) => ({ s, x, y, w, h, f: f || "Arial", b: !!b, i: false });
  const items = [it("My Title", 200, 760, 200, 18, "Arial-Bold", true),
    it("This is a long line of text that wraps", 50, 720, 500, 10), it("to a second line.", 50, 708, 120, 10),
    it("New paragraph", 50, 670, 100, 10), it("\u2022", 50, 640, 5, 10, "Symbol"), it("Item one", 62, 640, 60, 10)];
  const { blocks, page } = L.layoutBlocks(items, 600, 800);
  assert.deepStrictEqual(blocks.map((b) => b.t), ["h", "p", "p", "li"]);
  assert.strictEqual(blocks[0].l, 1); assert.strictEqual(blocks[0].align, "center"); assert.strictEqual(blocks[0].runs[0].bold, true);
  assert.strictEqual(blocks[1].text, "This is a long line of text that wraps to a second line.");
  assert.strictEqual(blocks[3].text, "Item one"); assert.strictEqual(page.l, 50);
  assert.strictEqual(L.fontName("ABCDEE+TimesNewRomanPS-BoldMT"), "Times New Roman"); assert.strictEqual(L.fontName("OpenSans-Regular"), "Open Sans");
});
console.log(n + " tests passed");
