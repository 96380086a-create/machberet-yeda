'use strict';

const { app, BrowserWindow, ipcMain, shell, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ---------- מצב בדיקה אוטומטית (משמש את תהליך הבנייה בגיטהאב) ----------
const smokeArg = process.argv.find((a) => a.startsWith('--smoke-test='));
const SMOKE_OUT = smokeArg ? smokeArg.slice('--smoke-test='.length) : null;

// תיקיית הנתונים קבועה, כדי ששינוי שם התוכנה בעתיד לא יאבד הערות
app.setPath(
  'userData',
  SMOKE_OUT
    ? path.join(os.tmpdir(), `machberet-yeda-smoke-${Date.now()}`)
    : path.join(app.getPath('appData'), 'MachberetYeda'),
);

const { Store } = require('./src/store');
const updater = require('./src/updater');
const { codeInfo, confirmStartup } = require('./src/code-info');
const printer = require('./src/print');
const { registerPreviewIpc, openPrintPreview } = require('./src/preview');
const feedback = require('./src/feedback');

let win = null;
let store = null;
let allowClose = false;
let lastExport = null;
let lastPdfDir = null;
let lastBackupFile = null;
const pendingRestores = new Map();

if (!SMOKE_OUT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
}

function start() {
  store = new Store(path.join(app.getPath('userData'), 'data'));
  registerIpc();
  Menu.setApplicationMenu(null);
  createWindow();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1050,
    minHeight: 680,
    show: false,
    title: 'מחברת ידע',
    backgroundColor: '#f4f1ea',
    // פס כותרת משלנו, עם כפתורי סגירה/הגדלה/מזעור בצד שמאל (כמו בתוכנות בעברית)
    titleBarStyle: 'hidden',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const sendState = () => {
    if (!win.isDestroyed()) win.webContents.send('window:state', { maximized: win.isMaximized() });
  };
  win.on('maximize', sendState);
  win.on('unmaximize', sendState);

  win.once('ready-to-show', () => {
    if (!SMOKE_OUT) win.maximize();
    win.show();
  });

  // קישורים נפתחים בדפדפן ולא בתוך התוכנה
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  // תפריט לחיצה ימנית בעברית בשדות טקסט, כולל הצעות איות
  win.webContents.on('context-menu', (e, params) => {
    if (!params.isEditable && !params.selectionText) return;
    const items = [];
    for (const s of params.dictionarySuggestions || []) {
      items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
    }
    if (params.misspelledWord) {
      items.push({
        label: 'הוסף למילון',
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      items.push({ type: 'separator' });
    }
    const f = params.editFlags;
    if (params.isEditable) items.push({ label: 'גזור', role: 'cut', enabled: f.canCut });
    items.push({ label: 'העתק', role: 'copy', enabled: f.canCopy });
    if (params.isEditable) {
      items.push({ label: 'הדבק', role: 'paste', enabled: f.canPaste });
      items.push({ type: 'separator' });
      items.push({ label: 'בחר הכל', role: 'selectAll' });
    }
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  // לפני סגירה: מבקשים מהמסך לשמור את מה שעוד לא נשמר
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    const finish = () => {
      allowClose = true;
      win.close();
    };
    const timer = setTimeout(finish, 4000);
    ipcMain.once('app:flushed', () => {
      clearTimeout(timer);
      finish();
    });
    win.webContents.send('app:flush');
  });

  if (SMOKE_OUT) runSmokeTest();
}

function registerIpc() {
  const h = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

  h('db:getState', () => store.getState());
  h('db:getNote', (id) => store.getNote(id));
  h('db:addItem', (kind, parentId, name) => store.addItem(kind, parentId, name));
  h('db:renameItem', (kind, id, name) => store.renameItem(kind, id, name));
  h('db:moveItem', (kind, id, dir) => store.moveItem(kind, id, dir));
  h('db:countDescendants', (kind, id) => store.countDescendants(kind, id));
  h('db:deleteItem', (kind, id) => store.deleteItem(kind, id));
  h('db:createNote', (topicId) => store.createNote(topicId));
  h('db:saveNote', (patch) => store.saveNote(patch));
  h('db:moveNote', (noteId, topicId) => store.moveNote(noteId, topicId));
  h('db:deleteNote', (id) => store.deleteNote(id));
  h('db:snapshot', (id) => store.snapshot(id));
  h('db:listVersions', (id) => store.listVersions(id));

  h('app:info', () => ({
    version: codeInfo().version,
    shellVersion: codeInfo().shellVersion,
    codeSource: codeInfo().source,
    dataDir: store.dir,
    recoveredFrom: store.recoveredFrom,
    smoke: Boolean(SMOKE_OUT),
  }));
  h('app:openDataFolder', () => shell.openPath(store.dir));
  h('app:confirmStartup', () => confirmStartup());
  h('window:minimize', () => win.minimize());
  h('window:toggleMaximize', () => {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  h('window:close', () => win.close());
  h('window:isMaximized', () => win.isMaximized());

  registerPreviewIpc({
    onExported: (file) => {
      lastExport = file;
      lastPdfDir = path.dirname(file);
    },
    lastPdfDir: () => lastPdfDir,
  });
  h('note:print', async (note) => {
    await openPrintPreview(win, note);
    return { ok: true };
  });
  h('note:exportPdf', async (note) => {
    const res = await dialog.showSaveDialog(win, {
      title: 'שמירה כקובץ PDF',
      defaultPath: path.join(lastPdfDir || app.getPath('documents'), `${printer.safeFileName(note.title)}.pdf`),
      filters: [{ name: 'קובץ PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const buf = await printer.toPdf(note);
    fs.writeFileSync(res.filePath, buf);
    lastExport = res.filePath;
    lastPdfDir = path.dirname(res.filePath);
    return { ok: true, name: path.basename(res.filePath), folder: lastPdfDir };
  });
  h('feedback:status', () => ({ configured: feedback.isConfigured() }));
  h('feedback:send', (payload) => feedback.send(payload));
  h('feedback:capture', async () => (await win.webContents.capturePage()).toDataURL());
  h('note:openExport', () => (lastExport ? shell.openPath(lastExport) : ''));
  h('note:showExport', () => {
    if (lastExport) shell.showItemInFolder(lastExport);
    return true;
  });
  h('edit:command', (cmd) => {
    if (['cut', 'copy', 'paste', 'selectAll'].includes(cmd)) win.webContents[cmd]();
    return true;
  });
  // ---------- גיבוי ושחזור ----------
  h('backup:export', async () => {
    const res = await dialog.showSaveDialog(win, {
      title: 'שמירת גיבוי',
      defaultPath: path.join(lastBackupFile ? path.dirname(lastBackupFile) : app.getPath('documents'), backupFileName()),
      filters: [{ name: 'גיבוי מחברת ידע', extensions: ['machberet'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    return exportBackupTo(res.filePath);
  });
  h('backup:showFile', () => {
    if (lastBackupFile) shell.showItemInFolder(lastBackupFile);
    return true;
  });
  h('backup:listAuto', () => store.listAutoBackups());
  h('backup:pickFile', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'טעינת גיבוי',
      defaultPath: lastBackupFile ? path.dirname(lastBackupFile) : app.getPath('documents'),
      filters: [{ name: 'גיבוי מחברת ידע', extensions: ['machberet', 'json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    return inspectBackup(res.filePaths[0]);
  });
  h('backup:inspectAuto', (file) => inspectBackup(store.autoBackupPath(file), true));
  h('backup:restore', (token) => restoreBackup(token));

  h('app:openReleasesPage', () => shell.openExternal(updater.releasesPage()));

  h('update:check', () => updater.check());
  h('update:download', () =>
    updater.download((p) => {
      if (win && !win.isDestroyed()) win.webContents.send('update:progress', p);
    }),
  );
  h('update:install', () => {
    updater.install();
    allowClose = true;
    setTimeout(() => app.quit(), 300);
    return true;
  });
}

// ---------- גיבוי ושחזור: פעולות ----------
function backupFileName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `גיבוי מחברת ידע ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.machberet`;
}

function exportBackupTo(file) {
  const buf = store.exportBackupBuffer();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  lastBackupFile = file;
  return { ok: true, name: path.basename(file), folder: path.dirname(file), bytes: buf.length, counts: Store.countsOf(store.db) };
}

function inspectBackup(file, auto = false) {
  let parsed;
  try {
    parsed = Store.parseBackup(fs.readFileSync(file));
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
  let created = parsed.created;
  if (!created) {
    try { created = fs.statSync(file).mtime.toISOString(); } catch { created = null; }
  }
  const token = require('crypto').randomUUID();
  pendingRestores.clear();
  pendingRestores.set(token, { parsed, file });
  if (!auto) lastBackupFile = file;
  return {
    ok: true,
    token,
    name: path.basename(file),
    kind: parsed.kind,
    created,
    counts: Store.countsOf(parsed.db),
    current: Store.countsOf(store.db),
  };
}

function restoreBackup(token) {
  const p = pendingRestores.get(token);
  if (!p) throw new Error('יש לבחור שוב את קובץ הגיבוי.');
  pendingRestores.delete(token);
  return store.importBackup(p.parsed);
}

// ---------- בדיקה אוטומטית: פותחים, מריצים תרחיש שימוש, שומרים תוצאה ותמונת מסך ----------
function runSmokeTest() {
  const errors = [];
  const result = { ok: false, version: codeInfo().version, shellVersion: codeInfo().shellVersion, codeSource: codeInfo().source, rejected: codeInfo().rejected || null, platform: process.platform };
  const write = (code) => {
    result.errors = errors;
    try {
      fs.writeFileSync(SMOKE_OUT, JSON.stringify(result, null, 2), 'utf8');
    } catch {
      /* לא חשוב */
    }
    allowClose = true;
    app.exit(code);
  };
  const timeout = setTimeout(() => {
    result.reason = 'timeout';
    write(2);
  }, 60000);

  win.webContents.on('console-message', (e, level, message) => {
    const lvl = e && e.level !== undefined ? e.level : level;
    const msg = e && e.message !== undefined ? e.message : message;
    if (lvl === 'error' || lvl === 3) errors.push(String(msg));
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    errors.push(`renderer gone: ${d.reason}`);
    clearTimeout(timeout);
    write(3);
  });
  win.webContents.on('did-finish-load', async () => {
    try {
      await new Promise((r) => setTimeout(r, 1500));
      result.selfTest = await win.webContents.executeJavaScript('window.runSelfTest()');
      // בדיקת החיבור לשרת העדכונים (נרשמת לבדיקה, לא מכשילה את הבנייה)
      result.updateCheck = await Promise.race([
        updater.check(),
        new Promise((r) => setTimeout(() => r({ status: 'timeout' }), 20000)),
      ]);
      if (result.updateCheck) delete result.updateCheck.notes;
      // הדמיית עדכון קטן: הורדה, בדיקת תקינות ושמירה (בלי הפעלה מחדש)
      if (process.argv.includes('--smoke-update')) {
        try {
          result.updateDownload = await updater.download(() => {});
        } catch (err) {
          result.updateDownload = { ok: false, error: String(err && err.message ? err.message : err) };
        }
      }
      result.confirm = await win.webContents.executeJavaScript('window.api.confirmStartup()');
      // ייצוא ההערה הפתוחה ל-PDF
      try {
        const payload = await win.webContents.executeJavaScript('window.getPrintPayload()');
        const pdf = await printer.toPdf(payload);
        fs.writeFileSync(SMOKE_OUT.replace(/\.json$/i, '') + '.pdf', pdf);
        result.pdf = { bytes: pdf.length, ok: pdf.subarray(0, 4).toString() === '%PDF' };
        // חלון "הדפסה" עם התצוגה המקדימה
        const pv = await openPrintPreview(win, payload);
        await new Promise((r) => setTimeout(r, 4000));
        const pimg = await pv.webContents.capturePage();
        fs.writeFileSync(SMOKE_OUT.replace(/\.json$/i, '') + '-preview.png', pimg.toPNG());
        result.preview = await pv.webContents.executeJavaScript('({ printers: document.querySelectorAll("#printer option").length, title: document.querySelector("#doc-title").textContent })');
        pv.close();
        // שליחת פניות למפתח: בדיקה שהמפתח עובד (בלי לכתוב), ובבדיקה מיוחדת גם שליחה אמיתית
        result.feedback = await feedback.check();
        if (process.argv.includes('--smoke-feedback-send')) {
          try {
            const shot = (await win.webContents.capturePage()).toDataURL();
            const sent = await feedback.send({
              kind: 'comment',
              name: 'בדיקה אוטומטית',
              text: 'פנייה לבדיקה אוטומטית של מנגנון השליחה.\nאפשר להתעלם ממנה – היא נסגרת מיד.',
              images: [shot],
            });
            await feedback.closeIssue(sent.number);
            result.feedbackSend = { ok: true, number: sent.number };
          } catch (err) {
            result.feedbackSend = { ok: false, error: String(err && err.message ? err.message : err) };
          }
        }
      } catch (err) {
        result.pdf = { ok: false, error: String(err && err.message ? err.message : err) };
      }
      await new Promise((r) => setTimeout(r, 500));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(SMOKE_OUT.replace(/\.json$/i, '') + '.png', img.toPNG());
      // גיבוי ושחזור: שמירה לקובץ, בדיקת הקובץ וטעינה חזרה
      try {
        const bfile = SMOKE_OUT.replace(/\.json$/i, '') + '-backup.machberet';
        const ex = exportBackupTo(bfile);
        const insp = inspectBackup(bfile);
        const rs = restoreBackup(insp.token);
        const st = store.getState();
        result.backup = {
          bytes: ex.bytes,
          counts: ex.counts,
          restored: rs.counts,
          safety: rs.safety,
          ok: insp.ok && insp.kind === 'full' && JSON.stringify(ex.counts) === JSON.stringify(rs.counts) && st.notes.length === ex.counts.notes,
        };
      } catch (err) {
        result.backup = { ok: false, error: String(err && err.message ? err.message : err) };
      }
      const fbOk = !result.feedbackSend || result.feedbackSend.ok;
      result.ok = Boolean(result.selfTest && result.selfTest.ok && result.pdf && result.pdf.ok && result.backup && result.backup.ok && fbOk) && errors.length === 0;
      clearTimeout(timeout);
      write(result.ok ? 0 : 1);
    } catch (err) {
      errors.push(String(err && err.stack ? err.stack : err));
      clearTimeout(timeout);
      write(1);
    }
  });
}
