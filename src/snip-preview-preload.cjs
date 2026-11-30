const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('snipPreview', {
  data: () => ipcRenderer.invoke('snip-preview-data'),
  ready: () => ipcRenderer.send('snip-preview-ready'),
  close: () => ipcRenderer.send('snip-preview-close'),
  copyText: original => ipcRenderer.invoke('snip-preview-copy-text', original),
  speakText: () => ipcRenderer.invoke('snip-preview-speak'),
  imageAction: (action, data) => ipcRenderer.invoke('snip-preview-image-action', { action, data }),
  onUpdate: listener => ipcRenderer.on('snip-preview-update', (_event, update) => listener(update))
});
