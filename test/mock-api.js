// מחליף את החיבור לתהליך הראשי של התוכנה בקריאות לשרת הבדיקה
(() => {
  const call = (m) => async (...args) => {
    const r = await fetch(`/api/${m}`, { method: 'POST', body: JSON.stringify(args) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    return j.value;
  };
  const progressCbs = new Set();
  window.__updateMode = 'available';
  window.api = {
    getState: call('getState'), getNote: call('getNote'), addItem: call('addItem'), renameItem: call('renameItem'),
    moveItem: call('moveItem'), countDescendants: call('countDescendants'), deleteItem: call('deleteItem'),
    createNote: call('createNote'), saveNote: call('saveNote'), moveNote: call('moveNote'), deleteNote: call('deleteNote'),
    snapshot: call('snapshot'), listVersions: call('listVersions'),
    appInfo: async () => ({ version: '1.0.0', dataDir: '/tmp', recoveredFrom: null, smoke: true }),
    openDataFolder: async () => true,
    openReleasesPage: async () => { window.__openedReleases = true; },
    confirmStartup: async () => ({ source: 'bundled' }),
    editCommand: async (c) => { window.__lastEdit = c; return true; },
    printNote: async (n) => { window.__printed = n; return { ok: true }; },
    exportPdf: async (n) => { window.__exported = n; return { ok: true, name: 'B12.pdf', folder: 'C:\\Users\\user\\Documents' }; },
    openExport: async () => true, showExport: async () => true,
    feedbackStatus: async () => ({ configured: true }),
    sendFeedback: async (p) => { window.__feedback = p; await new Promise((r) => setTimeout(r, 300)); return { ok: true, number: 1 }; },
    captureWindow: async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#1f6f5c'; g.fillRect(0, 0, 640, 400); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('screenshot', 200, 210); return c.toDataURL(); },
    exportBackup: call('__exportBackup'), showBackupFile: async () => true, listAutoBackups: call('listAutoBackups'),
    pickBackupFile: call('__pickBackup'), inspectAutoBackup: call('__inspectAuto'), restoreBackup: call('__restore'),
    checkUpdate: async () => {
      if (window.__updateMode === 'available') return { status: 'available', kind: 'small', current: '1.0.2', latest: '1.0.3', notes: '## מה חדש\n- **העברת הערה** לנושא אחר\n- תיקוני באגים', asset: { name: 'x.asar', size: 412345 } };
      if (window.__updateMode === 'error') return { status: 'error', current: '1.0.0', message: 'net::ERR_CERT_AUTHORITY_INVALID' };
      return { status: 'latest', current: '1.0.0' };
    },
    downloadUpdate: async () => { for (let i = 1; i <= 4; i++) { await new Promise((r) => setTimeout(r, 60)); progressCbs.forEach((cb) => cb({ got: i * 2.5e7, total: 1e8 })); } return { ok: true }; },
    installUpdate: async () => { window.__installed = true; return true; },
    onUpdateProgress: (cb) => { progressCbs.add(cb); return () => progressCbs.delete(cb); },
    onFlushRequest: () => {},
    windowControls: {
      _m: false, _cbs: [],
      minimize: async () => { window.__minimized = true; },
      toggleMaximize: async function () { window.api.windowControls._m = !window.api.windowControls._m; return window.api.windowControls._m; },
      close: async () => { window.__closed = true; },
      isMaximized: async () => window.api.windowControls._m,
      onState: (cb) => {},
    },
  };
})();
