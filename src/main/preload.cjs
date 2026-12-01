const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dial', {
  load: () => ipcRenderer.invoke('dial:load'),
  save: (state) => ipcRenderer.invoke('dial:save', state),
  readSource: (kind, config, range) => ipcRenderer.invoke('dial:read-source', kind, config, range),
  fullscreen: (enabled) => ipcRenderer.invoke('dial:full-screen', enabled),
  openExternal: (url) => ipcRenderer.invoke('dial:open-source', url)
});
