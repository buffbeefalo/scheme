'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assets = new Set(require('./assets.json'));
const { createComposition, questionFor, generation } = require('./composition');
const { deliver } = require('./reply-delivery');
const { createDialogInput } = require('./dialogs');
const types = { '.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.html':'text/html','.txt':'text/plain' };
const routes = new Set(['/next','/next/','/next/now','/next/terminal','/next/settings','/next/settings/connect','/next/machines']);

function problemUrl(version, agent) {
  const families = [[/\b(?:Edg|EdgA|EdgiOS)\//, 'Edge'], [/\b(?:OPR|OPiOS)\//, 'Opera'],
    [/\b(?:Firefox|FxiOS)\//, 'Firefox'], [/\b(?:Chrome|CriOS)\//, 'Chrome'], [/\bSafari\//, 'Safari']];
  const browser = families.find(([token])=>token.test(agent))?.[1] || 'Unknown';
  const system = {linux:'Linux',darwin:'macOS',win32:'Windows',freebsd:'FreeBSD'}[process.platform] || 'Unknown';
  const release = typeof version === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}(?:-rc\.\d{1,4})?$/.test(version) ? version : 'Unknown';
  const url = new URL('https://github.com/buffbeefalo/scheme/issues/new');
  url.search = new URLSearchParams({template:'bug_report.yml',version:release,browser,system});
  return url.href.replaceAll('&','&amp;');
}

function createMount({ root, firstRun, observations, readCapabilities, lookup, readQuestion, tmux, privateRequest, control, json, version }) {
  const data = createComposition();
  const publicDir = path.join(root, 'public');
  function guard(req) { return privateRequest(req); }
  const send = (res, code, body) => { res.setHeader('Cache-Control','no-store'); return json(res,code,body); };
  async function capabilities() {
    return await readCapabilities();
  }
  async function connect() {
    if (typeof firstRun?.connectInfo !== 'function') throw Error('Connection details unavailable.');
    return await firstRun.connectInfo(observations());
  }
  async function current(id, admitted) {
    if (!admitted()) return null;
    const s = await lookup(id);
    if (!s || s.shell || s.local || s.codex) return null;
    const q = await readQuestion(s);
    return {tabId:id,generation:generation(s),questionKey:q?.key || null,complete:!!q, runtime:'claude',pid:s.panePid,
      open:q && { type:'ask',id:q.key,complete:true,questions:[{question:q.text,multiSelect:false,options:q.options.map(label=>({label}))}] } };
  }
  function pane(id) {
    return tmux(['display-message','-p','-t',id,'#{pane_pid}\t#{pane_current_command}']).then(result=>{
      const [pid,command] = result.stdout.trim().split('\t');
      return result.ok && pid && command === 'claude' ? {pid:Number(pid),claude:true} : null;
    });
  }
  async function answer(req, res, body) {
    const admitted = ()=>guard(req);
    if (!admitted()) return send(res,403,{ok:false,error:'Private access is required.'});
    const adapter = createDialogInput({tmux,pane,runtime:'claude',enabled:admitted,sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))});
    const receipt = await deliver(body, {readCurrent:id=>current(id,admitted),apply:adapter.applyReply});
    if (!admitted()) return send(res,403,{ok:false,error:'Private access is required.'});
    return send(res,receipt.ok ? 200 : 409,receipt);
  }
  async function handle(req,res,route) {
    if (!guard(req)) { send(res,403,{ok:false,error:'Private access is required.'}); return; }
    if (route === '/api/next/public' && req.method === 'GET') {
      const [cap,connection] = await Promise.all([capabilities(),connect()]);
      if (!guard(req)) return send(res,403,{ok:false});
      return send(res,200,{...data.snapshot(),capabilities:cap,connect:connection});
    }
    if (route === '/api/next/interface' && req.method === 'POST') {
      const result = await control(req,res,'termBody');
      if (!result.ok) return;
      const value = result.payload?.interface;
      if (!guard(req) || !['next','classic','default'].includes(value)) return send(res,400,{ok:false});
      res.setHeader('Set-Cookie','scheme_public_interface='+(value === 'default' ? '' : value)+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+(value === 'default' ? '0':'31536000'));
      return send(res,200,{ok:true,interface:value});
    }
    if (req.method !== 'GET') return send(res,405,{ok:false});
    const entry = routes.has(route);
    const file = entry ? 'next/index.html' : route.slice(1);
    if ((!entry && !assets.has(file)) || (route === '/next/machines' && !data.snapshot().host.lastGood)) {
      if (req.headers.accept?.includes('text/html') && !path.extname(route)) {
        res.writeHead(404,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        return res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Page unavailable · Scheme</title><h1>This page is unavailable.</h1><a href="/next/now">Return to Now</a></html>');
      }
      return send(res,404,{ok:false});
    }
    const bytes = await fs.promises.readFile(path.join(publicDir,file));
    if (!guard(req)) return send(res,403,{ok:false});
    res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
    res.end(entry ? bytes.toString('utf8').replace('SCHEME_PROBLEM_URL',problemUrl(version,req.headers['user-agent'])) : bytes);
  }
  function preferNext(req) {
    if (req.method !== 'GET' || !guard(req)) return false;
    const choices = (req.headers.cookie || '').split(';').map(x=>x.trim()).filter(x=>x.startsWith('scheme_public_interface='));
    return choices.length === 0 ? /^2\./.test(version) : choices.length === 1 && choices[0] === 'scheme_public_interface=next';
  }
  return {data,capabilities,connect,answer,handle,preferNext};
}
module.exports = {createMount,questionFor};
