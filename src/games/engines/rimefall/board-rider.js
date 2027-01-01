import * as T from 'three';
import { clamp, height, smooth } from './terrain.js';
import { createBoardGear, frontFoot, rearFoot, nose, tail } from './board-gear.js';

const V=(...v)=>new T.Vector3(...v),Q=()=>new T.Quaternion();
const {sin,cos,atan,abs,min,max,PI}=Math;
const up=V(0,1,0),right=V(1,0,0),pivotHeight=V(0,.75,0);
const mix=(a,b,f)=>a+(b-a)*f;
const contactZ=[-.61,frontFoot,rearFoot,.59];

// Key poses are board-relative. The grabbing hand's target lives on
// the moving edge, rather than on a fixed point near the rider's chest.
// deck = x,y,z,pitch,yaw,roll. body = x,y,z,bend,yaw,bank.
const tricks={
  mute:{hand:-1,point:[.172,.044,-.071],twist:3.61,
    deck:[.072,.342,-.02,-.11,.20,.37],body:[-.138,.822,.025,-.82,-1.32,.23],
    reach:[-.66,1.33,.48]},
  safety:{hand:1,point:[.172,.044,.07],twist:-3.85,
    deck:[.064,.351,.021,.27,-.25,.21],body:[-.13,.814,-.022,-.84,-1.72,-.205],
    reach:[-.55,1.18,-.691]},
  tail:{hand:1,point:[0,.11,tail+.035],twist:.36,
    deck:[.082,.225,-.024,-.488,-.27,-.04],body:[-.078,.849,.027,-.47,-1.73,-.297],
    reach:[.02,1.48,-.739]},
  japan:{hand:-1,point:[.191,.039,-.495],twist:3.207,
    deck:[-.178,.416,-.012,.55,-.31,-.72],body:[.049,.836,.028,-.34,-1.023,.43],
    reach:[.65,1.32,.477]},
  shifty:{hand:0,
    deck:[0,.155,0,.07,1.02,.033],body:[-.114,.835,0,-.29,-1.975,.096],
    lead:[.63,1.21,-.67],reach:[-.753,1.223,.498]},
  spread:{hand:-1,point:[-.188,.039,-.45],twist:.36,
    deck:[-.34,.559,-.007,.02,.25,-1.09],body:[.022,.814,.03,.145,-1.54,.402],
    reach:[.734,1.54,.19]},
  daffy:{hand:-1,point:[0,.14,nose-.035],twist:-1.054,
    deck:[.031,.214,.035,.568,.156,.163],body:[-.122,.837,-.045,-.376,-1.256,.356],
    reach:[.05,1.18,.864]}
};

// Author the palm in deck coordinates once per hold. Two edges may
// face in exactly opposite directions. Interpolating here, before the
// deck rotates, keeps the thumb on a consistent side of the half-turn.
for(const t of Object.values(tricks))if(t.hand){
  const [x,,z]=t.point;
  const outward=V(Math.sign(x),0,x?0:Math.sign(z));
  t.palm=Q().setFromRotationMatrix(new T.Matrix4().makeBasis(
    V().crossVectors(outward,up),outward,up));
}

export function createBoarder(rig,suit){
  const {body,root,pivot,shell,helmet,limbs,eyeLift,bend,align,floatPhase}=rig;
  const gear=createBoardGear(body,suit,limbs);
  const {deck,shoes}=gear;
  const frame=Q(),world=Q(),inverse=Q(),tilt=Q(),angles=new T.Euler(0,0,0,'YXZ');
  const across=V(),plane=V(),front=V(),tmp=V(),point=V();
  const hip=V(),ankles=[V(),V()],knee=V(),localBack=V();
  const shoulder=V(),wrist=V(),elbow=V(),back=V(),xAxis=V(),yAxis=V(),basis=new T.Matrix4();
  const crossDeck=[],crossBody=[];
  function transition(out,a,b,weight){
    for(let i=0;i<a.length;i++)out[i]=mix(a[i],b[i],weight);
    return out;
  }
  function handTarget(out,trick,side){
    if(trick.hand===side)return out.set(...trick.point).applyQuaternion(deck.quaternion).add(deck.position);
    return out.set(...(!trick.hand&&side<0?trick.lead:trick.reach));
  }

  function contact(s,bank){
    // Account for the full width of the edged base, then sample under
    // both bindings and both contact points to bridge a rounded lip.
    const n=max(.29,plane.y);
    const side=Math.sign(bank);
    let rise=max(0,.133*abs(sin(bank))/n-(s.height||0));
    world.copy(root.quaternion).multiply(pivot.quaternion).multiply(deck.quaternion);
    for(const z of contactZ){
      const w=abs(z)>.5?.157:.141;
      point.set(side*w,0,z).applyQuaternion(world);
      const top=height(s.x+point.x,s.d-point.z);
      rise=max(rise,top-s.y-point.y);
    }
    return min(rise,.36)-.003;
  }
  function joint(mesh,side,jointHeight,out){
    return out.set(side, jointHeight,0).applyQuaternion(mesh.quaternion).add(mesh.position);
  }
  function legs(pov,turn,style,contacts){
    // The shoes are children of the flexing deck. Transform the ankle
    // sockets back to the same space as the hip joints for the leg solve.
    for(let i=0;i<2;i++){
      const boot=shoes[i];
      ankles[i].set(0,.154,.032).applyQuaternion(boot.quaternion).add(boot.position)
        .applyQuaternion(deck.quaternion).add(deck.position);
    }
    for(let pass=0;pass<2;pass++){
      for(let i=0;i<2;i++){
        joint(shell,limbs[i].side*.109,0,hip);
        const len=tmp.subVectors(ankles[i],hip).length();
        if(contacts){
          if(len>.822)tmp.projectOnPlane(contacts.localN).multiplyScalar(.822/len-1);
          else if(tmp.y>-.202){
            // A boot striking a second ledge drives the hips upward.
            // Keep space for the knee to fold against the chest.
            tmp.set(0,max(-.144,-.202-tmp.y),0);
            contacts.lift(max(0,-tmp.dot(contacts.localN)));
          }else continue;
          deck.position.add(tmp);
          ankles[0].add(tmp);
          ankles[1].add(tmp);
        }else if(len>.822)shell.position.addScaledVector(tmp,1-.822/len);
      }
    }
    for(let i=0;i<2;i++){
      const l=limbs[i],side=l.side;
      joint(shell,side*.109,0,hip);
      // Knees follow the respective toe angles. At a deep compression
      // the trailing knee tucks inward while the leading knee opens.
      knee.set(.97,-.048,.336*side+.091*turn)
        .applyQuaternion(deck.quaternion);
      knee.x+=.258*style;
      localBack.copy(knee).projectOnPlane(tmp.subVectors(hip,ankles[i]).normalize()).normalize().negate();
      if(contacts){
        knee.addScaledVector(contacts.localN,.298);
        contacts.brace(l.shin,l.thigh,ankles[i],hip,knee,.397,.064,localBack);
      }
      else bend(l.shin,l.thigh,ankles[i],hip,knee,.397,localBack);
      // A side-on stance exposes the hip seam in a deep tuck. Take the
      // trousers just past the lens, keeping the true leg in the shadow.
      l.lap.visible=pov;
      l.thigh.material=pov?rig.hidden:suit.material;
      if(pov){
        l.lap.geometry=l.thigh.geometry;
        tmp.copy(hip).sub(pivotHeight).applyQuaternion(pivot.quaternion);
        tmp.set(.136*Math.tanh(tmp.x*4),.091+eyeLift.value,.605)
          .applyQuaternion(inverse).add(pivotHeight);
        align(l.lap,l.thigh.position,tmp,localBack);
      }
    }
  }
  // Transport the elbow's preferred bend from the relaxed arm to the
  // current reach. A fixed bend vector projected onto the reach can flip
  // through the sleeve when passing directly over a shoulder.
  const relaxed=V(),pole=V(),dorsal=V(),palmTurn=Q();
  function elbowBend(side,direction,angle){
    pole.set(.632*side,.086,.76).applyQuaternion(shell.quaternion);
    pole.projectOnPlane(relaxed).normalize().applyQuaternion(tilt.setFromUnitVectors(relaxed,direction));
    return pole.applyAxisAngle(direction,angle);
  }
  function glove(index,reach,grip,pov,wave,curl,target,contacts,from,change=1,style=0){
    const l=limbs[index],{hand,side}=l;
    joint(shell,.208*side,.438,shoulder);
    relaxed.set(-.41*side,.808,.42).normalize().applyQuaternion(shell.quaternion);
    back.subVectors(shoulder,hand.position);
    const extension=back.length();
    // A grab can pass very close to the shoulder on the way down.
    // Keep the palm outside the sleeve even as the elbow folds.
    if(extension<.472){
      const reach=max(0,.248-back.dot(relaxed))*smooth(.472,.237,extension)*(1-grip);
      hand.position.addScaledVector(relaxed,-reach);
      back.subVectors(shoulder,hand.position);
    }
    back.normalize();
    if(extension>.811)hand.position.addScaledVector(back,(extension-.811)*(1-grip));
    if(!pov&&!contacts&&grip<1){
      // Draw the leading hand across the chest when winding up a spin
      // from switch, keeping the glove clear of the chin and goggles.
      joint(shell,0,.67,point);
      tmp.subVectors(hand.position,point);
      const d=tmp.length();
      if(d<.289){
        hand.position.addScaledVector(tmp,(.289-d)*(1-grip)/max(.001,d));
        back.subVectors(shoulder,hand.position).normalize();
      }
    }
    // Solve to the palm with a longer lower link, then place the wrist
    // one glove length back along it. The fingers follow the true forearm.
    const dist=max(.13,hand.position.distanceTo(shoulder));
    const along=(dist*dist+.353**2-.455**2)/(2*dist);
    const begin=from?.hand===side?from:null,end=target?.hand===side?target:null;
    const transfer=begin&&end;
    const release=begin?1-change:0;
    const opening=end?change:0;
    const gripTurn=smooth(.125,.967,style)*(release+opening);
    const twist=transfer?mix(begin.twist,end.twist,change):(begin||end)?.twist||0;
    const angle=mix(-.777*side,twist,gripTurn);
    elbow.copy(elbowBend(side,back,angle)).multiplyScalar(Math.sqrt(max(.0004,.353**2-along*along)))
      .addScaledVector(back,-along).add(shoulder);
    if(pov){
      tmp.copy(hand.position).sub(pivotHeight).applyQuaternion(pivot.quaternion).add(pivotHeight);
      tmp.set((.724+.148*wave)*Math.tanh(tmp.x*5),.614+eyeLift.value-.145*reach-.054*wave,.451)
        .sub(pivotHeight).applyQuaternion(inverse).add(pivotHeight);
      back.subVectors(tmp,hand.position).normalize();
      dorsal.copy(up).applyQuaternion(inverse);
      xAxis.set(0,0,1).applyQuaternion(inverse);
      dorsal.applyQuaternion(tilt.setFromUnitVectors(xAxis,back));
    }else{
      back.subVectors(elbow,hand.position).normalize();
      dorsal.set(.524*side,.72,-.37).applyQuaternion(shell.quaternion)
        .projectOnPlane(relaxed).normalize().applyQuaternion(tilt.setFromUnitVectors(relaxed,back));
    }
    // Let the hand hang beyond the sleeve. Rotate to meet a grabbed
    // edge with a thumb on top and the fingers tucked below the base.
    xAxis.crossVectors(dorsal,back);
    if(xAxis.lengthSq()<.009)xAxis.crossVectors(front,back);
    xAxis.normalize();
    yAxis.crossVectors(back,xAxis).normalize();
    hand.quaternion.setFromRotationMatrix(basis.makeBasis(xAxis,yAxis,back));
    hand.rotateZ(side*(.56+.241*wave-.29*reach));
    hand.rotateX(-.118+.219*wave+.238*reach);
    hand.rotateY(side*(.096+.214*wave));
    if(gripTurn){
      const hold=begin||end;
      tilt.copy(hold.palm);
      if(transfer)tilt.slerp(end.palm,change);
      tilt.premultiply(deck.quaternion);
      if(!transfer&&(hold===tricks.spread||pov&&hold===tricks.safety)){
        // Turning over for Method or reaching across the helmet for
        // Indy can carry the palm past 180 degrees. Preserve the roll
        // direction instead of switching to the opposite short arc.
        palmTurn.copy(tilt).invert().multiply(hand.quaternion);
        const {x,y,z,w}=palmTurn;
        const sign=(hold===tricks.spread?-z:x*.21+y*.7+z)<0?-1:1;
        const a=2*Math.acos(clamp(w*sign,-1,1))*(1-gripTurn);
        xAxis.set(x,y,z).normalize();
        hand.quaternion.copy(tilt).multiply(palmTurn.setFromAxisAngle(xAxis,a*sign)).normalize();
      }else hand.quaternion.slerp(tilt,gripTurn);
    }
    gear.curl(index,mix(curl,1,smooth(.61,1,grip)));
    wrist.set(0,0,.108).applyQuaternion(hand.quaternion).add(hand.position);
    const length=back.subVectors(shoulder,wrist).length();
    if(length>.729){
      back.multiplyScalar((1-.729/length)*(1-gripTurn));
      wrist.add(back);hand.position.add(back);
    }
    elbow.copy(elbowBend(side,back.subVectors(shoulder,wrist).normalize(),angle));
    if(contacts){
      contacts.aboveSurface(hand.position,.072);
      wrist.set(0,0,.108).applyQuaternion(hand.quaternion).add(hand.position);
      contacts.brace(l.fore,l.arm,wrist,shoulder,elbow,.35,.056);
    }else bend(l.fore,l.arm,wrist,shoulder,elbow,.35,elbow);
    l.cuff.visible=pov;
    if(pov)align(l.cuff,wrist,tmp);
  }
  function pose(s,pov,sample,time,ready){
    const g=s.dx===undefined?sample?.(s.x,s.d):s;
    const jump=floatPhase(s),grounded=s.grounded!==false;
    const speed=clamp(s.speed/18),chatter=s.chatter||0;
    const flex=s.flex||0,skid=s.skid||0,lean=s.lean||0,brake=s.brake||0;
    const edge=s.edge||0,weight=abs(edge);
    // The board flexes on contact. The legs need a few frames to soak
    // up that impulse before the chest bottoms out and rebounds.
    const age=s.timeSinceLand??1;
    const load=smooth(-.008,.092,age);
    const crouch=s.crouch||0,compression=(s.compression||0)*load*(1+.67*load);
    const spin=(s.spin||0)+(s.switch?PI:0),flip=s.flip||0;
    // On a half-spin the new leading foot has already come around before
    // the landing. Anticipate that switch during extension. Otherwise a
    // shovel rotates into the hill and the hands swap on the next tick.
    const dir=mix(clamp(cos(spin)*2,-1,1),s.switch?-1:1,jump),toe=dir*edge;
    const rotation=clamp((abs(s.spinRate||0)+abs(s.flipRate||0))*.136);
    const jitter=(s.wobble||0)*sin(time*18)+.107*chatter*sin(time*29);
    const trick=tricks[s.grab],style=trick?(s.grabMix||0)*jump:0;
    const previous=trick&&tricks[s.previousGrab];
    const change=previous?smooth(0,1,s.grabBlend??1):1;
    const t=previous?transition(crossDeck,previous.deck,trick.deck,change):trick?.deck;
    const b=previous?transition(crossBody,previous.body,trick.body,change):trick?.body;
    const wait=1-smooth(.08,.42,speed);
    const survey=(.37*sin(.91*time)+.07*sin(time*2.07))*wait+ready.gaze;
    const beat=2.51*time+.045*s.d+.48*sin(time*2.1);
    const rebound=age<.6?clamp((s.lastLanding?.impact??8)/10)*Math.exp(-5.75*age)*sin(17*age):0;
    const tuck=clamp(.215*speed+.42*crouch+.39*compression+.125*rebound+.15*weight+
      .14*brake+.061*sin(beat)+.22*jump+.213*rotation*jump+.162*ready.dip);

    pivot.position.copy(pivotHeight);
    pivot.quaternion.setFromAxisAngle(up,-spin).premultiply(tilt.setFromAxisAngle(right,flip));
    inverse.copy(pivot.quaternion).invert();
    eyeLift.value=pov?jump*(.129*rotation+.445*(1-cos(flip))):0;

    const twist=skid*(1-jump),yaw=s.heading+twist+spin;
    const grade=(g?.dx||0)*sin(yaw)+(g?.dd??Math.tan(s.pitch))*cos(yaw);
    const cross=(g?.dx||0)*cos(yaw)-(g?.dd||0)*sin(yaw);
    // Going over a cornice, the measured grade becomes the wall below
    // before the tail has left the lip. Limit the dive to the departure
    // angle while still facing along the direction of travel.
    const launch=dir*s.pitch;
    const carry=smooth(.5,.96,speed)*smooth(.84,.09,abs(twist))*smooth(.56,1,abs(dir));
    const support=mix(atan(grade),clamp(atan(grade),launch-.072,launch+.072),carry);
    const pitch=mix(support,(s.pitch*.35+.139)*(s.switch?-1:1),jump);
    const roll=atan(cross*cos(pitch))*(1-jump);
    const bank=toe*(.68+.096*speed+.115*flex)*(1-.49*brake)*(1-jump);
    const flutter=chatter*.017*sin(64*time);
    frame.setFromEuler(angles.set(pitch,-twist,roll,'YXZ'));
    across.set(1,0,0).applyQuaternion(frame);
    plane.copy(up).applyQuaternion(frame);
    front.set(0,0,-dir).applyQuaternion(frame);
    deck.rotation.set(mix(pitch+flutter,t?.[3]||0,style),
      mix(-twist,t?.[4]||0,style),mix(roll-bank-.101*jitter,t?.[5]||0,style),'YXZ');
    const tailPressure=grounded?1:smooth(.12,.048,s.airTime)*smooth(.67,.22,s.height);
    const rise=tailPressure?tailPressure*contact(s,bank):0;
    deck.position.set(0,rise+jump*(.104+.126*rotation),0);
    if(style)deck.position.lerp(point.set(...t),style);
    gear.load(flex,lean*.46+.62*chatter*sin(53*time),crouch*.89-lean*.42+.41*chatter*sin(61*time));

    // Most of the stance follows the moving deck. Centring the hips
    // vertically over the bindings overloads the back leg on steep snow.
    // Drop the heel into its highback and drive the toe edge with the knees.
    const balance=.914-.322*tuck-.081*weight-.044*flex*load+.009*sin(time*2.67)
      -.052*smooth(.682,.99,weight);
    const seat=.122+.093*tuck+.043*brake-.057*jitter;
    const press=.072*lean+.039*jitter-.064*crouch+speed*(.021+.017*sin(beat));
    const sink=bank*(.842+.104*speed);
    const leanAcross=balance*sin(sink)-seat*cos(sink);
    const lift=balance*cos(sink)+seat*sin(sink);
    const gravity=.08+.098*brake+(pov?.387:0)*(1-jump);
    shell.position.set(0,rise,0).addScaledVector(up,gravity*lift).addScaledVector(plane,(1-gravity)*lift)
      .addScaledVector(front,press).addScaledVector(across,leanAcross+.014*survey);
    if(pov){
      shell.position.z+=dir*.262*(1-jump);
      shell.position.y-=.121*(1-jump);
      shell.position.x+=.068*(1-jump);
    }
    if(style)shell.position.lerp(point.set(...b),style);
    const rock=-.263-.503*tuck-.291*toe-.138*lean+.07*jitter;
    const face=-twist*(.61-.12*brake)-PI*.5+dir*(.424-.088*toe+.08*brake+.14*survey);
    const lower=dir*(.179+lean*.135+.109*speed-.382*toe+.082*jitter);
    shell.rotation.set(mix(rock,b?.[3]||0,style),mix(face,b?.[4]||0,style),
      mix(lower,b?.[5]||0,style),'YXZ');
    tilt.setFromUnitVectors(up,plane);
    shell.quaternion.premultiply(world.identity().slerp(tilt,.518*(1-jump)));
    helmet.rotation.set(.217+.243*tuck-.044*s.pitch-.22*style,
      dir*(.973+survey-.083*toe-.28*style)+.183*twist,dir*(.143*toe+.059*Math.tanh(edge*2.75)),'YXZ');
    if(jump<1){
      // Look down the fall line through an edged turn and keep the eyes
      // relatively level. Limit the neck's travel on a broadside stop.
      world.setFromEuler(angles.set(clamp(.876*s.pitch-.08-.093*lean-.26*ready.tilt,-.99,.124),
        -.177*edge-.243*twist+.741*survey,-.228*edge,'YXZ'));
      tilt.copy(pivot.quaternion).multiply(shell.quaternion).invert().multiply(world);
      angles.setFromQuaternion(tilt,'YXZ');
      angles.x=clamp(angles.x,-.527,.54);
      angles.y=clamp(angles.y,-1.279,1.279);
      angles.z=clamp(angles.z,-.387,.387);
      helmet.quaternion.slerp(tilt.setFromEuler(angles),1-jump);
    }
    legs(pov,toe,style);

    for(let i=0;i<2;i++){
      const l=limbs[i],{hand,side}=l;
      const lead=.5-.5*side*dir;
      const reach=clamp((1-2*lead)*toe*1.31-.29)*(1-jump);
      const swing=sin(beat+side*1.229);
      const offset=mix(.376+.073*speed,pov?-.607-.127*speed-.208*toe:-.332-.078*speed+.08*toe,lead);
      const forward=mix(-.636+.225*reach,(pov?.347+.18*wait:.655-.245*reach)+.088*speed,lead);
      hand.position.copy(shell.position)
        .addScaledVector(across,offset+(pov?.157:.054)*toe+.117*swing*speed+.157*jitter)
        .addScaledVector(front,forward+.094*swing*speed+.046*ready.sway);
      const high=.061-.085*lead+.075*swing+.146*brake+.09*side*jitter+.075*sin(beat*.71+side)*speed
        +.127*max(0,side*ready.check);
      if(pov)hand.position.y=shell.position.y+high-.427*reach;
      else hand.position.addScaledVector(plane,high-.631*reach);
      if(jump){
        point.set(side*(.465-.281*rotation),1.077+side*.155*sin(2*time),side*(.615-.29*rotation));
        hand.position.lerp(point,jump);
      }
      let grip=trick?.hand===side?style:0;
      if(style){
        handTarget(point,trick,side);
        if(previous){
          // Release, reach above the bindings, then close the fingers
          // on the other edge while the rider tweaks the board through.
          point.lerp(handTarget(tmp,previous,side),1-change);
          const arc=4*change*(1-change);
          point.y+=.203*arc;
          grip=mix(previous.hand===side?style:0,grip,change)*(1-arc);
        }
        hand.position.lerp(point,style);
      }
      if(pov&&jump){
        // During the spin the free hand sweeps around the lens. Keep
        // the grip fixed to the moving board, including on a nose grab.
        point.copy(hand.position).sub(pivotHeight).applyQuaternion(pivot.quaternion).add(pivotHeight);
        const clear=jump*(1-grip)*smooth(.031,-.241,point.z);
        point.x+=.311*Math.tanh(4.5*point.x+side*cos(spin)*.92)*smooth(.763,.135,abs(point.x));
        point.z=max(point.z,-.489);
        point.y=min(point.y,.971+eyeLift.value+.448*point.z+.191*abs(point.x));
        hand.position.lerp(point.sub(pivotHeight).applyQuaternion(inverse).add(pivotHeight),clear);
      }
      if(grounded){
        const gap=tmp.subVectors(hand.position,deck.position).dot(plane);
        if(gap<.062)hand.position.addScaledVector(plane,.062-gap);
      }
      const wave=.58*swing+.42*sin(beat*.717+side*.574);
      const curl=clamp(.319+.202*wave+.22*brake+.145*crouch-.238*reach-.221*jump+.08*wait);
      glove(i,reach,grip,pov,wave,curl,trick,null,previous,change,style);
    }
    if(pov&&jump){
      // A free arm sweeping past a level helmet during a backflip can
      // come as close as the lens. Keep that pass clear of the eye.
      for(const {hand} of limbs){
        point.copy(hand.position).sub(pivotHeight).applyQuaternion(pivot.quaternion).add(pivotHeight);
        const close=smooth(.625,.156,Math.hypot(point.x,point.z+.075));
        eyeLift.value+=max(0,point.y-eyeLift.value-1.143)*close*jump;
      }
    }
  }
  // The soft bindings keep both feet attached. Let the edge act as a
  // lever on the hips when a nose or tail hits the slope during a roll.
  const probes=[[-.156,0,-.61],[.156,0,-.61],[-.155,0,.592],[.155,0,.592],
    [-.14,0,frontFoot],[.14,0,frontFoot],[-.14,0,rearFoot],[.14,0,rearFoot],
    [-.137,0,0],[.137,0,0],
    [-.107,.087,-.811],[.107,.087,-.811],[-.11,.06,.778],[.11,.06,.778]];
  const axis=V(),tangent=V();
  function pressureAtEdge(clearance){
    let depth=0;
    for(const p of probes){
      point.set(...p).applyQuaternion(deck.quaternion).add(deck.position);
      depth=max(depth,-clearance(point));
    }
    return min(depth,.245);
  }
  function spill(fall,contacts,age,take,settle,pulse){
    const {localN,clearance,aboveSurface,pose}=contacts;
    const flail=1-settle;
    const kick=sin(10.14*age+1.17)*flail;
    const swing=cos(7.158*age-.76)*flail;
    pose(deck,fall.board,.108*kick,-.036+flail*(.16+.123*pulse),.028+.153*swing,
      .381*kick,.351*swing,-.28*kick,take);
    gear.load(0,.33*swing,.294*kick);
    const pressure=clamp(.164-clearance(deck.position),0,.369);
    contacts.lift(pressure*smooth(.136,.612,localN.y));
    aboveSurface(deck.position,.164);
    deck.position.addScaledVector(localN,-max(0,clearance(deck.position)-.161)*settle);
    axis.set(0,0,1).applyQuaternion(deck.quaternion);
    across.set(1,0,0).applyQuaternion(deck.quaternion);
    const dot=axis.dot(localN);
    const height=clearance(deck.position);
    const bevel=.154*abs(across.dot(localN))+.016;
    // Nearly vertical, the board pivots on its end and carries the hips
    // over it. A flat projection here would spin the tip through 180° in
    // one frame as the tail passed over the point of contact.
    const vault=smooth(.63,.973,abs(dot))*max(0,.73*abs(dot)+bevel-height);
    contacts.lift(vault);
    const limit=max(.018,(height+vault-bevel)/.73);
    const bend=clamp(dot,-limit,limit);
    if(dot!==bend){
      tangent.copy(axis).projectOnPlane(localN).normalize()
        .multiplyScalar(Math.sqrt(1-bend*bend)).addScaledVector(localN,bend);
      deck.quaternion.premultiply(tilt.setFromUnitVectors(axis,tangent));
    }
    for(let i=0;i<2;i++){
      const lift=pressureAtEdge(clearance);
      if(lift<.002)break;
      const response=lift*smooth(.045,.635,localN.y);
      contacts.lift(response);
      deck.position.addScaledVector(localN,lift-response);
    }
    frame.copy(deck.quaternion);
    front.set(0,0,-1).applyQuaternion(frame);
    legs(false,0,0,contacts);
    contacts.lift(pressureAtEdge(clearance));
    const tuck=smooth(.264,.868,localN.y)*flail;
    for(let i=0;i<2;i++){
      const {side,hand}=limbs[i];
      pose(hand,fall.initial[i].hand,.241+.377*side*swing+.284*tuck,
        1.073+.231*side+.27*kick-.142*tuck,side*(.631+.155*kick-.172*tuck)+.162*swing,0,0,0,take);
      aboveSurface(hand.position,.066);
      glove(i,0,0,false,kick,.098+.281*settle,null,contacts);
    }
  }
  return {pose,spill,select:gear.select,gear};
}
