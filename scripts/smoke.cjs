const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { _electron } = require('playwright-core');

async function smoke() {
  const output = resolve('test-results');
  mkdirSync(output, { recursive: true });
  const executablePath = process.env.WINTRANSLATE_TEST_EXE || require('electron');
  const snipOnly = process.env.WINTRANSLATE_TEST_SNIP_ONLY === '1';
  const args = [
    ...(process.env.WINTRANSLATE_TEST_EXE ? [] : [resolve('.')]),
    '--user-data-dir=' + resolve(output, 'profile'),
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...(process.env.WINTRANSLATE_TEST_AUDIO ? ['--use-file-for-fake-audio-capture=' + resolve(process.env.WINTRANSLATE_TEST_AUDIO)] : [])
  ];
  const desktop = await _electron.launch({ executablePath, args, env: process.env, timeout: 30000 });
  const errors = [];
  let window;
  try {
    window = await desktop.firstWindow();
    window.on('pageerror', error => errors.push(error.message));
    window.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
    await window.locator('#source-text').waitFor();
    await window.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('wintranslate-')) localStorage.removeItem(key);
      }
    });
    await window.reload();
    await window.locator('#source-language option[value="en"]').waitFor({ state: 'attached' });
    await window.evaluate(() => {
      const toast = document.querySelector('#toast');
      const observer = new MutationObserver(() => {
        if (!toast.hidden) console.debug('WinTranslate status: ' + toast.textContent);
      });
      observer.observe(toast, { attributes: true, childList: true, subtree: true });
    });
    window.on('console', message => {
      if (message.text().startsWith('WinTranslate status:')) console.log(message.text());
    });
    if (!snipOnly) {
      await window.locator('#engine-label').getByText(/Antigravity ACP/).waitFor();
      assert.equal(await window.locator('#source-language').inputValue(), 'en');
      assert.equal(await window.locator('#target-language').inputValue(), 'zh-CN');
      await window.screenshot({ path: resolve(output, 'translate-light.png') });
      await window.locator('#source-text').fill('Good morning, everyone.');
      await window.locator('#translate-text').click();
      await window.waitForFunction(() => /\p{Script=Han}/u.test(document.querySelector('#target-text').textContent), { timeout: 45000 });
      await window.locator('#star-translation').click();
      await window.locator('[data-page="library"]').click();
      await window.locator('#library-list').getByText('Good morning, everyone.').waitFor();
      console.log('Antigravity ACP English -> Chinese translation and phrasebook passed');

      await window.locator('#theme-toggle').click();
      await window.locator('html[data-theme="dark"]').waitFor();
      await window.locator('[data-page="translate"]').click();
      await window.screenshot({ path: resolve(output, 'translate-dark.png') });

      await window.locator('[data-mode="image"]').click();
      const image = await window.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 900;
        canvas.height = 135;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 900, 135);
        ctx.fillStyle = 'black';
        ctx.font = 'bold 45px Arial';
        ctx.fillText('Good morning, everyone.', 25, 85);
        return canvas.toDataURL().split(',')[1];
      });
      await window.locator('#image-file').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
      await window.locator('#image-result').getByText('Good morning, everyone.').waitFor({ timeout: 25000 });
      await window.locator('#image-result').getByRole('button', { name: 'Copy translation' }).waitFor({ timeout: 45000 });
      console.log('Local image OCR and translation passed');
      await window.locator('[data-mode="camera"]').click();
      await window.locator('#camera-toggle').click();
      await window.waitForFunction(() => document.querySelector('#camera-preview').videoWidth > 0, null, { timeout: 20000 });
      await window.locator('#camera-toggle').click();
      console.log('Camera permissions and preview passed');

      await window.locator('[data-page="conversation"]').click();
      await window.locator('#typed-message').fill('Good morning, everyone.');
      await window.getByRole('button', { name: 'Send', exact: true }).click();
      await window.locator('#conversation-log .translation').filter({ hasText: /\p{Script=Han}/u }).waitFor({ timeout: 45000 });
      await window.locator('#typed-speaker').selectOption('b');
      await window.locator('#typed-message').fill('大家早上好。');
      await window.getByRole('button', { name: 'Send', exact: true }).click();
      await window.locator('#conversation-log .translation').filter({ hasText: /morning/i }).waitFor({ timeout: 45000 });
      console.log('Two-way typed conversation passed');

      await window.locator('[data-page="captions"]').click();
      const overlayWindow = desktop.waitForEvent('window');
      await window.locator('#toggle-overlay').click();
      const overlay = await overlayWindow;
      await overlay.locator('#translation').getByText('WinTranslate overlay is ready').waitFor();
      await window.locator('#caption-position').selectOption('top');
      await overlay.locator('body[data-position="top"]').waitFor();
      const overlayState = await desktop.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('overlay.html'));
        return [window.isAlwaysOnTop(), window.isFocusable()];
      });
      assert.deepEqual(overlayState, [true, false]);
      await Promise.all([overlay.waitForEvent('close'), overlay.locator('#overlay-close').dispatchEvent('click')]);
      await window.locator('#toggle-overlay').getByText('Show overlay').waitFor();
      console.log('Always-on-top overlay, preview, close button, and position controls passed');

      if (process.env.WINTRANSLATE_TEST_AUDIO) {
        await window.locator('#start-captions').click();
        await window.locator('#caption-status').getByText('Listening…').waitFor({ timeout: 120000 });
        const tCapStart = Date.now();
        const captionWindow = desktop.windows().find(item => item.url().endsWith('overlay.html')) || await desktop.waitForEvent('window');
        await captionWindow.locator('#translation').filter({ hasText: /\p{Script=Han}/u }).waitFor({ timeout: 30000 });
        console.log('First live caption appeared on overlay in', Date.now() - tCapStart, 'ms after Listening');
        await window.locator('#caption-log .translation').filter({ hasText: /\p{Script=Han}/u }).first().waitFor({ timeout: 30000 });
        const tStop = Date.now();
        await Promise.all([
          captionWindow.waitForEvent('close'),
          window.locator('#start-captions').click()
        ]);
        await window.locator('#start-captions').getByText('Start captions').waitFor({ timeout: 5000 });
        console.log('Stopped captions and closed overlay in', Date.now() - tStop, 'ms');
      }
    }

    if (!process.env.WINTRANSLATE_SKIP_SNIP) {
      const point = await desktop.evaluate(async ({ BrowserWindow, clipboard, screen }) => {
        let text = '';
        let image;
        clipboard.writeText = value => { text = value; };
        clipboard.readText = () => text;
        clipboard.writeImage = value => { image = value; };
        clipboard.readImage = () => image;
        const { x, y } = screen.getPrimaryDisplay().bounds;
        const window = new BrowserWindow({ x: x + 18, y: y + 36, width: 665, height: 226, frame: false, alwaysOnTop: true, focusable: false, skipTaskbar: true });
        const html = '<body style="background:#fff;color:#131923;font:bold 37px Arial;padding:12px 18px">' +
          '<div>Good morning, everyone.</div><div style="margin-top:40px">Close the window.</div></body>';
        await window.loadURL('data:text/html,' + encodeURIComponent(html));
        return { x, y, id: window.id };
      });
      const snipWindow = desktop.waitForEvent('window');
      await window.evaluate(() => window.wintranslate.snip());
      const snip = await snipWindow;
      await snip.waitForFunction(() => document.querySelector('#desktop').naturalWidth > 0);
      const position = await snip.evaluate(() => ({ x: screenX, y: screenY, innerWidth, innerHeight, outerWidth, outerHeight, devicePixelRatio }));
      const left = point.x - position.x + 27;
      const top = point.y - position.y + 48;
      await snip.mouse.move(left, top);
      await snip.mouse.down();
      await snip.mouse.move(left + 615, top + 161, { steps: 10 });
      const previewWindow = desktop.waitForEvent('window');
      await snip.mouse.up();
      const preview = await previewWindow;
      await preview.locator('#status').getByText('Translated', { exact: true }).waitFor({ timeout: 60000 });
      await preview.getByRole('button', { name: 'Copy text' }).click();
      await preview.locator('#status').getByText('Text copied').waitFor();
      const text = await desktop.evaluate(({ clipboard }) => clipboard.readText());
      assert.match(text, /\p{Script=Han}/u);
      await Promise.all([preview.waitForEvent('close'), preview.keyboard.down('Escape').catch(error => {
        if (!preview.isClosed()) throw error;
      })]);
      await desktop.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), point.id);
      console.log('Screen snip translation passed');
    }
    if (snipOnly) return;

    await window.locator('[data-page="settings"]').click();
    await window.locator('#engine-setting').selectOption('google');
    await window.locator('[data-page="translate"]').click();
    await window.locator('[data-mode="text"]').click();
    await window.locator('#source-text').fill('This is a test.');
    await window.locator('#target-text:not(.placeholder)').filter({ hasText: /\p{Script=Han}/u }).waitFor({ timeout: 30000 });
    await window.locator('#source-language').selectOption('zh-CN');
    await window.locator('#target-language').selectOption('en');
    await window.locator('#source-text').fill('这是一个测试。');
    await window.locator('#target-text:not(.placeholder)').filter({ hasText: /test/i }).waitFor({ timeout: 30000 });
    console.log('Both directions of Google Translate passed');
    assert.deepEqual(errors, []);
  } catch (error) {
    if (window && !window.isClosed()) {
      for (const selector of ['#toast', '#image-result', '#caption-status', '#conversation-status']) {
        const locator = window.locator(selector);
        if (await locator.isVisible()) console.error(selector, await locator.textContent());
      }
      await window.screenshot({ path: resolve(output, 'smoke-failure.png') }).catch(() => {});
    }
    throw error;
  } finally {
    await desktop.close();
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
