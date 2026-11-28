import { element } from '../../ui/components.js';
import { RIBBON } from '../../ui/scene/ribbon.js';
import { ring, sessionBody, svg } from '../../ui/scene/marks.js';
import { traffic } from '../../ui/scene/traffic.js';
import { current } from '../../ui/scene/readings.js';
import { machineSky } from '../../ui/scene/machines.js';
import { sun, paintSun } from '../../ui/scene/sun.js';

const privateValue = (r, now) => r?.audience === 'private' ? current(r, now) : null;
function sessions(page) {
  if (page?.counts?.audience !== 'private') return null;
  const items = page.items.filter(r => r.id && r.generation && r.name).map(r => ({
    id:r.id, name:r.name, state:r.state?.audience === 'private' ? r.state : null,
    host:r.host?.audience === 'private' ? r.host : null,
  }));
  return {counts:page.counts, rows:{...page,items}};
}

// Read each named host from the private machine model. A session with an
// unreported host has no sun. Both compositions use the same measured face.
function machineLights(container, ctx, signal, report) {
  let requested, ids = [], version = 0, rows = [], timer, retryAt = Infinity;
  const faces = new Map();
  function paint() {
    const now = ctx.clock.now(), kept = new Set();
    const hosts = machineSky({machines:{rows:{items:rows}}, now}).hosts;
    for (const id of ids) {
      const host = hosts.find(h => h.id === id);
      if (!host) continue;
      kept.add(id); container.hidden = false;
      let entry = faces.get(id);
      if (!entry) {
        const face = sun(host, faces.size > 0), label = element('span','terminal-host-name');
        face.node.removeAttribute('aria-hidden');
        face.node.tabIndex = 0;
        face.node.append(label); container.append(face.node);
        const name = element('span'), reading = element('span');
        label.append(name,reading);
        entry = {face,name,reading}; faces.set(id,entry);
      }
      const {face,name,reading} = entry;
      sun(host, face.node.dataset.far === 'true', face);
      face.node.setAttribute('aria-label', host.description);
      face.node.title = host.description;
      void paintSun(face, () => signal.aborted || document.hidden || !face.node.checkVisibility() ||
        face.node.getBoundingClientRect().bottom < 0 || face.node.getBoundingClientRect().top > innerHeight);
      name.textContent = host.name; reading.textContent = host.reading === '—' ? host.facts : host.reading;
    }
    for (const [id,{face}] of faces) if (!kept.has(id)) { face.node.remove(); faces.delete(id); }
    container.hidden = !faces.size;
    const next = rows.flatMap(r => [r.temperature,r.cpuPct,r.guard]).map(r => r?.validUntil).filter(at => at > now);
    clearTimeout(timer);
    if (next.length) timer = setTimeout(() => {
      if (signal.aborted) return;
      paint();
      if (container.checkVisibility() && !document.hidden) load();
    }, Math.min(2147483647,Math.ceil(Math.min(...next)-now)+1));
  }
  async function load(canRestart = true) {
    const job = ++version;
    try {
      const reply = await ctx.read('machines', {scope:'private'}, signal);
      if (signal.aborted || !ctx.capabilities.privateReads || job !== version || reply?.audience === 'general') return;
      rows = ((reply?.data ?? reply)?.rows?.items || []).filter(r => ids.includes(r.id) && r.temperature?.audience === 'private')
        .map(r => ({id:r.id,label:r.label,temperature:r.temperature,cpuPct:r.cpuPct?.audience === 'private' ? r.cpuPct : null,
          guard:r.guard?.audience === 'private' ? r.guard : null}));
      report?.(rows); paint();
    } catch (error) {
      if (signal.aborted || !ctx.capabilities.privateReads || job !== version) return;
      if (canRestart && error.status === 409) return load(false);
      const at = Math.floor(ctx.clock.now());
      rows = rows.map(r => ({...r,temperature:{...r.temperature,state:'failed',value:null,
        lastGood:r.temperature.value == null ? r.temperature.lastGood : r.temperature,
        lastAttempt:{at,ok:false,error:'Could not check this machine.'}},cpuPct:null,guard:null}));
      retryAt = at + 6000;
      report?.(rows); paint();
    }
  }
  const visible = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && ids.length && rows.length) {
      paint();
      if (rows.every(r => privateValue(r.temperature,ctx.clock.now()) == null)) void load();
    }
  });
  visible.observe(container);
  signal.addEventListener('abort', () => { visible.disconnect(); clearTimeout(timer); container.remove(); faces.clear(); rows = []; }, {once:true});
  return hosts => {
    const next = [...new Set(hosts.filter(id => typeof id === 'string' && id))];
    const key = JSON.stringify(next);
    if (requested === key) {
      if (ids.length && ctx.clock.now() >= retryAt && !document.hidden) { retryAt = Infinity; void load(); }
      return;
    }
    requested = key; ids = next; version++; retryAt = Infinity;
    rows = []; report?.(rows); paint();
    if (ids.length) void load();
  };
}

export function sessionHorizon(panel, ctx, signal, report) {
  const heading = panel.querySelector('.page-title');
  const sky = RIBBON(panel, ctx.openSheet, signal);
  const band = panel.querySelector('.scene-ribbon'), caption = band.nextElementSibling;
  heading.after(band);
  panel.querySelector('.kit-search').before(caption);
  const hosts = element('div','terminal-hosts'); heading.append(hosts);
  const lights = machineLights(hosts,ctx,signal,report);
  let model;
  const calls = new Set();
  const threads = band.querySelector('.solar-threads');
  const highlights = new MutationObserver(() => {
    for (const line of threads.children) line.toggleAttribute('data-call', calls.has(line.dataset.thread));
  });
  highlights.observe(threads,{childList:true});
  signal.addEventListener('abort', () => highlights.disconnect(), {once:true});
  return {
    update(page) {
      const now = ctx.clock.now(), source = sessions(page);
      const counts = privateValue(page?.counts, now);
      const rows = counts ? source.rows.items : [];
      panel.toggleAttribute('data-empty-roster', !!page?.complete && counts?.listed === 0);
      panel.toggleAttribute('data-no-orbit', !rows.length);
      // Keep bodies from the same known machine together along the single orbit.
      const byHost = new Map();
      for (const row of rows) {
        const host = privateValue(row.host, now);
        if (!byHost.has(host)) byHost.set(host,[]);
        byHost.get(host).push(row);
      }
      model = {now, sessions:source && {...source, rows:{...page, items:[...byHost.values()].flat()}}};
      sky.update(model);
      calls.clear();
      for (const node of band.querySelectorAll('.named')) calls.add(node.dataset.orbitKey);
      panel.toggleAttribute('data-waiting', calls.size > 0);
      lights([...byHost.keys()]);
    },
    layout() { if (model) sky.update({...model,now:ctx.clock.now()}); },
  };
}

export function selectedRibbon(frame, ctx, signal, question, editor) {
  const strip = element('div','terminal-selected');
  strip.dataset.selectedRibbon = '';
  const tracks = svg('svg',{viewBox:'0 0 80 32',preserveAspectRatio:'none','aria-hidden':'true'},strip);
  tracks.classList.add('solar-tracks');
  ring(tracks,{d:'M0 27 Q34 5 80 13',class:'session-track'});
  const lights = element('div','terminal-hosts'); strip.append(lights);
  const updateLights = machineLights(lights,ctx,signal);
  const plate = element('div','terminal-question scene-plate');
  plate.hidden = strip.hidden = true;
  frame.querySelector('#cd-lane').prepend(strip);
  frame.querySelector('#cd-stagewrap').before(plate);
  signal.addEventListener('abort', () => { strip.remove(); plate.remove(); }, {once:true});
  let body, activeRow, signature, selected;
  return (page, selection = selected) => {
    selected = selection;
    const now = ctx.clock.now();
    activeRow = page?.items?.find(row => row.id === selection.id && row.generation === selection.generation);
    const source = sessions(page);
    const item = activeRow && source && traffic({now,sessions:{...source,rows:{items:source.rows.items.filter(r => r.id === activeRow.id)}}},'session').items[0];
    strip.hidden = !item;
    if (item) {
      const old = body;
      body = sessionBody(item,old);
      if (!old) strip.append(body);
    } else { body?.remove(); body = null; }
    updateLights(item ? [privateValue(activeRow.host,now)] : []);
    const target = item && question(activeRow,now);
    const prompt = item && privateValue(activeRow.question,now)?.prompts?.[0]?.text;
    const next = JSON.stringify([target || null,prompt || null]);
    if (next === signature) return;
    signature = next;
    plate.replaceChildren(); plate.hidden = !prompt;
    if (target) plate.append(editor(target,ctx,() => JSON.stringify(question(activeRow,ctx.clock.now())) === JSON.stringify(target)));
    else if (prompt) plate.append(element('p','',prompt),element('p','source','Could not verify all the choices.'));
  };
}
