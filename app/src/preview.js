'use strict';
// חלון "הדפסה" של התוכנה: תצוגה לפני הדפסה (קובץ PDF של ההערה) לצד בחירת מדפסת,
// מספר עותקים וצבע. ההדפסה נשלחת ישר למדפסת, בלי חלון ההדפסה של ווינדוס
// (שלא יודע להציג תצוגה מקדימה לתוכנות מהסוג הזה).

const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { toPdf, printSilent, safeFileName } = require('./print');

const sessions = new Map();
let hooks = { onExported: () => {}, lastPdfDir: () => null };

function prefsFile() {
  return path.join(app.getPath('userData'), 'print-prefs.json');
}
function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    return { deviceName: '', copies: 1, color: false };
  }
}
function writePrefs(p) {
  try {
    fs.writeFileSync(prefsFile(), JSON.stringify({ deviceName: p.deviceName || '', copies: 1, color: Boolean(p.color) }));
  } catch {
    /* לא חשוב */
  }
}

function sessionOf(event) {
  const s = sessions.get(event.sender.id);
  if (!s) throw new Error('חלון ההדפסה נסגר');
  return s;
}

function registerPreviewIpc(h) {
  hooks = { ...hooks, ...h };
  ipcMain.handle('preview:init', async (event) => {
    const s = sessionOf(event);
    let printers = [];
    try {
      printers = (await event.sender.getPrintersAsync()).map((p) => ({ name: p.name, label: p.displayName || p.name }));
    } catch {
      printers = [];
    }
    return { title: s.note.title, pdfUrl: pathToFileURL(s.pdfFile).href, printers, prefs: readPrefs() };
  });

  ipcMain.handle('preview:print', async (event, opts) => {
    const s = sessionOf(event);
    const o = { deviceName: String(opts?.deviceName || ''), copies: Number(opts?.copies) || 1, color: Boolean(opts?.color) };
    writePrefs(o);
    return printSilent(s.note, o);
  });

  ipcMain.handle('preview:savePdf', async (event) => {
    const s = sessionOf(event);
    const res = await dialog.showSaveDialog(s.win, {
      title: 'שמירה כקובץ PDF',
      defaultPath: path.join(hooks.lastPdfDir() || app.getPath('documents'), `${safeFileName(s.note.title)}.pdf`),
      filters: [{ name: 'קובץ PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, s.pdfBuf);
    hooks.onExported(res.filePath);
    return { ok: true, name: path.basename(res.filePath), folder: path.dirname(res.filePath) };
  });

  ipcMain.handle('preview:close', (event) => {
    const s = sessions.get(event.sender.id);
    if (s && !s.win.isDestroyed()) s.win.close();
    return true;
  });
}

async function openPrintPreview(parent, note) {
  const pdfBuf = await toPdf(note);
  const pdfFile = path.join(app.getPath('temp'), `machberet-preview-${process.pid}-${Date.now()}.pdf`);
  fs.writeFileSync(pdfFile, pdfBuf);

  const pb = parent.getBounds();
  const width = Math.min(1200, Math.max(900, Math.round(pb.width * 0.85)));
  const height = Math.min(900, Math.max(620, Math.round(pb.height * 0.88)));
  const win = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width,
    height,
    x: Math.round(pb.x + (pb.width - width) / 2),
    y: Math.round(pb.y + (pb.height - height) / 2),
    minWidth: 760,
    minHeight: 520,
    title: 'הדפסה',
    titleBarStyle: 'hidden',
    backgroundColor: '#e7e3da',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preview-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true,
    },
  });
  const id = win.webContents.id;
  sessions.set(id, { note, pdfFile, pdfBuf, win });
  win.on('closed', () => {
    sessions.delete(id);
    try { fs.unlinkSync(pdfFile); } catch { /* לא חשוב */ }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'print-preview.html'));
  win.show();
  return win;
}

module.exports = { registerPreviewIpc, openPrintPreview };
