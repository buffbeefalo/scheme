'use strict';

// The Auto-close switch and the idle closer share a hand-editable list of tab or
// conversation ids. A missing file has a defined empty policy.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const defaultFile = () => path.join(path.dirname(require('./registry').file()), 'pinned-tabs.json');
const { createRegistryLock } = require('./registry-lock');

const lock = createRegistryLock();
const keysOf = (s) => [s && s.id, s && s.uuid, s && s.codexUuid].filter((k) => typeof k === 'string' && k);
const validTab = (s) => typeof s?.id === 'string' && /^cd[a-z0-9]+$/.test(s.id);
const versionOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unknown = (error) => ({ ok: false, state: 'unknown', pins: null, version: null, receivedAt: Date.now(), error });

function isPinned(pins, s) { return keysOf(s).some((k) => pins.includes(k)); }

function snapshot(file) {
  try {
    // Opening a pipe would block indefinitely. A dangling link is not an absent policy.
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) return unknown('The keep-open list is not a regular file.');
    const bytes = stat ? fs.readFileSync(file) : null;
    const list = bytes === null ? [] : JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!Array.isArray(list) || list.some(k => typeof k !== 'string')) {
      return unknown('The keep-open list must be an array of text identifiers.');
    }
    return { ok: true, state: 'known', pins: list,
      version: bytes === null ? 'missing' : versionOf(bytes), receivedAt: Date.now() };
  } catch { return unknown('The keep-open list could not be read.'); }
}

function underLock(file, operation) {
  let result;
  const held = lock.withLock(file, owner => { result = operation(owner); return true; });
  return held ? result : unknown('The keep-open list is busy or its lock could not be verified.');
}

function readState(file) { return underLock(file, () => snapshot(file)); }

function save(tab, on, file, owner) {
  const before = snapshot(file);
  if (!before.ok) return before;
  const keys = keysOf(tab);
  const matches = before.pins.filter(k => keys.includes(k));
  const unchanged = on ? matches.length === 0 : matches.length === 1 && matches[0] === tab.id;
  let expected = before.version;
  if (!unchanged) {
    const next = before.pins.filter(k => !keys.includes(k));
    if (!on) next.push(tab.id);
    const bytes = JSON.stringify(next, null, 2) + '\n';
    const tmp = file + '.' + owner.token + '.tmp';
    let created = false;
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      created = true;
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      // A hand edit can ignore our lock. Preserve an edit observed before the rename.
      if (snapshot(file).version !== before.version || !owner.owns()) {
        return unknown('The keep-open list changed before the choice could be saved.');
      }
      fs.renameSync(tmp, file);
      created = false;
      expected = versionOf(bytes);
    } catch { return unknown('The keep-open choice could not be saved.'); }
    finally { if (created) fs.rmSync(tmp, { force: true }); }
  }
  const observed = snapshot(file);
  if (!observed.ok || observed.version !== expected || isPinned(observed.pins, tab) === on) {
    return unknown('The saved keep-open choice could not be confirmed.');
  }
  return observed;
}

function choice(tab, state) {
  return { ok: state.ok, id: validTab(tab) ? tab.id : null, on: state.ok ? !isPinned(state.pins, tab) : null,
    version: state.version, receivedAt: state.receivedAt, ...(state.ok ? {} : { error: state.error }) };
}

function readAutoClose(tab, file = defaultFile()) {
  return choice(tab, validTab(tab) ? readState(file) : unknown('The tab identity could not be checked.'));
}

function setAutoCloseWithReceipt(tab, on, file = defaultFile()) {
  const valid = validTab(tab) && typeof on === 'boolean';
  return choice(tab, valid ? underLock(file, owner => save(tab, on, file, owner)) : unknown('Invalid tab or Auto-close value.'));
}

function readPins() {
  const state = readState(defaultFile());
  if (!state.ok) throw Error(state.error);
  return state.pins;
}
async function withAutoClose(tab, close, file = defaultFile()) {
  const result = await lock.withLockAsync(file, async owner => {
    const state = snapshot(file);
    if (!state.ok || isPinned(state.pins, tab) || !owner.owns()) return { ok: false, kept: true };
    return close();
  });
  return result || { ok: false, kept: true };
}
module.exports = { readPins, isPinned, readAutoClose, setAutoClose: setAutoCloseWithReceipt, withAutoClose };
