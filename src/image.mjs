import { $, all, api, bindAction, button, copy, element, prefs, setButton, speak, toast } from './ui.mjs';
import { remember } from './library.mjs';

const maximumImage = 18_000_000;
const states = new Map();
let camera;
let cameraJob;
let cameraStarting = false;
let cameraGeneration = 0;
let liveTimer;

async function exportImage(source, translation) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const width = Math.min(1200, Math.max(680, source.naturalWidth || 0));
  const imageHeight = source.naturalHeight * Math.min(width / source.naturalWidth, 1);
  context.font = '24px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  const lines = [];
  for (const paragraph of translation.split('\n')) {
    let line = '';
    for (const token of paragraph.match(/\p{Script=Han}|[^\s\p{Script=Han}]+|\s/gu) ?? []) {
      if (line && context.measureText(line + token).width > width - 64) {
        lines.push(line);
        line = '';
      }
      line += token;
    }
    lines.push(line);
  }
  canvas.width = width;
  canvas.height = 32 + imageHeight + 72 + lines.length * 34;
  context.fillStyle = '#f1f3ff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const imageWidth = Math.min(width, source.naturalWidth);
  context.drawImage(source, (width - imageWidth) / 2, 0, imageWidth, imageHeight);
  context.fillStyle = '#424fae';
  context.font = 'bold 16px "Segoe UI", sans-serif';
  context.fillText('WINTRANSLATE  /  TRANSLATION', 32, imageHeight + 41);
  context.fillStyle = '#202333';
  context.font = '24px "Segoe UI", "Microsoft YaHei UI", sans-serif';
  for (const [index, line] of lines.entries()) context.fillText(line, 32, imageHeight + 76 + index * 34, width - 64);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not export this image.');
  await api['save-file']({ type: 'png', value: new Uint8Array(await blob.arrayBuffer()) });
}

function displayResult(target, state) {
  const root = element('article', 'surface result');
  const heading = element('h2', '', state.title);
  const preview = element('img');
  preview.src = state.url;
  preview.alt = 'Source image';
  preview.addEventListener('error', () => { preview.alt = 'Preview unavailable for this file format'; });
  const details = element('div', 'result-text');
  details.append(element('b', '', 'Recognized text'), element('p', '', state.original || '—'), element('b', '', 'Translation'),
    element('p', '', state.text || state.status));
  const content = element('div', 'result-body');
  content.append(preview, details);
  const actions = element('div', 'inline-actions');
  if (state.text) {
    actions.append(
      button('Listen', 'volume', () => speak(state.text, state.to || prefs.to).catch(toast)),
      button('Copy translation', 'copy', () => copy(state.text).catch(toast)),
      button('Save image + translation', 'download', () => exportImage(preview, state.text).catch(toast))
    );
  }
  if (state.original) actions.append(button('Copy original', 'copy', () => copy(state.original).catch(toast), 'quiet'));
  if (state.finished) {
    actions.append(button('Translate again', 'history', () => processImage(target, state.blob, state.title, true).catch(toast), 'quiet'));
  }
  root.append(heading, content, actions);
  target.replaceChildren(root);
}

async function processImage(target, blob, title, explicit = true) {
  if (!blob?.size || blob.size > maximumImage) throw new Error('Choose an image under 18 MB.');
  const { from, to, engine, acpModel, acpThoughtLevel } = prefs;
  const previous = states.get(target);
  if (previous?.url) URL.revokeObjectURL(previous.url);
  const statusText = engine === 'acp' ? 'Reading and translating image…' : 'Reading image text…';
  const state = { blob, title, url: URL.createObjectURL(blob), status: statusText };
  states.set(target, state);
  if (explicit || !target.children.length) displayResult(target, state);
  try {
    const image = new Uint8Array(await blob.arrayBuffer());
    const result = await api['translate-image']({ image, from, to, engine, model: acpModel, thoughtLevel: acpThoughtLevel });
    if (states.get(target) !== state) return;
    state.original = (result.original || '').slice(0, 5000);
    if (result.text) {
      state.text = result.text;
      state.to = to;
      if (explicit && state.original && states.get(target) === state) {
        remember({ ...result, original: state.original, from: result.detected || from, to });
      }
    } else {
      state.status = 'No readable text found. Try a sharper image or select the source language.';
    }
  } catch (error) {
    state.status = error.message.replace(/^Error invoking remote method '.+?': Error: /, '');
  } finally {
    state.finished = true;
    if (states.get(target) === state) displayResult(target, state);
  }
}

async function frame() {
  const video = $('camera-preview');
  if (!camera || !video.videoWidth || cameraJob) return;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const live = $('camera-live').checked;
  cameraJob = (async () => {
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    await processImage($('image-result'), image, 'Camera translation', !live);
  })();
  try { await cameraJob; }
  finally { cameraJob = null; }
}

function updateLiveScan() {
  clearInterval(liveTimer);
  if (camera && $('camera-live').checked) liveTimer = setInterval(() => frame().catch(error => {
    $('camera-live').checked = false;
    updateLiveScan();
    toast(error);
  }), 2200);
}

export function stopCamera() {
  cameraGeneration++;
  camera?.getTracks().forEach(track => track.stop());
  camera = null;
  const video = $('camera-preview');
  video.srcObject = null;
  video.hidden = true;
  $('camera-capture').disabled = true;
  setButton($('camera-toggle'), 'camera', 'Start camera');
  updateLiveScan();
}

export function initImage() {
  const upload = $('image-file');
  const imageResult = $('image-result');
  const drop = $('dropzone');
  const useUpload = file => processImage(imageResult, file, 'Image translation');
  bindAction(upload, async () => {
    const file = upload.files[0];
    upload.value = '';
    if (file) await useUpload(file);
  }, 'change');
  for (const name of ['dragover', 'dragleave', 'drop']) drop.addEventListener(name, event => {
    event.preventDefault();
    drop.classList.toggle('dragging', name === 'dragover');
  });
  bindAction(drop, event => {
    const file = event.dataTransfer.files[0];
    if (file) return useUpload(file);
  }, 'drop');
  const pasteImage = async () => {
    const bytes = await api['paste-image']();
    if (!bytes?.length) throw new Error('Copy an image to the clipboard first.');
    await useUpload(new Blob([bytes], { type: 'image/png' }));
  };
  bindAction($('paste-image'), pasteImage);
  document.addEventListener('paste', event => {
    if ($('dropzone').closest('[hidden]')) return;
    const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'));
    if (file) {
      event.preventDefault();
      useUpload(file).catch(toast);
    }
  });
  api.on('progress', event => {
    if (event.kind !== 'ocr') return;
    for (const [target, state] of states) {
      if (state.finished || target.closest('[hidden]')) continue;
      const paragraph = target.querySelector('.result-text p:last-child');
      if (paragraph) paragraph.textContent = 'Reading image text' + (Number.isFinite(event.percent) ? ' · ' + event.percent + '%' : '…');
    }
  });
  bindAction($('camera-toggle'), async () => {
    if (camera) return stopCamera();
    if (cameraStarting) return;
    const generation = ++cameraGeneration;
    cameraStarting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } });
      if (generation !== cameraGeneration) return stream.getTracks().forEach(track => track.stop());
      camera = stream;
      camera.getVideoTracks()[0].addEventListener('ended', stopCamera, { once: true });
      $('camera-preview').srcObject = camera;
      $('camera-preview').hidden = false;
      $('camera-capture').disabled = false;
      setButton($('camera-toggle'), 'stop', 'Stop camera');
      updateLiveScan();
    } finally { cameraStarting = false; }
  });
  bindAction($('camera-capture'), frame);
  $('camera-live').addEventListener('change', updateLiveScan);
  for (const node of all('.google-tool')) bindAction(node, () => api['google-tool']({ tool: node.dataset.tool, from: prefs.from, to: prefs.to, engine: prefs.engine }));
  bindAction($('website-form'), event => {
    event.preventDefault();
    return api['google-tool']({ tool: 'website', website: $('website-url').value.trim(), from: prefs.from, to: prefs.to, engine: prefs.engine });
  }, 'submit');
}
