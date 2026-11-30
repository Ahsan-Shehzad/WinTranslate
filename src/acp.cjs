const { existsSync } = require('node:fs');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const readline = require('node:readline');

const MAX_TURNS_PER_SESSION = 25;

function findAgyBinary() {
  if (process.env.AGY_PATH && existsSync(process.env.AGY_PATH)) return process.env.AGY_PATH;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const candidate = join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (existsSync(candidate)) return candidate;
  }
  return 'agy';
}

function cleanEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  const bypass = ['localhost', '127.0.0.1', '::1', '<local>'];
  for (const key of ['NO_PROXY', 'no_proxy']) {
    const existing = env[key] ? env[key].split(',').map(item => item.trim()).filter(Boolean) : [];
    env[key] = [...new Set([...existing, ...bypass])].join(',');
  }
  return env;
}

function formatLanguage(code) {
  if (!code || code === 'auto') return 'the auto-detected source language';
  const specials = {
    'zh-CN': 'Simplified Chinese (zh-CN)',
    'zh-TW': 'Traditional Chinese (zh-TW)',
    yue: 'Cantonese (yue)',
    iw: 'Hebrew (he)',
    jw: 'Javanese (jv)'
  };
  if (Object.hasOwn(specials, code)) return specials[code];
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    return name ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

function buildTranslationPrompt(text, from, to, details) {
  const fromLabel = formatLanguage(from);
  const toLabel = formatLanguage(to);
  if (/^\s*\[\[1\]\]/u.test(text) && /\[\[\d+\]\]/u.test(text)) {
    return (
      `Translate each numbered item from ${fromLabel} into ${toLabel}. ` +
      'Keep every [[N]] marker at the start of its item and output ONLY the translated items in the same [[N]] format, with no explanation.\n\n' +
      text
    );
  }
  if (details) {
    const wantDict = text.length <= 45 && !/\n/.test(text);
    const schema = wantDict
      ? '{"text":"...","detected":"<BCP-47 code>","alternatives":["..."],"dictionary":[{"part":"noun","terms":["..."]}]}'
      : '{"text":"...","detected":"<BCP-47 code>","alternatives":["..."]}';
    return (
      `Translate from ${fromLabel} into ${toLabel}. ` +
      `Reply ONLY with valid JSON matching ${schema} (no markdown code fences or commentary). ` +
      (wantDict
        ? 'Include up to 4 concise alternatives and brief dictionary entries if applicable, or empty arrays.'
        : 'Include up to 3 natural alternative phrasings for short phrases, or an empty array for long text.') +
      '\n\nText:\n' + text
    );
  }
  return (
    `Translate the following text from ${fromLabel} into ${toLabel}. ` +
    'Preserve meaning, tone, numbers, and line breaks. Output ONLY the translation, with no quotes, markdown fences, or explanation.\n\n' +
    text
  );
}

function detectImageMime(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return 'image/png';
}

function parseImageJson(raw, fallbackFrom) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (typeof parsed?.text === 'string' && parsed.text.trim()) {
        return {
          original: typeof parsed.original === 'string' ? parsed.original.trim() : '',
          text: parsed.text.trim(),
          detected: typeof parsed.detected === 'string' ? parsed.detected.trim() : (fallbackFrom === 'auto' ? '' : fallbackFrom)
        };
      }
    } catch {}
  }
  if (!cleaned) throw new Error('Antigravity ACP returned an empty image translation.');
  return { original: '', text: cleaned, detected: fallbackFrom === 'auto' ? '' : fallbackFrom };
}

function parseAcpResponse(raw, details, fallbackFrom) {
  const cleaned = raw.trim();
  if (!cleaned) throw new Error('Antigravity ACP returned an empty translation.');
  if (!details) return { text: cleaned, detected: fallbackFrom === 'auto' ? '' : fallbackFrom };
  const stripped = cleaned.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(stripped.slice(start, end + 1));
      if (typeof parsed?.text === 'string' && parsed.text.trim()) {
        const result = {
          text: parsed.text.trim(),
          detected: typeof parsed.detected === 'string' ? parsed.detected.trim() : (fallbackFrom === 'auto' ? '' : fallbackFrom)
        };
        if (Array.isArray(parsed.alternatives)) {
          result.alternatives = [...new Set(parsed.alternatives.filter(item => typeof item === 'string' && item.trim() && item.trim() !== result.text))].slice(0, 6);
        }
        if (Array.isArray(parsed.dictionary)) {
          result.dictionary = parsed.dictionary
            .filter(group => typeof group?.part === 'string' && Array.isArray(group?.terms) && group.terms.length)
            .map(group => ({ part: group.part.trim(), terms: group.terms.filter(term => typeof term === 'string').slice(0, 8) }))
            .filter(group => group.part && group.terms.length)
            .slice(0, 5);
        }
        return result;
      }
    } catch {}
  }
  return { text: cleaned, detected: fallbackFrom === 'auto' ? '' : fallbackFrom };
}

/**
 * Manages a persistent Antigravity ACP (`agy acp`) stdio JSON-RPC client for translation and Google login.
 */
class AcpTranslator {
  constructor({ spawnProcess = spawn, binaryPath, cwd = tmpdir(), progress = () => {} } = {}) {
    this.spawnProcess = spawnProcess;
    this.binaryPath = binaryPath || findAgyBinary();
    this.cwd = cwd;
    this.progress = progress;
    this.pending = new Map();
    this.nextId = 1;
    this.queue = Promise.resolve();
    this.turns = 0;
    this.closed = false;
  }

  ensureProcess() {
    if (this.closed) throw new Error('Antigravity ACP client is closed.');
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const child = this.spawnProcess(
        this.binaryPath,
        ['acp', '--disable-telemetry', '--include-default-customizations=false'],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: cleanEnv() }
      );
      this.child = child;
      this.stderr = '';
      child.stderr?.on('data', chunk => {
        this.stderr = (this.stderr + chunk.toString()).slice(-2000);
      });
      const rl = readline.createInterface({ input: child.stdout });
      this.rl = rl;
      rl.on('line', line => this.handleLine(line));

      const cleanup = reason => {
        if (this.child !== child) return;
        this.child = null;
        this.initPromise = null;
        this.session = null;
        this.rl?.close();
        this.rl = null;
        const err = reason instanceof Error ? reason : new Error(reason || 'Antigravity ACP stopped.');
        for (const task of this.pending.values()) task.reject(err);
        this.pending.clear();
      };
      child.once('error', error => {
        const message = error.code === 'ENOENT'
          ? 'Antigravity CLI (agy) was not found. Install Antigravity or switch to Google Translate.'
          : 'Could not start Antigravity ACP: ' + error.message;
        cleanup(new Error(message));
      });
      child.once('exit', code => cleanup(new Error(`Antigravity ACP exited (${code}).`)));

      this.progress({ kind: 'acp', label: 'Connecting to Antigravity ACP' });
      const init = await this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'wintranslate', version: '1.3.0' }
      }, 20000);
      this.agentInfo = init;
      return init;
    })().catch(error => {
      this.resetProcess();
      throw error;
    });
    return this.initPromise;
  }

  resetProcess() {
    this.rl?.close();
    this.rl = null;
    if (this.child && !this.child.killed) this.child.kill();
    this.child = null;
    this.initPromise = null;
    this.session = null;
    this.turns = 0;
  }

  handleLine(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === 'session/update' && msg.params?.sessionId === this.activeTurn?.sessionId) {
      const update = msg.params.update;
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
        this.activeTurn.chunks.push(update.content.text);
      }
      return;
    }
    if (msg.id != null && this.pending.has(msg.id)) {
      const task = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(task.timer);
      if (msg.error) task.reject(new Error(msg.error.message || 'Antigravity ACP request failed.'));
      else task.resolve(msg.result);
    }
  }

  request(method, params, timeoutMs = 45000) {
    if (!this.child?.stdin?.writable) return Promise.reject(new Error('Antigravity ACP is not running.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`Antigravity ACP timed out during ${method}.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  notify(method, params) {
    if (!this.child?.stdin?.writable) return;
    try {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    } catch {}
  }

  async ensureSession(model = 'gemini-3.8-flash', thoughtLevel = 'low') {
    await this.ensureProcess();
    if (!this.session || this.turns >= MAX_TURNS_PER_SESSION) {
      const created = await this.request('session/new', { cwd: this.cwd, mcpServers: [] }, 30000);
      this.session = {
        id: created.sessionId,
        tier: created._meta?.antigravity?.tier || null,
        models: created.models?.availableModels || [],
        configOptions: created.configOptions || [],
        model: created.configOptions?.find(item => item.id === 'model')?.currentValue || '',
        thoughtLevel: created.configOptions?.find(item => item.id === 'thought_level')?.currentValue || ''
      };
      this.turns = 0;
    }
    if (model && this.session.model !== model) {
      await this.request('session/set_config_option', {
        sessionId: this.session.id, configId: 'model', value: model
      }, 15000).catch(() => {});
      this.session.model = model;
    }
    if (thoughtLevel && this.session.thoughtLevel !== thoughtLevel) {
      await this.request('session/set_config_option', {
        sessionId: this.session.id, configId: 'thought_level', value: thoughtLevel
      }, 15000).catch(() => {});
      this.session.thoughtLevel = thoughtLevel;
    }
    return this.session;
  }

  enqueue(fn) {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => {});
    return next;
  }

  status() {
    return this.enqueue(async () => {
      try {
        const session = await this.ensureSession();
        return {
          available: true,
          authenticated: true,
          tier: session.tier?.name || 'Connected',
          models: session.models
        };
      } catch (error) {
        const notInstalled = /not found/i.test(error.message);
        return {
          available: !notInstalled,
          authenticated: false,
          tier: '',
          models: [],
          error: error.message
        };
      }
    });
  }

  login() {
    return this.enqueue(async () => {
      await this.ensureProcess();
      await this.request('authenticate', { methodId: 'oauth-personal' }, 180000);
      this.session = null;
      this.turns = 0;
      const session = await this.ensureSession();
      return {
        available: true,
        authenticated: true,
        tier: session.tier?.name || 'Connected',
        models: session.models
      };
    });
  }

  logout() {
    return this.enqueue(async () => {
      await this.ensureProcess();
      await this.request('logout', {}, 15000).catch(() => {});
      this.session = null;
      this.turns = 0;
      return { available: true, authenticated: false, tier: '' };
    });
  }

  runSessionPrompt(prompt, { model = 'gemini-3.8-flash', thoughtLevel = 'low', signal } = {}) {
    signal?.throwIfAborted();
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      const session = await this.ensureSession(model, thoughtLevel);
      signal?.throwIfAborted();
      const turn = { sessionId: session.id, chunks: [] };
      this.activeTurn = turn;
      const onAbort = () => this.notify('session/cancel', { sessionId: session.id });
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        this.turns++;
        await this.request('session/prompt', { sessionId: session.id, prompt }, 60000);
        signal?.throwIfAborted();
        return turn.chunks.join('');
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? new Error('Translation cancelled.');
        this.session = null;
        throw error;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (this.activeTurn === turn) this.activeTurn = null;
      }
    });
  }

  async translate(text, from, to, { details = false, model = 'gemini-3.8-flash', thoughtLevel = 'low', signal } = {}) {
    const raw = await this.runSessionPrompt(
      [{ type: 'text', text: buildTranslationPrompt(text, from, to, details) }],
      { model, thoughtLevel, signal }
    );
    return parseAcpResponse(raw, details, from);
  }

  async translateImage(image, from, to, { model = 'gemini-3.8-flash', thoughtLevel = 'low', signal } = {}) {
    const fromLabel = formatLanguage(from);
    const toLabel = formatLanguage(to);
    const mimeType = detectImageMime(image);
    const data = Buffer.from(image).toString('base64');
    const instruction =
      `Read ALL visible text in this image verbatim (including very small text, UI labels, code, and dark-mode text) ` +
      `from ${fromLabel}, then translate it into ${toLabel}. ` +
      'Reply ONLY with valid JSON matching {"original":"<exact extracted text with line breaks>","text":"<translated text with line breaks>","detected":"<BCP-47 source code>"} (no markdown fences). ' +
      'If there is no readable text in the image, return {"original":"","text":"","detected":""}.';
    const raw = await this.runSessionPrompt(
      [{ type: 'image', data, mimeType }, { type: 'text', text: instruction }],
      { model, thoughtLevel, signal }
    );
    return parseImageJson(raw, from);
  }

  async translateSnipBatch(image, regions, from, to, { model = 'gemini-3.8-flash', thoughtLevel = 'low', signal } = {}) {
    const fromLabel = formatLanguage(from);
    const toLabel = formatLanguage(to);
    const mimeType = detectImageMime(image);
    const data = Buffer.from(image).toString('base64');
    const numbered = regions.map((region, index) => `[[${index + 1}]] ${region.text}`).join('\n');
    const instruction =
      `The attached image is a screen snip. Below are OCR draft regions numbered [[1]]..[[${regions.length}]]. ` +
      `Read the actual text directly from the image pixels (fixing any OCR errors, dropped characters, or small-font misreads in the draft), ` +
      `and translate each item from ${fromLabel} into ${toLabel}. ` +
      'Keep every [[N]] marker at the start of its item and output ONLY the translated [[N]] items, with no markdown fences or explanation.\n\n' +
      numbered;
    const raw = await this.runSessionPrompt(
      [{ type: 'image', data, mimeType }, { type: 'text', text: instruction }],
      { model, thoughtLevel, signal }
    );
    return { text: raw.trim(), detected: from === 'auto' ? '' : from };
  }

  close() {
    this.closed = true;
    this.resetProcess();
  }
}

module.exports = { AcpTranslator, buildTranslationPrompt, parseAcpResponse, parseImageJson, detectImageMime, findAgyBinary };
