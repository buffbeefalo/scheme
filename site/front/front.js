'use strict';

const daylight = matchMedia('(prefers-color-scheme: light)');
const theme = document.getElementById('theme');
function setTheme(light) {
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const label = light ? 'Switch to night' : 'Switch to dawn';
  theme.setAttribute('aria-label', label);
  theme.title = label;
}
setTheme(daylight.matches);
theme.hidden = false;
theme.addEventListener('click', () => setTheme(document.documentElement.dataset.theme !== 'light'));
daylight.addEventListener('change', () => setTheme(daylight.matches));

if (location.protocol === 'https:' || location.protocol === 'http:') {
  document.querySelector('[data-sample]').href = 'sample/index.html';
}

const image = document.getElementById('film');
const control = document.getElementById('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let playing = !reduced.matches;
function showPreview() {
  const active = playing && !document.hidden;
  image.src = active ? 'media/scheme-loop.webp' : 'media/scheme-still.png';
  control.textContent = playing ? 'Pause preview' : 'Play preview';
}
control.hidden = false;
control.addEventListener('click', () => { playing = !playing; showPreview(); });
reduced.addEventListener('change', () => { playing = !reduced.matches; showPreview(); });
document.addEventListener('visibilitychange', showPreview);
showPreview();
