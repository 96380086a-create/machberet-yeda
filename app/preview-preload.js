'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('preview', {
  init: () => ipcRenderer.invoke('preview:init'),
  print: (opts) => ipcRenderer.invoke('preview:print', opts),
  savePdf: () => ipcRenderer.invoke('preview:savePdf'),
  close: () => ipcRenderer.invoke('preview:close'),
});
