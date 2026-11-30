const { BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, screen } = require('electron');
const { writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { selectionGeometry, resultGeometry, groupBatches, parseBatch } = require('./snip-layout.cjs');

const selectionPage = join(__dirname, 'snip.html');
const resultPage = join(__dirname, 'snip-preview.html');
const language = /^(?:auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})$/;

function fromPage(event, page) {
  const expected = pathToFileURL(page).href;
  const actual = event.senderFrame?.url;
  const match = process.platform === 'win32' ? actual?.toLowerCase() === expected.toLowerCase() : actual === expected;
  return event.senderFrame === event.sender.mainFrame && match;
}

function createScreenSnip({ services, getMain, getCaption, windowOptions, protect }) {
  let capture;
  let preview;
  let preferences = { from: 'auto', to: 'zh-CN', engine: 'acp', model: 'gemini-3.8-flash', thoughtLevel: 'low', speed: 'normal' };

  function setPreferences(value) {
    if (!value || !language.test(value.from) || !language.test(value.to) || value.to === 'auto' ||
        !['acp', 'google'].includes(value.engine)) throw new Error('Choose valid screen snip languages.');
    preferences = {
      from: value.from,
      to: value.to,
      engine: value.engine,
      model: typeof value.model === 'string' && value.model ? value.model : 'gemini-3.8-flash',
      thoughtLevel: typeof value.thoughtLevel === 'string' && value.thoughtLevel ? value.thoughtLevel : 'low',
      speed: ['normal', 'slow', 'slower'].includes(value.speed) ? value.speed : 'normal'
    };
  }

  function restoreMain(state) {
    const main = getMain();
    if (!state?.mainWasVisible || !main || main.isDestroyed() || main.isVisible()) return;
    if (state.mainWasFocused) main.show();
    else main.showInactive();
  }

  function endSelection(restore) {
    const active = capture;
    if (!active) return;
    capture = null;
    for (const { window } of active.windows.values()) {
      if (!window.isDestroyed()) window.destroy();
    }
    const caption = getCaption();
    if (active.captionWasVisible && caption && !caption.isDestroyed()) caption.showInactive();
    if (restore) restoreMain(active);
  }

  function endPreview(restore) {
    if (!preview) return;
    const current = preview;
    preview = null;
    current.abort.abort();
    if (!current.window.isDestroyed()) current.window.destroy();
    if (restore) restoreMain(current.previous);
  }

  async function start(options) {
    if (options) setPreferences(options);
    if (capture) return;
    const main = getMain();
    if (!main || main.isDestroyed()) return;

    const previous = preview?.previous;
    endPreview(false);
    const caption = getCaption();
    const active = {
      windows: new Map(),
      mainWasVisible: previous?.mainWasVisible || (main.isVisible() && !main.isMinimized()),
      mainWasFocused: previous?.mainWasFocused || main.isFocused(),
      captionWasVisible: caption?.isVisible(),
      preferences
    };
    capture = active;
    if (active.mainWasVisible && !main.isMinimized()) main.hide();
    if (active.captionWasVisible) caption.hide();
    try {
      // Give the compositor time to remove WinTranslate's windows from the frame.
      await new Promise(resolve => setTimeout(resolve, 160));
      const displays = screen.getAllDisplays();
      const thumbnailSize = {
        width: Math.max(...displays.map(display => Math.ceil(display.size.width * display.scaleFactor))),
        height: Math.max(...displays.map(display => Math.ceil(display.size.height * display.scaleFactor)))
      };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
      if (capture !== active) return;
      const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
      for (const display of displays) {
        const source = sources.find(item => item.display_id === String(display.id)) ?? (displays.length === 1 ? sources[0] : undefined);
        if (!source || source.thumbnail.isEmpty()) continue;
        const window = protect(new BrowserWindow({
          ...windowOptions('snip-preload.cjs'), ...display.bounds, frame: false, thickFrame: false, skipTaskbar: true,
          resizable: false, movable: false, enableLargerThanScreen: true, backgroundColor: '#11131a', show: false
        }));
        window.setAlwaysOnTop(true, 'screen-saver');
        active.windows.set(window.webContents.id, { window, display: display.bounds, image: source.thumbnail });
        window.on('closed', () => { if (capture === active) endSelection(true); });
        window.once('ready-to-show', () => {
          if (display.id === cursorDisplay) window.show();
          else window.showInactive();
          window.setBounds(display.bounds);
        });
        window.loadFile(selectionPage).catch(() => { if (capture === active) endSelection(true); });
      }
      if (!active.windows.size) throw new Error('No display could be captured.');
    } catch (error) {
      if (capture !== active) return;
      endSelection(true);
      throw new Error('Screen capture failed. ' + error.message);
    }
  }

  function openPreview(entry, selection) {
    const previous = capture;
    let window;
    try {
      const image = entry.image.crop(selection.crop);
      const geometry = resultGeometry(selection.region, entry.display);
      endSelection(false);
      window = protect(new BrowserWindow({
        ...windowOptions('snip-preview-preload.cjs'), ...geometry.bounds,
        frame: false, thickFrame: false, skipTaskbar: true, transparent: true, hasShadow: false,
        resizable: false, movable: false, enableLargerThanScreen: true, show: false
      }));
      const state = { window, image, geometry, previous, abort: new AbortController(), translated: [], ready: false };
      preview = state;
      window.setShape([geometry.picture, geometry.toolbar]);
      window.setAlwaysOnTop(true, 'screen-saver');
      window.on('closed', () => { if (preview === state) endPreview(true); });
      window.loadFile(resultPage).catch(() => { if (preview === state) endPreview(true); });
    } catch (error) {
      if (capture === previous) endSelection(false);
      window?.destroy();
      restoreMain(previous);
      getMain()?.webContents.send('snip-error', 'Could not open the screen snip. ' + error.message);
    }
  }

  function send(state, update) {
    if (preview === state && !state.window.isDestroyed()) state.window.webContents.send('snip-preview-update', update);
  }

  async function translatePreview(state) {
    const { from, to, engine, model, thoughtLevel } = state.previous.preferences;
    const { signal } = state.abort;
    const run = text => services.translate({ text: text.slice(0, 5000), from, to, engine, model, thoughtLevel }, signal);
    try {
      const image = new Uint8Array(state.image.toPNG());
      const regions = await services.ocr({ image, source: from, layout: true });
      signal.throwIfAborted();
      if (!regions.length) {
        send(state, { status: 'No readable text', done: true });
        return;
      }
      send(state, { status: 'Translating…' });

      for (const batch of groupBatches(regions)) {
        signal.throwIfAborted();
        let results;
        if ((engine === 'acp' || batch.length > 1) && !batch.some(region => /\[\[\d+\]\]/.test(region.text))) {
          try {
            const response = await services.translateSnipBatch({ image, regions: batch, from, to, engine, model, thoughtLevel }, signal);
            results = parseBatch(response.text, batch.length);
          } catch {
            signal.throwIfAborted();
          }
        }
        for (const [index, region] of batch.entries()) {
          signal.throwIfAborted();
          const text = results?.[index] || (await run(region.text)).text;
          signal.throwIfAborted();
          const item = { boxes: region.boxes, text, original: region.text };
          state.translated.push(item);
          send(state, { region: item });
        }
      }
      send(state, { status: 'Translated', done: true });
    } catch (error) {
      if (!signal.aborted) send(state, {
        status: state.translated.length ? 'Partially translated' : 'Could not translate',
        detail: error.message, done: true
      });
    }
  }

  function selectEntry(event) {
    return fromPage(event, selectionPage) ? capture?.windows.get(event.sender.id) : undefined;
  }

  function previewEntry(event) {
    return preview?.window.webContents === event.sender && fromPage(event, resultPage) ? preview : undefined;
  }

  ipcMain.handle('snip-image', event => selectEntry(event)?.image.toDataURL());
  ipcMain.on('snip-cancel', event => { if (selectEntry(event)) endSelection(true); });
  ipcMain.on('snip-select', (event, region) => {
    const entry = selectEntry(event);
    if (!entry) return;
    const selection = selectionGeometry(region, entry.display, entry.image.getSize());
    if (selection) openPreview(entry, selection);
  });

  ipcMain.handle('snip-preview-data', event => {
    const state = previewEntry(event);
    if (!state) return null;
    const { picture, toolbar } = state.geometry;
    return {
      image: state.image.toDataURL(),
      picture,
      toolbar,
      speed: state.previous.preferences.speed || 'normal'
    };
  });
  ipcMain.on('snip-preview-ready', event => {
    const state = previewEntry(event);
    if (!state || state.ready) return;
    state.ready = true;
    state.window.show();
    void translatePreview(state);
  });
  ipcMain.on('snip-preview-close', event => { if (previewEntry(event)) endPreview(true); });
  ipcMain.handle('snip-preview-copy-text', (event, original) => {
    const state = previewEntry(event);
    if (!state?.translated.length) return false;
    clipboard.writeText(state.translated.map(item => original ? item.original : item.text).join('\n'));
    return true;
  });
  ipcMain.handle('snip-preview-speak', async event => {
    const state = previewEntry(event);
    if (!state?.translated.length) return null;
    const text = state.translated.map(item => item.text).filter(Boolean).join('\n').slice(0, 5000);
    if (!text) return null;
    return services.speak({ text, language: state.previous.preferences.to, slow: false });
  });
  ipcMain.handle('snip-preview-image-action', async (event, { action, data }) => {
    const state = previewEntry(event);
    if (!state || !(data instanceof Uint8Array) || data.byteLength > 50_000_000) return false;
    const bytes = Buffer.from(data);
    if (action === 'copy') {
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) return false;
      clipboard.writeImage(image);
      return true;
    }
    if (action !== 'save') return false;
    const result = await dialog.showSaveDialog(state.window, {
      defaultPath: 'WinTranslate screen snip.png',
      filters: [{ name: 'PNG image', extensions: ['png'] }]
    });
    if (result.canceled) return false;
    await writeFile(result.filePath, bytes);
    return true;
  });

  return {
    start, setPreferences,
    close(restore = false) {
      endSelection(restore);
      endPreview(restore);
    }
  };
}

module.exports = { createScreenSnip };
