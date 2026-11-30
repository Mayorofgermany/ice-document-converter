# ICE

Windows: install Node.js LTS (https://nodejs.org), then double-click `build-windows.bat`.
It creates `dist\ICE-Setup.exe` (installer) and `dist\ICE.exe` (portable).
Try first: `npm install`, `npm test` (logic tests), `npm start`. Mac/Linux: `npm run mac` / `npm run linux` (run on that system).

Inputs: txt, md (incl. pipe tables), csv, tsv, json, xlsx, xls, ods, doc (via Word if installed, else text only), docx (tables/images kept), odt, rtf, html, pptx,
pdf (text + embedded pictures; scanned pages are read with built-in OCR), and images png/jpg/gif/bmp/tiff/webp (OCR).
OCR is English only and works fully offline.
Outputs: docx, xlsx (numbers/dates stay real numbers/dates), pptx (styled, images), accdb (typed columns), pdf, and images png/jpg/webp/bmp
(one picture per page: a single file, or a folder when a document has several pages; image-to-image conversion included).

Command line (batch/automation):
    ICE.exe --convert a.csv b.docx --to pdf,xlsx --out C:\results
(From a dev checkout: npm start -- --convert a.csv --to pdf)

Not supported: exact page layout/fonts, old .ppt, OCR for languages other than English, handwriting.
Access output needs Windows plus the free Microsoft Access Database Engine (or Office with Access).

## Keeping the original look
- With Microsoft Office installed (default), Word/Excel/PowerPoint do the conversion themselves, so Word, PDF, Excel and PowerPoint results look like the original
  (PDF to Word uses Word's own PDF conversion). Untick the option in the app, or use --builtin on the command line, to skip Office.
- Without Office, PDFs are rebuilt with their fonts, sizes, bold/italic, bullets, centering and page margins.
- "Exact look" (or --pictures) turns each PDF page into a full-page picture inside the Word file: identical look, but not editable.
- Converting a file to its own format just copies it.

## Checking an installation
Run `ICE.exe --selfcheck` (or the installed ICE) to see a list of the parts the app needs. Any line starting with MISSING means that part did not get packaged.
Prefer the installer (ICE-Setup.exe) over the portable ICE.exe: the portable one unpacks itself into the Temp folder on every start.

## How it is packaged
`npm run bundle` (run automatically by `npm start` and `npm run win`) uses esbuild to fold main.js, lib.js and the document libraries
(docx, mammoth, xlsx, pptxgenjs, jszip, word-extractor) into one file, main.bundle.js, so none of them can go missing from the installed app.
Only the PDF reader (pdfjs-dist) and text recognition (tesseract.js) stay as separate files, because they must exist on disk.

## Building on GitHub
Push this folder to a GitHub repository, open the Actions tab, choose "Build Windows installer" and click "Run workflow".
When it finishes, download the ICE-Windows artifact: it contains ICE-Setup.exe and ICE.exe.
