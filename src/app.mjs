import { $, all, api, bindAction, copy, element, fillIcons, fillLanguage, icon, prefs, savePreferences, speak, toast, translate, languageName } from './ui.mjs';
import { initImage, stopCamera } from './image.mjs';
import { initLibrary, isSaved, remember } from './library.mjs';
import { initLive, refreshDevices, setDisplays } from './live.mjs';
import { initHandwriting } from './handwriting.mjs';

fillIcons();
const titles = { translate: 'Translate', conversation: 'Conversation', snip: 'Screen snip', captions: 'Live captions', library: 'Saved & history', settings: 'Settings' };
let page = 'translate';
let mode = 'text';
let revision = 0;
let result;
let debounce;
let request;
let settingsLoaded = false;
let googleSignedIn = false;
const input = $('source-text');
const output = $('target-text');
const source = $('source-language');
const target = $('target-language');

function navigate(next) {
  if (!Object.hasOwn(titles, next)) return;
  if (next !== 'translate' && mode === 'camera') stopCamera();
  page = next;
  for (const section of all('[data-view]')) section.hidden = section.dataset.view !== page;
  for (const node of all('[data-page]')) {
    if (node.dataset.page === page) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
  $('page-name').textContent = titles[page];
  $('content').scrollTop = 0;
  if (page === 'library') renderLibrary();
  if (page === 'settings') {
    refreshDevices().catch(() => {});
    refreshAccountStatus().catch(() => {});
  }
  if (page === 'captions' || page === 'settings') loadSystemSettings().catch(toast);
  if (page === 'captions') api.prepare({ kind: 'speech', fast: prefs.captionSpeed === 'realtime' }).catch(() => {});
  if (page === 'conversation') api.prepare({ kind: 'speech', fast: false }).catch(() => {});
}

function selectMode(next) {
  if (mode === 'camera' && next !== 'camera') stopCamera();
  mode = next;
  for (const button of all('[data-mode]')) {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  }
  for (const view of all('[data-mode-view]')) view.hidden = view.dataset.modeView !== mode;
  $('image-result').hidden = !['image', 'camera'].includes(mode);
}

function paintResult(message = 'Translation appears here') {
  output.textContent = result?.text || message;
  output.classList.toggle('placeholder', !result);
  $('detected-language').textContent = result && prefs.from === 'auto' && result.from !== 'auto' ? languageName(result.from) : '';
  for (const id of ['speak-translation', 'copy-translation', 'star-translation']) $(id).disabled = !result;
  const saved = result ? isSaved(result) : false;
  $('star-translation').classList.toggle('starred', saved);
  $('star-translation').setAttribute('aria-pressed', String(saved));
  $('star-translation').title = saved ? 'Remove saved phrase' : 'Save phrase';
  for (const [id, value] of [['source-romanization', result?.sourceRomanized], ['target-romanization', result?.romanized]]) {
    $(id).textContent = value || '';
    $(id).hidden = !value;
  }
  const details = $('text-details');
  details.replaceChildren();
  if (result?.dictionary?.length || result?.alternatives?.length) {
    details.append(element('h2', '', 'Dictionary and alternatives'));
    for (const group of result.dictionary ?? []) {
      const row = element('p');
      row.append(element('b', '', group.part), ' · ' + group.terms.join(', '));
      details.append(row);
    }
    if (result.alternatives?.length) details.append(element('p', '', result.alternatives.join(' · ')));
  }
  details.hidden = !details.children.length;
  paintEngine();
}

function onInput(auto = true) {
  revision++;
  result = undefined;
  clearTimeout(debounce);
  $('character-count').textContent = input.value.length.toLocaleString('en-US') + ' / 5,000';
  $('speak-original').disabled = !$('source-text').value.trim();
  $('translate-text').disabled = !input.value.trim();
  paintResult();
  if (auto && input.value.trim()) {
    const delay = prefs.engine === 'acp' ? 950 : 550;
    debounce = setTimeout(() => runTranslation(false), delay);
  }
}

async function runTranslation(save) {
  clearTimeout(debounce);
  const text = input.value.trim();
  if (!text) return;
  if (result) {
    if (save) remember(result);
    return;
  }
  const { from, to, engine } = prefs;
  const token = revision;
  if (request?.token === token) {
    request.save ||= save;
    return request.promise;
  }
  paintResult('Translating…');
  const job = { token, save };
  request = job;
  job.promise = (async () => {
    try {
      const translated = await translate(text, from, to, true);
      if (revision !== token) return;
      result = { ...translated, original: text, from: translated.detected || from, to, engine };
      if (job.save) remember(result);
      paintResult();
    } catch (error) {
      if (revision !== token) return;
      paintResult('Could not translate. Check your connection or sign-in status.');
      toast(error);
    } finally {
      if (request === job) request = null;
    }
  })();
  return job.promise;
}

function updatePair(from, to) {
  source.value = prefs.from = from;
  target.value = prefs.to = to;
  savePreferences();
}

function loadPhrase(item) {
  navigate('translate');
  selectMode('text');
  const from = [...source.options].some(option => option.value === item.from) ? item.from : 'auto';
  const to = [...target.options].some(option => option.value === item.to) ? item.to : prefs.to;
  updatePair(from, to);
  input.value = item.original;
  onInput(false);
  result = item;
  paintResult();
}

function setText(value) {
  input.value = value.slice(0, 5000);
  onInput();
}

function insertText(value, append = false) {
  if (append && input.value) value = input.value + (/\s$/u.test(input.value) ? '' : ' ') + value;
  else if (!append) value = input.value.slice(0, input.selectionStart) + value + input.value.slice(input.selectionEnd);
  setText(value);
}

const renderLibrary = initLibrary(loadPhrase);
initImage();
initLive(text => insertText(text, true));
initHandwriting(() => prefs.from, insertText);

fillLanguage('source-language', prefs.from, true);
fillLanguage('target-language', prefs.to);
fillLanguage('snip-source', prefs.snipFrom || 'auto', true);
fillLanguage('snip-target', prefs.snipTo || prefs.to);
selectMode('text');

function snipSettings() {
  return {
    from: $('snip-source').value,
    to: $('snip-target').value,
    engine: prefs.engine,
    model: prefs.acpModel,
    thoughtLevel: prefs.acpThoughtLevel,
    speed: prefs.speed
  };
}

for (const id of ['capture-snip', 'quick-snip']) bindAction($(id), () => api.snip(snipSettings()));
for (const id of ['snip-source', 'snip-target']) bindAction($(id), () => {
  const { from, to } = snipSettings();
  prefs.snipFrom = from;
  prefs.snipTo = to;
  savePreferences();
  return api['snip-settings'](snipSettings());
}, 'change');
api.on('snip-error', toast);

for (const button of all('[data-page]')) button.addEventListener('click', () => navigate(button.dataset.page));
for (const button of all('[data-jump]')) button.addEventListener('click', () => navigate(button.dataset.jump));
for (const button of all('[data-mode]')) button.addEventListener('click', () => selectMode(button.dataset.mode));
input.addEventListener('input', () => onInput());
input.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    runTranslation(true);
  }
});
for (const select of [source, target]) select.addEventListener('change', () => {
  updatePair(source.value, target.value);
  onInput();
});
bindAction($('swap-languages'), () => {
  const oldResult = result;
  const next = prefs.from === 'auto' ? oldResult?.from : prefs.from;
  if (!next || ![...target.options].some(option => option.value === next)) throw new Error('Translate text first to identify its source language.');
  updatePair(prefs.to, next);
  if (oldResult) input.value = oldResult.text.slice(0, 5000);
  onInput();
});
bindAction($('translate-text'), () => runTranslation(true));
bindAction($('paste-text'), async () => { setText(await api.paste()); input.focus(); });
bindAction($('clear-text'), () => { setText(''); input.focus(); });
bindAction($('speak-original'), () => {
  const language = prefs.from === 'auto' ? result?.from : prefs.from;
  if (!language) throw new Error('Translate text first to identify its source language.');
  return speak(input.value, language);
});
bindAction($('speak-translation'), () => result && speak(result.text, result.to));
bindAction($('copy-translation'), async () => {
  if (!result) return;
  remember(result);
  await copy(result.text);
});
bindAction($('star-translation'), () => {
  if (!result) return;
  const saved = remember(result, true);
  paintResult();
  toast(saved ? 'Saved to your phrasebook' : 'Removed from your phrasebook');
});
api.on('clipboard-translate', text => {
  navigate('translate');
  selectMode('text');
  if (!text) return toast('Copy some text first.');
  setText(text);
  runTranslation(true);
});

const systemTheme = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('theme-toggle').innerHTML = icon(dark ? 'sun' : 'moon');
  $('theme-toggle').title = dark ? 'Switch to light theme' : 'Switch to dark theme';
  $('theme-toggle').setAttribute('aria-label', $('theme-toggle').title);
}

async function changeTheme(mode) {
  prefs.theme = mode;
  savePreferences();
  $('theme-setting').value = mode;
  await api.theme(mode);
  paintTheme();
}
systemTheme.addEventListener('change', paintTheme);
bindAction($('theme-toggle'), () => changeTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
bindAction($('theme-setting'), event => changeTheme(event.target.value), 'change');
paintTheme();
changeTheme(prefs.theme).catch(toast);

function modelDisplayName() {
  return prefs.acpModel === 'gemini-4-hydrogen' ? 'Gemini 4 Hydrogen' : 'Gemini 3.8 Flash';
}

function paintEngine() {
  const label = prefs.engine === 'acp'
    ? 'Antigravity ACP · ' + modelDisplayName()
    : 'Google Translate · ' + (googleSignedIn ? 'Signed in' : 'Online');
  $('engine-label').lastElementChild.textContent = label;
  $('engine-switch').textContent = prefs.engine === 'acp' ? 'Use Google Translate' : 'Use Antigravity ACP';
}

function paintGoogleAuth(status) {
  googleSignedIn = Boolean(status?.signedIn);
  $('google-auth-status').textContent = googleSignedIn
    ? 'Signed in with Google. Translate requests and Google web tools share your session.'
    : 'Not signed in. Sign in with Google to reduce rate limits and keep Google web tools signed in.';
  $('google-login').textContent = googleSignedIn ? 'Switch account' : 'Sign in with Google';
  $('google-logout').hidden = !googleSignedIn;
  paintEngine();
}

function paintAcpStatus(status) {
  if (!status) return;
  if (!status.available) {
    $('acp-status').textContent = status.error || 'Antigravity CLI (agy) was not found on this PC.';
    $('acp-login').disabled = true;
    $('acp-logout').hidden = true;
    return;
  }
  $('acp-login').disabled = false;
  if (status.authenticated) {
    $('acp-status').textContent = 'Connected' + (status.tier ? ' · ' + status.tier : '') + ' (uses your Antigravity Google account).';
    $('acp-login').textContent = 'Reconnect Google';
    $('acp-logout').hidden = false;
  } else {
    $('acp-status').textContent = status.error || 'Sign in with Google to translate with Antigravity ACP.';
    $('acp-login').textContent = 'Sign in with Google';
    $('acp-logout').hidden = true;
  }
}

async function refreshAccountStatus() {
  const [googleStatus, acpStatus] = await Promise.all([
    api['google-auth-status'](),
    api['acp-status']()
  ]);
  paintGoogleAuth(googleStatus);
  paintAcpStatus(acpStatus);
}

function setEngine(engine) {
  prefs.engine = engine === 'google' ? 'google' : 'acp';
  $('engine-setting').value = prefs.engine;
  paintEngine();
  api['snip-settings'](snipSettings()).catch(toast);
  savePreferences();
  onInput();
}

$('engine-setting').value = prefs.engine;
const modelKey = prefs.acpModel + ':' + prefs.acpThoughtLevel;
$('acp-model-setting').value = [...$('acp-model-setting').options].some(opt => opt.value === modelKey) ? modelKey : 'gemini-3.8-flash:low';
$('speed-setting').value = prefs.speed;
$('voice-setting').value = prefs.voiceStyle;
$('engine-setting').addEventListener('change', event => {
  setEngine(event.target.value);
});
$('engine-switch').addEventListener('click', () => {
  setEngine(prefs.engine === 'acp' ? 'google' : 'acp');
});
$('acp-model-setting').addEventListener('change', event => {
  const [model, thoughtLevel] = event.target.value.split(':');
  prefs.acpModel = model || 'gemini-3.8-flash';
  prefs.acpThoughtLevel = thoughtLevel || 'low';
  savePreferences();
  paintEngine();
  api['snip-settings'](snipSettings()).catch(toast);
  onInput();
});
$('speed-setting').addEventListener('change', event => {
  prefs.speed = event.target.value;
  savePreferences();
  api['snip-settings'](snipSettings()).catch(() => {});
});
$('voice-setting').addEventListener('change', event => {
  prefs.voiceStyle = event.target.value;
  savePreferences();
});

bindAction($('google-login'), async () => {
  $('google-login').disabled = true;
  try {
    const status = await api['google-auth-login']();
    paintGoogleAuth(status);
    toast(status.signedIn ? 'Signed in to Google' : 'Google sign-in was cancelled');
  } finally {
    $('google-login').disabled = false;
  }
});
bindAction($('google-logout'), async () => {
  paintGoogleAuth(await api['google-auth-logout']());
  toast('Signed out of Google Translate session');
});

bindAction($('acp-login'), async () => {
  $('acp-login').disabled = true;
  $('acp-status').textContent = 'Complete Google sign-in in your browser…';
  try {
    const status = await api['acp-login']();
    paintAcpStatus(status);
    toast(status.authenticated ? 'Antigravity ACP connected' : 'Antigravity ACP sign-in did not complete');
  } finally {
    $('acp-login').disabled = false;
  }
});
bindAction($('acp-logout'), async () => {
  paintAcpStatus(await api['acp-logout']());
  toast('Signed out of Antigravity ACP');
});

for (const node of all('[data-prepare]')) bindAction(node, async () => {
  node.disabled = true;
  try {
    await api.prepare({ kind: node.dataset.prepare });
    toast('Speech model is ready');
  } finally { node.disabled = false; }
});

api.on('progress', event => {
  if (event.kind === 'acp' && request) {
    paintResult(event.label + '…');
  }
  const button = document.querySelector('[data-prepare="' + event.kind + '"]');
  if (!button?.disabled) return;
  button.title = event.label + (Number.isFinite(event.percent) ? ' · ' + event.percent + '%' : '');
  toast(button.title);
});

async function loadSystemSettings() {
  const settings = await api.settings();
  if (!settingsLoaded) {
    settingsLoaded = true;
    paintGoogleAuth(settings.googleAuth);
    api['acp-status']().then(paintAcpStatus).catch(() => {});
    api['snip-settings'](snipSettings()).catch(() => {});
  }
  setDisplays(settings.displays);
  const keys = [['snip', 'Screen snip', 'S'], ['clipboard', 'Translate clipboard', 'T'], ['overlay', 'Toggle overlay', 'L']];
  $('shortcuts-list').replaceChildren(...keys.map(([key, label, letter]) => {
    const row = document.createElement('div');
    const keyboard = document.createElement('kbd');
    keyboard.textContent = settings.shortcuts[key] ? 'Ctrl + Alt + ' + letter : 'Unavailable';
    row.append(label, keyboard);
    return row;
  }));
  $('snip-shortcut').hidden = !settings.shortcuts.snip;
}

paintEngine();
onInput(false);
loadSystemSettings().catch(toast);
