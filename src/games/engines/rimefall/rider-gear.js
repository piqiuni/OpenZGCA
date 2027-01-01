import * as T from 'three';
import { clamp, height, sample } from './terrain.js';
import { stoneHeight } from './outcrops.js';

const V=(...v)=>new T.Vector3(...v),Q=()=>new T.Quaternion();
const dt=1/120;
const skiPoints=[-.961,-.51,0,.44,.764],polePoints=[-.606,0,.566];
const poleFrame=new T.Quaternion().setFromAxisAngle(V(1,0,0),Math.PI/2);
const shaft=V(),wide=V(),up=V(),n=V(),t=V(),contact=V(),offset=V();
const delta=Q(),frame=new T.Matrix4(),ground={};

export function snowNormal(x,z,out) {
  sample(x,-z,ground);
  return out.set(-ground.dx,1,ground.dd).normalize();
}

export function groundHeight(x,z) {
  return stoneHeight(x,-z,height(x,-z));
}

// Both objects are rods along local Z. The ski's origin is the binding,
// the pole's is half a metre below the grip. Positions are world metres,
// independent of the movement of the rider and camera after the release.
class Rod {
  constructor(hit,side,ski,start) {
    this.ski=ski;
    this.frames=[];
    this.p=start.position.clone();
    this.q=start.quaternion.clone();
    this.spin=V();
    this.v=V(hit.vx,hit.vy,-hit.vd);
    this.contactTime=0;
    const normal=snowNormal(hit.x,-hit.d,V());
    const front=V(Math.sin(hit.heading),0,-Math.cos(hit.heading));
    front.y=-front.dot(normal)/normal.y;
    front.normalize();
    const right=V().crossVectors(front,normal).normalize();
    const hitSpeed=clamp(hit.speed/20);
    const closing=clamp(-this.v.dot(normal),0,14);
    // A heavy landing sheds horizontal speed when the edge bites. Use the
    // remaining glide as the launch velocity, not the pre-impact vertical
    // speed projected down the slope (which would catapult the equipment).
    const bite=clamp((closing/normal.y-2)*.04,0,.24);
    const grade=-(this.v.x*normal.x+this.v.z*normal.z)/normal.y;
    const limit=Math.max(4,hit.speed*.93);
    this.v.y=clamp(grade,-limit,limit);
    this.v.multiplyScalar(1-bite);
    // The heel pops free. The ski retains most of its forward momentum,
    // while the basket and grip catch in the loose snow much earlier.
    if(ski){
      this.q.setFromRotationMatrix(frame.makeBasis(right,normal,t.copy(front).negate()));
      if(hit.switch)this.q.multiply(delta.setFromAxisAngle(up.set(0,1,0),Math.PI));
      this.q.multiply(delta.setFromEuler(new T.Euler(.222,.23*side,.29*side,'YXZ')));
      this.p.addScaledVector(normal,.176).addScaledVector(right,.187*side);
      this.v.multiplyScalar(.89).addScaledVector(front,.326)
        .addScaledVector(right,side*(2.454+.853*hitSpeed))
        .addScaledVector(normal,2.916+hitSpeed*.788+closing*.027);
      this.spin.copy(right).multiplyScalar(-4.37-1.714*hitSpeed)
        .addScaledVector(front,-side*.88)
        .addScaledVector(normal,side*7.79-.34*(hit.spinRate||0));
    }else{
      shaft.copy(right).multiplyScalar(side*.69).addScaledVector(front,-.516)
        .addScaledVector(normal,-.46).normalize();
      this.q.setFromUnitVectors(t.set(0,0,-1),shaft);
      this.p.addScaledVector(shaft,.507);
      this.v.multiplyScalar(.928).addScaledVector(right,side*2.551)
        .addScaledVector(normal,2.078+.636*hitSpeed);
      this.spin.copy(normal).multiplyScalar(side*8.4).addScaledVector(right,7.166);
    }
    this.p.y=Math.max(this.p.y,groundHeight(this.p.x,this.p.z)+.104);
    this.record();
  }
  record() {
    const position=this.p.clone(),quaternion=this.q.clone();
    if(!this.ski){
      position.addScaledVector(shaft.set(0,0,1).applyQuaternion(quaternion),.507);
      quaternion.multiply(poleFrame);
    }
    this.frames.push({position,quaternion});
  }
  step(){
    const {p,q,v,spin,ski}=this;
    const speed=v.length();
    const drag=ski?.18+.016*speed:.52+.026*speed;
    v.multiplyScalar(1-drag*dt);
    v.y-=9.81*dt;
    p.addScaledVector(v,dt);
    const rate=spin.length();
    if(rate>1e-5)q.premultiply(delta.setFromAxisAngle(t.copy(spin).multiplyScalar(1/rate),dt*rate));
    spin.multiplyScalar(1-(ski?.36:.716)*dt);
    shaft.set(0,0,1).applyQuaternion(q);
    wide.set(1,0,0).applyQuaternion(q);
    up.set(0,1,0).applyQuaternion(q);
    let strike=false;
    for(const along of ski?skiPoints:polePoints){
      offset.copy(shaft).multiplyScalar(along);
      contact.addVectors(offset,p);
      const floor=groundHeight(contact.x,contact.z);
      if(contact.y-floor>.49)continue;
      snowNormal(contact.x,contact.z,n);
      const binding=along===0?.12*Math.max(0,-up.dot(n)):0;
      const width=ski?.014+.055*Math.abs(wide.dot(n))+binding:along<0?.043:.019;
      const push=(floor-contact.y)*n.y+width;
      if(push<=0)continue;
      strike=true;
      p.addScaledVector(n,Math.min(push,.21));
      // Normal impulse at the shovel, tail or binding. Off-centre impacts
      // transfer some linear velocity to pitch and kick the other end up.
      t.crossVectors(offset,n);
      const closing=-v.dot(n)-spin.dot(t);
      if(closing<=0)continue;
      const inertia=ski?3.12:8.48;
      const restitution=closing>1.31?(ski?.31:.224):.024;
      const impulse=closing*(1+restitution)/(1+inertia*t.lengthSq());
      v.addScaledVector(n,impulse);
      spin.addScaledVector(t,impulse*inertia);
    }
    if(strike){
      this.contactTime+=dt;
      snowNormal(p.x,p.z,n);
      const edge=Math.abs(shaft.dot(v))/Math.max(1,speed);
      // The brake arms and open bindings dig in. Crosswise sliding loses
      // momentum faster. A fresh cliff edge can still send the ski airborne.
      const resistance=ski?1.03+.83*(1-edge)+ground.depth*.28:2.43;
      v.multiplyScalar(Math.max(0,1-dt*(resistance+1.43/Math.max(.01,speed))));
      spin.multiplyScalar(1-4.15*dt);
      if(this.contactTime>.065&&Math.abs(v.dot(n))<1.62){
        t.copy(shaft).projectOnPlane(n).normalize();
        if(t.lengthSq()>.5){
          wide.crossVectors(n,t).normalize();
          if(up.dot(n)<0){wide.negate();n.negate();}
          delta.setFromRotationMatrix(frame.makeBasis(wide,n,t));
          q.slerp(delta,.138);
          spin.lerp(up.copy(n).multiplyScalar(spin.dot(n)),.137);
        }
      }
    }else this.contactTime*=.92;
    this.record();
  }
  at(age,out){
    // Lazy fixed ticks, including when the first view is a replay cut
    // straight to the aftermath. Between ticks only interpolate the pose.
    const frame=clamp(age,0,5)/dt;
    const i=Math.floor(frame);
    while(this.frames.length<=i+1)this.step();
    const a=this.frames[i],b=this.frames[i+1];
    out.position.lerpVectors(a.position,b.position,frame-i);
    out.quaternion.slerpQuaternions(a.quaternion,b.quaternion,frame-i);
  }
}

export function releaseGear(hit,side,ski,start){
  return new Rod(hit,side,ski,start);
}
