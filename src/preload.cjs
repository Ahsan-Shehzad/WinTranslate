const { contextBridge, ipcRenderer } = require('electron');

const methods = [
  'translate', 'translate-image', 'ocr', 'transcribe', 'prepare', 'speak', 'handwriting',
  'acp-status', 'acp-login', 'acp-logout',
  'google-auth-status', 'google-auth-login', 'google-auth-logout',
  'snip', 'snip-settings', 'settings', 'theme', 'overlay', 'caption',
  'copy', 'paste', 'paste-image', 'save-file', 'google-tool'
];
const events = ['progress', 'snip-error', 'clipboard-translate', 'overlay-state', 'show-overlay', 'overlay-user-closed'];
const api = Object.fromEntries(methods.map(name => [name, value => ipcRenderer.invoke(name, value)]));
api.on = (name, listener) => {
  if (events.includes(name)) ipcRenderer.on(name, (_event, value) => listener(value));
};
contextBridge.exposeInMainWorld('wintranslate', api);
