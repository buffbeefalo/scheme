'use strict';
const { createHash } = require('node:crypto');
const generation = session => createHash('sha256').update(JSON.stringify([session.id,session.createdAt,session.uuid,session.panePid])).digest('hex');
const finite = value => typeof value === 'number' && Number.isFinite(value);
const cadence = 2000;
const routes = [{ id:'now', label:'Now' },{ id:'terminal', label:'Terminal' },{ id:'machines', label:'This computer' },{ id:'settings', label:'Settings' }];

function reading(source, unit, cadenceMs) {
  let lastGood = null, lastAttempt = null;
  return {
    observe(value, at, error = null) {
      if (!finite(at)) return;
      lastAttempt = { at, ok:error === null, error };
      if (!error) lastGood = { value, acquiredAt:at, receivedAt:at };
    },
    read(now) {
      const validUntil = lastGood ? lastGood.acquiredAt + cadenceMs * 3 : null;
      const state = !lastAttempt ? 'unknown' : !lastAttempt.ok ? 'failed' : now > validUntil ? 'stale'
        : Array.isArray(lastGood.value) && lastGood.value.length === 0 ? 'empty' : 'fresh';
      return { value:lastGood?.value ?? null, unit, source, acquiredAt:lastGood?.acquiredAt ?? null,
        receivedAt:lastGood?.receivedAt ?? null, lastGood, lastAttempt, cadenceMs, validUntil, state, audience:'private' };
    }
  };
}

function recordedGoal(text) {
  let goal = null;
  for (const line of String(text).split('\n')) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record.type !== 'event_msg') continue;
    const item = record.payload;
    if (item?.type === 'thread_goal_cleared') goal = null;
    if (item?.type !== 'thread_goal_updated') continue;
    const literal = item.goal?.objective;
    goal = typeof literal === 'string' && literal.trim() && !/^(complete[d]?|cancel[l]?ed|removed)$/i.test(item.goal?.status || '')
      ? { text:literal, acquiredAt:Number.isFinite(Date.parse(record.timestamp)) ? Date.parse(record.timestamp) : null, source:'native-goal' } : null;
  }
  return goal;
}

function sameQuestion(question, pending) {
  const [active] = pending?.questions || [];
  return !!question && pending?.kind === 'question' && pending.questions.length === 1 &&
    !active?.multiSelect && active?.question === question.text &&
    active.options?.length === question.options.length &&
    question.options.every((label,index)=>active.options[index]?.label === label);
}

function questionFor(session, text, tel) {
  if (!session?.uuid || tel?.needsInput !== true || tel?.pendingAsk?.kind !== 'question') return null;
  const lines = Array.isArray(text) ? text : String(text).split('\n');
  for (const line of [...lines].reverse()) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (row.sessionId !== session.uuid || row.message?.role !== 'assistant') continue;
    const use = Array.isArray(row.message.content) && row.message.content.findLast(x=>x.type === 'tool_use' && x.name === 'AskUserQuestion');
    if (!use) continue;
    const raw = use.input?.questions;
    if (typeof use.id !== 'string' || !use.id || raw?.length !== 1) return null;
    const q = raw[0], options = q.options?.map(o=>o.label);
    if (q.multiSelect || typeof q.question !== 'string' || !q.question || !options?.length || options.length > 8 ||
        options.some(o=>typeof o !== 'string' || !o) || new Set(options).size !== options.length) return null;
    const question = {text:q.question,options,key:use.id,generation:generation(session)};
    return sameQuestion(question,tel.pendingAsk) ? question : null;
  }
  return null;
}

function allowanceOf(data, now) {
  const windows = [];
  for (const name of ['claude','codex']) {
    const source = data?.[name];
    if (!finite(source?.observedAt) || !finite(source.expiresAt) || source.observedAt > now) continue;
    for (const window of source.windows || []) {
      if (!window.key || !finite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100 || !['fresh','stale','reset-passed'].includes(window.state)) continue;
      const ended = finite(window.resetsAt) && window.resetsAt <= now;
      const state = source.fallback ? 'failed' : ended || now > source.expiresAt || window.state !== 'fresh' ? 'stale' : 'fresh';
      const value = 100-window.usedPercent;
      windows.push({ provider:name,window:window.key,label:window.label,source:name+'-local-usage',basis:'local provider observation',
        value,unit:'percent remaining',state,acquiredAt:source.observedAt,receivedAt:data.generatedAt ?? null,validUntil:source.expiresAt,
        lastGood:{value,acquiredAt:source.observedAt},lastAttempt:{at:data.generatedAt ?? null,ok:!source.fallback,error:source.fallback ? 'Could not update allowance.' : null},
        resetAt:window.resetsAt ?? null,audience:'private' });
    }
  }
  return {state:windows.length ? 'observed' : 'unknown',windows};
}

function createComposition() {
  const host = reading('local-vitals','computer',cadence), roster = reading('terminal-roster','sessions',cadence);
  const gpu = reading('local-gpu','percent',5000);
  const temperature = reading('local-gpu-temperature','°C',5000);
  const goals = new Map(), nativeQuestions = new Map();
  let lastUsage = null;
  return {
    observeQuestion(text,tel) {
      const rows=String(text).split('\n');
      for(const line of [...rows].reverse()) {
        let row;
        try { row=JSON.parse(line); } catch { continue; }
        if (!row.sessionId || row.message?.role !== 'assistant') continue;
        const q=questionFor({uuid:row.sessionId},rows,tel);
        if (q) nativeQuestions.set(row.sessionId,q);
        else nativeQuestions.delete(row.sessionId);
        break;
      }
    },
    goal(session, text) { goals.set(session.id,{uuid:session.codexUuid, generation:session.codexGeneration, goal:recordedGoal(text)}); },
    missingRollout(uuid) {
      for (const [id,saved] of goals) if (saved.uuid === uuid) goals.delete(id);
    },
    observeHost(sample) {
      if (finite(sample?.mem?.total) && sample.mem.total > 0 && finite(sample.mem.avail))
        host.observe({label:'This computer',available:sample.mem.avail,total:sample.mem.total,cpu:finite(sample.cpu?.overall) ? sample.cpu.overall : null},sample.ts);
      else host.observe(null,sample?.ts || Date.now(),'Could not read this computer.');
    },
    observeGpu(value, at) {
      if (finite(value?.temp) && value.temp >= 0 && value.temp <= 130) temperature.observe(value.temp,at);
      else temperature.observe(null,at,'Could not read the graphics temperature.');
      if (finite(value?.util)) gpu.observe(value.util,at);
      else gpu.observe(null,at,'Could not read graphics usage.');
    },
    observeSessions(sessions, lights, pending, at) {
      if (!Array.isArray(sessions)) { roster.observe(null,at,'Could not read sessions.'); return; }
      const ids = new Set(sessions.map(s=>s.id));
      for (const key of goals.keys()) if (!ids.has(key)) goals.delete(key);
      const uuids=new Set(sessions.map(s=>s.uuid).filter(Boolean));
      for (const uuid of nativeQuestions.keys()) if (!uuids.has(uuid)) nativeQuestions.delete(uuid);

      const rows = sessions.map(s=>{
        const lamp = lights?.[s.id], saved = goals.get(s.id);
        const native = nativeQuestions.get(s.uuid);
        const q = !s.shell && !s.local && !s.codex && lamp?.needsInput === true && sameQuestion(native,pending?.[s.id]) ? native : null;
        const goal = s.codex && s.codexIdentityVerified !== false && s.codexUuid && lamp && !lamp.err &&
          saved?.uuid === s.codexUuid && saved.generation === s.codexGeneration ? saved.goal : null;
        return {id:s.id,slot:s.slot,name:s.name || s.id,runtime:s.shell ? 'shell' : s.codex ? 'codex' : s.local ? 'local' : 'claude',
          state:s.shell ? 'terminal-open' : lamp?.err ? 'unknown' : lamp?.needsInput ? 'waiting' : lamp?.working === true ? 'working' : 'unknown',
          ...(goal && {goal}), ...(q && {question:{...q,generation:generation(s)}})};
      });
      roster.observe(rows,at);
    },
    observeUsage(value) { lastUsage = value; },
    snapshot(now = Date.now()) {
      const machine = host.read(now), graphics = gpu.read(now);
      return {serverTime:now, destinations:routes.filter(d=>d.id !== 'machines' || machine.lastGood !== null),
        sessions:roster.read(now),host:machine,temperature:temperature.read(now),...(graphics.lastGood && {gpu:graphics}), allowance:allowanceOf(lastUsage,now)};
    }
  };
}
module.exports = {createComposition,recordedGoal,questionFor,generation,allowanceOf};
