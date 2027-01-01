import * as T from 'three';
import { sample, clamp, smooth } from './terrain.js';
import { releaseGear, groundHeight } from './rider-gear.js';
import { rockSupport } from './rider-rock.js';
import { createState, crash, step, STEP } from './physics.js';

const V=(...v)=>new T.Vector3(...v),Q=()=>new T.Quaternion();
const up=V(0,1,0),joint=V(0,.75,0),down=V(0,-1,0);
const {sin,cos,abs,min,max}=Math;
function copyPose(o){
  return {position:o.position.clone(),quaternion:o.quaternion.clone()};
}

// Predict the first sustained contact using a separate copy of the
// trajectory. A short slide can end on the next ledge several metres
// below. Tying the roll to instantaneous height reverses the animation
// every time the rider bounces.
function rollDuration(hit){
  const {x,d,y,vx,vd,vy,speed,heading}=hit;
  const ghost=Object.assign(createState(x,d,speed,heading),{y,vx,vd,vy});
  crash(ghost);
  const nominal=.816+.286*clamp(hit.speed/25);
  let contact=0;
  while(ghost.crashTime<4.5) {
    step(ghost);
    if(ghost.crashTime<nominal-.14)continue;
    contact+=STEP*(1-smooth(.108,.416,ghost.height));
    if(contact>=.14)break;
  }
  return ghost.crashTime;
}

// Keep the intact pose as the starting point. In particular a crash from
// a grab or a partly completed flip must not snap back to an upright pose.
function impact(s,ride,rig) {
  const hit=s.crashStart||s;
  const landing=s.lastLanding?.grade==='crash'?s.lastLanding:null;
  const reverse=!!hit.switch!==!!(landing&&abs(landing.spin/180)%2);
  const g=sample(hit.x,hit.d);
  const start={...s,...hit,grounded:hit.y<=g.y+.026,crashed:false,crashTime:0,
    height:max(0,hit.y-g.y),t:s.t-s.crashTime,dx:g.dx,dd:g.dd,depth:g.depth,
    timeSinceLand:max(0,s.timeSinceLand-s.crashTime),switch:reverse,
    compression:.47,wobble:0,chatter:0};
  ride(start,false,sample);
  const {root,pivot,shell,helmet,limbs}=rig;
  const spin=root.quaternion.clone().multiply(pivot.quaternion);
  // In a carve the outside ski is carrying the load. On a flat landing
  // the uphill edge usually catches first, before the other ski touches.
  const bank=g.dx*cos(hit.heading)-g.dd*sin(hit.heading);
  const side=abs(hit.edge)>.265 ? -Math.sign(hit.edge) : (bank<0?-1:1)*(reverse?-1:1);
  const leading=side*(reverse?-1:1);
  const normal=V(-g.dx,1,g.dd).normalize();
  const front=V(sin(hit.heading),0,-cos(hit.heading));
  front.y=-front.dot(normal)/normal.y;
  front.normalize();
  const right=V().crossVectors(front,normal).normalize();
  const impactSpeed=landing?.impact||0;
  // A board still locked to both boots adds inertia to the roll.
  const rate=clamp(4.74+hit.speed*.37+impactSpeed*.18+abs(hit.flipRate)*.22,5,13.7)*(s.board?.852:1);
  const duration=rollDuration(hit);
  const fallBack=hit.flipRate>2.1||start.lean<-.47;
  const axis=right.clone().multiplyScalar(fallBack?.966:-.946)
    .addScaledVector(front,leading*.432-hit.edge*.32)
    .addScaledVector(normal,-.193*leading-hit.spinRate*.064-hit.skid*.29).normalize();
  // At rest the shoulder and the leg still in its binding are downhill
  // against the snow. The released boot can swing over the other leg.
  const across=normal.clone().multiplyScalar(side);
  const toward=right.clone().multiplyScalar(.722*leading).addScaledVector(front,s.board?-.82:.692).normalize();
  const rest=Q().setFromRotationMatrix(new T.Matrix4().makeBasis(across,toward,V().crossVectors(across,toward)));
  if(s.board&&rig.boarder){
    const board=copyPose(rig.boarder.gear.deck);
    const initial=limbs.map(l=>({hand:copyPose(l.hand)}));
    return {hit,normal,spin,side,rate,duration,axis,rest,initial,board,
      shell:copyPose(shell),helmet:copyPose(helmet)};
  }
  const anchor=rockSupport(start,V()).add(joint);
  function world(o) {
    const pose=copyPose(o);
    pose.position.sub(joint).applyQuaternion(spin).add(anchor);
    pose.quaternion.premultiply(spin);
    return pose;
  }
  const gear={...hit,switch:reverse};
  const ski=releaseGear(gear,leading,true,world(limbs[side>0?1:0].ski));
  const pole=releaseGear(gear,-leading,false,world(limbs[side>0?0:1].hand));
  const initial=limbs.map(l=>({hand:copyPose(l.hand),foot:copyPose(l.foot),pole:copyPose(l.stick)}));
  return {hit,normal,spin,side,rate,duration,axis,rest,initial,ski,pole,
    shell:copyPose(shell),helmet:copyPose(helmet)};
}

export function createSpill(rig,ride) {
  const {root,pivot,shell,helmet,limbs,bend}=rig;
  const centre=V(),normal=V(),localN=V(),along=V(),point=V(),probe=V(),tangent=V();
  const shoulder=V(),hip=V(),wrist=V(),knee=V(),elbow=V(),ankle=V(),shaft=V();
  const orientation=Q(),inverse=Q(),shift=Q(),turn=Q(),rot=new T.Euler(0,0,0,'YXZ');
  const loose={position:V(),quaternion:Q()};
  let fall;

  // Coordinates in the rig are measured from the original boot soles,
  // while the pivot is at the pelvis. World Z is negative downhill.
  function world(p) {
    return point.copy(p).sub(joint).applyQuaternion(orientation).add(centre);
  }
  function clearance(p) {
    const w=world(p);
    return (w.y-groundHeight(w.x,w.z))*normal.y;
  }
  function shellDepth(x,y,z,r) {
    probe.set(x,y,z).applyQuaternion(shell.quaternion).add(shell.position);
    return r-clearance(probe);
  }
  function protectTorso() {
    // Treat the pelvis, pack, shoulders and helmet as overlapping
    // spheres. On a convex edge the helmet can hit before the hips do.
    for(let i=0;i<7;i++){
      const depth=max(shellDepth(0,.008,0,.188),shellDepth(0,.289,.177,.173),
        shellDepth(0,.358,-.049,.168),shellDepth(-.186,.437,0,.109),
        shellDepth(.186,.437,0,.109),shellDepth(0,.67,0,.155));
      if(depth<.002)break;
      centre.addScaledVector(normal,min(depth,.318));
    }
  }
  function aboveSurface(p,r) {
    for(let i=0;i<4;i++){
      const lift=r-clearance(p);
      if(lift<.002)break;
      p.addScaledVector(localN,min(lift,.276));
    }
  }
  function jointLimit(mesh,offset,base,length) {
    const reach=along.subVectors(base,offset).length();
    if(reach>length){
      along.multiplyScalar(1-length/reach);
      offset.add(along);mesh.position.add(along);
    }
  }
  function clearSki(foot) {
    const height=max(.015,clearance(foot.position));
    const axis=along.set(0,0,1).applyQuaternion(foot.quaternion);
    const angle=axis.dot(localN);
    let slope=clamp(angle,-height/.795,height/1.03);
    const vertical=smooth(.838,.997,abs(angle));
    slope+=(angle-slope)*vertical;
    tangent.copy(axis).projectOnPlane(localN).normalize();
    for(let i=0;i<3;i++){
      shaft.copy(tangent).multiplyScalar(Math.sqrt(max(0,1-slope*slope))).addScaledVector(localN,slope);
      if(i===2)break;
      const tip=clearance(probe.copy(foot.position).addScaledVector(shaft,-1.03));
      const tail=clearance(probe.copy(foot.position).addScaledVector(shaft,.795));
      const adjustment=(min(0,tip)/1.03-min(0,tail)/.795)*(1-vertical);
      if(abs(adjustment)<.012)break;
      slope=clamp(slope+clamp(adjustment,-.348,.348),-.984,.984);
    }
    foot.quaternion.premultiply(turn.setFromUnitVectors(axis,shaft));
  }
  function bridgeSki(foot){
    // On a rock both ends can catch while the binding is already clear.
    for(let i=0;i<3;i++){
      const tip=clearance(probe.set(0,.046,-1.04).applyQuaternion(foot.quaternion).add(foot.position));
      const tail=clearance(probe.set(0,.05,.81).applyQuaternion(foot.quaternion).add(foot.position));
      const rise=-min(tip,tail);
      if(rise<.009)break;
      const lift=min(rise,.166);
      foot.position.addScaledVector(localN,lift);
      ankle.addScaledVector(localN,lift);
    }
  }
  function clearPole(stick){
    // The grip is fixed in the hand but the wrist can turn to let the
    // basket slide out of the way, including during the release.
    shaft.copy(down).applyQuaternion(stick.quaternion);
    tangent.copy(shaft).projectOnPlane(localN).normalize();
    let dot=shaft.dot(localN);
    probe.copy(shaft);
    for(let i=0;i<3;i++){
      const tip=clearance(along.copy(stick.position).addScaledVector(probe,1.12));
      if(tip>.013)break;
      dot=clamp(dot+(.016-tip)/1.12,-1,.999);
      probe.copy(tangent).multiplyScalar(Math.sqrt(1-dot*dot)).addScaledVector(localN,dot);
    }
    stick.quaternion.premultiply(turn.setFromUnitVectors(shaft,probe));
  }
  function brace(lower,upper,a,b,joint,length,radius,back){
    bend(lower,upper,a,b,joint,length,back);
    const push=radius-clearance(upper.position);
    if(push<.002)return;
    // Rotate a bent knee or elbow about the line between its endpoints.
    // This preserves the bone lengths even on a very steep wall.
    along.subVectors(a,b);
    const radius2=length*length-.25*along.lengthSq();
    if(radius2<.002)return;
    tangent.copy(localN).projectOnPlane(along.normalize());
    const amount=Math.sqrt(radius2)*tangent.length();
    if(amount<.012)return;
    tangent.normalize();
    const angle=clamp(joint.dot(tangent)+push/amount,-1,1);
    joint.projectOnPlane(tangent).normalize().multiplyScalar(Math.sqrt(1-angle*angle))
      .addScaledVector(tangent,angle);
    bend(lower,upper,a,b,joint,length,back);
  }
  function detach(mesh,gear,age,start,duration,isPole=false) {
    const t=smooth(start,start+duration,age);
    if(!t)return;
    gear.at(age,loose);
    loose.position.sub(centre).applyQuaternion(inverse).add(joint);
    loose.quaternion.premultiply(inverse);
    mesh.position.lerp(loose.position,t);
    if(isPole){
      // A shaft is axially symmetric. Interpolate its direction instead
      // of letting the arbitrary wrist roll flip it through a half-turn.
      shaft.copy(down).applyQuaternion(mesh.quaternion);
      probe.copy(down).applyQuaternion(loose.quaternion);
      mesh.quaternion.setFromUnitVectors(down,shaft.lerp(probe,t).normalize());
    }else mesh.quaternion.slerp(loose.quaternion,t);
  }
  function pose(mesh,from,x,y,z,rx,ry,rz,amount) {
    mesh.position.set(x,y,z).lerp(from.position,1-amount);
    mesh.quaternion.setFromEuler(rot.set(rx,ry,rz,'YXZ')).slerp(from.quaternion,1-amount);
  }
  const contacts={localN,pose,clearance,aboveSurface,brace,
    lift:amount=>centre.addScaledVector(normal,amount)};
  function update(s) {
    if(!fall||fall.hit!==(s.crashStart||s))fall=impact(s,ride,rig);
    const age=clamp(s.crashTime||0,0,5);
    const {side,rate,duration,axis}=fall;
    const take=smooth(0,.233,age);
    const settle=smooth(duration,duration+.621,age);
    const flail=1-settle;
    const pulse=sin(age*rate+.64);
    // A caught edge turns down-course momentum into a shoulder roll.
    // Preserve the angular velocity for the first flight, then lose it
    // quickly as the jacket and pack drag through the snow.
    const elapsed=min(age,duration),drag=min(elapsed,1);
    const radians=rate*(drag-.147*drag*drag+.706*(elapsed-drag));
    orientation.setFromAxisAngle(axis,radians).multiply(fall.spin).slerp(fall.rest,settle);
    rockSupport(s,centre,normal);
    shift.identity().slerp(turn.setFromUnitVectors(fall.normal,normal),settle);
    orientation.premultiply(shift);
    inverse.copy(orientation).invert();
    localN.copy(normal).applyQuaternion(inverse);
    root.position.set(s.x,s.y,-s.d);root.rotation.y=-s.heading;
    centre.addScaledVector(up,.75*(1-take))
      .addScaledVector(normal,take*(.211+.441*(1-smooth(.113,.694,age))));
    if(fall.board){
      const tuck=smooth(.264,.868,localN.y)*flail;
      pose(shell,fall.shell,-side*.032-.116*tuck,.77+.054*flail*pulse-.049*tuck,.031,
        -.286-.396*flail*(.61+.39*pulse)-.471*tuck,-1.436+.27*flail*pulse,.077+.296*flail*sin(age*8),take);
      pose(helmet,fall.helmet,0,.67,0,.119-.218*flail-.163*tuck,.692+.336*flail*pulse,.082*side,take);
    }else{
      pose(shell,fall.shell,-side*.035,.791+.052*flail*pulse,.056,
        -.365-.363*flail*(.63+.37*pulse),side*(.19+.21*pulse*flail),
        side*(.078+.14*flail*sin(age*8)),take);
      pose(helmet,fall.helmet,0,.67,0,.185-.266*flail,side*(-.39+.412*flail*pulse),.082*side,take);
    }
    protectTorso();
    if(fall.board)rig.boarder.spill(fall,contacts,age,take,settle,pulse);
    else for(let i=0;i<2;i++){
      const {foot,side:sign}=limbs[i],free=sign===side;
      const kick=sin(age*10.143+sign*1.551)*flail;
      const swing=cos(age*7.197+sign*1.441)*flail;
      const width=(free?.223:.291)+flail*(free?.081:-.02)+.12*swing
        -settle*(free?.271:-.023);
      pose(foot,fall.initial[i].foot,sign*width,(free?.112:-.048)+flail*.124+.171*kick,
        (free?-.32:.17)+flail*(.266*swing-.163),
        (free?.188:-.297)+.954*kick,.41*swing+.216*kick,sign*(.128+.413*swing),take);
      if(!free){
        // If the tail catches almost vertically, pivot the rider over
        // it. The attached ski can then continue its arc without the
        // shovel snapping around as the boot pitches through vertical.
        const dot=along.set(0,0,1).applyQuaternion(foot.quaternion).dot(localN);
        const base=along.subVectors(centre,root.position).dot(normal);
        const supported=foot.position.dot(localN)-.75*localN.y+base+(s.height||0)*normal.y;
        const lift=max(0,dot*(dot<0?-.795:1.03)-supported);
        centre.addScaledVector(normal,lift*smooth(.027,.961,abs(dot)));
      }
    }
    shift.copy(root.quaternion).invert();
    pivot.position.subVectors(centre,root.position).applyQuaternion(shift);
    pivot.quaternion.copy(shift).multiply(orientation);
    if(fall.board)return;

    for(let i=0;i<2;i++){
      const l=limbs[i],b=fall.initial[i],sign=l.side,free=sign===side;
      const {foot,ski,hand,stick}=l;
      const kick=sin(age*10.143+sign*1.551)*flail;
      const swing=cos(age*7.197+sign*1.441)*flail;
      hip.set(.106*sign,0,0).applyQuaternion(shell.quaternion).add(shell.position);
      aboveSurface(foot.position,free?.054:.043);
      if(!free)clearSki(foot);
      ankle.set(0,.19,0).applyQuaternion(foot.quaternion).add(foot.position);
      // A folded boot can be forced right up against the seat as the
      // pelvis rolls over. Slide it along the snow before solving the
      // knee, leaving enough clearance for the boot cuff and thigh.
      const fold=clamp((ankle.y-hip.y+.39)*.96,0,.42);
      if(fold>0){
        along.set(.34*sign,-1,1.17).projectOnPlane(localN).multiplyScalar(fold);
        foot.position.add(along);
        aboveSurface(foot.position,free?.054:.043);
        if(!free)clearSki(foot);
        ankle.set(0,.19,0).applyQuaternion(foot.quaternion).add(foot.position);
      }
      if(!free)bridgeSki(foot);
      jointLimit(foot,ankle,hip,.83);
      knee.set((free?.328:.042)*sign,-.095,-1).addScaledVector(localN,.423-.45*settle);
      brace(l.shin,l.thigh,ankle,hip,knee,.397,.062);
      ski.position.copy(foot.position);ski.quaternion.copy(foot.quaternion);
      if(free)detach(ski,fall.ski,age,.006,.069);

      // Get the lower forearm out to brace. The other hand travels in
      // a wider arc before folding over the chest.
      shoulder.set(.208*sign,.438,0).applyQuaternion(shell.quaternion).add(shell.position);
      pose(hand,b.hand,sign*((free?.314:.194)+flail*.399+.14*kick-settle*(free?.484:.018)),
        (free?.94:1.378)+swing*.359,-.612+flail*.236+.196*kick,
        -.674+.861*swing,.312*sign+.492*kick,-sign*(.83+.313*kick),take);
      aboveSurface(hand.position,.067);
      wrist.set(sign*.041,-.01,.105).applyQuaternion(hand.quaternion).add(hand.position);
      jointLimit(hand,wrist,shoulder,.716);
      elbow.set(sign*(free?.734:.138),-1,.29).addScaledVector(localN,.438-.724*settle);
      brace(l.fore,l.arm,wrist,shoulder,elbow,.346,.048);
      l.cuff.visible=false;
      stick.position.copy(hand.position);
      // The pole still in hand can scrape along the snow. Restrict its
      // pitch against the tangent plane to avoid spearing the hillside.
      shaft.set(.28*sign+.284*kick,-.899+.556*swing,.457-.688*kick-1.31*settle).normalize();
      const depth=clamp((clearance(stick.position)-.038)/1.145);
      const plane=tangent.copy(shaft).projectOnPlane(localN);
      const outward=smooth(.85,.147,plane.length())*smooth(-.378,.063,plane.x*sign);
      plane.x+=sign*.724*outward;
      plane.projectOnPlane(localN).normalize()
        .multiplyScalar(Math.sqrt(1-depth*depth)).addScaledVector(localN,-depth);
      shaft.lerp(plane,shaft.dot(localN)<-depth?1:settle).normalize();
      probe.copy(down).applyQuaternion(b.pole.quaternion);
      stick.quaternion.setFromUnitVectors(down,shaft.lerp(probe,1-take).normalize());
      if(!free)detach(stick,fall.pole,age,.032,.116,true);
      if(free||age<.149)clearPole(stick);
    }
  }
  return { update, reset(){fall=null;} };
}
