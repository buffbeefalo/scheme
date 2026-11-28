'use strict';

const { createHash, randomUUID } = require('node:crypto');
const { deliver, createReplyStore, answersFor, sanitize } = require('./reply-delivery');


// Dialog input only. Screen formats and keys were measured on Claude 2.1.309 / Codex 0.162.1.
// A transition is accepted only after reading its result. Never finish a guessed sequence.
const clean = s => String(s || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
const squash = s => clean(s).replace(/\s+/g, ' ').trim();
const rowsOf = text => [...text.matchAll(/^\s*([❯›])?\s*(\d)\.\s*(?:\[([ ✔x])\]\s*)?(.*)$/gm)]
  .map(m => ({ n: Number(m[2]), selected: !!m[1], checked: m[3] != null ? m[3] !== ' ' : null, label: m[4].trim(), at: m.index }));

function questionScreen(screen, q, index, total, runtime) {
  const text = clean(screen);
  let start, end;
  if (runtime === 'claude') {
    end = text.lastIndexOf('Enter to select');
    if (end < 0 || text.slice(end).split('\n').slice(1).some(l => l.trim())) return null;
    start = text.lastIndexOf('\n', text.lastIndexOf('☐', end));
    const checkedStart = text.lastIndexOf('\n', text.lastIndexOf('☒', end));
    start = Math.max(start, checkedStart);
    if (start < 0) return null;
  } else {
    const title = `Question ${index + 1}/${total} (`;
    start = text.lastIndexOf(title);
    end = Math.max(text.lastIndexOf('to submit answer'), text.lastIndexOf('to submit all'));
    if (start < 0 || end < start || text.slice(end).split('\n').slice(1).some(l => l.trim())) return null;
  }
  const body = text.slice(start, end), rows = rowsOf(body);
  if (!rows.length || !squash(q.question) || squash(body.slice(0, rows[0].at).split('\n').slice(runtime === 'claude' ? 2 : 1).join(' ')) !== squash(q.question)) return null;
  for (let i = 0; i < q.options.length; i++) {
    const r = rows[i], label = squash(q.options[i].label);
    if (!r || r.n !== i + 1 || !label) return null;
    if (squash(runtime === 'claude' ? r.label : r.label.split(/ {2,}/)[0]) !== label) return null;
    if (runtime === 'claude' && (r.checked !== null) !== !!q.multiSelect) return null;
  }
  return { body, rows, other: rows[q.options.length], text };
}

function planScreen(screen) {
  const text = clean(screen);
  const full = text.lastIndexOf('Claude has written up a plan and is ready to execute. Would you like to proceed?');
  const basic = text.lastIndexOf('Exit plan mode?');
  const at = Math.max(full, basic);
  if (at < 0) return null;
  const body = text.slice(at), rows = rowsOf(body);
  if (rows.length < 2 || rows.length > 8 || rows.some((r, i) => r.n !== i + 1)) return null;
  if (!rows.some(r => r.selected) || /[❯›][  ]/.test(body.slice(body.lastIndexOf('\n', rows.at(-1).at + 1) + 1).replace(/^.*\d\..*$/gm, ''))) return null;
  if (!rows.every(r => /^(Yes\b|No$|Tell Claude what to change$|Keep planning$)/i.test(r.label))) return null;
  // Only this small exit dialog or the plan UI, never a permission/trust prompt.
  if (full < basic && !body.includes('Claude wants to exit plan mode')) return null;
  return { rows, full: full > basic, fingerprint: squash(text.slice(text.lastIndexOf('Ready to code?', at) >= 0 ? text.lastIndexOf('Ready to code?', at) : at)), body };
}

// The caller owns the shared maps. Claim synchronously before any await, including the tab lock.
const claimOwners = new WeakMap();
function claimDialog(seen, inFlight, id, key) {
  if (inFlight.has(id) || (seen[id]?.answered && (!seen[id].key || seen[id].key === key))) return null;
  const claim = { ...(seen[id] || { firstAt: Date.now(), kind: 'question' }), key, answered: true };
  seen[id] = claim;
  inFlight.add(id);
  if (!claimOwners.has(inFlight)) claimOwners.set(inFlight, new Map());
  claimOwners.get(inFlight).set(id, claim);
  return claim;
}
function releaseDialog(seen, inFlight, id, claim, ok) {
  const owners = claimOwners.get(inFlight);
  const owner = owners?.get(id) || (seen[id]?.answered ? seen[id] : null);
  if (owner && owner !== claim) return;
  owners?.delete(id);
  inFlight.delete(id);
  if (!ok && seen[id] === claim) claim.answered = false;
}

function createDialogInput({ tmux, pane, runtime, enabled, sleep, composerVisible, safeText = s => ({ text: s }), delay = 160 }) {
  const plans = new Map(); // only readiness snapshots; bounded even after tabs close
  const localStore = createReplyStore();
  const isRuntime = p => !!p?.[runtime];
  function planReady(id, p, screen) {
    const plan = planScreen(screen), previous = plans.get(id);
    plans.delete(id);
    if (!plan || !isRuntime(p) || plan.fingerprint.length > 64000) return null;
    const revision = createHash('sha256').update(plan.fingerprint).digest('hex');
    const revised = !!previous && previous.pid === p.pid && (previous.revised || previous.revision !== revision);
    plans.set(id, { rows: plan.rows, fingerprint: plan.fingerprint, revision, revised, pid: p.pid });
    while (plans.size > 64) plans.delete(plans.keys().next().value);
    return { showing: true, revision, options: plan.rows.map(r => ({ label: safeText(r.label).text.slice(0, 160) })) };
  }
  async function run(id, current, work, initialPid) {
    let dirty = false, question = 0, pid = initialPid, receipt;
    const refuse = reason => { throw { dialogReason: reason }; };
    const target = async () => {
      if (!enabled()) refuse('no-adapter');
      const p = await pane(id);
      if (!isRuntime(p) || (pid !== undefined && p.pid !== pid)) refuse('changed');
      pid = p.pid;
      if (current && !await current()) refuse('changed');
    };
    const check = async (predicate, firstPaint = false) => {
      // The transcript can publish a question before its first native paint.
      for (let i = 0; ; i++) {
        await target();
        const r = await tmux(['capture-pane', '-p', '-e', '-t', id]);
        if (!r?.ok) refuse('not-showing');
        const found = predicate(r.stdout);
        if (found) return found;
        if (!firstPaint || dirty || i === 7) refuse(dirty ? 'changed' : 'not-showing');
        await sleep(100);
      }
    };
    const key = async (value, literal = false) => {
      await target();
      dirty = true; // even a failed write may have reached the pane
      const r = await tmux(['send-keys', '-t', id, ...(literal ? ['-l'] : []), value]);
      if (!r?.ok) refuse('send-failed');
      await sleep(delay);
    };
    const paste = async text => {
      if (!enabled()) refuse('no-adapter');
      const buffer = `cddialog-${id}`;
      if (!(await tmux(['set-buffer', '-b', buffer, '--', text]))?.ok) refuse('send-failed');
      try {
        await target();
        dirty = true;
        if (!(await tmux(['paste-buffer', '-p', '-b', buffer, '-t', id]))?.ok) refuse('send-failed');
      } finally { await tmux(['delete-buffer', '-b', buffer]); }
      await sleep(delay);
    };
    const finish = async absent => {
      for (let tries = 0; tries < 8; tries++) {
        if (!enabled()) refuse('no-adapter');
        const p = await pane(id);
        if (!isRuntime(p) || p.pid !== pid) refuse('changed');
        const r = await tmux(['capture-pane', '-p', '-e', '-t', id]);
        if (!r?.ok) refuse('not-delivered');
        const rows = clean(r.stdout).split('\n');
        const prompt = rows.findLastIndex(row => /^[❯›][  ]/.test(row));
        const betweenRules = prompt > 0 && /^[❯›]\s*$/.test(rows[prompt])
          && /^\s*[─━]{3,}/.test(rows[prompt - 1]) && /^\s*[─━]{3,}/.test(rows[prompt + 1] || '');
        if (absent(r.stdout) && (betweenRules || composerVisible?.(r.stdout, p))) {
          if (current && !await current(true)) refuse('changed');
          receipt = { kind: 'applied', source: 'native-dialog', at: Date.now(),
            id: createHash('sha256').update(String(pid)).update('\0').update(r.stdout).digest('hex') };
          return;
        }
        await sleep(120);
      }
      refuse('not-delivered');
    };
    try {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { ok: false, reason: 'bad-id' };
      if (!enabled()) return { ok: false, reason: 'no-adapter' };
      // Newly drawn Claude dialogs can ignore an immediate digit (measured at 0 ms;
      // 100/250/400/600 ms accepted it). Let handlers settle, then recheck before typing.
      await sleep(250);
      await work({ check, key, paste, refuse, finish, at: n => { question = n; } });
      return { ok: true, receipt };
    } catch (e) {
      return { ok: false, reason: e?.dialogReason || 'send-failed', ...(dirty ? { partial: true, question } : {}) };
    }
  }
  async function applyAnswers(id, open, raw, { choice, current, pid } = {}) {
    const qs = open?.questions, answers = answersFor(qs, raw, choice, runtime);
    if (!answers) return { ok: false, reason: 'bad-answers' };
    return run(id, current, async ({ check, key, paste, refuse, finish, at }) => {
      for (let i = 0; i < qs.length; i++) {
        at(i);
        const q = qs[i], a = answers[i];
        const showing = screen => questionScreen(screen, q, i, qs.length, runtime);
        let s = await check(showing, i === 0);
        // Do not take over a partially answered dialog or someone else's draft.
        if (s.rows.some(r => r.checked) || !s.rows[0].selected || (runtime === 'codex' && /to clear notes/.test(s.body))) refuse('changed');
        if (!s.other || !/^(?:Type something\.?$|None of the above\b)/.test(s.other.label)) refuse('not-showing');
        const selected = new Set();
        for (const n of a.choices) {
          s = await check(showing);
          if (q.multiSelect && s.rows.some((r, j) => j < q.options.length && r.checked !== selected.has(j))) refuse('changed');
          await key(String(n + 1), true);
          selected.add(n);
        }
        if (a.other) {
          s = await check(showing);
          const other = q.options.length;
          if (!s.other || s.other.n !== other + 1 || !/^Type something\.?$|^None of the above\b/.test(s.other.label)) refuse('not-showing');
          if (runtime === 'claude' && !q.multiSelect) {
            await key(String(other + 1), true);
            s = await check(showing);
            if (!s.other?.selected || !/Type something/.test(s.other.label)) refuse('changed');
          } else {
            for (let j = 0; j < other; j++) {
              s = await check(showing);
              if (!s.rows[j].selected) refuse('changed');
              await key('Down');
            }
            s = await check(showing);
            if (!s.other?.selected) refuse('changed');
            if (runtime === 'codex') {
              await key('Tab');
              s = await check(showing);
              if (!/›\s+Add notes/.test(s.body) || !/to clear notes/.test(s.body)) refuse('changed');
            }
          }
          await paste(a.other);
          s = await check(showing);
          const entered = runtime === 'claude' ? s.other?.selected && squash(s.other.label) === squash(a.other)
            : s.other?.selected && squash(s.body).includes(`› ${squash(a.other)} tab`);
          if (!entered) refuse('not-delivered');
          if (q.multiSelect) {
            if (!s.other.checked) refuse('changed');
            await key('Down');
            s = await check(showing);
            if (!/^❯\s+(?:Next|Submit)$/m.test(s.body)) refuse('changed');
          }
          await key('Enter');
        }
        if (q.multiSelect && !a.other) {
          s = await check(showing);
          if (s.rows.some((r, j) => j < q.options.length && r.checked !== selected.has(j))) refuse('changed');
          await key('Right');
        }
      }
      if (runtime === 'claude' && (qs.length > 1 || qs[0].multiSelect)) {
        at(qs.length - 1);
        await check(screen => {
          const text = clean(screen), start = text.lastIndexOf('Review your answers');
          const review = text.slice(start + 'Review your answers'.length);
          const submit = /\s+(?:Ready to submit your answers\?\s+)?❯ 1\. Submit answers\s+2\. Cancel\s*$/.exec(review);
          return start >= 0 && submit
            && squash(review.slice(0, submit.index))
              === qs.map((q, i) => `● ${squash(q.question)} → ${answers[i].choices.map(n => squash(q.options[n].label)).concat(answers[i].other ? [squash(answers[i].other)] : []).join(', ')}`).join(' ');
        });
        await key('Enter');
      }
      await finish(screen => !/Enter to select|Question [1-3]\/[1-3] \(|Ready to submit your answers\?/.test(clean(screen)));
    }, pid);
  }
  async function applyPlan(id, open, choice, text, { current, revision } = {}) {
    if (!Number.isInteger(choice) || text !== undefined && typeof text !== 'string') return { ok: false, reason: 'bad-answers' };
    const expected = plans.get(id), row = expected?.rows[choice];
    if (!row || (revision === undefined ? expected.revised : revision !== expected.revision)) return { ok: false, reason: 'changed' };
    const feedback = /^Tell Claude what to change$/i.test(row.label), words = text === undefined ? '' : sanitize(text);
    if (text !== undefined && (!feedback || !words)) return { ok: false, reason: 'bad-answers' };
    return run(id, current, async ({ check, key, paste, refuse, finish }) => {
      await check(screen => {
        const s = planScreen(screen);
        return s && s.fingerprint === expected.fingerprint;
      });
      await key(String(choice + 1), true);
      if (feedback) {
        // Feedback replaces this option's label with an editable field.
        const showing = screen => {
          const body = clean(screen).slice(clean(screen).lastIndexOf('Claude has written up a plan'));
          const rows = rowsOf(body);
          return body.includes('ctrl+g to edit') && rows.length === expected.rows.length
            && rows.every((r, i) => i === choice ? r.selected : r.label === expected.rows[i].label) ? rows : null;
        };
        let rows = await check(showing);
        if (rows[choice].label !== row.label) refuse('changed');
        if (words) {
          await paste(words);
          rows = await check(showing);
          if (squash(rows[choice].label) !== squash(words)) refuse('not-delivered');
        }
        await key('Enter');
      }
      await finish(screen => !planScreen(screen) && !clean(screen).includes('Claude has written up a plan and is ready to execute. Would you like to proceed?'));
      plans.delete(id);
    }, expected.pid);
  }
  async function applyReply(request, observed, current) {
    const { tabId, answer } = request, { open, pid } = observed;
    let result;
    if (open.type === 'plan') {
      if (runtime !== 'claude' || answer.answers !== undefined) return { ok: false, reason: 'bad-answers', untouched: true };
      result = await applyPlan(tabId, open, answer.choice, answer.text, { current, revision: answer.revision });
    } else {
      if (open.type !== 'ask' || answer.text !== undefined) return { ok: false, reason: 'bad-answers', untouched: true };
      result = await applyAnswers(tabId, open, answer.answers, { choice: answer.choice, current, pid });
    }
    return result.ok || result.partial ? result : { ...result, untouched: true };
  }
  // Existing chat and automatic callers already hold the server's tab lock. They keep
  // their public result format and use the same native operations as a named reply.
  return {applyReply};
}
module.exports = {createDialogInput};
