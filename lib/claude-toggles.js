'use strict';

const { homedir } = require('node:os');

// Settings for the next Claude Code launch. A settings file cannot attest to a running session.
// Safety: settings.json holds secrets — this module never returns file contents, only
// derived booleans/counts. Unreadable or malformed settings are never written back.
const fs = require('node:fs');
const path = require('node:path');
const { atomicWriteFile } = require('./atomicfile');
const { createRegistryLock } = require('./registry-lock');

const { runtimeBinary } = require('./public-first-run');
const TOGGLE_NAMES = ['plugins', 'hooks', 'skills'];
const settingsLock = createRegistryLock();
const settingsQueues = new Map();

function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

function readObject(file, label, valid = () => true) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error && error.code === 'ENOENT') return { ok: true, value: null, raw: null };
    return { ok: false, error: `${label} could not be read (${error && error.code || 'read error'}) — refusing to touch it` };
  }
  let value;
  try { value = JSON.parse(raw); }
  catch { return { ok: false, error: `${label} exists but is not valid JSON — refusing to touch it` }; }
  if (!isObject(value) || !valid(value)) return { ok: false, error: `${label} has an invalid structure — refusing to touch it` };
  return { ok: true, value, raw };
}

function conflict(message) { return Object.assign(new Error(message), { status: 409 }); }
function requireUnchanged(current, baseline, label) {
  if (!current.ok) throw conflict(current.error);
  if (current.raw !== baseline.raw) throw conflict(`${label} changed while the toggle was pending — refusing to replace it`);
}

async function writeObject(file, value, owner, beforeReplace) {
  await atomicWriteFile(file, JSON.stringify(value, null, 2) + '\n', {
    ...fs.promises,
    writeFile: (target, data) => fs.promises.writeFile(target, data, { mode: 0o600 }),
    async rename(from, to) {
      if (!owner.owns()) throw conflict('settings lock ownership changed — refusing to write');
      beforeReplace();
      // This detects observed drift; it is not an atomic compare-and-swap against
      // external editors that do not participate in Scheme's settings lock.
      await fs.promises.rename(from, to);
    },
  });
}

function home(opts = {}) { return opts.home || process.env.HOME || homedir(); }
function settingsPath(opts) { return path.join(home(opts), '.claude', 'settings.json'); }
// Save each plugin’s prior state so re-enabling the group preserves individual choices.
function pluginStatePath(opts) { return path.join(home(opts), '.claude', '.deck-plugin-state.json'); }
function readPluginState(opts) {
  return readObject(pluginStatePath(opts), 'saved plugin state', (value) => Object.values(value).every((on) => typeof on === 'boolean'));
}
function skillDirs(opts) {
  return [path.join(home(opts), '.claude', 'skills'), path.join(home(opts), '.agents', 'skills')];
}

// Only ENOENT means absent. Invalid JSON, invalid shapes and read errors are read-only.
function readSettings(opts) {
  return readObject(settingsPath(opts), 'settings.json', (value) =>
    !Object.hasOwn(value, 'enabledPlugins') || isObject(value.enabledPlugins));
}

async function writeSettings(settings, opts, baseline, owner) {
  await writeObject(settingsPath(opts), settings, owner, () => requireUnchanged(readSettings(opts), baseline, 'settings.json'));
}

function pluginKeys(settings) {
  return Object.keys(settings?.enabledPlugins || {});
}

function readState(opts = {}) {
  const installed = !!runtimeBinary('claude');
  if (!installed) return { ok: true, installed, toggles: {} };
  const s = readSettings(opts);
  if (!s.ok) return { ok: false, error: s.error };
  const settings = s.value || {};
  const keys = pluginKeys(settings);
  const onCount = keys.filter((k) => settings.enabledPlugins[k] !== false).length;
  const dirs = skillDirs(opts);
  const enabledDirs = dirs.filter((d) => fs.existsSync(d));
  const disabledDirs = dirs.filter((d) => fs.existsSync(d + '.disabled'));
  const setting = (on, detail, configured = on) => ({ on, configured, effective: null, detail });
  return {
    ok: true, installed,
    toggles: {
      ...(keys.length ? { plugins: setting(onCount > 0, onCount+'/'+keys.length+' enabled for the next launch', onCount && onCount !== keys.length ? 'mixed' : onCount > 0) } : {}),
      hooks: setting(settings.disableAllHooks !== true, 'Applies at the next launch'),
      ...(enabledDirs.length + disabledDirs.length ? { skills: setting(enabledDirs.length > 0,
        enabledDirs.length+' folders enabled, '+disabledDirs.length+' disabled', enabledDirs.length && disabledDirs.length ? 'mixed' : enabledDirs.length > 0) } : {}),
    },
  };
}

// Rename each skills dir to <dir>.disabled (off) or back (on). A dir whose destination
// already exists is SKIPPED with a warning — never merge or overwrite skill trees.
function flipSkillDirs(on, opts, warnings) {
  for (const dir of skillDirs(opts)) {
    const parked = dir + '.disabled';
    const [from, to] = on ? [parked, dir] : [dir, parked];
    if (!fs.existsSync(from)) continue;
    if (fs.existsSync(to)) { warnings.push(`${to} already exists — left ${from} in place`); continue; }
    fs.renameSync(from, to);
  }
}

async function setToggle(name, on, opts = {}) {
  if (!TOGGLE_NAMES.includes(name)) return { ok: false, status: 400, error: `unknown toggle "${name}"` };
  if (!runtimeBinary('claude')) return { ok: false, status: 409, error: 'Claude Code is not installed.' };
  const resolved = { ...opts, home: path.resolve(home(opts)) };
  const file = settingsPath(resolved);
  // Queue before taking the cross-process lock, so another call in this process
  // cannot block the event loop while the current owner's writes are awaiting I/O.
  const previous = settingsQueues.get(file) || Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const result = await settingsLock.withLockAsync(file, (owner) => applyToggle(name, !!on, resolved, owner));
    return result || { ok: false, status: 409, error: 'settings update could not acquire or retain its lock — try again' };
  });
  settingsQueues.set(file, pending);
  try { return await pending; }
  finally { if (settingsQueues.get(file) === pending) settingsQueues.delete(file); }
}

async function applyToggle(name, on, opts, owner) {
  const warnings = [];
  const s = readSettings(opts);
  if (!s.ok) return { ok: false, status: 409, error: s.error };
  const settings = s.value || {};
  if (name === 'plugins' && !pluginKeys(settings).length ||
      name === 'skills' && !skillDirs(opts).some(dir => fs.existsSync(dir) || fs.existsSync(dir + '.disabled'))) {
    return { ok: false, status: 409, error: 'This setting is unavailable.' };
  }

  try {
    if (name === 'plugins') {
      if (!settings.enabledPlugins) settings.enabledPlugins = {};
      const keys = pluginKeys(settings);
      const saved = readPluginState(opts);
      if (!saved.ok) return { ok: false, status: 409, error: saved.error };
      const snap = saved.value;
      let createdSnapshot = null;
      if (!on) {
        // Preserve the first snapshot across repeated OFF requests. If it cannot
        // be saved, refuse the blackout rather than lose the original choices.
        if (!snap) {
          const initial = Object.fromEntries(keys.map((key) => [key, settings.enabledPlugins[key] !== false]));
          await writeObject(pluginStatePath(opts), initial, owner, () => {
            requireUnchanged(readSettings(opts), s, 'settings.json');
            requireUnchanged(readPluginState(opts), saved, 'saved plugin state');
          });
          createdSnapshot = { raw: JSON.stringify(initial, null, 2) + '\n' };
        }
        for (const k of keys) settings.enabledPlugins[k] = false;
      } else {
        // Restore only what was parked; a key added since the blackout keeps its own value.
        // A genuinely absent snapshot retains the legacy fallback with an explicit warning.
        for (const k of keys) settings.enabledPlugins[k] = snap ? (Object.hasOwn(snap, k) ? snap[k] : settings.enabledPlugins[k] !== false) : true;
        if (!snap) warnings.push('no saved plugin state — enabled every plugin');
      }
      try {
        await writeSettings(settings, opts, s, owner);
      } catch (error) {
        if (createdSnapshot) {
          try {
            if (!owner.owns()) throw conflict('settings lock ownership changed');
            const current = readPluginState(opts);
            if (!current.ok || current.raw !== null) {
              requireUnchanged(current, createdSnapshot, 'saved plugin state');
              fs.unlinkSync(pluginStatePath(opts));
            }
          } catch (cleanup) {
            error.message += `; the unused plugin backup could not be removed (${cleanup.message})`;
          }
        }
        throw error;
      }
      // Keep recovery information until the settings replacement succeeds.
      if (on && snap) {
        try {
          if (!owner.owns()) throw conflict('settings lock ownership changed');
          requireUnchanged(readPluginState(opts), saved, 'saved plugin state');
          fs.unlinkSync(pluginStatePath(opts));
        } catch (error) {
          if (error && error.code !== 'ENOENT') warnings.push(`plugins restored but saved state could not be removed (${error && error.message})`);
        }
      }
    } else if (name === 'hooks') {
      if (on) delete settings.disableAllHooks; else settings.disableAllHooks = true;
      await writeSettings(settings, opts, s, owner);
    } else if (name === 'skills') {
      flipSkillDirs(on, opts, warnings);

    }
  } catch (e) {
    return { ok: false, status: e && e.status || 500, error: `toggle "${name}" failed: ${e && e.message}` };
  }
  const state = readState(opts);
  if (!state.ok) return { ok: false, status: 409, error: 'The saved setting could not be read back.' };
  return { ok: true, name, on: state.toggles[name]?.on ?? null, warnings, toggles: state.toggles };
}

module.exports = { readState, setToggle, TOGGLE_NAMES };
