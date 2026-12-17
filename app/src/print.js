'use strict';
// הדפסה וייצוא ל-PDF של הערה: בונים דף נקי (כותרת, נתיב, מקור, תאריך ותוכן),
// מציירים אותו בחלון נסתר, ומדפיסים או שומרים כ-PDF.
// העיצוב מותאם גם למדפסת שחור-לבן: טקסט שחור, שורת כותרת בטבלה באפור.

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const RENDERER = path.join(__dirname, '..', 'renderer');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readCss(name) {
  try {
    return fs.readFileSync(path.join(RENDERER, name), 'utf8');
  } catch {
    return '';
  }
}

const PRINT_CSS = `
html, body { background: #fff; color: #000; margin: 0; font-family: "Segoe UI", "Rubik", Arial, sans-serif; }
body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.doc-head { border-bottom: 1.5px solid #000; padding-bottom: 8px; margin-bottom: 16px; }
.doc-title { font-size: 21pt; font-weight: 700; margin: 0 0 6px; line-height: 1.3; }
.doc-meta { font-size: 10pt; color: #333; line-height: 1.7; }
.doc-meta b { color: #000; }
.ql-container.ql-snow { border: none; font-family: inherit; height: auto; }
.ql-editor { padding: 0; font-size: 12pt; line-height: 1.75; color: #000; height: auto; overflow: visible; }
.ql-editor h1, .ql-editor h2, .ql-editor h3 { color: #000; page-break-after: avoid; break-after: avoid; }
.ql-editor td { border-color: #555; }
.ql-editor tr:first-child td { background: #e4e4e4; color: #000; }
.ql-editor tr:not(:first-child):nth-child(odd) td { background: #fff; }
.ql-editor tr { page-break-inside: avoid; break-inside: avoid; }
.ql-snow .ql-editor blockquote { border-right-color: #666; background: #f2f2f2; color: #000; }
.ql-editor li > .ql-ui { color: #000; }
.ql-editor li[data-list=checked] { color: #444; }
.ql-snow .ql-editor a { color: #000; text-decoration: underline; }
.ql-editor hr { border-top-color: #777; }
`;

function buildHtml(note) {
  const meta = [];
  if (note.path) meta.push(`<div><b>מיקום:</b> ${esc(note.path)}</div>`);
  if (note.source) meta.push(`<div><b>מקור:</b> ${esc(note.source)}</div>`);
  if (note.date) meta.push(`<div><b>תאריך:</b> ${esc(note.date)}</div>`);
  // שוליים ומספרי עמודים מוגדרים בדף עצמו, כך שההדפסה וה-PDF יוצאים זהים
  const page = `@page { size: A4; margin: 15mm 16mm 17mm;
    @bottom-center { content: "עמוד " counter(page) " מתוך " counter(pages); font-family: "Segoe UI", Arial, sans-serif; font-size: 8.5pt; color: #555; direction: rtl; } }`;
  return `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(note.title)}</title>
<style>${readCss(path.join('vendor', 'quill.snow.css'))}</style>
<style>${readCss('content.css')}</style>
<style>${page}${PRINT_CSS}</style>
</head><body>
<header class="doc-head"><h1 class="doc-title">${esc(note.title)}</h1><div class="doc-meta">${meta.join('')}</div></header>
<div class="ql-container ql-snow"><div class="ql-editor">${String(note.html || '')}</div></div>
</body></html>`;
}

async function withDocWindow(note, fn) {
  const file = path.join(app.getPath('temp'), `machberet-print-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(file, buildHtml(note), 'utf8');
  const w = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true },
  });
  try {
    await w.loadFile(file);
    return await fn(w);
  } finally {
    if (!w.isDestroyed()) w.destroy();
    try { fs.unlinkSync(file); } catch { /* לא חשוב */ }
  }
}

function toPdf(note) {
  return withDocWindow(note, (w) => w.webContents.printToPDF({
    pageSize: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
  }));
}

// הדפסה ישירה למדפסת שנבחרה בחלון "הדפסה" של התוכנה (בלי חלון ההדפסה של ווינדוס)
function printSilent(note, { deviceName = '', copies = 1, color = false } = {}) {
  return withDocWindow(note, (w) => new Promise((resolve) => {
    w.webContents.print({
      silent: true,
      deviceName,
      copies: Math.max(1, Math.min(99, Number(copies) || 1)),
      color: Boolean(color),
      printBackground: true,
    }, (ok, reason) => resolve({ ok, reason }));
  }));
}

function safeFileName(title) {
  const s = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || 'הערה';
}

module.exports = { toPdf, printSilent, safeFileName, buildHtml };
