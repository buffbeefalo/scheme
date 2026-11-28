import { formatCount, formatDuration, formatReadingValue, formatTime } from '../core/format.js';
import { element } from './components.js';

export const states = new Map([
  ['working', ['Working', 'k-work']],
  ['waiting-human', ['Needs you', 'k-wait']],
  ['waiting-background', ['Waiting for other work', 'k-background']],
  ['idle', ['Idle', 'k-idle']],
  ['shell-open', ['Terminal open', 'k-shell']],
  ['no-observation', ['No observation', 'k-unknown']],
]);
const gap = 'no-observation';

export function elapsedBands(row, from, to) {
  const retained = Number.isSafeInteger(row.retainedFrom) ? Math.max(from, row.retainedFrom) : from;
  const edges = [];
  for (const segment of row.segments ?? []) {
    const start = Math.max(retained, segment.from);
    const end = Math.min(to, segment.to);
    if (!(start < end)) continue;
    const state = states.has(segment.state) ? segment.state : gap;
    edges.push({ at: start, state, change: 1 }, { at: end, state, change: -1 });
  }
  edges.sort((a, b) => a.at - b.at);
  const bands = [];
  let cursor = from;
  const active = new Map();
  function advance(end) {
    if (end <= cursor) return;
    // No observation and conflicting observations both lack a proven state for this span.
    const state = active.size === 1 ? active.keys().next().value : gap;
    if (bands.at(-1)?.state === state) bands.at(-1).to = end;
    else bands.push({ state, from: cursor, to: end });
    cursor = end;
  }
  for (const { at, state, change } of edges) {
    advance(at);
    const count = (active.get(state) ?? 0) + change;
    if (count) active.set(state, count);
    else active.delete(state);
  }
  advance(to);
  return bands;
}

const validWindow = ({ from, to } = {}) => Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && to > from;
const position = (at, { from, to }) => 100 * (at - from) / (to - from);
const svgNS = 'http://www.w3.org/2000/svg';

function quietTrace(figure, graphic, text) {
  graphic.classList.add('quiet-trace');
  graphic.setAttribute('aria-label', text);
  figure.append(graphic, element('figcaption', 'trace-caption', text));
  return figure;
}

// Intervals outside the first and last observations occupy their true width, with no hatch.
export function compactRibbon(row, window) {
  const figure = element('figure', 'compact-pulse');
  const graphic = element('div', 'ribbon');
  graphic.setAttribute('role', 'img');
  if (!validWindow(window)) return quietTrace(figure, graphic, 'Time window unavailable.');
  const bands = elapsedBands(row, window.from, window.to);
  const first = bands.findIndex(b => b.state !== gap);
  const last = bands.findLastIndex(b => b.state !== gap);
  const totals = new Map();
  if (first === -1) quietTrace(figure, graphic, 'no history yet');
  else {
    figure.append(graphic);
    for (const [i, band] of bands.entries()) {
      const [word, style] = states.get(band.state);
      const elapsed = band.to - band.from;
      const segment = element('span', 'segment ' + (i < first || i > last ? 'unobserved-edge' : style));
      segment.style.flexGrow = String(elapsed / (window.to - window.from));
      segment.title = word + ' ' + formatDuration(elapsed);
      graphic.append(segment);
      totals.set(word, (totals.get(word) || 0) + elapsed);
    }
  }
  const receipts = new Set();
  for (const point of row.points ?? []) {
    if (point.kind !== 'goal-receipt' || !point.id || receipts.has(point.id) || !Number.isSafeInteger(point.at)
      || point.at < window.from || point.at >= window.to) continue;
    const mark = element('i', 'hour-mark');
    mark.style.left = position(point.at, window) + '%';
    mark.title = 'Goal receipt ' + formatTime(point.at, window.to);
    graphic.append(mark);
    receipts.add(point.id);
  }
  const summary = first === -1 ? ['no history yet'] : [...totals].map(([word, elapsed]) => word + ' ' + formatDuration(elapsed));
  if (receipts.size) summary.push(formatCount(receipts.size, 'goal receipt'));
  graphic.setAttribute('aria-label', summary.join(', '));
  return figure;
}

export function renderTrace(buckets, window, format = formatReadingValue, {showRange = false} = {}) {
  const figure = element('figure', 'vital-trace');
  const graphic = element('div', 'trace-plot');
  graphic.setAttribute('role', 'img');
  if (!validWindow(window)) return quietTrace(figure, graphic, 'Time window unavailable.');
  const bins = buckets.filter(b => Number.isSafeInteger(b.from) && Number.isSafeInteger(b.to) &&
    b.from < b.to && b.to > window.from && b.from < window.to).sort((a, b) => a.from - b.from);
  const observed = bins.filter(b => b.samples > 0 && Number.isFinite(b.last));
  if (!observed.length) return quietTrace(figure, graphic, window.complete === false ? 'History unavailable' : 'no history yet');

  const low = observed.reduce((n, b) => Math.min(n, b.last), Infinity);
  const high = observed.reduce((n, b) => Math.max(n, b.last), -Infinity);
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 1000 28');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  let end = null, line = null, points = [];
  function finishLine() {
    if (!line) return;
    // A short flat stroke keeps a single observed bucket visible even at phone width.
    if (points.length === 1) {
      const [x, y] = points[0];
      points.push([x < 995 ? x + 5 : x - 5, y]);
    }
    line.setAttribute('points', points.map(pair => pair.join(',')).join(' '));
    svg.append(line);
  }
  function hatch(start, stop) {
    const gap = element('span', 'trace-gap k-unknown');
    gap.style.left = position(start, window) + '%';
    gap.style.width = (position(stop, window) - position(start, window)) + '%';
    graphic.append(gap);
  }
  // On a partial page, only explicit empty buckets prove a gap. Unloaded time stays blank.
  if (window.complete === false) {
    const gaps = [];
    for (const b of bins) {
      const start = Math.max(b.from, observed[0].to), stop = Math.min(b.to, observed.at(-1).from);
      if (b.samples !== 0 || start >= stop) continue;
      const prior = gaps.at(-1);
      if (prior && start <= prior.to) prior.to = Math.max(prior.to, stop);
      else gaps.push({ from: start, to: stop });
    }
    for (const gap of gaps) hatch(gap.from, gap.to);
  }
  for (const b of observed) {
    if (end === null || b.from > end) {
      finishLine();
      if (end !== null && window.complete !== false) hatch(end, b.from);
      line = document.createElementNS(svgNS, 'polyline');
      points = [];
    }
    const midpoint = (Math.max(b.from, window.from) + Math.min(b.to, window.to)) / 2;
    const y = high === low ? 14 : 25 - 22 * (b.last - low) / (high - low);
    points.push([10 * position(midpoint, window), y]);
    end = b.to;
  }
  finishLine();
  graphic.append(svg);
  const extent = low === high ? format(low) : format(low) + ' to ' + format(high);
  graphic.setAttribute('aria-label', [formatDuration(window.to - window.from), extent,
    formatCount(observed.length, 'observed interval'), window.complete === false ? 'History incomplete' : ''].filter(Boolean).join(', '));
  figure.append(graphic);
  if (showRange) figure.append(element('figcaption', 'trace-caption trace-range', extent));
  return figure;
}
