import { formatTime } from '../../core/format.js';
import { asOf, current, listed, previous, uniqueRows } from './readings.js';

const sessionWords = {working:'Working','waiting-human':'Needs you','waiting-background':'Waiting for other work',
  idle:'Idle','shell-open':'Terminal open',finished:'Last turn finished'};
function processState(list) {
  const values = Array.isArray(list) ? list.map(p => p.status) : [];
  if (values.some(s => ['failed','errored'].includes(s))) return 'failed';
  if (values.some(s => ['offline','stopped'].includes(s))) return 'offline';
  return values.length && values.every(s => ['online','running'].includes(s)) ? 'online' : 'unread';
}
const serviceWords = {online:'Online', failed:'Failed', offline:'Offline', unread:'State not read yet'};

export function traffic(model, kind) {
  const {now} = model, sessions = kind === 'session';
  const source = sessions ? model.sessions : model.services;
  const roster = sessions ? source?.counts : source?.roster;
  const rows = source?.rows;
  const count = current(roster, now);
  const live = count != null;
  // A dated service roster may still name its members. A session walk owns
  // membership of open sessions and cannot establish it from an earlier walk.
  if (!rows || !live && (sessions || !previous(roster,now))) return {items:[], notice:listed(null,0,kind)};
  const identities = uniqueRows(rows).filter(row => sessions || row.kind !== 'unattributed');
  const items = identities.map(row => {
    const reading = sessions ? row.state : row.processes;
    const value = live ? current(reading,now) : null;
    const old = previous(reading,now) || (!live ? reading : null);
    const state = sessions ? (sessionWords[value] ? value === 'waiting-human' ? 'waiting' : value : 'unread') : processState(value);
    const words = sessions ? sessionWords[value] : serviceWords[state];
    const last = sessions ? sessionWords[old?.value] : serviceWords[processState(old?.value)];
    const date = asOf(old,now);
    const attempt = reading?.lastAttempt;
    const unavailable = attempt?.ok === false
      ? (Number.isSafeInteger(attempt.at) ? 'Check failed at ' + formatTime(attempt.at,now) : 'Check failed')
      : 'State not read yet';
    const dated = last && date && last !== serviceWords.unread ? last + ' ' + date : '';
    const status = state === 'unread' ? [unavailable,dated].filter(Boolean).join('. ') : words;
    const attention = !sessions && live && current(row.attention,now);
    const host = current(row.host,now);
    return {key:kind + '/' + row.id, id:row.id, kind, host, name:row.name, state,
      call:state === 'waiting' || state === 'failed' || !!attention,
      description:[row.name,status,attention].filter(Boolean).join(', '),
      href:'/next/' + (sessions ? 'terminal/s/' : 'fleet/s/') + encodeURIComponent(row.id)};
  });
  const coverage = !sessions && Number.isSafeInteger(count) ? {...rows, total:count} : rows;
  return {items,notice:live ? listed(coverage,items.length,kind) : 'Last service list ' + (asOf(previous(roster,now),now) || 'unavailable') + '.'};
}
