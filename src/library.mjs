import { $, all, api, bindAction, button, copy, element, emptyState, languageName, persist, speak, stored, toast } from './ui.mjs';

let phrases = stored('phrases', []);
let transcripts = stored('transcripts', []);
let filter = 'saved';
let loadPhrase;
const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const phraseKey = item => JSON.stringify([item.original, item.from, item.to]);

export function isSaved(item) {
  return Boolean(phrases.find(entry => phraseKey(item) === phraseKey(entry))?.saved);
}

export function remember(item, toggleSave = false) {
  const key = phraseKey(item);
  const previous = phrases.find(entry => phraseKey(entry) === key);
  const saved = toggleSave ? !previous?.saved : Boolean(previous?.saved);
  phrases = [{ ...item, saved, date: Date.now() }, ...phrases.filter(entry => phraseKey(entry) !== key)];
  const retained = phrases.filter(entry => entry.saved);
  phrases = phrases.filter((entry, index) => index < 160 || retained.includes(entry));
  persist('phrases', phrases);
  return saved;
}

function renderLibrary() {
  const target = $('library-list');
  target.replaceChildren();
  $('clear-history').hidden = filter !== 'history';
  const query = $('library-search').value.trim().toLowerCase();
  if (filter === 'transcripts') {
    const matching = transcripts.filter(item => (item.kind + ' ' + item.text).toLowerCase().includes(query));
    for (const item of matching) {
      const row = element('article', 'message');
      const summary = element('div');
      summary.append(element('b', '', item.kind + ' · ' + time.format(item.date)), element('p', '', item.text.slice(0, 240)));
      const actions = element('div', 'inline-actions');
      actions.append(button('Export', 'download', () => api['save-file']({ type: 'txt', value: item.text }).catch(toast)),
        button('Delete', 'trash', () => {
          if (!window.confirm('Delete this saved transcript?')) return;
          transcripts = transcripts.filter(entry => entry.date !== item.date);
          persist('transcripts', transcripts);
          renderLibrary();
        }, 'quiet'));
      row.append(summary, actions);
      target.append(row);
    }
  } else {
    const matching = phrases.filter(item => (filter !== 'saved' || item.saved) && (item.original + ' ' + item.text).toLowerCase().includes(query));
    for (const item of matching) {
      const row = messageRow(item);
      const actions = row.lastElementChild;
      actions.append(button('Open', 'arrow', () => loadPhrase(item)),
        button(item.saved ? 'Unsave' : 'Save', 'star', () => {
          remember(item, true);
          renderLibrary();
        }, 'quiet'));
      target.append(row);
    }
  }
  if (!target.children.length) target.append(emptyState('bookmark', query ? 'No matches' : 'Nothing here yet',
    query ? 'Try a different search.' : 'Translate text, save a phrase, or save a session transcript.'));
}

export function messageRow(item) {
  const row = element('article', 'message');
  const body = element('div');
  const original = element('p', 'original', item.original);
  const result = element('p', 'translation', item.text);
  original.dir = result.dir = 'auto';
  body.append(element('b', '', (item.speaker ? 'Speaker ' + item.speaker + ' · ' : '') + languageName(item.from) + ' → ' + languageName(item.to)), original, result);
  const actions = element('div', 'inline-actions');
  actions.append(button('Listen', 'volume', () => speak(item.text, item.to).catch(toast), 'quiet'),
    button('Copy', 'copy', () => copy(item.text).catch(toast), 'quiet'));
  row.append(body, actions);
  return row;
}

export async function saveTranscript(kind, items) {
  if (!items.length) return toast('There is no transcript to save yet.');
  const text = items.map(item => {
    const direction = languageName(item.from) + ' → ' + languageName(item.to);
    return (item.speaker ? 'Speaker ' + item.speaker + ' · ' : '') + direction + '\n' + item.original + '\n' + item.text;
  }).join('\n\n');
  const value = kind + ' · ' + time.format(Date.now()) + '\n\n' + text;
  if (!transcripts.some(item => item.kind === kind && item.text.endsWith('\n\n' + text))) {
    transcripts = [{ kind, text: value, date: Date.now() }, ...transcripts].slice(0, 30);
    persist('transcripts', transcripts);
  }
  toast('Saved in your transcript library');
  await api['save-file']({ type: 'txt', value });
}

export function initLibrary(openPhrase) {
  loadPhrase = openPhrase;
  for (const node of all('[data-library]')) node.addEventListener('click', () => {
    filter = node.dataset.library;
    for (const tab of all('[data-library]')) {
      const selected = tab === node;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-pressed', selected);
    }
    renderLibrary();
  });
  $('library-search').addEventListener('input', renderLibrary);
  bindAction($('clear-history'), () => {
    if (!window.confirm('Clear translation history? Saved phrases will be kept.')) return;
    phrases = phrases.filter(item => item.saved);
    persist('phrases', phrases);
    renderLibrary();
  });
  return renderLibrary;
}
