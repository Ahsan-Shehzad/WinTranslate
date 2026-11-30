const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('overlay', {
  onCaption: listener => ipcRenderer.on('caption-update', (_event, value) => listener(value)),
  setInteractive: interactive => ipcRenderer.send('overlay-interactive', Boolean(interactive)),
  close: () => ipcRenderer.send('overlay-close')
});
