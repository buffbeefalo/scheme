'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createComposition, recordedGoal, questionFor, allowanceOf} = require('../lib/public-next/composition');
const {deliver,createReplyStore} = require('../lib/public-next/reply-delivery');
const stamp=Date.UTC(2025,3,1);
const sample={ts:stamp,mem:{avail:1000,total:2000},cpu:{overall:0}};

test('Machines appears only with a measurement; a transport heartbeat cannot refresh it',()=>{
  const view=createComposition();
  assert.equal(view.snapshot(stamp).destinations.some(d=>d.id==='machines'),false);
  view.observeHost(sample);
  const before=view.snapshot(stamp);
  assert.equal(before.host.state,'fresh');
  assert.equal(before.host.value.cpu,0);
  assert.equal(before.destinations.find(d=>d.id==='machines').label,'This computer');
  assert.equal(Object.hasOwn(before,'gpu'),false);
  const later=view.snapshot(stamp+20000);
  assert.equal(later.host.state,'stale');
  assert.equal(later.host.acquiredAt,stamp);
  view.observeHost({ts:stamp+21000});
  assert.equal(view.snapshot(stamp+21000).host.state,'failed');
  assert.equal(view.snapshot(stamp+21000).host.lastGood.acquiredAt,stamp);
});
test('an empty roster differs from a failed walk; unknown allowance requires no account',()=>{
  const view=createComposition();
  assert.equal(view.snapshot(stamp).sessions.state,'unknown');
  view.observeSessions([],{}, {},stamp);
  assert.equal(view.snapshot(stamp).sessions.state,'empty');
  view.observeSessions(null,null,null,stamp+10);
  assert.equal(view.snapshot(stamp+10).sessions.state,'failed');
  assert.equal(view.snapshot(stamp+10).sessions.lastAttempt.ok,false);
  assert.equal(view.snapshot(stamp).allowance.windows.length,0);
  const measured={generatedAt:stamp,claude:{observedAt:stamp,expiresAt:stamp+1000,
    windows:[{key:'five_hour',state:'fresh',usedPercent:100,label:'5h'}]}};
  assert.equal(allowanceOf(measured,stamp).windows[0].value,0);
  assert.equal(allowanceOf(measured,stamp+2000).windows[0].state,'stale');
  const window=measured.claude.windows[0];
  delete window.state;
  assert.equal(allowanceOf(measured,stamp).windows.length,0);
  window.state='fresh';
  delete measured.claude.observedAt;
  assert.equal(allowanceOf(measured,stamp).windows.length,0);
});
test('only the current literal native goal can be displayed on its session',()=>{
  const view=createComposition(), session={id:'cdharbor',codex:true,codexUuid:'harbor-1',name:'Harbor light'};
  const record=JSON.stringify({timestamp:new Date(stamp).toISOString(),type:'event_msg',payload:{type:'thread_goal_updated',goal:{objective:'  Find the blue lantern.  '}}});
  view.goal(session,record); view.observeSessions([session],{cdharbor:{}},{},stamp);
  assert.equal(view.snapshot(stamp).sessions.value[0].goal.text,'  Find the blue lantern.  ');
  assert.equal(recordedGoal('{"type":"user","message":"an inferred task"}'),null);
  assert.equal(recordedGoal(record+'\n{"type":"event_msg","payload":{"type":"thread_goal_cleared"}}'),null);
  view.observeSessions([{...session,codexIdentityVerified:false}],{cdharbor:{}},{},stamp);
  assert.equal(Object.hasOwn(view.snapshot(stamp).sessions.value[0],'goal'),false);
  view.observeSessions([{...session,codexUuid:'harbor-2'}],{cdharbor:{}},{},stamp);
  assert.equal(Object.hasOwn(view.snapshot(stamp).sessions.value[0],'goal'),false);
});
test('a changed question, missing native receipt or different target cannot confirm a reply',async()=>{
  const session={id:'cdharbor',uuid:'fictional-conversation',panePid:31,createdAt:stamp};
  const questions=[{question:'Which lantern?',options:[{label:'Blue'},{label:'Amber'}]}];
  const record=JSON.stringify({sessionId:session.uuid,message:{role:'assistant',content:[{id:'question-one',type:'tool_use',name:'AskUserQuestion',input:{questions}}]}});
  const active={needsInput:true,pendingAsk:{kind:'question',questions}};
  const other={kind:'question',questions:[{question:'Which sail?',options:[{label:'Green'}]}]};
  assert.equal(questionFor(session,record,{needsInput:true,pendingAsk:other}),null);
  const view=createComposition();
  view.observeQuestion(record,active);
  view.observeSessions([session],{cdharbor:{needsInput:true}},{cdharbor:active.pendingAsk},stamp);
  assert.equal(view.snapshot(stamp).sessions.value[0].question.text,'Which lantern?');
  view.observeSessions([session],{cdharbor:{needsInput:true}},{cdharbor:other},stamp);
  assert.equal(Object.hasOwn(view.snapshot(stamp).sessions.value[0],'question'),false);
  assert.equal(questionFor({...session,uuid:'another'},record,active),null);
  const observed=questionFor(session,record,active);
  assert.equal(observed.text,'Which lantern?');
  const request={tabId:session.id,generation:observed.generation,questionKey:observed.key,attemptId:'try-one',answer:{choice:0}};
  const target={...request,complete:true,runtime:'claude',open:{id:observed.key,type:'ask',questions}};
  let writes=0;
  const supply=async()=>{writes++;return {ok:true,receipt:{kind:'applied',source:'native-dialog',id:'pane-result',at:Date.now()}};};
  const changed=await deliver(request,{store:createReplyStore(),readCurrent:async()=>({...target,questionKey:'question-two'}),apply:supply});
  assert.equal(changed.ok,false); assert.equal(writes,0);
  const ambiguous=await deliver(request,{store:createReplyStore(),readCurrent:async()=>target,apply:async()=>({ok:true})});
  assert.equal(ambiguous.ok,false);
  const wrongSource=await deliver(request,{store:createReplyStore(),readCurrent:async()=>target,
    apply:async()=>({ok:true,receipt:{kind:'applied',source:'transport',id:'unverified',at:Date.now()}})});
  assert.equal(wrongSource.ok,false);
  const store=createReplyStore(), deps={store,readCurrent:async()=>target,apply:supply};
  const receipt=await deliver(request,deps);
  assert.equal(receipt.ok,true); assert.equal(receipt.questionKey,observed.key); assert.equal(receipt.tabId,session.id);
  await deliver(request,deps);
  assert.equal(writes,1);
});

test('the installation default, device choice and private admission select the public entry',()=>{
  const {createMount}=require('../lib/public-next/mount');
  function chosen(version,cookie,privateViewer=true,method='GET') {
    const view=createMount({root:__dirname,version,privateRequest:()=>privateViewer});
    return view.preferNext({method,headers:{cookie}});
  }
  assert.equal(chosen('1.2.0',''),false);
  assert.equal(chosen('2.0.0',''),true);
  assert.equal(chosen('2.0.0','scheme_public_interface=classic'),false);
  assert.equal(chosen('1.2.0','scheme_public_interface=next'),true);
  assert.equal(chosen('2.0.0','scheme_public_interface=invalid'),false);
  assert.equal(chosen('2.0.0','scheme_public_interface=next; scheme_public_interface=classic'),false);
  assert.equal(chosen('2.0.0','',false),false);
  assert.equal(chosen('2.0.0','',true,'POST'),false);
});
