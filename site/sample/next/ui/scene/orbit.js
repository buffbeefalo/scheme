import { element } from '../components.js';
import { renderTrace } from '../traces.js';
import { sun, paintSun } from './sun.js';
import { svg, ring, tether, sessionBody, serviceDiamond, highlightRows } from './marks.js';

const fullTurn = 2 * Math.PI;

export function createOrbitScene(panel, openSheet, signal, frame) {
  const sky=element('div','solar-sky'), stars=element('canvas','solar-stars');
  const tracks=svg('svg'), threads=tracks.cloneNode();
  tracks.classList.add('solar-tracks'); threads.classList.add('solar-threads');
  for (const layer of [stars,tracks,threads]) layer.setAttribute('aria-hidden','true');
  sky.setAttribute('role','region');sky.setAttribute('aria-label','Machines and their orbits');
  const surfaces=element('div','solar-surfaces'), objects=element('div','solar-objects');
  sky.append(stars,tracks,surfaces,threads,objects);
  panel.prepend(sky);
  const inventory=element('div','orbit-inventory');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const nodes=new Map(), faces=new Map();
  let projection = frame;
  const activeKey=highlightRows(panel,signal,inventory);
  let model={hosts:[],bodies:[]}, resizeFrame=0, paintFrame=0, visible=true, area='';
  const still=()=>motion.matches||document.documentElement.classList.contains('calm');
  const asleep=()=>document.hidden||!visible||signal.aborted;
  function motionState() {
    sky.classList.toggle('asleep',asleep()); sky.classList.toggle('still',still());
    if(asleep()) { cancelAnimationFrame(resizeFrame);cancelAnimationFrame(paintFrame);resizeFrame=paintFrame=0; }
    else { measureSoon(); paintSoon(); }
  }
  const options={signal};
  objects.addEventListener('click',e=>{
    const target=e.target.closest('.orbit-body');
    if(!target || !e.detail || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)return;
    const hits=document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest('.orbit-body')).filter(Boolean);
    if(new Set(hits).size<2)return;
    e.preventDefault();
    indexContent();openSheet({title:'Orbit list',content:inventory,invoker:target});
  },options);
  document.addEventListener('visibilitychange',motionState,options);
  motion.addEventListener('change',motionState,options);
  const preferences=new MutationObserver(motionState);
  preferences.observe(document.documentElement,{attributes:true,attributeFilter:['class','data-theme']});
  const visibility=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;motionState();});
  visibility.observe(sky);
  const observer=new ResizeObserver(measureSoon);
  observer.observe(panel);
  const needs=panel.querySelector('#needs-you');
  if(needs) observer.observe(needs);
  document.fonts.ready.then(measureSoon);
  signal.addEventListener('abort',()=>{
    observer.disconnect();visibility.disconnect();preferences.disconnect();
    cancelAnimationFrame(resizeFrame);cancelAnimationFrame(paintFrame);
    model={hosts:[],bodies:[]};inventory.replaceChildren();sky.remove();nodes.clear();faces.clear();
  },{once:true});
  panel.addEventListener('pointermove',e=>{
    if(still()||asleep()||e.pointerType!=='mouse')return;
    sky.style.setProperty('--parallax-x',((e.clientX/innerWidth-.5)*4).toFixed(1)+'px');
    sky.style.setProperty('--parallax-y',((e.clientY/innerHeight-.5)*3).toFixed(1)+'px');
  },options);
  function paintSoon() {
    if(asleep()||paintFrame||!model.hosts.some(h=>h.state!=='covered'&&!faces.get(h.key)?.painted))return;
    // The labels, the fallback disc and the actions have already had a paint.
    paintFrame=requestAnimationFrame(()=>{paintFrame=requestAnimationFrame(()=>{
      paintFrame=0;
      if(asleep())return;
      for(const face of faces.values()) paintSun(face,asleep);
    });});
  }
  function face(host,i) {
    const prior=faces.get(host.key), f=sun(host,i>0,prior);
    if(!prior){surfaces.append(f.node);faces.set(host.key,f);}
    return f;
  }
  function marker(item) {
    let node=nodes.get(item.key);
    if(item.kind!=='machine') {
      const mark=item.kind==='service'?serviceDiamond:sessionBody;
      const body=mark(item,node);
      if(!node){objects.append(body);nodes.set(item.key,body);}
      return body;
    }
    if(!node) {
      node=element('a','solar-label');
      node.dataset.orbitKey=item.key;node.dataset.orbitKind=item.kind;
      const line=element('span','sun-line');
      line.append(element('span','sun-reading'),element('span','sun-history'));
      node.append(element('span','sun-name'),line,element('span','sun-facts'));
      objects.append(node);nodes.set(item.key,node);
    }
    node.href=item.href;node.dataset.state=item.state;node.dataset.host=item.host||'';
    node.firstChild.textContent=item.name;
    const line=node.querySelector('.sun-reading'), history=node.querySelector('.sun-history');
    if(line.dataset.value!==item.reading) {
      line.dataset.value=item.reading;
      if(item.reading.endsWith(' °C'))line.replaceChildren(item.reading.slice(0,-3),element('small','',' °C'));
      else line.textContent=item.reading;
      if(!still()&&!asleep()&&item.state!=='covered')line.animate([{transform:'translateY(.13em)',opacity:.65},{transform:'none',opacity:1}],{duration:180});
    }
    const trace=item.trace.filter(b=>b.samples>0 && Number.isFinite(b.last));
    const signature=trace.length ? JSON.stringify([item.window, item.trace.map(b=>[b.from,b.to,b.samples,b.last])]) : '';
    if(history.dataset.trace!==signature) {
      history.dataset.trace=signature;
      history.replaceChildren(); delete history.dataset.words;
      if(trace.length) {
        const chart=renderTrace(item.trace,{from:Math.floor(item.window.from),to:Math.floor(item.window.to),complete:false},v=>v+' °C');
        history.append(chart);
        history.dataset.words=chart.querySelector('[role="img"]').getAttribute('aria-label');
      }
    }
    node.setAttribute('aria-label',[item.description,history.dataset.words].filter(Boolean).join('. '));
    const caption=node.lastChild;
    if(caption.dataset.words!==item.facts) {
      caption.dataset.words=item.facts;
      caption.replaceChildren(...item.facts.split(' · ').map(text=>element('span','',text)));
    }
    return node;
  }
  function indexContent() {
    const prior=inventory.querySelector('a:focus')?.dataset.orbitKey;
    const all=[...model.hosts,...model.bodies], frag=document.createDocumentFragment();
    for(const [kind,title] of [['machine','Machines'],['session','Sessions'],['service','Services']]) {
      const group=all.filter(item=>item.kind===kind);
      if(!group.length)continue;
      frag.append(element('h3','',title));
      for(const item of group) {
        const link=element('a','orbit-index-item',nodes.get(item.key)?.getAttribute('aria-label')||item.description);
        link.href=item.href;link.dataset.orbitKey=item.key;frag.append(link);
      }
    }
    if(model.notice)frag.append(element('p','note',model.notice));
    else if(!all.length)frag.append(element('p','note','No readings are available.'));
    inventory.replaceChildren(frag);
    if(prior)inventory.querySelector('[data-orbit-key="'+CSS.escape(prior)+'"]')?.focus({preventScroll:true});
  }
  function update(next) {
    if(signal.aborted)return;
    model=next;
    const current=new Set();
    for(const [i,host] of model.hosts.entries()){face(host,i);marker(host);current.add(host.key);}
    for(const item of model.bodies){marker(item);current.add(item.key);}
    for(const [key,node] of nodes)if(!current.has(key)){node.remove();nodes.delete(key);}
    for(const [key,f] of faces)if(!current.has(key)){f.node.remove();faces.delete(key);}
    if(inventory.isConnected)indexContent();
    measureSoon();paintSoon();
  }
  function measureSoon() {
    if(!asleep()&&!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;if(!asleep())layout();});
  }
  sky.addEventListener('scheme-snapshot', () => {
    cancelAnimationFrame(resizeFrame); resizeFrame=0; layout();
  }, {signal});
  function scatter(w,h) {
    const ratio=Math.min(devicePixelRatio||1,2),stamp=[w,h,ratio,document.documentElement.dataset.theme].join('/');
    if(area===stamp)return;
    area=stamp; stars.width=Math.round(w*ratio); stars.height=Math.round(h*ratio);
    const c=stars.getContext('2d');c.scale(ratio,ratio);
    const light=document.documentElement.dataset.theme==='light';
    let seed=179;
    const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
    for(let i=0;i<w*h/1540;i++){
      const x=random()*w,y=random()*h,r=.22+.55*random();
      c.fillStyle=(light?'rgba(85,64,105,':'rgba(210,213,252,')+(.12+random()*(light?.28:.45))+')';
      c.beginPath();c.arc(x,y,r,0,fullTurn);c.fill();
    }
  }
  function layout() {
    const bounds=sky.getBoundingClientRect(), w=bounds.width,h=bounds.height;
    if(!w||!h)return;
    const phone=w<=600,fold=w<=1100&&!phone;
    const phoneNow = !projection && panel.id === 'view-now' && matchMedia('(max-width:904px) and (pointer:coarse)').matches;
    const geo=phoneNow ? [[w*.25,48,Math.min(86,w*.18)],[w*.74,54,Math.min(63,w*.115)]] : projection ? projection(w,phone,fold) : phone?[[1.055*w,53,.415*w],[.181*w,112,17]]:fold?[[.99*w,28,.337*w],[.46*w,127,21]]:[[.986*w,16,Math.min(.343*w,567)],[.441*w,164,27]];
    scatter(w,h); tracks.replaceChildren();threads.replaceChildren();
    for(const layer of [tracks,threads])layer.setAttribute('viewBox','0 0 '+w+' '+h);
    sky.dataset.lit=String(model.hosts.some(h=>h.state!=='covered'));
    for(let i=geo.length;i<model.hosts.length;i++) geo.push([w*(i-.5)/model.hosts.length,h*.34,phone?14:22]);
    const anchors=new Map(), obstacles=[];
    function obstacle(el) {
      if(!el?.checkVisibility())return;
      const b=el.getBoundingClientRect();
      obstacles.push([b.left-bounds.left-4,b.top-bounds.top-5,b.right-bounds.left+4,b.bottom-bounds.top+5]);
    }
    for(const el of panel.querySelectorAll('.solar-heading h1,.solar-heading p,#needs-you,.orbit-panel,[data-scene-obstacle]'))obstacle(el);
    for(const [i,host] of model.hosts.entries()) {
      const [x,y,r]=geo[i],f=faces.get(host.key),n=nodes.get(host.key);
      f.node.style.width=f.node.style.height=(r*2)+'px';
      f.node.style.left=(x-r)+'px';f.node.style.top=(y-r)+'px';
      const lx=i?(phone?Math.max(17,x-46):x+(fold?24:38)):(phone?.458*w:fold?.765*w:.738*w);
      const hotExtra=host.state==='hot'&&!phone?r*.036:0;
      const ly=i?(phone?y+34:y-(fold?58:77)):(phone?76:y+r+hotExtra+(fold?6:-24));
      const labelX=phoneNow ? (i ? .56 : .09)*w : projection ? lx-(phone?(i?0:32):i?(fold?152:187):0) : lx;
      const labelY=phoneNow ? (phone ? 128 : 145) : projection ? ly+(phone?(i?0:12):i?(fold?-34:-24):0) : ly;
      n.style.left=labelX+'px';n.style.top=labelY+'px'; n.dataset.far=String(i>0);obstacle(n);
      const angle=i?(phone?1.92:-.85):(phone?2.95:2.08);
      const sx=x+Math.cos(angle)*r*1.02,sy=y+Math.sin(angle)*r*1.02;
      svg('path',{d:'M'+sx+' '+sy+' Q'+sx+' '+labelY+' '+labelX+' '+(labelY+7),class:'sun-leader'},threads);
      anchors.set(host.key,{x:labelX,y:labelY+12});
    }
    const groups=new Map(), placed=[];
    for(const item of model.bodies) {
      const key=JSON.stringify([item.host,item.kind]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(item);
    }
    for(const group of groups.values()) {
      const first=group[0],i=model.hosts.findIndex(host=>host.id===first.host),service=first.kind==='service';
      const [cx,cy,r]=geo[Math.max(0,i)];
      const free=i<0;
      const rx=free?w*(phone?1.04:.82):i?w*(phone?.23:.11)*(service?1.38:1):w*(phone?.71:.518)*(service?1.32:1);
      const ry=free?(phone?245:Math.min(w*.46,695)):i?rx*(phone?.31:.26):r+(service?155:52);
      const ox=free?w*(phone?.91:.97):cx,oy=free?(phone?-5:-56):cy,tilt=free?.15:i?-.225:.155;
      const band=(track,a)=>{
        const x=Math.cos(a)*rx*(1+.085*track),y=Math.sin(a)*ry*(1+.09*track);
        return {x:ox+x*Math.cos(tilt)-y*Math.sin(tilt),y:oy+x*Math.sin(tilt)+y*Math.cos(tilt)};
      };
      for(let j=0;j<Math.min(2,group.length);j++)ring(tracks,{cx:ox,cy:oy,rx:rx*(1+.085*j),ry:ry*(1+.09*j),
        transform:'rotate('+tilt*180/Math.PI+' '+ox+' '+oy+')',class:free?'free-track':service?'service-track':'session-track'});
      const ordered=[...group].sort((a,b)=>Number(b.call)-Number(a.call));
      ordered.forEach((item,j)=>{
        const n=nodes.get(item.key),track=j%2;
        const radius=n.offsetWidth/2;
        const base=free?(phone?2.06:1.94)+j*.24:i?(phone?1.35:.88)+j*.97:2.24+(j%4)*.21-(j%3)*.29;
        let best,cost=Infinity;
        for(let k=0;k<576;k++) {
          const angle=base+(k%2?1:-1)*Math.ceil(k/2)*fullTurn/144,pt=band(track+[0,1,-1,2][Math.floor(k/144)],angle);
          const size=item.call?Math.min(150,n.firstChild.textContent.length*(phone?6.1:6.5)+13):5;
          const labelLeft=pt.x+size+10>w?pt.x-size-7:pt.x+7;
          const overlaps=(a,b,c,d)=>obstacles.some(([l,t,r,bt])=>a<r&&b>l&&c<bt&&d>t);
          let penalty=pt.x<7||pt.x>w-7||pt.y<(phone?64:78)||pt.y>Math.min(h-28,innerHeight-(phone?76:18))?10000:0;
          if(geo.slice(0,model.hosts.length).some(([x,y,r])=>Math.hypot(pt.x-x,pt.y-y)<r+4))penalty+=900;
          if(overlaps(pt.x-radius,pt.x+radius,pt.y-radius,pt.y+radius))penalty+=1600;
          if (item.call && model.hosts.length > 1) {
            const [farX,farY,farRadius] = geo[1];
            const dx = Math.max(labelLeft-farX, 0, farX-(labelLeft+size));
            const dy = Math.max(pt.y-11-farY, 0, farY-(pt.y+11));
            if (Math.hypot(dx,dy) < farRadius+4) penalty += 1800;
          }
          if(item.call&&(labelLeft<3||labelLeft+size>w-3||overlaps(labelLeft,labelLeft+size,pt.y-9,pt.y+10)))penalty+=500;
          const blocked=placed.some(p=>Math.abs(pt.x-p.x)<radius+p.radius && Math.abs(pt.y-p.y)<radius+p.radius);
          if(blocked)penalty+=3000;
          penalty+=k*.02;
          if(penalty<cost){best={...pt,labelLeft,size,radius};cost=penalty;}
          if(penalty===0)break;
        }
        if(!best)return;
        if (placed.some(p => Math.abs(best.x-p.x)<radius+p.radius && Math.abs(best.y-p.y)<radius+p.radius) || item.call && cost>=1600) {
          const trackPoint=best;
          let distance=Infinity;
          for(let y=80+radius;y<Math.min(h,innerHeight-70)-radius;y+=radius) {
            for(let x=radius;x<=w-radius;x+=radius) {
              if(obstacles.some(([l,t,r,b])=>x+radius>l && x-radius<r && y+radius>t && y-radius<b))continue;
              const left=x+best.size+10>w?x-best.size-7:x+7;
              if(item.call && geo.slice(0,model.hosts.length).some(([cx,cy,r])=>
                Math.hypot(Math.max(left-cx,0,cx-left-best.size),Math.max(y-12-cy,0,cy-y-12))<r+8))continue;
              const d=Math.hypot(x-trackPoint.x,y-trackPoint.y);
              if(d<distance){distance=d;best={...trackPoint,x,y,labelLeft:x+trackPoint.size+10>w?x-trackPoint.size-7:x+7};}
            }
          }
          if(Number.isFinite(distance))svg('path',{d:'M'+trackPoint.x+' '+trackPoint.y+' L'+best.x+' '+best.y,class:'session-track'},tracks);
        }
        n.style.left=best.x+'px';n.style.top=best.y+'px';
        n.style.setProperty('--phase',String(-j*4)+'s');
        n.classList.toggle('label-left',best.labelLeft<best.x);
        anchors.set(item.key,best);placed.push(best);
        obstacles.push([best.x-radius,best.y-radius,best.x+radius,best.y+radius]);
        if(item.call)obstacles.push([best.labelLeft-3,best.y-11,best.labelLeft+best.size+3,best.y+12]);
      });
    }
    const rows=panel.querySelectorAll('#needs-you li[data-orbit-key], #remaining-needs li[data-orbit-key], [data-scene-row][data-orbit-key]');
    for(const [i,row] of [...rows].entries()) {
      const key=row.dataset.orbitKey,pt=anchors.get(key),r=row.getBoundingClientRect();
      if(!pt||!r.width)continue;
      const ex=r.right-bounds.left,ey=r.top+r.height/2-bounds.top;
      if(ey>h)continue;
      const rail=phone?w-8-(i%6)*2:ex+20+(i%5)*12;
      const path=tether(threads,{key,id:row.dataset.key,from:pt,to:{x:ex,y:ey},rail,phone});
      path.classList.toggle('lit',activeKey()===key);
    }
  }
  motionState();
  return { update, project(next = frame) { if (!signal.aborted) { projection = next; layout(); } },
    open(invoker) { if(signal.aborted)return; indexContent();openSheet({title:'Orbit list',content:inventory,invoker}); } };
}
