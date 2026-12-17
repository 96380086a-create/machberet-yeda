'use strict';
// בדיקת עדכונים מול דף הגרסאות (Releases) של המאגר בגיטהאב,
// הורדת קובץ ההתקנה החדש, בדיקת תקינותו והפעלתו.

const { app, session } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { applyNetFreeTrust } = require('./netfree');
const { compareVersions } = require('./version');

const pkg = require('../package.json');

const REPO = pkg.updateRepo;
const HEADERS = { 'User-Agent': 'machberet-yeda-updater', Accept: 'application/vnd.github+json' };

let ses = null;
let lastInfo = null;
let downloadedFile = null;

function getSession() {
  if (!ses) {
    ses = session.fromPartition('updates', { cache: false });
    applyNetFreeTrust(ses, path.join(__dirname, '..', 'certs'));
  }
  return ses;
}

async function check() {
  const current = app.getVersion();
  try {
    const res = await getSession().fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: HEADERS,
      cache: 'no-store',
    });
    if (res.status === 404) return { status: 'none', current };
    if (!res.ok) return { status: 'error', current, message: `HTTP ${res.status}` };
    const rel = await res.json();
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    const asset = (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
    if (!latest || compareVersions(latest, current) <= 0) return { status: 'latest', current };
    lastInfo = {
      status: 'available',
      current,
      latest,
      notes: rel.body || '',
      page: rel.html_url,
      asset: asset
        ? { name: asset.name, url: asset.browser_download_url, size: asset.size, digest: asset.digest || null }
        : null,
    };
    return lastInfo;
  } catch (err) {
    return { status: 'error', current, message: String(err && err.message ? err.message : err) };
  }
}

async function download(onProgress) {
  if (!lastInfo || !lastInfo.asset) throw new Error('אין עדכון זמין להורדה');
  const { asset } = lastInfo;
  if (!/^[\w.\- ]+\.exe$/i.test(asset.name)) throw new Error('שם קובץ לא צפוי');
  const res = await getSession().fetch(asset.url, {
    headers: { 'User-Agent': HEADERS['User-Agent'], Accept: 'application/octet-stream' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || asset.size || 0;
  const dir = path.join(app.getPath('temp'), 'machberet-yeda-update');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'w');
  let got = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      fs.writeSync(fd, chunk);
      hash.update(chunk);
      got += chunk.length;
      onProgress({ got, total });
    }
  } finally {
    fs.closeSync(fd);
  }
  if (total && got !== total) throw new Error('ההורדה לא הושלמה');
  if (asset.digest && /^sha256:/i.test(asset.digest)) {
    const expected = asset.digest.slice(7).toLowerCase();
    if (hash.digest('hex') !== expected) {
      try { fs.unlinkSync(file); } catch { /* לא חשוב */ }
      throw new Error('הקובץ שהורד פגום (בדיקת תקינות נכשלה)');
    }
  }
  downloadedFile = file;
  return { ok: true };
}

function install() {
  if (!downloadedFile || !fs.existsSync(downloadedFile)) throw new Error('קובץ העדכון לא נמצא');
  const child = spawn(downloadedFile, [], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

function releasesPage() {
  return lastInfo?.page || `https://github.com/${REPO}/releases/latest`;
}

module.exports = { check, download, install, compareVersions, releasesPage };
