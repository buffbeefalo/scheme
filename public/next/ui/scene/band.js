import { caption } from './caption.js';
import { svg, ring, sessionBody, serviceDiamond, highlightRows, tether } from './marks.js';
import { traffic } from './traffic.js';

export function band(panel, openSheet, signal, kind) {
  const session = kind === 'session', title = session ? 'Session list' : 'Service list';
  const sky = document.createElement('div'), tracks = svg('svg'), objects = document.createElement('div');
  const threads = svg('svg'), inventory = document.createElement('div');
  sky.className = 'solar-sky ' + (session ? 'scene-ribbon' : 'scene-arc');
  sky.setAttribute('role','region');
  sky.setAttribute('aria-label',title);
  tracks.classList.add('solar-tracks'); threads.classList.add('solar-threads');
  tracks.setAttribute('aria-hidden','true'); threads.setAttribute('aria-hidden','true');
  objects.className = 'solar-objects'; inventory.className = 'orbit-inventory';
  sky.append(tracks,threads,objects); panel.prepend(sky);
  const marks = new Map(), active = highlightRows(panel,signal,inventory);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  function open(invoker) { if (signal.aborted) return; list(); openSheet({title,content:inventory,invoker}); }
  const summary = caption(sky,title,open,signal);
  let data = {items:[],notice:''}, visible = true, frame = 0;
  function geometry() {
    frame = 0;
    const b = sky.getBoundingClientRect(), w = b.width, h = b.height;
    if (!w || !h) return;
    // A quadratic curve and its points use exactly the same coordinate system.
    const start = h * (session ? .68 : .8), control = h * (session ? .44 : -.12);
    tracks.replaceChildren(); threads.replaceChildren();
    for (const layer of [tracks,threads]) layer.setAttribute('viewBox','0 0 '+w+' '+h);
    ring(tracks,{d:'M0 '+start+' Q'+w/2+' '+control+' '+w+' '+start,class:session?'session-track':'service-track'});
    const anchors = new Map();
    data.items.forEach((item,i) => {
      const inset = Math.min(23,w/4);
      const x = inset + (w-2*inset)*(i+.5)/data.items.length, t = x/w;
      const y = start+2*(control-start)*t*(1-t);
      const node = marks.get(item.key);
      node.style.left = x+'px'; node.style.top = y+'px';
      node.style.setProperty('--phase',String(-i*4)+'s');
      node.classList.toggle('label-left',x>w/2);
      anchors.set(item.key,{x,y});
    });
    for (const row of panel.querySelectorAll('[data-scene-row][data-orbit-key]')) {
      const key = row.dataset.orbitKey, from = anchors.get(key), rect = row.getBoundingClientRect();
      if (!from || !rect.width) continue;
      const left = from.x < rect.left - b.left + rect.width/2;
      const x = (left ? rect.left : rect.right)-b.left, y = rect.top+rect.height/2-b.top;
      const rail = left ? x-8 : Math.min(w+8,x+16);
      const line = tether(threads,{key,from,to:{x,y},rail,phone:w<=600,edge:left?'left':'right'});
      line.classList.toggle('lit',active()===key);
    }
  }
  function schedule() {
    const asleep = signal.aborted || document.hidden || !visible;
    sky.classList.toggle('asleep',asleep);
    sky.classList.toggle('still',motion.matches || document.documentElement.classList.contains('calm'));
    if (asleep) { cancelAnimationFrame(frame); frame = 0; }
    else if (!frame) frame = requestAnimationFrame(geometry);
  }
  const resize = new ResizeObserver(schedule), seen = new IntersectionObserver(([entry]) => { visible=entry.isIntersecting; schedule(); });
  sky.addEventListener('scheme-snapshot', () => { cancelAnimationFrame(frame); geometry(); }, {signal});
  const prefs = new MutationObserver(schedule);
  resize.observe(panel); resize.observe(sky); seen.observe(sky);
  prefs.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  motion.addEventListener('change',schedule,{signal});
  document.addEventListener('visibilitychange',schedule,{signal});
  signal.addEventListener('abort',() => {
    seen.disconnect(); resize.disconnect(); prefs.disconnect(); cancelAnimationFrame(frame);
    data={items:[],notice:''}; sky.remove(); inventory.replaceChildren(); marks.clear();
  },{once:true});
  function list() {
    const prior = inventory.querySelector(':focus')?.dataset.orbitKey;
    const caption = document.createElement('p'); caption.textContent = data.notice;
    inventory.replaceChildren(caption);
    for (const item of data.items) {
      const row = document.createElement('a');
      row.className = 'orbit-index-item'; row.dataset.orbitKey = item.key;
      row.href = item.href; row.textContent = item.description; inventory.append(row);
      if (prior === item.key) row.focus({preventScroll:true});
    }
  }
  return {
    update(model) {
      if (signal.aborted) return;
      data = traffic(model,kind);
      const current = new Set();
      for (const item of data.items) {
        const old = marks.get(item.key), node = (session ? sessionBody : serviceDiamond)(item,old);
        if (!old) { objects.append(node); marks.set(item.key,node); }
        current.add(item.key);
      }
      for (const [id,node] of marks) if (!current.has(id)) { node.remove(); marks.delete(id); }
      summary.textContent = data.notice;
      sky.setAttribute('aria-label',title+'. '+data.notice);
      if (inventory.isConnected) list();
      schedule();
    },
    open,
  };
}
