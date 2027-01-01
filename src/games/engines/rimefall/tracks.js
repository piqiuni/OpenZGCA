import * as T from 'three';
import {clamp,smooth} from './terrain.js';
import {lineX} from './course.js';
import {hash,noise,stream} from './noise.js';
import {runnels,runnelShader} from './runnels.js';

// Allocate fine snow displacement only where a ski has passed. Each page is a
// 24 m square, padded on every side so gradients are continuous across seams.
const nx=48,nz=68,meters=24,pixels=14,pad=2;
const size=meters*pixels+2*pad,plane=size*size,pages=256;
export function createTracks(){
  const loose=runnels();
  const indices=new Uint8Array(nx*nz);
  const heights=new Uint8Array(plane*pages);
  const lookup=new T.DataTexture(indices,nx,nz,T.RedFormat);
  const relief=new T.DataArrayTexture(heights,size,size,pages);
  relief.format=T.RedFormat;
  relief.minFilter=relief.magFilter=T.LinearFilter;
  lookup.needsUpdate=relief.needsUpdate=true;
  let next=1,last=null,carried=0,held=null;
  const pristine=new Map();
  function stamp(x,d,heading,depth,skid,muted,edge=0,weight=.167,board=false){
    const cosine=Math.cos(heading),sine=Math.sin(heading);
    const half=board?0:weight*(1-.26*skid);
    // A snowboard rolls onto a single edge. The contact narrows and shifts
    // toward the centre of the turn until a skid brings the broad base down.
    const roll=board?edge*(1-skid):0;
    x+=roll*.092*cosine;d-=roll*.092*sine;
    const centerX=(x+576)*pixels,centerZ=(d+192)*pixels;
    // Skidding turns the length of the ski across the path. The two
    // incisions merge into one wide scrape, with debris on its outer edge.
    const base=board?.206-.081*Math.abs(roll):.116+.047*Math.abs(edge);
    const wide=base+skid*(.47+.081*noise(x*.87,d*.87));
    const margin=.151+.083*skid;
    const reach=Math.ceil((wide+half+margin+.13)*pixels);

    // Project the brush's thin footprint onto the pixel rows. Close to
    // the fall line only a few rows can carry an actual impression.
    const brush=(half+wide+margin)*pixels;
    const extent=Math.ceil(.14*pixels*Math.abs(cosine)+brush*Math.abs(sine)+.5);
    const rows=Math.min(reach,extent);
    const slice=Math.abs(sine)>.14;
    const radius=slice ? .14*pixels/Math.abs(sine) : 0;
    const slope=slice?cosine/sine:0;
    const minI=Math.floor((centerX-reach-pad)/(size-2*pad));
    const minJ=Math.floor((centerZ-reach-pad)/(size-2*pad));
    for(let j=minJ;j<=minJ+1;j++){
      const v=centerZ-j*meters*pixels+pad;
      if(j<0||j>=nz||v+reach<0)continue;
      for(let i=minI;i<=minI+1;i++){
        const u=centerX-i*meters*pixels+pad;
        if(i<0||i>=nx||u+reach<0)continue;
        const k=i+j*nx;
        let layer=indices[k];
        if(!layer) {
          if(next>=pages) continue;
          layer=indices[k]=next++;
          heights.fill(128,layer*plane,(layer+1)*plane);
          lookup.needsUpdate=true;
        }
        const base=layer*plane;
        if(held&&layer<held.limit&&!held.pages.has(layer)){
          // Limit even a long traverse back over old ground to 2.65 MiB.
          if(held.pages.size===24)forgetAnchor();
          else held.pages.set(layer,heights.slice(base,base+plane));
        }
        for(let row=Math.max(0,Math.floor(v-rows));row<Math.min(size,v+rows);row++){
          const dv=row+.5-v;
          // At an angle, intersect this row with the two parallel planes
          // |du*sin + dv*cos| <= .14 m. Keep the exact test at the fringe.
          const center=u-dv*slope;
          const from=slice?Math.max(Math.floor(center-radius-.5),Math.floor(u-reach)):Math.floor(u-reach);
          const to=slice?Math.min(center+radius+.5,u+reach):u+reach;
          for(let col=Math.max(0,from);col<Math.min(size,to);col++){
            const du=col+.5-u;
            const along=(dv*cosine+du*sine)/pixels;
            if(Math.abs(along)>.14)continue;
            const side=(du*cosine-dv*sine)/pixels;
            const across=Math.abs(side);
            if(across>half+wide+margin)continue;
            const rough=hash(row+j*meters*pixels,col+i*meters*pixels);
            const dist=Math.abs(across-half)+rough*(.008+.044*skid);
            const groove=1-smooth((board?.071:.025)+skid*.23,wide,dist);
            const lip=across<half?.66-.42*skid:1;
            const berm=lip*(1-smooth(.0,margin,Math.abs(dist-wide)));
            const outside=edge*Math.sign(side);
            const weightTransfer=board?1+.23*outside:1-.225*outside;
            const strength=depth*(1-smooth(.045,.14,Math.abs(along)))*(muted?.63:.96)*weightTransfer;
            const scrape=91+19*rough+(skid&&groove?skid*(24*rough+11*Math.cos(72*side)-7):0);
            const offset=strength*(berm*(39+20*rough+24*skid)-groove*scrape);
            const p=base+row*size+col;
            if(offset<0) heights[p]=Math.min(heights[p],Math.max(0,128+offset));
            else if(heights[p]>=128) heights[p]=Math.max(heights[p],128+offset);
          }
        }
        relief.addLayerUpdate(layer);
      }
    }
    relief.needsUpdate=true;
  }
  function mark(s) {
    loose.settle(s);
    if(!s.grounded||s.surface==='rock'){last=null;return;}
    const coarse=noise(s.x*1.3,s.d*1.3);
    const depth=(s.surface==='ice'?.18:.43+.53*s.depth)+.12*s.compression+.14*coarse;
    const half=s.crashed?.08:.165+.025*s.crouch+.021*s.compression+.019*Math.sin(s.t*6.61);
    const skid=s.crashed?.64+.24*Math.sin(17*s.crashTime)+.1*coarse:
      clamp(Math.abs(Math.sin(s.skid))+.14*s.compression);
    if(last){
      const dx=s.x-last.x,dz=s.d-last.d,len=Math.hypot(dx,dz);
      if(len<.071)return;
      const steps=len<4?Math.ceil(len/.096):1;
      for(let n=1;n<=steps;n++){
        const t=n/steps;
        stamp(last.x+dx*t,last.d+dz*t,s.heading,depth,skid,false,s.edge,half,s.board&&!s.crashed);
      }
    }else if(s.crashed){
      const c=Math.cos(s.heading),u=Math.sin(s.heading);
      for(let k=-5;k<6;k++){
        stamp(s.x+u*k*.1,s.d+c*k*.1,s.heading,depth,skid,false,s.edge,half);
      }
    }
    last={x:s.x,d:s.d};
  }
  // Foot traffic at the gate. Alternate the boots and splay the toes
  // slightly on each step, with a shallower impression at the instep.
  const rnd=stream(234);
  function walk(x0,d0,x1,d1){
    const heading=Math.atan2(x1-x0,d1-d0),steps=Math.hypot(x1-x0,d1-d0)*2.1;
    for(let k=0;k<steps;k++){
      const side=k%2?1:-1,across=side*(.097+.08*rnd());
      const t=(k+.29*rnd())/steps;
      const x=x0+(x1-x0)*t+across*Math.cos(heading);
      const d=d0+(d1-d0)*t-across*Math.sin(heading);
      const rot=heading+.17*side+.41*(rnd()-.5),depth=.63+.63*rnd();
      stamp(x-.09*Math.sin(rot),d-.09*Math.cos(rot),rot,depth,0,false,0,0);
      stamp(x+.073*Math.sin(rot),d+.073*Math.cos(rot),rot,depth*.79,0,false,0,0);
    }
  }
  for(const side of [-1,1]){
    walk(side*3.78,-5.6,side*2.83,2.9);
    walk(side*2.08,3,side*.59,4.96);
    walk(side*2.53,2.8,side*5.9,4.17);
    walk(side*.96,2.1,side*1.44,-4.);
    walk(side*6.3,1096,side*10.7,1105);
    walk(side*9.9,1112,side*5.2,1134.2);
  }
  walk(-2.11,3.14,2.14,3.18);
  walk(-5.7,-2.5,4.3,-.28);
  // One last pair of sidesteps to clear the gate. The inside edge
  // pushes a crescent across two of the deeper ruts beside the timing eye.
  for(let i=0;i<5;i++){
    const h=(i<3?.97:-.63)+.083*i;
    for(let r=-.8;r<=.8;r+=.069){
      stamp((i<3?-.77:.73)+Math.sin(h)*r,.39+i*.68+Math.cos(h)*r,
        h,.6+.35*noise(i,r*3.4),.03,false,.64,.193);
    }
  }
  // A handful of previous starts, tracks through the run-out and bootpack.
  for(let n=0;n<7;n++) {
    let prev;
    for(let d=-4;d<58+12*n;d+=.1){
      const line=n%3;
      const push=smooth(16,3,d);
      const gap=Math.sin(2.24*n)*(.19+push*.26)+push*(.13*noise(n,d*.77)+
        .16*Math.sin(1.63*d+n*2.1)*smooth(1,3,d))+
        (Math.sin(.06*d+n*2.1)*5+(n-3)*2.4)*smooth(-4,34,d);
      const x=lineX(line,d)*smooth(-12,7,d)+gap;
      const h=Math.atan((x-(prev??x))*10);
      const deep=(smooth(58+12*n,20+12*n,d)*.85+.07)*(n===4?1:.62);
      const fresh=push*(.73+.63*noise(2*n,d*2.37)+.26*Math.sin(n*3.11));
      stamp(x,d,h,deep*.81+fresh*.42,.026+.031*push,false,.32*Math.sin(n),.16+.04*push*Math.cos(2*n));
      prev=x;
    }
  }
  // Two skiers left the roll in opposite directions. Their paths
  // cross the fall line and fan out into the side bowls.
  for(const side of [-1,1]){
    let prev;
    for(let d=2;d<145;d+=.071){
      const u=d+(side>0?-5:0);
      const turn=(u-20)*.087;
      const x=side*((u-48)*.48+7.3*Math.sin(turn))*smooth(2,40,d);
      const h=Math.atan((x-(prev??x))/.071);
      const strength=.84*smooth(3,17,d)*smooth(143,69,d);
      stamp(x,d,h,strength,.012+.104*Math.sin(turn)**8,false,-Math.sin(turn),.154);
      prev=x;
    }
  }
  // The school group has walked across the start. Below it, fan out into
  // tentative wedge turns. Stop well above the untracked part of the face.
  walk(218.75,2.43,224.97,3.6);
  walk(223.6,3.75,226.73,1.72);
  for(let i=0;i<4;i++){
    let prev;
    for(let d=-2;d<57;d+=.096){
      const w=d*(.14+.027*i)+1.21*i;
      const x=222+Math.cos(3*i)*(.93-.28*i)+.46*Math.sin(w*1.54)+
        (Math.sin(w)*3.1+5.2*(i-1.43))*smooth(1,33,d);
      const depth=(.47+.14*noise(x,d*.63))*smooth(57,13,d);
      stamp(x,d,Math.atan((x-(prev??x))/.096),depth,.03+.15*Math.sin(w)**2,true,
        Math.sin(w),.177+.042*Math.sin(w*1.25));
      prev=x;
    }
  }
  // The tracks at the bottom first converge on the clock, then curl off
  // toward the fences as the riders throw their tails across the fall line.
  // Stagger the approach angles, edge pressure and spot of each speed check.
  for(let i=0;i<15;i++){
    const side=i%2?1:-1,board=i%4===2;
    const line=i%3,amplitude=1.4+6*rnd(),freq=.019+.053*rnd();
    const phase=6.28*rnd(),cross=side*(.41+7*rnd());
    const arc=side*(-7+21*rnd()),toward=.84*(rnd()-.5);
    const start=949+74*rnd(),pivot=1004+rnd()*108;
    const weight=.59+.48*rnd(),fast=i===1||i===4||i===8;
    const speedCheck=fast?0:rnd()*.56;
    let x,prev,h;
    for(let d=start;d<=1100;d+=.082){
      const turn=(d-1100)*freq+phase;
      const ease=smooth(1100,967,d);
      const drift=arc*ease+toward*(1100-d)*smooth(1048,1100,d);
      const sway=amplitude*(Math.sin(turn)-Math.sin(phase))*smooth(1111,1054,d);
      x=cross+drift+sway+lineX(line,d)*(.57+.022*i)+.19*noise(i*7,d*.28);
      h=Math.atan((x-(prev??x))/.082);
      const skid=speedCheck*smooth(8,1,Math.abs(d-pivot));
      const depth=weight*smooth(start,start+31,d)*
        (.98+noise(x*.4,d*.4)*.33+noise(x*2.97,d*3)*.22)*(fast?1.15:.89);
      const half=.156+.033*Math.sin(turn*2.1)+.034*noise(i*13,d*.51);
      stamp(x,d,h,depth,skid,false,-Math.sin(turn)*.56,half,board);
      prev=x;
    }
    let d=1100;
    const stop=1+rnd()*18,radius=3.4+3*rnd();
    const curl=Math.abs(x+Math.sin(h)*stop)>4?-Math.sign(x+Math.sin(h)*stop):side;
    const target=curl*(1.03+.84*rnd());
    for(let travel=0;travel<stop+radius*1.9;travel+=.078){
      const u=smooth(stop-2,stop+radius*1.9,travel);
      const slide=.04+.69*u+.19*noise(i*4.68,travel*.87);
      const yaw=h+(target-h)*u;
      x+=.078*Math.sin(yaw);
      d+=.078*Math.cos(yaw);
      stamp(x,d,yaw,weight*(1+.35*u+.33*noise(x*1.67,d*1.38)),clamp(slide),false,curl*u,.172,board);
    }
  }
  const staticIndices=indices.slice(),firstFree=next;
  for(let i=1;i<firstFree;i++)pristine.set(i,heights.slice(i*plane,(i+1)*plane));
  // A first run is a real set of impressions in the competition snow.
  // Freeze the used portion only. Rewinding a tape can now restore exactly
  // the surface its skier dropped into. Heights are bytes relative to 128.
  function snapshot(){
    const count=Math.min(next,firstFree+93);
    const map=indices.map(n=>n<count?n:0);
    const data=heights.slice(0,count*plane);
    for(let layer=1;layer<count;layer++){
      const saved=pristine.get(layer),start=layer*plane;
      for(let p=0;p<plane;p++){
        const base=saved?saved[p]:128;
        const h=data[start+p];
        if(h!==base)data[start+p]=Math.round(base+.78*(h-base));
      }
    }
    return {map,data,count,runnels:loose.save(true)};
  }
  // Replay seeks need the exact cut, unlike a softened second-run snapshot.
  // Copy an existing page only on its first subsequent write. New pages
  // simply fall out of the lookup on restore and refill on allocation.
  function anchor(){
    forgetAnchor();
    const save=held={limit:next,pages:new Map()};
    const old=last,map=indices.slice(),bed=loose.save();
    return ()=>{
      if(held!==save)return false;
      loose.restore(bed);
      last=old;next=save.limit;
      indices.set(map);lookup.needsUpdate=true;
      for(const [layer,data] of save.pages){
        heights.set(data,layer*plane);
        relief.addLayerUpdate(layer);
      }
      if(save.pages.size)relief.needsUpdate=true;
      return true;
    };
  }
  function forgetAnchor(){
    held?.pages.clear();
    held=null;
  }
  function reset(previous){
    forgetAnchor();
    loose.restore(previous?.runnels);
    last=null;
    indices.set(previous?.map||staticIndices);lookup.needsUpdate=true;
    next=previous?.count||firstFree;
    carried=next-firstFree;
    if(previous){
      heights.set(previous.data);
      for(let i=1;i<next;i++)relief.addLayerUpdate(i);
    }else for(const [layer,saved] of pristine){
      heights.set(saved,layer*plane);
      relief.addLayerUpdate(layer);
    }
    relief.needsUpdate=true;
  }
  return {mark,reset,snapshot,anchor,forgetAnchor,uniforms:{pageMap:{value:lookup},skiRelief:{value:relief},...loose.uniforms},
    stats:()=>({staticPages:firstFree-1,carried,pages:next-1,runnels:loose.count()})};
}
export const trackShader=/*glsl*/`
${runnelShader}
uniform sampler2D pageMap;
uniform highp sampler2DArray skiRelief;
vec3 skiMarks(vec2 p,float distanceToEye){
  // Looking along a low slope, a distant pixel can cover a metre of a
  // curving trench. Filter along its major axis without blurring across it.
  vec2 px=dFdx(p),py=dFdy(p);
  if(distanceToEye>220.)return vec3(0.);
  vec2 g=(p+vec2(576.,192.))/24.;
  float page=floor(.5+255.*texelFetch(pageMap,ivec2(g),0).r);
  if(page<.5)return vec3(0.);
  vec3 uv=vec3((fract(g)*336.+2.)/340.,page);
  vec2 dx=vec2(.8/340.,0.);
  float x=texture(skiRelief,uv+dx.xyy).r-texture(skiRelief,uv-dx.xyy).r;
  float y=texture(skiRelief,uv+dx.yxy).r-texture(skiRelief,uv-dx.yxy).r;
  float h=texture(skiRelief,uv).r-128./255.;
  vec2 longer=dot(px,px)>dot(py,py)?px:py;
  float lengthM=length(longer);
  if(lengthM>.075){
    vec3 axis=vec3(longer*min(1.,.88/lengthM)*(14./340.),0.);
    float lo=texture(skiRelief,uv-axis*.375).r+texture(skiRelief,uv-axis*.125).r;
    float hi=texture(skiRelief,uv+axis*.375).r+texture(skiRelief,uv+axis*.125).r;
    float blend=smoothstep(.075,.2,lengthM);
    h=mix(h,.25*(lo+hi)-128./255.,blend);
    float loss=smoothstep(.17,1.12,lengthM);
    return vec3(-x,y,h)*vec3(vec2(.82-.65*loss),1.-.28*loss)
      *(1.-smoothstep(62.,218.,distanceToEye));
  }
  float nearWeight=1.-smoothstep(14.,68.,distanceToEye);
  // At long focal lengths a groove may be a single pixel across. Filter
  // out its steepest normals without erasing the actual run line.
  return vec3(-x,y,h)*mix(vec3(.36,.36,.81),vec3(1.),nearWeight)
    *(1.-smoothstep(62.,218.,distanceToEye));
}`;
