'use strict';
// אחסון הנתונים: קובץ JSON אחד לכל המבנה וההערות, קובץ גרסאות נפרד לכל הערה,
// וגיבוי יומי אוטומטי. כל כתיבה נעשית לקובץ זמני ואז מוחלפת, כדי שקובץ לא יישאר חצי כתוב.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const KINDS = {
  category: { list: 'categories', parentKey: null, childKind: 'subcategory' },
  subcategory: { list: 'subcategories', parentKey: 'categoryId', childKind: 'topic' },
  topic: { list: 'topics', parentKey: 'subcategoryId', childKind: null },
};

const MAX_VERSIONS_PER_NOTE = 300;
const BACKUP_FORMAT = 'machberet-yeda-backup';
const BACKUP_FORMAT_VERSION = 1;
const KEEP_SAFETY_COPIES = 10;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const KEEP_BACKUPS = 30;

const EMPTY_DELTA = { ops: [{ insert: '\n' }] };

function newId() {
  return crypto.randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

function todayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function cleanName(name) {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw new Error('השם ריק');
  if (s.length > 200) throw new Error('השם ארוך מדי');
  return s;
}

function writeAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    // לפעמים תוכנת אנטי-וירוס נועלת את הקובץ לרגע; במקרה כזה כותבים ישירות
    fs.writeFileSync(file, data, 'utf8');
    try { fs.unlinkSync(tmp); } catch { /* לא חשוב */ }
  }
}

const SEED = [
  ['תזונה', []],
  ['אורח חיים', []],
  ['תוספי תזונה', [
    ['ויטמינים', ['B12', 'D', 'E', 'ביוטין']],
    ['מינרלים', []],
    ['חומצות שומן', []],
  ]],
  ['מחלות', []],
  ['תסמינים', []],
  ['בדיקות', []],
  ['תרופות', []],
  ['שיטות טיפול', []],
  ['תובנות', []],
];

class Store {
  constructor(dir, { seed = true } = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.versionsDir = path.join(dir, 'versions');
    this.backupsDir = path.join(dir, 'backups');
    this.recoveredFrom = null;
    fs.mkdirSync(this.versionsDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.db = this._load(seed);
    this._dailyBackup();
  }

  // ---------- טעינה ושמירה ----------

  _empty() {
    return { schema: 1, categories: [], subcategories: [], topics: [], notes: [] };
  }

  _normalize(raw) {
    const db = this._empty();
    for (const key of ['categories', 'subcategories', 'topics', 'notes']) {
      if (Array.isArray(raw?.[key])) db[key] = raw[key];
    }
    return db;
  }

  _load(seed) {
    if (fs.existsSync(this.file)) {
      try {
        return this._normalize(JSON.parse(fs.readFileSync(this.file, 'utf8')));
      } catch (err) {
        // הקובץ פגום: שומרים אותו בצד ומשחזרים מהגיבוי האחרון
        fs.copyFileSync(this.file, `${this.file}.damaged-${Date.now()}`);
        const backup = this._latestBackup();
        if (backup) {
          const db = this._normalize(JSON.parse(fs.readFileSync(backup, 'utf8')));
          this.recoveredFrom = backup;
          this.db = db;
          this._write();
          return db;
        }
      }
    }
    const db = this._empty();
    if (seed) this._seedInto(db);
    this.db = db;
    this._write();
    return db;
  }

  _seedInto(db) {
    const t = nowIso();
    for (const [catName, subs] of SEED) {
      const cat = { id: newId(), name: catName, created: t };
      db.categories.push(cat);
      for (const [subName, topics] of subs) {
        const sub = { id: newId(), categoryId: cat.id, name: subName, created: t };
        db.subcategories.push(sub);
        for (const topicName of topics) {
          db.topics.push({ id: newId(), subcategoryId: sub.id, name: topicName, created: t });
        }
      }
    }
  }

  _write() {
    writeAtomic(this.file, JSON.stringify(this.db));
  }

  _latestBackup() {
    const files = this._backupFiles();
    return files.length ? path.join(this.backupsDir, files[files.length - 1]) : null;
  }

  _backupFiles() {
    return fs.readdirSync(this.backupsDir).filter((f) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  }

  _dailyBackup() {
    const target = path.join(this.backupsDir, `db-${todayStamp()}.json`);
    if (!fs.existsSync(target) && fs.existsSync(this.file)) {
      fs.copyFileSync(this.file, target);
    }
    const files = this._backupFiles();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_BACKUPS))) {
      try { fs.unlinkSync(path.join(this.backupsDir, f)); } catch { /* לא חשוב */ }
    }
  }

  // ---------- קריאה ----------

  getState() {
    const { categories, subcategories, topics, notes } = this.db;
    return {
      categories,
      subcategories,
      topics,
      // בלי תוכן מעוצב (delta) כדי שהטעינה תהיה מהירה; הטקסט הפשוט נשלח לצורך חיפוש
      notes: notes.map(({ delta, ...meta }) => meta),
    };
  }

  getNote(id) {
    const note = this.db.notes.find((n) => n.id === id);
    if (!note) throw new Error('ההערה לא נמצאה');
    return note;
  }

  // ---------- נושאים (שלוש דרגות) ----------

  _kind(kind) {
    const k = KINDS[kind];
    if (!k) throw new Error(`סוג לא מוכר: ${kind}`);
    return k;
  }

  _find(kind, id) {
    const item = this.db[this._kind(kind).list].find((x) => x.id === id);
    if (!item) throw new Error('הפריט לא נמצא');
    return item;
  }

  addItem(kind, parentId, name) {
    const k = this._kind(kind);
    const item = { id: newId(), name: cleanName(name), created: nowIso() };
    if (k.parentKey) {
      const parentKind = kind === 'subcategory' ? 'category' : 'subcategory';
      this._find(parentKind, parentId);
      item[k.parentKey] = parentId;
    }
    this.db[k.list].push(item);
    this._write();
    return item;
  }

  renameItem(kind, id, name) {
    const item = this._find(kind, id);
    item.name = cleanName(name);
    this._write();
    return item;
  }

  // הזזה למעלה/למטה בין האחים באותה רשימה
  moveItem(kind, id, direction) {
    const k = this._kind(kind);
    const list = this.db[k.list];
    const item = this._find(kind, id);
    const siblings = list.filter((x) => !k.parentKey || x[k.parentKey] === item[k.parentKey]);
    const pos = siblings.indexOf(item);
    const other = siblings[pos + (direction < 0 ? -1 : 1)];
    if (!other) return false;
    const a = list.indexOf(item);
    const b = list.indexOf(other);
    [list[a], list[b]] = [list[b], list[a]];
    this._write();
    return true;
  }

  // כמה פריטים יימחקו יחד עם הפריט (להצגה לפני מחיקה)
  countDescendants(kind, id) {
    const out = { subcategories: 0, topics: 0, notes: 0 };
    const topicIds = [];
    if (kind === 'category') {
      const subs = this.db.subcategories.filter((s) => s.categoryId === id);
      out.subcategories = subs.length;
      const subIds = new Set(subs.map((s) => s.id));
      for (const t of this.db.topics) if (subIds.has(t.subcategoryId)) topicIds.push(t.id);
    } else if (kind === 'subcategory') {
      for (const t of this.db.topics) if (t.subcategoryId === id) topicIds.push(t.id);
    } else if (kind === 'topic') {
      topicIds.push(id);
    }
    if (kind !== 'topic') out.topics = topicIds.length;
    const ids = new Set(topicIds);
    out.notes = this.db.notes.filter((n) => ids.has(n.topicId)).length;
    return out;
  }

  deleteItem(kind, id) {
    this._find(kind, id);
    let subIds = new Set();
    let topicIds = new Set();
    if (kind === 'category') {
      subIds = new Set(this.db.subcategories.filter((s) => s.categoryId === id).map((s) => s.id));
      this.db.categories = this.db.categories.filter((c) => c.id !== id);
    } else if (kind === 'subcategory') {
      subIds = new Set([id]);
    } else {
      topicIds = new Set([id]);
    }
    if (subIds.size) {
      for (const t of this.db.topics) if (subIds.has(t.subcategoryId)) topicIds.add(t.id);
      this.db.subcategories = this.db.subcategories.filter((s) => !subIds.has(s.id));
    }
    this.db.topics = this.db.topics.filter((t) => !topicIds.has(t.id));
    const removedNotes = this.db.notes.filter((n) => topicIds.has(n.topicId));
    this.db.notes = this.db.notes.filter((n) => !topicIds.has(n.topicId));
    this._write();
    for (const n of removedNotes) this._removeVersions(n.id);
    return true;
  }

  // ---------- הערות ----------

  createNote(topicId) {
    this._find('topic', topicId);
    const t = nowIso();
    const note = {
      id: newId(),
      topicId,
      title: '',
      source: '',
      delta: EMPTY_DELTA,
      text: '',
      created: t,
      updated: t,
    };
    this.db.notes.push(note);
    this._write();
    return note;
  }

  saveNote(patch) {
    const note = this.getNote(patch?.id);
    let changed = false;
    if (typeof patch.title === 'string' && patch.title !== note.title) { note.title = patch.title.slice(0, 500); changed = true; }
    if (typeof patch.source === 'string' && patch.source !== note.source) { note.source = patch.source.slice(0, 2000); changed = true; }
    if (patch.delta && Array.isArray(patch.delta.ops)) { note.delta = patch.delta; changed = true; }
    if (typeof patch.text === 'string' && patch.text !== note.text) { note.text = patch.text; changed = true; }
    if (changed) {
      note.updated = nowIso();
      this._write();
    }
    const { delta, ...meta } = note;
    return meta;
  }

  moveNote(noteId, topicId) {
    const note = this.getNote(noteId);
    this._find('topic', topicId);
    note.topicId = topicId;
    note.updated = nowIso();
    this._write();
    const { delta, ...meta } = note;
    return meta;
  }

  deleteNote(id) {
    this.getNote(id);
    this.db.notes = this.db.notes.filter((n) => n.id !== id);
    this._write();
    this._removeVersions(id);
    return true;
  }

  // ---------- גרסאות קודמות ----------

  _versionsFile(noteId) {
    if (!/^[0-9a-f-]{36}$/i.test(noteId)) throw new Error('מזהה לא תקין');
    return path.join(this.versionsDir, `${noteId}.json`);
  }

  listVersions(noteId) {
    const file = this._versionsFile(noteId);
    if (!fs.existsSync(file)) return [];
    try {
      const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  // שומר את המצב הנוכחי של ההערה כגרסה, אם הוא שונה מהגרסה האחרונה
  snapshot(noteId) {
    const note = this.getNote(noteId);
    const versions = this.listVersions(noteId);
    const last = versions[versions.length - 1];
    const deltaJson = JSON.stringify(note.delta);
    if (last && last.title === note.title && last.source === note.source && JSON.stringify(last.delta) === deltaJson) {
      return { added: false, count: versions.length };
    }
    if (!last && !note.title && !note.source && !note.text.trim()) {
      return { added: false, count: 0 };
    }
    versions.push({
      id: newId(),
      savedAt: nowIso(),
      title: note.title,
      source: note.source,
      delta: note.delta,
      text: note.text,
    });
    while (versions.length > MAX_VERSIONS_PER_NOTE) versions.shift();
    writeAtomic(this._versionsFile(noteId), JSON.stringify(versions));
    return { added: true, count: versions.length };
  }

  // ---------- גיבוי ושחזור ----------

  // כל הנתונים, כולל הגרסאות הקודמות, באובייקט אחד
  exportBackup() {
    const versions = {};
    for (const n of this.db.notes) {
      const v = this.listVersions(n.id);
      if (v.length) versions[n.id] = v;
    }
    return { format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, created: nowIso(), db: this.db, versions };
  }

  exportBackupBuffer() {
    return zlib.gzipSync(Buffer.from(JSON.stringify(this.exportBackup()), 'utf8'));
  }

  static countsOf(db) {
    return {
      categories: db.categories.length,
      subcategories: db.subcategories.length,
      topics: db.topics.length,
      notes: db.notes.length,
    };
  }

  // קורא קובץ גיבוי: קובץ "‎.machberet" (גיבוי מלא) או גיבוי יומי אוטומטי (db-….json)
  static parseBackup(buf) {
    const bad = () => new Error('הקובץ שנבחר אינו קובץ גיבוי של מחברת ידע, או שהוא פגום.');
    let text;
    try {
      const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
      text = (raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw).toString('utf8');
    } catch {
      throw bad();
    }
    let obj;
    try {
      obj = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      throw bad();
    }
    let kind;
    let db;
    let versions = null;
    let created = null;
    if (obj && obj.format === BACKUP_FORMAT) {
      if (Number(obj.formatVersion) > BACKUP_FORMAT_VERSION) {
        throw new Error('הגיבוי נוצר בגרסה חדשה יותר של התוכנה. עדכן את התוכנה ונסה שוב.');
      }
      kind = 'full';
      db = obj.db;
      versions = obj.versions && typeof obj.versions === 'object' ? obj.versions : {};
      created = obj.created || null;
    } else if (obj && Array.isArray(obj.categories) && Array.isArray(obj.notes)) {
      kind = 'daily';
      db = obj;
    } else {
      throw bad();
    }
    const str = (v) => typeof v === 'string';
    const okList = (list, check) => Array.isArray(list) && list.every((x) => x && str(x.id) && check(x));
    const valid = db
      && okList(db.categories, (x) => str(x.name))
      && okList(db.subcategories || [], (x) => str(x.name) && str(x.categoryId))
      && okList(db.topics || [], (x) => str(x.name) && str(x.subcategoryId))
      && okList(db.notes, (x) => str(x.topicId) && x.delta && Array.isArray(x.delta.ops));
    if (!valid) throw bad();
    const clean = {
      schema: 1,
      categories: db.categories,
      subcategories: db.subcategories || [],
      topics: db.topics || [],
      notes: db.notes.map((n) => ({ ...n, title: str(n.title) ? n.title : '', source: str(n.source) ? n.source : '', text: str(n.text) ? n.text : '' })),
    };
    if (versions) {
      for (const [id, arr] of Object.entries(versions)) {
        if (!UUID_RE.test(id) || !Array.isArray(arr)) delete versions[id];
      }
    }
    return { kind, db: clean, versions, created };
  }

  // הגיבויים שהתוכנה שומרת בעצמה: יומיים, ועותקים מלפני טעינת גיבוי
  listAutoBackups() {
    const out = [];
    for (const f of fs.readdirSync(this.backupsDir)) {
      let kind = null;
      if (/^db-\d{4}-\d{2}-\d{2}\.json$/.test(f)) kind = 'daily';
      else if (/^before-restore-.*\.machberet$/.test(f)) kind = 'safety';
      if (!kind) continue;
      try {
        const st = fs.statSync(path.join(this.backupsDir, f));
        out.push({ file: f, kind, date: st.mtime.toISOString(), size: st.size });
      } catch { /* לא חשוב */ }
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  autoBackupPath(file) {
    if (!/^(db-\d{4}-\d{2}-\d{2}\.json|before-restore-[\w-]+\.machberet)$/.test(String(file))) {
      throw new Error('גיבוי לא תקין');
    }
    return path.join(this.backupsDir, file);
  }

  // מחליף את כל הנתונים בגיבוי. קודם שומר עותק של המצב הנוכחי, כדי שאפשר יהיה לחזור.
  importBackup(parsed) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safety = path.join(this.backupsDir, `before-restore-${stamp}.machberet`);
    fs.writeFileSync(safety, this.exportBackupBuffer());
    const safeties = fs.readdirSync(this.backupsDir).filter((f) => /^before-restore-.*\.machberet$/.test(f)).sort();
    for (const f of safeties.slice(0, Math.max(0, safeties.length - KEEP_SAFETY_COPIES))) {
      try { fs.unlinkSync(path.join(this.backupsDir, f)); } catch { /* לא חשוב */ }
    }

    this.db = this._normalize(parsed.db);
    this._write();
    if (parsed.versions) {
      for (const f of fs.readdirSync(this.versionsDir)) {
        if (/\.json$/.test(f)) {
          try { fs.unlinkSync(path.join(this.versionsDir, f)); } catch { /* לא חשוב */ }
        }
      }
      for (const [id, arr] of Object.entries(parsed.versions)) {
        writeAtomic(this._versionsFile(id), JSON.stringify(arr));
      }
    }
    return { ok: true, safety: path.basename(safety), counts: Store.countsOf(this.db) };
  }

  _removeVersions(noteId) {
    try { fs.unlinkSync(this._versionsFile(noteId)); } catch { /* אין גרסאות */ }
  }
}

module.exports = { Store, todayStamp, SEED };
