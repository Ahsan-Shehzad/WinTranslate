import { $, api, bindAction, button, languageName, options } from './ui.mjs';

export function initHandwriting(getSource, insertText) {
  const dialog = $('handwriting-dialog');
  const pad = $('writing-pad');
  const results = $('handwriting-results');
  const select = $('handwriting-language');
  const context = pad.getContext('2d');
  let strokes = [];
  let stroke;
  let inkVersion = 0;

  function reset() {
    inkVersion++;
    context.clearRect(0, 0, pad.width, pad.height);
    strokes = [];
    stroke = null;
    results.replaceChildren();
  }

  function point(event) {
    const rect = pad.getBoundingClientRect();
    return [Math.round((event.clientX - rect.left) * pad.width / rect.width),
      Math.round((event.clientY - rect.top) * pad.height / rect.height), Math.round(event.timeStamp)];
  }

  bindAction($('open-handwriting'), () => {
    const source = getSource();
    const supported = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'];
    options(select, supported.map(code => [code, languageName(code)]), supported.includes(source) ? source : 'zh-CN');
    reset();
    dialog.showModal();
  });
  $('close-handwriting').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', reset);
  $('reset-handwriting').addEventListener('click', reset);
  select.addEventListener('change', () => { inkVersion++; results.replaceChildren(); });
  pad.addEventListener('pointerdown', event => {
    if (stroke || strokes.length >= 100) return;
    pad.setPointerCapture(event.pointerId);
    inkVersion++;
    results.replaceChildren();
    const [x, y, time] = point(event);
    stroke = [[x], [y], [time]];
    strokes.push(stroke);
    context.beginPath();
    context.strokeStyle = getComputedStyle(pad).color;
    context.lineWidth = 4;
    context.lineCap = context.lineJoin = 'round';
    context.moveTo(x, y);
    context.lineTo(x + 0.1, y);
    context.stroke();
  });
  pad.addEventListener('pointermove', event => {
    if (!stroke || !pad.hasPointerCapture(event.pointerId) || stroke[0].length >= 2000) return;
    const [x, y, time] = point(event);
    const index = stroke[0].length - 1;
    context.beginPath();
    context.moveTo(stroke[0][index], stroke[1][index]);
    context.lineTo(x, y);
    context.stroke();
    stroke[0].push(x);
    stroke[1].push(y);
    stroke[2].push(time);
  });
  pad.addEventListener('lostpointercapture', () => { stroke = null; });

  const recognize = $('recognize-handwriting');
  bindAction(recognize, async () => {
    if (!strokes.length) throw new Error('Draw a character first.');
    const version = inkVersion;
    recognize.disabled = true;
    results.textContent = 'Recognizing…';
    try {
      const matches = await api.handwriting({
        strokes, language: select.value, width: pad.width, height: pad.height
      });
      if (version !== inkVersion) return;
      if (!matches.length) results.textContent = 'No match. Try writing one character.';
      else results.replaceChildren(...matches.map(candidate => button(candidate, 'pen', () => {
        insertText(candidate);
        reset();
      })));
    } catch (error) {
      if (version === inkVersion) results.replaceChildren();
      throw error;
    } finally { recognize.disabled = false; }
  });
}
