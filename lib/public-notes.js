'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const registryLock = require('./registry-lock').createRegistryLock();

function replaceLocked(f, contents, owner) {
  const tmp = `${f}.${process.pid}.${owner.token}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeFileSync(fd, contents); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    if (!owner.owns()) return false;
    fs.renameSync(tmp, f);
    const directory = fs.openSync(path.dirname(f), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    return true;
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}

const NOTES_MAX = 256 * 1024;
const notesFile = () => process.env.COMMAND_DECK_NOTES || path.join(process.env.HOME || os.homedir(), '.claude', 'command-deck', 'notes.md');
function readNotes(f = notesFile()) {
  let fd;
  const receivedAt = Date.now();
  try {
    fd = fs.openSync(f, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd, { bigint: true });
    if (!st.isFile() || st.size > NOTES_MAX) throw new Error('invalid pad');
    const bytes = Buffer.alloc(Number(st.size));
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) throw new Error('pad changed');
      offset += n;
    }
    if (fs.fstatSync(fd, { bigint: true }).ctimeNs !== st.ctimeNs) throw new Error('pad changed');
    const revision = crypto.createHash('sha256').update([st.dev, st.ino, st.mtimeNs, st.ctimeNs].join(':')).update(bytes).digest('hex');
    return { ok: true, state: bytes.length ? 'fresh' : 'empty', text: bytes.toString('utf8'), savedAt: Number(st.mtimeNs / 1000000n), revision, receivedAt };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, state: 'empty', text: '', savedAt: null, revision: 'missing', receivedAt };
    return { ok: false, state: 'failed', error: 'The shared note could not be read.', receivedAt };
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const revisionId = /^[0-9a-f]{64}$/;
function noteRevisions(f = notesFile()) {
  const dir = f + '.revisions';
  try {
    if (!fs.lstatSync(dir).isDirectory()) throw Error();
    const revisions = fs.readdirSync(dir).filter(id => revisionId.test(id)).map(revision => ({
      revision, archivedAt: fs.statSync(path.join(dir, revision)).mtimeMs,
    })).sort((a, b) => b.archivedAt - a.archivedAt || a.revision.localeCompare(b.revision));
    return { ok: true, revisions };
  } catch (e) {
    return e.code === 'ENOENT' ? { ok: true, revisions: [] } : { ok: false, error: 'Earlier notes could not be read.' };
  }
}

function readNoteRevision(revision, f = notesFile()) {
  if (!revisionId.test(revision)) return { ok: false, status: 400, error: 'Invalid note revision.' };
  const history = noteRevisions(f);
  if (!history.ok) return history;
  if (!history.revisions.some(row => row.revision === revision)) return { ok: false, status: 404, error: 'Earlier note unavailable.' };
  const note = readNotes(path.join(f + '.revisions', revision));
  if (!note.ok || note.revision === 'missing') return { ok: false, error: 'Earlier note could not be read.' };
  return { ok: true, revision, text: note.text };
}

function saveNotes({ text, revision } = {}, f = notesFile()) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > NOTES_MAX) {
    return { ok: false, state: 'failed', error: 'The shared note must be text under 256 KiB.', at: Date.now() };
  }
  let result;
  const locked = registryLock.withLock(f, owner => {
    const before = readNotes(f);
    if (!before.ok) { result = before; return true; }
    if (revision !== undefined && revision !== before.revision) {
      result = { ok: false, state: 'conflict', status: 409, revision: before.revision, at: Date.now(),
        current: { text: before.text, revision: before.revision }, draft: { text, revision },
        error: 'Reload the shared note and compare it with your draft before saving.' };
      return true;
    }
    const dir = f + '.revisions';
    if (before.revision !== 'missing') {
      fs.mkdirSync(dir, { mode: 0o700, recursive: true });
      if (!fs.lstatSync(dir).isDirectory() || !replaceLocked(path.join(dir, before.revision), before.text, owner)) return false;
    }
    if (!replaceLocked(f, text, owner)) return false;
    const after = readNotes(f);
    if (!after.ok || after.text !== text || after.revision === before.revision) return false;
    const history = noteRevisions(f);
    for (const row of history.revisions?.slice(20) || []) {
      try { fs.unlinkSync(path.join(dir, row.revision)); } catch { /* Keep the extra revision if cleanup fails. */ }
    }
    result = { ok: true, state: 'saved', revision: after.revision, savedAt: after.savedAt, at: after.receivedAt,
      ...(before.revision !== 'missing' ? { previousRevision: before.revision } : {}) };
    return true;
  });
  return locked ? result : { ok: false, state: 'unconfirmed', error: 'Save unconfirmed. Read the shared note again.', at: Date.now() };
}

module.exports = { readNotes, saveNotes, noteRevisions, readNoteRevision };
