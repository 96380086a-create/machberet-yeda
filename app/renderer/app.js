'use strict';
/* global Quill, Highlight */

(() => {
  const api = window.api;

  // ---------- כלי עזר ----------
  const $ = (sel) => document.querySelector(sel);

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- תאריך עברי ----------
  function gematria(n) {
    const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
    const tens = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
    const hundreds = ['', 'ק', 'ר', 'ש', 'ת', 'תק', 'תר', 'תש', 'תת', 'תתק'];
    let s = hundreds[Math.floor(n / 100)] || '';
    const r = n % 100;
    if (r === 15) s += 'טו';
    else if (r === 16) s += 'טז';
    else s += tens[Math.floor(r / 10)] + ones[r % 10];
    return s.length === 1 ? `${s}׳` : `${s.slice(0, -1)}״${s.slice(-1)}`;
  }

  const hebFmt = new Intl.DateTimeFormat('he-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric' });
  function hebrewDate(d) {
    try {
      const parts = hebFmt.formatToParts(d);
      const get = (t) => (parts.find((p) => p.type === t) || {}).value;
      const day = parseInt(get('day'), 10);
      const year = parseInt(get('year'), 10);
      const month = get('month');
      if (!day || !year || !month) return '';
      return `${gematria(day)} ב${month} ${gematria(year % 1000)}`;
    } catch {
      return '';
    }
  }
  const civilFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric' });
  const timeFmt = new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit' });
  function fullDate(iso) {
    const d = new Date(iso);
    return `${hebrewDate(d)} (${civilFmt.format(d)}, ${timeFmt.format(d)})`;
  }
  function shortDate(iso) {
    const d = new Date(iso);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return `היום ${timeFmt.format(d)}`;
    return hebrewDate(d) || civilFmt.format(d);
  }

  // ---------- נרמול לחיפוש: בלי ניקוד וטעמים, בלי הבדל בין אותיות גדולות לקטנות ----------
  const STRIP = /[\u0591-\u05C7]/;
  function norm(str) {
    const s = String(str || '');
    let out = '';
    const map = [];
    for (let i = 0; i < s.length; i += 1) {
      let ch = s[i];
      if (STRIP.test(ch)) continue;
      if (ch === '״' || ch === '“' || ch === '”' || ch === '„') ch = '"';
      else if (ch === '׳' || ch === '‘' || ch === '’') ch = "'";
      else if (ch === '־') ch = '-';
      const low = ch.toLowerCase();
      for (let j = 0; j < low.length; j += 1) {
        out += low[j];
        map.push(i);
      }
    }
    return { out, map };
  }

  function findRanges(str, words) {
    const { out, map } = norm(str);
    const ranges = [];
    for (const w of words) {
      let i = out.indexOf(w);
      while (i !== -1) {
        ranges.push([map[i], map[i + w.length - 1] + 1]);
        i = out.indexOf(w, i + w.length);
      }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([...r]);
    }
    return merged;
  }

  function markHtml(str, words) {
    const s = String(str || '');
    const ranges = findRanges(s, words);
    let html = '';
    let pos = 0;
    for (const [a, b] of ranges) {
      html += esc(s.slice(pos, a)) + '<mark>' + esc(s.slice(a, b)) + '</mark>';
      pos = b;
    }
    return html + esc(s.slice(pos));
  }

  function snippet(text, words, radius = 90) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    const ranges = findRanges(s, words);
    if (!ranges.length) return s.length > 200 ? `${s.slice(0, 200)}…` : s;
    const [start, end] = ranges[0];
    let a = Math.max(0, start - radius);
    let b = Math.min(s.length, end + radius * 1.6);
    if (a > 0) {
      const sp = s.indexOf(' ', a);
      if (sp !== -1 && sp < start) a = sp + 1;
    }
    if (b < s.length) {
      const sp = s.lastIndexOf(' ', b);
      if (sp > end) b = sp;
    }
    return (a > 0 ? '…' : '') + s.slice(a, b) + (b < s.length ? '…' : '');
  }

  // ---------- מצב התוכנה ----------
  const KIND = {
    category: { list: 'categories', parentKey: null, parentKind: null, label: 'נושא ראשי', def: 'הנושא הראשי', newLabel: 'נושא ראשי חדש' },
    subcategory: { list: 'subcategories', parentKey: 'categoryId', parentKind: 'category', label: 'ערך', def: 'הערך', newLabel: 'ערך חדש' },
    topic: { list: 'topics', parentKey: 'subcategoryId', parentKind: 'subcategory', label: 'ערך משנה', def: 'ערך המשנה', newLabel: 'ערך משנה חדש' },
  };
  const KIND_ORDER = ['category', 'subcategory', 'topic'];

  const S = {
    data: { categories: [], subcategories: [], topics: [], notes: [] },
    sel: { category: null, subcategory: null, topic: null, note: null },
    counts: { category: new Map(), subcategory: new Map(), topic: new Map() },
    current: null,
    view: 'normal', // normal | note | results
    loading: false,
    dirty: false,
    dirtySinceSnapshot: false,
    saveTimer: null,
    search: { q: '', words: [], active: false },
    hayCache: new Map(),
    info: {},
  };

  let quill = null;
  let saveChain = Promise.resolve();

  const byId = (kind, id) => S.data[KIND[kind].list].find((x) => x.id === id) || null;
  const noteMeta = (id) => S.data.notes.find((n) => n.id === id) || null;

  function itemsOf(kind) {
    const k = KIND[kind];
    const all = S.data[k.list];
    if (!k.parentKey) return all;
    const parentId = S.sel[k.parentKind];
    return parentId ? all.filter((x) => x[k.parentKey] === parentId) : [];
  }

  function pathOfTopic(topicId) {
    const topic = byId('topic', topicId);
    const sub = topic && byId('subcategory', topic.subcategoryId);
    const cat = sub && byId('category', sub.categoryId);
    return { cat, sub, topic };
  }

  function recount() {
    const byTopic = new Map();
    for (const n of S.data.notes) byTopic.set(n.topicId, (byTopic.get(n.topicId) || 0) + 1);
    const bySub = new Map();
    for (const t of S.data.topics) bySub.set(t.subcategoryId, (bySub.get(t.subcategoryId) || 0) + (byTopic.get(t.id) || 0));
    const byCat = new Map();
    for (const s of S.data.subcategories) byCat.set(s.categoryId, (byCat.get(s.categoryId) || 0) + (bySub.get(s.id) || 0));
    S.counts = { category: byCat, subcategory: bySub, topic: byTopic };
  }

  function validateSelection() {
    const s = S.sel;
    if (s.category && !byId('category', s.category)) s.category = null;
    const sub = s.subcategory && byId('subcategory', s.subcategory);
    if (!sub || sub.categoryId !== s.category) s.subcategory = null;
    const topic = s.topic && byId('topic', s.topic);
    if (!topic || topic.subcategoryId !== s.subcategory) s.topic = null;
    const note = s.note && noteMeta(s.note);
    if (!note || note.topicId !== s.topic) s.note = null;
  }

  function persistSelection() {
    try {
      localStorage.setItem('machberet.sel', JSON.stringify(S.sel));
    } catch {
      /* לא חשוב */
    }
  }

  async function reloadData() {
    S.data = await api.getState();
    S.hayCache.clear();
    recount();
    validateSelection();
  }

  // ---------- ציור הרשימות ----------
  function renderList(kind) {
    const ul = $(`#list-${kind}`);
    const items = itemsOf(kind);
    const counts = S.counts[kind];
    ul.replaceChildren(
      ...items.map((item) => {
        const n = counts.get(item.id) || 0;
        const li = h(
          'li',
          { class: `item${S.sel[kind] === item.id ? ' selected' : ''}`, title: item.name, dataset: { id: item.id } },
          h('span', { class: 'name' }, item.name),
          n ? h('span', { class: 'count', title: n === 1 ? 'הערה אחת' : `${n} הערות` }, String(n)) : null,
          h('button', {
            class: 'more',
            title: 'אפשרויות',
            onclick: (e) => {
              e.stopPropagation();
              showItemMenu(kind, item, e);
            },
          }, '⋮'),
        );
        li.addEventListener('click', () => select(kind, item.id));
        li.addEventListener('dblclick', () => renameItem(kind, item));
        li.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showItemMenu(kind, item, e);
        });
        return li;
      }),
    );

    if (kind === 'category') return;
    const parentKind = KIND[kind].parentKind;
    const parent = S.sel[parentKind] && byId(parentKind, S.sel[parentKind]);
    $(`#parent-${kind}`).textContent = parent ? `בתוך: ${parent.name}` : '';
    document.querySelector(`[data-add="${kind}"]`).disabled = !parent;
    const empty = $(`#empty-${kind}`);
    if (!parent) {
      empty.textContent = kind === 'subcategory' ? 'בחר נושא ראשי מהרשימה מימין.' : 'בחר ערך.';
      empty.hidden = false;
    } else if (!items.length) {
      empty.textContent = `אין עדיין ${kind === 'subcategory' ? 'ערכים' : 'ערכי משנה'} כאן. לחץ על + כדי להוסיף.`;
      empty.hidden = false;
    } else {
      empty.hidden = true;
    }
  }

  function notesOfTopic(topicId) {
    return S.data.notes
      .filter((n) => n.topicId === topicId)
      .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  function renderNotesList() {
    const ul = $('#list-notes');
    const topic = S.sel.topic && byId('topic', S.sel.topic);
    $('#btn-new-note').disabled = !topic;
    $('#parent-notes').textContent = topic ? `בתוך: ${topic.name}` : '';
    const empty = $('#empty-notes');
    if (!topic) {
      ul.replaceChildren();
      empty.textContent = 'בחר ערך משנה כדי לראות את ההערות שלו.';
      empty.hidden = false;
      return;
    }
    const notes = notesOfTopic(topic.id);
    empty.hidden = notes.length > 0;
    empty.textContent = 'אין עדיין הערות בערך המשנה הזה.';
    ul.replaceChildren(
      ...notes.map((n) => {
        const meta = [n.source, shortDate(n.updated)].filter(Boolean).join(' · ');
        const li = h(
          'li',
          { class: `item note-item${S.sel.note === n.id ? ' selected' : ''}`, dataset: { id: n.id } },
          h('div', { class: `note-title${n.title.trim() ? '' : ' untitled'}` }, n.title.trim() || 'ללא כותרת'),
          h('div', { class: 'note-meta' }, meta),
        );
        li.addEventListener('click', () => openNote(n.id));
        li.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          showMenu(e, [{ label: 'מחיקת ההערה', danger: true, action: () => deleteNote(n.id) }]);
        });
        return li;
      }),
    );
  }

  function renderBreadcrumb() {
    const bc = $('#breadcrumb');
    if (!S.current) return bc.replaceChildren();
    const { cat, sub, topic } = pathOfTopic(S.current.topicId);
    const parts = [cat, sub, topic].filter(Boolean).map((x) => x.name);
    const nodes = [];
    parts.forEach((p, i) => {
      if (i) nodes.push(h('span', { class: 'sep' }, '‹'));
      nodes.push(h('span', { class: 'crumb' }, p));
    });
    bc.replaceChildren(...nodes);
  }

  function renderMeta() {
    if (!S.current) return;
    $('#note-meta').innerHTML =
      `<div><b>נכתבה:</b> ${esc(fullDate(S.current.created))}</div>` +
      `<div><b>עודכנה:</b> ${esc(fullDate(S.current.updated))}</div>`;
  }

  function renderPlaceholder() {
    const ph = $('#placeholder');
    const topic = S.sel.topic && byId('topic', S.sel.topic);
    let icon = '📚';
    let title = 'ברוכים הבאים למחברת הידע';
    let text = 'בחר נושא ראשי מימין, אחר כך ערך וערך משנה – ושם תוכל לרשום הערות על מה שקראת ושמעת.';
    let button = null;
    if (topic) {
      const count = notesOfTopic(topic.id).length;
      icon = '📝';
      title = topic.name;
      text = count
        ? 'בחר הערה מהרשימה למעלה, או צור הערה חדשה.'
        : 'אין עדיין הערות בערך המשנה הזה. זה הזמן לרשום את הראשונה.';
      button = h('button', { class: 'primary-btn', onclick: () => newNote() }, '+ הערה חדשה');
    } else if (S.sel.subcategory) {
      text = 'בחר ערך משנה מהרשימה למעלה, או הוסף ערך משנה חדש בלחיצה על +.';
    } else if (S.sel.category) {
      text = 'בחר ערך מהרשימה למעלה, או הוסף ערך חדש בלחיצה על +.';
    }
    ph.replaceChildren(
      h('div', { class: 'ph-icon' }, icon),
      h('div', { class: 'ph-title' }, title),
      h('div', { class: 'ph-text' }, text),
      button,
    );
  }

  function renderWorkspace() {
    const showResults = S.view === 'results' && S.search.active;
    const showNote = !showResults && Boolean(S.current);
    $('#results').hidden = !showResults;
    $('#note-view').hidden = !showNote;
    $('#placeholder').hidden = showResults || showNote;
    if (!showResults && !showNote) renderPlaceholder();
    const back = S.search.active && !showResults;
    $('#back-bar').hidden = !back;
    if (back) $('#back-bar-text').textContent = `חיפוש: "${S.search.q.trim()}"`;
    if (showNote) renderBreadcrumb();
  }

  function renderAll() {
    recount();
    for (const kind of KIND_ORDER) renderList(kind);
    renderNotesList();
    renderWorkspace();
    renderTitle();
  }

  // ---------- בחירה וניווט ----------
  async function select(kind, id) {
    const s = S.sel;
    if (s[kind] !== id) {
      await closeNote();
      if (kind === 'category') {
        S.sel = { category: id, subcategory: null, topic: null, note: null };
      } else if (kind === 'subcategory') {
        s.subcategory = id;
        s.topic = null;
        s.note = null;
      } else {
        s.topic = id;
        s.note = null;
      }
    }
    if (S.view === 'results') S.view = 'normal';
    persistSelection();
    renderAll();
  }

  function selectPathOf(topicId) {
    const { cat, sub, topic } = pathOfTopic(topicId);
    S.sel.category = cat ? cat.id : null;
    S.sel.subcategory = sub ? sub.id : null;
    S.sel.topic = topic ? topic.id : null;
  }

  // ---------- עורך ----------
  const HIGHLIGHTS = { '#fff2a8': 'מרקר צהוב', '#c9efd3': 'מרקר ירוק', '#ffd3e2': 'מרקר ורוד' };
  const EDITOR_FORMATS = [
    'header', 'bold', 'italic', 'underline', 'strike', 'color', 'background', 'list', 'blockquote', 'link',
    'align', 'divider', 'table', 'table-row', 'table-body', 'table-container',
  ];

  function registerFormats() {
    const Parchment = Quill.import('parchment');
    const Align = new Parchment.ClassAttributor('align', 'ql-align', {
      scope: Parchment.Scope.BLOCK,
      whitelist: ['left', 'center', 'right', 'justify'],
    });
    Quill.register({ 'attributors/class/align': Align, 'formats/align': Align }, true);

    const BlockEmbed = Quill.import('blots/block/embed');
    class Divider extends BlockEmbed {}
    Divider.blotName = 'divider';
    Divider.tagName = 'hr';
    Quill.register(Divider, true);

    const icons = Quill.import('ui/icons');
    const orig = icons.align;
    icons.align = { '': orig.right, center: orig.center, left: orig[''], justify: orig.justify };
    icons.divider = '<svg viewBox="0 0 18 18"><line class="ql-stroke" x1="2" x2="16" y1="9" y2="9"></line><line class="ql-stroke ql-thin" x1="5" x2="13" y1="4" y2="4"></line><line class="ql-stroke ql-thin" x1="5" x2="13" y1="14" y2="14"></line></svg>';
    icons.table = '<svg viewBox="0 0 18 18"><rect class="ql-stroke" x="2.5" y="3.5" width="13" height="11" rx="1"></rect><line class="ql-stroke" x1="2.5" x2="15.5" y1="7.3" y2="7.3"></line><line class="ql-stroke ql-thin" x1="2.5" x2="15.5" y1="11" y2="11"></line><line class="ql-stroke ql-thin" x1="6.8" x2="6.8" y1="3.5" y2="14.5"></line><line class="ql-stroke ql-thin" x1="11.2" x2="11.2" y1="3.5" y2="14.5"></line></svg>';
  }

  function initEditor() {
    registerFormats();
    quill = new Quill('#editor', {
      theme: 'snow',
      placeholder: 'כתוב כאן את מה שלמדת…',
      formats: EDITOR_FORMATS,
      modules: {
        table: true,
        toolbar: {
          container: [
            [{ header: [1, 2, 3, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ color: [] }, { background: [false, ...Object.keys(HIGHLIGHTS)] }],
            [{ align: '' }, { align: 'center' }, { align: 'left' }, { align: 'justify' }],
            [{ list: 'ordered' }, { list: 'bullet' }, { list: 'check' }],
            ['table', 'divider', 'blockquote', 'link'],
            ['clean'],
          ],
          handlers: {
            table: () => showTablePicker(),
            divider: () => insertDivider(),
          },
        },
        history: { delay: 800, maxStack: 300, userOnly: true },
      },
    });

    // בהדבקה מאתרים – בלי הצבעים של האתר, כדי שהטקסט יישאר נקי וקריא
    quill.clipboard.addMatcher(Node.ELEMENT_NODE, (node, delta) => {
      for (const op of delta.ops) {
        if (op.attributes) {
          delete op.attributes.color;
          delete op.attributes.background;
          if (!Object.keys(op.attributes).length) delete op.attributes;
        }
      }
      return delta;
    });

    const tips = {
      '.ql-bold': 'מודגש (Ctrl+B)',
      '.ql-italic': 'נטוי (Ctrl+I)',
      '.ql-underline': 'קו תחתון (Ctrl+U)',
      '.ql-strike': 'קו חוצה',
      '.ql-blockquote': 'ציטוט',
      '.ql-link': 'קישור',
      '.ql-clean': 'ניקוי עיצוב',
      '.ql-list[value="ordered"]': 'רשימה ממוספרת',
      '.ql-list[value="bullet"]': 'רשימת תבליטים',
      '.ql-list[value="check"]': 'רשימת סימון',
      '.ql-align[value=""]': 'יישור לימין',
      '.ql-align[value="center"]': 'יישור למרכז',
      '.ql-align[value="left"]': 'יישור לשמאל',
      '.ql-align[value="justify"]': 'יישור לשני הצדדים',
      '.ql-table': 'הוספת טבלה',
      '.ql-divider': 'קו מפריד',
      '.ql-header': 'גודל כותרת',
      '.ql-color': 'צבע טקסט',
      '.ql-background': 'מרקר',
    };
    const toolbar = quill.getModule('toolbar').container;
    for (const [sel, tip] of Object.entries(tips)) {
      toolbar.querySelectorAll(sel).forEach((n) => n.setAttribute('title', tip));
    }
    toolbar.querySelectorAll('.ql-background .ql-picker-item').forEach((n) => {
      n.setAttribute('title', HIGHLIGHTS[n.dataset.value] || 'בלי מרקר');
    });

    quill.root.addEventListener('contextmenu', (e) => {
      const td = e.target.closest && e.target.closest('td');
      if (!td || !quill.root.contains(td)) return;
      e.preventDefault();
      showTableMenu(td, e);
    });

    quill.on('text-change', (_d, _o, source) => {
      if (source !== 'user' || S.loading) return;
      clearEditorHighlights();
      scheduleSave();
    });
    $('#note-title').addEventListener('input', () => {
      scheduleSave();
      renderTitle();
    });
    $('#note-source').addEventListener('input', () => scheduleSave());
  }

  // ---------- טבלה וקו מפריד ----------
  // מכין שורה ריקה במקום הסמן, כדי שטבלה או קו לא "יבלעו" טקסט קיים
  function emptyLineAtCursor() {
    const range = quill.getSelection(true);
    const [line] = quill.getLine(range.index);
    if (!line || line.length() <= 1) return range.index;
    if (line.statics.blotName === 'table') return null;
    const lineEnd = quill.getIndex(line) + line.length() - 1;
    quill.insertText(lineEnd + 1, '\n', 'user');
    return lineEnd + 1;
  }

  function insertTable(rows, cols) {
    const index = emptyLineAtCursor();
    if (index === null) return toast('אי אפשר להוסיף טבלה בתוך טבלה');
    quill.setSelection(index, 0, 'silent');
    quill.getModule('table').insertTable(rows, cols);
    quill.setSelection(index, 0, 'user');
    scheduleSave();
    return undefined;
  }

  function insertDivider() {
    const index = emptyLineAtCursor();
    if (index === null) return;
    quill.insertEmbed(index, 'divider', true, 'user');
    quill.setSelection(index + 1, 0, 'user');
  }

  let tablePicker = null;
  function closeTablePicker() {
    if (tablePicker) tablePicker.remove();
    tablePicker = null;
  }

  function showTablePicker() {
    if (tablePicker) return closeTablePicker();
    const MAX_R = 8;
    const MAX_C = 6;
    const btn = quill.getModule('toolbar').container.querySelector('.ql-table');
    const wrap = btn.closest('.editor-wrap');
    const label = h('div', { class: 'tp-label' }, 'בחר את גודל הטבלה');
    const sub = h('div', { class: 'tp-sub' }, 'השורה הראשונה תהיה שורת כותרת');
    const grid = h('div', { class: 'tp-grid', style: `grid-template-columns: repeat(${MAX_C}, 22px)` });
    const cells = [];
    const mark = (r, c) => {
      for (const cell of cells) cell.el.classList.toggle('on', cell.r <= r && cell.c <= c);
      label.textContent = r && c ? `${c} עמודות × ${r} שורות` : 'בחר את גודל הטבלה';
    };
    for (let r = 1; r <= MAX_R; r += 1) {
      for (let c = 1; c <= MAX_C; c += 1) {
        const el = h('div', { class: `tp-cell${r === 1 ? ' head' : ''}` });
        el.addEventListener('mouseenter', () => mark(r, c));
        el.addEventListener('mousedown', (e) => {
          e.preventDefault();
          closeTablePicker();
          insertTable(r, c);
        });
        cells.push({ r, c, el });
        grid.append(el);
      }
    }
    tablePicker = h('div', { class: 'table-picker' }, label, grid, sub);
    const b = btn.getBoundingClientRect();
    const w = wrap.getBoundingClientRect();
    tablePicker.style.top = `${b.bottom - w.top + 6}px`;
    wrap.append(tablePicker);
    const pw = tablePicker.getBoundingClientRect().width;
    const right = Math.min(Math.max(8, w.right - b.right - pw / 2 + b.width / 2), w.width - pw - 8);
    tablePicker.style.right = `${Math.max(8, right)}px`;
    mark(4, 3);
    return undefined;
  }

  function showTableMenu(td, e) {
    const blot = Quill.find(td);
    if (!blot) return;
    const sel = quill.getSelection();
    const start = quill.getIndex(blot);
    if (!sel || sel.index < start || sel.index > start + blot.length()) quill.setSelection(start, 0, 'silent');
    const table = quill.getModule('table');
    const act = (fn) => () => {
      fn();
      scheduleSave();
    };
    showMenu(e, [
      { label: 'הוספת שורה למעלה', action: act(() => table.insertRowAbove()) },
      { label: 'הוספת שורה למטה', action: act(() => table.insertRowBelow()) },
      { label: 'הוספת עמודה מימין', action: act(() => table.insertColumnLeft()) },
      { label: 'הוספת עמודה משמאל', action: act(() => table.insertColumnRight()) },
      { sep: true },
      { label: 'מחיקת השורה', danger: true, action: act(() => table.deleteRow()) },
      { label: 'מחיקת העמודה', danger: true, action: act(() => table.deleteColumn()) },
      { label: 'מחיקת הטבלה', danger: true, action: act(() => table.deleteTable()) },
      { sep: true },
      { label: 'גזור', action: () => api.editCommand('cut') },
      { label: 'העתק', action: () => api.editCommand('copy') },
      { label: 'הדבק', action: () => api.editCommand('paste') },
    ]);
  }

  function setStatus(kind, err) {
    const el = $('#save-status');
    el.className = `save-status ${kind}`;
    if (kind === 'pending') el.textContent = 'שומר…';
    else if (kind === 'saved') el.textContent = `✓ נשמר אוטומטית ${timeFmt.format(new Date())}`;
    else if (kind === 'error') el.textContent = `שגיאה בשמירה – מנסה שוב… ${err ? `(${err.message || err})` : ''}`;
    else el.textContent = '';
  }

  function scheduleSave() {
    if (S.loading || !S.current) return;
    S.dirty = true;
    S.dirtySinceSnapshot = true;
    setStatus('pending');
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(() => saveNow(), 700);
  }

  function saveNow() {
    clearTimeout(S.saveTimer);
    saveChain = saveChain.then(async () => {
      if (!S.current || !S.dirty) return;
      const patch = {
        id: S.current.id,
        title: $('#note-title').value,
        source: $('#note-source').value,
        delta: { ops: quill.getContents().ops },
        text: quill.getText(),
      };
      S.dirty = false;
      try {
        const meta = await api.saveNote(patch);
        if (S.current && S.current.id === patch.id) {
          Object.assign(S.current, patch, meta);
          renderMeta();
          setStatus('saved');
        }
        const idx = S.data.notes.findIndex((n) => n.id === meta.id);
        if (idx !== -1) S.data.notes[idx] = meta;
        S.hayCache.delete(meta.id);
        renderNotesList();
      } catch (err) {
        S.dirty = true;
        setStatus('error', err);
        clearTimeout(S.saveTimer);
        S.saveTimer = setTimeout(() => saveNow(), 3000);
      }
    });
    return saveChain;
  }

  // שומר ושומר גרסה (אם היו שינויים מאז הגרסה האחרונה)
  async function flushNote() {
    await saveNow();
    if (S.current && S.dirtySinceSnapshot) {
      try {
        await api.snapshot(S.current.id);
        S.dirtySinceSnapshot = false;
      } catch {
        /* ננסה בפעם הבאה */
      }
    }
  }

  async function closeNote() {
    if (!S.current) return;
    await flushNote();
    S.current = null;
    S.sel.note = null;
    clearEditorHighlights();
  }

  async function openNote(id, { words } = {}) {
    if (S.current && S.current.id === id) {
      if (S.view === 'results') S.view = 'note';
      renderAll();
      if (words && words.length) highlightInEditor(words);
      return;
    }
    await closeNote();
    const note = await api.getNote(id);
    S.current = note;
    selectPathOf(note.topicId);
    S.sel.note = id;
    S.view = 'note';
    S.loading = true;
    quill.setContents(note.delta, 'silent');
    quill.history.clear();
    $('#note-title').value = note.title;
    $('#note-source').value = note.source;
    S.loading = false;
    S.dirty = false;
    S.dirtySinceSnapshot = false;
    setStatus('');
    persistSelection();
    renderAll();
    renderMeta();
    quill.root.scrollTop = 0;
    if (words && words.length) requestAnimationFrame(() => highlightInEditor(words));
    else clearEditorHighlights();
  }

  async function newNote() {
    if (!S.sel.topic) return;
    const note = await api.createNote(S.sel.topic);
    const { delta, ...meta } = note;
    S.data.notes.push(meta);
    await openNote(note.id);
    $('#note-title').focus();
  }

  async function deleteNote(id) {
    const meta = noteMeta(id);
    if (!meta) return;
    const ok = await ui.confirm({
      title: 'מחיקת הערה',
      message: `למחוק את ההערה "${meta.title.trim() || 'ללא כותרת'}"?\n\nגם הגרסאות הקודמות שלה יימחקו.`,
      okText: 'מחק',
      danger: true,
    });
    if (!ok) return;
    if (S.current && S.current.id === id) {
      clearTimeout(S.saveTimer);
      S.dirty = false;
      S.dirtySinceSnapshot = false;
      S.current = null;
      S.sel.note = null;
    }
    await api.deleteNote(id);
    await reloadData();
    persistSelection();
    if (S.search.active) runSearch(true);
    renderAll();
    toast('ההערה נמחקה');
  }

  // ---------- הדגשת מילות החיפוש בתוך העורך ----------
  function clearEditorHighlights() {
    if (window.CSS && CSS.highlights) CSS.highlights.delete('search-hit');
  }

  function highlightInEditor(words) {
    if (!(window.CSS && CSS.highlights && typeof Highlight === 'function')) return;
    const ranges = [];
    const walker = document.createTreeWalker(quill.root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      for (const [a, b] of findRanges(node.data, words)) {
        const r = new Range();
        r.setStart(node, a);
        r.setEnd(node, b);
        ranges.push(r);
      }
      node = walker.nextNode();
    }
    if (!ranges.length) return clearEditorHighlights();
    CSS.highlights.set('search-hit', new Highlight(...ranges));
    const first = ranges[0].startContainer.parentElement;
    if (first) first.scrollIntoView({ block: 'center' });
  }

  // ---------- חיפוש ----------
  function hayOf(n) {
    const c = S.hayCache.get(n.id);
    if (c && c.updated === n.updated) return c.hay;
    const hay = norm(`${n.title}\n${n.source}\n${n.text}`).out;
    S.hayCache.set(n.id, { updated: n.updated, hay });
    return hay;
  }

  function doSearch(words) {
    const items = [];
    for (const kind of KIND_ORDER) {
      for (const item of S.data[KIND[kind].list]) {
        const hay = norm(item.name).out;
        if (words.every((w) => hay.includes(w))) items.push({ kind, item });
      }
    }
    const notes = S.data.notes.filter((n) => {
      const hay = hayOf(n);
      return words.every((w) => hay.includes(w));
    });
    notes.sort((a, b) => {
      const ta = words.some((w) => norm(a.title).out.includes(w)) ? 0 : 1;
      const tb = words.some((w) => norm(b.title).out.includes(w)) ? 0 : 1;
      return ta - tb || String(b.updated).localeCompare(String(a.updated));
    });
    return { items, notes };
  }

  function pathText(kind, item) {
    if (kind === 'category') return '';
    if (kind === 'subcategory') return (byId('category', item.categoryId) || {}).name || '';
    const sub = byId('subcategory', item.subcategoryId);
    const cat = sub && byId('category', sub.categoryId);
    return [cat && cat.name, sub && sub.name].filter(Boolean).join(' ← ');
  }

  function renderResults() {
    const { q, words } = S.search;
    const { items, notes } = S.search.results;
    const box = $('#results');
    const total = items.length + notes.length;
    const nodes = [
      h('div', { class: 'results-head', html: `${total === 1 ? 'נמצאה תוצאה אחת' : total ? `נמצאו ${total} תוצאות` : 'לא נמצאו תוצאות'} עבור <span class="q">"${esc(q.trim())}"</span>` }),
    ];
    if (items.length) {
      nodes.push(h('h3', {}, 'נושאים וערכים'));
      for (const { kind, item } of items) {
        const p = pathText(kind, item);
        nodes.push(
          h(
            'div',
            { class: 'result', onclick: () => goToItem(kind, item) },
            h('div', { class: 'r-title' }, h('span', { class: 'r-kind' }, KIND[kind].label), h('span', { html: markHtml(item.name, words) })),
            p ? h('div', { class: 'r-path' }, p) : null,
          ),
        );
      }
    }
    if (notes.length) {
      nodes.push(h('h3', {}, 'הערות'));
      for (const n of notes) {
        const { cat, sub, topic } = pathOfTopic(n.topicId);
        const p = [cat, sub, topic].filter(Boolean).map((x) => x.name).join(' ← ');
        const sourceHit = n.source && findRanges(n.source, words).length;
        nodes.push(
          h(
            'div',
            { class: 'result', onclick: () => openFromSearch(n) },
            h('div', { class: 'r-title', html: n.title.trim() ? markHtml(n.title, words) : '<span style="color:#8a969a;font-weight:400">ללא כותרת</span>' }),
            h('div', { class: 'r-path' }, `${p} · ${shortDate(n.updated)}`),
            n.text.trim() ? h('div', { class: 'r-snippet', html: markHtml(snippet(n.text, words), words) }) : null,
            sourceHit ? h('div', { class: 'r-source', html: `מקור: ${markHtml(n.source, words)}` }) : null,
          ),
        );
      }
    }
    if (!total) nodes.push(h('div', { class: 'no-results' }, 'נסה מילה אחרת או חלק ממילה.'));
    box.replaceChildren(...nodes);
    box.scrollTop = 0;
  }

  function runSearch(keepView) {
    const q = $('#search-input').value;
    $('#search-clear').hidden = !q;
    const words = norm(q).out.split(/\s+/).filter(Boolean);
    if (q.trim().length < 2 || !words.length) {
      S.search = { q: '', words: [], active: false };
      if (S.view === 'results') S.view = S.current ? 'note' : 'normal';
      clearEditorHighlights();
      renderWorkspace();
      return;
    }
    S.search = { q, words, active: true, results: doSearch(words) };
    if (!keepView) S.view = 'results';
    renderResults();
    renderWorkspace();
  }

  async function goToItem(kind, item) {
    await closeNote();
    if (kind === 'category') S.sel = { category: item.id, subcategory: null, topic: null, note: null };
    if (kind === 'subcategory') S.sel = { category: item.categoryId, subcategory: item.id, topic: null, note: null };
    if (kind === 'topic') {
      selectPathOf(item.id);
      S.sel.note = null;
    }
    S.view = 'normal';
    persistSelection();
    renderAll();
  }

  async function openFromSearch(n) {
    await openNote(n.id, { words: S.search.words });
  }

  function clearSearch() {
    $('#search-input').value = '';
    runSearch();
  }

  // ---------- פעולות על נושאים ----------
  async function addItem(kind) {
    const k = KIND[kind];
    const parentId = k.parentKind ? S.sel[k.parentKind] : null;
    if (k.parentKind && !parentId) return;
    const parent = parentId ? byId(k.parentKind, parentId) : null;
    const name = await ui.prompt({
      title: k.newLabel,
      label: parent ? `שם ${k.def} בתוך "${parent.name}"` : 'שם הנושא הראשי',
      okText: 'הוסף',
    });
    if (!name) return;
    try {
      const item = await api.addItem(kind, parentId, name);
      await reloadData();
      await select(kind, item.id);
    } catch (err) {
      ui.alert({ title: 'לא ניתן להוסיף', message: errText(err) });
    }
  }

  async function renameItem(kind, item) {
    const name = await ui.prompt({ title: `שינוי שם ${KIND[kind].def}`, label: 'שם חדש', value: item.name, okText: 'שמור' });
    if (!name || name === item.name) return;
    try {
      await api.renameItem(kind, item.id, name);
      await reloadData();
      renderAll();
      if (S.search.active) runSearch(true);
    } catch (err) {
      ui.alert({ title: 'לא ניתן לשנות שם', message: errText(err) });
    }
  }

  async function moveItem(kind, item, dir) {
    await api.moveItem(kind, item.id, dir);
    await reloadData();
    renderAll();
  }

  async function deleteItem(kind, item) {
    const c = await api.countDescendants(kind, item.id);
    const parts = [];
    if (c.subcategories) parts.push(c.subcategories === 1 ? 'ערך אחד' : `${c.subcategories} ערכים`);
    if (c.topics) parts.push(c.topics === 1 ? 'ערך משנה אחד' : `${c.topics} ערכי משנה`);
    if (c.notes) parts.push(c.notes === 1 ? 'הערה אחת' : `${c.notes} הערות`);
    let message = `למחוק את ${KIND[kind].def} "${item.name}"?`;
    if (parts.length) message += `\n\nיימחקו יחד איתו גם: ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ו${parts[parts.length - 1]}` : parts[0]}.`;
    message += '\n\nאי אפשר לבטל את המחיקה.';
    const ok = await ui.confirm({ title: 'מחיקה', message, okText: 'מחק', danger: true });
    if (!ok) return;
    // אם ההערה הפתוחה נמצאת בתוך מה שנמחק – סוגרים אותה בלי לשמור
    if (S.current) {
      const p = pathOfTopic(S.current.topicId);
      const inside = (kind === 'category' && p.cat && p.cat.id === item.id)
        || (kind === 'subcategory' && p.sub && p.sub.id === item.id)
        || (kind === 'topic' && p.topic && p.topic.id === item.id);
      if (inside) {
        clearTimeout(S.saveTimer);
        S.dirty = false;
        S.dirtySinceSnapshot = false;
        S.current = null;
        S.sel.note = null;
      }
    }
    await api.deleteItem(kind, item.id);
    await reloadData();
    persistSelection();
    if (S.search.active) runSearch(true);
    renderAll();
    toast(`"${item.name}" נמחק`);
  }

  function showItemMenu(kind, item, e) {
    const siblings = itemsOf(kind);
    const pos = siblings.findIndex((x) => x.id === item.id);
    showMenu(e, [
      { label: 'שינוי שם', action: () => renameItem(kind, item) },
      { label: 'הזזה למעלה', disabled: pos <= 0, action: () => moveItem(kind, item, -1) },
      { label: 'הזזה למטה', disabled: pos === -1 || pos >= siblings.length - 1, action: () => moveItem(kind, item, 1) },
      { sep: true },
      { label: 'מחיקה', danger: true, action: () => deleteItem(kind, item) },
    ]);
  }

  // ---------- תפריט, הודעות וחלונות ----------
  function showMenu(e, entries) {
    const menu = $('#menu');
    menu.replaceChildren(
      ...entries.map((en) =>
        en.sep
          ? h('hr')
          : h('button', {
            class: en.danger ? 'danger' : '',
            disabled: en.disabled || null,
            onclick: () => {
              hideMenu();
              en.action();
            },
          }, en.label),
      ),
    );
    menu.hidden = false;
    const { innerWidth: W, innerHeight: H } = window;
    const r = menu.getBoundingClientRect();
    let x = e.clientX - r.width;
    let y = e.clientY;
    if (x < 8) x = Math.min(e.clientX, W - r.width - 8);
    if (y + r.height > H - 8) y = H - r.height - 8;
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
  }
  function hideMenu() {
    $('#menu').hidden = true;
  }

  let toastTimer = null;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function errText(err) {
    const m = String(err && err.message ? err.message : err);
    return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }

  const ui = {
    open({ title, body, buttons, wide, onClose }) {
      const overlay = h('div', { class: 'modal-overlay' });
      const close = (value) => {
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        if (onClose) onClose(value);
      };
      const btns = buttons.map((b) =>
        h('button', { class: b.cls || 'secondary-btn', onclick: () => (b.onClick ? b.onClick(close) : close(b.value)) }, b.text),
      );
      const modal = h(
        'div',
        { class: `modal${wide ? ' wide' : ''}` },
        title ? h('div', { class: 'modal-title' }, title) : null,
        body,
        h('div', { class: 'modal-buttons' }, ...btns),
      );
      overlay.append(modal);
      overlay.addEventListener('mousedown', (e) => {
        if (e.target === overlay) close(undefined);
      });
      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close(undefined);
        }
      }
      document.addEventListener('keydown', onKey, true);
      document.body.append(overlay);
      return { close, modal, buttons: btns };
    },

    prompt({ title, label, value = '', okText = 'אישור' }) {
      return new Promise((resolve) => {
        const input = h('input', { value, maxlength: '200' });
        input.value = value;
        const body = h('div', { class: 'modal-body' }, h('label', { class: 'field' }, h('span', {}, label), input));
        const submit = (close) => {
          const v = input.value.replace(/\s+/g, ' ').trim();
          if (!v) return input.focus();
          return close(v);
        };
        const m = ui.open({
          title,
          body,
          buttons: [
            { text: okText, cls: 'primary-btn', onClick: submit },
            { text: 'ביטול', value: null },
          ],
          onClose: (v) => resolve(v || null),
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') submit(m.close);
        });
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0);
      });
    },

    confirm({ title, message, okText = 'אישור', danger = false }) {
      return new Promise((resolve) => {
        const body = h('div', { class: 'modal-body' }, ...String(message).split('\n\n').map((p) => h('p', {}, p)));
        const m = ui.open({
          title,
          body,
          buttons: [
            { text: okText, cls: danger ? 'danger-btn' : 'primary-btn', value: true },
            { text: 'ביטול', value: false },
          ],
          onClose: (v) => resolve(Boolean(v)),
        });
        setTimeout(() => m.buttons[1].focus(), 0);
      });
    },

    alert({ title, message }) {
      return new Promise((resolve) => {
        const body = h('div', { class: 'modal-body' }, ...String(message).split('\n\n').map((p) => h('p', {}, p)));
        ui.open({ title, body, buttons: [{ text: 'סגור', cls: 'primary-btn' }], onClose: () => resolve() });
      });
    },
  };

  // ---------- גרסאות קודמות ----------
  async function showVersions() {
    if (!S.current) return;
    await flushNote();
    const noteId = S.current.id;
    const versions = (await api.listVersions(noteId)).slice().reverse();

    const list = h('ul', { class: 'versions-list' });
    const head = h('div', { class: 'vp-head' });
    const previewHost = h('div');
    const preview = h('div', { class: 'version-preview' }, head, previewHost);
    let viewer = null;
    let chosen = null;

    const currentDelta = JSON.stringify(S.current.delta);
    const isCurrent = (v) => JSON.stringify(v.delta) === currentDelta && v.title === S.current.title && v.source === S.current.source;

    const body = versions.length
      ? h('div', { class: 'versions' }, list, preview)
      : h('div', { class: 'versions-empty' }, 'עדיין אין גרסאות קודמות להערה הזו. גרסה נשמרת בכל פעם שעוברים להערה אחרת או סוגרים את התוכנה אחרי שינוי, וגם כל 10 דקות של כתיבה.');

    const restoreBtn = { text: 'שחזור הגרסה הזו', cls: 'primary-btn', onClick: (close) => restore(close) };
    const m = ui.open({
      title: `גרסאות קודמות – ${S.current.title.trim() || 'ללא כותרת'}`,
      body,
      wide: true,
      buttons: versions.length ? [restoreBtn, { text: 'סגירה' }] : [{ text: 'סגירה', cls: 'primary-btn' }],
    });
    if (!versions.length) return;
    const restoreEl = m.buttons[0];

    viewer = new Quill(previewHost, { theme: 'snow', readOnly: true, formats: EDITOR_FORMATS, modules: { toolbar: false, table: true } });

    function choose(v, li) {
      chosen = v;
      list.querySelectorAll('li').forEach((x) => x.classList.remove('selected'));
      li.classList.add('selected');
      head.innerHTML = `<b>${esc(v.title.trim() || 'ללא כותרת')}</b>` + (v.source ? `<div>מקור: ${esc(v.source)}</div>` : '');
      viewer.setContents(v.delta, 'silent');
      restoreEl.disabled = isCurrent(v);
    }

    versions.forEach((v, i) => {
      const d = new Date(v.savedAt);
      const li = h(
        'li',
        {},
        h('div', { class: 'v-date' }, `${hebrewDate(d)} ${timeFmt.format(d)}`, isCurrent(v) ? h('span', { class: 'v-current' }, 'הנוכחית') : null),
        h('div', { class: 'v-sub' }, `${civilFmt.format(d)} · ${(v.text || '').trim().split(/\s+/).filter(Boolean).length} מילים`),
      );
      li.addEventListener('click', () => choose(v, li));
      list.append(li);
      if (i === 0) choose(v, li);
    });

    async function restore(close) {
      if (!chosen || isCurrent(chosen)) return;
      S.loading = true;
      quill.setContents(chosen.delta, 'silent');
      $('#note-title').value = chosen.title;
      $('#note-source').value = chosen.source;
      S.loading = false;
      S.dirty = true;
      S.dirtySinceSnapshot = true;
      await flushNote();
      close();
      toast('הגרסה שוחזרה. מה שהיה לפני כן שמור ברשימת הגרסאות.');
    }
  }

  // ---------- עדכונים ----------
  function explainUpdateError(msg) {
    const m = String(msg || '');
    if (/CERT|SSL/i.test(m)) return 'יש בעיה באישור האבטחה של החיבור. אם אתה גולש דרך נטפרי, ודא שתעודת האבטחה של נטפרי מותקנת במחשב.';
    if (/INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|TIMED_OUT|CONNECTION|ADDRESS_UNREACHABLE|NETWORK/i.test(m)) return 'לא הצלחתי להתחבר לאינטרנט. בדוק את החיבור ונסה שוב.';
    if (/HTTP (403|429)/.test(m)) return 'השרת של גיטהאב סירב זמנית לבקשה. נסה שוב בעוד כשעה.';
    if (/BLOCKED|HTTP (418|451)/i.test(m)) return 'נראה שהגישה לעדכון נחסמה על ידי הסינון.';
    return `פרטי השגיאה: ${m}`;
  }

  function sizeText(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1048576) return `${Math.max(1, Math.round(n / 1024))} קילובייט`;
    return `${(n / 1048576).toFixed(1)} מגה`;
  }

  function releaseNotesText(md) {
    return String(md || '')
      .replace(/\r/g, '')
      .replace(/^#+\s*/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .trim();
  }

  async function checkUpdates({ quiet = false } = {}) {
    const btn = $('#btn-update');
    const label = btn.querySelector('.tb-act-label');
    if (!quiet) {
      btn.disabled = true;
      label.textContent = 'בודק…';
    }
    let info;
    try {
      info = await api.checkUpdate();
    } finally {
      btn.disabled = false;
      label.textContent = 'חפש עדכונים';
    }
    if (info.status === 'available') {
      btn.classList.add('has-update');
      label.textContent = 'יש עדכון חדש!';
    }
    if (quiet) return;

    if (info.status === 'latest') {
      ui.alert({ title: 'אין עדכון חדש', message: `יש לך כבר את הגרסה האחרונה (${info.current}).` });
    } else if (info.status === 'none') {
      ui.alert({ title: 'אין עדכון חדש', message: `עדיין לא פורסמה גרסה חדשה. הגרסה שלך: ${info.current}.` });
    } else if (info.status === 'error') {
      const body = h('div', { class: 'modal-body' }, h('p', {}, 'לא הצלחתי לבדוק אם יש עדכון.'), h('p', {}, explainUpdateError(info.message)));
      ui.open({
        title: 'בדיקת עדכונים',
        body,
        buttons: [
          { text: 'פתח את דף ההורדות בדפדפן', cls: 'primary-btn', onClick: (close) => { api.openReleasesPage(); close(); } },
          { text: 'סגירה' },
        ],
      });
    } else if (info.status === 'available') {
      showUpdateDialog(info);
    }
  }

  function showUpdateDialog(info) {
    const notes = releaseNotesText(info.notes);
    const bar = h('div');
    const progress = h('div', { class: 'progress', hidden: true }, bar);
    const ptext = h('div', { class: 'progress-text' });
    const body = h(
      'div',
      { class: 'modal-body' },
      h('p', {}, `גרסה חדשה זמינה: ${info.latest}  (הגרסה שלך: ${info.current})`),
      info.asset ? h('p', { class: 'update-kind' }, info.kind === 'small'
        ? `עדכון קטן (${sizeText(info.asset.size)}) – יותקן תוך שניות, והתוכנה תיפתח מחדש.`
        : `עדכון מלא (${sizeText(info.asset.size)}) – כולל גם את "המנוע" של התוכנה, ולכן הוא גדול.`) : null,
      notes ? h('div', { class: 'release-notes' }, notes) : null,
      progress,
      ptext,
    );
    let stage = 'ready';
    const m = ui.open({
      title: 'עדכון חדש',
      body,
      buttons: [
        { text: 'הורד והתקן', cls: 'primary-btn', onClick: () => go() },
        { text: 'לא עכשיו' },
      ],
    });
    const [mainBtn] = m.buttons;
    if (!info.asset) {
      mainBtn.textContent = 'פתח את דף ההורדות בדפדפן';
      stage = 'browser';
    }

    async function go() {
      if (stage === 'browser') {
        api.openReleasesPage();
        return m.close();
      }
      if (stage === 'downloaded') {
        mainBtn.disabled = true;
        ptext.textContent = 'שומר את ההערות ומפעיל את ההתקנה…';
        await flushNote();
        await api.installUpdate();
        return undefined;
      }
      if (stage !== 'ready') return undefined;
      stage = 'downloading';
      mainBtn.disabled = true;
      progress.hidden = false;
      ptext.textContent = 'מוריד…';
      const off = api.onUpdateProgress(({ got, total }) => {
        const pct = total ? Math.round((got / total) * 100) : 0;
        bar.style.width = `${pct}%`;
        ptext.textContent = total ? `מוריד… ${pct}% (${sizeText(got)} מתוך ${sizeText(total)})` : `מוריד… ${sizeText(got)}`;
      });
      try {
        await api.downloadUpdate();
        stage = 'downloaded';
        bar.style.width = '100%';
        if (info.kind === 'small') {
          ptext.textContent = 'העדכון ירד ונבדק. בלחיצה על "הפעל מחדש" התוכנה תיסגר ותיפתח מחדש בגרסה החדשה. ההערות שלך נשמרות.';
          mainBtn.textContent = 'הפעל מחדש';
        } else {
          ptext.textContent = 'ההורדה הושלמה. בלחיצה על "התקן עכשיו" התוכנה תיסגר, העדכון יותקן והיא תיפתח מחדש. ההערות שלך נשמרות.';
          mainBtn.textContent = 'התקן עכשיו';
        }
        mainBtn.disabled = false;
      } catch (err) {
        stage = 'browser';
        ptext.textContent = `ההורדה נכשלה. ${explainUpdateError(errText(err))}`;
        mainBtn.textContent = 'פתח את דף ההורדות בדפדפן';
        mainBtn.disabled = false;
      } finally {
        off();
      }
      return undefined;
    }
  }

  // ---------- הדפסה וייצוא ל-PDF ----------
  async function getPrintPayload() {
    await flushNote();
    if (!S.current) return null;
    const { cat, sub, topic } = pathOfTopic(S.current.topicId);
    return {
      title: S.current.title.trim() || 'ללא כותרת',
      source: S.current.source.trim(),
      path: [cat, sub, topic].filter(Boolean).map((x) => x.name).join(' ← '),
      date: fullDate(S.current.updated),
      html: quill.root.innerHTML,
    };
  }
  window.getPrintPayload = getPrintPayload;

  async function printNote() {
    const payload = await getPrintPayload();
    if (!payload) return;
    const btn = $('#btn-print');
    btn.disabled = true;
    try {
      const r = await api.printNote(payload);
      if (r && r.ok === false && r.reason && !/cancel/i.test(r.reason)) {
        ui.alert({ title: 'ההדפסה לא הצליחה', message: `פרטים: ${r.reason}` });
      }
    } catch (err) {
      ui.alert({ title: 'ההדפסה לא הצליחה', message: errText(err) });
    } finally {
      btn.disabled = false;
    }
  }

  async function exportPdf() {
    const payload = await getPrintPayload();
    if (!payload) return;
    const btn = $('#btn-pdf');
    btn.disabled = true;
    try {
      const r = await api.exportPdf(payload);
      if (!r || r.canceled) return;
      const body = h('div', { class: 'modal-body' }, h('p', {}, `הקובץ "${r.name}" נשמר בתיקייה:`), h('p', { style: 'direction:ltr;text-align:right;color:#55666b;font-size:13.5px' }, r.folder));
      ui.open({
        title: 'נשמר כקובץ PDF',
        body,
        buttons: [
          { text: 'פתח את הקובץ', cls: 'primary-btn', onClick: (close) => { api.openExport(); close(); } },
          { text: 'הצג בתיקייה', onClick: (close) => { api.showExport(); close(); } },
          { text: 'סגירה' },
        ],
      });
    } catch (err) {
      ui.alert({ title: 'השמירה כ-PDF לא הצליחה', message: errText(err) });
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- פנייה למפתח ----------
  // מקטין תמונה גדולה (רוחב עד 1920, JPEG) כדי שהשליחה תהיה מהירה
  function normalizeImage(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const big = dataUrl.length > 1.6 * 1024 * 1024 || img.width > 1920;
        if (!big) return resolve(dataUrl);
        const scale = Math.min(1, 1920 / img.width);
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.readAsDataURL(file);
    });
  }

  function feedbackErrorText(err) {
    const m = errText(err);
    if (/not configured/.test(m)) return 'שליחת פניות עדיין לא הוגדרה בגרסה הזו של התוכנה.';
    if (/HTTP 401|HTTP 403/.test(m)) return 'מפתח השליחה פג תוקף או בוטל. כדאי לבדוק אם יש עדכון לתוכנה, או לבקש מהמפתח לחדש את המפתח.';
    if (/HTTP 404/.test(m)) return 'לא נמצא המקום שאליו נשלחות הפניות. כדאי לבדוק אם יש עדכון לתוכנה.';
    if (/HTTP 422|HTTP 413/.test(m)) return 'אחת התמונות גדולה מדי. נסה להסיר אותה ולשלוח שוב.';
    return explainUpdateError(m).replace('לעדכון', 'לשליחה');
  }

  async function openFeedback() {
    const MAX = 6;
    let kind = 'request';
    const shots = [];
    let draft = {};
    try { draft = JSON.parse(localStorage.getItem('machberet.feedbackDraft') || '{}'); } catch { draft = {}; }

    const kinds = h('div', { class: 'fb-kinds' });
    const kindBtns = [['request', 'בקשה'], ['comment', 'הערה'], ['bug', 'תקלה']].map(([k, label]) => {
      const b = h('button', { class: 'fb-kind', type: 'button', onclick: () => setKind(k) }, label);
      b.dataset.kind = k;
      kinds.append(b);
      return b;
    });
    function setKind(k) {
      kind = k;
      kindBtns.forEach((b) => b.classList.toggle('on', b.dataset.kind === k));
    }
    setKind(draft.kind || 'request');

    const nameInput = h('input', { maxlength: '80', placeholder: 'לא חובה' });
    try { nameInput.value = localStorage.getItem('machberet.feedbackName') || ''; } catch { /* לא חשוב */ }
    const textArea = h('textarea', { rows: '7', placeholder: 'כתוב כאן בחופשיות: מה תרצה שיתווסף או ישתנה, או מה לא עבד…' });
    textArea.value = draft.text || '';

    const shotsBox = h('div', { class: 'fb-shots' });
    const status = h('div', { class: 'fb-status' });
    const setStatus = (t, cls = '') => { status.textContent = t; status.className = `fb-status ${cls}`; };

    function renderShots() {
      shotsBox.replaceChildren(...shots.map((src, i) => h('div', { class: 'fb-shot' },
        h('img', { src, alt: '' }),
        h('button', { type: 'button', title: 'הסרת התמונה', onclick: () => { shots.splice(i, 1); renderShots(); } }, '×'))));
    }
    async function addShot(dataUrl) {
      if (!dataUrl) return;
      if (shots.length >= MAX) return setStatus(`אפשר לצרף עד ${MAX} תמונות.`, 'err');
      const n = await normalizeImage(dataUrl);
      if (!n) return setStatus('לא הצלחתי לקרוא את התמונה.', 'err');
      shots.push(n);
      renderShots();
      setStatus('');
      return undefined;
    }

    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'display:none' });
    fileInput.addEventListener('change', async () => {
      for (const f of [...fileInput.files]) await addShot(await readFileAsDataUrl(f));
      fileInput.value = '';
    });

    let m = null;
    const captureBtn = h('button', { class: 'secondary-btn', type: 'button', onclick: async () => {
      const overlay = m.modal.parentElement;
      overlay.style.visibility = 'hidden';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      try {
        await addShot(await api.captureWindow());
      } finally {
        overlay.style.visibility = '';
      }
    } }, '📷 צלם את חלון התוכנה');
    const fileBtn = h('button', { class: 'secondary-btn', type: 'button', onclick: () => fileInput.click() }, '🖼 הוסף תמונה מהמחשב');

    const body = h('div', { class: 'modal-body fb-body' },
      h('p', { style: 'margin-top:0' }, 'כאן אפשר לשלוח למפתח בקשה, הערה או דיווח על תקלה. הפנייה מגיעה אליו ישירות.'),
      kinds,
      h('label', { class: 'field' }, h('span', {}, 'השם שלך'), nameInput),
      h('label', { class: 'field', style: 'margin-top:10px' }, h('span', {}, 'מה תרצה לכתוב?'), textArea),
      h('div', { class: 'field', style: 'margin-top:12px' }, h('span', {}, 'צילומי מסך (לא חובה)'), shotsBox,
        h('div', { class: 'fb-actions' }, captureBtn, fileBtn), fileInput,
        h('div', { class: 'fb-hint' }, 'אפשר גם להדביק צילום מסך כאן עם Ctrl+V.')),
      status);

    body.addEventListener('paste', async (e) => {
      const items = [...(e.clipboardData ? e.clipboardData.items : [])].filter((it) => it.type.startsWith('image/'));
      if (!items.length) return;
      e.preventDefault();
      for (const it of items) await addShot(await readFileAsDataUrl(it.getAsFile()));
    });

    const saveDraft = () => {
      try { localStorage.setItem('machberet.feedbackDraft', JSON.stringify({ kind, text: textArea.value })); } catch { /* לא חשוב */ }
    };
    textArea.addEventListener('input', saveDraft);
    kinds.addEventListener('click', saveDraft);

    let sending = false;
    async function send(close) {
      if (sending) return;
      const text = textArea.value.trim();
      if (!text) {
        setStatus('כתוב משהו לפני השליחה.', 'err');
        textArea.focus();
        return;
      }
      sending = true;
      m.buttons[0].disabled = true;
      setStatus('שולח…');
      try {
        try { localStorage.setItem('machberet.feedbackName', nameInput.value.trim()); } catch { /* לא חשוב */ }
        await api.sendFeedback({ kind, name: nameInput.value.trim(), text, images: shots });
        try { localStorage.removeItem('machberet.feedbackDraft'); } catch { /* לא חשוב */ }
        close();
        toast('הפנייה נשלחה. תודה!');
      } catch (err) {
        setStatus(feedbackErrorText(err), 'err');
        m.buttons[0].disabled = false;
      } finally {
        sending = false;
      }
    }

    m = ui.open({
      title: 'פנייה למפתח',
      body,
      buttons: [
        { text: 'שלח', cls: 'primary-btn', onClick: (close) => send(close) },
        { text: 'ביטול' },
      ],
    });
    m.modal.classList.add('mid');
    const st = await api.feedbackStatus().catch(() => ({ configured: false }));
    if (!st.configured) setStatus('שליחת פניות עדיין לא הוגדרה בגרסה הזו של התוכנה.', 'err');
    setTimeout(() => textArea.focus(), 0);
  }
  window.openFeedback = openFeedback;

  // ---------- גיבוי ושחזור ----------
  const COUNT_ROWS = [
    ['categories', 'נושאים ראשיים'],
    ['subcategories', 'ערכים'],
    ['topics', 'ערכי משנה'],
    ['notes', 'הערות'],
  ];

  function countText(counts) {
    const one = { categories: 'נושא ראשי אחד', subcategories: 'ערך אחד', topics: 'ערך משנה אחד', notes: 'הערה אחת' };
    const parts = COUNT_ROWS.map(([k, label]) => (counts[k] === 1 ? one[k] : `${counts[k]} ${label}`));
    return `${parts.slice(0, -1).join(', ')} ו${/^\d/.test(parts[parts.length - 1]) ? '-' : ''}${parts[parts.length - 1]}`;
  }

  function backupWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return fullDate(iso);
  }

  async function openBackup() {
    await flushNote();
    const status = h('div', { class: 'fb-status' });
    const setStatus = (text, kind, extra) => {
      status.textContent = '';
      status.className = `fb-status${kind ? ` ${kind}` : ''}`;
      if (text) status.append(text);
      if (extra) status.append(' ', extra);
    };

    const exportBtn = h('button', { class: 'primary-btn bk-btn', type: 'button', onclick: () => doExport() }, 'שמירת גיבוי לקובץ…');
    const importBtn = h('button', { class: 'secondary-btn bk-btn', type: 'button', onclick: () => pickFile() }, 'טעינת גיבוי מקובץ…');
    const autoList = h('ul', { class: 'bk-auto' });

    const body = h(
      'div',
      { class: 'modal-body bk-body' },
      h(
        'div',
        { class: 'bk-card' },
        h('div', { class: 'bk-card-title' }, 'שמירת גיבוי'),
        h('p', {}, 'כל הנושאים וההערות, כולל הגרסאות הקודמות, נשמרים בקובץ אחד. כדאי לשמור אותו בדיסק און קי, או לשלוח אותו לעצמך במייל.'),
        exportBtn,
      ),
      h(
        'div',
        { class: 'bk-card' },
        h('div', { class: 'bk-card-title' }, 'טעינת גיבוי'),
        h('p', {}, 'ההערות שבתוכנה מוחלפות בהערות שבקובץ הגיבוי. לפני הטעינה התוכנה שומרת עותק של המצב הנוכחי, כך שאפשר לחזור אליו.'),
        importBtn,
      ),
      h(
        'div',
        { class: 'bk-card' },
        h('div', { class: 'bk-card-title' }, 'גיבויים אוטומטיים'),
        h('p', {}, 'התוכנה שומרת עותק בעצמה פעם ביום, של 30 הימים האחרונים. אפשר לחזור לכל אחד מהם.'),
        autoList,
      ),
      status,
    );

    async function fillAuto() {
      autoList.textContent = '';
      let items = [];
      try { items = await api.listAutoBackups(); } catch { items = []; }
      if (!items.length) {
        autoList.append(h('li', { class: 'bk-empty' }, 'עדיין אין גיבויים אוטומטיים. הגיבוי הראשון ייווצר בפתיחה הבאה של התוכנה.'));
        return;
      }
      for (const it of items) {
        const label = it.kind === 'safety' ? 'מצב ההערות לפני טעינת גיבוי' : 'גיבוי יומי';
        autoList.append(
          h(
            'li',
            {},
            h('div', { class: 'bk-auto-text' }, h('div', { class: 'bk-auto-date' }, backupWhen(it.date)), h('div', { class: 'bk-auto-sub' }, label)),
            h('button', { class: 'secondary-btn bk-small', type: 'button', onclick: () => pickAuto(it.file) }, 'שחזור'),
          ),
        );
      }
    }

    async function doExport() {
      setStatus('שומר…');
      try {
        const res = await api.exportBackup();
        if (res.canceled) return setStatus('');
        const show = h('button', { class: 'bk-link', type: 'button', onclick: () => api.showBackupFile() }, 'הצג בתיקייה');
        setStatus(h('span', {}, 'הגיבוי נשמר בקובץ "', h('bdi', {}, res.name), '".'), 'ok', show);
      } catch (err) {
        setStatus(`לא הצלחתי לשמור את הגיבוי: ${errText(err)}`, 'err');
      }
    }

    async function pickFile() {
      setStatus('');
      try {
        const info = await api.pickBackupFile();
        if (info.canceled) return;
        await confirmRestore(info);
      } catch (err) {
        setStatus(errText(err), 'err');
      }
    }

    async function pickAuto(file) {
      setStatus('');
      try {
        await confirmRestore(await api.inspectAutoBackup(file));
      } catch (err) {
        setStatus(errText(err), 'err');
      }
    }

    async function confirmRestore(info) {
      if (!info.ok) return setStatus(info.error, 'err');
      const table = h(
        'table',
        { class: 'bk-compare' },
        h('tr', {}, h('th', {}, ''), h('th', {}, 'בגיבוי'), h('th', {}, 'כרגע בתוכנה')),
        ...COUNT_ROWS.map(([k, label]) => h('tr', {}, h('td', {}, label), h('td', {}, String(info.counts[k])), h('td', {}, String(info.current[k])))),
      );
      const when = backupWhen(info.created);
      const cbody = h(
        'div',
        { class: 'modal-body' },
        when ? h('p', {}, `הגיבוי מתאריך ${when}.`) : null,
        table,
        h('p', { class: 'bk-warn' }, 'כל ההערות שבתוכנה יוחלפו בהערות שבגיבוי. עותק של המצב הנוכחי יישמר קודם, ותוכל לחזור אליו מתוך "גיבויים אוטומטיים".'),
      );
      const yes = await new Promise((resolve) => {
        const cm = ui.open({
          title: 'לטעון את הגיבוי?',
          body: cbody,
          buttons: [
            { text: 'טען את הגיבוי', cls: 'danger-btn', value: true },
            { text: 'ביטול', value: false },
          ],
          onClose: (v) => resolve(Boolean(v)),
        });
        setTimeout(() => cm.buttons[1].focus(), 0);
      });
      if (!yes) return;
      setStatus('טוען את הגיבוי…');
      await flushNote();
      clearTimeout(S.saveTimer);
      const res = await api.restoreBackup(info.token);
      try {
        sessionStorage.setItem('machberet.restored', JSON.stringify(res.counts));
      } catch { /* לא חשוב */ }
      location.reload();
    }

    const m = ui.open({ title: 'גיבוי ושחזור', body, buttons: [{ text: 'סגירה', cls: 'secondary-btn' }] });
    m.modal.classList.add('mid');
    await fillAuto();
    return m;
  }
  window.openBackup = openBackup;

  function announceRestore() {
    let counts = null;
    try {
      counts = JSON.parse(sessionStorage.getItem('machberet.restored') || 'null');
      sessionStorage.removeItem('machberet.restored');
    } catch { counts = null; }
    if (!counts) return;
    ui.alert({
      title: 'הגיבוי נטען',
      message: `בתוכנה עכשיו ${countText(counts)}.\n\nאם טעית, אפשר לחזור למצב הקודם: "גיבוי ושחזור" ← "גיבויים אוטומטיים" ← "מצב ההערות לפני טעינת גיבוי".`,
    });
  }

  // ---------- פס הכותרת וכפתורי החלון ----------
  function bindTitleBar() {
    const wc = api.windowControls;
    if (!wc) return;
    const setMax = (m) => {
      document.body.classList.toggle('maximized', Boolean(m));
      $('#tb-max').title = m ? 'שחזור גודל' : 'הגדלה';
    };
    $('#tb-min').addEventListener('click', () => wc.minimize());
    $('#tb-max').addEventListener('click', async () => setMax(await wc.toggleMaximize()));
    $('#tb-close').addEventListener('click', () => wc.close());
    wc.onState((st) => setMax(st.maximized));
    wc.isMaximized().then(setMax).catch(() => {});
  }

  function renderTitle() {
    const el = $('#tb-note');
    if (!el) return;
    if (!S.current) {
      el.textContent = '';
      document.title = 'מחברת ידע';
      return;
    }
    const t = ($('#note-title').value || '').trim() || 'ללא כותרת';
    el.textContent = t;
    document.title = `${t} – מחברת ידע`;
  }

  // ---------- חיבור הכפתורים ----------
  function bindUi() {
    bindTitleBar();
    document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => addItem(b.dataset.add)));
    $('#btn-new-note').addEventListener('click', () => newNote());
    $('#btn-delete-note').addEventListener('click', () => S.current && deleteNote(S.current.id));
    $('#btn-versions').addEventListener('click', () => showVersions());
    $('#btn-print').addEventListener('click', () => printNote());
    $('#btn-pdf').addEventListener('click', () => exportPdf());
    $('#btn-update').addEventListener('click', () => checkUpdates());
    $('#btn-data').addEventListener('click', () => api.openDataFolder());
    $('#btn-feedback').addEventListener('click', () => openFeedback());
    $('#btn-backup').addEventListener('click', () => openBackup());
    $('#btn-back-results').addEventListener('click', async () => {
      await flushNote();
      S.view = 'results';
      runSearch();
    });

    let searchTimer = null;
    const input = $('#search-input');
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(), 160);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') clearSearch();
      if (e.key === 'Enter') {
        S.view = 'results';
        runSearch();
      }
    });
    input.addEventListener('focus', () => {
      if (S.search.active && S.view !== 'results') {
        S.view = 'results';
        renderWorkspace();
      }
    });
    $('#search-clear').addEventListener('click', () => clearSearch());

    document.addEventListener('mousedown', (e) => {
      if (!$('#menu').contains(e.target)) hideMenu();
      if (tablePicker && !tablePicker.contains(e.target) && !e.target.closest('.ql-table')) closeTablePicker();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeTablePicker();
    });
    window.addEventListener('blur', hideMenu);
    window.addEventListener('resize', hideMenu);

    document.addEventListener('keydown', (e) => {
      if (!e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f' || e.code === 'KeyF') {
        e.preventDefault();
        input.focus();
        input.select();
      } else if (k === 's' || e.code === 'KeyS') {
        e.preventDefault();
        flushNote().then(() => S.current && toast('נשמר'));
      } else if (k === 'p' || e.code === 'KeyP') {
        e.preventDefault();
        if (S.current) printNote();
      } else if (k === 'n' || e.code === 'KeyN') {
        e.preventDefault();
        newNote();
      }
    });

    setInterval(() => {
      if (S.current && S.dirtySinceSnapshot) flushNote();
    }, 10 * 60 * 1000);

    api.onFlushRequest(() => flushNote());
  }

  // ---------- בדיקה עצמית (מורצת אוטומטית בבנייה בגיטהאב) ----------
  async function runSelfTest() {
    const log = [];
    let ok = true;
    const check = (cond, msg) => {
      log.push(`${cond ? 'OK  ' : 'FAIL'} ${msg}`);
      if (!cond) ok = false;
    };
    try {
      check(document.querySelectorAll('#list-category li').length >= 9, 'main topics are shown');
      const cat = S.data.categories.find((c) => c.name === 'תוספי תזונה');
      await select('category', cat.id);
      const sub = S.data.subcategories.find((s) => s.name === 'ויטמינים');
      await select('subcategory', sub.id);
      check(document.querySelectorAll('#list-topic li').length === 4, 'four topics under vitamins');
      const topic = S.data.topics.find((t) => t.name === 'B12' && t.subcategoryId === sub.id);
      await select('topic', topic.id);
      await newNote();
      $('#note-title').value = 'בדיקה אוטומטית';
      $('#note-source').value = 'שיעור לדוגמה';
      quill.setContents([
        { insert: 'כותרת לדוגמה' },
        { insert: '\n', attributes: { header: 2 } },
        { insert: 'ויטמין B12 ' },
        { insert: 'חשוב', attributes: { bold: true } },
        { insert: ' לאנרגיה ולמערכת העצבים.\n' },
        { insert: 'נקודה ראשונה' },
        { insert: '\n', attributes: { list: 'bullet' } },
        { insert: 'נקודה שנייה' },
        { insert: '\n', attributes: { list: 'bullet' } },
      ], 'user');
      quill.setSelection(quill.getLength() - 1, 0, 'user');
      insertTable(4, 3);
      check(quill.root.querySelectorAll('table tr').length === 4 && quill.root.querySelectorAll('table tr:first-child td').length === 3, 'table 3x4 inserted');
      quill.setSelection(quill.getLength() - 1, 0, 'user');
      insertDivider();
      check(quill.root.querySelectorAll('hr').length === 1, 'divider inserted');
      quill.formatLine(0, 1, 'align', 'center', 'user');
      check(quill.root.querySelector('h2.ql-align-center') !== null, 'heading centered');
      await flushNote();
      const saved = await api.getNote(S.current.id);
      check(saved.delta.ops.some((op) => op.insert && op.insert.divider) && saved.delta.ops.some((op) => op.attributes && op.attributes.table), 'table and divider saved');
      check(saved.text.includes('B12') && saved.title === 'בדיקה אוטומטית', 'note saved with title and text');
      const versions = await api.listVersions(S.current.id);
      check(versions.length >= 1, 'a version was stored');
      $('#search-input').value = 'אנרגיה';
      runSearch();
      check(S.search.results.notes.length === 1, 'search finds the note');
      check(document.querySelectorAll('#results .result').length >= 1, 'search results are shown');
      await openFromSearch(S.search.results.notes[0]);
      check(!$('#note-view').hidden, 'note opened from search');
      check(hebrewDate(new Date('2026-12-17T12:00:00')) === 'ז׳ בטבת תשפ״ז', 'hebrew date');
      await openFeedback();
      const fbModal = document.querySelector('.modal.mid');
      check(Boolean(fbModal), 'feedback dialog opens');
      [...fbModal.querySelectorAll('.secondary-btn')].find((b) => b.textContent.includes('צלם')).click();
      await new Promise((r) => setTimeout(r, 1500));
      check(fbModal.querySelectorAll('.fb-shot img').length === 1, 'window screenshot attached');
      [...fbModal.querySelectorAll('.modal-buttons button')].find((b) => b.textContent === 'ביטול').click();
      const bm = await openBackup();
      check(bm.modal.querySelectorAll('.bk-card').length === 3 && bm.modal.querySelectorAll('.bk-auto li').length >= 1, 'backup dialog opens');
      bm.close();
    } catch (err) {
      ok = false;
      log.push(`ERROR ${err && err.stack ? err.stack : err}`);
    }
    return { ok, log };
  }
  window.runSelfTest = runSelfTest;

  // ---------- הפעלה ----------
  async function init() {
    initEditor();
    bindUi();
    S.info = await api.appInfo();
    $('#btn-update').title = `חיפוש עדכונים לתוכנה. הגרסה המותקנת: ${S.info.version}`;
    await reloadData();
    try {
      const saved = JSON.parse(localStorage.getItem('machberet.sel') || 'null');
      if (saved && !S.info.smoke) S.sel = { ...S.sel, ...saved };
    } catch {
      /* לא חשוב */
    }
    validateSelection();
    const noteToOpen = S.sel.note;
    S.sel.note = null;
    renderAll();
    if (noteToOpen) await openNote(noteToOpen);
    if (S.info.recoveredFrom) {
      ui.alert({ title: 'הנתונים שוחזרו מגיבוי', message: 'קובץ הנתונים נמצא פגום, ולכן ההערות שוחזרו מהגיבוי היומי האחרון. הקובץ הפגום נשמר בתיקיית הנתונים.' });
    }
    announceRestore();
    api.confirmStartup().catch(() => {});
    if (!S.info.smoke) setTimeout(() => checkUpdates({ quiet: true }).catch(() => {}), 6000);
  }

  init().catch((err) => {
    document.body.insertAdjacentHTML('afterbegin', `<div style="background:#b42318;color:#fff;padding:10px">שגיאה בהפעלה: ${esc(err && err.message ? err.message : err)}</div>`);
    console.error(err);
  });
})();
