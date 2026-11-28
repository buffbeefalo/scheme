import { formatAge, formatReadingValue, formatTime } from '../core/format.js';

const words = { checking: 'Checking', fresh: 'Fresh', stale: 'Stale', failed: 'Check failed',
  unknown: 'Unknown', unsupported: 'Unsupported', empty: 'Empty' };

const instant = value => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const observedAt = reading => instant(reading.acquiredAt) ? reading.acquiredAt : reading.receivedAt;
const receivedOnly = reading => !instant(reading.acquiredAt);

export function readingState(reading, now) {
  if (reading.lastAttempt?.ok === false && ['fresh', 'empty', 'stale'].includes(reading.state)) return 'failed';
  if (reading.state !== 'fresh' && reading.state !== 'empty') return Object.hasOwn(words, reading.state) ? reading.state : 'unknown';
  const at = observedAt(reading);
  if (reading.lastAttempt?.ok !== true || !instant(at) || !Number.isFinite(now) || at > now || reading.value == null) return 'unknown';
  return instant(reading.validUntil) && now >= reading.validUntil ? 'stale' : reading.state;
}

function span(className, text) {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

function time(at, text) {
  const iso = new Date(at).toISOString();
  const el = document.createElement('time');
  el.dateTime = iso;
  el.textContent = text ?? iso.replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC');
  return el;
}

function ageStamp(reading, now) {
  const at = observedAt(reading);
  const kind = receivedOnly(reading) ? 'Received' : 'Observed';
  const el = time(at, (receivedOnly(reading) ? 'Received ' : '') + formatAge(now - at));
  el.className = 'age';
  el.title = kind + ' ' + el.dateTime;
  return el;
}

function valueText(value, unit) {
  if (value == null) return '';
  if (typeof value === 'number') return String(value) + (unit === '%' ? '%' : unit ? ' ' + unit : '');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value) && !value.length) return 'Empty';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function dated(reading) {
  const at = observedAt(reading);
  if (!instant(at)) return ['Time unknown.'];
  return [receivedOnly(reading) ? 'Received ' : 'Observed ', time(at), '.'];
}

function evidenceClock(reading, state) {
  if (instant(reading.lastAttempt?.at) && (state === 'failed' || reading.lastAttempt.ok === false || !instant(observedAt(reading)))) {
    return ['Checked', reading.lastAttempt.at];
  }
  return [receivedOnly(reading) ? 'Received' : 'Observed', observedAt(reading)];
}

function captionKey(reading, state) {
  const [kind, at] = evidenceClock(reading, state);
  return instant(at)
    ? JSON.stringify([state, reading.source, reading.audience, kind, at, reading.validUntil, reading.expectedCadenceMs, reading.lastAttempt?.error])
    : null;
}

function evidenceLine(reading, state) {
  const [kind, at] = evidenceClock(reading, state);
  const line = span('source', reading.source + '. ');
  if (instant(at)) line.append(kind + ' ', time(at), '.');
  else line.append('Time unknown.');
  if (reading.lastAttempt?.ok === false) {
    if (state !== 'failed') line.append(' Check failed.');
    if (reading.lastAttempt.error) line.append(' ' + reading.lastAttempt.error);
  }
  return line;
}

function readingNode(reading, now, state, ownCaption, formatValue = valueText) {
  const el = document.createElement('div');
  el.className = 'reading';
  el.dataset.state = state;
  if (state !== 'fresh') el.append(span('state', words[state]));
  if (state === 'fresh' || state === 'stale') {
    el.append(span('value', formatValue(reading.value, reading.unit)));
  }
  if (state === 'fresh' || state === 'empty') {
    if (ownCaption) el.append(ageStamp(reading, now));
    return el;
  }

  if (ownCaption) el.append(evidenceLine(reading, state));
  const good = reading.lastGood ?? (state === 'stale' && reading.value != null && reading.lastAttempt?.ok === true ? reading : null);
  const last = span('source last-value', 'No successful reading recorded.');
  if (good) {
    last.textContent = 'Last good reading ' + formatValue(good.value, reading.unit) + '. ';
    last.append(...dated(good));
  }
  el.append(last);
  return el;
}

export function renderReading(reading, clock, formatValue, sharedWith) {
  const now = clock.now(), state = readingState(reading, now);
  const sharedKey = sharedWith && captionKey(sharedWith, readingState(sharedWith, now));
  return readingNode(reading, now, state, !sharedKey || captionKey(reading, state) !== sharedKey, formatValue);
}

let sectionId = 0;

// Entries carry their visible label and the original admitted reading.
export function renderReadingSection(title, entries, clock) {
  const now = clock.now();
  const section = document.createElement('section');
  section.className = 'journal-section';
  const heading = document.createElement('h2');
  heading.id = 'reading-section-' + ++sectionId;
  heading.textContent = title;
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading);

  const groups = new Map();
  for (const entry of entries) {
    const r = entry.reading;
    const state = readingState(r, now);
    const key = captionKey(r, state) ?? Symbol();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...entry, state });
  }
  let groupIndex = 0;
  for (const group of groups.values()) {
    const container = document.createElement('div');
    container.className = 'reading-group';
    if (group.length > 1) {
      const { reading, state } = group[0];
      const caption = document.createElement('p');
      caption.className = 'source';
      caption.id = heading.id + '-clock-' + ++groupIndex;
      if (state === 'fresh' || state === 'empty') {
        caption.classList.add('shared-age');
        caption.append(reading.source + ', ', ageStamp(reading, now));
      } else {
        caption.append(words[state] + '. ', evidenceLine(reading, state));
      }
      container.setAttribute('role', 'group');
      container.setAttribute('aria-labelledby', caption.id);
      container.append(caption);
    }
    const list = document.createElement('dl');
    for (const { label, reading, state } of group) {
      const row = document.createElement('div');
      row.className = 'reading-row';
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.append(readingNode(reading, now, state, group.length === 1));
      row.append(term, detail);
      list.append(row);
    }
    container.append(list);
    section.append(container);
  }
  return section;
}

const noticeKeys = new WeakMap();

function compactFacts(reading, now, { format = formatReadingValue, reason } = {}) {
  const r = reading ?? {};
  const state = readingState(r, now);
  if (state === 'unsupported') return { state };
  const current = ['fresh', 'empty', 'stale'].includes(state) && r.value != null;
  const good = current ? r : r.lastGood;
  const value = good?.value;
  const empty = Array.isArray(value) && !value.length;
  const text = value == null ? '—' : empty && format === formatReadingValue ? 'None' : format(value, r.unit);
  const usable = text != null && text !== '' && text !== '—';
  const at = good && observedAt(good);
  const knownTime = instant(at) && at <= now;
  const received = good && receivedOnly(good);
  const failed = state === 'failed' || r.lastAttempt?.ok === false;
  const when = knownTime ? (received ? 'received ' : 'as of ') + formatTime(at, now) : 'time unavailable';
  let caption = '';
  if (!usable) {
    caption = reason || (failed ? 'couldn’t read this' : value != null ? 'value unavailable'
      : state === 'checking' ? 'checking now' : 'not read yet');
  } else if (state !== 'fresh' && state !== 'empty') {
    caption = failed ? 'couldn’t update, ' + when : when;
  }
  // Only identical evidence may silence a row. A failed attempt and its retained value have separate clocks.
  const share = caption && r.source && r.audience && (state === 'stale' && knownTime || state === 'failed' && instant(r.lastAttempt?.at) ||
    state === 'unknown' && !usable && reason && !r.lastGood && r.lastAttempt?.ok == null);
  const key = share ? JSON.stringify([state, r.source, r.audience, received, at ?? null, failed ? r.lastAttempt?.at : null,
    r.validUntil, r.expectedCadenceMs, r.lastAttempt?.error, caption]) : null;
  const shownState = !usable && (state === 'fresh' || state === 'empty') ? 'unknown' : state;
  return { state: shownState, text: usable ? text : '—', caption, key, when };
}

function compactNode(facts, notice) {
  if (facts.state === 'unsupported') return document.createDocumentFragment();
  const el = document.createElement('div');
  el.className = 'reading compact-reading';
  el.dataset.state = facts.state;
  el.append(span('value', facts.text));
  if (facts.caption) {
    if (facts.key && noticeKeys.get(notice) === facts.key) el.setAttribute('aria-describedby', notice.id);
    else el.append(span('reading-caption', facts.caption));
  }
  return el;
}

export function presentReading(reading, clock, options = {}) {
  return compactNode(compactFacts(reading, clock.now(), options), options.notice);
}

function noticeFor(facts) {
  const first = facts[0];
  if (facts.length < 2 || !first.key || !facts.every(f => f.key === first.key)) return document.createDocumentFragment();
  const el = document.createElement('p');
  el.className = 'section-notice';
  el.id = 'reading-notice-' + ++sectionId;
  el.textContent = first.state === 'failed'
    ? (first.text !== '—' ? 'Couldn’t update these readings, ' + first.when + '.'
      : first.caption === 'couldn’t read this' ? 'Couldn’t read these values.' : first.caption)
    : first.state === 'unknown' ? first.caption + '.' : 'Readings ' + first.caption + '.';
  noticeKeys.set(el, first.key);
  return el;
}

export function sectionNotice(entries, clock) {
  const now = clock.now();
  return noticeFor(entries.map(entry => compactFacts(entry.reading, now, entry)).filter(f => f.state !== 'unsupported'));
}

export function presentReadingSection(title, entries, clock) {
  const now = clock.now();
  const section = document.createElement('section');
  section.className = 'journal-section compact-reading-section';
  const heading = document.createElement('h2');
  heading.id = 'reading-section-' + ++sectionId;
  heading.textContent = title;
  section.setAttribute('aria-labelledby', heading.id);
  section.append(heading);

  const groups = new Map();
  for (const entry of entries) {
    const facts = compactFacts(entry.reading, now, entry);
    if (facts.state === 'unsupported') continue;
    const key = facts.key ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ label: entry.label, facts });
  }
  for (const rows of groups.values()) {
    const notice = noticeFor(rows.map(row => row.facts));
    const list = document.createElement('dl');
    list.className = 'label-columns';
    for (const { label, facts } of rows) {
      const term = document.createElement('dt');
      term.textContent = label;
      const detail = document.createElement('dd');
      detail.append(compactNode(facts, notice));
      list.append(term, detail);
    }
    section.append(notice, list);
  }
  return groups.size ? section : document.createDocumentFragment();
}

// Exact source material is admitted by the caller. Construct its potentially long values only on request.
export function sourceDisclosure(entries, clock) {
  const el = document.createElement('details');
  el.className = 'disclosure source-disclosure';
  const summary = document.createElement('summary');
  summary.textContent = 'Where this comes from';
  el.append(summary);
  el.addEventListener('toggle', async () => {
    if (!el.open || el.childElementCount > 1) return;
    try {
      const { sourceRows } = await import('./source-rows.js');
      if (el.open && el.isConnected && el.childElementCount === 1) el.append(sourceRows(entries,clock));
    } catch {
      if (el.open && el.isConnected) el.append(span('note','The sources could not be opened.'));
    }
  });
  return el;
}
