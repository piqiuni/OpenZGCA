import * as T from 'three';
import {judgeEye} from './sight.js';
import {stoneHeight} from './outcrops.js';
import {rockSupport} from './rider-rock.js';
import {stillCamera} from './photo.js';
import {predictLanding} from './autopilot.js';
import {height,clamp,smooth} from './terrain.js';

const aim=new T.Vector3(), up=new T.Vector3(0,1,0);
const {cos,sin,max,min,abs,atan}=Math;

// The gaze anticipates the landing beyond a lip. Pressure reaches the head
// a few ticks after the feet, and the trailing eye follows the pitch of the
// whole slope. Keep these filters on the simulation clock, even during a
// cut to the judges, so seeking a tape always reproduces the same view.
const eyes=new WeakMap();
export function cameraTick(s,dt){
  const f=sin(s.heading),z=cos(s.heading);
  const near=5+.25*s.speed,far=near*2.42;
  const ahead=r=>clamp(atan((height(s.x+f*r,s.d+z*r)-s.y)/r),-1.14,.3);
  const slope=ahead(near),beyond=ahead(far);
  const bend=smooth(.055,.28,s.pitch-slope)*smooth(.4,-.44,slope);
  const pitch=.171*clamp(s.pitch,-1.1,.42)+.088*slope+.129*beyond;
  const follow=.88*clamp(s.pitch,-1,.48)+.12*beyond;
  const down=.095*bend+.072*smooth(.25,6,s.height);
  let eye=eyes.get(s);
  if(!eye){
    eye={pitch,follow,down,load:s.compression,edge:s.edge};
    eyes.set(s,eye);
  }
  eye.pitch+=clamp(pitch-eye.pitch,-.14,.14)*clamp(dt*14);
  eye.follow+=clamp(follow-eye.follow,-.14,.14)*clamp(dt*10.3);
  eye.down+=(down-eye.down)*clamp(dt*11);
  eye.load+=(s.compression-eye.load)*clamp(dt*27);
  eye.edge+=(s.edge-eye.edge)*clamp(dt*16);
  spot(eye,s);
  return eye;
}

// A rider turning through a half spin looks back over the shoulder to
// spot the landing. Pick a whole-turn bearing before opening the tuck.
// Latch it so a small change in spin rate cannot whip the lens around.
const circle=2*Math.PI;
function spot(eye,s){
  if(s.grounded||s.crashed||!s.spin&&!s.flip){
    eye.bearing=null;eye.spin=eye.flip=0;return;
  }
  const left=predictLanding(s).time;
  if(left<.54&&eye.bearing==null){
    // Match the current angular velocity at entry and zero by touchdown.
    // Forecast only a little beyond the current angle. The remainder of
    // the skier's spin can be taken up by the neck on an odd half-turn.
    eye.duration=left;
    eye.startSpin=s.spin;eye.startFlip=s.flip;
    eye.spinSlope=s.spinRate*left;eye.flipSlope=s.flipRate*left;
    const spotAngle=(angle,slope)=>Math.round((angle+.27*slope)/circle)*circle;
    eye.bearing=spotAngle(s.spin,eye.spinSlope);
    eye.roll=spotAngle(s.flip,eye.flipSlope);
  }
  if(eye.bearing==null){eye.spin=s.spin;eye.flip=s.flip;return;}
  const t=clamp(1-left/Math.max(.001,eye.duration)),u=t*t*(3-2*t),v=t*(1-t)*(1-t);
  eye.spin=eye.startSpin*(1-u)+eye.bearing*u+eye.spinSlope*v;
  eye.flip=eye.startFlip*(1-u)+eye.roll*u+eye.flipSlope*v;
}

// Rotate the eye and the visible body about the same physical pivot.
// Retain the original camera for the rider's camera-relative garment seams.
const mounts=new WeakMap();
const axisX=new T.Vector3(1,0,0),pivot=new T.Vector3();
const yaw=new T.Quaternion(),worldTurn=new T.Quaternion(),localTurn=new T.Quaternion();
function headTurn(cam,s){
  const eye=eyes.get(s);
  if(!eye||!eye.spin&&!eye.flip)return;
  let rig=mounts.get(cam);
  if(!rig){
    rig={position:new T.Vector3(),quaternion:new T.Quaternion(),turn:new T.Quaternion()};
    mounts.set(cam,rig);
  }
  cam.userData.mount=rig;
  rig.fov=cam.fov;rig.position.copy(cam.position);rig.quaternion.copy(cam.quaternion);
  rig.spin=eye.spin;rig.flip=eye.flip;
  rig.turn.setFromAxisAngle(axisX,rig.flip).multiply(localTurn.setFromAxisAngle(up,-rig.spin));
  yaw.setFromAxisAngle(up,-s.heading);
  worldTurn.copy(yaw).multiply(rig.turn).multiply(yaw.invert());
  pivot.set(s.x,s.y+.75,-s.d);
  cam.position.sub(pivot).applyQuaternion(worldTurn).add(pivot);
  cam.quaternion.premultiply(worldTurn);
}

function aboveSurface(cam,s,clearance){
  // Protect both the eye and its sight line. A close trailing eye can otherwise
  // be left inside the takeoff when the tips disappear over a cliff.
  const p=cam.position;
  for(let i=1;i<=8;i++){
    const u=i/8;
    const x=s.x+(p.x-s.x)*u,d=s.d+(-p.z-s.d)*u;
    const land=stoneHeight(x,d,height(x,d));
    const eye=s.y+.88;
    p.y=max(p.y,eye+(land+clearance*u-eye)/u);
  }
}

// Swing off the fall line at impact. The fixed incoming angle keeps the
// horizon stable when the body and its loose gear rotate independently.
function crashCamera(cam,s,opts){
  if(s.reason==='rock'){
    const p=rockSupport(s,aim);
    s={...s,x:p.x,y:p.y,d:-p.z};
  }
  const initial=s.crashStart||s;
  const t=smooth(.015,1.69,s.crashTime);
  const h=initial.heading;
  const f=sin(h),z=cos(h);
  const slope=side=>{
    let block=0;
    for(let i=1;i<7;i++){
      const x=initial.x+i*z*side,d=initial.d-i*f*side;
      const hill=stoneHeight(x,d,height(x,d));
      block=max(block,(hill-initial.y-.6)/i);
    }
    return block;
  };
  const sideSign=slope(-1)>slope(1)+.12?1:-1;
  const side=sideSign*(4.5+t*1.13);
  const back=2.6-(2.12+2.07*opts.motion)*t;
  const rise=3.81-1.42*t;
  cam.position.set(s.x-back*f+side*z,s.y+rise,-s.d+back*z+side*f);
  aboveSurface(cam,s,1.28);
  cam.lookAt(s.x+.36*f,s.y+.62,-s.d-.36*z);
  cam.fov=58-6*t;
  if(cam.aspect>1.1){
    const pan=t*.136;
    cam.setViewOffset(innerWidth,innerHeight,-innerWidth*pan,0,innerWidth,innerHeight);
  }
}

function follow(cam,s,pole,look){
  const h=s.heading*(pole?.91:.8)+look;
  const side=pole?.88:0;
  const back=pole?2.65:5.4;
  const f=clamp(-Math.tan((eyes.get(s)||cameraTick(s,0)).follow),0,1);
  const rise=(pole?1.89:2.86)+f*back;
  cam.position.set(s.x-back*sin(h)+side*cos(h),s.y+rise,-s.d+back*cos(h)+side*sin(h));
  aboveSurface(cam,s,pole?.62:1.22);
  const lead=pole?.4:2.8;
  cam.lookAt(aim.set(s.x+lead*sin(s.heading),s.y+.93-lead*f,-s.d-lead*cos(s.heading)));
  cam.rotateZ(-s.edge*(pole?.116:.034));
  cam.fov=(pole?73:65)+clamp(s.speed/28)*4;
}

function helmet(cam,s,opts){
  const f=sin(s.heading),z=cos(s.heading),t=s.t;
  const eye=eyes.get(s)||cameraTick(s,0);
  const turn=clamp((s.edge*.36+eye.edge*.64)*1.18,-1,1);
  const shake=s.chatter*opts.motion;
  const pressure=eye.load*(.5+.5*opts.motion);
  const unsteady=s.wobble*opts.motion;
  const breath=(opts.idleClock||0)*2.14;
  const idle=(opts.idleClock===undefined?0:opts.motion)*smooth(1.,0.,s.t);
  const forward=.075+.055*s.lean;
  const lean=.112*turn+.032*unsteady*sin(t*19);
  const lift=1.532-s.crouch*.191-pressure*.188-abs(turn)*.092-.056*s.lean
    +.013*shake*sin(61*t)+.008*sin(t*2.6)+idle*.012*sin(breath);
  cam.position.set(s.x+f*forward+z*lean,s.y+lift,-s.d-z*forward+f*lean);
  const h=s.heading-turn*.12+s.skid*.04+opts.yaw+idle*.013*sin(.62*breath);
  const run=smooth(2,16,s.speed);
  const pitch=-.573+.054*run+eye.pitch-eye.down-.068*smooth(12,4,s.d)*smooth(0,2,s.d)+idle*.008*sin(breath)+
    opts.motion*(.075*smooth(.11,.78,abs(turn))*run+.026*s.lean-.072*pressure)+
    .0055*shake*sin(71*t)+opts.pitch;
  const roll=-opts.motion*(.213*turn+.079*unsteady*cos(t*13)+.005*shake*sin(47*t));
  cam.rotation.set(max(-1.23,pitch),-h,roll,'YXZ');
  cam.fov=93+5*opts.distortion+clamp(s.speed*.22,0,6);
}

export function frameCamera(cam,s,requested,opts) {
  let mode=requested==='photo'&&!opts.photo?'helmet':requested;
  if(s.crashed&&['helmet','chase','pole'].includes(mode))mode='spill';
  const trick=abs(s.spin)+abs(s.flip)>.24||s.timeSinceLand<.46&&
    (s.lastLanding?.spin||s.lastLanding?.flip);
  if(mode==='helmet'&&trick&&opts.trickCam===true) mode='pole';
  cam.userData.mount=null;
  cam.up.copy(up);
  cam.near=.085;
  cam.far=35000;
  cam.clearViewOffset();
  if(mode==='helmet')helmet(cam,s,opts);
  else if(mode==='photo')stillCamera(cam,s,opts.photo,aim);
  else if(mode==='chase'||mode==='pole') follow(cam,s,mode==='pole',opts.yaw);
  else if(mode==='gear'){
    const angle=s.heading+opts.orbit;
    const w=innerWidth,h=innerHeight;
    const portrait=cam.aspect<=10/11;
    const usable=portrait?min(w,h*.55):min(w*.49,h);
    cam.fov=2*atan(.357*h/usable)*180/Math.PI;
    cam.position.set(s.x+3.64*sin(angle),s.y+1.13,-s.d-3.64*cos(angle));
    cam.lookAt(s.x,s.y+.78,-s.d);
    cam.setViewOffset(w,h,portrait?0:-w*.204,portrait?h*.183:0,w,h);
  } else if(mode==='map'){
    const {focus,scope}=opts;
    const {left=0,bottom=0,top=0}=opts.mapInset||{};
    const w=innerWidth,h=innerHeight;
    const fraction=Math.max(.2,Math.min(1,(h-bottom-top)/h,(w-left)/(h*1.02)));
    cam.fov=2*Math.atan(Math.tan(.177)/fraction)*180/Math.PI;
    cam.near=10;
    cam.position.set(-655,-282,-2995);
    cam.lookAt(0,-396,-520);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const {x,y,zoom:z}=scope;
    if(focus)aim.set(focus.x,height(focus.x,focus.d),-focus.d).project(cam);
    else aim.set(0,0,0);
    cam.setViewOffset(w*z,h*z,
      .5*(w*(z-1)-left)+w*z*(x+.5*aim.x),
      .5*(h*(z-1)+bottom-top)+h*z*(y-.5*aim.y),w,h);
  } else if(mode==='judges'){
    // The line of sight up The Spindle passes just west of two ribs.
    cam.position.set(judgeEye.x,judgeEye.y,-judgeEye.d);
    cam.near=10;
    // Start with the summit and valley, then push in as the rider crosses
    // the open pitches. Use world distance so seeking repeats the pan.
    const broad=.5+.5*cos(s.d*.0219);
    const width=smooth(.08,.88,broad);
    cam.fov=1.16+1.38*width;
    if(opts.weather==='storm')cam.fov*=.81;
    const lead=4.2+width*2.7;
    cam.lookAt(s.x+lead*sin(s.heading),s.y-1.08-width,-s.d-lead*cos(s.heading));
  } else if(mode==='drone'){
    cam.fov=44;
    cam.near=.32;
    const a=.09*s.t+.73;
    cam.position.set(s.x+17*cos(a),s.y+12+5*sin(a),-s.d-12*sin(a));
    aboveSurface(cam,s,2);
    cam.lookAt(s.x+2*sin(s.heading),s.y-.76,-s.d-2*cos(s.heading));
  } else crashCamera(cam,s,opts);
  if(cam.aspect<1&&mode!=='map'&&mode!=='gear'&&mode!=='photo'){
    const thin=smooth(1.03,.42,cam.aspect);
    if(mode==='helmet'){
      // Hold on to the starter and the moving hands on narrow screens.
      cam.fov=min(133,cam.fov+thin*(32+4*(1-smooth(0,8,s.speed))));
      cam.rotateX(-.066*thin);
    }else cam.fov+=18*thin*(mode==='judges'?.047:1);
  }
  if(mode==='helmet'&&opts.trickCam==='rotate')headTurn(cam,s);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return mode;
}
