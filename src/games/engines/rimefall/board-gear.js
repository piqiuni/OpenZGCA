import * as T from 'three';
import { Kit } from './alpine-kit.js';
import { smooth } from './terrain.js';
import { tailored } from './rider-fabric.js';
import { cinch } from './rider-fasteners.js';

// Local board coordinates, in metres. The longer nose is at negative Z.
// The bindings are set back 8 mm on a 574 mm regular stance.
export const frontFoot=-.279,rearFoot=.295, nose=-.842,tail=.818;
const dark=0x111827,ink=0x070e15,steel=0x89959f;
const sections=[
  [nose,.026,.101],[-.839,.053,.099],[-.831,.084,.095],[-.816,.111,.087],
  [-.788,.134,.071],[-.755,.15,.05],[-.709,.16,.026],[-.658,.161,.01],
  [-.61,.159,.002],[-.566,.156,0],[-.47,.15,0],[-.38,.145,0],
  [frontFoot,.14,0],[-.171,.136,0],[-.061,.134,0],[.047,.134,0],
  [.158,.136,0],[rearFoot,.14,0],[.389,.144,0],[.503,.15,0],
  [.59,.154,0],[.651,.156,.004],[.712,.154,.021],[.755,.143,.042],
  [.791,.126,.058],[.807,.096,.065],[.815,.066,.069],[tail,.038,.071]
];

const camber=z=>.009*(1-smooth(0,.49,Math.abs(z)));
const endBend=z=>.028*smooth(.446,.87,Math.abs(z));
function flexible(g){
  const a=g.attributes.position;
  const load=[],tip=[],kick=[];
  for(let i=0;i<a.count;i++){
    const z=a.getZ(i),bend=endBend(z);
    // Flatten the camber between the feet, with a separately weighted
    // shovel and tail to show load transfer on an ollie and touchdown.
    load.push(0,-camber(z)+bend*.6,0);
    tip.push(0,z<0?bend:0,0);
    kick.push(0,z>0?bend:0,0);
  }
  g.morphTargetsRelative=true;
  g.morphAttributes.position=[load,tip,kick].map(data=>new T.Float32BufferAttribute(data,3));
  g.computeVertexNormals();
  return g;
}
function sheet(base){
  const g=new T.BufferGeometry(),positions=[],uv=[],indices=[];
  for(const [z,w,rise] of sections){
    for(const side of [-1,1]){
      positions.push(side*w,rise+camber(z)+(base?0:.014),z);
      uv.push(base?+(side<0):+(side>0),1-(z-nose)/(tail-nose));
    }
    const j=positions.length/3-4;
    if(j>=0){
      if(base)indices.push(j,j+1,j+2,j+2,j+1,j+3);
      else indices.push(j,j+2,j+1,j+1,j+2,j+3);
    }
  }
  g.setIndex(indices);
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  return flexible(g);
}
function sidewall(){
  const kit=new Kit();
  for(const side of [-1,1]){
    const row=side<0?sections:[...sections].reverse();
    for(const [z,w,rise] of row){
      const j=kit.p.length/3;
      for(const [thickness,dye] of [[0,steel],[.0032,steel],[.004,ink],[.014,dark]]){
        kit.point(side*w,camber(z)+rise+thickness,z,dye);
      }
      if(!j)continue;
      for(let k=j;k<j+3;k++)kit.quad(k-4,k,k+1,k-3);
    }
  }
  const j=kit.p.length/3;
  for(let k=0;k<3;k++)kit.quad(j-4+k,k,k+1,j-3+k);
  const g=kit.geometry();
  g.setAttribute('uv',new T.BufferAttribute(new Float32Array(kit.c.length/3*2),2));
  return flexible(g);
}

// The highback and ankle strap are moulded around a soft boot. Heel is
// local +Z here, becoming the -X edge when the foot turns across the deck.
function boot(side,p){
  const k=new Kit();
  k.loft(ink,[[.0,.068,.127],[.01,.069,.129],[.024,.068,.128]],12,0,.35)
    .loft(steel,[[.022,.062,.152,-.01],[.033,.063,.155,-.01]],14,0,.44)
    .loft(p.boot,[
      [.031,.063,.151,-.01],[.073,.065,.15,-.01],
      [.104,.062,.144,-.006,0,p.toe],[.126,.061,.119,.013],
      [.154,.062,.091,.034],[.213,.067,.078,.044],
    [.245,.069,.077,.041,0,p.cuff],[.26,.066,.072,.034,0,ink]
    ],14,0,.67);
  k.loft(ink,[[.206,.074,.081,.034],[.238,.073,.082,.034]],14,0,.63);
  k.bar(p.trim,0,.22,-.049,.059,.014,.005);
  for(let i=0;i<4;i++){
    const y=.127+i*.021,z=-.081+i*.009;
    k.tube(steel,[-.046,y,z],[.044,y+.013,z+.009],.0035,.0035,5)
      .tube(p.cuff,[.045,y,z],[-.045,y+.013,z+.009],.0035,.0035,5);
  }
  for(const a of [-1,1]){
    k.bar(dark,a*.067,.029,-.009,.012,.045,.238)
      .tube(ink,[a*.066,.039,.052],[a*.065,.116,.137],.013,.013,6)
      .tube(p.hardware,[a*.066,.092,.123],[a*.061,.222,.108],.012,.012,6)
      .bar(steel,a*.076,.073,.077,.008,.019,.02)
      .tube(ink,[a*.061,.046,.066],[a*.05,.154,-.035],.019,.025,7)
      .tube(dark,[a*.063,.028,-.098],[a*.04,.103,-.122],.019,.016,7);
  }
  // A slotted highback, ratchet bodies and the two locking straps.
  k.bar(dark,0,.174,.134,.115,.196,.025,-.181)
    .bar(p.cuff,0,.227,.141,.12,.054,.016,-.181)
    .bar(ink,0,.22,.152,.077,.015,.006,-.181)
    .bar(p.trim,0,.17,.154,.024,.048,.007,-.181)
    .bar(ink,0,.188,.155,.012,.004,.005,-.181);
  cinch(k,ink,.118,-.13,.067,.043,.055,.55,.012);
  cinch(k,p.trim,.124,-.134,.071,.044,.031,.55,.008);
  cinch(k,dark,.158,-.068,.074,.045,.067,.93,.012);
  cinch(k,p.trim,.163,-.076,.078,.046,.017,.93,.009);
  for(const [y,z,a] of [[.083,-.117,-.55],[.132,-.041,-.93]]){
    k.bar(dark,.076*side,y,z,.014,.034,.056,a)
      .bar(steel,.084*side,y+.004,z,.012,.031,.047,a)
      .bar(p.hardware,.091*side,y+.008,z,.009,.022,.028,a)
      .tube(steel,[-.07*side,y-.01,z],[-.082*side,y-.01,z],.009,.009,8);
  }
  return k;
}

// Sweep each finger from the palm to the fingertip, changing the bend
// at each joint. The intermediate relaxed pose keeps the glove's volume
// as the curled fingers hook under a grabbed edge.
function digit(k,side,i,p,curl){
  const {sin,cos}=Math;
  const length=[.94,1,.926,.77][i],thickness=[1,1.025,.98,.914][i];
  const bend=curl*(.944+.045*i);
  const a=.032+.415*bend,b=.147+1.246*bend,c=.294+2.344*bend;
  let y=.004,z=-.011,index=k.p.length/3;
  const start=index;
  function ring(step,tangent,angle,r,cloth,q){
    y-=length*step*sin(tangent);
    z-=length*step*cos(tangent);
    const x=side*(i-1.5)*(.027+.009*q*(1-curl));
    for(let j=0;j<8;j++){
      const t=j*Math.PI/4;
      const radius=thickness*r;
      const dye=cos(t)>.3?cloth:p.grip;
      k.point(x+radius*sin(t),y+radius*cos(t)*cos(angle),z-radius*cos(t)*sin(angle),dye);
      if(index===start)continue;
      const n=index+((j+1)%8);
      k.quad(index+j-8,n-8,n,index+j);
    }
    index+=8;
  }
  ring(0,a,a,.014,p.mitt,0);
  ring(.022,a,a,.017,p.mitt,.19);
  ring(.018,a,(a+b)*.5,.015,p.mitt,.39);
  ring(.004,b,b,.013,p.grip,.44);
  ring(.004,b,b,.0145,p.fingers,.48);
  ring(.018,b,(b+c)*.5,.014,p.fingers,.74);
  ring(.006,c,c,.0125,p.fingers,.77);
  ring(.012,c,c,.012,p.fingers,.9);
  ring(.006,c,c,.008,p.grip,.97);
  ring(.003,c,c,.001,p.grip,1);
}

// +Y points through the back of the hand; fingers point along -Z.
function glove(side,p,curl){
  const k=new Kit();
  k.oval(p.mitt,0,0,.018,.059,.033,.067,12,7)
    .oval(p.grip,0,-.015,.016,.056,.02,.058,12,6)
    .oval(p.knuckle,0,.021,-.008,.055,.017,.03,12,5)
    .bar(ink,0,.032,.026,.072,.009,.03)
    .bar(p.trim,0,.038,.026,.029,.004,.008);
  for(let i=0;i<4;i++){
    const x=side*(i-1.5)*.027;
    digit(k,side,i,p,curl);
    k.oval(p.knuckle,x,.019,-.026,.015,.011,.019,7,4);
  }
  const joint=[-side*(.079-.027*curl),-.023-.022*curl,.001+.021*curl];
  const pad=[-side*(.082-.057*curl),-.041-.032*curl,-.021+.035*curl];
  k.tube(p.mitt,[-.034*side,-.004,.045],joint,.025,.021,9)
    .oval(p.grip,...joint,.021,.02,.022,8,4)
    .tube(p.grip,joint,pad,.021,.016,9)
    .oval(p.fingers,...pad,.016,.017,.016,8,4)
    .tube(p.grip,[0,0,.045],[0,0,.126],.048,.067,14)
    .tube(ink,[0,0,.07],[0,0,.105],.057,.063,14)
    .tube(p.trim,[0,0,.084],[0,0,.091],.062,.064,14)
    .bar(p.tab,.033*side,.049,.084,.027,.009,.024)
    .bar(steel,.032*side,.055,.084,.016,.004,.012);
  return k;
}
function handGeometry([open,relaxed,closed]){
  const g=tailored(open),poses=[relaxed.geometry(),closed.geometry()];
  for(const key of ['position','normal'])g.morphAttributes[key]=poses.map(h=>h.attributes[key]);
  return g;
}

export function createBoardGear(body,suit,limbs){
  const deck=new T.Group();
  body.add(deck);
  function skin(g,material){
    const mesh=new T.Mesh(g,material);
    mesh.castShadow=mesh.receiveShadow=true;
    deck.add(mesh);
    return mesh;
  }
  const layers=[
    skin(sheet(false),suit.surface(-1)),skin(sheet(true),suit.surface(1)),
    skin(sidewall(),suit.material)
  ];
  const shoes=[],hands=[];
  for(const limb of limbs){
    const {side,hand}=limb;
    const shoe=suit.piece(deck,p=>boot(side,p));
    const z=side<0?frontFoot:rearFoot;
    shoe.position.set(0,.014+camber(z),z);
    shoe.rotation.y=(side<0?-72:-99)*Math.PI/180;
    shoes.push(shoe);
    const open=suit.piece(hand,p=>[0,.5,1].map(curl=>glove(side,p,curl)),handGeometry);
    hands.push({grip:hand.children[0],open});
    limb.lap=limb.thigh.clone();
    // The ski thigh may be shadow-only when switching gear in first person.
    limb.lap.material=suit.material;
    limb.lap.castShadow=false;
    body.add(limb.lap);
  }
  function curl(index,weight){
    const m=hands[index].open.morphTargetInfluences;
    m[0]=1-Math.abs(weight*2-1);
    m[1]=Math.max(0,weight*2-1);
  }
  function select(board){
    deck.visible=board;
    for(let i=0;i<2;i++){
      const {ski,stick,foot}=limbs[i];
      const {open,grip}=hands[i];
      ski.visible=stick.visible=foot.visible=grip.visible=!board;
      open.visible=board;
      limbs[i].thigh.material=suit.material;
      limbs[i].lap.visible=false;
    }
  }
  function load(flex,front,rear){
    for(const mesh of layers){
      const m=mesh.morphTargetInfluences;
      m[0]=flex;m[1]=front;m[2]=rear;
    }
    for(const shoe of shoes)shoe.position.y=.014+camber(shoe.position.z)*(1-flex);
  }
  return {deck,shoes,select,load,curl};
}
