'use strict';
// בדיקת עדכונים מול דף הגרסאות (Releases) של המאגר בגיטהאב.
// שני סוגי עדכון:
//   קטן  – רק קוד התוכנה (קובץ ‎.asar אחד, פחות ממגה). מוחלף ונפתח מחדש תוך שניות.
//   מלא – קובץ ההתקנה כולו, רק כשהגרסה החדשה צריכה גם "מנוע" חדש.

const { app, session } = require('electron');
const fs = require('original-fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { applyNetFreeTrust } = require('./netfree');
const { compareVersions } = require('./version');
const { codeInfo } = require('./code-info');

const APP = require('../app.json');

const UA = 'machberet-yeda-updater';
const isSmoke = process.argv.some((a) => a.startsWith('--smoke-test='));
const RELEASE_URL = (isSmoke && process.env.MACHBERET_RELEASE_URL)
  || `https://api.github.com/repos/${APP.repo}/releases/latest`;

let ses = null;
let lastInfo = null;
let downloaded = null;

function getSession() {
  if (!ses) {
    ses = session.fromPartition('updates', { cache: false });
    applyNetFreeTrust(ses, path.join(__dirname, '..', 'certs'));
  }
  return ses;
}

// קריאת כתובת; בבדיקה האוטומטית אפשר גם קבצים מקומיים (file://)
async function fetchBytes(url, { accept, onProgress } = {}) {
  if (isSmoke && url.startsWith('file:')) {
    const buf = fs.readFileSync(new URL(url));
    if (onProgress) onProgress({ got: buf.length, total: buf.length });
    return { status: 200, buf };
  }
  const res = await getSession().fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept || 'application/octet-stream' },
    cache: 'no-store',
  });
  if (!res.ok) return { status: res.status, buf: null };
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    chunks.push(chunk);
    got += chunk.length;
    if (onProgress) onProgress({ got, total });
  }
  return { status: res.status, buf: Buffer.concat(chunks) };
}

async function fetchJson(url) {
  const { status, buf } = await fetchBytes(url, { accept: 'application/vnd.github+json' });
  if (status !== 200) return { status, json: null };
  return { status, json: JSON.parse(buf.toString('utf8')) };
}

function checkDigest(buf, digest) {
  if (!digest || !/^sha256:/i.test(digest)) return true;
  return crypto.createHash('sha256').update(buf).digest('hex') === digest.slice(7).toLowerCase();
}

async function check() {
  const code = codeInfo();
  const current = code.version;
  try {
    const { status, json: rel } = await fetchJson(RELEASE_URL);
    if (status === 404) return { status: 'none', current };
    if (!rel) return { status: 'error', current, message: `HTTP ${status}` };
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    if (!latest || compareVersions(latest, current) <= 0) return { status: 'latest', current };

    const assets = rel.assets || [];
    const exe = assets.find((a) => /\.exe$/i.test(a.name));
    const manifestAsset = assets.find((a) => a.name === 'code-update.json');

    let small = null;
    let failedBefore = false;
    try {
      const cur = JSON.parse(fs.readFileSync(path.join(code.updatesDir, 'current.json'), 'utf8'));
      failedBefore = Boolean(cur.failed && cur.version === latest);
    } catch {
      failedBefore = false;
    }
    if (manifestAsset && !failedBefore) {
      try {
        const { json: m } = await fetchJson(manifestAsset.browser_download_url);
        const asar = m && assets.find((a) => a.name === m.file);
        if (m && asar && m.version === latest && compareVersions(code.shellVersion, m.minShell || '0') >= 0) {
          small = {
            name: asar.name,
            url: asar.browser_download_url,
            size: asar.size,
            digest: asar.digest || null,
            minShell: m.minShell,
          };
        }
      } catch {
        small = null; // אם משהו לא ברור – נשתמש בעדכון המלא
      }
    }

    lastInfo = {
      status: 'available',
      current,
      latest,
      notes: rel.body || '',
      page: rel.html_url,
      kind: small ? 'small' : 'full',
      asset: small || (exe ? { name: exe.name, url: exe.browser_download_url, size: exe.size, digest: exe.digest || null } : null),
    };
    return lastInfo;
  } catch (err) {
    return { status: 'error', current, message: String(err && err.message ? err.message : err) };
  }
}

async function download(onProgress) {
  if (!lastInfo || !lastInfo.asset) throw new Error('אין עדכון זמין להורדה');
  const { asset, kind, latest } = lastInfo;
  const pattern = kind === 'small' ? /^[\w.\- ]+\.asar$/i : /^[\w.\- ]+\.exe$/i;
  if (!pattern.test(asset.name)) throw new Error('שם קובץ לא צפוי');

  const { status, buf } = await fetchBytes(asset.url, { onProgress });
  if (status !== 200 || !buf) throw new Error(`HTTP ${status}`);
  if (asset.size && buf.length !== asset.size) throw new Error('ההורדה לא הושלמה');
  if (!checkDigest(buf, asset.digest)) throw new Error('הקובץ שהורד פגום (בדיקת תקינות נכשלה)');

  if (kind === 'small') {
    const dir = codeInfo().updatesDir;
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, asset.name);
    const tmp = `${target}.download`;
    fs.writeFileSync(tmp, buf);
    try { fs.unlinkSync(target); } catch { /* לא קיים */ }
    fs.renameSync(tmp, target);
    const cur = { version: latest, file: asset.name, minShell: asset.minShell, confirmed: false, attempts: 0, installedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(cur, null, 2));
    downloaded = { kind, file: target };
  } else {
    const dir = path.join(app.getPath('temp'), 'machberet-yeda-update');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, asset.name);
    fs.writeFileSync(file, buf);
    downloaded = { kind, file };
  }
  return { ok: true, kind };
}

// מפעיל את העדכון. מחזיר true אם צריך לסגור את התוכנה.
function install() {
  if (!downloaded || !fs.existsSync(downloaded.file)) throw new Error('קובץ העדכון לא נמצא');
  if (downloaded.kind === 'small') {
    app.relaunch();
    return true;
  }
  const child = spawn(downloaded.file, [], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

function releasesPage() {
  return lastInfo?.page || `https://github.com/${APP.repo}/releases/latest`;
}

module.exports = { check, download, install, releasesPage, getSession };
