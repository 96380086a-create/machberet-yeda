'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../app/src/store');
const { compareVersions } = require('../app/src/version');
const { chainTrusted, loadTrustedCAs } = require('../app/src/netfree');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'my-'));

test('seed data matches the sketch', () => {
  const s = new Store(tmp());
  const st = s.getState();
  assert.strictEqual(st.categories.length, 9);
  const sub = st.subcategories.find((x) => x.name === 'ויטמינים');
  assert.deepStrictEqual(st.topics.filter((t) => t.subcategoryId === sub.id).map((t) => t.name), ['B12', 'D', 'E', 'ביוטין']);
});

test('add, rename, move and cascade delete', () => {
  const dir = tmp();
  const s = new Store(dir, { seed: false });
  const c = s.addItem('category', null, '  הלכה  ');
  assert.strictEqual(c.name, 'הלכה');
  const sub = s.addItem('subcategory', c.id, 'שבת');
  const sub2 = s.addItem('subcategory', c.id, 'ברכות');
  const t = s.addItem('topic', sub.id, 'הדלקת נרות');
  const n = s.createNote(t.id);
  s.saveNote({ id: n.id, title: 'כותרת', source: 'מקור', delta: { ops: [{ insert: 'טקסט\n' }] }, text: 'טקסט\n' });
  s.snapshot(n.id);
  s.renameItem('subcategory', sub.id, 'הלכות שבת');
  assert.ok(s.moveItem('subcategory', sub2.id, -1));
  assert.deepStrictEqual(s.getState().subcategories.map((x) => x.name), ['ברכות', 'הלכות שבת']);
  assert.deepStrictEqual(s.countDescendants('category', c.id), { subcategories: 2, topics: 1, notes: 1 });
  assert.throws(() => s.addItem('topic', 'nope', 'x'));
  assert.throws(() => s.addItem('category', null, '   '));
  s.deleteItem('category', c.id);
  const st = s.getState();
  assert.strictEqual(st.subcategories.length + st.topics.length + st.notes.length, 0);
  assert.strictEqual(fs.existsSync(path.join(dir, 'versions', `${n.id}.json`)), false);
  // data survives reopening
  const s2 = new Store(dir, { seed: false });
  assert.strictEqual(s2.getState().categories.length, 0);
});

test('notes: save, versions without duplicates', () => {
  const s = new Store(tmp());
  const topic = s.getState().topics[0];
  const n = s.createNote(topic.id);
  assert.deepStrictEqual(s.snapshot(n.id), { added: false, count: 0 }, 'empty note makes no version');
  s.saveNote({ id: n.id, title: 'א', delta: { ops: [{ insert: 'one\n' }] }, text: 'one\n' });
  assert.strictEqual(s.snapshot(n.id).added, true);
  assert.strictEqual(s.snapshot(n.id).added, false, 'same content is not stored twice');
  s.saveNote({ id: n.id, delta: { ops: [{ insert: 'two\n' }] }, text: 'two\n' });
  s.snapshot(n.id);
  const v = s.listVersions(n.id);
  assert.deepStrictEqual(v.map((x) => x.text), ['one\n', 'two\n']);
  assert.ok(!('delta' in s.getState().notes[0]), 'state is sent without the rich content');
  assert.throws(() => s.listVersions('../../evil'));
});

test('damaged data file is restored from the daily backup', () => {
  const dir = tmp();
  const s = new Store(dir);
  const count = s.getState().categories.length;
  fs.writeFileSync(path.join(dir, 'db.json'), '{ broken');
  const s2 = new Store(dir);
  assert.strictEqual(s2.getState().categories.length, count);
  assert.ok(s2.recoveredFrom);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('db.json.damaged-')));
});

test('version comparison', () => {
  assert.strictEqual(compareVersions('1.10.0', '1.9.3'), 1);
  assert.strictEqual(compareVersions('1.0.0', '1.0.0'), 0);
  assert.strictEqual(compareVersions('v1.0.0'.replace(/^v/, ''), '1.0.1'), -1);
});

test('NetFree-style certificate check verifies signatures, not names', () => {
  const fx = path.join(__dirname, 'fixtures');
  const cas = loadTrustedCAs(fx).filter((c) => c.subject.includes('NetFree'));
  assert.strictEqual(cas.length, 1);
  const leaf = fs.readFileSync(path.join(fx, 'leaf.crt'), 'utf8');
  const leafOther = fs.readFileSync(path.join(fx, 'leaf-other.crt'), 'utf8');
  const caPem = fs.readFileSync(path.join(fx, 'ca.crt'), 'utf8');
  assert.strictEqual(chainTrusted([leaf], 'api.github.com', cas), true);
  assert.strictEqual(chainTrusted([leaf, caPem], 'api.github.com', cas), true);
  assert.strictEqual(chainTrusted([leaf], 'evil.example.com', cas), false, 'wrong host');
  assert.strictEqual(chainTrusted([leafOther, caPem], 'api.github.com', cas), false, 'signed by another CA');
});

test('app.json version matches package.json (release consistency)', () => {
  const pkg = require('../package.json');
  const appJson = require('../app/app.json');
  assert.strictEqual(appJson.version, pkg.version);
  assert.ok(compareVersions(appJson.minShell, appJson.version) <= 0);
});

test('backup file: export, damage, restore with a safety copy', () => {
  const s = new Store(tmp());
  const topic = s.getState().topics[0];
  const n = s.createNote(topic.id);
  s.saveNote({ id: n.id, title: 'לגיבוי', source: 'מקור', delta: { ops: [{ insert: 'תוכן\n' }] }, text: 'תוכן\n' });
  s.snapshot(n.id);
  const before = Store.countsOf(s.db);
  const buf = s.exportBackupBuffer();
  assert.strictEqual(buf[0], 0x1f, 'compressed');

  s.deleteNote(n.id);
  s.deleteItem('category', s.getState().categories[0].id);
  const parsed = Store.parseBackup(buf);
  assert.strictEqual(parsed.kind, 'full');
  assert.deepStrictEqual(Store.countsOf(parsed.db), before);

  const res = s.importBackup(parsed);
  assert.deepStrictEqual(res.counts, before);
  assert.strictEqual(s.getNote(n.id).title, 'לגיבוי');
  assert.strictEqual(s.listVersions(n.id).length, 1, 'previous versions restored');
  const autos = s.listAutoBackups();
  assert.ok(autos.some((a) => a.kind === 'safety' && a.file === res.safety));

  // אפשר לחזור למצב שלפני הטעינה
  const undo = Store.parseBackup(fs.readFileSync(s.autoBackupPath(res.safety)));
  assert.strictEqual(undo.db.notes.length, 0);

  // נתונים נשמרים גם אחרי פתיחה מחדש
  const s2 = new Store(s.dir);
  assert.strictEqual(s2.getNote(n.id).title, 'לגיבוי');
});

test('backup file: daily backups and bad files', () => {
  const s = new Store(tmp());
  const daily = Buffer.from(JSON.stringify(s.db));
  assert.strictEqual(Store.parseBackup(daily).kind, 'daily');
  assert.throws(() => Store.parseBackup(Buffer.from('not a backup')), /אינו קובץ גיבוי/);
  assert.throws(() => Store.parseBackup(Buffer.from('{"categories":[{"id":1}],"notes":[]}')), /אינו קובץ גיבוי/);
  assert.throws(() => Store.parseBackup(Buffer.from(JSON.stringify({ format: 'machberet-yeda-backup', formatVersion: 99, db: s.db }))), /גרסה חדשה/);
  assert.throws(() => s.autoBackupPath('../db.json'));
  assert.throws(() => s.autoBackupPath('db-2026-01-01.json/../../x'));
});
