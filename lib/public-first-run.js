'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { classifyServeConfig } = require('./originguard');

const MiB = 1024 * 1024;
const SHELL_FLOOR_MB = 128;
const AGENT_FLOOR_MB = 8000;
const names = ['shell', 'claude', 'codex', 'local'];

function executable(name, override, extra = []) {
  const candidates = override ? [override] : [name, ...extra];
  for (const item of candidates) {
    const paths = item.includes('/') ? [item] : (process.env.PATH || '').split(path.delimiter)
      .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, item));
    for (const file of paths) {
      try {
        if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) continue;
        fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch {}
    }
  }
  return null;
}

function runtimeBinary(runtime) {
  const home = process.env.HOME || os.homedir();
  if (runtime === 'local') return executable('claude-local', process.env.COMMAND_DECK_CLAUDE_LOCAL,
    [path.join(__dirname, '../bin/claude-local'), path.join(home, '.local/bin/claude-local')]);
  const override = runtime === 'claude' ? process.env.COMMAND_DECK_CLAUDE : process.env.COMMAND_DECK_CODEX;
  return executable(runtime, override, [path.join(home, '.local/bin', runtime), path.join(home, '.npm-global/bin', runtime),
    ...(runtime === 'claude' ? [path.join(home, '.claude/local/claude')] : []), '/usr/local/bin/'+runtime, '/opt/homebrew/bin/'+runtime]);
}

function command(file, args) {
  return new Promise(resolve => execFile(file, args, { timeout: 2500, maxBuffer: 256 * 1024, encoding: 'utf8' },
    (error, stdout, stderr) => resolve({ ok: !error, code: error?.code, stdout, stderr })));
}

function whole(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function envLimit(name, fallback) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return /^\d+$/.test(value) && whole(Number(value)) ? Number(value) : null;
}
function reserveMb(runtime) {
  return envLimit('SYSMON_MEM_FLOOR_MB', runtime === 'shell' ? SHELL_FLOOR_MB : AGENT_FLOOR_MB);
}
function admissionDecision({ liveCount, memMb, runtime = 'claude', max = envLimit('SYSMON_MAX_SESSIONS', 24),
  floor = reserveMb(runtime) } = {}) {
  if (!whole(liveCount) || !whole(max)) return { ok: false, error: 'The session limit could not be checked.' };
  if (liveCount >= max) return { ok: false, error: 'session cap' };
  if (!whole(memMb) || !whole(floor)) return { ok: false, error: 'Available memory could not be checked.' };
  return memMb < floor ? { ok: false, error: 'low memory' } : { ok: true };
}

function kernelNumber(text) {
  const n = Number(String(text).trim());
  if (!/^\d+$/.test(String(text).trim()) || !whole(n)) throw Error('Invalid memory counter');
  return n;
}
function memoryReading(read = file => fs.readFileSync(file, 'utf8'), platform = process.platform) {
  try {
    if (platform === 'darwin') {
      const availableBytes = os.freemem();
      return { availableBytes: whole(availableBytes) ? availableBytes : null, hostAvailableBytes: availableBytes, limitBytes: null };
    }
    if (platform !== 'linux') throw Error('Unsupported host');
    const hostAvailableBytes = kernelNumber(/^MemAvailable:\s+(\d+) kB$/m.exec(read('/proc/meminfo'))[1]) * 1024;
    const group = /^0::(\/[^\n]*)$/m.exec(read('/proc/self/cgroup'))?.[1];
    if (!group || group.split('/').includes('..')) throw Error('Unknown memory group');
    const mount = read('/proc/self/mountinfo').split('\n').find(line => line.includes(' - cgroup2 '));
    if (!mount) throw Error('Memory controller unavailable');
    const decode = s => s.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));
    const [mountRoot, mountPoint] = mount.split(' ').slice(3, 5).map(decode);
    const sub = group === mountRoot ? '' : group.startsWith(mountRoot.replace(/\/$/, '') + '/') ?
      path.relative(mountRoot, group) : group.slice(1);
    let dir = path.join(mountPoint, sub), availableBytes = hostAvailableBytes, limitBytes = null;
    let remainingBytes = null;
    for (;;) {
      let raw;
      try { raw = read(path.join(dir, 'memory.max')).trim(); }
      catch (error) {
        // The real top-level cgroup has no memory.max. A non-root group must expose it.
        if (dir !== mountPoint || mountRoot !== '/' || error.code !== 'ENOENT' ||
            !read(path.join(dir, 'cgroup.controllers')).trim().split(/\s+/).includes('memory')) throw error;
      }
      if (raw !== undefined && raw !== 'max') {
        const limit = kernelNumber(raw), current = kernelNumber(read(path.join(dir, 'memory.current')));
        remainingBytes = Math.min(remainingBytes ?? Infinity, Math.max(0, limit-current));
        availableBytes = Math.min(hostAvailableBytes, remainingBytes);
        limitBytes = Math.min(limitBytes ?? Infinity, limit);
      }
      if (dir === mountPoint) break;
      dir = path.dirname(dir);
    }
    return { hostAvailableBytes, limitBytes, availableBytes, remainingBytes };
  } catch { return { hostAvailableBytes: null, limitBytes: null, availableBytes: null }; }
}

function json(text) { try { return JSON.parse(text); } catch { return null; } }
async function observeNetwork() {
  const bin = executable('tailscale');
  if (!bin) return { exposure: 'clear', connected: false, tsDns: null, serveConfig: null, installed: false };
  const [serve, status] = await Promise.all([command(bin, ['serve','status','--json']), command(bin,['status','--json'])]);
  const serveConfig = serve.ok ? json(serve.stdout) : null;
  const verdict = classifyServeConfig(serve.ok ? serve.stdout : null);
  const identity = status.ok ? json(status.stdout) : null;
  const connected = !identity ? null : identity.BackendState ? identity.BackendState === 'Running' && identity.Self?.Online !== false :
    typeof identity.Self?.Online === 'boolean' ? identity.Self.Online : null;
  // Older clients supply only Self.DNSName. Require a current IP response as well.
  let joined = connected;
  if (joined === null && identity?.Self?.DNSName) {
    const ip = await command(bin, ['ip','-4']);
    joined = ip.ok && require('node:net').isIPv4(ip.stdout.trim()) ? true : null;
  }
  return { installed: true, connected: joined, exposure: verdict === 'funnel' ? 'funnel' : joined === true ? verdict : 'unknown',
    tsDns: typeof identity?.Self?.DNSName === 'string' ? identity.Self.DNSName.replace(/\.$/,'').toLowerCase() : null, serveConfig };
}

function connectInfo({ boundPort, tsDns, connected, installed, serveConfig, exposure, reachedUrl } = {}) {
  const validPort = Number.isInteger(boundPort) && boundPort > 0 && boundPort < 65536;
  const dns = typeof tsDns === 'string' ? tsDns.toLowerCase().replace(/\.$/, '') : '';
  const cfg = typeof serveConfig === 'string' ? json(serveConfig) : serveConfig;
  const serveVerdict = classifyServeConfig(JSON.stringify(cfg));
  let configuredUrl = null;
  if (validPort && connected === true && exposure === 'clear' && dns.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(dns) &&
      serveVerdict === 'clear') {
    const routes = [cfg];
    let matched = false, conflicting = false;
    while (routes.length) {
      const route = routes.pop();
      const proxy = route.Web?.[dns+':443']?.Handlers?.['/']?.Proxy;
      if (route.Web?.[dns+':443']?.Handlers?.['/']) {
        const targetsThisPort = ['127.0.0.1','localhost','[::1]'].some(host =>
          proxy === 'http://'+host+':'+boundPort || proxy === 'http://'+host+':'+boundPort+'/');
        if (route.TCP?.['443']?.HTTPS === true && targetsThisPort) matched = true;
        else conflicting = true;
      }
      routes.push(...Object.values(route.Foreground || {}));
    }
    if (matched && !conflicting) configuredUrl = 'https://' + dns;
  }
  const reached = configuredUrl && reachedUrl === configuredUrl ? true : null;
  let routeState, routeMessage;
  if (exposure === 'funnel' || serveVerdict === 'funnel') {
    routeState = 'blocked'; routeMessage = 'Public Funnel exposure is blocked.';
  } else if (installed !== false && connected === false) {
    routeState = 'disconnected'; routeMessage = 'Tailscale is disconnected.';
  } else if (!validPort || exposure !== 'clear' || installed !== false && (connected !== true || serveVerdict !== 'clear')) {
    routeState = 'unknown'; routeMessage = 'The private route could not be checked.';
  } else if (configuredUrl) {
    routeState = 'configured'; routeMessage = reached ? 'The private address was reached.' : 'Private route configured. Reachability is unverified.';
  } else {
    routeState = 'unconfigured'; routeMessage = 'Set up a private route to this port.';
  }
  const setup = ['unconfigured','configured'].includes(routeState) ? 'tailscale serve --bg --https=443 http://127.0.0.1:'+boundPort : null;
  return { port: validPort ? boundPort : null, configuredUrl, reached, routeState, routeMessage, setup, urls: { tailscaleDns: configuredUrl, localhost: validPort ? 'http://localhost:'+boundPort : null }, commands: { tailscaleServe: setup } };
}

async function countSessions() {
  const tmux = executable('tmux');
  if (!tmux) return null;
  const socket = process.env.SYSMON_TMUX_SOCKET;
  const r = await command(tmux, [...(socket ? ['-L',socket] : []), 'list-sessions','-F','#{session_name}']);
  if (r.ok) return r.stdout.split('\n').filter(name => /^cd[a-z0-9]+$/.test(name)).length;
  return r.code === 1 && /no server running|no sessions|error connecting[^\n]*No such file or directory/i.test(r.stderr) ? 0 : null;
}

async function runtimeFacts(runtime, { localModel, codexModel } = {}) {
  if (runtime === 'shell') {
    const missing = Number(process.versions.node.split('.')[0]) < 22 ? 'Node 22' :
      ['tmux','script'].find(name => !executable(name));
    return { installed: !missing, configured: !missing, reason: missing ? 'Install '+missing+' to open a Shell.' : null };
  }
  const file = runtimeBinary(runtime);
  if (!file) return { installed: false, configured: false, reason: 'The selected program is not installed.' };
  if (runtime === 'local') {
    const missing = !executable('claude', process.env.CLAUDE_LOCAL_BIN) ? 'Claude Code' : !executable('curl') ? 'curl' : null;
    if (missing) return { installed: true, configured: false, reason: 'Install '+missing+'. Local sessions also need a running Ollama service and a downloaded compatible model.' };
    const base = (process.env.CLAUDE_LOCAL_BASE || 'http://localhost:11434').replace(/\/$/, '');
    const model = localModel || process.env.CLAUDE_LOCAL_MODEL || 'qwen3-coder:30b';
    try {
      const version = await fetch(base+'/api/version', {signal:AbortSignal.timeout(2500),redirect:'error'});
      if (!version.ok || typeof (await version.json())?.version !== 'string')
        return { installed:true, configured:null, model, reason:'The local model service could not be checked.' };
      const reply = await fetch(base+'/api/show', { method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({model}), signal: AbortSignal.timeout(2500), redirect: 'error' });
      const present = reply.ok && !!(await reply.json())?.model_info;
      return { installed: true, configured: present, model, reason: present ? null : 'The selected local model is unavailable.' };
    } catch { return { installed: true, configured: null, model, reason: 'The local model service could not be checked.' }; }
  }
  const result = await command(file, runtime === 'claude' ? ['auth','status','--json'] : ['login','status']);
  let configured = null;
  if (runtime === 'claude') {
    const auth = json(result.stdout);
    if (auth?.loggedIn === false) configured = false;
    else if (result.ok && auth?.loggedIn === true) configured = true;
  } else {
    const message = result.stdout+'\n'+result.stderr;
    if (/not logged in/i.test(message)) configured = false;
    else if (result.ok && /\blogged in\b/i.test(message)) configured = true;
  }
  if (configured === true && runtime === 'codex' && codexModel) {
    let found = null;
    try {
      const dir = process.env.CODEX_HOME || path.join(process.env.HOME || os.homedir(), '.codex');
      const file = path.join(dir, 'models_cache.json');
      if (fs.statSync(file).size <= 4 * MiB) {
        const cache = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(cache.models)) found = cache.models.some(row => row?.slug === codexModel && row.visibility !== 'hide');
      }
    } catch {}
    if (!found) return { installed:true, configured, model:codexModel, modelAvailable:found,
      reason:found === false ? 'The selected model is unavailable.' : 'The selected model could not be checked.' };
  }
  return { installed: true, configured, reason: configured === true ? null : configured === false ?
    'Sign in to the selected program first.' : 'The account for this program could not be checked.' };
}

async function readCapabilities(observed = {}) {
  const only = observed.only || names;
  const [network, liveCount, shell] = await Promise.all([
    Object.hasOwn(observed,'exposure') ? {exposure:observed.exposure} : observeNetwork(),
    Object.hasOwn(observed,'liveCount') ? observed.liveCount : countSessions(),
    observed.runtimes ? observed.runtimes.shell : runtimeFacts('shell'),
  ]);
  const memory = Object.hasOwn(observed,'memory') ? observed.memory : memoryReading();
  const memMb = whole(memory?.availableBytes) ? Math.floor(memory.availableBytes / MiB) : null;
  const exposure = network.exposure;
  const max = Object.hasOwn(observed,'max') ? observed.max : envLimit('SYSMON_MAX_SESSIONS',24);
  const runtimes = {};
  await Promise.all(only.map(async name => {
    if (!names.includes(name)) return;
    const facts = name === 'shell' ? shell : observed.runtimes ? observed.runtimes[name] : await runtimeFacts(name, observed);
    const gate = admissionDecision({liveCount,memMb,runtime:name,max});
    let reason = null;
    if (exposure !== 'clear') reason = exposure === 'funnel' ? 'Public Funnel exposure is blocked.' : 'Private exposure could not be verified.';
    else if (gate.error === 'session cap') reason = gate.error;
    else if (!shell?.installed) reason = shell?.reason || 'Shell prerequisites could not be checked.';
    else if (facts?.reason || facts?.configured !== true || facts.installed !== true) reason = facts?.reason || 'The program could not be checked.';
    else if (!gate.ok) reason = gate.error;
    runtimes[name] = { installed: facts?.installed ?? null, configured: facts?.configured ?? null, available: !reason,
      reason, reserveMiB: reserveMb(name), ...(facts?.model ? {model:facts.model} : {}) };
  }));
  return { ok:true, receivedAt:Date.now(), runtimes, exposure, memory, liveCount, max, port: observed.boundPort ?? null };
}

module.exports = { readCapabilities, connectInfo, observeNetwork, memoryReading, runtimeBinary, executable, admissionDecision, SHELL_FLOOR_MB, AGENT_FLOOR_MB };
