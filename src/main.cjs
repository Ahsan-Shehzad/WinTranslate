const { app, BrowserWindow, Menu, clipboard, dialog, globalShortcut, ipcMain, nativeImage, nativeTheme, net, screen, session, shell } = require('electron');
const { writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { EnvHttpProxyAgent, fetch: proxyFetch } = require('undici');
const { createServices } = require('./services.cjs');
const { createScreenSnip } = require('./screen-snip.cjs');

const mainPage = join(__dirname, 'index.html');
const samePage = (a, b) => process.platform === 'win32' ? a?.toLowerCase() === b?.toLowerCase() : a === b;
let mainWindow;
let overlay;
let loginWindow;
let screenSnip;
let services;
let currentCaption = { text: '', original: '', listening: false };
let overlayOptions = {};
const shortcuts = { snip: 'CommandOrControl+Alt+S', clipboard: 'CommandOrControl+Alt+T', overlay: 'CommandOrControl+Alt+L' };
const registered = {};
const googleAuthCookies = new Set(['SID', 'SAPISID', '__Secure-1PSID', '__Secure-3PSID']);

function notify(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
}

function windowOptions(preload) {
  return {
    webPreferences: {
      preload: preload ? join(__dirname, preload) : undefined,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false
    }
  };
}

function protect(window) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  return window;
}

async function googleAuthStatus() {
  const cookies = await session.defaultSession.cookies.get({ domain: '.google.com' });
  const signedIn = cookies.some(cookie => googleAuthCookies.has(cookie.name) && Boolean(cookie.value));
  return { signedIn };
}

function openGoogleLogin() {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return Promise.resolve(googleAuthStatus());
  }
  return new Promise(resolve => {
    let settled = false;
    const finish = async () => {
      if (settled) return;
      settled = true;
      const status = await googleAuthStatus().catch(() => ({ signedIn: false }));
      if (loginWindow && !loginWindow.isDestroyed()) loginWindow.close();
      loginWindow = null;
      resolve(status);
    };

    loginWindow = new BrowserWindow({
      ...windowOptions(),
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      title: 'Sign in with Google',
      width: 500,
      height: 680,
      autoHideMenuBar: true,
      show: false
    });
    loginWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    loginWindow.webContents.on('will-navigate', (event, targetUrl) => {
      try {
        const host = new URL(targetUrl).hostname;
        if (!host.endsWith('.google.com') && host !== 'google.com' && !host.endsWith('.youtube.com') && !host.endsWith('.gstatic.com')) {
          event.preventDefault();
        }
      } catch {
        event.preventDefault();
      }
    });
    loginWindow.webContents.on('did-navigate', async (_event, targetUrl) => {
      try {
        const parsed = new URL(targetUrl);
        if (parsed.hostname === 'translate.google.com') {
          const status = await googleAuthStatus();
          if (status.signedIn) await finish();
        }
      } catch {}
    });
    loginWindow.once('ready-to-show', () => loginWindow?.show());
    loginWindow.on('closed', () => {
      loginWindow = null;
      if (!settled) {
        settled = true;
        googleAuthStatus().then(resolve, () => resolve({ signedIn: false }));
      }
    });
    loginWindow.loadURL('https://accounts.google.com/ServiceLogin?continue=https://translate.google.com/');
  });
}

async function googleLogout() {
  const domains = ['.google.com', 'accounts.google.com', 'translate.google.com'];
  const allCookies = (await Promise.all(domains.map(domain => session.defaultSession.cookies.get({ domain })))).flat();
  await Promise.all(allCookies.map(cookie => {
    const host = cookie.domain.startsWith('.') ? cookie.domain.slice(1) : cookie.domain;
    const url = (cookie.secure ? 'https://' : 'http://') + host + (cookie.path || '/');
    return session.defaultSession.cookies.remove(url, cookie.name).catch(() => {});
  }));
  return { signedIn: false };
}

function createFetchWithCookies(baseFetch, useSessionCookies) {
  return async (url, options = {}) => {
    if (!useSessionCookies) return baseFetch(url, options);
    try {
      const host = new URL(url).hostname;
      if (host.endsWith('.google.com') || host === 'google.com' || host.endsWith('.googleapis.com')) {
        const cookies = await session.defaultSession.cookies.get({ url });
        if (cookies.length) {
          const headers = new Headers(options.headers || {});
          if (!headers.has('Cookie')) {
            headers.set('Cookie', cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; '));
          }
          options = { ...options, headers };
        }
      }
    } catch {}
    return baseFetch(url, options);
  };
}

function createWindow() {
  mainWindow = protect(new BrowserWindow({
    ...windowOptions('preload.cjs'),
    title: 'WinTranslate', width: 1260, height: 870, minWidth: 810, minHeight: 620,
    icon: join(__dirname, 'wintranslate.ico'),
    autoHideMenuBar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#151821' : '#f9faff',
    show: false
  }));
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    screenSnip.close();
    overlay?.close();
    loginWindow?.close();
  });
  mainWindow.loadFile(mainPage);
}

function restoreMain() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function showOverlay(options) {
  overlayOptions = options;
  const display = screen.getAllDisplays().find(item => String(item.id) === options.display) ?? screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const overlayWidth = Math.min(width - 32, 1140);
  const overlayHeight = Math.min(250, Math.round(height / 3));
  const bounds = {
    x: x + Math.round((width - overlayWidth) / 2),
    y: options.position === 'top' ? y + 25 : y + height - overlayHeight - 28,
    width: overlayWidth,
    height: overlayHeight
  };
  if (overlay && !overlay.isDestroyed()) {
    overlay.setBounds(bounds);
    sendCaption();
    return;
  }
  overlay = protect(new BrowserWindow({
    ...windowOptions('overlay-preload.cjs'), ...bounds,
    transparent: true, frame: false, focusable: false, resizable: false,
    hasShadow: false, alwaysOnTop: true, skipTaskbar: true, show: false
  }));
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.on('closed', () => {
    overlay = null;
    notify('overlay-state', false);
  });
  overlay.webContents.on('did-finish-load', () => {
    if (overlay?.isDestroyed() === false) {
      sendCaption();
      overlay.showInactive();
      notify('overlay-state', true);
    }
  });
  overlay.loadFile(join(__dirname, 'overlay.html'));
}

function closeOverlay() {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.hide();
  overlay.close();
}

function sendCaption() {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('caption-update', { ...currentCaption, ...overlayOptions });
}

function addIpc() {
  function handle(name, callback) {
    ipcMain.handle(name, (event, value) => {
      if (event.sender !== mainWindow?.webContents || !samePage(event.senderFrame?.url, pathToFileURL(mainPage).href) ||
          event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid request.');
      return callback(value);
    });
  }

  for (const action of ['translate', 'ocr', 'transcribe', 'prepare', 'speak', 'handwriting']) {
    handle(action, services[action]);
  }
  handle('translate-image', payload => services.translateImage(payload));
  handle('acp-status', () => services.acpStatus());
  handle('acp-login', () => services.acpLogin());
  handle('acp-logout', () => services.acpLogout());
  handle('google-auth-status', () => googleAuthStatus());
  handle('google-auth-login', () => openGoogleLogin());
  handle('google-auth-logout', () => googleLogout());
  handle('snip', screenSnip.start);
  handle('snip-settings', screenSnip.setPreferences);
  handle('settings', async () => ({
    shortcuts: registered,
    googleAuth: await googleAuthStatus(),
    displays: screen.getAllDisplays().map(display => ({
      id: String(display.id), label: (display.label || 'Display') + ' · ' + display.size.width + ' × ' + display.size.height,
      primary: display.id === screen.getPrimaryDisplay().id
    }))
  }));
  handle('theme', mode => {
    if (['dark', 'light', 'system'].includes(mode)) nativeTheme.themeSource = mode;
  });
  handle('overlay', options => {
    if (!options?.show) return closeOverlay();
    showOverlay({
      display: typeof options.display === 'string' ? options.display : '',
      position: options.position === 'top' ? 'top' : 'bottom',
      size: Math.max(20, Math.min(56, Number(options.size) || 34)),
      bilingual: Boolean(options.bilingual)
    });
  });
  ipcMain.on('overlay-interactive', (event, interactive) => {
    if (overlay && !overlay.isDestroyed() && event.sender === overlay.webContents) {
      overlay.setIgnoreMouseEvents(!interactive, { forward: true });
    }
  });
  ipcMain.on('overlay-close', event => {
    if (overlay && !overlay.isDestroyed() && event.sender === overlay.webContents) {
      notify('overlay-user-closed');
      closeOverlay();
    }
  });
  handle('caption', caption => {
    currentCaption = {
      text: String(caption?.text ?? '').slice(0, 1200),
      original: String(caption?.original ?? '').slice(0, 1200),
      listening: Boolean(caption?.listening)
    };
    sendCaption();
  });
  handle('copy', value => {
    if (typeof value !== 'string' || value.length > 1_000_000) throw new Error('Invalid clipboard content.');
    clipboard.writeText(value);
  });
  handle('paste', () => clipboard.readText().slice(0, 5000));
  handle('paste-image', () => {
    const image = clipboard.readImage();
    if (image.isEmpty()) return null;
    const png = image.toPNG();
    if (png.byteLength > 18_000_000) throw new Error('Choose an image under 18 MB.');
    return new Uint8Array(png);
  });
  handle('save-file', async ({ type, value }) => {
    const png = type === 'png';
    if (png ? !(value instanceof Uint8Array) || value.byteLength > 18_000_000 :
      type !== 'txt' || typeof value !== 'string' || value.length > 1_000_000) throw new Error('Invalid export.');
    const extension = png ? 'png' : 'txt';
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: png ? 'Translated image.png' : 'WinTranslate transcript.txt',
      filters: [{ name: png ? 'PNG image' : 'Text file', extensions: [extension] }]
    });
    if (result.canceled) return false;
    await writeFile(result.filePath, png ? Buffer.from(value) : value);
    return true;
  });
  handle('google-tool', ({ tool, from, to, website, text }) => {
    const modes = { text: 'translate', document: 'docs', website: 'websites', image: 'images' };
    if (!Object.hasOwn(modes, tool)) throw new Error('Unknown Google Translate tool.');
    const url = new URL('https://translate.google.com/');
    const valid = code => typeof code === 'string' && /^(?:auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})$/.test(code);
    url.search = new URLSearchParams({ sl: valid(from) ? from : 'auto', tl: valid(to) && to !== 'auto' ? to : 'en', op: modes[tool] });
    if (tool === 'website' && website) {
      let address;
      try {
        address = new URL(/^[a-z]+:\/\//i.test(website) ? website : 'https://' + website);
        if (!['https:', 'http:'].includes(address.protocol) || !address.hostname.includes('.') || address.username || address.password) throw new Error();
      } catch {
        throw new Error('Enter a valid website address.');
      }
      url.pathname = '/translate';
      url.searchParams.set('u', address.href);
    }
    if (tool === 'text' && typeof text === 'string') url.searchParams.set('text', text.slice(0, 5000));
    return shell.openExternal(url.href);
  });
}

function upscaleImage(bytes) {
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) return { image: bytes, scale: 1 };
    const { width, height } = img.getSize();
    const maxDim = Math.max(width, height);
    if (!maxDim) return { image: bytes, scale: 1 };
    let scale = maxDim <= 1050 ? 3 : maxDim <= 1950 ? 2 : 1;
    if (scale > 1 && maxDim * scale > 4200) scale = Math.max(1, 4200 / maxDim);
    if (scale <= 1.05) return { image: bytes, scale: 1 };
    const resized = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' });
    return { image: new Uint8Array(resized.toPNG()), scale };
  } catch {
    return { image: bytes, scale: 1 };
  }
}

function normalizeImage(bytes) {
  const buf = Buffer.from(bytes);
  const isSupported =
    (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
    (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP');
  if (isSupported) return bytes;
  try {
    const img = nativeImage.createFromBuffer(buf);
    return img.isEmpty() ? bytes : new Uint8Array(img.toPNG());
  } catch {
    return bytes;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    screenSnip?.close();
    restoreMain();
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const dispatcher = process.env.HTTP_PROXY || process.env.HTTPS_PROXY ? new EnvHttpProxyAgent() : null;
    const baseFetch = dispatcher ? (url, options) => proxyFetch(url, { ...options, dispatcher }) : net.fetch;
    const fetch = createFetchWithCookies(baseFetch, Boolean(dispatcher));
    services = createServices(fetch, join(app.getPath('userData'), 'models'), progress => notify('progress', progress), {
      upscaleImage,
      normalizeImage
    });
    screenSnip = createScreenSnip({ services, getMain: () => mainWindow, getCaption: () => overlay, windowOptions, protect });
    const localMedia = (contents, permission, url) => contents === mainWindow?.webContents &&
      permission === 'media' && samePage(url, pathToFileURL(mainPage).href);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(details.isMainFrame && localMedia(contents, permission, details.requestingUrl));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => {
      return localMedia(contents, permission, details.requestingUrl || contents?.getURL()) && origin === 'file://';
    });
    addIpc();
    createWindow();
    const actions = {
      snip: () => screenSnip.start().catch(error => notify('snip-error', error.message)),
      clipboard: () => { restoreMain(); notify('clipboard-translate', clipboard.readText().slice(0, 5000)); },
      overlay: () => { if (overlay) closeOverlay(); else notify('show-overlay'); }
    };
    for (const [name, shortcut] of Object.entries(shortcuts)) {
      try { registered[name] = globalShortcut.register(shortcut, actions[name]); }
      catch { registered[name] = false; }
    }
  });

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    services?.close();
  });
}
