const caption = document.getElementById('caption');
const original = document.getElementById('original');
const translation = document.getElementById('translation');
const closeButton = document.getElementById('overlay-close');

closeButton.addEventListener('mouseenter', () => window.overlay.setInteractive(true));
closeButton.addEventListener('mouseleave', () => window.overlay.setInteractive(false));
closeButton.addEventListener('click', () => window.overlay.close());

window.overlay.onCaption(value => {
  document.body.dataset.position = value.position;
  caption.style.setProperty('--caption-size', value.size + 'px');
  original.textContent = value.bilingual ? value.original : '';
  translation.textContent = value.text || (value.listening ? 'Listening…' : '');
  caption.hidden = !translation.textContent && !original.textContent;
});
