'use strict';
// שרת בדיקה: מגיש את קבצי המסך ומפעיל את מנגנון האחסון האמיתי, כדי לבדוק את התוכנה בדפדפן
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Store } = require('../app/src/store');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-test-'));
const store = new Store(dir);
const root = path.join(__dirname, '..', 'app', 'renderer');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/api/')) {
    const method = req.url.slice(5);
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      try {
        const args = JSON.parse(body || '[]');
        const out = store[method](...args);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, value: out === undefined ? null : out }));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
server.listen(Number(process.env.PORT || 8765), () => console.log(`ready ${dir}`));
