'use strict';
// בדיקה אמיתית אחרי פרסום גרסה: מתקינים את הגרסה הקודמת (כמו שיש אצל המשתמש),
// ונותנים לה למצוא בגיטהאב את הגרסה שפורסמה עכשיו, להוריד את העדכון הקטן ולעלות ממנו.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawnSync } = require('child_process');

const repo = process.env.GITHUB_REPOSITORY;
const newVersion = process.argv[2];
const work = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'real-update');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};

const releases = JSON.parse(execFileSync('gh', ['release', 'list', '-R', repo, '--limit', '10', '--json', 'tagName,createdAt'], { encoding: 'utf8' }))
  .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const prev = releases.find((r) => r.tagName !== `v${newVersion}`);
if (!prev) fail('no previous release');
console.log(`previous release: ${prev.tagName}, new: v${newVersion}`);

execFileSync('gh', ['release', 'download', prev.tagName, '-R', repo, '-p', 'MachberetYeda-Setup-*.exe', '-D', work], { stdio: 'inherit' });
const setup = fs.readdirSync(work).find((f) => f.endsWith('.exe'));
const inst = spawnSync(path.join(work, setup), ['/S'], { timeout: 300000 });
console.log(`installer exit: ${inst.status}`);
const installed = path.join(process.env.LOCALAPPDATA, 'Programs', 'machberet-yeda', 'MachberetYeda.exe');
if (!fs.existsSync(installed)) fail(`not installed at ${installed}`);

const env = { ...process.env, MACHBERET_CODE_UPDATES: path.join(work, 'updates') };
function run(name, extra) {
  const out = path.join(work, `${name}.json`);
  spawnSync(installed, [`--smoke-test=${out}`, ...extra], { env, timeout: 150000 });
  const result = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  console.log(`--- ${name} ---`);
  console.log(JSON.stringify(result, null, 2));
  return result;
}

// גיטהאב לפעמים מציג את הגרסה החדשה רק אחרי כמה שניות – מנסים שוב עד כמה פעמים
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let a = null;
for (let attempt = 1; attempt <= 6; attempt += 1) {
  a = run(`old-version-downloads-small-update-${attempt}`, ['--smoke-update']);
  if (a && a.updateCheck && a.updateCheck.status === 'available') break;
  console.log('new version not visible yet, waiting 30 seconds');
  sleep(30000);
}
if (!a || !a.ok) fail('old version smoke failed');
if (!a.updateCheck || a.updateCheck.status !== 'available') fail(`update not found: ${JSON.stringify(a && a.updateCheck)}`);
if (a.updateCheck.kind !== 'small') fail('update is not small');
if (!a.updateDownload || !a.updateDownload.ok) fail('download failed');

const b = run('runs-new-version', []);
if (!b || !b.ok) fail('new code smoke failed');
if (b.codeSource !== 'update' || b.version !== newVersion) fail(`expected code ${newVersion} from update, got ${b.codeSource} ${b.version}`);

console.log(`REAL SMALL UPDATE ${prev.tagName} -> v${newVersion}: OK (${a.updateCheck.asset.size} bytes)`);
