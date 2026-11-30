const { parentPort, workerData: { cache } } = require('node:worker_threads');
const { join } = require('node:path');
const { access, mkdir, readFile, writeFile, rename, rm } = require('node:fs/promises');
const { gunzipSync } = require('node:zlib');
const { createWorker } = require('tesseract.js');
const { EnvHttpProxyAgent, fetch: proxyFetch, Response: ProxyResponse } = require('undici');
const { textRegions } = require('./ocr.cjs');

if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) {
  const dispatcher = new EnvHttpProxyAgent();
  globalThis.fetch = (url, options) => proxyFetch(url, { ...options, dispatcher });
  globalThis.Response = ProxyResponse;
}

function progress(kind, label, percent) {
  parentPort.postMessage({ progress: { kind, label, percent } });
}

let runtime;
async function transformers() {
  runtime ??= (async () => {
    const module = await import('@huggingface/transformers');
    module.env.cacheDir = join(cache, 'transformers');
    module.env.allowLocalModels = true;
    module.env.localModelPath = join(cache, 'local');
    return module;
  })();
  return runtime;
}

const pipelines = new Map();
async function loadSpeechPipeline(modelId, label) {
  const { pipeline } = await transformers();
  progress('speech', 'Preparing ' + label);
  let lastUpdate = 0;
  const load = () => pipeline('automatic-speech-recognition', modelId, {
    device: 'cpu',
    dtype: 'q8',
    progress_callback: event => {
      if (event.status === 'progress' && Number.isFinite(event.progress) && Date.now() - lastUpdate > 350) {
        lastUpdate = Date.now();
        progress('speech', 'Downloading ' + label, Math.round(event.progress));
      }
    }
  });
  try {
    return await load();
  } catch (error) {
    if (/protobuf|parse|corrupt|invalid/i.test(error?.message || '')) {
      await rm(join(cache, 'transformers', ...modelId.split('/')), { recursive: true, force: true }).catch(() => {});
      return await load();
    }
    throw error;
  }
}

function speechModel(fast = false) {
  const modelId = fast ? 'Xenova/whisper-tiny' : 'Xenova/whisper-base';
  const label = fast ? 'Whisper Tiny' : 'Whisper';
  if (!pipelines.has(modelId)) {
    const promise = loadSpeechPipeline(modelId, label).catch(error => {
      pipelines.delete(modelId);
      if (fast) return speechModel(false);
      throw error;
    });
    pipelines.set(modelId, promise);
  }
  return pipelines.get(modelId);
}

let ocrWorker;
let ocrLanguages;

async function prepareOcrLanguage(code, cachePath) {
  const destination = join(cachePath, code + '.traineddata');
  try {
    await access(destination);
    return;
  } catch {}
  const filename = code + '.traineddata.gz';
  const bundled = ['eng', 'chi_sim', 'chi_tra'].includes(code);
  let compressed;
  if (bundled) {
    compressed = await readFile(join(__dirname, '..', 'node_modules', '@tesseract.js-data', code, '4.0.0_best_int', filename));
  } else {
    const response = await fetch('https://cdn.jsdelivr.net/npm/@tesseract.js-data/' + code + '/4.0.0_best_int/' + filename,
      { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error('Could not download the selected OCR language.');
    compressed = Buffer.from(await response.arrayBuffer());
  }
  const temporary = destination + '.tmp';
  await writeFile(temporary, gunzipSync(compressed));
  await rename(temporary, destination);
}

async function recognize({ image, languages, singleCharacter, layout, scale = 1 }) {
  const key = languages.join('+');
  if (key !== ocrLanguages) {
    await ocrWorker?.terminate();
    ocrWorker = null;
    ocrLanguages = null;
    const cachePath = join(cache, 'ocr');
    await mkdir(cachePath, { recursive: true });
    await Promise.all(languages.map(code => prepareOcrLanguage(code, cachePath)));
    let rejectStartup;
    const failed = new Promise((_, reject) => { rejectStartup = reject; });
    ocrWorker = await Promise.race([createWorker(languages, 1, {
      cachePath,
      logger: event => progress('ocr', event.status, Math.round(event.progress * 100)),
      errorHandler: rejectStartup
    }), failed]);
    ocrLanguages = key;
  }
  await ocrWorker.setParameters({
    tessedit_pageseg_mode: singleCharacter ? '10' : '3',
    preserve_interword_spaces: '1'
  });
  const buffer = Buffer.from(image);
  const options = layout ? { text: true, blocks: true } : undefined;
  const { data } = await ocrWorker.recognize(buffer, {}, options);
  if (!layout) {
    const trimmed = data.text.trim();
    if (trimmed || singleCharacter) return trimmed;
    await ocrWorker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
    const sparseText = await ocrWorker.recognize(buffer, {}, options);
    return sparseText.data.text.trim();
  }
  const regions = textRegions(data.blocks, scale);
  if (regions.length) return regions;
  await ocrWorker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
  const sparse = await ocrWorker.recognize(buffer, {}, options);
  return textRegions(sparse.data.blocks, scale);
}

async function transcribe({ samples, language, fast = false }) {
  const recognizeAudio = await speechModel(fast);
  const base = language.split('-')[0];
  if (base === 'auto') return detectAndTranscribe(recognizeAudio, samples);
  const code = base === 'iw' ? 'he' : base;
  const result = await recognizeAudio(samples, {
    language: code, task: 'transcribe', return_timestamps: false,
    max_new_tokens: Math.ceil(samples.length / 16000 * 12) + 12, no_repeat_ngram_size: 5
  });
  return { text: result.text.trim(), detected: code };
}

async function detectAndTranscribe({ model, processor, tokenizer }, samples) {
  const { Tensor } = await transformers();
  const { input_features } = await processor(samples);
  // Transformers.js 3 defaults multilingual Whisper to English without a language.
  // Run the first decoder step over the language tokens, then reuse the encoder output.
  const { encoder_outputs } = await model._prepare_encoder_decoder_kwargs_for_generation({
    model_inputs: { input_features }, generation_config: model.generation_config
  });
  const start = model.generation_config.decoder_start_token_id;
  const decoder_input_ids = new Tensor('int64', BigInt64Array.of(BigInt(start)), [1, 1]);
  const { logits } = await model({ encoder_outputs, decoder_input_ids });
  const languageTokens = Object.entries(model.generation_config.lang_to_id);
  const [token] = languageTokens.reduce((best, candidate) =>
    logits.data[candidate[1]] > logits.data[best[1]] ? candidate : best);
  const detected = token.slice(2, -2);
  const ids = await model.generate({
    inputs: input_features, encoder_outputs, language: detected, task: 'transcribe',
    return_timestamps: false, max_new_tokens: Math.ceil(samples.length / 16000 * 12) + 12, no_repeat_ngram_size: 5
  });
  return { text: tokenizer.decode(ids[0].tolist(), { skip_special_tokens: true }).trim(), detected };
}

const actions = {
  ocr: recognize,
  speech: transcribe,
  prepare: ({ fast = false } = {}) => speechModel(fast)
};

const queues = { ocr: Promise.resolve(), speech: Promise.resolve() };
parentPort.on('message', ({ id, action, payload }) => {
  const queue = action === 'ocr' ? 'ocr' : 'speech';
  queues[queue] = queues[queue].then(async () => {
    try {
      const result = await actions[action](payload);
      parentPort.postMessage({ id, result: action === 'prepare' ? true : result });
    } catch (error) {
      const prefix = queue === 'ocr' ? 'Could not read the image' : 'Local speech error';
      parentPort.postMessage({ id, error: prefix + '. ' + (error?.message || String(error)) });
    }
  });
});
