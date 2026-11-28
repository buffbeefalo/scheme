'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash, createHmac, randomBytes } = require('node:crypto');

const id = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(value);
const date = value => Number.isSafeInteger(value) && value >= 0;
const identity = r => ({ tabId: r.tabId, generation: r.generation, questionKey: r.questionKey, attemptId: r.attemptId });
const validTarget = r => r && typeof r.tabId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(r.tabId)
  && [r.generation, r.questionKey, r.attemptId].every(id);
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const scope = r => [r.tabId, r.generation, r.questionKey];
const questionFile = r => digest(scope(r)) + '.claim';
const attemptFile = r => digest([...scope(r), r.attemptId]) + '.jsonl';
const reasons = new Set(['bad-id', 'bad-answers', 'changed', 'answered', 'no-adapter', 'not-showing',
  'not-delivered', 'send-failed', 'unavailable', 'incomplete', 'in-flight']);

// The private journal contains only identities and observations. An exclusive claim survives
// a crash between a native keystroke and its result. It is released only after a known clean refusal.
function createReplyStore(directory) {
  const memory = new Map();
  let secret;
  function read(key) {
    if (!directory) return memory.get(key) || '';
    try { return fs.readFileSync(path.join(directory, key), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
  }
  function write(key, data, flag) {
    if (!directory) {
      if (flag === 'wx' && memory.has(key)) return false;
      memory.set(key, flag === 'a' ? read(key) + data : data);
    } else {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      try { fs.writeFileSync(path.join(directory, key), data, { flag, mode: 0o600, flush: true }); }
      catch (error) { if (flag === 'wx' && error.code === 'EEXIST') return false; throw error; }
    }
    return true;
  }
  function binding(r) {
    if (!secret) {
      const key = 'private.key';
      const existing = read(key);
      if (!existing) write(key, randomBytes(32).toString('hex'), 'wx');
      const stored = existing || read(key);
      if (!/^[0-9a-f]{64}$/.test(stored)) throw Error('Unreadable reply binding');
      secret = Buffer.from(stored, 'hex');
    }
    const a = r.answer;
    const body = a.answers ? a.answers.map(pick => [[...pick.choices].sort((x, y) => x - y), pick.other || '']) : [a.choice, a.text || '', a.revision || ''];
    return createHmac('sha256', secret).update(JSON.stringify([attemptFile(r), body])).digest('hex');
  }
  return {
    active: new Set(),
    reserve: r => write(questionFile(r), r.attemptId, 'wx'),
    release(r) {
      const key = questionFile(r);
      if (read(key) !== r.attemptId) return;
      if (directory) fs.unlinkSync(path.join(directory, key));
      else memory.delete(key);
    },
    owner: r => read(questionFile(r)),
    append: (r, event) => write(attemptFile(r), JSON.stringify({ ...identity(r), ...event,
      ...(event.state === 'accepted' ? { binding: binding(r) } : {}) }) + '\n', 'a'),
    read(r) {
      const raw = read(attemptFile(r));
      if (!raw) return null;
      const events = raw.trimEnd().split('\n').map(line => JSON.parse(line));
      const last = events.findLast(event => event.state);
      if (!last || !date(last.at) || events.some(event =>
        Object.entries(identity(r)).some(([name, value]) => event[name] !== value))) throw Error('Unreadable reply record');
      if (r.answer && events[0].binding !== binding(r)) {
        return { ...identity(r), state: 'changed', ok: false, at: last.at, reason: 'attempt-conflict', receipts: [] };
      }
      const receipts = events.flatMap(event => event.receipt ? [event.receipt] : []);
      const applied = receipts.find(proof => proof.kind === 'applied');
      const state = applied ? 'applied' : last.state;
      return { ...identity(r), state, ok: state === 'applied', at: applied?.at ?? last.at, receipts,
        ...(state !== 'applied' && last.reason ? { reason: last.reason } : {}),
        ...(state !== 'applied' && last.partial ? { partial: true, question: last.question } : {}) };
    },
  };
}

const privateStore = createReplyStore(path.join(os.homedir(), '.claude', 'command-deck', 'reply-receipts'));

// Bind the displayed control and the native operation to the very same private roster row.
function replyTarget(row, now = Date.now()) {
  const reading = row?.question, q = reading?.value;
  const runtime = row?.runtime;
  if (runtime?.audience !== 'private' || runtime.state !== 'fresh' || runtime.lastAttempt?.ok !== true
    || !date(runtime.validUntil) || runtime.validUntil <= now || !['claude', 'local', 'codex'].includes(runtime.value)) return null;
  if (!id(row?.id) || !id(row.generation) || typeof row.name !== 'string' || !row.name.trim() || reading?.audience !== 'private'
    || reading.state !== 'fresh' || reading.lastAttempt?.ok !== true || !date(reading.validUntil) || reading.validUntil <= now
    || q?.kind !== 'question' || !id(q.key) || q.complete !== true || !Array.isArray(q.prompts)
    || !q.prompts.length || q.prompts.length > 4 || q.promptTotal !== q.prompts.length) return null;
  const questions = [];
  for (const prompt of q.prompts) {
    if (typeof prompt?.text !== 'string' || !prompt.text.trim() || prompt.choicesComplete !== true
      || !Array.isArray(prompt.choices) || !prompt.choices.length || prompt.choices.length > 8
      || prompt.choiceTotal !== prompt.choices.length || typeof prompt.multi !== 'boolean'
      || prompt.choices.some(choice => typeof choice !== 'string' || !choice.trim())
      || new Set(prompt.choices).size !== prompt.choices.length) return null;
    questions.push({ question: prompt.text, multiSelect: prompt.multi, options: prompt.choices.map(label => ({ label })) });
  }
  return { tabId: row.id, generation: row.generation, questionKey: q.key, complete: true, runtime: runtime.value,
    label: `Answer ${row.name}. ${questions.map(item => item.question).join(' ')}`,
    open: { type: 'ask', id: q.key, questions } };
}

const sanitize = s => String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 4000);
function answersFor(questions, raw, choice, runtime = 'claude') {
  if (!Array.isArray(questions) || !questions.length || questions.length > (runtime === 'codex' ? 3 : 4)) return null;
  if (raw === undefined && Number.isInteger(choice)) raw = [{ choices: [choice] }];
  if (!Array.isArray(raw) || raw.length !== questions.length) return null;
  const out = [];
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i], a = raw[i];
    if (!q || !Array.isArray(q.options) || !q.options.length || q.options.length > 8 || !a || !Array.isArray(a.choices)) return null;
    if (runtime === 'codex' && q.multiSelect) return null; // no multi-select widget in this Codex version
    const choices = a.choices;
    if (choices.some(n => !Number.isInteger(n) || n < 0 || n >= q.options.length) || new Set(choices).size !== choices.length) return null;
    if (a.other !== undefined && typeof a.other !== 'string') return null;
    const other = a.other === undefined ? '' : sanitize(a.other);
    if (a.other !== undefined && !other) return null;
    if (!choices.length && !other) return null;
    if (!q.multiSelect && choices.length + (other ? 1 : 0) !== 1) return null;
    out.push({ choices: [...choices].sort((a, b) => a - b), other });
  }
  return out;
}

function validAnswer(answer) {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return false;
  const words = text => typeof text === 'string' && text.length <= 4000 && text.replace(/[\x00-\x1f\x7f]/g, '').trim().length > 0;
  const picks = answer.answers;
  if (picks !== undefined) return Array.isArray(picks) && picks.length > 0 && picks.length <= 4
    && picks.every(a => a && Array.isArray(a.choices) && a.choices.every(n => Number.isInteger(n) && n >= 0 && n < 8)
      && new Set(a.choices).size === a.choices.length && (a.other === undefined || words(a.other))
      && (a.choices.length > 0 || a.other !== undefined)) && answer.text === undefined
    && (answer.choice === undefined || picks.length === 1 && picks[0].choices.length === 1 && picks[0].choices[0] === answer.choice);
  return Number.isInteger(answer.choice) && answer.choice >= 0 && answer.choice < 8
    && (answer.text === undefined || words(answer.text)) && (answer.revision === undefined || id(answer.revision));
}

// readCurrent(tabId) supplies {tabId, generation, questionKey, complete, open} from the
// current private source. apply receives that snapshot and a predicate for every native write.
async function deliver(request, deps = {}) {
  const { store = privateStore, now = Date.now, readCurrent, apply, withTabLock } = deps;
  const refuse = (state, reason) => ({ ...(validTarget(request) ? identity(request) : {}),
    ok: false, state, reason, at: now(), receipts: [] });
  if (!validTarget(request) || !validAnswer(request.answer)) return refuse('changed', 'bad-answers');
  if (typeof readCurrent !== 'function' || typeof apply !== 'function') return refuse('unconfirmed', 'unavailable');
  const r = { ...identity(request), answer: structuredClone(request.answer) };
  const matches = s => s?.tabId === r.tabId && s.generation === r.generation && s.questionKey === r.questionKey;
  if (store.active.has(r.tabId)) {
    try { return store.read(r) || refuse('unconfirmed', 'in-flight'); }
    catch { return refuse('unconfirmed', 'unavailable'); }
  }
  store.active.add(r.tabId);
  try {
    const previous = store.read(r);
    if (previous) return previous;
    const perform = async () => {
      const seen = await readCurrent(r.tabId);
      if (!seen) return refuse('unconfirmed', 'unavailable');
      if (seen.tabId === r.tabId && seen.generation === r.generation) {
        const owner = store.owner(r);
        if (id(owner) && owner !== r.attemptId && store.read({ ...identity(r), attemptId: owner })?.ok) {
          return refuse('changed', 'answered');
        }
      }
      if (!matches(seen)) return refuse('changed', 'changed');
      if (seen.complete !== true || seen.open?.complete === false || !seen.open) return refuse('unconfirmed', 'incomplete');
      if (seen.open.id !== r.questionKey) return refuse('changed', 'changed');
      if (seen.open.type === 'ask') {
        if (r.answer.text !== undefined || !answersFor(seen.open.questions, r.answer.answers, r.answer.choice, seen.runtime)) return refuse('changed', 'bad-answers');
      } else if (seen.open.type !== 'plan' || r.answer.answers !== undefined) return refuse('changed', 'bad-answers');
      const snapshot = JSON.stringify(seen.open);
      async function current(allowClosed = false) {
        const s = await readCurrent(r.tabId);
        if (allowClosed && s?.tabId === r.tabId && s.generation === r.generation && s.questionKey === null) return true;
        return matches(s) && s.complete === true && s.runtime === seen.runtime && JSON.stringify(s.open) === snapshot;
      }
      if (!await current()) return refuse('changed', 'changed');
      if (!store.reserve(r)) {
        const owner = store.owner(r);
        const prior = id(owner) && store.read(owner === r.attemptId ? r : { ...identity(r), attemptId: owner });
        if (owner === r.attemptId && prior) return prior;
        return prior?.ok ? refuse('changed', 'answered') : refuse('unconfirmed', 'previous-attempt');
      }
      const settled = store.read(r);
      if (settled) { store.release(r); return settled; }
      const at = now();
      store.append(r, { state: 'accepted', at, receipt: { kind: 'accepted', source: 'reply-admission', id: r.attemptId, at } });
      let result;
      try { result = await apply(r, seen, current); }
      catch { result = { ok: false, reason: 'send-failed', partial: true }; }
      const proof = result?.receipt;
      if (result?.ok === true && result.partial !== true && proof?.kind === 'applied' && proof.source === 'native-dialog'
        && id(proof.id) && date(proof.at) && proof.at >= at && proof.at <= now()) {
        store.append(r, { state: 'applied', at: proof.at, receipt: { kind: 'applied', source: proof.source, id: proof.id, at: proof.at } });
      } else {
        const reason = reasons.has(result?.reason) ? result.reason : 'not-delivered';
        const partial = result?.ok !== false || result.partial === true || result.untouched !== true;
        store.append(r, { state: reason === 'changed' && !partial ? 'changed' : 'unconfirmed',
          reason, at: now(), ...(partial ? { partial: true, question: Number.isInteger(result?.question) ? result.question : 0 } : {}) });
        if (!partial) store.release(r);
      }
      return store.read(r);
    };
    return await (withTabLock ? withTabLock(r.tabId, perform) : perform());
  } catch {
    return refuse('unconfirmed', 'unavailable');
  } finally {
    store.active.delete(r.tabId);
  }
}

// Later native/source observations must name this exact operation. An opener, a nonempty
// queue or a successful transport cannot supply one of these receipts.
const sources = { applied: 'native-dialog', continued: 'native-turn', ran: 'run-record',
  produced: 'producer-record', delivered: 'destination-receipt' };
function recordReceipt(request, proof, { store = privateStore, now = Date.now } = {}) {
  if (!validTarget(request)) return null;
  try {
    const previous = store.read(request);
    const accepted = previous?.receipts.find(item => item.kind === 'accepted');
    if (!accepted || !proof || !Object.hasOwn(sources, proof.kind) || sources[proof.kind] !== proof.source
      || !id(proof.id) || !date(proof.at) || proof.at < accepted.at || proof.at > now()
      || Object.entries(identity(request)).some(([name, value]) => proof[name] !== value)
      || previous.receipts.some(item => item.kind === proof.kind && item.source === proof.source && item.id === proof.id)) return previous;
    store.append(request, { receipt: { kind: proof.kind, source: proof.source, id: proof.id, at: proof.at } });
    return store.read(request);
  } catch {
    return { ...identity(request), state: 'unconfirmed', ok: false, at: now(), reason: 'unavailable', receipts: [] };
  }
}

function readReceipt(request, { store = privateStore } = {}) {
  if (!validTarget(request)) return null;
  try { return store.read(identity(request)); }
  catch { return { ...identity(request), state: 'unconfirmed', ok: false, at: Date.now(), reason: 'unavailable', receipts: [] }; }
}

module.exports = { deliver, createReplyStore, readReceipt, recordReceipt, replyTarget, answersFor, sanitize };
