'use strict';
// מידע על הקוד שרץ עכשיו: מאיפה נטען (מההתקנה או מעדכון קטן), גרסתו וגרסת "המנוע".
// אחרי שהתוכנה עלתה בהצלחה מעדכון קטן – מאשרים אותו ומוחקים קבצי עדכון ישנים.

const { app } = require('electron');
const fs = require('original-fs');
const path = require('path');
const { compareVersions } = require('./version');

const APP = require('../app.json');

function codeInfo() {
  if (global.__appCode) return global.__appCode;
  // הפעלה ישירה בלי הטוען (בזמן פיתוח)
  return {
    dir: path.join(__dirname, '..'),
    version: APP.version,
    source: 'bundled',
    shellVersion: app.getVersion(),
    updatesDir: path.join(app.getPath('appData'), 'MachberetYeda', 'code-updates'),
  };
}

function readCurrent(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8'));
  } catch {
    return null;
  }
}

// נקרא אחרי שהמסך עלה בלי שגיאות
function confirmStartup() {
  const info = codeInfo();
  const dir = info.updatesDir;
  const cur = readCurrent(dir);
  if (!cur) return { source: info.source };
  try {
    if (info.source === 'update' && cur.version === info.version && !cur.confirmed) {
      cur.confirmed = true;
      cur.confirmedAt = new Date().toISOString();
      fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(cur, null, 2));
    }
    // ניקוי: קבצי עדכון שכבר לא בשימוש
    const keep = info.source === 'update' ? path.basename(cur.file) : null;
    const bundledIsNewer = info.source === 'bundled' && compareVersions(info.version, cur.version || '0') >= 0;
    for (const f of fs.readdirSync(dir)) {
      if (!/\.asar(\.download)?$/i.test(f)) continue;
      if (f === keep) continue;
      if (f === path.basename(cur.file) && !bundledIsNewer && !cur.failed) continue;
      try { fs.unlinkSync(path.join(dir, f)); } catch { /* בשימוש – בפעם הבאה */ }
    }
    if (bundledIsNewer) {
      try { fs.unlinkSync(path.join(dir, 'current.json')); } catch { /* לא חשוב */ }
    }
  } catch {
    /* לא חשוב */
  }
  return { source: info.source, version: info.version };
}

module.exports = { codeInfo, confirmStartup };
