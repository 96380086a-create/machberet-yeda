'use strict';
// "פנייה למפתח": שולח בקשה / הערה / תקלה, כולל צילומי מסך, למאגר הפניות הפרטי בגיטהאב.
// צילומי המסך נשמרים כקבצים במאגר הפניות, והפנייה עצמה נפתחת שם כ"משימה" (Issue).
// מפתח הגישה מוגבל למאגר הפניות בלבד, ונכנס לתוכנה בזמן הבנייה (הוא לא נשמר בקוד המקור).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getSession } = require('./updater');
const { codeInfo } = require('./code-info');

const MASK = Buffer.from('machberet-yeda/feedback/v1');
const KIND_LABELS = { request: 'בקשה', comment: 'הערה', bug: 'תקלה' };
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

let cached;
function config() {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'feedback.json'), 'utf8'));
    const buf = Buffer.from(raw.k, 'base64');
    const token = Buffer.from(buf.map((b, i) => b ^ MASK[i % MASK.length])).toString('utf8');
    if (raw.repo && token) cached = { repo: raw.repo, token };
  } catch {
    cached = null;
  }
  return cached;
}

function isConfigured() {
  return Boolean(config());
}

async function api(method, url, body) {
  const cfg = config();
  const res = await getSession().fetch(`https://api.github.com/repos/${cfg.repo}${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'machberet-yeda-feedback',
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}${json && json.message ? ` ${json.message}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

function parseDataUrl(dataUrl) {
  const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('קובץ תמונה לא תקין');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const b64 = m[2];
  if (Buffer.byteLength(b64, 'base64') > MAX_IMAGE_BYTES) throw new Error('אחת התמונות גדולה מדי');
  return { ext, b64 };
}

// בדיקה שהמפתח עובד (בלי לכתוב כלום)
async function check() {
  if (!isConfigured()) return { configured: false };
  try {
    await api('GET', '');
    return { configured: true, ok: true };
  } catch (err) {
    return { configured: true, ok: false, status: err.status || 0, message: err.message };
  }
}

async function send({ kind, name, text, images }) {
  if (!isConfigured()) throw Object.assign(new Error('not configured'), { status: -1 });
  const body = String(text || '').trim();
  if (!body) throw new Error('הפנייה ריקה');
  const list = Array.isArray(images) ? images.slice(0, MAX_IMAGES) : [];
  const kindLabel = KIND_LABELS[kind] || 'הערה';
  const when = new Date();
  const folder = `screenshots/${stamp(when).slice(0, 10)}`;
  const id = crypto.randomBytes(3).toString('hex');

  const links = [];
  for (let i = 0; i < list.length; i += 1) {
    const { ext, b64 } = parseDataUrl(list[i]);
    const file = `${folder}/${stamp(when)}_${id}_${i + 1}.${ext}`;
    const r = await api('PUT', `/contents/${encodeURI(file)}`, {
      message: `צילום מסך לפנייה (${kindLabel})`,
      content: b64,
    });
    links.push(r && r.content && r.content.html_url ? `${r.content.html_url}?raw=true` : file);
  }

  const info = codeInfo();
  const firstLine = body.split('\n').find((l) => l.trim()) || body;
  const title = `[${kindLabel}] ${firstLine.trim().slice(0, 70)}${firstLine.trim().length > 70 ? '…' : ''}`;
  // גיטהאב מציג טקסט משמאל לימין כברירת מחדל – עוטפים הכול בכיוון ימין-לשמאל
  const meta = [
    `**סוג:** ${kindLabel}`,
    `**מאת:** ${String(name || '').trim() || 'לא צוין'}`,
    `**גרסה:** ${info.version} (מקור הקוד: ${info.source === 'update' ? 'עדכון קטן' : 'התקנה'})`,
    `**נשלח:** ${when.toLocaleString('he-IL')}`,
  ].join('<br>\n');
  const lines = ['<div dir="rtl">', '', meta, '', '---', '', body, ''];
  if (links.length) {
    lines.push('### צילומי מסך', '');
    links.forEach((u, i) => lines.push(`![צילום מסך ${i + 1}](${u})`, ''));
  }
  lines.push('</div>');
  const issue = await api('POST', '/issues', { title, body: lines.join('\n') });
  return { ok: true, number: issue.number };
}

// בשימוש רק בבדיקה האוטומטית: סוגר את פניית הבדיקה
async function closeIssue(number) {
  await api('PATCH', `/issues/${number}`, { state: 'closed' });
  return true;
}

module.exports = { isConfigured, check, send, closeIssue, MASK };
