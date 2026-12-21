'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  getState: call('db:getState'),
  getNote: call('db:getNote'),
  addItem: call('db:addItem'),
  renameItem: call('db:renameItem'),
  moveItem: call('db:moveItem'),
  countDescendants: call('db:countDescendants'),
  deleteItem: call('db:deleteItem'),
  createNote: call('db:createNote'),
  saveNote: call('db:saveNote'),
  moveNote: call('db:moveNote'),
  deleteNote: call('db:deleteNote'),
  snapshot: call('db:snapshot'),
  listVersions: call('db:listVersions'),

  appInfo: call('app:info'),
  openDataFolder: call('app:openDataFolder'),
  openReleasesPage: call('app:openReleasesPage'),
  confirmStartup: call('app:confirmStartup'),
  editCommand: call('edit:command'),
  printNote: call('note:print'),
  exportPdf: call('note:exportPdf'),
  openExport: call('note:openExport'),
  showExport: call('note:showExport'),
  feedbackStatus: call('feedback:status'),
  sendFeedback: call('feedback:send'),
  captureWindow: call('feedback:capture'),
  exportBackup: call('backup:export'),
  showBackupFile: call('backup:showFile'),
  listAutoBackups: call('backup:listAuto'),
  pickBackupFile: call('backup:pickFile'),
  inspectAutoBackup: call('backup:inspectAuto'),
  restoreBackup: call('backup:restore'),

  checkUpdate: call('update:check'),
  downloadUpdate: call('update:download'),
  installUpdate: call('update:install'),
  onUpdateProgress: (cb) => {
    const handler = (_e, p) => cb(p);
    ipcRenderer.on('update:progress', handler);
    return () => ipcRenderer.removeListener('update:progress', handler);
  },

  windowControls: {
    minimize: call('window:minimize'),
    toggleMaximize: call('window:toggleMaximize'),
    close: call('window:close'),
    isMaximized: call('window:isMaximized'),
    onState: (cb) => {
      ipcRenderer.on('window:state', (_e, st) => cb(st));
    },
  },

  onFlushRequest: (cb) => {
    ipcRenderer.on('app:flush', async () => {
      try {
        await cb();
      } finally {
        ipcRenderer.send('app:flushed');
      }
    });
  },
});
