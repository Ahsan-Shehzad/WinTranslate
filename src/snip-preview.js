const api = window.snipPreview;
const $ = id => document.getElementById(id);
const canvas = $('capture-image');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const status = $('status');
const translated = [];
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
let pixels;
let original = false;
let currentStatus = 'Reading text…';
let messageTimer;

function place(node, { x, y, width, height }) {
  Object.assign(node.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
}

function colorAt(x, y) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return null;
  const start = (Math.round(y) * canvas.width + Math.round(x)) * 4;
  return pixels.data.subarray(start, start + 3);
}

function background(box) {
  const samples = [];
  for (let i = 0; i < 9; i++) {
    const x = Math.round(box.x0 + (box.x1 - box.x0 - 1) * i / 8);
    const y = Math.round(box.y0 + (box.y1 - box.y0 - 1) * i / 8);
    samples.push(colorAt(x, box.y0 - 2), colorAt(x, box.y1 + 1), colorAt(box.x0 - 2, y), colorAt(box.x1 + 1, y));
  }
  const colors = samples.filter(Boolean);
  if (!colors.length) return [255, 255, 255];
  return [0, 1, 2].map(channel => colors.map(rgb => rgb[channel]).sort((a, b) => a - b)[Math.floor(colors.length / 2)]);
}

function font(size) {
  return '500 ' + size + 'px "Segoe UI", "Microsoft YaHei UI", sans-serif';
}

function wrap(text, width) {
  const lines = [];
  let line = '';
  for (const { segment } of segmenter.segment(text)) {
    if (line && ctx.measureText(line + segment).width > width) {
      lines.push(line.trimEnd());
      line = '';
    }
    line += line ? segment : segment.trimStart();
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

function drawRegion({ boxes, text, original: source }) {
  if (source === text) return;
  const left = Math.min(...boxes.map(box => box.x0));
  const top = Math.min(...boxes.map(box => box.y0));
  const right = Math.max(...boxes.map(box => box.x1));
  const bottom = Math.max(...boxes.map(box => box.y1));
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);

  let color;
  for (const box of boxes) {
    const base = background(box);
    color ??= base;
    ctx.fillStyle = 'rgb(' + base.join(',') + ')';
    ctx.fillRect(box.x0 - 2, box.y0 - 2, box.x1 - box.x0 + 4, box.y1 - box.y0 + 4);
  }

  const luminance = (color[0] * 299 + color[1] * 587 + color[2] * 114) / 1000;
  ctx.fillStyle = luminance >= 150 ? '#161922' : '#f7f8ff';
  const rtl = /^\P{L}*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.textBaseline = 'middle';

  const words = text.replace(/\s+/gu, ' ');
  const typicalHeight = height / boxes.length;
  let size = Math.max(9, Math.floor(Math.min(typicalHeight, (boxes[0].y1 - boxes[0].y0) * 1.22)));
  let lines;
  for (; size > 9; size--) {
    ctx.font = font(size);
    lines = boxes.length === 1 ? [words] : wrap(words, width);
    if (lines.length * size * 1.08 <= height + 2 && lines.every(line => ctx.measureText(line).width <= width)) break;
  }
  if (size === 9) {
    ctx.font = font(size);
    lines = boxes.length === 1 ? [words] : wrap(words, width);
  }
  const rows = Math.max(1, Math.floor((height + 2) / (size * 1.08)));
  if (lines.length > rows) lines.splice(rows - 1, lines.length, lines.slice(rows - 1).join(' '));
  const spacing = Math.min(typicalHeight, size * 1.12);
  const y = lines.length === 1 ? (top + bottom) / 2 : top + Math.min(spacing, height) / 2;
  lines.forEach((line, index) => ctx.fillText(line, rtl ? right : left, y + index * spacing, width));
}

function draw() {
  if (!pixels) return;
  ctx.putImageData(pixels, 0, 0);
  if (!original) translated.forEach(drawRegion);
}

function showStatus(message) {
  clearTimeout(messageTimer);
  status.textContent = message;
  messageTimer = setTimeout(() => { status.textContent = original ? 'Original' : currentStatus; }, 1600);
}

let playback = 0;
let playingAudio;
let finishAudio;
let playbackRate = 1;

function stopSpeech() {
  playback++;
  playingAudio?.pause();
  finishAudio?.();
  $('speak-text').setAttribute('aria-pressed', 'false');
}

api.onUpdate(update => {
  if (update.region) {
    translated.push(update.region);
    if (!original) drawRegion(update.region);
    $('original').disabled = false;
    $('speak-text').disabled = false;
    $('copy-text').disabled = false;
  }
  if (update.status) {
    currentStatus = update.status;
    status.title = update.detail || '';
    document.body.dataset.state = update.done ? 'finished' : 'working';
    if (!original) status.textContent = currentStatus;
  }
});

$('original').addEventListener('click', () => {
  original = !original;
  $('original').setAttribute('aria-pressed', String(original));
  status.textContent = original ? 'Original' : currentStatus;
  draw();
});

$('speak-text').addEventListener('click', async () => {
  if (playingAudio) {
    stopSpeech();
    return;
  }
  const generation = ++playback;
  $('speak-text').setAttribute('aria-pressed', 'true');
  try {
    const payload = await api.speakText();
    if (!payload?.audio?.length || generation !== playback) return;
    for (const segment of payload.audio) {
      if (generation !== playback) return;
      const url = URL.createObjectURL(new Blob([segment], { type: payload.mime }));
      const audio = new Audio(url);
      playingAudio = audio;
      audio.playbackRate = playbackRate;
      try {
        await new Promise((resolve, reject) => {
          finishAudio = resolve;
          audio.onended = resolve;
          audio.onerror = () => reject(new Error('Audio could not play.'));
          audio.play().catch(reject);
        });
      } finally {
        if (playingAudio === audio) {
          playingAudio = null;
          finishAudio = null;
        }
        URL.revokeObjectURL(url);
      }
    }
  } catch {
    if (generation === playback) showStatus('Could not play voice');
  } finally {
    if (generation === playback) $('speak-text').setAttribute('aria-pressed', 'false');
  }
});

$('copy-text').addEventListener('click', async () => {
  try { if (await api.copyText(original)) showStatus('Text copied'); }
  catch { showStatus('Could not copy text'); }
});

async function exportImage(action) {
  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('No screenshot');
    const complete = await api.imageAction(action, new Uint8Array(await blob.arrayBuffer()));
    if (complete) showStatus(action === 'copy' ? 'Image copied' : 'PNG saved');
  } catch { showStatus('Could not export'); }
}

$('copy-image').addEventListener('click', () => exportImage('copy'));
$('save-image').addEventListener('click', () => exportImage('save'));
$('close').addEventListener('click', () => { stopSpeech(); api.close(); });
addEventListener('keydown', event => {
  if (event.key === 'Escape') { stopSpeech(); api.close(); }
});

(async () => {
  const data = await api.data();
  if (!data) return api.close();
  playbackRate = data.speed === 'slower' ? 0.55 : data.speed === 'slow' ? 0.75 : 1;
  place($('picture'), data.picture);
  place($('toolbar'), data.toolbar);
  const image = new Image();
  image.src = data.image;
  await image.decode();
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  ctx.drawImage(image, 0, 0);
  pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  $('copy-image').disabled = false;
  $('save-image').disabled = false;
  api.ready();
})().catch(api.close);
