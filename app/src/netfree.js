'use strict';
// תמיכה בנטפרי: נטפרי בודקת תעבורה מוצפנת בעזרת תעודת אבטחה משלה.
// בדרך כלל התעודה מותקנת בווינדוס, והתוכנה סומכת עליה מעצמה (כמו הדפדפן).
// כגיבוי, התוכנה טוענת את תעודות נטפרי מהתיקייה שתוכנת ההתקנה של נטפרי יוצרת
// (C:\ProgramData\NetFree\CA), וגם כל תעודה שנמצאת בתיקייה certs של התוכנה.
// הן משמשות לבדיקת העדכונים בלבד, ורק אחרי בדיקת חתימה מלאה – לא לפי שם.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function splitPems(text) {
  return text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
}

function loadTrustedCAs(dir) {
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.(crt|cer|pem)$/i.test(f));
  } catch {
    return out;
  }
  for (const f of files) {
    try {
      const buf = fs.readFileSync(path.join(dir, f));
      const text = buf.toString('latin1');
      const pems = splitPems(text);
      if (pems.length) {
        for (const p of pems) out.push(new crypto.X509Certificate(p));
      } else {
        out.push(new crypto.X509Certificate(buf)); // קובץ בפורמט DER
      }
    } catch {
      /* קובץ לא תקין - מדלגים */
    }
  }
  return out;
}

function validNow(x509) {
  const now = Date.now();
  return Date.parse(x509.validFrom) <= now && now <= Date.parse(x509.validTo);
}

// בודק שהשרשרת שהשרת הציג חתומה עד לאחת התעודות המהימנות
function chainTrusted(chainPems, hostname, cas) {
  if (!chainPems.length || !cas.length) return false;
  const chain = chainPems.map((p) => new crypto.X509Certificate(p));
  if (!chain[0].checkHost(hostname)) return false;
  let cur = chain[0];
  for (let depth = 0; depth < 6; depth += 1) {
    if (!validNow(cur)) return false;
    for (const ca of cas) {
      if (cur.checkIssued(ca) && cur.verify(ca.publicKey) && validNow(ca)) return true;
    }
    const next = chain[depth + 1];
    if (!next) return false;
    if (!(cur.checkIssued(next) && cur.verify(next.publicKey))) return false;
    cur = next;
  }
  return false;
}

function netFreeDirs(bundledDir) {
  const dirs = [bundledDir];
  if (process.platform === 'win32') {
    dirs.push(path.join(process.env.ProgramData || 'C:\\ProgramData', 'NetFree', 'CA'));
  }
  return dirs;
}

function applyNetFreeTrust(ses, bundledDir) {
  const cas = netFreeDirs(bundledDir).flatMap((d) => loadTrustedCAs(d));
  if (!cas.length) return 0;
  ses.setCertificateVerifyProc((request, callback) => {
    if (request.errorCode === 0) return callback(-3); // התעודה תקינה ממילא
    try {
      const pems = [];
      let c = request.certificate;
      while (c && pems.length < 10) {
        pems.push(c.data);
        c = c.issuerCert;
      }
      if (chainTrusted(pems, request.hostname, cas)) return callback(0);
    } catch {
      /* נופלים לבדיקה הרגילה */
    }
    return callback(-3);
  });
  return cas.length;
}

module.exports = { applyNetFreeTrust, loadTrustedCAs, chainTrusted, netFreeDirs };
