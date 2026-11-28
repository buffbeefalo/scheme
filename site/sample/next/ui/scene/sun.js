import { element } from '../components.js';

const fullTurn = 2 * Math.PI;
const solarPalette = [[52,13,37],[123,36,43],[187,68,41],[235,107,50],[255,157,71],[255,200,113],[255,231,172],[255,249,224]];
let solarMaterial;

function noiseLattice() {
  // The study's PCG64 sequence, in little-endian words. The same lattice is sampled
  // on the GPU and in the software renderer, so the penumbrae stay in the same places.
  let state = [15054,30121,8342,4931,5355,39575,14886,55037], next = new Uint16Array(8);
  const multiplier = [63045,40908,57188,17285,23972,8134,60677,9056];
  const increment = [58803,16446,52278,38504,41751,47696,59076,23086];
  const noise = new Uint8Array(1024 * 1024);
  for (let i = 0; i < noise.length; i += 2) {
    let carry = 0;
    for (let k = 0; k < 8; k++) {
      let sum = increment[k] + carry;
      for (let j = 0; j <= k; j++) sum += state[j] * multiplier[k-j];
      next[k] = sum & 65535;
      carry = Math.floor(sum / 65536);
    }
    [state, next] = [next, state];
    let low = (state[0] ^ state[4]) | ((state[1] ^ state[5]) << 16);
    let high = (state[2] ^ state[6]) | ((state[3] ^ state[7]) << 16);
    const turn = state[7] >>> 10;
    if (turn >= 32) [low, high] = [high, low];
    const n = turn & 31;
    noise[i] = (n ? (low >>> n) | (high << (32-n)) : low) >>> 24;
    noise[i+1] = (n ? (high >>> n) | (low << (32-n)) : high) >>> 24;
  }
  return noise;
}

const photosphere = `precision highp float;
uniform sampler2D lattice;
varying vec2 point;
float randomAt(vec2 i) {return texture2D(lattice,(mod(i,1024.)+.5)/1024.).r;}
float noise(vec2 p,float seed) {
  vec2 i=mod(floor(p)+seed*vec2(71.,29.),1023.), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(randomAt(i),randomAt(i+vec2(1,0)),f.x),
             mix(randomAt(i+vec2(0,1)),randomAt(i+vec2(1)),f.x),f.y);
}
float field(vec2 p,float scale,float seed) {
  float total=0., weight=1.;
  for(int i=0;i<4;i++) {
    total+=weight*noise(p*scale+float(i)*vec2(19.,31.),seed+float(i));weight*=.51;scale*=2.05;
  }
  return total/1.902751;
}
vec2 swirl(vec2 p,vec2 center,float width,float spin) {
  vec2 d=p-center;float a=spin*exp(-dot(d,d)/(2.*width*width));
  return center+mat2(cos(a),sin(a),-sin(a),cos(a))*d;
}
float spot(vec2 p,vec2 center,vec2 size) {
  vec2 d=(p-center)/size;float r=dot(d,d);
  return .31*exp(-.65*r)+.12*exp(-.12*r);
}
void main() {
  vec2 xy=vec2(point.x,-point.y);float r=length(xy),z=sqrt(max(0.,1.-r*r));
  vec2 globe=vec2(atan(xy.x,z+.00001),asin(clamp(xy.y,-1.,1.)));
  vec2 p=globe+vec2(.17*globe.y,-.18*globe.x);
  p=swirl(p,vec2(-.86,.38),.32,2.2);p=swirl(p,vec2(-.32,.73),.23,-2.7);
  p=swirl(p,vec2(-.62,-.20),.36,1.6);p=swirl(p,vec2(.37,.14),.47,-2.2);
  p=swirl(p,vec2(-.33,.15),.17,-1.7);p=swirl(p,vec2(.19,.84),.2,-1.1);
  float slow=field(p,2.1,5.),mid=field(p,3.7,2.);
  vec2 q=p+vec2(.31*slow+.11*mid,.37*mid-.18*slow);
  float curl=field(q,7.6,12.),fine=field(q,14.,14.);
  q+=vec2(.063*curl,.069*fine);
  float strands=field(q*vec2(1.8,.71),10.,11.),coarse=field(q,3.,4.);
  float vein=pow(max(0.,1.-abs(strands-.50)*12.),3.);
  float hair=pow(max(0.,1.-abs(field(q*vec2(1.25,.72)+vec2(.11*strands,0),24.,10.)-.56)*13.),3.);
  float lanes=pow(max(0.,1.-abs(coarse-.52)*7.),4.);
  vec2 grain=(globe+vec2(curl*.013,fine*.014))*192.,cellId=floor(grain);
  float first=8.,second=8.;
  for(int j=-1;j<=1;j++){for(int i=-1;i<=1;i++){
    vec2 offset=vec2(i,j),id=cellId+offset;
    vec2 v=offset+.15+.7*vec2(randomAt(id),randomAt(id+vec2(149.,193.)))-fract(grain);
    float d=dot(v,v);second=min(second,max(first,d));first=min(first,d);
  }}
  float cell=min(1.,(sqrt(second)-sqrt(first))*4.);
  float arc=sin((q.y*12.1+q.x*2.4+strands*.57+curl*.66+.085*hair)*28.2743);
  float light=.34+.22*z-.012*xy.x-.007*xy.y+.72*(slow-.5)+.4*(coarse-.5)+.28*(strands-.5);
  light+=.13*vein+.055*lanes+.055*hair+.09*(cell-.5)+.055*arc*clamp((field(p,2.2,6.)-.36)*3.,0.,1.)+.072*(fine-.5);
  vec2 surface=globe+vec2(.011*curl,.012*strands);
  light-=spot(surface,vec2(-.55,.20),vec2(.034,.019))+spot(surface,vec2(-.503,.212),vec2(.019,.013))
       +spot(surface,vec2(-.68,.54),vec2(.024,.018))+spot(surface,vec2(.31,-.21),vec2(.039,.027))
       +spot(surface,vec2(-.14,.68),vec2(.028,.014));
  light=.49+(light-.49)*.91+.235*(field(globe+vec2(.10*slow,.08*mid),13.,24.)-.5)
        +.20*(field(globe+vec2(strands*.038,slow*.037),43.,22.)-.5)+.063*(cell-.57);
  light+=.125*exp(-max(0.,1.-r)/.009)+.025*(randomAt(gl_FragCoord.xy)-.5);
  gl_FragColor=vec4(vec3(clamp((light-.12)*1.51,0.,1.)),1.);
}`;

function renderMaterial(canvas, lattice) {
  const gl = canvas.getContext('webgl', { alpha:false, antialias:false, depth:false, preserveDrawingBuffer:true });
  if (!gl) return false;
  const program = gl.createProgram();
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, 'attribute vec2 xy; varying vec2 point; void main(){point=xy;gl_Position=vec4(xy,0.,1.);}'], [gl.FRAGMENT_SHADER, photosphere]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return false;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const attr = gl.getAttribLocation(program, 'xy');
    gl.enableVertexAttribArray(attr); gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.LUMINANCE,1024,1024,0,gl.LUMINANCE,gl.UNSIGNED_BYTE,lattice);
    for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,key,gl.NEAREST);
    gl.viewport(0,0,canvas.width,canvas.height); gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    return !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
  } catch { return false; }
}

async function makeMaterial() {
  const canvas = document.createElement('canvas'), grey = document.createElement('canvas');
  const noise = noiseLattice();
  canvas.width = canvas.height = grey.width = grey.height = Math.min(1136, Math.max(512, Math.ceil(innerWidth*.79)));
  const c = grey.getContext('2d', {willReadFrequently:true});
  if (renderMaterial(canvas,noise)) {
    c.drawImage(canvas,0,0);
    canvas.getContext('webgl').getExtension('WEBGL_lose_context')?.loseContext();
  } else {
    grey.width = grey.height = Math.min(grey.width,740);
    const { softwareMaterial } = await import('./software.js');
    softwareMaterial(grey,noise);
  }
  const size=grey.width, frame=c.getImageData(0,0,size,size), colors=new Uint8ClampedArray(256*4);
  for (let i=0;i<256;i++) {
    const n=i*7/255,j=Math.min(6,Math.floor(n));
    for (let k=0;k<3;k++) colors[4*i+k]=solarPalette[j][k]+(solarPalette[j+1][k]-solarPalette[j][k])*(n-j);
    colors[4*i+3]=255;
  }
  const pixels=new Uint32Array(frame.data.buffer), lut=new Uint32Array(colors.buffer);
  for (let i=0;i<pixels.length;i++) pixels[i]=lut[frame.data[i*4]];
  c.putImageData(frame,0,0);
  return grey;
}

function prominences(c, radius, index) {
  let seed=37+163*index;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  c.save(); c.translate(radius*1.64,radius*1.64); c.scale(radius,radius);
  const halo=c.createRadialGradient(0,0,.98,0,0,1.63);
  for(const [p,col] of [[0,'#fff0c9'],[.05,'#ffe397c9'],[.08,'#ffb55c75'],[.17,'#fd8c451e'],[.42,'#f880480c'],[1,'#fc9c4500']]) halo.addColorStop(p,col);
  c.fillStyle=halo;c.fillRect(-1.64,-1.64,3.28,3.28);
  for(const [angle,span,height] of [[2.56,.21,.16],[1.98,.14,.074],[2.92,.1,.071],[1.56,.14,.05],[3.27,.16,.08],[.64,.17,.11],[4.78,.13,.071],[5.81,.10,.05]]) {
    for(let i=0;i<(index?34:150);i++) {
      const k=random(),width=span*(.18+.9*k),rise=height*(.13+.82*k),offset=(random()-.5)*.014;
      c.beginPath();
      for(let j=0;j<=24;j++) {
        const t=j/24,arch=Math.sin(Math.PI*t),a=angle+width*(t-.55)+offset-.025*arch,d=1+rise*arch**.82*(1+.04*Math.sin(t*21+k*14));
        c[j?'lineTo':'moveTo'](Math.cos(a)*d,Math.sin(a)*d);
      }
      c.strokeStyle='rgba(255,'+Math.round(133+90*random())+',100,'+(.075+.22*random())+')';c.lineWidth=.0015;c.stroke();
    }
  }
  for(let i=0;i<(index?390:2600);i++) {
    const a=random()*fullTurn,d=1+.043*random()**3,bend=.012*Math.sin(a*18);
    c.beginPath();c.moveTo(.995*Math.cos(a),.995*Math.sin(a));c.lineTo(d*Math.cos(a+bend),d*Math.sin(a+bend));
    c.strokeStyle='rgba(255,201,125,.24)';c.lineWidth=.0016;c.stroke();
  }
  c.restore();
}


export function sun(host, far = false, previous) {
  let face = previous;
  if (!face) {
    const node = element('a', 'solar-sun'), corona = element('canvas', 'solar-corona');
    const disk = element('div', 'solar-disc'), surface = element('canvas', 'solar-surface');
    disk.append(surface, element('div', 'solar-cover'));
    node.append(corona, disk);
    node.setAttribute('aria-hidden', 'true');
    node.tabIndex = -1;
    face = {node, corona, surface};
  }
  const { node } = face;
  node.href = host.href;
  const state = ['measured','hot'].includes(host.state) ? host.state : 'covered';
  const load = Number.isFinite(host.load) && host.load >= 0 && host.load <= 100 ? host.load : null;
  if (face.painted && node.dataset.far !== String(far)) {
    face.painted = false; delete node.dataset.painted;
  }
  node.dataset.state = state;
  node.dataset.far = String(far);
  node.dataset.moving = String(load > 0 && state !== 'covered');
  node.style.setProperty('--spin-time', (92 - (load || 0) * .6) + 's');
  return face;
}

export async function paintSun(face, sleeping) {
  if (face.painted || face.pending || sleeping() || face.node.dataset.state === 'covered') return;
  face.pending = true;
  try {
    const map = await (solarMaterial ||= makeMaterial());
    if (sleeping() || !face.node.isConnected || face.node.dataset.state === 'covered') return;
    const far = face.node.dataset.far === 'true';
    const size = far ? 155 : map.width;
    face.surface.width = face.surface.height = size;
    face.surface.getContext('2d').drawImage(map, 0, 0, size, size);
    face.corona.width = face.corona.height = far ? 240 : 1160;
    prominences(face.corona.getContext('2d'), face.corona.width / 3.28, Number(far));
    face.painted = true;
    face.node.dataset.painted = 'true';
  } catch {
    // The measured CSS disc and its written reading survive a lost drawing context.
    solarMaterial = null;
  } finally {
    face.pending = false;
  }
}
