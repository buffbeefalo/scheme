import { element, button } from './ui/components.js';
import { link, now, sessions, machine, allowance } from './views.js';

const page = document.querySelector('#page'), nav = document.querySelector('#bar nav');
const search = document.querySelector('input[type=search]'), matches = document.querySelector('#matches');
const route = location.pathname.split('/')[2] || 'now';
const address = new URL(location.href);
let target = address.searchParams.get('id'), slot = address.searchParams.get('view');
if (route === 'terminal' && (target || slot)) {
  address.searchParams.delete('id');
  address.searchParams.delete('view');
  history.replaceState(null,'',address);
}
let nativeOpen = false, answering = false, navKey = '', settingsKey = '', titles = [];
const appearance = matchMedia('(prefers-color-scheme: light)');
function followTheme() { document.documentElement.dataset.theme = appearance.matches ? 'light' : 'dark'; }
followTheme();
appearance.addEventListener('change',followTheme);
let nowLife, updateNow;
function discover(data) {
  const entries = data.destinations.map(d=>({...d,href:'/next/'+d.id}));
  const phone = matchMedia('(pointer:coarse) and (max-width:904px)').matches;
  const next = JSON.stringify([phone,entries]);
  if (next === navKey) return;
  navKey = next;
  titles = [...entries,{label:'Connect',href:'/next/settings/connect'}];
  function item(d) {
    const a = link(phone && d.id === 'machines' ? 'Machines' : d.label,d.href);
    if (d.id === route) a.setAttribute('aria-current','page');
    return a;
  }
  nav.replaceChildren(...entries.filter(d=>!phone || d.id !== 'settings').map(item));
  if (phone) {
    const more = element('details','phone-more');
    more.append(element('summary','','More'));
    for (const d of entries.filter(d=>d.id === 'settings')) more.append(item(d));
    more.append(link('Connect','/next/settings/connect'));
    nav.append(more);
  }
  search.oninput = ()=> {
    const q = search.value.trim().toLowerCase();
    matches.replaceChildren(...titles.filter(d=>d.label.toLowerCase().includes(q)).map(d=>link(d.label,d.href)));
  };
  search.oninput();
}
async function request(url, body) {
  const response = await fetch(url,{method:body ? 'POST' : 'GET',cache:'no-store',
    ...(body && {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
  if (response.status === 403 || response.status === 503) {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith('cd-draft')) sessionStorage.removeItem(key);
    if (nativeOpen) location.replace('/classic');
    nav.replaceChildren(); matches.replaceChildren(); titles = []; navKey = '';
  }
  if (!response.ok) throw Error('Could not complete this request.');
  return await response.json();
}
function ask(row, record, opener) {
  opener.remove(); answering = true;
  const prompt = row.question, controls = element('fieldset'), status = element('p');
  controls.append(element('legend','',row.name+' — '+prompt.text));
  const cancel = button('Back to sessions',{onClick:()=>{ answering = false; void refresh(); }});
  for (const [index,choice] of prompt.options.entries()) controls.append(button(choice,{onClick:async ()=>{
    controls.disabled = true;
    const attemptId = crypto.randomUUID();
    try {
      const r = await request('/api/term/respond',{tabId:row.id,generation:prompt.generation,questionKey:prompt.key,attemptId,answer:{choice:index}});
      const confirmed = r.ok === true && r.tabId === row.id && r.generation === prompt.generation && r.questionKey === prompt.key && r.attemptId === attemptId &&
        r.receipts?.some(proof=>proof.kind === 'applied' && proof.source === 'native-dialog');
      status.textContent = confirmed ? 'Answer applied to '+row.name+'.' : 'Answer unconfirmed. Check '+row.name+' in Terminal.';
    } catch { status.textContent = 'Answer unconfirmed. Check '+row.name+' in Terminal.'; }
  }}));
  status.setAttribute('role','status');
  record.append(controls,status,cancel);
}
async function openShell(control) {
  control.disabled = true;
  try {
    const r = await request('/api/term/sessions',{shell:true,label:'Shell'});
    const id = r.session?.id || r.id;
    if (!id) throw Error();
    target = id;
    await refresh();
  } catch { page.append(element('p','','Shell could not be opened. Check Sessions before trying again.')); }
}
async function attach(model) {
  if (nativeOpen) return;
  const row = model.sessions.value?.find(s=>target ? s.id===target : s.slot===slot);
  if (!row || model.sessions.state !== 'fresh') { page.replaceChildren(element('p','','Checking the selected session…'),link('All sessions','/next/terminal')); return; }
  nativeOpen = true;
  const css = ['/vendor/xterm.css','/next/views/terminal/cockpit.css','/vendor/terminal-theme.css','/next/views/terminal/workspace.css'];
  for (const href of css) { const l=document.createElement('link'); l.rel='stylesheet'; l.href=href; document.head.append(l); }
  const response = await fetch('/next/views/terminal/cockpit.html',{cache:'no-store'});
  if (!response.ok) throw Error();
  const template = document.createElement('template');
  template.innerHTML = await response.text();
  page.replaceChildren(template.content);
  document.body.classList.add('term-tab');
  const view = document.getElementById('view-terminal');
  view.dataset.session=row.id;
  view.hidden=false; view.classList.add('active'); view.setAttribute('aria-label','Terminal for '+row.name);
  view.removeAttribute('aria-labelledby');
  for (const file of ['/vendor/xterm.js','/vendor/addon-fit.js','/vendor/addon-search.js','/next/views/terminal/workspace.js','/next/views/terminal/native.js']) {
    await new Promise((ok,fail)=>{const s=document.createElement('script');s.onload=ok;s.onerror=fail;s.src=file;document.head.append(s);});
  }
  await window.CommandDeckTerminal.activate();
  if (window.CommandDeckTerminal.activeSessionId() !== row.id) { location.replace('/next/terminal'); return; }
  const reader = button('Read '+row.name,{onClick:()=>document.getElementById(matchMedia('(pointer:coarse)').matches ? 'cd-read' : 'cd-copytext')?.click()});
  const destinations = element('details','terminal-destinations');
  destinations.append(element('summary','','Pages'));
  for (const item of titles) destinations.append(link(item.label,item.href));
  nav.replaceChildren(link('All sessions','/next/terminal'),reader,destinations);
}
const reportProblem = () => document.querySelector('#problem-report').content.cloneNode(true);
function settings(model) {
  const panel = element('section','public-section');
  panel.append(element('h1','','Settings'),element('h2','','Interface'),link('Previous interface','/classic'));
  for (const [value,label] of [['next','Open the new interface on this device'],['classic','Open the previous interface on this device'],['default','Use the installation default']])
    panel.append(button(label,{onClick:async ()=>{await request('/api/next/interface',{interface:value});location.assign('/');}}));
  const info = model.connect;
  panel.append(element('h2','','Connect'));
  panel.append(link('Open on this computer',info.urls?.localhost || location.origin));
  if (info.configuredUrl) panel.append(link('Open configured private address',info.configuredUrl));
  if (info.routeMessage) panel.append(element('p','',info.routeMessage));
  if (info.setup) panel.append(element('code','',info.setup));
  const erased = element('p');
  erased.setAttribute('role','status');
  panel.append(element('h2','','Privacy'),button('Forget session selections',{onClick:()=>{
    try {
      const keys = ['cd-active','cd-seen','scheme-next:v1:private:cd-active','scheme-next:v1:private:cd-seen'];
      for (const area of [localStorage,sessionStorage]) for (const key of keys) area.removeItem(key);
      erased.textContent='Session selections cleared in this browser tab.';
    } catch { erased.textContent='Could not clear session selections in this browser tab.'; }
  }}),erased,element('h2','','Help'),reportProblem());
  return panel;
}
async function refresh() {
  try {
    const model = await request('/api/next/public');
    discover(model);
    if (answering || nativeOpen) return;
    if (route === 'terminal' && (target || slot)) { await attach(model); return; }
    if (route === 'settings') {
      const key = JSON.stringify(model.connect);
      if (key !== settingsKey || !page.querySelector('section')) {
        page.replaceChildren(settings(model));
        settingsKey = key;
      }
      return;
    }
    if (route === 'machines') { page.replaceChildren(machine(model.host,model.gpu,model.temperature)); return; }
    if (route === 'now') {
      if (!updateNow) {
        nowLife = new AbortController();
        updateNow = now(page,{signal:nowLife.signal});
      }
      updateNow(model);
      return;
    }
    if (route === 'terminal') {
      const first = button('Open first Shell',{onClick:()=>openShell(first)});
      const available = model.capabilities?.runtimes?.shell;
      first.textContent = model.sessions.state === 'empty' ? 'Open first Shell' : 'Open a Shell';
      first.disabled = available?.available !== true;
      page.replaceChildren(element('h1','','Terminal'),first);
      if (first.disabled) page.append(element('p','',available?.reason || 'Shell availability could not be checked.'));
      page.append(sessions(model.sessions,true,ask),allowance(model.allowance),element('p','','Raw Terminal is available for installed programs. Threaded chat needs a supported runtime adapter.'));
    }
  } catch {
    nowLife?.abort(); updateNow = null;
    page.replaceChildren(element('p','','Could not read this computer.'),link('Previous interface','/classic'),reportProblem());
  }
}
async function watch() {
  if (document.visibilityState !== 'hidden') await refresh();
  setTimeout(watch,2000);
}
void watch();
