#!/usr/bin/env node
'use strict';
// Scheme — a self-hosted cockpit for driving Claude Code, Codex or a local LLM that runs on THIS
// machine from a browser on another one. This file is the whole server: static page, a Server-Sent
// Events feed (host vitals + per-session lights), the terminal control plane (/api/term/*) and the
// WebSocket that bridges the browser's xterm to a tmux-backed PTY.
//
// Security model (same as the fleet dashboard this was carved from):
//   * Every route is Host-pinned (lib/originguard) so a DNS-rebinding page cannot read it.
//   * The terminal plane (/api/term/* + the WebSocket) is LOOPBACK-SOCKET ONLY and requires a
//     same-origin Origin on state-changing requests. An SSH tunnel and `tailscale serve` both
//     terminate on 127.0.0.1, which is exactly how a remote machine is meant to reach it.
//   * If Tailscale Funnel (public internet exposure) is detected, the terminal plane is refused.
//     A machine without the `tailscale` binary cannot be Funnel-exposed, so it is treated as clear.
// The heavy lifting (tmux session lifecycle, transcript telemetry, guards, jailed file access) lives
// in ./lib — every module there is unit-tested on its own.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { isUtf8 } = require('node:buffer');
const { execFile, execFileSync, spawn } = require('child_process');

const metrics = require('./lib/metrics');
const terminal = require('./lib/terminal');
const registry = require('./lib/registry');
const taskResolver = require('./lib/tab-task').createTaskResolver();
const { runtimeOf, runtimeConflict } = require('./lib/runtime');
const { analyzeTranscript } = require('./lib/telemetry');
const { analyzeCodexRollout, codexTranscriptPath, resolveCodexRollout } = require('./lib/codex-telemetry');
const { loadCodexTelemetry, codexJournalStatKey } = require('./lib/codex-telemetry-source');
const accountUsage = require('./lib/account-usage').createAccountUsageReader();
const { contextWindowFor } = require('./lib/ctxwindow');
const { probeDue } = require('./lib/tsretry');
const gitStatus = require('./lib/gitstatus').createGitStatus();
const { acceptKey, encodeFrame, decodeFrame, OPCODES } = require('./lib/wsframe');
const fsjail = require('./lib/fsjail');
const { isLoopback, sameSiteKnownHost, dashboardHostSet, terminalHostSet, classifyServeConfig, funnelStateAfter } = require('./lib/originguard');
const { createControlGate } = require('./lib/controlgate');
const funnelProbe = require('./lib/funnel-probe');
const claudeToggles = require('./lib/claude-toggles');
const audit = require('./lib/audit');
const idleclose = require('./lib/idleclose');
const { atomicWriteFile } = require('./lib/atomicfile');
const { boundedWrite, writeWithBackpressure } = require('./lib/backpressure');

// Scrub the CLAUDE_CODE_* leak from our OWN env before we spawn anything. If this server was
// started from inside a Claude Code session, every terminal it launches would otherwise inherit a
// stale session identity and boot as a nested child that writes no transcript (dead lights).
for (const k of ['CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_TMPDIR', 'AI_AGENT',
  'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN',
  'CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_CI', 'CODEX_VERSION', 'CODEX_COMPANION_SESSION_ID']) {
  delete process.env[k];
}

// ---- configuration (environment) ------------------------------------------
const HOME = process.env.HOME || os.homedir();
const SYSMON_PORT = String(process.env.SYSMON_PORT || '').trim();
const parsedPort = Number(SYSMON_PORT);
const PORT = SYSMON_PORT && Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 3000;
let boundPort = PORT;
const HOST = process.env.SYSMON_HOST || '127.0.0.1';   // loopback by default; remote access goes through a tunnel
const SAMPLE_MS = 2000;
const SLOW_MS = 5000;
const NCORES = os.cpus().length;
const CLK_TCK = numFromGetconf('CLK_TCK', 100);
const PAGE = numFromGetconf('PAGESIZE', 4096);
const IS_LINUX = process.platform === 'linux';
const auditActor = (req) => (req.socket && req.socket.remoteAddress) || 'unknown';

function numFromGetconf(key, fallback) {
  try { return Number(execFileSync('getconf', [key], { encoding: 'utf8' }).trim()) || fallback; }
  catch { return fallback; }
}
function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      resolve(err && !stdout ? '' : String(stdout || ''));
    });
  });
}
function onPath(bin) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    try { fs.accessSync(path.join(dir, bin), fs.constants.X_OK); return true; } catch {}
  }
  return false;
}

// ---- Tailscale Funnel guard --------------------------------------------------
// Funnel = the machine is reachable from the public internet. That must never carry a terminal.
// Anti-flap: a brief probe outage keeps the last verdict; sustained failure fails CLOSED. A box
// with no tailscale binary at all is permanently `clear` (nothing can Funnel-expose it).
const HAS_TAILSCALE = onPath('tailscale');
let _funnelState = HAS_TAILSCALE ? 'unknown' : 'clear';
let _funnelProbing = false, observedServe = null, observedExposure = _funnelState;
let networkReading = {installed:HAS_TAILSCALE,connected:HAS_TAILSCALE ? null : false,tsDns:null,serveConfig:null};
let _funnelMisses = 0;
const FUNNEL_MAX_MISSES = Math.max(1, Number(process.env.COMMAND_DECK_FUNNEL_MAX_MISSES) || 3);
function terminalExposedByFunnel() { return _funnelState !== 'clear'; }
async function refreshFunnel() {
  if (!HAS_TAILSCALE || _funnelProbing) return;
  _funnelProbing = true;
  try {
    if (typeof firstRun?.observeNetwork === 'function') {
      networkReading = await firstRun.observeNetwork();
      observedExposure = _funnelState = networkReading.exposure;
      observedServe = networkReading.serveConfig;
      return;
    }
    const { ok, stdout } = await funnelProbe.readServeConfig();
    try { observedServe = ok ? JSON.parse(stdout) : null; } catch { observedServe = null; }
    const v = classifyServeConfig(ok ? stdout : null); observedExposure = v;
    const next = funnelStateAfter(_funnelState, _funnelMisses, v, FUNNEL_MAX_MISSES);
    _funnelState = next.state; _funnelMisses = next.misses;
  } catch { observedExposure = 'unknown'; observedServe = null; } finally { _funnelProbing = false; }
}

// ---- Tailscale identity (for the host allowlist + Connect panel) --------------
let _tsIp = null, _tsDns = null, _tsProbeAt = 0;
const _tsBootAt = Date.now();
function tailscaleIp() { return _tsIp || process.env.COMMAND_DECK_TSIP || ''; }
function tailscaleDnsName() { return _tsDns || ''; }
async function refreshTailscale() {
  if (!HAS_TAILSCALE || (_tsIp && _tsDns)) return;
  const now = Date.now();
  if (!probeDue({ now, lastProbeAt: _tsProbeAt, bootAt: _tsBootAt })) return;
  _tsProbeAt = now;
  if (!_tsIp) {
    const out = await run('tailscale', ['ip', '-4'], 3000);
    const ip = String(out || '').trim().split('\n')[0];
    if (ip) _tsIp = ip;
  }
  if (!_tsDns) {
    try {
      const out = await run('tailscale', ['status', '--json'], 3000);
      const j = JSON.parse(out);
      const dns = j && j.Self && String(j.Self.DNSName || '').replace(/\.$/, '').toLowerCase().trim();
      if (dns) _tsDns = dns;
    } catch {}
  }
}

// ---- host vitals ---------------------------------------------------------------
// Linux reads /proc directly; elsewhere the samplers return null and the page shows "—".
function readCpuRaw() {
  const lines = fs.readFileSync('/proc/stat', 'utf8').split('\n').filter((l) => l.startsWith('cpu'));
  const parse = (l) => {
    const n = l.trim().split(/\s+/).slice(1).map(Number);
    const idle = (n[3] || 0) + (n[4] || 0);
    let total = 0;
    for (let i = 0; i < 8; i++) total += n[i] || 0;
    return { idle, total };
  };
  return { agg: parse(lines[0]), cores: lines.slice(1).map(parse) };
}
let prevCpu = null;
function cpuDelta() {
  if (!IS_LINUX) return null;
  try {
    const cur = readCpuRaw();
    const prev = prevCpu || cur;
    const pct = (p, c) => { const dt = c.total - p.total, di = c.idle - p.idle; return dt > 0 ? clamp((1 - di / dt) * 100) : 0; };
    const out = { overall: pct(prev.agg, cur.agg), cores: cur.cores.map((c, i) => pct(prev.cores[i] || c, c)) };
    prevCpu = cur;
    return out;
  } catch { return null; }
}
function readMem() {
  if (IS_LINUX) {
    try {
      const m = {};
      fs.readFileSync('/proc/meminfo', 'utf8').split('\n').forEach((l) => { const x = l.match(/^(\w+):\s+(\d+)/); if (x) m[x[1]] = Number(x[2]) * 1024; });
      const total = m.MemTotal || 0;
      const avail = m.MemAvailable != null ? m.MemAvailable : (m.MemFree || 0) + (m.Cached || 0) + (m.Buffers || 0);
      return { total, avail, used: total - avail, free: m.MemFree || 0, swapTotal: m.SwapTotal || 0, swapUsed: (m.SwapTotal || 0) - (m.SwapFree || 0) };
    } catch {}
  }
  const total = os.totalmem(), free = os.freemem();
  return { total, avail: free, used: total - free, free, swapTotal: 0, swapUsed: 0 };
}
// Per-process scan: only what the terminal rail needs (per-pane resource subtree).
let prevProc = new Map();
let lastProcTree = null;   // { at, byPid, children }
function scanProcs() {
  if (!IS_LINUX) return;
  const now = Date.now();
  let pids;
  try { pids = fs.readdirSync('/proc').filter((f) => /^\d+$/.test(f)); } catch { return; }
  const next = new Map();
  const byPid = new Map();
  for (const pid of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const rp = stat.lastIndexOf(')');
      const comm = stat.slice(stat.indexOf('(') + 1, rp);
      const r = stat.slice(rp + 2).split(' ');
      const jiffies = (Number(r[11]) || 0) + (Number(r[12]) || 0);
      let memBytes = 0;
      try { memBytes = (Number(fs.readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) || 0) * PAGE; } catch {}
      const prev = prevProc.get(pid);
      let cpu = 0;
      if (prev) { const dt = (now - prev.t) / 1000; if (dt > 0) cpu = clamp((((jiffies - prev.jiffies) / CLK_TCK) / dt) * 100 / NCORES); }
      next.set(pid, { jiffies, t: now });
      byPid.set(Number(pid), { cpu, memBytes, comm, ppid: Number(r[1]) || 0 });
    } catch { /* process vanished */ }
  }
  prevProc = next;
  lastProcTree = { at: now, byPid, children: metrics.buildChildrenIndex(byPid) };
}
async function getGpu() {
  const out = await run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit', '--format=csv,noheader,nounits'], 3000);
  if (!out.trim()) return null;
  const c = out.trim().split('\n')[0].split(',').map((s) => s.trim());
  const num = (v) => (/^-?[\d.]+$/.test(v) ? Number(v) : null);
  return { name: c[0], util: num(c[1]), memUsed: num(c[2]), memTotal: num(c[3]), temp: num(c[4]), powerDraw: num(c[5]), powerLimit: num(c[6]) };
}
const OLLAMA_URL = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
async function getOllama() {
  try {
    const r = await fetch(`${OLLAMA_URL}/api/ps`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return { models: [], total: 0 };
    return metrics.parseOllamaPs(await r.json(), readMem().total);
  } catch { return { models: [], total: 0 }; }
}
// Read the last `lines` lines of a (possibly huge) file by reading only the trailing `maxBytes`.
function readTail(file, lines = 25, maxBytes = 16384) {
  return new Promise((resolve) => {
    fs.open(file, 'r', (err, fd) => {
      if (err) return resolve('');
      fs.fstat(fd, (e2, st) => {
        if (e2) { fs.close(fd, () => {}); return resolve(''); }
        const start = Math.max(0, st.size - maxBytes);
        const len = st.size - start;
        if (len <= 0) { fs.close(fd, () => {}); return resolve(''); }
        const buf = Buffer.alloc(len);
        fs.read(fd, buf, 0, len, start, (e3, bytes) => {
          fs.close(fd, () => {});
          resolve(e3 ? '' : metrics.tailLines(buf.subarray(0, bytes).toString('utf8'), lines));
        });
      });
    });
  });
}
function clamp(n) { return Math.max(0, Math.min(100, n)); }
function round1(n) { return Math.round(n * 10) / 10; }

// ---- per-session lights (one transcript walk per tick) + idle-tab reaper ------------
const lightsCollector = require('./lib/lights').createLightsCollector({
  statFile: (f) => fs.statSync(f),
  readTail,
  transcriptPath: terminal.transcriptPath,
  resolveCodexRollout(uuid) {
    const rollout = resolveCodexRollout(uuid);
    if (!rollout) publicMount?.data.missingRollout(uuid);
    return rollout;
  },
  analyzeTranscript(text) {
    const observed = analyzeTranscript(text);
    publicMount?.data.observeQuestion(text,observed);
    return observed;
  },
  analyzeCodexRollout,
  loadCodexTelemetry(session, text, options) {
    publicMount?.data.goal(session, text);
    return loadCodexTelemetry(session, text, options);
  },
  codexJournalStatKey,
  backfillCodexUuid: (s, all) => terminal.backfillCodexUuid(s, all),
  taskFor: taskResolver.taskFor,
  contextWindowFor,
  warn: (m) => console.warn(m),
});
const IDLE_TMUX_FORMAT = '#{session_name}\t#{session_activity}\t#{session_created}\t#{pane_current_command}';
const idleCloser = idleclose.createIdleCloser({
  listSessions: () => terminal.listSessions(),
  readRegistry: () => registry.readAll(),
  tmuxActivity: async () => {
    const out = await run(terminal.TMUX_BIN, terminal.tmuxArgs(['list-sessions', '-F', IDLE_TMUX_FORMAT]), 5000);
    const map = {};
    for (const line of String(out || '').split('\n')) {
      const [id, activity, created, paneCmd] = line.split('\t');
      if (!id) continue;
      map[id] = { activity: Number(activity) * 1000 || null, created: Number(created) * 1000 || null, paneCmd: (paneCmd || '').trim() || null };
    }
    return map;
  },
  readTail: (f, bytes) => readTail(f, 400, bytes),
  transcriptFor: (s) => {
    if (s.shell) return null;
    if (s.codex) { const r = s.codexUuid ? resolveCodexRollout(s.codexUuid) : null; return r && r.path ? r.path : null; }
    return terminal.transcriptPath(s.cwd, s.uuid);
  },
  killSession: (id) => terminal.killSession(id),
  audit: (e) => audit.appendEntry(e),
});

// ---- project directories offered by the "New session" picker -------------------
// $HOME, the direct children of a few conventional code folders, plus SCHEME_PROJECT_DIRS
// (colon-separated absolute paths). Only directories that exist are listed.
async function listProjects() {
  const out = new Set([HOME]);
  const roots = ['projects', 'src', 'code', 'dev', 'repos', 'work'].map((d) => path.join(HOME, d));
  for (const sub of roots) {
    try { for (const d of fs.readdirSync(sub, { withFileTypes: true })) if (d.isDirectory() && !d.name.startsWith('.')) out.add(path.join(sub, d.name)); } catch {}
  }
  for (const p of String(process.env.SCHEME_PROJECT_DIRS || '').split(':')) {
    const abs = p.trim();
    if (!abs || !path.isAbsolute(abs)) continue;
    try { if (fs.statSync(abs).isDirectory()) out.add(abs); } catch {}
  }
  return [...out].sort();
}
function parseGitStatus(out) {
  // -z leaves paths unquoted; --no-renames keeps one path per NUL-delimited record.
  return String(out || '').split('\0').filter(Boolean).slice(0, 400).map((l) => ({ xy: l.slice(0, 2), path: l.slice(3) }));
}

// ---- shared scratchpad (rail "Notes") ------------------------------------------
const NOTES_FILE = process.env.COMMAND_DECK_NOTES || path.join(HOME, '.claude', 'command-deck', 'notes.md');
const NOTES_MAX = 256 * 1024;
async function readNotes() {
  try {
    const [st, text] = await Promise.all([fs.promises.stat(NOTES_FILE), fs.promises.readFile(NOTES_FILE, 'utf8')]);
    return { ok: true, text, savedAt: Math.round(st.mtimeMs) };
  } catch { return { ok: true, text: '', savedAt: 0 }; }
}
async function saveNotes(text) {
  if (text.length > NOTES_MAX) return { ok: false, error: 'notes too large (256KB cap)' };
  try { await atomicWriteFile(NOTES_FILE, text); return { ok: true, savedAt: Date.now() }; }
  catch (e) { return { ok: false, error: e.message }; }
}

// ---- Connect panel: how to reach this machine from another one ------------------
const SSH_USER = (os.userInfo && os.userInfo().username) || process.env.USER || 'user';
function isTailscaleIpv4(ip) {
  const p = String(ip || '').split('.').map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) && p[0] === 100 && p[1] >= 64 && p[1] <= 127;
}
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a && a.family === 'IPv4' && !a.internal && !isTailscaleIpv4(a.address)) return a.address;
  }
  return '';
}
function forwardCommand(host, windows = false) {
  const options = ['ssh', '-N', '-o ExitOnForwardFailure=yes', '-o ServerAliveInterval=30', '-o ServerAliveCountMax=3',
    '-L 127.0.0.1:' + boundPort + ':127.0.0.1:' + boundPort];
  if (windows) options.push('-o PermitLocalCommand=yes',
    '"-oLocalCommand=cmd.exe /d /c start http://127.0.0.1:' + boundPort + '/"');
  return options.join(' ') + ' ' + SSH_USER + '@' + host;
}
function buildConnectInfo() {
  const tsIp = tailscaleIp(), tsDns = tailscaleDnsName(), lan = lanIp();
  const sshHost = tsIp || lan || os.hostname();
  return {
    ok: true,
    host: os.hostname(),
    home: HOME,
    port: boundPort,
    sshUser: SSH_USER,
    tailscaleIp: tsIp || null,
    tailscaleDns: tsDns || null,
    lanIp: lan || null,
    urls: {
      tailscaleDns: tsDns ? `https://${tsDns}` : null,
      localhost: `http://localhost:${boundPort}`,
    },
    commands: {
      sshTunnel: forwardCommand(sshHost),
      tailscaleServe: `tailscale serve --bg --https=443 http://127.0.0.1:${boundPort}`,
    },
  };
}
function genConnectBat() {
  const host = tailscaleIp() || lanIp() || os.hostname();
  return [
    '@echo off',
    'REM ====================================================================',
    'REM  Scheme connector. Opens an SSH tunnel to the machine running Scheme',
    `REM  (${host}) and launches Scheme in your browser.`,
    'REM  Use your existing SSH connection. Keep this window open while using Scheme.',
    'REM  The browser opens after SSH authenticates and establishes the loopback forward.',
    'title Scheme connector',
    forwardCommand(host, true),
    'if errorlevel 1 pause',
  ].join('\r\n') + '\r\n';
}

// ---- open-URL relay --------------------------------------------------------------
// An agent inside a session calls xdg-open; lib/terminal's shim POSTs the URL here and the page
// shows a click-to-open toast, so links open on YOUR device instead of the host's desktop.
const OPENURL_TTL = 90e3;
let pendingOpen = [];

// ---- tick: vitals + lights → SSE ---------------------------------------------------
let lastPayload = {};
let busy = false, slowBusy = false, _slowN = 0, _lightsTimed = false, _idleSwept = false;
let gpuCache = null, ollamaCache = { models: [], total: 0 };
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const cpu = cpuDelta();
    const mem = readMem();
    scanProcs();
    // Assemble the whole frame first, publish it once: a reader that arrives mid-tick (the SSE
    // handler's initial frame, /api/stats) must never see vitals without the session fields.
    const next = {
      ts: Date.now(), host: os.hostname(), uptime: os.uptime(), nCores: NCORES, load: os.loadavg(),
      cpu, mem, gpu: gpuCache, ollama: ollamaCache,
      openUrls: (pendingOpen = pendingOpen.filter((o) => Date.now() - o.ts < OPENURL_TTL)).map((o) => ({ id: o.id, url: o.url })),
    };
    publicMount?.data.observeHost(next);
    try {
      const sessions = await terminal.listSessions();
      const t0 = Date.now();
      const { termLights, attention, pendingById } = await lightsCollector.collect(sessions);
      publicMount?.data.observeSessions(sessions,termLights,pendingById,next.ts);
      if (!_lightsTimed) { _lightsTimed = true; console.log(`[scheme] lights walk: ${Date.now() - t0}ms over ${sessions.length} sessions`); }
      next.termLights = termLights;
      next.termAttention = attention;
    } catch { publicMount?.data.observeSessions(null,null,null,next.ts); }
    lastPayload = next;
    broadcast(lastPayload);
  } catch (e) {
    publicMount?.data.observeHost({ ts:Date.now() });
    console.error('[scheme] tick error:', e.message);
  } finally { busy = false; }
}
async function slowTick() {
  if (slowBusy) return;
  slowBusy = true; _slowN++;
  try {
    const [gpu, ollama] = await Promise.all([getGpu(), getOllama()]);
    gpuCache = gpu; ollamaCache = ollama; publicMount?.data.observeGpu(gpu,Date.now());
    if (publicMount) publicMount.data.observeUsage(await accountUsage.get());
    await refreshTailscale();
    await refreshFunnel();
    // Idle-tab sweep every 120 slow ticks (10 min); the first lands 10 min after boot.
    if (_slowN % 120 === 0) {
      try {
        const r = await idleCloser.sweep(lastPayload.termLights);
        if (!_idleSwept) {
          _idleSwept = true;
          console.log(`[scheme] idle-close: threshold ${idleclose.thresholdMs(process.env) / idleclose.HOUR_MS}h, swept ${r.scanned} sessions, closed ${r.closed.length}${r.skipped ? ` (skipped: ${r.skipped})` : ''}`);
        }
      } catch (e) { console.error('[scheme] idle-close sweep failed:', e && e.message || e); }
    }
  } catch (e) {
    console.error('[scheme] slow tick failed:', e && e.message || e);
  } finally { slowBusy = false; }
}

// ---- HTTP + SSE --------------------------------------------------------------------
const clients = new Map();
const MAX_SSE_BUFFER = 512 * 1024;
const MAX_WS_BUFFER = 1024 * 1024;
const MAX_WS_INBOUND = 1024 * 1024;
let lastBroadcast = 0;
function publicSafePayload(p) {
  return p.hb ? { hb:p.hb } : { ts:p.ts };
}
function broadcast(payload) {
  lastBroadcast = Date.now();
  const privateFrame = `data: ${JSON.stringify(payload)}\n\n`;
  const generalFrame = `data: ${JSON.stringify(publicSafePayload(payload))}\n\n`;
  for (const [res, reader] of clients) {
    const privateNow = admittedPublic(reader.req);
    if (reader.privateAtOpen && !privateNow) { clients.delete(res); res.end(); continue; }
    const data = reader.privateAtOpen && privateNow ? privateFrame : generalFrame;
    const result = boundedWrite(res, data, MAX_SSE_BUFFER);
    if (!result.ok) { clients.delete(res); try { res.end(); } catch {} }
  }
}
const PUBLIC = path.join(__dirname, 'public');
const INDEX = path.join(PUBLIC, 'index.html');
function sendJson(res, code, obj) {
  if (res.writableEnded || res.destroyed) return;
  try { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); } catch {}
}
function dashboardHosts() {
  const addrs = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a && a.address && !a.internal) addrs.push(a.address);
  return dashboardHostSet({ port: boundPort, addrs, tsIp: tailscaleIp(), tsDns: tailscaleDnsName(), extra: process.env.COMMAND_DECK_ALLOWED_HOSTS || '' });
}
function terminalHosts() { return terminalHostSet({ port: boundPort, tsDns: tailscaleDnsName() }); }
const { guardedControlBody } = createControlGate({ sendJson, dashboardHosts });
function serveVendor(req, res) {
  const name = path.basename(req.url.split('?')[0]);   // basename → no path traversal
  const p = path.join(PUBLIC, 'vendor', name);
  fs.readFile(p, (err, b) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const type = name.endsWith('.css') ? 'text/css' : 'application/javascript';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'max-age=3600' });
    res.end(b);
  });
}

// The optional interface uses the release's existing listener, read gates and sampler.
let firstRun, publicMount, questionFor;
try { firstRun = require('./lib/public-next/provider'); } catch {}
function publicInputs() {
  function installed(file) {
    if (!file) return false;
    if (!file.includes('/')) return onPath(file);
    try { fs.accessSync(file,fs.constants.X_OK); return true; } catch { return false; }
  }
  const shell = installed(process.env.SHELL || '/bin/sh') && onPath('tmux') && onPath('script');
  const runtimes = {shell:{installed:shell,configured:shell,reason:shell ? null : 'Shell prerequisites are missing.'}};
  const programs = {claude:terminal.CLAUDE_BIN,codex:terminal.codexBin(),local:process.env.COMMAND_DECK_CLAUDE_LOCAL};
  for (const [name,bin] of Object.entries(programs)) {
    const present = installed(bin);
    runtimes[name] = {installed:present,configured:present ? null : false,
      reason:present ? 'Open Terminal to check this program.' : 'The selected program is not installed.'};
  }
  const roster = publicMount?.data.snapshot().sessions;
  const liveCount = ['fresh','empty'].includes(roster?.state) ? roster.value.length : null;
  return {...networkReading,port:boundPort,boundPort,liveCount,exposure:observedExposure,
    serveConfig:observedServe,tsDns:networkReading.tsDns || tailscaleDnsName(),runtimes};
}
async function launchCapabilities(options = {}, deliberate = false) {
  const input = {...publicInputs(),...options,memory:require('./lib/public-next/resources').memoryEvidence()};
  if (deliberate) {
    input.liveCount = (await terminal.listSessions()).length;
    if (typeof firstRun.runtimeBinary === 'function') delete input.runtimes;
  }
  return await firstRun.readCapabilities(input);
}
async function readPublicQuestion(s) {
  if (!questionFor || !s?.uuid || s.shell || s.local || s.codex) return null;
  const file = terminal.transcriptPath(s.cwd,s.uuid);
  if (!file) return null;
  const text = await readTail(file,400,262144);
  return questionFor(s,text,analyzeTranscript(text));
}
function admittedPublic(req) {
  return observedExposure === 'clear' && !terminalExposedByFunnel() && isLoopback(req) && sameSiteKnownHost(req.headers,terminalHosts(),{requireOrigin:req.method === 'POST'});
}
try {
  const entry = require('./lib/public-next/mount');
  if (!firstRun || typeof firstRun.readCapabilities !== 'function' || typeof firstRun.connectInfo !== 'function') throw Error('Provider unavailable');
  fs.accessSync(path.join(PUBLIC,'next','index.html'),fs.constants.R_OK);
  questionFor = entry.questionFor;
  publicMount = entry.createMount({ root:__dirname, firstRun, observations:publicInputs, readCapabilities:launchCapabilities,
    lookup:async id=>(await terminal.listSessions()).find(s=>s.id === id), readQuestion:readPublicQuestion,
    tmux:args=>new Promise(resolve=>execFile(terminal.TMUX_BIN,terminal.tmuxArgs(args),{timeout:4000},(err,stdout)=>resolve({ok:!err,stdout:String(stdout || '')}))),
    privateRequest:admittedPublic, control:guardedControlBody,json:sendJson,version:require('./package.json').version });
} catch (e) { console.warn('[scheme] optional interface unavailable:', e.message); }

const server = http.createServer(async (req, res) => {
  try {
    if (!sameSiteKnownHost(req.headers, dashboardHosts())) return sendJson(res, 403, { ok: false, error: 'untrusted dashboard host' });
    const route = req.url.split('?')[0];
    const funnelPublicRoute = route === '/classic' || route === '/' || route === '/index.html' || route === '/manifest.json' || route === '/icon.svg'
      || route === '/icon-alert.svg' || route === '/favicon.ico' || route.startsWith('/vendor/') || route === '/events' || route === '/api/stats';
    if ((observedExposure !== 'clear' || terminalExposedByFunnel()) && !funnelPublicRoute) return sendJson(res, 503, { ok: false, error: observedExposure === 'funnel' ? 'public Funnel exposure is blocked' : 'Private exposure could not be verified.' });

    if (route === '/' && publicMount?.preferNext(req)) {
      res.writeHead(302, { Location:'/next/now' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''), 'Cache-Control':'no-store', Vary:'Cookie' });
      return res.end();
    }
    if (route === '/next' || route.startsWith('/next/') || route.startsWith('/api/next/')) {
      if (!admittedPublic(req)) return sendJson(res,403,{ok:false,error:'Private access is required.'});
      if (!publicMount) { res.writeHead(503,{'Content-Type':'text/html','Cache-Control':'no-store'}); return res.end('<a href="/classic">Open the previous interface</a>'); }
      return await publicMount.handle(req,res,route);
    }
    if (route === '/' || route === '/index.html' || route === '/classic') {
      fs.readFile(INDEX, (err, buf) => {
        if (err) { res.writeHead(500); return res.end('index.html missing'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        const link = publicMount && admittedPublic(req) ? '<a href="/next/now">Try the new interface</a>' : '';
        // The pinned classic page includes optional network fonts. Both public entries work offline.
        const html = buf.toString().replace(/<link\b[^>]*https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>/gi,'');
        res.end(link ? html.replace(/<nav\b/i,link+'<nav') : html);
      });
    } else if (route === '/manifest.json' || route === '/icon.svg' || route === '/icon-alert.svg' || route === '/favicon.ico') {
      const name = route === '/favicon.ico' ? 'icon.svg' : route.slice(1);
      fs.readFile(path.join(PUBLIC, name), (err, b) => {
        if (err) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': name === 'manifest.json' ? 'application/manifest+json' : 'image/svg+xml', 'Cache-Control': 'max-age=3600' });
        res.end(b);
      });
    } else if (route.startsWith('/vendor/')) {
      serveVendor(req, res);
    } else if (route === '/connect.bat') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="scheme-connect.bat"', 'Cache-Control': 'no-store' });
      res.end(genConnectBat());
    } else if (req.method === 'GET' && route === '/api/connect-info') {
      if (!admittedPublic(req) || !firstRun) return sendJson(res,503,{ok:false,error:'Connection check unavailable.'});
      const observation = await firstRun.connectInfo(publicInputs());
      if (!admittedPublic(req)) return sendJson(res,403,{ok:false});
      const info = buildConnectInfo();
      return sendJson(res,200,{...info,...observation,urls:{...info.urls,...observation.urls},commands:{...info.commands,...observation.commands}});
    } else if (route === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      if (lastPayload.ts) res.write(`data: ${JSON.stringify(admittedPublic(req) ? lastPayload : publicSafePayload(lastPayload))}\n\n`);
      clients.set(res,{req,privateAtOpen:admittedPublic(req)});
      req.on('close', () => clients.delete(res));
    } else if (route === '/api/stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(admittedPublic(req) ? lastPayload : publicSafePayload(lastPayload)));
    } else if (route === '/api/audit') {
      let limit = 200;
      try { limit = Math.min(1000, Math.max(1, parseInt(new URL(req.url, 'http://x').searchParams.get('limit') || '200', 10) || 200)); } catch {}
      return sendJson(res, 200, { ok: true, ts: Date.now(), entries: await audit.readRecentAsync(limit) });
    } else if (req.method === 'POST' && route === '/api/openurl') {
      const g = await guardedControlBody(req, res, 'openurl'); if (!g.ok) return;
      let url = ''; try { url = new URLSearchParams(g.payload.raw).get('url') || ''; } catch {}
      if (!/^https?:\/\//i.test(url)) return sendJson(res, 400, { ok: false, error: 'only http(s) urls' });
      pendingOpen = pendingOpen.filter((o) => Date.now() - o.ts < OPENURL_TTL).slice(-9);
      pendingOpen.push({ id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), url: url.slice(0, 2048), ts: Date.now() });
      return sendJson(res, 200, { ok: true });
    } else if (req.method === 'POST' && route === '/api/openurl/ack') {
      const g = await guardedControlBody(req, res, 'openurlAck'); if (!g.ok) return;
      const id = (g.payload != null && g.payload.id) || '';
      pendingOpen = pendingOpen.filter((o) => o.id !== id);
      return sendJson(res, 200, { ok: true });
    } else if (route === '/api/claude-toggles') {
      // Claude runtime switches: GET = derived booleans only (settings.json is never echoed);
      // POST flips one switch through the loopback + same-origin gate. New Claude sessions only.
      const capabilities = firstRun && admittedPublic(req) ? await launchCapabilities({only:['claude']},true) : null;
      if (!admittedPublic(req) || capabilities?.runtimes?.claude?.available !== true) return sendJson(res,404,{ok:false,error:'Claude is unavailable.'});
      if (req.method === 'GET') return sendJson(res, 200, claudeToggles.readState());
      if (req.method === 'POST') {
        const g = await guardedControlBody(req, res, 'dashboardControl'); if (!g.ok) return;
        const name = String(g.payload.name || '');
        const r = await claudeToggles.setToggle(name, !!g.payload.on);
        audit.appendEntry({ actor: auditActor(req), action: `claude:${name}:${g.payload.on ? 'on' : 'off'}`, target: 'claude-config', detail: r.ok ? (r.warnings || []).join('; ') : (r.error || ''), ok: !!r.ok });
        return sendJson(res, r.ok ? 200 : (r.status || 400), r);
      }
      return sendJson(res, 405, { ok: false, error: 'method not allowed' });
    } else if (route.startsWith('/api/term/')) {
      // Terminal control plane — LOOPBACK SOCKETS ONLY (it spawns agents = code execution as you).
      if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'terminal is loopback-only — connect via the SSH tunnel or tailscale serve' });
      // Loopback alone is not enough: a page you open elsewhere could drive 127.0.0.1 from your
      // browser. Pin Host, reject cross-origin, and REQUIRE a same-origin Origin on every POST.
      if (!sameSiteKnownHost(req.headers, terminalHosts(), { requireOrigin: req.method === 'POST' })) return sendJson(res, 403, { ok: false, error: 'cross-origin, rebinding, or origin-less state-changing request blocked' });
      if (req.method === 'GET' && route === '/api/term/sessions') return sendJson(res, 200, { ok: true, sessions: await terminal.listSessions() });
      if (req.method === 'GET' && route === '/api/term/capabilities') {
        if (!firstRun || !admittedPublic(req)) return sendJson(res,503,{ok:false,error:'Launch checks unavailable.'});
        const reading = await launchCapabilities({},true);
        return admittedPublic(req) && reading.exposure === 'clear' ? sendJson(res,200,reading) : sendJson(res,503,{ok:false});
      }
      if (route === '/api/term/autoclose' && firstRun?.protection) {
        if (!admittedPublic(req) || !['GET','POST'].includes(req.method)) return sendJson(res,403,{ok:false});
        const g = req.method === 'POST' ? await guardedControlBody(req,res,'termBody') : null;
        if (g && !g.ok) return;
        const id = g ? g.payload.id : new URL(req.url,'http://localhost').searchParams.get('id');
        const session = (await terminal.listSessions()).find(tab=>tab.id === id);
        if (!admittedPublic(req)) return sendJson(res,403,{ok:false});
        if (!session) return sendJson(res,404,{ok:false,error:'Tab unavailable.'});
        const result = g ? firstRun.protection.setAutoClose(session,g.payload.on) : firstRun.protection.readAutoClose(session);
        return sendJson(res,result.ok ? 200 : 409,result);
      }
      if (req.method === 'GET' && route === '/api/term/projects') return sendJson(res, 200, { ok: true, projects: await listProjects() });
      if (req.method === 'GET' && route === '/api/term/account-usage') {
        const usage = await accountUsage.get();
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(usage));
      }
      if (req.method === 'GET' && route === '/api/term/telemetry') {
        let id = '', full = false;
        try { const q = new URL(req.url, 'http://x').searchParams; id = q.get('id') || ''; full = q.get('full') === '1'; } catch {}
        const sess = (await terminal.listSessions()).find((s) => s.id === id);
        if (!sess) return sendJson(res, 404, { ok: false, error: 'unknown session' });
        let tel, started;
        if (runtimeConflict(sess)) { tel = { runtime: 'conflict' }; started = true; }
        else {
          const rt = runtimeOf(sess);
          switch (rt) {
            case 'shell': tel = { runtime: 'shell' }; started = true; break;
            case 'codex': {
              try { await terminal.backfillCodexUuid(sess, await terminal.listSessions()); } catch {}
              const rollout = sess.codexUuid && sess.codexIdentityVerified !== false ? resolveCodexRollout(sess.codexUuid) : null;
              const ctext = rollout ? await readTail(rollout.path, full ? 40000 : 4000, (full ? 8 : 1) * 1024 * 1024) : '';
              tel = sess.codexIdentityVerified === false ? analyzeCodexRollout('') : loadCodexTelemetry(sess, ctext, rollout ? { rollout } : {});
              tel.runtime = 'codex'; started = !!ctext;
              tel.task = await taskResolver.taskFor(sess, 'codex', rollout?.path);
              break;
            }
            case 'local': tel = {runtime:'local'}; break;
            case 'claude': {
              const file = terminal.transcriptPath(sess.cwd, sess.uuid);
              const text = file ? await readTail(file, full ? 40000 : 4000, (full ? 8 : 1) * 1024 * 1024) : '';
              tel = analyzeTranscript(text); tel.runtime = rt; tel.contextWindow = contextWindowFor(tel.model); started = !!text;
              tel.task = await taskResolver.taskFor(sess, rt, file);
              break;
            }
            default: return sendJson(res, 500, { ok: false, error: 'unknown runtime' });
          }
        }
        tel.git = gitStatus.get(sess.cwd);
        const pt = lastProcTree;
        tel.proc = (pt && Date.now() - pt.at < 10000 && sess.panePid) ? metrics.subtreeStats(pt.byPid, pt.children, sess.panePid) : null;
        if (tel.proc) tel.proc.cpu = round1(tel.proc.cpu);
        return sendJson(res, 200, { ok: true, id, name: sess.name, cwd: sess.cwd, ...(tel.runtime === 'local' ? {} : {started}), telemetry: tel });
      }
      if (req.method === 'POST' && route === '/api/term/sessions') {
        const g = await guardedControlBody(req, res, 'termBody'); if (!g.ok) return;
        const p = g.payload;
        if (!firstRun) return sendJson(res,503,{ok:false,error:'Launch checks unavailable.'});
        const requested = p.shell ? 'shell' : p.local ? 'local' : p.codex ? 'codex' : 'claude';
        const cap = await launchCapabilities({only:[requested],localModel:p.localModel,codexModel:p.codexModel},true);
        const choice = cap?.runtimes?.[requested];
        if (!admittedPublic(req)) return sendJson(res,403,{ok:false,error:'Private access is required.'});
        if (choice?.available !== true) return sendJson(res,choice?.capped || /(?:memory|session cap)/i.test(choice?.reason || '') ? 429 : 503,
          {ok:false,error:choice?.reason || 'This session cannot be opened.'});
        const created = await terminal.createSession({ label: p.label, cwd: p.cwd, cols: p.cols, rows: p.rows, prompt: p.prompt, local: !!p.local, localModel: p.localModel, codex: !!p.codex, codexModel: p.codexModel, shell: !!p.shell });
        const runtimeTag = p.local ? ' [local]' : p.codex ? ' [codex]' : p.shell ? ' [shell]' : '';
        audit.appendEntry({ actor: auditActor(req), action: 'term:create', target: String(p.label || (created && created.id) || ''), detail: String(p.cwd || '') + runtimeTag, ok: !!(created && created.ok !== false) });
        if (created?.ok && !admittedPublic(req)) return sendJson(res,403,{ok:false});
        return sendJson(res,created?.ok ? 200 : created?.status || (created?.capped ? 429 : 400),{...created,admission:{runtime:requested,memory:cap.memory}});
      }
      if (req.method === 'POST' && (route === '/api/term/kill' || route === '/api/term/rename')) {
        const g = await guardedControlBody(req, res, 'termBody'); if (!g.ok) return;
        const p = g.payload;
        const r = route === '/api/term/kill' ? await terminal.killSession(String(p.id || '')) : await terminal.renameSession(String(p.id || ''), String(p.label || ''));
        if (route === '/api/term/kill') audit.appendEntry({ actor: auditActor(req), action: 'term:kill', target: String(p.id || ''), ok: r.ok });
        return sendJson(res, r.ok ? 200 : 400, { ok: r.ok, error: r.ok ? undefined : (r.error || (r.stderr || '').trim() || 'terminal session operation failed') });
      }
      if (req.method === 'POST' && route === '/api/term/respond') {
        // Answer a session that is blocked on a question / plan approval without attaching the xterm.
        const g = await guardedControlBody(req, res, 'termBody'); if (!g.ok) return;
        if (!publicMount) return sendJson(res,503,{ok:false});
        return await publicMount.answer(req,res,g.payload);
      }
      if (route === '/api/term/notes') {
        if (firstRun?.notes) {
          if (!admittedPublic(req)) return sendJson(res,403,{ok:false});
          if (req.method === 'GET') {
            const q = new URL(req.url,'http://localhost').searchParams;
            const result = q.has('revision') ? firstRun.notes.readNoteRevision(q.get('revision')) :
              q.get('history') === '1' ? firstRun.notes.noteRevisions() : firstRun.notes.readNotes();
            return sendJson(res,result.ok ? 200 : result.status || 503,result);
          }
          if (req.method === 'POST') {
            const g = await guardedControlBody(req,res,'termNotes');
            if (!g.ok) return;
            if (!admittedPublic(req)) return sendJson(res,403,{ok:false});
            const result = firstRun.notes.saveNotes(g.payload);
            return sendJson(res,result.ok ? 200 : result.status || 400,result);
          }
        }
        if (req.method === 'GET') return sendJson(res, 200, await readNotes());
        if (req.method === 'POST') {
          const g = await guardedControlBody(req, res, 'termNotes'); if (!g.ok) return;
          const r = await saveNotes(String(g.payload.text == null ? '' : g.payload.text));
          return sendJson(res, r.ok ? 200 : 400, r);
        }
      }
      if (req.method === 'POST' && route === '/api/term/reorder') {
        const g = await guardedControlBody(req, res, 'termBody'); if (!g.ok) return;
        const r = terminal.reorder(Array.isArray(g.payload.ids) ? g.payload.ids.map(String) : []);
        return sendJson(res, r.ok ? 200 : 400, { ok: r.ok });
      }
      if (req.method === 'GET' && route === '/api/term/scrollstate') {
        let id = ''; try { id = new URL(req.url, 'http://x').searchParams.get('id') || ''; } catch {}
        return sendJson(res, 200, await terminal.scrollState(id));
      }
      if (req.method === 'GET' && route === '/api/term/dump') {
        let id = '', lines = null;
        try { const q = new URL(req.url, 'http://x').searchParams; id = q.get('id') || ''; lines = q.get('lines'); } catch {}
        const result = await terminal.captureScrollback(id, lines === null ? {} : { lines });
        return sendJson(res, result.ok ? 200 : 400, result);
      }
      if (req.method === 'POST' && route === '/api/term/scroll') {
        const g = await guardedControlBody(req, res, 'termBody'); if (!g.ok) return;
        const r = await terminal.scrollOp(String(g.payload.id || ''), String(g.payload.op || ''), g.payload.n);
        return sendJson(res, r.ok ? 200 : 400, { ok: r.ok });
      }
      if (req.method === 'GET' && (route === '/api/term/fs' || route === '/api/term/find' || route === '/api/term/git')) {
        let q; try { q = new URL(req.url, 'http://x').searchParams; } catch { q = new URLSearchParams(); }
        const id = q.get('id') || '';
        const sess = (await terminal.listSessions()).find((s) => s.id === id);
        if (!sess) return sendJson(res, 404, { ok: false, error: 'unknown session' });
        if (!(await terminal.hasSession(sess.id))) return sendJson(res, 404, { ok: false, error: 'unknown session' });
        if (route === '/api/term/fs') { const r = fsjail.listDir(sess.cwd, q.get('rel') || ''); return sendJson(res, r.ok ? 200 : 400, r); }
        if (route === '/api/term/find') return sendJson(res, 200, { ok: true, matches: fsjail.findFiles(sess.cwd, q.get('q') || '') });
        // git: FIXED argv, cwd-jailed, diff path validated through fsjail. Read-only.
        const cwd = sess.cwd, op = q.get('op') || 'status', rel = q.get('path') || '';
        const isRepo = (await run('git', ['-C', cwd, 'rev-parse', '--is-inside-work-tree'])).trim() === 'true';
        if (op === 'status') {
          if (!isRepo) return sendJson(res, 200, { ok: true, repo: false, files: [] });
          const prefix = (await run('git', ['-C', cwd, 'rev-parse', '--show-prefix'])).replace(/\n$/, '');
          const out = await run('git', ['--no-optional-locks', '-C', cwd, 'status', '--porcelain=v1', '-z', '--no-renames', '-uall', '--', '.'], 4000);
          const files = parseGitStatus(out).filter((f) => f.path.startsWith(prefix))
            .map((f) => ({ ...f, path: f.path.slice(prefix.length) }));
          return sendJson(res, 200, { ok: true, repo: true, files });
        }
        if (op === 'diff') {
          if (!isRepo) return sendJson(res, 400, { ok: false, error: 'not a git repo' });
          const abs = fsjail.jailResolve(cwd, rel);
          if (!abs) return sendJson(res, 400, { ok: false, error: 'path escapes the session directory' });
          let out = await run('git', ['-C', cwd, 'diff', '--no-color', '--', abs], 5000);
          if (!out) out = await run('git', ['-C', cwd, 'diff', '--no-color', '--staged', '--', abs], 5000);
          return sendJson(res, 200, { ok: true, path: rel, diff: String(out).slice(0, 200000) });
        }
        return sendJson(res, 400, { ok: false, error: 'bad op' });
      }
      if (req.method === 'POST' && route === '/api/term/upload') {
        const g = await guardedControlBody(req, res, 'termUpload'); if (!g.ok) return;
        const sess = (await terminal.listSessions()).find((s) => s.id === String(g.payload.id || ''));
        if (!sess) return sendJson(res, 404, { ok: false, error: 'unknown session' });
        if (!(await terminal.hasSession(sess.id))) return sendJson(res, 404, { ok: false, error: 'unknown session' });
        const r = fsjail.saveUpload(sess.cwd, g.payload.name, g.payload.data);
        return sendJson(res, r.ok ? 200 : 400, r);
      }
      return sendJson(res, 404, { ok: false, error: 'unknown terminal route' });
    } else {
      res.writeHead(404); res.end('not found');
    }
  } catch (e) {
    if (!res.headersSent && e && e.code === 'TMUX_LIST_FAILED') return sendJson(res, 503, { ok: false, error: e.message });
    console.error('[scheme] route error:', req.method, req.url, e && e.stack || e);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal error' }); else { try { res.destroy(); } catch {} }
  }
});

// ---- terminal WebSocket bridge (loopback-only) ---------------------------------------
// Hand-rolled WS (lib/wsframe) bridging the browser to a PTY-backed `tmux attach`. util-linux
// `script` supplies the PTY on Linux, BSD `script` on macOS — no native node module. Closing the
// socket only DETACHES; the session keeps running in tmux and a reload re-attaches.
server.on('upgrade', (req, socket, head) => {
  if (stopping) return socket.destroy();
  if (req.url.split('?')[0] !== '/api/term/attach') return socket.destroy();
  if (!isLoopback(req)) return socket.destroy();
  if (!admittedPublic(req)) return socket.destroy();
  if (!sameSiteKnownHost(req.headers, terminalHosts(), { requireOrigin: true })) return socket.destroy();
  let id = '';
  try { id = new URL(req.url, 'http://x').searchParams.get('id') || ''; } catch {}
  const key = req.headers['sec-websocket-key'];
  if (!terminal.isSafeId(id) || !key) return socket.destroy();
  terminal.tuneSocket(socket);
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);
  bridgeSession(socket, id, head, () => admittedPublic(req), terminalBridges);
});
function ptyArgs(cmd) {
  // util-linux: script -q -f -c "<cmd>" /dev/null ; BSD (macOS): script -q /dev/null <cmd...>
  return process.platform === 'darwin' ? ['-q', '/dev/null', 'sh', '-c', cmd] : ['-q', '-f', '-c', cmd, '/dev/null'];
}
// An open script(1) bridge must detach before its input pipe closes. EOF on a
// live bridge can reach an interactive shell as Ctrl-D and end the tmux session.
const terminalBridges = new Set();
let stopping = false;
function stopWeb() {
  if (stopping) return;
  stopping = true;
  server.close();
  const bridges = [...terminalBridges];
  for (const child of bridges) child.kill('SIGTERM');
  Promise.all(bridges.map(child => new Promise(resolve => child.once('close',resolve))))
    .then(() => process.exit(0));
}
process.on('SIGTERM',stopWeb);
process.on('SIGINT',stopWeb);
function bridgeSession(socket, id, head = Buffer.alloc(0), admitted = () => true, bridges) {
  const cmd = [terminal.TMUX_BIN, ...terminal.tmuxArgs(terminal.tmuxAttachArgs(id))].map(terminal.shquote).join(' ');
  const child = spawn('script', ptyArgs(cmd), { env: { ...process.env, TERM: 'xterm-256color' } });
  if (bridges) {
    bridges.add(child);
    child.once('close', () => bridges.delete(child));
  }
  const attachment = terminal.createAttachmentResizer(id, child);
  let alive = true, inputPaused = false, outputPaused = false;
  let inputTimer = null, outputTimer = null;
  let buf = Buffer.alloc(0), fragments = [], fragmentBytes = 0, fragmentOpcode = null;
  const closeAll = (reason = 1000) => {
    if (!alive) return;
    alive = false;
    clearTimeout(inputTimer); clearTimeout(outputTimer);
    child.stdin.removeListener('drain', inputDrain);
    socket.removeListener('drain', outputDrain);
    buf = Buffer.alloc(0); fragments = []; fragmentBytes = 0;
    attachment.close();
    const code = Buffer.alloc(2); code.writeUInt16BE(Number.isInteger(reason) ? reason : 1011);
    if (!socket.destroyed) {
      const deadline = setTimeout(() => socket.destroy(), 1000);
      deadline.unref?.();
      socket.once('close', () => clearTimeout(deadline));
    }
    try { if (!socket.destroyed && !socket.writableEnded) socket.write(encodeFrame(OPCODES.CLOSE, code)); } catch {}
    try { child.kill('SIGTERM'); } catch {}
    try { socket.end(); } catch {}
  };
  const stalled = () => {
    const timer = setTimeout(() => closeAll(1013), 30000);
    timer.unref?.();
    return timer;
  };
  function outputDrain() {
    if (!alive) return;
    clearTimeout(outputTimer); outputTimer = null; outputPaused = false;
    child.stdout.resume(); child.stderr.resume();
  }
  function toClient(opcode, payload) {
    if (!alive) return;
    if (!admitted()) return closeAll(1008);
    const result = boundedWrite(socket, encodeFrame(opcode, payload), MAX_WS_BUFFER);
    if (!result.ok) return closeAll(1013);
    if (!result.accepted && !outputPaused) {
      outputPaused = true;
      child.stdout.pause(); child.stderr.pause();
      socket.once('drain', outputDrain); outputTimer = stalled();
    }
  }
  function inputDrain() {
    if (!alive) return;
    clearTimeout(inputTimer); inputTimer = null; inputPaused = false;
    consume();
    if (alive && !inputPaused) socket.resume();
  }
  const pendingBytes = () => buf.length + fragmentBytes + Number(child.stdin.writableLength || 0);
  function message(payload) {
    if (!admitted()) return closeAll(1008);
    if (!isUtf8(payload)) return closeAll(1007);
    let m; try { m = JSON.parse(payload.toString('utf8')); } catch { return; }
    if (m && m.t === 'd' && typeof m.d === 'string') {
      if (pendingBytes() + Buffer.byteLength(m.d) > MAX_WS_INBOUND) return closeAll(1009);
      const result = boundedWrite(child.stdin, m.d, MAX_WS_INBOUND);
      if (!result.ok) return closeAll(1013);
      // A false write already accepted the bytes. Stop decoding, retain later frames,
      // and continue exactly once on drain instead of queueing or resending input.
      if (!result.accepted) {
        inputPaused = true; socket.pause();
        child.stdin.once('drain', inputDrain); inputTimer = stalled();
      }
    } else if (m && m.t === 'r') attachment.resize(m.c,m.r,{claim:m.claim === true}).catch(closeAll);
    else if (m?.t === 'view' && m.visible === false) attachment.release?.();
  }
  function consume() {
    while (alive && !inputPaused) {
      let f;
      try { f = decodeFrame(buf); } catch { return closeAll(1002); }
      if (!f) return;
      buf = buf.subarray(f.bytesConsumed);
      if (!f.masked || f.rsv || !Object.values(OPCODES).includes(f.opcode)) return closeAll(1002);
      if (f.opcode >= OPCODES.CLOSE) {
        if (!f.fin || f.payload.length > 125) return closeAll(1002);
        if (f.opcode === OPCODES.CLOSE) {
          if (f.payload.length === 1) return closeAll(1002);
          if (f.payload.length > 2 && !isUtf8(f.payload.subarray(2))) return closeAll(1007);
          return closeAll();
        }
        if (f.opcode === OPCODES.PING) toClient(OPCODES.PONG, f.payload);
        continue;
      }
      if (f.opcode === OPCODES.CONT) {
        if (fragmentOpcode == null) return closeAll(1002);
      } else {
        if (fragmentOpcode != null) return closeAll(1002);
        if (f.fin) { message(f.payload); continue; }
        fragmentOpcode = f.opcode;
      }
      fragmentBytes += f.payload.length; fragments.push(f.payload);
      if (pendingBytes() > MAX_WS_INBOUND || fragments.length > 4096) return closeAll(1009);
      if (f.fin) {
        const payload = Buffer.concat(fragments, fragmentBytes);
        fragments = []; fragmentBytes = 0; fragmentOpcode = null;
        message(payload);
      }
    }
  }
  function receive(chunk) {
    if (!alive) return;
    if (pendingBytes() + chunk.length > MAX_WS_INBOUND) return closeAll(1009);
    buf = Buffer.concat([buf, chunk]); consume();
  }
  child.stdout.on('data', b => toClient(OPCODES.BINARY, b));
  child.stderr.on('data', b => toClient(OPCODES.BINARY, b));
  for (const source of [child, child.stdin, child.stdout, child.stderr]) source.on('error', closeAll);
  child.on('exit', () => closeAll());
  socket.on('data', receive);
  socket.on('end', () => closeAll());
  socket.on('close', () => closeAll());
  socket.on('error', closeAll);
  if (head.length) receive(head);
}

process.on('unhandledRejection', (e) => { console.error('[scheme] unhandledRejection:', e && e.stack || e); });
process.on('uncaughtExceptionMonitor', (e, origin) => { console.error('[scheme] uncaughtException:', origin, e && e.stack || e); });

server.listen(PORT, HOST, async () => {
  boundPort = server.address().port;
  await refreshFunnel().catch(() => {});
  console.log(`scheme on http://${HOST}:${boundPort}  (${os.hostname()}, ${NCORES} cores${HAS_TAILSCALE ? ', tailscale present' : ''})`);
  // SYSMON_NO_SAMPLERS=1 (tests): one tick so /api/stats has a payload, then no loops.
  tick();
  if (process.env.SYSMON_NO_SAMPLERS !== '1') {
    slowTick();
    setInterval(tick, SAMPLE_MS);
    setInterval(slowTick, SLOW_MS);
    setInterval(() => { if (clients.size && Date.now() - lastBroadcast > 1500) broadcast({ hb: Date.now() }); }, 2000);
  }
  // Bring back saved sessions after a reboot (no-op on a normal restart — tmux still holds them).
  terminal.resumeSaved()
    .then((r) => { if (r.issued) console.log(`[scheme] revived ${r.resumed}/${r.total} idle session(s)${terminal.resumeSummary(r)}`); })
    .catch((e) => console.error('[scheme] resumeSaved failed:', e.message));
  if (process.env.SYSMON_NO_SAMPLERS !== '1' && terminal.startSelfHealWatchdog()) console.log('[scheme] self-heal watchdog armed');
});
