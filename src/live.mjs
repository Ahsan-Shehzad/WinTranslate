import { $, all, api, bindAction, emptyState, fillLanguage, languageName, options, prefs, savePreferences, setButton, speak, toast, translate } from './ui.mjs';
import { messageRow, saveTranscript } from './library.mjs';
import { SpeechSession } from './speech.mjs';

let active;
let activeType;
let currentCaption = { text: '', original: '' };
let overlayOpen = false;
let overlayRequested = false;
let overlayAutoOpened = false;
let captionPreviewTimer;
let captionGeneration = 0;
let interimInFlight = false;
const logs = { conversation: [], captions: [] };
const logIds = { conversation: 'conversation-log', captions: 'caption-log' };
const controls = {
  a: ['speak-a', 'Speak as A'],
  b: ['speak-b', 'Speak as B'],
  auto: ['conversation-auto', 'Auto English / Chinese'],
  captions: ['start-captions', 'Start captions']
};

function paintStatus(id, text, listening) {
  const node = $(id);
  node.textContent = text;
  node.classList.toggle('listening', Boolean(listening));
}

function updateControls() {
  for (const [type, [id, label]] of Object.entries(controls)) {
    setButton($(id), type === activeType ? 'stop' : type === 'auto' ? 'conversation' : 'mic', type === activeType ? 'Stop' : label);
  }
  $('dictate').classList.toggle('active', activeType === 'dictate');
  $('dictate').setAttribute('aria-pressed', String(activeType === 'dictate'));
}

function autoPair() {
  const pair = [prefs.conversationA, prefs.conversationB];
  return pair.includes('en') && pair.some(code => code === 'zh-CN' || code === 'zh-TW');
}

function renderLog(kind, entry) {
  const container = $(logIds[kind]);
  if (entry) {
    container.querySelector('.empty-state')?.remove();
    container.append(messageRow(entry));
    if (container.children.length > 500) container.firstElementChild.remove();
    container.scrollTop = container.scrollHeight;
  } else {
    const note = kind === 'conversation' ? 'Choose a speaker or start automatic English / Chinese detection.' : 'Start captions to collect spoken and translated lines.';
    container.replaceChildren(emptyState(kind === 'conversation' ? 'conversation' : 'captions', 'No speech yet', note));
  }
}

function rememberLine(kind, entry) {
  logs[kind].push(entry);
  if (logs[kind].length > 500) logs[kind].shift();
  renderLog(kind, entry);
}

async function conversationLine(text, speaker, a, b, readAloud = false, detected) {
  if (speaker === 'auto') {
    const chinese = ['zh', 'yue'].includes(detected) || /\p{Script=Han}/u.test(text);
    speaker = (chinese === a.startsWith('zh-')) ? 'a' : 'b';
  }
  const [from, to] = speaker === 'a' ? [a, b] : [b, a];
  const result = await translate(text, from, to);
  rememberLine('conversation', { original: text, text: result.text, from, to, speaker: speaker.toUpperCase() });
  if (readAloud) {
    const play = () => speak(result.text, to);
    if (activeType === 'auto') await active.pauseFor(play);
    else await play();
  }
}

function captionListening() {
  return activeType === 'captions' && !active?.stopped;
}

function paintCaption() {
  const preview = $('caption-preview');
  preview.firstElementChild.textContent = (currentCaption.text || currentCaption.original)
    ? (prefs.bilingual ? currentCaption.original : '')
    : (captionListening() ? 'Microphone active' : 'Live caption preview');
  preview.lastElementChild.textContent = currentCaption.text || (currentCaption.original ? 'Translating…' : 'Translated speech appears here');
  api.caption({ ...currentCaption, listening: captionListening() }).catch(toast);
}

function overlayConfig(show) {
  return api.overlay({ show, display: prefs.display, position: prefs.position, size: prefs.captionSize, bilingual: prefs.bilingual });
}

async function showOverlay(show) {
  overlayRequested = show;
  try {
    await overlayConfig(show);
  } catch (error) {
    overlayRequested = overlayOpen;
    throw error;
  }
}

async function translateCaptionText(text, from, to) {
  const fast = prefs.captionSpeed === 'realtime';
  if (fast) {
    return api.translate({ text, from, to, engine: 'google', details: false });
  }
  return translate(text, from, to);
}

async function switchSpeech(type, settings) {
  const previous = active;
  if (previous) {
    const toggleOff = activeType === type;
    await previous.stop();
    if (toggleOff) return;
    if (active) return;
  }
  const status = type === 'captions' ? 'caption-status' : 'conversation-status';
  const session = new SpeechSession({
    ...settings,
    onStatus: (text, listening) => {
      if (type === 'dictate') {
        $('dictate').title = text;
        if (!listening) toast(text);
      } else paintStatus(status, text, listening);
    },
    onError: toast,
    onEnd: () => {
      if (active !== session) return;
      active = null;
      activeType = null;
      updateControls();
      if (type === 'dictate') $('dictate').title = 'Dictate';
      else paintStatus(status, 'Ready to listen', false);
      if (type === 'captions') {
        captionGeneration++;
        currentCaption = { text: '', original: '' };
        paintCaption();
        if (overlayAutoOpened) {
          overlayAutoOpened = false;
          void showOverlay(false).catch(() => {});
        }
      }
    }
  });
  active = session;
  activeType = type;
  updateControls();
  if (type === 'captions') {
    clearTimeout(captionPreviewTimer);
    captionGeneration++;
    currentCaption = { text: '', original: '' };
    if (!overlayOpen && !overlayRequested) overlayAutoOpened = true;
    paintCaption();
    try { await showOverlay(true); } catch (error) { toast(error); }
  }
  await session.start();
}

function requireDifferent(a, b) {
  if (a === b) throw new Error('Choose two different languages.');
}

async function startConversation(mode) {
  const a = prefs.conversationA;
  const b = prefs.conversationB;
  if (activeType !== mode) {
    requireDifferent(a, b);
    if (mode === 'auto' && !autoPair()) throw new Error('Automatic switching supports English and Chinese. Choose a speaker for other pairs.');
  }
  await switchSpeech(mode, {
    language: mode === 'auto' ? 'auto' : mode === 'a' ? a : b,
    once: mode !== 'auto',
    handleText: (text, detected) => conversationLine(text, mode, a, b, prefs.readConversation, detected)
  });
}

async function startCaptions() {
  const from = prefs.captionFrom;
  const to = prefs.captionTo;
  const fast = prefs.captionSpeed === 'realtime';
  await switchSpeech('captions', {
    language: from,
    streaming: true,
    fast,
    handleInterim: async text => {
      const gen = captionGeneration;
      currentCaption = { ...currentCaption, original: text };
      paintCaption();
      if ((!fast && from !== to) || interimInFlight) return;
      interimInFlight = true;
      try {
        const result = await translateCaptionText(text, from, to);
        if (gen !== captionGeneration || !captionListening()) return;
        currentCaption = { text: result.text, original: text };
        paintCaption();
      } catch {}
      finally {
        interimInFlight = false;
      }
    },
    handleText: async text => {
      const gen = ++captionGeneration;
      currentCaption = { ...currentCaption, original: text };
      paintCaption();
      const result = await translateCaptionText(text, from, to);
      if (gen !== captionGeneration || !captionListening()) return;
      currentCaption = { text: result.text, original: text };
      paintCaption();
      rememberLine('captions', { ...currentCaption, from: result.detected || from, to });
    }
  });
}

export async function refreshDevices() {
  const microphones = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default');
  options($('microphone-setting'), [['', 'System default'], ...microphones.map((device, i) => [device.deviceId, device.label || 'Microphone ' + (i + 1)])], prefs.microphone);
}

export function initLive(onDictate) {
  fillLanguage('conversation-a', prefs.conversationA, false, true);
  fillLanguage('conversation-b', prefs.conversationB, false, true);
  fillLanguage('caption-source', prefs.captionFrom, false, true);
  fillLanguage('caption-target', prefs.captionTo);
  $('caption-position').value = prefs.position;
  $('caption-size').value = prefs.captionSize;
  $('caption-speed').value = prefs.captionSpeed;
  $('caption-bilingual').checked = prefs.bilingual;
  $('read-conversation').checked = prefs.readConversation;
  const preferences = {
    'conversation-a': 'conversationA', 'conversation-b': 'conversationB',
    'caption-source': 'captionFrom', 'caption-target': 'captionTo', 'read-conversation': 'readConversation',
    'caption-display': 'display', 'caption-position': 'position', 'caption-size': 'captionSize',
    'caption-speed': 'captionSpeed', 'caption-bilingual': 'bilingual', 'microphone-setting': 'microphone'
  };
  for (const [id, key] of Object.entries(preferences)) bindAction($(id), async event => {
    const node = event.target;
    if (['conversationA', 'conversationB', 'captionFrom', 'captionTo', 'captionSpeed'].includes(key) && active) await active.stop();
    prefs[key] = node.type === 'checkbox' ? node.checked : node.value;
    savePreferences();
    if (['display', 'position', 'captionSize', 'bilingual'].includes(key)) {
      paintCaption();
      if (overlayRequested) await overlayConfig(true);
    }
  }, 'change');
  for (const [type, [id]] of Object.entries(controls)) bindAction($(id), type === 'captions' ? startCaptions : () => startConversation(type));
  bindAction($('dictate'), () => switchSpeech('dictate', { language: prefs.from, once: true, handleText: onDictate }));
  bindAction($('conversation-form'), async event => {
    event.preventDefault();
    const input = $('typed-message');
    const text = input.value.trim();
    if (!text) return;
    requireDifferent(prefs.conversationA, prefs.conversationB);
    const submit = event.currentTarget.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      await conversationLine(text, $('typed-speaker').value, prefs.conversationA, prefs.conversationB, prefs.readConversation && !active);
      if (input.value.trim() === text) input.value = '';
    } finally { submit.disabled = false; }
  }, 'submit');
  bindAction($('toggle-overlay'), async () => {
    const show = !overlayRequested;
    overlayAutoOpened = false;
    if (show && !currentCaption.text && !captionListening()) {
      await api.caption({ text: 'WinTranslate overlay is ready', original: 'Start captions to translate your microphone.', listening: false });
      clearTimeout(captionPreviewTimer);
      captionPreviewTimer = setTimeout(paintCaption, 3500);
    }
    await showOverlay(show);
  });
  api.on('overlay-state', value => {
    overlayOpen = overlayRequested = value;
    if (!value) overlayAutoOpened = false;
    setButton($('toggle-overlay'), 'layout', value ? 'Hide overlay' : 'Show overlay');
  });
  api.on('overlay-user-closed', () => {
    overlayAutoOpened = false;
    if (activeType === 'captions') void active.stop();
  });
  api.on('show-overlay', () => $('toggle-overlay').click());
  api.on('progress', event => {
    if (event.kind !== 'speech' || !activeType) return;
    const label = event.label + (Number.isFinite(event.percent) ? ' · ' + event.percent + '%' : '…');
    if (activeType === 'dictate') $('dictate').title = label;
    else paintStatus(activeType === 'captions' ? 'caption-status' : 'conversation-status', label, false);
  });
  for (const node of all('[data-export]')) bindAction(node, () => {
    const kind = node.dataset.export;
    return saveTranscript(kind === 'captions' ? 'Live captions' : 'Conversation', logs[kind]);
  });
  bindAction(document.querySelector('[data-clear="conversation"]'), async () => {
    if (logs.conversation.length && window.confirm('Clear this conversation?')) {
      if (activeType && activeType !== 'captions' && activeType !== 'dictate') await active.stop();
      logs.conversation.length = 0;
      renderLog('conversation');
    }
  });
  for (const kind of Object.keys(logs)) renderLog(kind);
  navigator.mediaDevices.addEventListener('devicechange', () => refreshDevices().catch(() => {}));
  refreshDevices().catch(() => {});
}

export function setDisplays(displays) {
  const values = [['', 'Primary display'], ...displays.map(display => [display.id, display.label + (display.primary ? ' (primary)' : '')])];
  options($('caption-display'), values, prefs.display);
}
