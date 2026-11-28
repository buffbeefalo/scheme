import { formatPercent, formatSize, formatTemperature, formatTime } from '../../core/format.js';
import { asOf, current, listed, previous, uniqueRows } from './readings.js';

export function machineSky({machines, exceptions, now}) {
  const hosts = uniqueRows(machines?.rows).map(row => {
    const heat = row.temperature, reading = formatTemperature(current(heat, now));
    const prior = previous(heat, now);
    const last = formatTemperature(prior?.value);
    const since = heat?.lastAttempt?.ok === false ? heat.lastAttempt.at : heat?.validUntil <= now ? heat.validUntil : null;
    const load = current(row.cpuPct, now), memory = current(row.memory, now)?.availableBytes;
    const margin = current(row.guard, now)?.marginC;
    const alarm = exceptions?.rows?.items?.some(e => e.subject === row.id && e.kind === 'thermal' && current(e.condition, now) === 'active');
    const state = reading === '—' ? 'covered' : alarm || (Number.isFinite(margin) && margin <= 0) ? 'hot' : 'measured';
    const facts = state === 'covered' && heat?.state !== 'unsupported'
      ? (Number.isSafeInteger(since) ? 'Unread since ' + formatTime(since, now) : 'Heat not read yet')
      : [Number.isFinite(load) && formatPercent(load) + ' load', Number.isFinite(memory) && formatSize(memory) + ' free'].filter(Boolean).join(' · ');
    const description = [row.label, reading === '—' ? '' : reading, facts, state === 'hot' && 'Heat warning',
      state === 'covered' && last !== '—' && ['Last read',last,asOf(prior,now)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return { key:'machine/' + row.id, id:row.id, name:row.label, kind:'machine', href:'/next/machines/' + encodeURIComponent(row.id),
      state, reading:heat?.state === 'unsupported' ? '' : reading, load, facts, description, trace:[] };
  });
  return {hosts, notice:listed(machines?.rows, hosts.length, 'machine')};
}
