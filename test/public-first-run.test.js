'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { admissionDecision, memoryReading, readCapabilities, connectInfo } = require('../lib/public-first-run');
const notes = require('../lib/public-notes');
const pins = require('../lib/public-tab-protection');
const MiB = 1048576;
const installed = {installed:true,configured:true};
const observed = {exposure:'clear',liveCount:0,max:24,memory:{availableBytes:512*MiB},
  runtimes:{shell:installed,claude:installed,codex:installed,local:installed}};

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'field-notebook-'));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function env(t,key,value) {
  const was=process.env[key];
  if (value === undefined) delete process.env[key]; else process.env[key]=value;
  t.after(()=>{ if(was===undefined) delete process.env[key]; else process.env[key]=was; });
}

test('a Shell has its measured reserve and agents keep the heavyweight reserve', t => {
  env(t,'SYSMON_MEM_FLOOR_MB',undefined);
  for (const [runtime, floor] of [['shell',128],['claude',8000],['codex',8000],['local',8000]]) {
    for (const [diff,ready] of [[-1,false],[0,true],[1,true]]) {
      assert.equal(admissionDecision({runtime,liveCount:0,memMb:floor+diff}).ok,ready,runtime+' at '+(floor+diff));
    }
  }
  process.env.SYSMON_MEM_FLOOR_MB='900';
  assert.equal(admissionDecision({runtime:'shell',liveCount:1,memMb:899}).ok,false);
  assert.equal(admissionDecision({runtime:'shell',liveCount:1,memMb:900}).ok,true);
  process.env.SYSMON_MEM_FLOOR_MB='0';
  assert.equal(admissionDecision({runtime:'shell',liveCount:0,memMb:0}).ok,true);
  assert.equal(admissionDecision({runtime:'shell',liveCount:0,memMb:null}).ok,false);
  assert.equal(admissionDecision({runtime:'shell',liveCount:24,memMb:9000,max:24}).ok,false);
  assert.equal(admissionDecision({runtime:'shell',liveCount:null,memMb:9000}).ok,false);
  process.env.SYSMON_MEM_FLOOR_MB='bad';
  assert.equal(admissionDecision({runtime:'shell',liveCount:0,memMb:99999}).ok,false);
});

test('memory is bounded by host availability and every finite ancestor after current charges', () => {
  const files = {'/proc/meminfo':'MemAvailable:       1024000 kB\n','/proc/self/cgroup':'0::/group/leaf\n',
    '/proc/self/mountinfo':'5 1 1:2 / /control ro - cgroup2 cgroup rw\n',
    '/control/group/leaf/memory.max':String(900*MiB),'/control/group/leaf/memory.current':String(200*MiB),
    '/control/group/memory.max':String(800*MiB),'/control/group/memory.current':String(700*MiB),
    '/control/memory.max':'max'};
  const read = name => { if (!Object.hasOwn(files,name)) throw Error('unreadable'); return files[name]; };
  const measured = () => memoryReading(read,'linux');
  assert.equal(measured().availableBytes,100*MiB);
  assert.equal(measured().limitBytes,800*MiB);
  files['/proc/meminfo']='MemAvailable: 100 kB\n';
  assert.equal(measured().availableBytes,102400);
  files['/control/group/memory.current']=String(900*MiB);
  assert.equal(measured().availableBytes,0);
  delete files['/control/group/memory.current'];
  assert.equal(measured().availableBytes,null);
  delete files['/proc/self/mountinfo'];
  assert.equal(measured().availableBytes,null);
});

test('the same readings distinguish missing, unsigned, unknown, capped and launchable choices', async () => {
  const result = await readCapabilities(observed);
  assert.equal(result.runtimes.shell.available,true);
  assert.equal(result.runtimes.claude.available,false);
  assert.equal(result.runtimes.claude.reason,'low memory');
  for (const change of [{exposure:'unknown'},{exposure:'funnel'},{memory:null},{liveCount:null},{max:0}]) {
    const caps=await readCapabilities({...observed,...change});
    assert.equal(caps.runtimes.shell.available,false);
    assert.equal(typeof caps.runtimes.shell.reason,'string');
  }
  for (const configured of [false,null,true]) {
    const caps=await readCapabilities({...observed,memory:{availableBytes:8000*MiB},
      runtimes:{shell:installed,claude:{installed:true,configured},codex:{installed:false,configured:false}}});
    assert.equal(caps.runtimes.claude.configured,configured);
    assert.equal(caps.runtimes.claude.available,configured===true);
    assert.equal(caps.runtimes.codex.available,false);
    assert.equal(caps.runtimes.local.available,false);
  }
});

test('Connect requires a private HTTPS root proxy directed to this bound port', () => {
  const dns = 'atlas.example.ts.net', port = 4567;
  const mapping = (proxy, route='/') => ({TCP:{443:{HTTPS:true}},Web:{[dns+':443']:{Handlers:{[route]:{Proxy:proxy}}}}});
  const base = {boundPort:port,tsDns:dns,exposure:'clear',connected:true};
  const proxy = 'http://127.0.0.1:'+port, good=mapping(proxy);
  for(const serveConfig of [{},null,'not json',mapping(proxy,'/other'),mapping('http://localhost:4568'),
    mapping('http://example.invalid:'+port),{...good,Foreground:{example:mapping('http://localhost:4568')}},{...good,TCP:{}},{...good,AllowFunnel:{[dns+':443']:true}},
    {Foreground:{example:{...good,AllowFunnel:{[dns+':443']:true}}}}]){
    assert.equal(connectInfo({...base,serveConfig}).configuredUrl,null);
  }
  for(const change of [{exposure:'unknown'},{exposure:'funnel'},{connected:false},{boundPort:0},{tsDns:'other.example.invalid'}]){
    assert.equal(connectInfo({...base,serveConfig:good,...change}).configuredUrl,null);
  }
  for (const [change,state] of [
    [{serveConfig:{}},'unconfigured'],[{installed:false,connected:false,serveConfig:null},'unconfigured'],
    [{connected:false,exposure:'unknown'},'disconnected'],[{exposure:'unknown'},'unknown'],
    [{serveConfig:null},'unknown'],[{exposure:'funnel'},'blocked'],
  ]) {
    const result=connectInfo({...base,serveConfig:good,...change});
    assert.equal(result.routeState,state);
    assert.equal(typeof result.setup==='string',state==='unconfigured');
    assert.equal(typeof result.routeMessage,'string');
  }
  for(const serveConfig of [good,{Foreground:{demo:good}}]){
    const result=connectInfo({...base,serveConfig});
    assert.equal(result.configuredUrl,'https://'+dns);
    assert.equal(result.reached,null);
    assert.equal(result.urls.localhost,'http://localhost:'+port);
    assert.equal(result.setup.endsWith(':'+port),true);
  }
  assert.equal(connectInfo({...base,serveConfig:good,reachedUrl:'https://'+dns}).reached,true);
  assert.equal(connectInfo({...base,serveConfig:good,reachedUrl:'https://other.example.invalid'}).reached,null);
});

test('local admission checks the chosen model, its client and its wrapper before a tab opens', async t => {
  const dir=temporary(t);
  const seen=[];
  const service=http.createServer((req,res)=>{
    if (req.url === '/api/version') { res.end(JSON.stringify({version:'fixture'})); return; }
    let input='';req.on('data',chunk=>{input+=chunk});req.on('end',()=>{
      const model=JSON.parse(input).model;seen.push(model);
      res.writeHead(model==='reed:small'?200:404,{'Content-Type':'application/json'});
      res.end(JSON.stringify(model==='reed:small'?{model_info:{family:'fixture'}}:{error:'model missing'}));
    });
  });
  await new Promise(done=>service.listen(0,'127.0.0.1',done));
  t.after(()=>new Promise(done=>{service.closeAllConnections();service.close(done);}));
  env(t,'COMMAND_DECK_CLAUDE_LOCAL',path.join(__dirname,'../bin/claude-local'));
  env(t,'CLAUDE_LOCAL_BIN',process.execPath);
  env(t,'CLAUDE_LOCAL_BASE','http://127.0.0.1:'+service.address().port);
  const choice=async model=>(await readCapabilities({only:['local'],liveCount:0,exposure:'clear',
    memory:{availableBytes:9000*MiB},localModel:model})).runtimes.local;
  assert.equal((await choice('reed:small')).available,true);
  assert.equal((await choice('reed:missing')).available,false);
  assert.equal(seen.join(','),'reed:small,reed:missing');
  process.env.CLAUDE_LOCAL_BIN=path.join(dir,'missing');
  assert.equal((await choice('reed:small')).available,false);
  process.env.COMMAND_DECK_CLAUDE_LOCAL=dir;
  assert.equal((await choice('reed:small')).installed,false);
});

test('two editors preserve the accepted note and the unsent copy across a stale save', t=>{
  const file=path.join(temporary(t),'notes.md');
  const a=notes.readNotes(file), b=notes.readNotes(file);
  assert.equal(a.revision,'missing');
  const first=notes.saveNotes({text:'Atlas',revision:a.revision},file);
  assert.equal(first.ok,true);
  const conflict=notes.saveNotes({text:'Marsh',revision:b.revision},file);
  assert.equal(conflict.status,409);
  assert.equal(conflict.current.text,'Atlas');
  assert.equal(conflict.draft.text,'Marsh');
  assert.equal(notes.readNotes(file).text,'Atlas');
  for(let i=0;i<23;i++) assert.equal(notes.saveNotes({text:'Map '+i},file).ok,true);
  const versions=notes.noteRevisions(file);
  assert.equal(versions.revisions.length,20);
  assert.equal(versions.revisions.some(v=>notes.readNoteRevision(v.revision,file).text==='Map 21'),true);
  assert.equal(notes.readNotes(file).text,'Map 22');
  fs.mkdirSync(file+'.invalid');
  assert.equal(notes.readNotes(file+'.invalid').ok,false);
});

test('a saved keep-open choice survives a reread and blocks the final automatic close',async t=>{
  const file=path.join(temporary(t),'pinned-tabs.json'), tab={id:'cdatlas',uuid:'reed-example'};
  assert.equal(pins.setAutoClose(tab,false,file).on,false);
  assert.equal(pins.readAutoClose(tab,file).on,false);
  let calls=0;
  const close=async()=>{calls++;return {ok:true}};
  assert.equal((await pins.withAutoClose(tab,close,file)).kept,true);
  fs.writeFileSync(file,'[');
  assert.equal(pins.readAutoClose(tab,file).ok,false);
  assert.equal((await pins.withAutoClose(tab,close,file)).kept,true);
  assert.equal(calls,0);
  fs.writeFileSync(file,'["reed-example"]');
  assert.equal(pins.readAutoClose(tab,file).on,false);
  assert.equal(pins.setAutoClose(tab,true,file).on,true);
  assert.equal((await pins.withAutoClose(tab,close,file)).ok,true);
  assert.equal(calls,1);
});
test('an explicit Codex model requires an observed matching account model',async t=>{
  const dir=temporary(t), cli=path.join(dir,'status-only');
  fs.writeFileSync(cli,'#!/bin/sh\nif [ "$1 $2" = "login status" ]; then echo "Logged in"; else exit 23; fi\n',{mode:0o700});
  env(t,'COMMAND_DECK_CODEX',cli);
  env(t,'CODEX_HOME',dir);
  const choice=async model=>(await readCapabilities({only:['codex'],liveCount:0,exposure:'clear',
    memory:{availableBytes:9000*MiB},codexModel:model})).runtimes.codex;
  assert.equal((await choice('field-model')).available,false);
  assert.equal((await choice('field-model')).configured,true,'an account may exist while a model is unknown');
  const cache=path.join(dir,'models_cache.json');
  fs.writeFileSync(cache,JSON.stringify({models:[{slug:'field-model',visibility:'hide'}]}));
  assert.equal((await choice('field-model')).available,false);
  fs.writeFileSync(cache,JSON.stringify({models:[{slug:'field-model',visibility:'list'}]}));
  assert.equal((await choice('field-model')).available,true);
  assert.equal((await choice('marsh-model')).available,false);
});
