'use strict';
// הטוען: החלק הקבוע של התוכנה. הוא בוחר איזה קוד להפעיל –
// הקוד שהגיע עם ההתקנה, או עדכון קטן חדש יותר שהורד (קובץ ‎.asar אחד).
// אם עדכון קטן לא מצליח לעלות פעמיים, חוזרים אוטומטית לקוד שהגיע עם ההתקנה.

const { app } = require('electron');
const path = require('path');
// fs רגיל קורא גם מתוך קובצי ‎.asar (כמו הקוד שבתוך ההתקנה); original-fs רואה אותם כקבצים רגילים
const fs = require('fs');
const ofs = require('original-fs');

const SHELL_VERSION = require('./package.json').version;
const BUNDLED_DIR = path.join(__dirname, 'app');
const MAX_ATTEMPTS = 2;

function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

const smokeArg = process.argv.find((a) => a.startsWith('--smoke-test='));
const isSmoke = Boolean(smokeArg);
if (isSmoke) {
  // בבדיקה האוטומטית: שגיאה חמורה נכתבת לקובץ התוצאה במקום חלון שגיאה שתוקע את הבדיקה
  process.on('uncaughtException', (err) => {
    try {
      fs.writeFileSync(smokeArg.slice('--smoke-test='.length), JSON.stringify({ ok: false, fatal: String(err && err.stack ? err.stack : err) }, null, 2));
    } catch {
      /* לא חשוב */
    }
    app.exit(9);
  });
}
const updatesDir = (isSmoke && process.env.MACHBERET_CODE_UPDATES)
  || path.join(app.getPath('appData'), 'MachberetYeda', 'code-updates');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function bundledVersionOf() {
  // eslint-disable-next-line global-require, import/no-dynamic-require
  return require(path.join(BUNDLED_DIR, 'app.json')).version;
}

function pickCode() {
  const bundledVersion = bundledVersionOf();
  const bundled = { dir: BUNDLED_DIR, version: bundledVersion, source: 'bundled' };
  if (process.argv.includes('--bundled-code')) return bundled;
  const currentFile = path.join(updatesDir, 'current.json');
  let cur;
  try {
    cur = readJson(currentFile);
  } catch {
    return bundled;
  }
  try {
    const asar = path.join(updatesDir, path.basename(String(cur.file || '')));
    const usable = cur.version
      && !cur.failed
      && compareVersions(cur.version, bundledVersion) > 0
      && compareVersions(SHELL_VERSION, cur.minShell || '0') >= 0
      && /\.asar$/i.test(asar)
      && ofs.existsSync(asar)
      && ofs.statSync(asar).isFile();
    if (!usable) return bundled;
    if (!cur.confirmed) {
      cur.attempts = (cur.attempts || 0) + 1;
      if (cur.attempts > MAX_ATTEMPTS) {
        cur.failed = true;
        fs.writeFileSync(currentFile, JSON.stringify(cur, null, 2));
        return { ...bundled, rejected: cur.version };
      }
      fs.writeFileSync(currentFile, JSON.stringify(cur, null, 2));
    }
    return { dir: asar, version: cur.version, source: 'update' };
  } catch {
    return bundled;
  }
}

const chosen = pickCode();
global.__appCode = { ...chosen, shellVersion: SHELL_VERSION, updatesDir, bundledDir: BUNDLED_DIR };

try {
  require(path.join(chosen.dir, 'main.js'));
} catch (err) {
  if (chosen.source !== 'update') throw err;
  // העדכון הקטן לא נטען – מסמנים אותו כפגום וחוזרים לקוד המקורי
  try {
    const currentFile = path.join(updatesDir, 'current.json');
    const cur = readJson(currentFile);
    cur.failed = true;
    cur.error = String(err && err.stack ? err.stack : err).slice(0, 2000);
    fs.writeFileSync(currentFile, JSON.stringify(cur, null, 2));
  } catch {
    /* לא חשוב */
  }
  const bundledVersion = bundledVersionOf();
  global.__appCode = {
    dir: BUNDLED_DIR,
    version: bundledVersion,
    source: 'bundled',
    rejected: chosen.version,
    shellVersion: SHELL_VERSION,
    updatesDir,
    bundledDir: BUNDLED_DIR,
  };
  require(path.join(BUNDLED_DIR, 'main.js'));
}
