'use strict';
// בדיקה אוטומטית (בגיטהאב, על ווינדוס) של מנגנון העדכון הקטן מקצה לקצה:
// 1. מדמים "גרסה 99" שפורסמה, עם קובץ קוד קטן וקובץ תיאור.
// 2. מפעילים את התוכנה: היא צריכה לזהות עדכון קטן, להוריד אותו, לבדוק את תקינותו ולשמור אותו.
// 3. מפעילים שוב: התוכנה צריכה לעלות מהקוד המעודכן, לעבור את הבדיקה העצמית ולאשר את העדכון.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const root = path.join(__dirname, '..');
const exe = process.argv[2] || path.join(root, 'dist', 'win-unpacked', 'MachberetYeda.exe');
const work = path.join(process.env.RUNNER_TEMP || require('os').tmpdir(), 'sim-update');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, 'assets'), { recursive: true });
const updatesDir = path.join(work, 'updates');

const app = JSON.parse(fs.readFileSync(path.join(root, 'app', 'app.json'), 'utf8'));
const srcAsar = path.join(root, 'dist', `MachberetYeda-code-${app.version}.asar`);
const fakeVersion = '99.0.0';
const asarName = `MachberetYeda-code-${fakeVersion}.asar`;
fs.copyFileSync(srcAsar, path.join(work, 'assets', asarName));
const asarBuf = fs.readFileSync(path.join(work, 'assets', asarName));
const manifest = { version: fakeVersion, minShell: app.minShell, file: asarName, size: asarBuf.length };
fs.writeFileSync(path.join(work, 'assets', 'code-update.json'), JSON.stringify(manifest));
const url = (f) => pathToFileURL(path.join(work, 'assets', f)).href;
const release = {
  tag_name: `v${fakeVersion}`,
  html_url: 'https://example.invalid/release',
  body: 'simulated',
  assets: [
    { name: 'code-update.json', browser_download_url: url('code-update.json'), size: 100 },
    {
      name: asarName,
      browser_download_url: url(asarName),
      size: asarBuf.length,
      digest: `sha256:${crypto.createHash('sha256').update(asarBuf).digest('hex')}`,
    },
  ],
};
fs.writeFileSync(path.join(work, 'release.json'), JSON.stringify(release));

const env = {
  ...process.env,
  MACHBERET_RELEASE_URL: pathToFileURL(path.join(work, 'release.json')).href,
  MACHBERET_CODE_UPDATES: updatesDir,
};

function run(name, extra) {
  const out = path.join(work, `${name}.json`);
  const r = spawnSync(exe, [`--smoke-test=${out}`, ...extra], { env, timeout: 120000 });
  const result = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  console.log(`--- ${name} (exit ${r.status}) ---`);
  console.log(JSON.stringify(result, null, 2));
  return { status: r.status, result };
}

const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};

// שלב 1: הורדת העדכון הקטן
const a = run('step1-download', ['--smoke-update']);
if (!a.result || !a.result.ok) fail('first run did not pass');
if (a.result.updateCheck.kind !== 'small') fail('update was not detected as small');
if (!a.result.updateDownload || !a.result.updateDownload.ok) fail('small update download failed');
const cur = JSON.parse(fs.readFileSync(path.join(updatesDir, 'current.json'), 'utf8'));
if (cur.version !== fakeVersion || !fs.existsSync(path.join(updatesDir, asarName))) fail('update not stored');

// שלב 2: עלייה מהקוד המעודכן
const b = run('step2-run-updated', []);
if (!b.result || !b.result.ok) fail('updated code did not pass the self test');
if (b.result.codeSource !== 'update' || b.result.version !== fakeVersion) fail('app did not load the small update');
const cur2 = JSON.parse(fs.readFileSync(path.join(updatesDir, 'current.json'), 'utf8'));
if (!cur2.confirmed) fail('update was not confirmed after a good start');

// שלב 3: עדכון פגום – התוכנה חייבת לחזור לבד לקוד המקורי
fs.writeFileSync(path.join(updatesDir, asarName), 'not an asar file');
const broken = { version: '99.0.1', file: asarName, minShell: app.minShell, confirmed: false, attempts: 0 };
fs.writeFileSync(path.join(updatesDir, 'current.json'), JSON.stringify(broken));
const c = run('step3-broken-update', []);
if (!c.result || !c.result.ok) fail('app did not recover from a broken update');
if (c.result.codeSource !== 'bundled') fail('app did not fall back to the bundled code');

console.log('small update simulation: OK');
