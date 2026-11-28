export function softwareMaterial(canvas, lattice) {
  const size = canvas.width, c = canvas.getContext('2d'), frame = c.createImageData(size,size);
  const mix = (a,b,t) => a+(b-a)*t;
  function noise(x,y,seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const a = ((ix+71*seed)%1023+1023)%1023, b = ((iy+29*seed)%1023+1023)%1023*1024;
    let u=x-ix,v=y-iy; u=u*u*(3-2*u); v=v*v*(3-2*v);
    return mix(mix(lattice[a+b],lattice[a+b+1],u),mix(lattice[a+b+1024],lattice[a+b+1025],u),v)/255;
  }
  function field(x,y,scale,seed) {
    let sum=0, weight=1;
    for (let i=0;i<4;i++) { sum+=noise(x*scale+19*i,y*scale+31*i,seed+i)*weight; scale*=2.05; weight*=.51; }
    return sum/1.902751;
  }
  const vortices=[[-.86,.38,.32,2.2],[-.32,.73,.23,-2.7],[-.62,-.20,.36,1.6],[.37,.14,.47,-2.2],[-.33,.15,.17,-1.7],[.19,.84,.2,-1.1]];
  const spots=[[-.55,.20,.034,.019],[-.503,.212,.019,.013],[-.68,.54,.024,.018],[.31,-.21,.039,.027],[-.14,.68,.028,.014]];
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const xx=(x+.5)*2/size-1, yy=(y+.5)*2/size-1, r=Math.hypot(xx,yy);
    const index=(y*size+x)*4;
    frame.data[index+3]=255;
    if (r>1) continue;
    const z=Math.sqrt(1-r*r), lon=Math.atan2(xx,z+.00001),lat=Math.asin(yy);
    let u=lon+lat*.17, v=lat-.18*lon;
    for (const [cx,cy,s,spin] of vortices) {
      const dx=u-cx,dy=v-cy,a=spin*Math.exp(-(dx*dx+dy*dy)/(2*s*s));
      u=cx+dx*Math.cos(a)-dy*Math.sin(a);v=cy+dx*Math.sin(a)+dy*Math.cos(a);
    }
    const slow=field(u,v,2.1,5),mid=field(u,v,3.7,2);
    u+=.31*slow+.11*mid;v+=.37*mid-.18*slow;
    const curl=field(u,v,7.6,12),fine=field(u,v,14,14);
    u+=.063*curl;v+=.069*fine;
    const strands=field(u*1.8,v*.71,10,11),coarse=field(u,v,3,4);
    const vein=Math.max(0,1-Math.abs(strands-.5)*12)**3;
    let rad=.34+.22*z+.72*(slow-.5)+.4*(coarse-.5)+.28*(strands-.5)+.13*vein;
    rad+=.054*Math.sin((v*12.1+u*2.4+strands*.57+curl*.66)*28.274)+.07*(fine-.5);
    for (const [cx,cy,sx,sy] of spots) {
      const d=((lon-cx+.011*curl)/sx)**2+((lat-cy+.012*strands)/sy)**2;
      rad-=.31*Math.exp(-.65*d)+.12*Math.exp(-.12*d);
    }
    rad+=.24*(field(lon+.1*slow,lat+.08*mid,13,24)-.5)+.22*(field(lon+.038*strands,lat+.037*slow,43,22)-.5);
    rad+=.14*Math.exp(-(1-r)/.009)+.10*(noise(lon*220,lat*220,18)-.45)+.045;
    frame.data[index]=frame.data[index+1]=frame.data[index+2]=(rad-.12)*1.51*255;
  }
  c.putImageData(frame,0,0);
}
