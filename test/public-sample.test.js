'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function build(t, source = root, args = ['--sample-only']) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-site-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const out = path.join(temp, 'site');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [path.join(source, 'scripts/build-site.js'), ...args, '--out', out],
    { cwd: source, env, encoding: 'utf8', timeout: 15000 });
  return { out, status: result.status, error: result.stderr };
}

test('the release builder creates a linked offline sample without the historical films', t => {
  const { out, status, error } = build(t);
  assert.equal(status, 0, 'The offline build must succeed without media: ' + error.slice(0, 200));
  const link = 'sample/index.html';
  assert.ok(fs.readFileSync(path.join(out, 'index.html'), 'utf8').includes('href="' + link + '"'));
  assert.ok(fs.statSync(path.join(out, link)).isFile());
  assert.equal(fs.existsSync(path.join(out, 'media')), false);
});

const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const sourceSample = path.join(root, 'site/sample');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const adapter = () => import(pathToFileURL(path.join(sourceSample, 'fixture-adapter.js')).href);

test('the sample builds only its mapped local resources and every shared file matches the running edition', t => {
  const { out, status } = build(t);
  assert.equal(status, 0);
  const sample = path.join(out, 'sample');
  const map = JSON.parse(fs.readFileSync(path.join(sample, 'files.json')));
  const allowed = new Set([...map.local, ...Object.values(map.shared)]);
  for (const [runtime, target] of Object.entries(map.shared)) {
    assert.equal(digest(path.join(sample, target)), digest(path.join(root, runtime)), target);
  }
  const files = fs.readdirSync(sample, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => path.relative(sample, path.join(e.parentPath, e.name)));
  assert.equal(files.length, allowed.size);
  assert.ok(files.every(file => allowed.has(file)));
  const entry = fs.readFileSync(path.join(sample, 'index.html'), 'utf8');
  assert.match(entry, /connect-src 'none'/);
  assert.match(entry, /form-action 'none'/);
  assert.match(entry, /<details[^>]*>[\s\S]*Read the three steps/);
});

test('the fictional clock exposes only its dated session, matching marker and observed gaps', async () => {
  const { createReplay } = await adapter();
  const replay = createReplay();
  const row = () => replay.read('sessions').rows.items[0];
  const select = { id: 'tab-ember', generation: 'edition-a' };
  const packets = [];
  const off = replay.subscribe(packet => packets.push(packet));
  assert.equal(packets[0].type, 'snapshot');
  assert.equal(row().name, 'Garden ledger');
  assert.equal(replay.read('marker', select), null);
  replay.advanceTo(7100);
  assert.equal(replay.read('sessions').counts.state, 'failed');
  assert.ok(replay.read('sessions').counts.lastGood.receivedAt < replay.clock.now());
  replay.advanceTo(8000);
  assert.equal(row().id, select.id);
  assert.equal(row().generation, select.generation);
  assert.equal(row().state.value, 'finished');
  assert.equal(replay.read('marker', select), 'last-tray');
  assert.equal(replay.read('marker', { ...select, generation: 'earlier' }), null);
  assert.equal(replay.read('marker', { ...select, id: 'other' }), null);
  assert.equal(packets.at(-1).type, 'change');
  off();
  const count = packets.length;
  replay.advanceTo(12000);
  assert.equal(packets.length, count);
  assert.equal(replay.read('sessions').counts.state, 'empty');
  assert.equal(replay.read('sessions').rows.items.length, 0);
  assert.throws(() => replay.advanceTo(0), RangeError);
  await assert.rejects(replay.write('run', 'anything'), /read.only/i);
});

test('only the named session can finish the three steps and replay clears only sample progress', async () => {
  const { createExercise, storageKey } = await adapter();
  const values = new Map([['scheme-next:v1:private:route', 'fictional old route'], ['cd-active', 'fictional old tab']]);
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const trial = createExercise(storage);
  assert.equal(trial.phase, 'laptop');
  assert.equal(trial.move('phone'), false);
  assert.equal(trial.move('run'), true);
  assert.equal(trial.move('leave'), true);
  assert.equal(trial.move('phone'), true);
  assert.equal(trial.move('open', 'other', 'edition-a'), false);
  assert.equal(trial.move('open', 'tab-ember', 'old'), false);
  assert.equal(trial.move('open', 'tab-ember', 'edition-a'), true);
  const restored = createExercise(storage);
  assert.equal(restored.phase, 'resumed');
  assert.equal(restored.replay.read('marker', { id: 'tab-ember', generation: 'edition-a' }), 'last-tray');
  restored.reset();
  assert.equal(values.has(storageKey), false);
  assert.equal(values.size, 2);
  assert.equal(values.get('cd-active'), 'fictional old tab');
  assert.equal(values.get('scheme-next:v1:private:route'), 'fictional old route');
  assert.equal(createExercise(storage).phase, 'laptop');
  values.set(storageKey, 'not a step');
  assert.equal(createExercise(storage).phase, 'laptop');
});

test('the exercise still runs when browser storage is unavailable', async () => {
  const { createExercise } = await adapter();
  const refuse = () => { throw Error('Storage unavailable'); };
  const trial = createExercise({ getItem: refuse, setItem: refuse, removeItem: refuse });
  assert.ok(trial.move('run'));
  assert.equal(trial.phase, 'checked');
  trial.reset();
  assert.equal(trial.phase, 'laptop');
});

function copyRelease(t) {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-release-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  for (const name of ['site', 'public/next', 'scripts', 'package.json', 'docs/images']) {
    fs.cpSync(path.join(root, name), path.join(source, name), { recursive: true });
  }
  return source;
}

test('the regular Pages build includes the identical sample and excludes stray files', t => {
  const source = copyRelease(t);
  const site = path.join(source, 'site');
  fs.writeFileSync(path.join(site, 'sample', 'unlisted.txt'), 'Fictional note');
  const films = path.join(source, 'film-input');
  fs.mkdirSync(films);
  const manifestPath = path.join(site, 'media-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath));
  for (const asset of manifest.assets.filter(a => a.source === 'release')) {
    const bytes = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);
    const file = path.join(films, path.basename(asset.path));
    fs.writeFileSync(file, bytes);
    asset.bytes = bytes.length;
    asset.sha256 = digest(file);
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const { previewDir } = require('./fixtures/preview-media').previewFixture(source);
  const regular = build(t, source, ['--media-dir', films, '--preview-dir', previewDir]);
  assert.equal(regular.status, 0, regular.error.slice(0, 240));
  assert.ok(fs.existsSync(path.join(regular.out, 'media/scheme-product.mp4')));
  assert.ok(/href=["'](?:\.\/)?sample\/(?:index\.html)?["']/.test(fs.readFileSync(path.join(regular.out, 'index.html'), 'utf8')));
  assert.equal(fs.existsSync(path.join(regular.out, 'sample/unlisted.txt')), false);
  const map = JSON.parse(fs.readFileSync(path.join(site, 'sample/files.json')));
  for (const name of [...map.local, ...Object.values(map.shared)]) {
    assert.equal(digest(path.join(regular.out, 'sample', name)), digest(path.join(site, 'sample', name)), name);
  }
});

test('a changed shared view or a missing resource cannot produce a publishable sample', t => {
  const source = copyRelease(t);
  const file = path.join(source, 'site/sample/next/ui/terminal-overview.js');
  const original = fs.readFileSync(file);
  fs.appendFileSync(file, '\n// fictional drift\n');
  const changed = build(t, source);
  assert.notEqual(changed.status, 0);
  assert.equal(fs.existsSync(path.join(changed.out, 'index.html')), false);
  fs.writeFileSync(file, original);
  fs.unlinkSync(path.join(source, 'public/next/ui/house.svg'));
  const missing = build(t, source);
  assert.notEqual(missing.status, 0);
  assert.equal(fs.existsSync(path.join(missing.out, 'index.html')), false);
});

test('source aliases and paths outside the shared map cannot enter either copy of the sample', t => {
  const source = copyRelease(t);
  const file = path.join(source, 'site/sample/next/ui/house.svg');
  fs.renameSync(file, file + '.original');
  fs.symlinkSync(file + '.original', file);
  const linked = build(t, source);
  assert.notEqual(linked.status, 0);
  assert.equal(fs.existsSync(path.join(linked.out, 'index.html')), false);
  fs.unlinkSync(file);
  fs.renameSync(file + '.original', file);
  const manifest = path.join(source, 'site/sample/files.json');
  const map = JSON.parse(fs.readFileSync(manifest));
  map.shared['public/next/../outside.js'] = 'next/../outside.js';
  fs.writeFileSync(path.join(source, 'public/outside.js'), '// fictional');
  fs.writeFileSync(path.join(source, 'site/sample/outside.js'), '// fictional');
  fs.writeFileSync(manifest, JSON.stringify(map));
  const outside = build(t, source);
  assert.notEqual(outside.status, 0);
  assert.equal(fs.existsSync(path.join(outside.out, 'index.html')), false);
});

test('the entire static import and style graph resolves inside the sample without live transports', () => {
  const map = JSON.parse(fs.readFileSync(path.join(sourceSample, 'files.json')));
  const allowed = new Set([...map.local, ...Object.values(map.shared)]);
  const visited = new Set();
  function visit(file) {
    assert.ok(allowed.has(file), 'Unlisted resource ' + file);
    if (visited.has(file)) return;
    visited.add(file);
    if (!/\.(html|js|css)$/.test(file)) return;
    const text = fs.readFileSync(path.join(sourceSample, file), 'utf8');
    const refs = [];
    if (file.endsWith('.html')) {
      assert.doesNotMatch(text, /<(?:form|iframe|object|embed|input|textarea|base)\b/i);
      const style = text.match(/<style>([\s\S]*?)<\/style>/);
      if (style) assert.ok(text.includes("'sha256-" + createHash('sha256').update(style[1]).digest('base64') + "'"));
      for (const tag of text.matchAll(/<(?:script|img|link)\b[^>]*>/gi)) {
        const url = tag[0].match(/(?:src|href)=["']([^"']+)["']/i);
        assert.ok(url, 'Sample assets must have local URLs');
        refs.push(url[1]);
      }
    } else if (file.endsWith('.js')) {
      assert.ok(!/\b(?:fetch|WebSocket|EventSource|XMLHttpRequest|sendBeacon|WebTransport|RTCPeerConnection|Worker|SharedWorker|serviceWorker|child_process)\b|['"`]\/(?:api|events|vendor)(?:\/|['"`])/.test(text), 'Live transport in ' + file);
      assert.doesNotMatch(text, /\bimport\s*\(\s*[^\s'"]/);
      const imports = /^(?:import|export)\s+(?:(?:\{[^}]*\}|\*\s+as\s+\w+|\*|[\w$]+)\s+from\s*)?["']([^"'\r\n]+)["']|\bimport\(\s*["']([^"'\r\n]+)["']\s*\)/gm;
      for (const ref of text.matchAll(imports)) refs.push(ref[1] || ref[2]);
    } else {
      for (const ref of text.matchAll(/url\(\s*["']?([^)"']+?)["']?\s*\)|@import\s+["']([^"']+)["']/gi)) refs.push(ref[1] || ref[2]);
    }
    for (const ref of refs) {
      assert.ok(!/^(?:\/|[\w+.-]+:)|[?#\\]/.test(ref), 'Expected a relative static asset in ' + file);
      visit(path.posix.join(path.posix.dirname(file), ref));
    }
  }
  visit('index.html');
  for (const name of allowed) {
    if (name !== 'files.json' && !name.endsWith('/OFL.txt')) assert.ok(visited.has(name), 'Unreferenced resource ' + name);
  }
});

test('query parameters at the normal release entry never select the static sample transport', async t => {
  const { spawn } = require('node:child_process');
  const { once } = require('node:events');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-query-'));
  const env = { ...process.env, HOME: home, SYSMON_HOST: '127.0.0.1', SYSMON_PORT: '0',
    SYSMON_NO_SAMPLERS: '1', COMMAND_DECK_REGISTRY: path.join(home, 'sessions.json'),
    SYSMON_TMUX_SOCKET: 'garden-query-' + path.basename(home) };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill('SIGTERM');
      await ended;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('The release did not open its local listener.')), 15000);
    let output = '';
    child.stdout.on('data', data => {
      output = (output + data).slice(-1024);
      const url = output.match(/scheme on (http:\/\/127\.0\.0\.1:\d+)/i);
      if (url) { clearTimeout(timer); resolve(url[1]); }
    });
    child.stderr.resume();
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(Error('Release exited: ' + code)); });
  });
  for (const route of ['/', '/next/now', '/next/terminal']) {
    const normal = await fetch(base + route);
    const queried = await fetch(base + route + '?sample=winter-garden&scenario=fresh&transport=sample');
    if (route === '/') assert.equal(normal.status, 200);
    assert.equal(queried.status, normal.status, route);
    await normal.arrayBuffer();
    const body = await queried.text();
    assert.ok(!/id=["']sample-exercise|fixture-adapter\.js|scheme-sample:v1:/.test(body), route);
    assert.equal(new URL(queried.url).pathname.includes('/sample/'), false);
  }
  const records = await fetch(base + '/api/term/sessions?sample=winter-garden');
  assert.equal(records.status, 200);
  const list = await records.json();
  assert.ok(Array.isArray(list.sessions));
  assert.equal(list.sessions.some(row => row.id === 'tab-ember' || row.name === 'Garden ledger'), false);
});

test('replay uses the injected fixture clock and requires a dated completion for this generation', async () => {
  const { createReplay, sampleScenario } = await adapter();
  let now;
  const clock = { advanceTo: at => { now = at; }, now: () => now };
  const scenario = structuredClone(sampleScenario);
  const completion = scenario.steps.find(s => s.kind === 'completion');
  completion.facts.generation = 'earlier';
  const replay = createReplay(scenario, clock);
  assert.equal(now, scenario.clock.epochMs);
  replay.advanceTo(8000);
  assert.equal(now, scenario.clock.epochMs + 8000);
  assert.equal(replay.clock.now(), now);
  assert.equal(replay.read('marker', { id: 'tab-ember', generation: 'edition-a' }), null);
  assert.equal(replay.read('marker', { id: 'tab-ember', generation: 'earlier' }), null);
  completion.facts.generation = 'edition-a';
  completion.observedAt = null;
  const undated = createReplay(scenario);
  undated.advanceTo(8000);
  assert.equal(undated.read('marker', { id: 'tab-ember', generation: 'edition-a' }), null);
  assert.throws(() => createReplay({ ...scenario, fictional: false }), TypeError);
});
