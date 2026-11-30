export const api = window.wintranslate;
export const $ = id => document.getElementById(id);
export const all = (selector, parent = document) => [...parent.querySelectorAll(selector)];

const icons = {
  translate: '<path d="M3 5h12M9 3v2m4 0c-.8 4.7-4.2 8.1-9 10M6 8c1.1 2.4 2.7 4.1 5 5.5M12 21l4.3-10h1.4L22 21m-8-3h6"/>',
  conversation: '<path d="M20 12V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2v4l5-4h6a2 2 0 0 0 2-2Zm-13-3h9m-9 3h5"/>',
  scan: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3M3 12h18"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12h4m3 0h3M7 15h10"/>',
  bookmark: '<path d="M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4Z"/>',
  settings: '<path d="m9 3-.7 2.3-2 .9L4 5.5 2.5 8l1.6 1.8v2.4L2.5 14 4 16.5l2.3-.7 2 .9L9 19h3l.7-2.3 2-.9 2.3.7 1.5-2.5-1.6-1.8V9.8L18.5 8 17 5.5l-2.3.7-2-.9L12 3z" transform="translate(1.5 1)"/><circle cx="12" cy="12" r="3"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18m-13 0v12"/>',
  chevron: '<path d="m10 6 6 6-6 6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  moon: '<path d="M20.9 13.4A9 9 0 1 1 10.6 3.1a7.5 7.5 0 0 0 10.3 10.3Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>',
  text: '<path d="M4 6h16M4 10h16M4 14h11m-11 4h8"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="8.5" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',
  camera: '<path d="M8 6l1.5-2h5L16 6h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"/><circle cx="12" cy="13" r="3.5"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  swap: '<path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6"/>',
  pen: '<path d="m14 5 5 5M4 20l5-1 11-11a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z"/>',
  clipboard: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H5v16h14V5h-3m-7 7h6m-6 4h6"/>',
  volume: '<path d="M3 10v4h4l5 4V6l-5 4Zm12-1a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m6 0v6H5V7h6"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  history: '<path d="M4 11a8 8 0 1 1 2 6m-2-6V5m0 6h6m2-3v5l3 2"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>'
};

export function icon(name) {
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (icons[name] ?? '') + '</svg>';
}

export function fillIcons(parent = document) {
  for (const element of all('[data-icon]', parent)) element.innerHTML = icon(element.dataset.icon);
}

export function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

export function button(label, symbol, action, style = 'outlined') {
  const node = element('button', 'button ' + style);
  node.type = 'button';
  setButton(node, symbol, label);
  node.addEventListener('click', action);
  return node;
}

export function setButton(node, symbol, label) {
  const glyph = element('span');
  glyph.innerHTML = icon(symbol);
  node.replaceChildren(glyph, document.createTextNode(label));
}

let toastTimer;
export function toast(message) {
  const node = $('toast');
  node.textContent = typeof message === 'string' ? message : message.message.replace(/^Error invoking remote method '.+?': Error: /, '');
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 5500);
}

const languageCodes = ('ab ace ach aa af sq alz am ar hy as av awa ay az ban bal bm bci ba eu btx bts bbc be bem bn bew bho bik bs br bg bua yue ca ceb ch ce ny zh-CN zh-TW chk cv co crh crh-Latn hr cs da fa-AF dv din doi dov nl dyu dz en eo et ee fo fj tl fi fon fr fr-CA fy fur ff gaa gl ka de el gn gu ht cnh ha haw iw hil hi hmn hu hrx iba is ig ilo id iu-Latn iu ga it jam ja jw kac kl kn kr pam kk kha km cgg kg rw ktu trp kv gom ko kri ku ckb ky lo ltg la lv lij li ln lt lmo lg luo lb mk mad mai mak mg ms ms-Arab ml mt mam gv mi mr mh mwr mfe chm mni-Mtei min lus mn my nhe ndc-ZW nr new bm-Nkoo no nus oc or om os pag pap ps fa pl pt pt-PT pa pa-Arab qu kek rom ro rn ru se sm sg sa sat-Latn sat gd nso sr st crs shn sn scn szl sd si sk sl so es su sus sw ss sv ty tg ber-Latn ber ta tt te tet th bo ti tiv tpi to lua ts tn tcy tum tr tk tyv ak udm uk ur ug uz ve vec vi war cy wo xh sah yi yo yua zap zu').split(' ');
const languageLabels = {
  ab: 'Abkhaz', ach: 'Acholi', alz: 'Alur', av: 'Avar', bci: 'Baoulé', btx: 'Batak Karo', bts: 'Batak Simalungun',
  bn: 'Bengali', bua: 'Buryat', ny: 'Chichewa', 'zh-CN': 'Chinese (Simplified)', 'zh-TW': 'Chinese (Traditional)',
  crh: 'Crimean Tatar (Cyrillic)', dv: 'Dhivehi', dov: 'Dombe', 'fr-CA': 'French (Canada)', fy: 'Frisian',
  ff: 'Fulani', cnh: 'Hakha Chin', hrx: 'Hunsrik', ilo: 'Ilocano', 'iu-Latn': 'Inuktut (Latin)',
  iu: 'Inuktut (Syllabics)', jam: 'Jamaican Patois', kac: 'Jingpo', pam: 'Kapampangan', cgg: 'Kiga', kg: 'Kikongo',
  ktu: 'Kituba', trp: 'Kokborok', ku: 'Kurdish (Kurmanji)', ckb: 'Kurdish (Sorani)', lg: 'Luganda', mak: 'Makassar',
  'ms-Arab': 'Malay (Jawi)', mam: 'Mam', mwr: 'Marwadi', mfe: 'Mauritian Creole', chm: 'Meadow Mari',
  'mni-Mtei': 'Meiteilon (Manipuri)', min: 'Minang', my: 'Myanmar (Burmese)', nhe: 'Nahuatl (Eastern Huasteca)',
  'ndc-ZW': 'Ndau', nr: 'Ndebele (South)', new: 'Nepalbhasa (Newari)', 'bm-Nkoo': 'NKo', or: 'Odia (Oriya)',
  os: 'Ossetian', pt: 'Portuguese (Brazil)', 'pt-PT': 'Portuguese (Portugal)', pa: 'Punjabi (Gurmukhi)',
  'pa-Arab': 'Punjabi (Shahmukhi)', kek: 'Qʼeqchiʼ', rom: 'Romani', se: 'Sami (North)', sat: 'Santali (Ol Chiki)',
  gd: 'Scots Gaelic', nso: 'Sepedi', st: 'Sesotho', crs: 'Seychellois Creole', 'ber-Latn': 'Tamazight',
  ber: 'Tamazight (Tifinagh)', lua: 'Tshiluba', tyv: 'Tuvan', ak: 'Twi', yua: 'Yucatec Maya'
};
const languageDisplay = new Intl.DisplayNames(['en'], { type: 'language' });
export function languageName(code) {
  if (code === 'auto') return 'Detect language';
  if (Object.hasOwn(languageLabels, code)) return languageLabels[code];
  try { return languageDisplay.of(code) || code; } catch { return code; }
}

const speechCodes = new Set(('af sq am ar hy as az eu be bn bs bg my ca zh yue hr cs da nl en et fi fr gl ka de el gu ht ha haw iw hi hu is id it ja jw kn kk km ko la lv ln lt lb mk mg ms ml mt mi mr mn ne no oc ps fa pl pt pa ro ru sa sr sn sd si sk sl so es su sw sv tl tg ta tt te th tr tk uk ur uz vi cy yi yo').split(' '));

export function options(node, values, selected) {
  node.replaceChildren(...values.map(([value, label]) => new Option(label, value, false, value === selected)));
}

export function fillLanguage(id, selected, auto = false, speech = false) {
  const preferred = ['en', 'zh-CN', 'zh-TW'];
  const rest = languageCodes.filter(code => !preferred.includes(code) && (!speech || speechCodes.has(code.split('-')[0])))
    .sort((a, b) => languageName(a).localeCompare(languageName(b)));
  options($(id), [...(auto ? ['auto'] : []), ...preferred, ...rest].map(code => [code, languageName(code)]), selected);
  return $(id).value;
}

const defaultPrefs = {
  theme: 'system',
  engine: 'acp',
  acpModel: 'gemini-3.8-flash',
  acpThoughtLevel: 'low',
  from: 'en',
  to: 'zh-CN',
  speed: 'normal',
  voiceStyle: 'natural',
  microphone: '',
  conversationA: 'en',
  conversationB: 'zh-CN',
  captionFrom: 'en',
  captionTo: 'zh-CN',
  captionSpeed: 'realtime',
  display: '',
  position: 'bottom',
  captionSize: '34',
  bilingual: true,
  readConversation: false
};

export function stored(key, fallback) {
  try { return JSON.parse(localStorage.getItem('wintranslate-' + key)) ?? fallback; }
  catch { return fallback; }
}

export function persist(key, value) {
  try { localStorage.setItem('wintranslate-' + key, JSON.stringify(value)); }
  catch { toast('Local storage is full. Export a transcript to keep a copy.'); }
}

export const prefs = { ...defaultPrefs, ...stored('preferences', {}) };
if (!['acp', 'google'].includes(prefs.engine)) prefs.engine = 'acp';

export function savePreferences() {
  persist('preferences', prefs);
}

export function translate(text, from, to, details = false) {
  return api.translate({
    text,
    from,
    to,
    engine: prefs.engine,
    model: prefs.acpModel,
    thoughtLevel: prefs.acpThoughtLevel,
    details
  });
}

let playback = 0;
let playingAudio;
let finishAudio;

function cancelPlayback() {
  playback++;
  speechSynthesis.cancel();
  playingAudio?.pause();
  finishAudio?.();
}

function findVoice(voices, language) {
  return voices.find(item => item.lang.toLowerCase() === language.toLowerCase())
    ?? (language.startsWith('zh-') ? undefined : voices.find(item => item.lang.split('-')[0] === language.split('-')[0]));
}

function speakSystemVoice(text, voice, rate) {
  return new Promise(resolve => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.rate = rate;
    const finish = () => {
      if (finishAudio === finish) finishAudio = null;
      resolve();
    };
    finishAudio = finish;
    utterance.onend = utterance.onerror = finish;
    speechSynthesis.speak(utterance);
  });
}

export async function speak(text, language) {
  if (!text.trim() || !language || language === 'auto') return;
  cancelPlayback();
  const generation = playback;
  const voices = speechSynthesis.getVoices();
  const naturalVoices = voices.filter(voice => !voice.localService || /\bnatural\b|\bneural\b|\bonline\b/i.test(voice.name));
  const rate = prefs.speed === 'slower' ? 0.55 : prefs.speed === 'slow' ? 0.75 : 1;

  if (prefs.voiceStyle === 'system') {
    const localVoice = findVoice(voices, language);
    if (localVoice) return speakSystemVoice(text, localVoice, rate);
  } else {
    const naturalVoice = findVoice(naturalVoices, language);
    if (naturalVoice) return speakSystemVoice(text, naturalVoice, rate);
  }

  try {
    const { audio: segments, mime } = await api.speak({ text, language, slow: false });
    for (const segment of segments) {
      if (generation !== playback) return;
      const url = URL.createObjectURL(new Blob([segment], { type: mime }));
      const audio = new Audio(url);
      playingAudio = audio;
      audio.playbackRate = rate;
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
  } catch (error) {
    const fallbackVoice = findVoice(voices, language);
    if (fallbackVoice && generation === playback) return speakSystemVoice(text, fallbackVoice, rate);
    throw error;
  }
}

export function emptyState(symbol, title, description) {
  const node = element('div', 'empty-state');
  const glyph = element('span', 'tile-icon');
  glyph.innerHTML = icon(symbol);
  node.append(glyph, element('strong', '', title), element('p', '', description));
  return node;
}

export function bindAction(node, action, event = 'click') {
  node.addEventListener(event, async value => {
    try { await action(value); }
    catch (error) { toast(error); }
  });
}

export async function copy(value) {
  await api.copy(value);
  toast('Copied to clipboard');
}
