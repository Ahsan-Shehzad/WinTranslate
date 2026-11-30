const { mkdir } = require('node:fs/promises');
const { join } = require('node:path');
const { Worker } = require('node:worker_threads');
const { Converter } = require('opencc-js');
const { pinyin } = require('pinyin-pro');
const { AcpTranslator } = require('./acp.cjs');
const { WindowsOcrClient } = require('./win-ocr.cjs');
const { ocrLanguages, mergeWinOcrResults } = require('./ocr.cjs');

const languagePattern = /^(?:auto|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})$/;
const googleBatchexecute = 'https://translate.google.com/_/TranslateWebserverUi/data/batchexecute?rpcids=MkEWBc';
const googleTtsBatchexecute = 'https://translate.google.com/_/TranslateWebserverUi/data/batchexecute?rpcids=jQ1olc';
const googleEndpoints = ['https://translate.googleapis.com/translate_a/single', 'https://translate.google.com/translate_a/single'];
const browserUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const toSimplified = Converter({ from: 't', to: 'cn' });

function checkLanguage(code, allowAuto = false) {
  if (typeof code !== 'string' || !languagePattern.test(code) || (code === 'auto' && !allowAuto)) {
    throw new Error('Choose a supported language.');
  }
}

function isChinese(language) {
  return typeof language === 'string' && (language.startsWith('zh-') || language === 'zh' || language === 'yue');
}

function addRomanization(result, original, from, to) {
  if (!result) return result;
  const detectedFrom = result.detected || from;
  if (!result.romanized && isChinese(to) && /\p{Script=Han}/u.test(result.text)) {
    result.romanized = pinyin(toSimplified(result.text));
  }
  if (!result.sourceRomanized && isChinese(detectedFrom) && /\p{Script=Han}/u.test(original)) {
    result.sourceRomanized = pinyin(toSimplified(original));
  }
  return result;
}

function splitText(text, maxBytes = 1800) {
  const chunks = [];
  let current = '';
  let length = 0;
  for (const piece of text.match(/\S+|\s+/gu) ?? []) {
    const bytes = Buffer.byteLength(piece);
    if (length + bytes > maxBytes && current) {
      chunks.push(current);
      current = '';
      length = 0;
    }
    if (bytes > maxBytes) {
      for (const character of piece) {
        const size = Buffer.byteLength(character);
        if (length + size > maxBytes) {
          chunks.push(current);
          current = '';
          length = 0;
        }
        current += character;
        length += size;
      }
    } else {
      current += piece;
      length += bytes;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function parseTranslation(response, includeDetails = false) {
  if (!Array.isArray(response?.[0])) throw new Error('Google returned an unexpected translation response.');
  const text = response[0].filter(line => typeof line?.[0] === 'string').map(line => line[0]).join('');
  if (!text.trim()) throw new Error('Google returned an empty translation.');
  const result = { text, detected: typeof response[2] === 'string' ? response[2] : '' };
  if (includeDetails) {
    result.romanized = response[0].filter(line => typeof line?.[2] === 'string').map(line => line[2]).join(' ');
    result.sourceRomanized = response[0].filter(line => typeof line?.[3] === 'string').map(line => line[3]).join(' ');
    result.dictionary = (Array.isArray(response[1]) ? response[1] : []).flatMap(group => {
      if (typeof group?.[0] !== 'string' || !Array.isArray(group[1])) return [];
      return [{ part: group[0], terms: group[1].filter(term => typeof term === 'string').slice(0, 8) }];
    }).slice(0, 5);
    const alternatives = (Array.isArray(response[5]) ? response[5] : []).flatMap(group => {
      return Array.isArray(group?.[2]) ? group[2].map(item => item?.[0]).filter(item => typeof item === 'string' && item !== text) : [];
    });
    result.alternatives = [...new Set(alternatives)].slice(0, 6);
  }
  return result;
}

function parseBatchexecute(raw, includeDetails = false) {
  if (typeof raw !== 'string') throw new Error('Google returned an unexpected translation response.');
  const line = raw.split(/\r?\n/u).find(entry => entry.trim().startsWith('[['));
  if (!line) throw new Error('Google returned an unexpected translation response.');
  const outer = JSON.parse(line);
  const rpc = Array.isArray(outer) ? outer.find(entry => entry?.[0] === 'wrb.fr' && entry?.[1] === 'MkEWBc' && typeof entry?.[2] === 'string') : null;
  if (!rpc) throw new Error('Google returned an unexpected translation response.');
  const inner = JSON.parse(rpc[2]);
  const blocks = inner?.[1]?.[0];
  if (!Array.isArray(blocks) || !blocks.length) throw new Error('Google returned an empty translation.');

  const paragraphs = [];
  for (const block of blocks) {
    const segments = block?.[5];
    if (Array.isArray(segments) && segments.length) {
      let lineText = '';
      for (const segment of segments) {
        if (typeof segment?.[0] !== 'string') continue;
        if (lineText && segment[2] === true && !/^\s/u.test(segment[0]) && !/\s$/u.test(lineText)) {
          lineText += ' ';
        }
        lineText += segment[0];
      }
      if (lineText) paragraphs.push(lineText);
    } else if (typeof block?.[0] === 'string') {
      paragraphs.push(block[0]);
    }
  }
  const text = paragraphs.join('\n\n');
  if (!text.trim()) throw new Error('Google returned an empty translation.');

  const detected = typeof inner?.[2] === 'string' && inner[2]
    ? inner[2]
    : (typeof inner?.[1]?.[3] === 'string' ? inner[1][3] : '');
  const result = { text, detected };

  if (includeDetails) {
    const targetRoman = blocks.map(block => typeof block?.[1] === 'string' ? block[1] : '').filter(Boolean).join(' ');
    const sourceRoman = typeof inner?.[0]?.[0] === 'string' ? inner[0][0] : '';
    if (targetRoman) result.romanized = targetRoman;
    if (sourceRoman) result.sourceRomanized = sourceRoman;
    const dictGroups = Array.isArray(inner?.[3]?.[5]?.[0]) ? inner[3][5][0] : [];
    result.dictionary = dictGroups.flatMap(group => {
      if (typeof group?.[0] !== 'string' || !Array.isArray(group[1])) return [];
      const terms = group[1].map(item => typeof item?.[0] === 'string' ? item[0] : (typeof item === 'string' ? item : '')).filter(Boolean).slice(0, 8);
      return terms.length ? [{ part: group[0], terms }] : [];
    }).slice(0, 5);
  }
  return result;
}

function parseTtsBatchexecute(raw) {
  if (typeof raw !== 'string') throw new Error('No voice is available for this language.');
  const line = raw.split(/\r?\n/u).find(entry => entry.trim().startsWith('[['));
  if (!line) throw new Error('No voice is available for this language.');
  const outer = JSON.parse(line);
  const rpc = Array.isArray(outer) ? outer.find(entry => entry?.[0] === 'wrb.fr' && entry?.[1] === 'jQ1olc' && typeof entry?.[2] === 'string') : null;
  if (!rpc) throw new Error('No voice is available for this language.');
  const inner = JSON.parse(rpc[2]);
  if (typeof inner?.[0] !== 'string' || !inner[0]) throw new Error('No voice is available for this language.');
  return new Uint8Array(Buffer.from(inner[0], 'base64'));
}

class ModelWorker {
  constructor(create, progress) {
    this.create = create;
    this.progress = progress;
    this.pending = new Map();
    this.next = 0;
  }

  request(action, payload) {
    if (!this.worker) this.start();
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, action, payload }); }
      catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  start() {
    const worker = this.create();
    this.worker = worker;
    worker.on('message', ({ id, result, error, progress }) => {
      if (progress) return this.progress(progress);
      const task = this.pending.get(id);
      if (!task) return;
      this.pending.delete(id);
      if (error) task.reject(new Error(error));
      else task.resolve(result);
    });
    const reset = error => {
      if (this.worker !== worker) return;
      this.worker = null;
      for (const task of this.pending.values()) task.reject(error);
      this.pending.clear();
    };
    worker.on('error', reset);
    worker.on('exit', () => reset(new Error('The local speech/OCR engine stopped. Try again.')));
  }

  close() {
    if (this.worker?.terminate) this.worker.terminate();
    else this.worker?.kill();
  }
}

function createServices(fetch, cache, progress = () => {}, { acp, winOcr, upscaleImage, normalizeImage } = {}) {
  const worker = new ModelWorker(() => new Worker(join(__dirname, 'models.cjs'), { workerData: { cache } }), progress);
  const acpClient = acp ?? new AcpTranslator({ progress });
  const winOcrClient = winOcr === undefined ? (process.platform === 'win32' ? new WindowsOcrClient() : null) : winOcr;
  let interactiveTranslation;

  async function translateViaBatchexecute(chunk, from, to, includeDetails, signal) {
    const payload = encodeURIComponent(JSON.stringify([[['MkEWBc', JSON.stringify([[chunk, from, to, true], [null]]), null, 'generic']]]));
    const timeout = AbortSignal.timeout(10000);
    const response = await fetch(googleBatchexecute, {
      method: 'POST',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': browserUserAgent,
        Origin: 'https://translate.google.com',
        Referer: 'https://translate.google.com/'
      },
      body: 'f.req=' + payload
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Google Translate returned HTTP ' + response.status);
    }
    return parseBatchexecute(await response.text(), includeDetails);
  }

  async function translateViaSingle(chunk, from, to, includeDetails, signal) {
    const query = new URLSearchParams({ client: 'gtx', sl: from, tl: to, dt: 't', q: chunk });
    if (includeDetails) {
      query.append('dt', 'rm');
      if (chunk.length <= 80) {
        query.append('dt', 'bd');
        query.append('dt', 'at');
      }
    }
    let response;
    for (const endpoint of googleEndpoints) {
      try {
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(8500);
        response = await fetch(endpoint + '?' + query, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: { 'User-Agent': browserUserAgent }
        });
        if (response.ok) break;
        await response.body?.cancel();
      } catch {
        signal?.throwIfAborted();
        response = undefined;
      }
    }
    if (!response) throw new Error('Could not reach Google Translate. Check your connection or sign in to Google in Settings.');
    if (!response.ok) throw new Error('Google Translate is temporarily unavailable (' + response.status + '). Try signing in to Google in Settings or switching to Antigravity ACP.');
    return parseTranslation(await response.json(), includeDetails);
  }

  async function translateGoogle(text, from, to, details, signal) {
    const results = [];
    const chunks = splitText(text);
    const includeDetails = Boolean(details && chunks.length === 1);
    for (const chunk of chunks) {
      if (!chunk.trim()) {
        results.push({ text: chunk });
        continue;
      }
      let result;
      try {
        result = await translateViaBatchexecute(chunk.trim(), from, to, includeDetails, signal);
      } catch (batchError) {
        signal?.throwIfAborted();
        try {
          result = await translateViaSingle(chunk.trim(), from, to, includeDetails, signal);
        } catch (singleError) {
          signal?.throwIfAborted();
          throw singleError || batchError;
        }
      }
      result.text = (chunk.match(/^\s+/u)?.[0] ?? '') + result.text + (chunk.match(/\s+$/u)?.[0] ?? '');
      if (includeDetails) addRomanization(result, chunk.trim(), from, to);
      results.push(result);
    }
    if (results.length === 1) return results[0];
    return { text: results.map(result => result.text).join(''), detected: results.find(result => result.detected)?.detected || from };
  }

  async function translate({ text, from, to, engine = 'acp', model, thoughtLevel, details }, externalSignal) {
    checkLanguage(from, true);
    checkLanguage(to);
    if (typeof text !== 'string' || text.length > 5000) throw new Error('Enter up to 5,000 characters.');
    text = text.trim();
    if (details) {
      interactiveTranslation?.abort();
      interactiveTranslation = new AbortController();
    }
    const signal = details ? interactiveTranslation.signal : externalSignal;
    signal?.throwIfAborted();
    if (!text || from === to) return { text, detected: from === 'auto' ? '' : from };
    if (engine === 'acp') {
      const result = await acpClient.translate(text, from, to, { details: Boolean(details), model, thoughtLevel, signal });
      return details ? addRomanization(result, text, from, to) : result;
    }
    return translateGoogle(text, from, to, details, signal);
  }

  async function speak({ text, language, slow }) {
    checkLanguage(language);
    if (typeof text !== 'string' || !text.trim() || text.length > 5000) throw new Error('Enter text to listen.');
    const segments = text.match(/.{1,160}(?:\s|$)|.{1,160}/gsu) ?? [];
    const audio = [];
    for (const segment of segments) {
      const piece = segment.trim();
      if (!piece) continue;
      let chunkAudio;
      try {
        const payload = encodeURIComponent(JSON.stringify([[['jQ1olc', JSON.stringify([piece, language, slow ? true : null, 'null']), null, 'generic']]]));
        const batchResponse = await fetch(googleTtsBatchexecute, {
          method: 'POST',
          signal: AbortSignal.timeout(10000),
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': browserUserAgent,
            Origin: 'https://translate.google.com',
            Referer: 'https://translate.google.com/'
          },
          body: 'f.req=' + payload
        });
        if (batchResponse.ok) {
          chunkAudio = parseTtsBatchexecute(await batchResponse.text());
        } else {
          await batchResponse.body?.cancel();
        }
      } catch {}

      if (!chunkAudio?.byteLength) {
        const params = new URLSearchParams({ ie: 'UTF-8', client: 'tw-ob', tl: language, q: piece, ttsspeed: slow ? '0.5' : '1' });
        const response = await fetch('https://translate.google.com/translate_tts?' + params, {
          signal: AbortSignal.timeout(10000),
          headers: { 'User-Agent': browserUserAgent, Referer: 'https://translate.google.com/' }
        });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) {
          throw new Error('No voice is available for this language.');
        }
        chunkAudio = new Uint8Array(await response.arrayBuffer());
      }
      audio.push(chunkAudio);
    }
    return { audio, mime: 'audio/mpeg' };
  }

  async function handwriting({ strokes, language, width, height }) {
    const codes = { 'zh-CN': 'zh-t-i0-handwrit', 'zh-TW': 'zh-hant-t-i0-handwrit', en: 'en-t-i0-handwrit', ja: 'ja-t-i0-handwrit', ko: 'ko-t-i0-handwrit' };
    if (!Object.hasOwn(codes, language) || !Array.isArray(strokes) || !strokes.length || strokes.length > 100 ||
        strokes.some(stroke => !Array.isArray(stroke) || stroke.length !== 3 ||
          stroke.some(axis => !Array.isArray(axis) || axis.length > 2000 || axis.some(point => !Number.isFinite(point)))) ||
        !Number.isFinite(width) || !Number.isFinite(height)) throw new Error('Draw a character to recognize it.');
    const url = 'https://inputtools.google.com/request?' + new URLSearchParams({ itc: codes[language], app: 'translate' });
    const response = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: [{ writing_guide: { writing_area_width: width, writing_area_height: height }, ink: strokes, language }] })
    });
    if (!response.ok) throw new Error('Handwriting recognition is temporarily unavailable.');
    const result = await response.json();
    return result?.[0] === 'SUCCESS' ? (result[1]?.[0]?.[1] ?? []).filter(value => typeof value === 'string').slice(0, 10) : [];
  }

  async function ocr({ image, languages, source, singleCharacter, layout }) {
    if (typeof source === 'string') languages = ocrLanguages(source);
    if (!(image instanceof Uint8Array) || image.byteLength > 18_000_000 || !image.byteLength ||
        !Array.isArray(languages) || !languages.length || languages.length > 3 ||
        languages.some(code => !/^[a-z]{3}(?:_[a-z]{3})?$/.test(code))) throw new Error('Choose a supported image under 18 MB.');
    const prepared = !singleCharacter && upscaleImage ? upscaleImage(image) : { image, scale: 1 };
    const scaledImage = prepared?.image || image;
    const scale = prepared?.scale || 1;
    if (!singleCharacter && winOcrClient) {
      try {
        const winResults = await winOcrClient.recognize(scaledImage, source || 'auto');
        if (Array.isArray(winResults) && winResults.length) {
          const merged = mergeWinOcrResults(winResults, scale, Boolean(layout));
          if (layout ? merged.length : merged.trim()) return merged;
        }
      } catch {}
    }
    await mkdir(join(cache, 'ocr'), { recursive: true });
    return worker.request('ocr', {
      image: scaledImage,
      languages,
      singleCharacter: Boolean(singleCharacter),
      layout: Boolean(layout),
      scale
    });
  }

  async function translateImage({ image, from, to, engine = 'acp', model, thoughtLevel }, externalSignal) {
    checkLanguage(from, true);
    checkLanguage(to);
    if (!(image instanceof Uint8Array) || image.byteLength > 18_000_000 || !image.byteLength) {
      throw new Error('Choose a supported image under 18 MB.');
    }
    if (from === to) {
      const original = (await ocr({ image, source: from })).slice(0, 5000);
      return { original, text: original, detected: from === 'auto' ? '' : from };
    }
    if (engine === 'acp') {
      const normalized = normalizeImage ? normalizeImage(image) : image;
      return acpClient.translateImage(normalized, from, to, { model, thoughtLevel, signal: externalSignal });
    }
    const original = (await ocr({ image, source: from })).slice(0, 5000);
    if (!original) return { original: '', text: '', detected: '' };
    const translated = await translate({ text: original, from, to, engine, model, thoughtLevel }, externalSignal);
    return { original, ...translated };
  }

  async function translateSnipBatch({ image, regions, from, to, engine = 'acp', model, thoughtLevel }, externalSignal) {
    checkLanguage(from, true);
    checkLanguage(to);
    if (!Array.isArray(regions) || !regions.length) throw new Error('No readable text');
    if (engine === 'acp' && image instanceof Uint8Array && image.byteLength) {
      const normalized = normalizeImage ? normalizeImage(image) : image;
      return acpClient.translateSnipBatch(normalized, regions, from, to, { model, thoughtLevel, signal: externalSignal });
    }
    const numbered = regions.map((region, index) => '[[' + (index + 1) + ']] ' + region.text).join('\n');
    return translate({ text: numbered, from, to, engine, model, thoughtLevel }, externalSignal);
  }

  return {
    translate, speak, handwriting, ocr, translateImage, translateSnipBatch,
    acpStatus: () => acpClient.status(),
    acpLogin: () => acpClient.login(),
    acpLogout: () => acpClient.logout(),
    transcribe: ({ samples, language, fast }) => {
      checkLanguage(language, true);
      if (!(samples instanceof Float32Array) || samples.length < 4000 || samples.length > 16_000 * 12) throw new Error('Record a short audio segment.');
      return worker.request('speech', { samples, language, fast: Boolean(fast) });
    },
    prepare: ({ kind, fast }) => {
      if (kind !== 'speech') throw new Error('Unknown model.');
      return worker.request('prepare', { kind, fast: Boolean(fast) });
    },
    close: () => {
      interactiveTranslation?.abort();
      acpClient?.close();
      winOcrClient?.close();
      worker.close();
    }
  };
}

module.exports = { createServices, splitText, parseTranslation, parseBatchexecute, parseTtsBatchexecute, addRomanization };
