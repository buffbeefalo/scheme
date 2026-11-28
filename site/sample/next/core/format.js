export { readingState, renderReading } from '../ui/reading.js';

export function sectionName(section) {
  return { 'agent-switches': 'Agent switches', work: 'This week', background: 'Background checks' }[section]
    || (section ? section[0].toUpperCase() + section.slice(1) : '');
}

export function formatAge(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return 'Time unknown';
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds < 5) return 'now';
  if (seconds < 60) return seconds + ' s';
  if (seconds < 3600) return Math.floor(seconds / 60) + ' min';
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' h';
  return Math.floor(seconds / 86400) + ' d';
}

export function formatCount(value, singular, plural = singular + 's') {
  if (!Number.isSafeInteger(value) || value < 0) return 'Count unavailable';
  if (value >= 1e9) {
    const about = value % 1e8 ? 'about ' : '';
    return about + number.format(value / 1e9) + ' billion ' + plural;
  }
  return value + ' ' + (value === 1 ? singular : plural);
}

const smallCounts = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven',
  'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

// Only call this on sentences Scheme composes from counts, never on someone's name or words.
export function headlineCounts(sentence) {
  const words = sentence.replace(/(^|[.!?] |\s)(1[0-2]|[0-9])\b/g, (_, prefix, digits) => {
    const word = smallCounts[Number(digits)];
    return prefix + (prefix.trim() ? word : word.toLowerCase());
  });
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function headlineWords(sentence) {
  // Only Scheme's count sentences change. A session or machine name can start with a number.
  return sentence.replace(/^(\d+) (?=(?:things? needs? (?:you|attention)|sessions? (?:is|are) waiting for your answer)\.$)/,
    (prefix, digits) => Number(digits) < smallCounts.length ? smallCounts[Number(digits)] + ' ' : prefix);
}

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const datedYear = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const instant = at => Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000;
const nonnegative = n => Number.isFinite(n) && n >= 0;

export function formatDate(at, reference) {
  if (!instant(at)) return 'Date unavailable';
  const anotherYear = instant(reference) && new Date(at).getFullYear() !== new Date(reference).getFullYear();
  return (anotherYear ? datedYear : date).format(at);
}

function localDay(at) {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

// Count local calendar days so a change of daylight saving time never moves yesterday into today.
export function formatTime(at, reference) {
  if (!instant(at)) return 'Time unavailable';
  const days = Number.isFinite(reference) ? Math.abs(localDay(reference) - localDay(at)) / 86400000 : 0;
  if (days >= 7) return formatDate(at, Math.floor(reference));
  return (days ? weekday.format(at) + ' ' : '') + time.format(at);
}

export function formatPercent(value) {
  return nonnegative(value) && value <= 100 ? number.format(value) + '%' : '—';
}

export function formatSize(bytes) {
  if (!nonnegative(bytes)) return '—';
  if (bytes > 0 && bytes < 100000) return '<0.1 MB';
  return bytes >= 1e9 ? number.format(bytes / 1e9) + ' GB' : number.format(bytes / 1e6) + ' MB';
}

export function formatTemperature(value) {
  let hottest = value;
  if (Array.isArray(value)) {
    hottest = -Infinity;
    for (const zone of value) if (Number.isFinite(zone?.celsius)) hottest = Math.max(hottest, zone.celsius);
  }
  return Number.isFinite(hottest) ? number.format(hottest) + ' °C' : '—';
}

// Durations are measured intervals. Even a very short interval is distinct from a zero or an age.
export function formatDuration(milliseconds) {
  if (!nonnegative(milliseconds)) return '—';
  if (milliseconds < 1000) return milliseconds === 0 ? '0 s' : '<1 s';
  let seconds = Math.floor(milliseconds / 1000);
  const parts = [];
  for (const [size, suffix] of [[86400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']]) {
    const amount = Math.floor(seconds / size);
    if (amount) parts.push(integer.format(amount) + ' ' + suffix);
    seconds %= size;
    if (parts.length === 2) break;
  }
  return parts.join(' ');
}

export function formatReadingValue(value, unit) {
  if (value == null) return '—';
  if (unit === '°C' || unit === 'named thermal zones in °C') return formatTemperature(value);
  if (unit === '%' || /^percent(?: |$)/.test(unit)) return formatPercent(value);
  if (unit === 'bytes' || unit === 'resident bytes' || unit === 'bytes from whole MiB') return formatSize(value);
  if (unit === 'MiB' || unit === 'GiB') return nonnegative(value) ? formatSize(value * (unit === 'MiB' ? 2 ** 20 : 2 ** 30)) : '—';
  if (unit === 'seconds') return nonnegative(value) ? formatDuration(value * 1000) : '—';
  if (unit === 'ms') return '—'; // Both an instant and an interval use this wire unit. Select the formatter at the field.
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return Number.isFinite(value) ? number.format(value) + (unit ? ' ' + unit : '') : '—';
  return typeof value === 'string' && value.trim() ? value : '—';
}
