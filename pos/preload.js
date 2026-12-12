const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('posNative', {
  load: () => ipcRenderer.sendSync('db:load'),
  save: (json) => ipcRenderer.invoke('db:save', json),
  savePDF: (name) => ipcRenderer.invoke('pdf:save', name),
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
});
