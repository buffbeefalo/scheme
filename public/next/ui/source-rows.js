import { readingState } from './reading.js';
const instant = at => Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000;
const words = { checking:'Checking', fresh:'Fresh', stale:'Stale', failed:'Check failed', unknown:'Unknown',
  unsupported:'Unsupported', empty:'Empty' };

export function sourceRows(entries, clock) {
  const body = document.createElement('div');
  const now = clock.now();
  for (const { label, reading: r, detail } of entries) {
    const group = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = label;
    group.append(title);
    function line(name, value) {
      const p = document.createElement('p');
      p.append(name + ' ', value);
      group.append(p);
    }
    function stamp(name, at) {
      if (!instant(at)) return;
      const t = document.createElement('time');
      t.dateTime = t.textContent = new Date(at).toISOString();
      line(name, t);
    }
    function exact(value) {
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    }
    if (r) {
      line('Source', r.source);
      line('State', words[readingState(r, now)]);
      if (r.value != null) line('Value', exact(r.value) + (r.unit ? ' ' + r.unit : ''));
      if (!instant(r.acquiredAt) && !instant(r.receivedAt)) line('Observation time', 'unknown');
      stamp('Observed', r.acquiredAt);
      stamp('Received', r.receivedAt);
      stamp(r.lastAttempt?.ok === false ? 'Check failed' : 'Last check', r.lastAttempt?.at);
      if (r.lastAttempt?.error) line('Reason', r.lastAttempt.error);
      if (r.lastGood?.value != null) {
        line('Last good reading', exact(r.lastGood.value) + (r.unit ? ' ' + r.unit : ''));
        stamp('Last good observation', r.lastGood.acquiredAt);
        stamp('Last good receipt', r.lastGood.receivedAt);
      }
      stamp('Valid until', r.validUntil);
    }
    if (detail != null) line('Details', detail);
    body.append(group);
  }
  return body;
}
