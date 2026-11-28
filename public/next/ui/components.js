import { formatPercent, formatTime } from '../core/format.js';
import { readingState, renderReading, presentReading } from './reading.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function button(label, { onClick, primary = false, disabledReason, pending = false } = {}) {
  const control = element('button', primary ? 'button solid' : 'button', label);
  control.type = 'button';
  if (disabledReason || pending) {
    control.disabled = Boolean(disabledReason);
    control.setAttribute('aria-disabled', 'true');
    if (pending) control.setAttribute('aria-busy', 'true');
    control.append(element('small', 'control-note', disabledReason || 'Checking'));
  } else if (onClick) {
    control.addEventListener('click', onClick);
  }
  return control;
}

export function row({ label, href, detail, action, selected = false }) {
  const item = element('div', selected ? 'list-row selected' : 'list-row');
  const body = element('div');
  const target = href && URL.parse(href, document.baseURI);
  const linked = target && (target.protocol === 'https:' || target.protocol === 'http:');
  const title = element(linked ? 'a' : 'strong', linked ? 'row-link' : '', label);
  if (linked) {
    title.href = href;
    if (selected) title.setAttribute('aria-current', 'page');
  }
  body.append(title);
  if (href && !linked) body.append(element('span', 'control-note', 'Unavailable'));
  if (detail != null) {
    const note = element('div', 'note');
    note.append(detail);
    body.append(note);
  }
  item.append(body);
  if (action) item.append(action);
  return item;
}

export function pageTitle(title, summary) {
  const header = element('header', 'page-title');
  header.append(element('h1', '', title));
  if (summary) header.append(element('p', 'subtitle', summary));
  return header;
}

export function compactRecord({ name, state, summary, age, action }) {
  const row = element('li');
  for (const [part, content] of Object.entries({ name, state, summary, age, action })) {
    const cell = element(part === 'name' ? 'strong' : 'div', 'record-' + part);
    if (content != null) cell.append(content);
    row.append(cell);
  }
  return row;
}

export function glanceLine(label, reading, clock, options) {
  const value = presentReading(reading, clock, options);
  if (!value.dataset) return value; // A capability known to be absent contributes no label or mark.
  const line = element('div', 'glance-line');
  line.dataset.state = value.dataset.state;
  const mark = element('i', 'glance-mark');
  mark.setAttribute('aria-hidden', 'true');
  line.append(element('span', 'glance-label', label), value, mark);
  return line;
}

export function record({ title, content }) {
  const article = element('article', 'record');
  article.append(element('h2', '', title));
  if (content != null) article.append(content);
  return article;
}

export function compactMeter(options) {
  if (!options.reading || options.reading.state === 'unsupported') return document.createDocumentFragment();
  return allowanceMeter(options, true);
}

export function meter(options) {
  return allowanceMeter(options, false);
}

function allowanceMeter({ label, scope, reading, resetAt, clock }, compact) {
  const now = clock.now();
  const fixedClock = { now: () => now };
  const resetKnown = resetAt && readingState(resetAt, now) === 'fresh' && Number.isSafeInteger(resetAt.value)
    && resetAt.value >= 0 && resetAt.value <= 8640000000000000;
  const expired = resetKnown && now >= resetAt.value;
  const percentUnit = ['%', 'percent'].includes(reading.unit);
  const measured = percentUnit && Number.isFinite(reading.value) && reading.value >= 0 && reading.value <= 100;
  let evidence = compact && !percentUnit ? { ...reading, lastGood: null } : reading;
  if (expired && readingState(reading, now) === 'fresh') evidence = { ...evidence, state: 'stale' };
  if (!measured && ['fresh', 'stale'].includes(evidence.state)) evidence = { ...evidence, value: null, state: 'unknown' };
  const state = readingState(evidence, now);
  const usable = measured && (state === 'fresh' || state === 'stale');
  const box = element('div', compact ? 'allowance-row compact-allowance' : 'allowance-row');
  const track = element('div', usable ? 'meter ' + state : 'meter no-data');
  // A missing percentage has no numeric accessibility value, including an implicit zero.
  if (usable) {
    const fill = element('span');
    fill.style.width = reading.value + '%';
    track.append(fill);
  }
  if (usable && state === 'fresh') {
    track.setAttribute('role', 'meter');
    track.setAttribute('aria-label', label);
    track.setAttribute('aria-valuenow', String(reading.value));
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuetext', reading.value + '%');
  } else {
    track.setAttribute('aria-hidden', 'true');
  }
  box.append(element('h3', '', label));
  if (scope) box.append(element('p', 'note', scope));
  box.append(compact ? presentReading(evidence, fixedClock, { format: formatPercent }) : renderReading(evidence, fixedClock));
  if (usable || !compact) box.append(track);
  if (resetAt && !(compact && resetAt.state === 'unsupported')) {
    const reset = element('div', 'reset source');
    if (resetKnown) {
      const stamp = element('time');
      stamp.dateTime = new Date(resetAt.value).toISOString();
      stamp.textContent = compact ? formatTime(resetAt.value, now) : stamp.dateTime.replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC');
      reset.append('Reset time ', stamp, '.');
      if (expired) reset.append(' Reset time passed.');
    } else {
      reset.append('Reset time ', compact
        ? presentReading(resetAt, fixedClock, { format: at => formatTime(at, now) })
        : renderReading(resetAt, fixedClock));
    }
    box.append(reset);
  }
  return box;
}

let controlId = 0;
export function formRow({ label, control, description, forId }) {
  const row = element('div', 'setting-row');
  const name = element(forId ? 'label' : 'span', 'form-label');
  if (forId) name.htmlFor = forId;
  name.append(label);
  const field = element('div', 'form-control');
  field.append(control);
  row.append(name, field);
  if (description) {
    const note = element('div', 'form-description note');
    note.append(description);
    row.append(note);
  }
  return row;
}

function switchFace(word) {
  const face = element('span', 'switch-face');
  const track = element('span', 'switch-track');
  track.setAttribute('aria-hidden', 'true');
  track.hidden = !['On', 'Off'].includes(word);
  track.append(element('i'));
  face.append(track, element('span', 'switch-label', word));
  return face;
}

export function deviceSwitch({ label, checked, description, disabled = false, onChange }) {
  const input = element('input');
  input.type = 'checkbox'; input.checked = checked; input.disabled = disabled;
  input.id = 'setting-' + ++controlId;
  const control = element('span', 'switch device-switch');
  const face = () => switchFace(input.checked ? 'On' : 'Off');
  control.append(input, face());
  input.addEventListener('change', () => {
    if (!onChange(input.checked)) input.checked = !input.checked;
    control.lastElementChild.replaceWith(face());
  });
  return formRow({ label, forId: input.id, control, description });
}

export function switchButton({ label, state, disabled, onClick }) {
  const control = button('', { onClick });
  control.className = 'switch';
  control.setAttribute('aria-label', label);
  control.disabled = disabled;
  if (state === 'on' || state === 'off') {
    control.setAttribute('role', 'switch');
    control.setAttribute('aria-checked', String(state === 'on'));
  }
  control.append(switchFace(state === 'unknown' ? 'Not read yet' : state[0].toUpperCase() + state.slice(1)));
  return control;
}

export function tabRow(label, links, signal) {
  const nav = element('nav', 'subnav');
  nav.setAttribute('aria-label', label);
  nav.append(...links);
  function edges() {
    nav.toggleAttribute('data-clip-start', nav.scrollLeft > 1);
    nav.toggleAttribute('data-clip-end', nav.scrollWidth - nav.clientWidth - nav.scrollLeft > 1);
  }
  function reveal() {
    const active = nav.querySelector('[aria-current="page"]');
    if (active) {
      const box = nav.getBoundingClientRect(), tab = active.getBoundingClientRect();
      if (tab.left < box.left) nav.scrollLeft += tab.left - box.left - 12;
      else if (tab.right > box.right) nav.scrollLeft += tab.right - box.right + 12;
    }
    edges();
  }
  nav.addEventListener('scroll', edges, { passive: true, signal });
  const observer = new ResizeObserver(reveal);
  observer.observe(nav);
  for (const link of links) observer.observe(link);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  return nav;
}

function switchControl({ label, checked, scope, effective, disabledReason, pending = false, onChange }) {
  const name = element('strong', '', label);
  const id = 'setting-' + ++controlId;
  name.id = id;
  const description = element('p', 'note', [scope, effective].filter(Boolean).join('. '));
  description.id = id + '-scope';
  const status = element('p', 'control-note');
  status.id = id + '-result';
  const control = element('button', 'switch');
  control.type = 'button';
  control.setAttribute('aria-labelledby', id);
  control.setAttribute('aria-describedby', description.id + ' ' + status.id);
  let observed = checked;
  function display() {
    const known = typeof observed === 'boolean';
    control.disabled = !known || Boolean(disabledReason) || !onChange;
    control.setAttribute('aria-disabled', String(control.disabled || pending));
    control.setAttribute('aria-busy', String(pending));
    if (known) {
      control.setAttribute('role', 'switch');
      control.setAttribute('aria-checked', String(observed));
    }
    control.replaceChildren(switchFace(known ? (observed ? 'On' : 'Off') : 'Unknown'));
  }
  if (disabledReason) status.textContent = disabledReason;
  else if (typeof checked !== 'boolean') status.textContent = 'No confirmed reading.';
  else if (!onChange) status.textContent = 'Read only.';
  else if (pending) status.textContent = 'Checking';
  control.addEventListener('click', async () => {
    if (pending || control.disabled) return;
    pending = true;
    status.textContent = 'Checking';
    display();
    try {
      const readBack = await onChange(!observed);
      if (typeof readBack !== 'boolean') throw new Error('No confirmed reading');
      observed = readBack;
      status.textContent = '';
    } catch {
      status.textContent = "Change wasn't confirmed. Check again.";
    } finally {
      pending = false;
      display();
    }
  });
  display();
  const notes = document.createDocumentFragment();
  notes.append(description, status);
  return formRow({ label: name, control, description: notes });
}
export { switchControl as switch };

let sheetSequence = 0;

export function openSheet(root, { title, content, invoker = root.ownerDocument.activeElement, onClose }) {
  const dialog = element('dialog', 'sheet');
  const head = element('header', 'sheet-head');
  const name = element('h2', '', title);
  name.id = 'sheet-title-' + ++sheetSequence;
  dialog.setAttribute('aria-labelledby', name.id);
  const dismiss = button('Close', { onClick: close });
  head.append(name, dismiss);
  const body = element('div', 'sheet-body');
  if (content != null) body.append(content);
  dialog.append(head, body);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    if (invoker?.isConnected) invoker.focus({ preventScroll: true });
    onClose?.();
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', close, { once: true });
  let pressedBackdrop = false;
  function outside(event) {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
  }
  dialog.addEventListener('pointerdown', event => { pressedBackdrop = outside(event); });
  dialog.addEventListener('click', event => { if (pressedBackdrop && outside(event)) close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]')]
      .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true }));
    const first = controls[0], last = controls.at(-1);
    const active = dialog.ownerDocument.activeElement;
    if (event.shiftKey ? active === first : active === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });
  root.append(dialog);
  dialog.showModal();
  dismiss.focus();
  return close;
}
