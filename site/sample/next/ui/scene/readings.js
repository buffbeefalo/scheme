import { formatCount, formatTime, readingState } from '../../core/format.js';

export function current(reading, now) {
  return reading && ['fresh','empty'].includes(readingState(reading, now)) ? reading.value : null;
}

export function previous(reading, now) {
  if (!reading) return null;
  return readingState(reading, now) === 'stale' && reading.value != null ? reading : reading.lastGood;
}

export function asOf(reading, now) {
  const at = reading?.acquiredAt ?? reading?.receivedAt;
  return Number.isSafeInteger(at) ? 'as of ' + formatTime(at, now) : '';
}

export function listed(page, count, noun) {
  if (!page) return 'The ' + noun + ' list could not be read.';
  const full = page.complete === true && !page.nextCursor && !page.partialReasons?.length;
  if (!count && !full) return 'The ' + noun + ' list could not be read.';
  if (full && (page.total == null || page.total === count)) return formatCount(count, noun) + '.';
  if (Number.isSafeInteger(page.total) && page.total >= count) return count + ' of ' + formatCount(page.total, noun) + ' shown.';
  return formatCount(count, noun) + ' shown. The list is incomplete.';
}

export function uniqueRows(page) {
  const ids = new Set();
  return (page?.items || []).filter(row => {
    if (!row?.id || ids.has(row.id)) return false;
    ids.add(row.id);
    return true;
  });
}
