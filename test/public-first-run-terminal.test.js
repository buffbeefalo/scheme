'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const integration = {skip:process.env.SYSMON_INTEGRATION !== '1' && 'enable terminal integration tests'};
function isolate(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'marsh-shell-'));
  const env = {
    COMMAND_DECK_REGISTRY:path.join(dir,'sessions.json'), SYSMON_TMUX_SOCKET:path.basename(dir),
    SYSMON_MAX_SESSIONS:'1', COMMAND_DECK_CLAUDE:path.join(dir,'absent'),
    SYSMON_MEM_FLOOR_MB:undefined,
  };
  const previous = new Map();
  for (const [k,v] of Object.entries(env)) {
    previous.set(k,process.env[k]);
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  const tmux = args => execFileSync('tmux',['-L',env.SYSMON_TMUX_SOCKET,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  t.after(()=>{
    try {tmux(['kill-server']);} catch {}
    for (const [k,v] of previous) {if (v===undefined) delete process.env[k]; else process.env[k]=v;}
    fs.rmSync(dir,{recursive:true,force:true});
  });
  return {dir,tmux};
}
const terminal = require('../lib/terminal');

test('two first-Shell requests compete for one slot and recovery keeps the refused entry',integration,async t=>{
  const {dir}=isolate(t);
  const attempts=await Promise.all([terminal.createSession({shell:true,cwd:dir}),terminal.createSession({shell:true,cwd:dir})]);
  assert.equal(attempts.filter(r=>r.ok).length,1,'exactly one real Shell starts');
  assert.equal(attempts.filter(r=>r.error==='session cap').length,1,'the second caller saw the occupied slot');
  const saved={id:'cdmarsh',shell:true,label:'Field guide',cwd:dir,createdAt:Date.now()};
  const registry=require('../lib/registry');
  assert.equal(registry.upsert(saved),true);
  const held=await terminal.resumeSession(saved);
  assert.equal(held.ok,false);
  assert.equal(held.reason,'session cap');
  assert.equal(registry.readAll().some(r=>r.id===saved.id),true);
  assert.equal(await terminal.hasSession(saved.id),false);
});

test('recovery holds unreadable keep-open state and reopens a protected Shell with its choice intact',integration,async t=>{
  const {dir}=isolate(t);
  const file=path.join(dir,'pinned-tabs.json');
  const tab={id:'cdmarsh',shell:true,label:'Field guide',cwd:dir};
  fs.writeFileSync(file,'[');
  const held=await terminal.resumeSession(tab);
  assert.equal(held.ok,false,'unknown keep-open policy holds recovery');
  assert.equal(await terminal.hasSession(tab.id),false);
  fs.writeFileSync(file,JSON.stringify([tab.id]));
  assert.equal((await terminal.resumeSession(tab)).ok,true);
  assert.equal(await terminal.hasSession(tab.id),true);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).includes(tab.id),true);
});

test('recovery refuses a missing program before a pane starts',integration,async t=>{
  const {dir}=isolate(t);
  const denied=await terminal.createSession({cwd:dir});
  assert.equal(denied.ok,false);
  assert.equal(denied.capped,false,'an absent program is distinct from exhausted capacity');
  assert.equal(denied.status,503);
  const tab={id:'cdalder',label:'Alder notebook',cwd:dir,uuid:'33333333-3333-4333-8333-333333333333'};
  const held=await terminal.resumeSession(tab);
  assert.equal(held.ok,false);
  assert.match(held.reason,/not installed/i);
  assert.equal(await terminal.hasSession(tab.id),false);
});

test('a background child beside a real Shell prevents automatic close',integration,async t=>{
  const {dir,tmux}=isolate(t);
  const created=await terminal.createSession({shell:true,cwd:dir});
  assert.equal(created.ok,true,created.error);
  const id=created.session.id;
  const tab={id,shell:true,panePid:Number(tmux(['display-message','-p','-t',id,'#{pane_pid}']))};
  tmux(['send-keys','-t',id,'sleep 60 &','Enter']);
  const {nativeWork}=require('../lib/idleclose');
  let active;
  for(let i=0;i<35;i++) {
    active=await nativeWork(tab);
    if(active===true) break;
    await new Promise(done=>setTimeout(done,30));
  }
  assert.equal(active,true);
  assert.equal(await nativeWork({...tab,panePid:1}),null,'a changed pane identity keeps the Shell');
});
