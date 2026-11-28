import { now } from './next/views.js';
import { overview } from './next/ui/terminal-overview.js';
import { button, element, openSheet, pageTitle, record } from './next/ui/components.js';
import { sessionHorizon } from './next/views/terminal/parts.js';

// The session walk and its matching completion are the public slice of winter-garden.
const session = Object.freeze({ id: 'tab-ember', generation: 'edition-a', name: 'Garden ledger', task: 'Count the seedlings' });
const runAt = 8000;
const walkAt = (at, state) => ({ at, observedAt: at, kind: 'walk', source: 'session-walk',
  facts: { rows: state ? [{ ...session, state }] : [] } });
export const sampleScenario = freeze({
  schemaVersion: 1, fictional: true, fixtureId: 'winter-garden', clock: { epochMs: 1967112000000 },
  steps: [
    walkAt(0, 'working'), walkAt(2000, 'waiting-human'),
    { at: 7100, observedAt: 7100, kind: 'fault', source: 'session-walk', facts: { status: 'failed', reason: 'Walk unavailable' } },
    { at: runAt, observedAt: runAt, kind: 'completion', source: 'agent-turn',
      facts: { tab: session.id, generation: session.generation, turn: 'last-tray', proof: 'native-turn-completed' } },
    walkAt(runAt, 'finished'), walkAt(12000, null),
  ],
});
export const storageKey = 'scheme-sample:v1:winter-garden';

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function project(event, previous, origin, now) {
  const at = origin + event.at, acquiredAt = event.observedAt == null ? null : origin + event.observedAt;
  const error = event.kind === 'fault' ? event.facts.reason : null;
  const row = event.facts.rows?.find(r => r.id === session.id && r.generation === session.generation);
  const empty = !error && !row;
  const measure = (value, unit, lastGood = null) => {
    const good = error ? lastGood : { value, acquiredAt, receivedAt: at };
    return { value: error ? null : value, unit, source: event.source, audience: 'private',
      acquiredAt: error ? null : acquiredAt, receivedAt: at, lastGood: good,
      lastAttempt: { at, ok: !error, error }, expectedCadenceMs: 2000,
      validUntil: error ? null : at + 6000,
      state: error ? 'failed' : now >= at + 6000 ? 'stale' : empty ? 'empty' : 'fresh' };
  };
  const counts = measure({ listed: row ? 1 : 0, waiting: Number(row?.state === 'waiting-human'),
    working: Number(row?.state === 'working'), unobserved: 0 }, 'sessions', previous?.counts.lastGood);
  const items = row ? [{ id: row.id, generation: row.generation, name: row.name, state: measure(row.state, 'session state'),
    task: measure({ sentence: row.task, from: 'goal', provisional: false }, 'task') }] : [];
  return freeze({ counts, rows: { items, total: error ? null : items.length, nextCursor: null,
    complete: !error, partialReasons: error ? [error] : [] } });
}

export function createReplay(scenario = sampleScenario, injectedClock) {
  if (scenario?.fictional !== true || scenario.schemaVersion !== 1 || scenario.fixtureId !== 'winter-garden' ||
      !Number.isSafeInteger(scenario.clock?.epochMs)) throw new TypeError('Expected the fictional winter garden.');
  const origin = scenario.clock.epochMs;
  const walks = scenario.steps.filter(s => s.source === 'session-walk' && (s.kind === 'walk' || s.kind === 'fault'));
  const completion = scenario.steps.find(s => s.kind === 'completion' && s.source === 'agent-turn' &&
    Number.isSafeInteger(s.observedAt) && s.facts.proof === 'native-turn-completed' && s.facts.tab === session.id && s.facts.generation === session.generation);
  let elapsed = 0, index = 0, seq = 0;
  injectedClock?.advanceTo(origin);
  const clock = Object.freeze({ now: () => injectedClock ? injectedClock.now() : origin + elapsed });
  let model = project(walks[0], null, origin, clock.now());
  const listeners = new Set();
  const header = () => ({ schema: 1, audience: 'private', epoch: 'winter-garden',
    subscription: 'v1-terminal-1', serverTime: clock.now(), seq });
  const glance = () => Object.fromEntries(model.rows.items.map(row => [row.id, row]));
  function packet(type, data) {
    return freeze({ type, id: 'winter-garden/private/v1-terminal-1/' + seq, data: { ...header(), ...data } });
  }
  function advanceTo(ms) {
    if (!Number.isSafeInteger(ms) || ms < elapsed || !Number.isSafeInteger(origin + ms)) throw new RangeError('Invalid replay time');
    const before = model;
    while (index + 1 < walks.length && walks[index + 1].at <= ms) {
      index++;
      model = project(walks[index], model, origin, origin + walks[index].at);
    }
    elapsed = ms;
    injectedClock?.advanceTo(origin + ms);
    if (model === before && (model.counts.validUntil == null || model.counts.validUntil > clock.now() || model.counts.state === 'stale')) return;
    if (model.counts.validUntil != null && model.counts.validUntil <= clock.now()) model = project(walks[index], before, origin, clock.now());
    const base = seq++;
    const rows = glance();
    const frame = packet('change', { base, patches: [
      { key: 'sessionCounts', fromRev: base, toRev: seq, replace: model.counts },
      { key: 'sessionGlance', fromRev: base, toRev: seq, upsert: Object.entries(rows).map(([id, value]) => ({ id, value })),
        remove: before.rows.items.map(row => row.id).filter(id => !Object.hasOwn(rows, id)) },
    ] });
    for (const notify of listeners) notify(frame);
  }
  function read(name, params = {}, signal) {
    signal?.throwIfAborted();
    if (params.scope && params.scope !== 'private') throw Error('This sample contains one fictional session.');
    if (name === 'sessions') return model;
    if (name === 'marker') return completion && elapsed >= completion.at && params.id === completion.facts.tab &&
      params.generation === completion.facts.generation ? completion.facts.turn : null;
    throw Error('This reading is unavailable in the sample.');
  }
  function subscribe(notify) {
    listeners.add(notify);
    try {
      notify(packet('snapshot', { sections: { sessionCounts: { rev: seq, value: model.counts },
        sessionGlance: { rev: seq, value: glance() } } }));
    } catch (error) { listeners.delete(notify); throw error; }
    return () => listeners.delete(notify);
  }
  return Object.freeze({ clock, read, subscribe, advanceTo, async write() { throw Error('This fictional session is read-only.'); } });
}

const steps = { laptop: ['run', 'checked'], checked: ['leave', 'away'], away: ['phone', 'chooser'], chooser: ['open', 'resumed'] };

export function createExercise(storage) {
  let phase = 'laptop', replay = createReplay();
  try {
    const saved = storage?.getItem(storageKey);
    if (saved === 'resumed' || Object.hasOwn(steps, saved)) phase = saved;
  } catch { /* The open page can carry the marker in memory. */ }
  if (phase !== 'laptop') replay.advanceTo(runAt);
  return {
    get phase() { return phase; },
    get replay() { return replay; },
    move(action, id, generation) {
      const next = steps[phase];
      if (!next || next[0] !== action) return false;
      if (action === 'open') {
        const { counts, rows } = replay.read('sessions');
        if (counts.state !== 'fresh' || !rows.items.some(row => row.id === id && row.generation === generation) ||
            replay.read('marker', { id, generation }) === null) return false;
      }
      if (action === 'run') replay.advanceTo(runAt);
      phase = next[1];
      try { storage?.setItem(storageKey, phase); } catch { /* In-memory progress is still available. */ }
      return true;
    },
    reset() {
      try { storage?.removeItem(storageKey); } catch { /* Storage is optional. */ }
      phase = 'laptop';
      replay = createReplay();
    },
  };
}

function mountSample(root) {
  let storage;
  try { storage = window.sessionStorage; } catch { /* Storage can be disabled by the visitor. */ }
  const trial = createExercise(storage);
  const frame = root.querySelector('[data-screen]');
  const controls = root.querySelector('[data-controls]');
  const action = button('Run sample check', { primary: true, onClick: () => operate() });
  action.id = 'sample-action';
  action.dataset.action = '';
  const reset = button('Reset sample', { onClick: restart });
  controls.append(action, reset);
  const status = root.querySelector('[role="status"]');
  const device = root.querySelector('[data-device-name]');
  const instructions = root.querySelector('[data-instruction]');
  const transcript = root.querySelector('details');
  let view, lifetime, dismissSheet;
  const labels = {
    laptop: ['On my laptop', 'Step 1 of 3. Run the preset check in Garden ledger.', 'Run sample check'],
    checked: ['On my laptop', 'Step 2 of 3. Leave the laptop with its result on screen.', 'Leave this screen'],
    away: ['Between screens', 'Step 3 of 3. Pick up the session on a simulated phone.', 'Open on phone'],
    chooser: ['On my phone', 'Step 3 of 3. Choose the session you used on the laptop.', 'Open Garden ledger'],
    resumed: ['On my phone', 'You opened the same result on the phone.', 'Replay'],
  };

  function operate(target = trial.replay.read('sessions').rows.items[0]) {
    const phase = trial.phase;
    if (phase === 'resumed') return restart();
    if (!trial.move(steps[phase][0], target?.id, target?.generation)) return;
    render(true);
    status.textContent = { laptop: 'Sample result: ' + trial.replay.read('marker', target) + '.', checked: 'Laptop view closed.',
      away: 'Phone view open.', chooser: session.name + ' is open with the same marker.' }[phase];
  }

  // The release view supplies the Terminal overview and its session scene. Its host here
  // only presents replay readings and fixed exercise controls.
  function passiveHost(panel, ctx) {
    const surface = element('section');
    surface.dataset.terminalOverview = '';
    panel.append(surface);
    return {
      showOverview() {
        const { counts, rows } = trial.replay.read('sessions');
        const selected = rows.items[0];
        surface.append(pageTitle('Terminal', selected?.name ?? 'Session list'));
        // The shared view places its caption before the search row. This
        // one-session exercise has no search control.
        const searchRow = element('div', 'kit-search');
        searchRow.hidden = true;
        surface.append(searchRow);
        const horizon = sessionHorizon(surface, ctx, ctx.signal);
        horizon.update({ ...rows, counts });
        localLinks(surface);
        if (!selected) {
          surface.append(element('p', '', rows.complete ? 'No sample sessions are open.' : 'Could not read the sample session.'));
          return;
        }
        if (trial.phase === 'chooser') return;
        const result = trial.replay.read('marker', selected);
        const output = element('samp', '', result ?? 'Ready for the sample check.');
        output.dataset.sampleOutput = '';
        surface.append(record({ title: selected.task.value.sentence, content: output }));
      },
      hide() { surface.remove(); },
      dispose() { surface.remove(); },
    };
  }

  // A scene can also offer the session in its accessible list. Resolve its destination
  // within this document for clicking, opening a new tab, and copying a link.
  function localLinks(container) {
    const row = trial.replay.read('sessions').rows.items[0];
    for (const link of container.querySelectorAll('a[href]')) {
      if (row && link.getAttribute('href') === '/next/terminal/s/' + encodeURIComponent(row.id)) {
        link.setAttribute('href', '#sample-action');
        link.dataset.sessionId = row.id;
        link.dataset.generation = row.generation;
      } else link.removeAttribute('href');
    }
  }

  function closeView() {
    dismissSheet?.();
    dismissSheet = null;
    lifetime?.abort();
    view?.onHide();
    view?.dispose();
    view = null;
    frame.replaceChildren();
  }
  function render(focus = false) {
    closeView();
    const phase = trial.phase;
    const [title, instruction, label] = labels[phase];
    root.dataset.phase = phase;
    frame.hidden = phase === 'away';
    frame.parentElement.dataset.device = ['chooser', 'resumed'].includes(phase) ? 'phone' : 'laptop';
    device.textContent = title;
    instructions.textContent = instruction;
    action.textContent = label;
    reset.hidden = phase === 'laptop' || phase === 'resumed';
    if (!frame.hidden) {
      lifetime = new AbortController();
      const ctx = { clock: trial.replay.clock, read: trial.replay.read, signal: lifetime.signal, capabilities: { privateReads: true },
        openSheet(options) {
          localLinks(options.content);
          dismissSheet = openSheet(root, { ...options, title: 'Sample session list', onClose: () => { dismissSheet = null; } });
        } };
      view = overview(passiveHost);
      view.mount(frame, ctx);
      void view.onShow({}).catch(failure);
    }
    if (focus) action.focus();
  }
  function restart() {
    trial.reset();
    render(true);
    status.textContent = 'Sample reset. The laptop is ready.';
  }
  function failure() {
    closeView();
    controls.hidden = true;
    device.textContent = 'Sample unavailable';
    instructions.textContent = 'Read the steps below to follow the fictional session.';
    transcript.open = true;
  }
  root.addEventListener('click', event => {
    const link = event.target.closest('a[href="#sample-action"]');
    if (!link) return;
    event.preventDefault();
    dismissSheet?.();
    if (trial.phase === 'chooser') operate({ id: link.dataset.sessionId, generation: link.dataset.generation });
    else action.focus();
  });
  try {
    render();
    controls.hidden = false;
    root.querySelector('[data-fallback]').hidden = true;
  } catch { failure(); }
}

// The sample supplies invented local readings to the same renderer as the installed Now page.
function mountNowSample(panel) {
  const clock = sampleScenario.clock.epochMs;
  const reading = (value,unit,source)=>({value,unit,source,acquiredAt:clock,receivedAt:clock,
    lastGood:{value,acquiredAt:clock,receivedAt:clock},lastAttempt:{at:clock,ok:true,error:null},
    expectedCadenceMs:2000,validUntil:clock+6000,state:'fresh',audience:'private'});
  const names=[
    {...session,state:'waiting',question:{text:'Which seed tray should I count next?'}},
    {id:'atlas',name:'Tide atlas',state:'working'},
    {id:'glass',name:'Glass studio',state:'working'},
    {id:'orchard',name:'Orchard map',state:'idle'}
  ];
  const lifecycle=new AbortController();
  const render=now(panel,{signal:lifecycle.signal,sessionHref:row=>row.id===session.id ? '#sample-exercise' : '#sample-sessions',machineHref:'#sample-machine'});
  render({sessions:reading(names,'sessions','sample-roster'),host:reading({cpu:36,available:12e9,total:24e9},'host','sample-computer'),
    temperature:reading(54,'°C','sample-sensor'),gpu:null,allowance:{windows:[]}});
  panel.querySelector('.now-roster').id='sample-sessions';
  panel.querySelector('.public-machine').id='sample-machine';
}


const root = typeof document === 'undefined' ? null : document.getElementById('sample-exercise');
if (root) {
  const appearance=matchMedia('(prefers-color-scheme: light)');
  function theme() { document.documentElement.dataset.theme=appearance.matches ? 'light' : 'dark'; }
  theme(); appearance.addEventListener('change',theme);
  mountNowSample(document.getElementById('sample-now'));
  mountSample(root);
}
