const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('snip', {
  image: () => ipcRenderer.invoke('snip-image'),
  select: region => ipcRenderer.send('snip-select', region),
  cancel: () => ipcRenderer.send('snip-cancel')
});
