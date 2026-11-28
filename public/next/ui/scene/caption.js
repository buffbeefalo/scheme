// The same control works with a mouse, a keyboard and the shell's focus-returning sheet.
export function caption(sky, title, open, signal) {
  const bar = document.createElement('div'), text = document.createElement('span'), button = document.createElement('button');
  bar.className = 'scene-caption';
  button.type = 'button';
  button.className = 'orbit-index-button';
  button.textContent = title;
  button.setAttribute('aria-haspopup','dialog');
  button.addEventListener('click', () => open(button), {signal});
  bar.append(text,button);
  sky.after(bar);
  signal.addEventListener('abort', () => bar.remove(), {once:true});
  return text;
}
