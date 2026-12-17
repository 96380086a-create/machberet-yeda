'use strict';

(async () => {
  const $ = (s) => document.querySelector(s);
  const status = (text, kind = '') => {
    const el = $('#status');
    el.textContent = text;
    el.className = `status ${kind}`;
  };
  const reasonText = (r) => {
    const s = String(r || '');
    if (/cancel/i.test(s)) return 'ההדפסה בוטלה.';
    if (/invalid printer|no printer/i.test(s)) return 'המדפסת שנבחרה לא זמינה. בחר מדפסת אחרת.';
    return `ההדפסה לא הצליחה${s ? ` (${s})` : ''}. בדוק שהמדפסת דלוקה ומחוברת.`;
  };

  const init = await window.preview.init();
  $('#doc-title').textContent = init.title;
  document.title = `הדפסה – ${init.title}`;

  const frame = $('#pdf');
  frame.addEventListener('load', () => { $('#loading').hidden = true; });
  setTimeout(() => { $('#loading').hidden = true; }, 2500);
  frame.src = `${init.pdfUrl}#toolbar=0&navpanes=0&view=FitH`;

  const sel = $('#printer');
  sel.append(new Option('מדפסת ברירת המחדל של המחשב', ''));
  for (const p of init.printers) sel.append(new Option(p.label, p.name));
  if (init.prefs.deviceName && init.printers.some((p) => p.name === init.prefs.deviceName)) sel.value = init.prefs.deviceName;
  $('#color').value = init.prefs.color ? 'color' : 'bw';

  const buttons = ['#btn-print', '#btn-pdf', '#btn-cancel'].map((s) => $(s));
  const busy = (b) => buttons.forEach((x) => { x.disabled = b; });

  $('#btn-print').addEventListener('click', async () => {
    busy(true);
    status('שולח למדפסת…');
    try {
      const r = await window.preview.print({
        deviceName: sel.value,
        copies: Number($('#copies').value) || 1,
        color: $('#color').value === 'color',
      });
      if (r && r.ok) {
        status('✓ נשלח להדפסה', 'ok');
        setTimeout(() => window.preview.close(), 900);
        return;
      }
      status(reasonText(r && r.reason), 'err');
    } catch (err) {
      status(reasonText(err && err.message), 'err');
    }
    busy(false);
  });

  $('#btn-pdf').addEventListener('click', async () => {
    busy(true);
    try {
      const r = await window.preview.savePdf();
      if (r && r.ok) status(`✓ נשמר: ${r.name}`, 'ok');
    } catch (err) {
      status(`השמירה לא הצליחה: ${err && err.message ? err.message : err}`, 'err');
    }
    busy(false);
  });

  const close = () => window.preview.close();
  $('#btn-cancel').addEventListener('click', close);
  $('#tb-close').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && document.activeElement && document.activeElement.tagName !== 'BUTTON') $('#btn-print').click();
  });
  $('#btn-print').focus();
})();
