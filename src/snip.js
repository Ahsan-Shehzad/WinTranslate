const desktop = document.getElementById('desktop');
const region = document.getElementById('region');
let start;

window.snip.image().then(url => {
  if (url) desktop.src = url;
  else window.snip.cancel();
}).catch(() => window.snip.cancel());

function point(event) {
  return [Math.max(0, Math.min(innerWidth, event.clientX)), Math.max(0, Math.min(innerHeight, event.clientY))];
}

function box(event) {
  const [x, y] = point(event);
  return [Math.min(start[0], x), Math.min(start[1], y), Math.max(start[0], x), Math.max(start[1], y)];
}

addEventListener('pointerdown', event => {
  if (event.button !== 0 || start || !desktop.complete) return;
  document.body.setPointerCapture(event.pointerId);
  start = point(event);
  region.hidden = false;
  document.body.classList.add('selecting');
  paint(event);
});

function paint(event) {
  if (!start) return;
  const [left, top, right, bottom] = box(event);
  Object.assign(region.style, { left: left + 'px', top: top + 'px', width: right - left + 'px', height: bottom - top + 'px' });
}

function reset() {
  start = null;
  document.body.classList.remove('selecting');
  region.hidden = true;
}

addEventListener('pointermove', paint);
addEventListener('pointerup', event => {
  if (!start) return;
  const [left, top, right, bottom] = box(event);
  reset();
  if (right - left >= 8 && bottom - top >= 8) window.snip.select([left / innerWidth, top / innerHeight, right / innerWidth, bottom / innerHeight]);
});
addEventListener('pointercancel', reset);
addEventListener('contextmenu', event => { event.preventDefault(); window.snip.cancel(); });
addEventListener('keydown', event => { if (event.key === 'Escape') window.snip.cancel(); });
