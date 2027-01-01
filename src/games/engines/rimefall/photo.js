import {clamp,height} from './terrain.js';
import {stoneHeight} from './outcrops.js';
import {rockSupport} from './rider-rock.js';
import {wordmark} from './marks.js';
import {timeText} from './localize.js';
import {judgeEye} from './sight.js';

// Portrait, over the shoulder, against the skyline, overhead and long lens.
// Zoom changes field of view. Distance and camera elevation define the arc.
const views=[
  {az:.83,tilt:.133,radius:4.8,fov:37},
  {az:3.93,tilt:.49,radius:6.9,fov:51},
  {az:-1.12,tilt:-.31,radius:10.8,fov:24},
  {az:-.37,tilt:1.2,radius:20,fov:46},
  {az:0,tilt:0,radius:0,fov:.58},
];
export function setLens(preset=0,prior,s){
  const index=clamp(preset|0,0,views.length-1);
  const lens={index,...views[index],x:0,y:0,roll:0,grid:!!prior?.grid,mark:!!prior?.mark,clean:false};
  if(index===0&&s?.d<6&&Math.abs(s.x)<3){
    // Look directly through the gate opening on the summit.
    lens.az=-s.heading+.063;
  }
  return lens;
}
export function zoomLens(p,k){
  const angle=Math.tan(p.fov*Math.PI/360);
  const degrees=Math.atan(angle*k)*360/Math.PI;
  p.fov=p.index===4?clamp(degrees,.106,4.8):clamp(degrees,10,99);
}
export function compose(p,cmd,n,s){
  switch(cmd){
    case 'preset':Object.assign(p,setLens(n==null?(p.index+1)%views.length:+n,p,s),{clean:p.clean});break;
    case 'reset':Object.assign(p,setLens(p.index,p,s),{clean:p.clean});break;
    case 'zoom':zoomLens(p,Math.exp(-n*.151));break;
    case 'turn':p.az+=n*Math.PI/12;break;
    case 'tilt':p.tilt=clamp(p.tilt+n*.122,-1.36,1.49);break;
    case 'roll':p.roll=clamp(p.roll+n*.05236,-.7854,.7854);break;
    case 'mark':case 'grid':case 'clean':p[cmd]=!p[cmd];break;
  }
  if(p.index===4){
    p.az=clamp(p.az,-.82,1.5);
    p.tilt=clamp(p.tilt,-.38,.92);
  }
}

function acrossValley(cam,p,aim){
  const x=judgeEye.x-aim.x,d=judgeEye.d+aim.z,range=Math.hypot(x,d);
  const angle=clamp(Math.atan2(x,d)+p.az,-1.12,1.12);
  const u=Math.sin(angle),v=Math.cos(angle);
  let slope=(judgeEye.y-aim.y)/range+Math.tan(p.tilt);
  // Lift over intervening ribs. Use the full rock surface near the rider,
  // then widen the sample spacing as the line of sight clears the hill.
  for(let k=.36;k<range;k+=k<38?.4:k<116?1:2){
    const x=aim.x+k*u,d=k*v-aim.z;
    if(d>1300||Math.abs(x)>565)break;
    const y=height(x,d);
    const h=k<38?stoneHeight(x,d,y):y;
    slope=Math.max(slope,(h+.09-aim.y)/k);
  }
  cam.position.set(aim.x+u*range,aim.y+range*slope,aim.z-v*range);
  cam.near=10;
}
function closeUp(cam,s,p,aim){
  const yaw=s.heading+p.az;
  const dx=Math.sin(yaw),dz=-Math.cos(yaw);
  const flat=p.radius*Math.cos(p.tilt);
  let dy=p.radius*Math.sin(p.tilt);
  const count=Math.ceil(flat*4.2);
  for(let i=1;i<=count;i++){
    const t=i/count,x=aim.x+flat*t*dx,d=-(aim.z+flat*t*dz);
    const h=stoneHeight(x,d,height(x,d));
    dy=Math.max(dy,(h+.34*t-aim.y)/t);
  }
  cam.position.set(aim.x+dx*flat,aim.y+dy,aim.z+dz*flat);
  cam.near=.051;
}
export function stillCamera(cam,s,p,aim){
  rockSupport(s,aim);
  aim.y+=s.crashed?.49:.87-.12*s.crouch;
  if(p.index===4)acrossValley(cam,p,aim);
  else closeUp(cam,s,p,aim);
  cam.lookAt(aim);
  cam.rotateZ(p.roll);
  const portrait=Math.min(2.14,Math.max(1,.89/cam.aspect));
  cam.fov=2*Math.atan(Math.tan(p.fov*Math.PI/360)*portrait)*180/Math.PI;
  if(p.x||p.y){
    const w=innerWidth,h=innerHeight;
    cam.setViewOffset(w,h,-p.x*w,-p.y*h,w,h);
  }
}

export function photoGestures(surface,p,tap){
  const pointers=new Map();
  let moving=false;
  function pair(){
    const [a,b]=pointers.values();
    if(!b)return {...a,span:0,angle:0};
    return {x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,span:Math.hypot(b.x-a.x,b.y-a.y),
      angle:Math.atan2(b.y-a.y,b.x-a.x)};
  }
  function end(e){
    if(!pointers.has(e.pointerId))return;
    pointers.delete(e.pointerId);
    if(!pointers.size){
      surface.classList.remove('moving');
      if(!moving&&e.type==='pointerup'&&p.clean)tap();
    }
  }
  surface.addEventListener('pointerdown',e=>{
    if(!pointers.size)moving=false;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    surface.setPointerCapture(e.pointerId);
    surface.classList.add('moving');
  });
  surface.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return;
    const a=pair();
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const b=pair(),dx=b.x-a.x,dy=b.y-a.y;
    if(!dx&&!dy)return;
    moving=true;
    if(pointers.size>1||e.shiftKey||e.buttons===2){
      p.x=clamp(p.x+dx/innerWidth,-.4,.4);
      p.y=clamp(p.y+dy/innerHeight,-.4,.4);
      if(a.span>4&&b.span>4){
        zoomLens(p,a.span/b.span);
        const angle=b.angle-a.angle;
        p.roll=clamp(p.roll+Math.atan2(Math.sin(angle),Math.cos(angle)),-.7854,.7854);
      }
    }else{
      if(p.index===4){
        p.az=clamp(p.az+dx/innerWidth*2.3,-.82,1.5);
        p.tilt=clamp(p.tilt+dy/innerHeight*1.19,-.38,.92);
      }else{
        p.az+=dx/Math.max(414,innerWidth)*6.15;
        p.tilt=clamp(p.tilt+dy/Math.max(360,innerHeight)*3.16,-1.36,1.49);
      }
    }
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])surface.addEventListener(type,end);
  surface.addEventListener('contextmenu',e=>e.preventDefault());
  surface.addEventListener('wheel',e=>{
    e.preventDefault();
    const d=e.deltaY*(e.deltaMode===0?.0013:.04);
    if(e.shiftKey)p.roll=clamp(p.roll+d,-.7854,.7854);
    else zoomLens(p,Math.exp(clamp(d,-.61,.61)));
  },{passive:false});
}

// Draw the same signature for the live preview and the saved frame. The
// paths come from the hand-cut title lettering. No external font or fetch.
export function signature(canvas,t,bib){
  const w=canvas.width,h=canvas.height,c=canvas.getContext('2d');
  c.clearRect(0,0,w,h);
  const scale=Math.max(w*.158,Math.min(h*.235,w*.29))/589;
  c.save();
  c.translate(w*.036,h*.955-169*scale);
  c.scale(scale,scale);
  c.shadowBlur=10*scale;c.shadowColor='#04152aff';c.shadowOffsetY=4*scale;
  c.fillStyle='#fff';
  c.save();c.translate(21,2);c.transform(1,0,-.19438,1,0,0);
  const title=new Path2D();
  for(const [,d] of wordmark.matchAll(/<path d="([^"]+)"/g))title.addPath(new Path2D(d));
  c.fill(title,'evenodd');c.fill(title,'evenodd');
  c.restore();
  c.font='800 39px system-ui';
  const event='VEYRA OPEN    /    '+bib+'    /    '+timeText(t+.00001);
  c.fillText(event,2,163,578);c.fillText(event,2,163,578);
  c.restore();
}

export function savePhoto(source,p,t,bib,done){
  const dest=document.createElement('canvas');
  dest.width=source.width;dest.height=source.height;
  dest.getContext('2d').drawImage(source,0,0);
  if(p.mark){
    const ink=document.createElement('canvas');
    ink.width=dest.width;ink.height=dest.height;
    signature(ink,t,bib);
    dest.getContext('2d').drawImage(ink,0,0);
  }
  dest.toBlob(blob=>{
    if(!blob){done(false);return;}
    const link=document.createElement('a');
    link.download='Rimefall-'+bib+'-'+Math.round(t*1000)+'.png';
    link.href=URL.createObjectURL(blob);link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),15000);
    done(true);
  },'image/png');
}
