import { element, button, openSheet } from './ui/components.js';
import { formatTime, formatCount } from './core/format.js';
import { createOrbitScene } from './ui/scene/orbit.js';

export function link(text, href) {
  const a = element('a','',text);
  a.href = href;
  return a;
}
const words = text => element('p','',text);
function section(label) {
  const node = element('section','public-section');
  node.append(element('h2','',label));
  return node;
}
function doubt(item) {
  if (!item?.lastGood) return 'This reading is unavailable.';
  if (item.state === 'fresh' || item.state === 'empty') return '';
  const when = formatTime(item.lastGood.acquiredAt ?? item.acquiredAt);
  return item.state === 'failed' ? 'The last check failed. Last seen '+when+'.' : 'Last seen '+when+'.';
}
export function machine(host,gpu,temperature) {
  const node = section('This computer'), data = host?.value ?? host?.lastGood?.value;
  if (!data) { node.append(words('This computer has not been read yet.')); return node; }
  node.classList.add('public-machine');
  const values = element('div','public-numbers');
  const sensor = element('div','public-temperature');
  sensor.append(element('strong','',temperature?.lastGood ? Math.round(temperature.lastGood.value)+' °C' : '—'),
    words(temperature?.lastGood ? 'Graphics temperature' : 'Temperature unavailable'));
  if (temperature?.lastGood && doubt(temperature)) sensor.append(words(doubt(temperature)));
  values.append(sensor);
  if (Number.isFinite(data.available)) values.append(words((data.available / 1e9).toFixed(1)+' GB available on the host. Scheme doctor shows how much Shells can use.'));
  if (Number.isFinite(data.cpu)) values.append(words(Math.round(data.cpu)+'% CPU'));
  if (gpu?.lastGood) values.append(words(Math.round(gpu.lastGood.value)+'% graphics usage'+(doubt(gpu) ? ' · '+doubt(gpu) : '')));
  node.append(values);
  if (doubt(host)) node.append(words(doubt(host)));
  return node;
}
function terminalHref(row) {
  return '/next/terminal?view='+encodeURIComponent(row.slot);
}
export function sessions(reading, allowAnswers, actions) {
  const node = section('Sessions');
  if (doubt(reading)) node.append(words(doubt(reading)));
  if (reading.state === 'empty') node.append(words('No sessions are open.'));
  for (const row of reading.value || []) {
    const record = element('article','public-section');
    const heading = element('h3');
    heading.append(reading.state === 'fresh' ? link(row.name,terminalHref(row)) : row.name);
    record.append(heading);
    if (row.goal?.text) record.append(words(row.goal.text));
    if (row.question) record.append(words(row.question.text));
    if (reading.state === 'fresh') {
      record.append(link('Open '+row.name,terminalHref(row)));
      if (allowAnswers && row.question && actions) {
        const choose = button('Answer '+row.name,{onClick:()=>actions(row,record,choose)});
        record.append(choose);
      }
    }
    node.append(record);
  }
  return node;
}
export function allowance(model) {
  const node = section('Allowance');
  if (!model.windows.length) node.append(words('No allowance reading is available.'));
  for (const w of model.windows) node.append(words(w.provider+' · '+w.label+' · '+w.value+'% remaining'+(doubt(w) ? '. '+doubt(w) : '')));
  return node;
}
export function now(panel, {signal, machineHref = '/next/machines', sessionHref = terminalHref} = {}) {
  const stage = element('section','public-now');
  const words = element('div','public-now-copy');
  const heading = element('div','solar-heading');
  const title = element('h1');
  heading.append(element('p','now-label','Now'),title);
  const attention = element('section','now-attention');
  attention.id = 'needs-you';
  const roster = element('section','now-roster');
  roster.id = 'session-roster';
  const details = element('div','now-details');
  words.append(heading,attention);
  stage.append(words);
  panel.replaceChildren(stage,roster,details);
  const orbit = createOrbitScene(stage, options => openSheet(panel,options), signal);
  const labels = {waiting:'Needs you',working:'Working',running:'Working',idle:'Idle','terminal-open':'Terminal open',unknown:'State unavailable'};
  let lastRoster;
  return function update(model) {
    const current = model.sessions.state === 'fresh';
    const rows = model.sessions.value || model.sessions.lastGood?.value || [];
    const waiting = current ? rows.filter(row=>row.state==='waiting') : [];
    const host = model.host, temp = model.temperature;
    const cpu = host?.lastGood?.value?.cpu;
    const heat = temp?.lastGood?.value;
    const count = waiting.length;
    title.textContent = count === 1 ? waiting[0].name+(waiting[0].question ? ' is waiting for your answer.' : ' is waiting for input.')
      : count > 1 ? formatCount(count,'session')+' need you.'
      : !['fresh','empty'].includes(model.sessions.state) ? 'I can’t see the current sessions.'
      : host?.state !== 'fresh' ? 'I can’t see how this computer is doing.'
      : rows.some(row=>row.state==='unknown') ? 'I can’t see what every session needs.' : 'Nothing needs you.';
    const hardware = host?.lastGood ? [{
      id:'computer',key:'computer',kind:'machine',name:'This computer',href:machineHref,
      state:host.state==='fresh' ? 'measured' : 'covered',load:cpu,
      reading:Number.isFinite(heat) ? Math.round(heat)+' °C' : '—',
      facts:[Number.isFinite(cpu) ? Math.round(cpu)+'% CPU' : 'CPU unavailable',doubt(host),
        Number.isFinite(heat) ? doubt(temp) : 'Temperature unavailable'].filter(Boolean).join(' · '),
      description:'This computer. Open machine readings.',trace:[]
    }] : [];
    const items = rows.map(row=>({
      key:row.id,host:'computer',kind:'session',name:row.name,href:current ? sessionHref(row) : '#'+roster.id,
      state:!current ? 'unknown' : row.state==='waiting' ? 'waiting-human' : row.state,
      call:current && row.state==='waiting',description:row.name+'. '+(current ? labels[row.state] || 'State unavailable' : doubt(model.sessions))
    }));
    const rosterState = JSON.stringify([model.sessions.state, doubt(model.sessions), host?.state,
      rows.map(row=>[row.id,row.name,row.state,row.goal?.text,row.question?.text])]);
    if (rosterState !== lastRoster) {
      lastRoster = rosterState;
      attention.replaceChildren();
      if (count) {
        attention.append(element('h2','','Needs you'));
        const list = element('ul');
        for (const row of waiting) {
          const li=element('li'), a=link(row.name,sessionHref(row));
          a.append(element('span','',row.question?.text || 'Waiting for input'));
          li.dataset.orbitKey=row.id;
          li.append(a);list.append(li);
        }
        attention.append(list);
      }
      if (count && host?.state !== 'fresh') attention.append(element('p','','I can’t see how this computer is doing.'));
      const list=element('ul');
      for(const row of rows) {
        const li=element('li');
        const label = current ? labels[row.state] || 'State unavailable' : 'Last seen';
        li.append(current ? link(row.name,sessionHref(row)) : element('strong','',row.name),element('span','',label));
        if(row.goal?.text) li.append(element('p','',row.goal.text));
        list.append(li);
      }
      roster.replaceChildren(element('h2','','Sessions'),list);
      if(!current || !rows.length) roster.append(element('p','',model.sessions.state==='empty' ? 'No sessions are open.' : doubt(model.sessions)));
    }
    details.replaceChildren(allowance(model.allowance));
    if (host?.lastGood) details.prepend(machine(host,model.gpu,temp));
    orbit.update({hosts:hardware,bodies:items,notice:''});
  };
}
