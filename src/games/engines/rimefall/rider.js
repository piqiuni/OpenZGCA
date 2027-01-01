import * as T from 'three';
import { Kit, painted, clothFinish } from './alpine-kit.js';
import { createSpill } from './rider-spill.js';
import { wardrobe } from './rider-kit.js';
import { wrap } from './rider-fabric.js';
import { visor } from './rider-visor.js';
import { cinch } from './rider-fasteners.js';
import { createBoarder } from './board-rider.js';

const dark = 0x111927, ink=0x09111b, plate=0x28354a, silver=0xaab6be;
const snow=0xf7fffb;
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const ease=x=>x*x*(3-2*x);
const V=(...p)=>new T.Vector3(...p);
const xyz=(x,y,z)=>new T.Group().translateX(x).translateY(y).translateZ(z);
function attach(node,parent) { parent.add(node); return node; }

function makeSki(root,side,suit) {
  // Rocker, camber, sidecut and early-rise tail. The shape is in metres.
  const sections=[
    [-1.10,.007,.112],[-1.095,.035,.106],[-1.08,.057,.091],
    [-1.05,.072,.067],[-1.02,.075,.048],[-.96,.076,.024],
    [-.86,.075,.006],[-.73,.073,.001],[-.48,.066,.002],
    [-.22,.06,.005],[0,.058,.006],[.19,.059,.005],[.48,.065,.001],
    [.61,.07,.001],[.73,.072,.008],[.80,.07,.033],[.84,.064,.066],
    [.85,.042,.074],[.852,.01,.075],
  ];
  const g=new T.BufferGeometry();
  const pos=[], uv=[], idx=[];
  for(let j=0;j<sections.length;j++) {
    const [z,w,y]=sections[j];
    for(const x of [-1,1]) {
      pos.push(x*w,y+.021,z);
      uv.push(x<0?0:1,1-(z+1.1)/1.952);
    }
    const i=j*2;
    if(i) idx.push(i-2,i,i-1, i-1,i,i+1);
  }
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(idx); g.computeVertexNormals();
  const top=attach(new T.Mesh(g,suit.skiSurface(side)),root);
  top.receiveShadow=true;
  suit.piece(root,p=>binding(sections,p));
}

function binding(sections,p) {
  const kit=new Kit();
  // Reuse the binding mesh for the base print and steel running edge.
  // The top, sides and underside share exactly the same rocker profile.
  kit.baseUV=[];
  for(const [z,w,y] of sections){
    const j=kit.point(-w,y,z,0xffffff);
    kit.point(w,y,z,0xffffff);
    const v=(z+1.1)/1.952;
    kit.baseUV.push(1,v,0,v);
    if(j)kit.quad(j-2,j-1,j+1,j);
  }
  const first=kit.p.length/3;
  for(const side of [-1,1])for(const [z,w,y] of side<0?sections:[...sections].reverse()){
    const j=kit.p.length/3;
    const col=z<-.98?p.tip:z<-.78?p.base:z>.74?p.tail:ink;
    for(const [h,c] of [[0,0x8d98a7],[.003,silver],[.004,col],[.021,col]]){
      kit.point(side*w,y+h,z,c);
    }
    if(j>first)for(let k=j;k<j+3;k++)kit.quad(k-4,k,k+1,k-3);
  }
  const end=kit.p.length/3;
  for(let k=0;k<3;k++)kit.quad(end-4+k,first+k,first+k+1,end-3+k);

  // Heel piece and toe wings. Leave a dark shadow line under the boot.
  for(const sign of [-1,1]) {
    kit.bar(ink,0,.036,.139*sign,.109,.024,.157)
      .loft(plate,[[.047,.049,.039,.184*sign],[.064,.051,.036,.184*sign],
        [.079,.043,.033,.181*sign,0,p.hardware],[.09,.037,.021,.177*sign,0,p.hardware]],
        12,0,.47)
      .bar(silver,0,.087,.164*sign,.061,.011,.024);
    const x=sign*.048;
    kit.bar(dark,x,.068,-.159,.021,.052,.078,.13)
      .bar(p.hardware,x,.092,-.153,.018,.016,.047,.13)
      .bar(plate,x,.101,-.146,.01,.004,.023,.13)
      .tube(silver,[sign*.054,.066,-.172],[sign*.06,.066,-.172],.008,.008,8)
      .tube(silver,[x,.057,.062],[sign*.069,.077,.204],.004)
      .tube(ink,[sign*.069,.077,.204],[sign*.07,.092,.272],.0085);
  }
  kit.bar(ink,0,.089,-.192,.045,.007,.024)
      .bar(silver,0,.094,-.192,.018,.003,.012)
      .bar(ink,0,.107,.188,.095,.065,.089)
      .bar(p.trim,0,.133,.198,.098,.017,.063)
      .bar(silver,0,.112,.249,.045,.019,.055,.7);
  return kit;
}

function boot(side,p) {
  const kit=new Kit();
  kit.loft(ink,[
    [.043,.052,.162,-.002],[.061,.056,.16,-.003],[.07,.052,.155],
    [.076,.052,.148,-.004,0,plate]],12,0,.37)
    .loft(p.boot,[
      [.070,.052,.144,-.006],[.097,.059,.139,-.008],
      [.125,.058,.13,-.008,0,p.toe],[.142,.057,.099,.011],
      [.177,.059,.08,.026,0,dark],[.227,.060,.077,.013],
      [.278,.064,.075,0,0,p.cuff],[.305,.064,.078,-.006,0,dark],
    ],12,0,.6);
  kit.oval(ink,0,.111,-.104,.045,.028,.041);
  kit.tube(plate,[0,.139,-.066],[0,.268,-.064],.044,.036);
  for(const [y,z,a] of [[.144,-.095,.47],[.173,-.074,.82],[.217,-.082,1.4]]) {
    cinch(kit,dark,y,z,.061,.032,.023,a);
    cinch(kit,silver,y+.005*Math.cos(a),z-.005*Math.sin(a),.063,.032,.012,a,.004);
    kit.bar(plate,side*.062,y-.02,z+.009,.013,.022,.038,-a)
      .bar(p.trim,side*.069,y-.017,z+.012,.009,.017,.025,-a)
      .bar(silver,-side*.064,y-.025,z+.01,.008,.019,.023,-a);
  }
  kit.loft(dark,[[.257,.068,.079,-.003],[.297,.067,.08,-.005]],12,0,.57);
  return kit;
}

function trouser(upper,p) {
  const kit=new Kit();
  // Proximal joint at y=1, distal at 0. Elbows and knees overlap.
  const rings=upper?[
    [-.155,.046,.05],[-.117,.072,.077],[-.03,.092,.094,-.005],[.08,.094,.098],
    [.17,.088,.087],[.205,.094,.102,-.005],
    [.33,.096,.097],[.67,.111,.108],[.92,.119,.116],[1.1,.105,.113],
  ]:[
    [.06,.084,.091],[.14,.086,.091],[.22,.091,.097],
    [.25,.08,.085],[.33,.092,.096],[.51,.086,.097],
    [.68,.086,.091],[.73,.079,.083],[.85,.094,.097],[1.02,.081,.075],
  ];
  wrap(kit,upper?'thigh':'shin',rings,14,.09,.81);
  if(upper) {
    kit.bar(silver,.05,.706,-.109,.014,.017,.009);
    kit.bar(p.pull,.05,.682,-.114,.016,.044,.008);
  } else {
    kit.loft(p.gaiter,[[.021,.085,.097],[.108,.088,.096]],14,.02);
  }
  return kit;
}

function sleeve(upper) {
  const kit=new Kit();
  if(upper) {
    wrap(kit,'arm',[
      [-.13,.068,.072],[.03,.078,.078],[.13,.069,.068],[.21,.086,.078],
      [.30,.08,.074],[.47,.087,.088],[.55,.09,.093],[.64,.09,.095],
      [.78,.089,.096],[1,.085,.091],[1.12,.07,.075],[1.18,.053,.049],
    ],14,.052,.87);
  } else {
    wrap(kit,'sleeve',[
      [-.07,.059,.057],[.045,.062,.059],[.11,.068,.068],
      [.19,.071,.075],[.24,.076,.076],[.31,.07,.071],
      [.36,.077,.08],[.53,.077,.085],[.68,.073,.081],
      [.77,.081,.084],[.91,.073,.075],[1.04,.073,.079],
    ],16,.084,.79);
    kit.loft(ink,[[.07,.073,.069],[.124,.073,.073]],16,.025);
  }
  return kit;
}

function mitt(side,p) {
  // Grip centred at origin. The thumb is on the inside of the pole.
  const kit=new Kit();
  kit.oval(p.mitt,side*.022,.004,.012,.056,.069,.063,14,8);
  for(let i=0;i<4;i++) {
    const y=.044-i*.028;
    kit.oval(p.grip,side*.013,y,-.032,.049,.015,.037)
      .oval(p.mitt,-side*.022,y,-.033,.017,.013,.023)
      .oval(p.fingers,side*.045,y,-.002,.032,.014,.04);
  }
  kit.tube(ink,[-side*.019,.003,.033],[-side*.038,.036,-.029],.032,.023)
    .oval(0x303a49,-side*.035,.037,-.02,.021,.025,.033)
    .oval(p.mitt,side*.036,.014,.064,.062,.063,.033)
    .bar(ink,side*.029,.025,.09,.079,.069,.013)
    .bar(0x536070,side*.028,.026,.098,.048,.004,.003)
    .bar(p.trim,side*.008,.018,.098,.009,.015,.003);
  kit.tube(p.mitt,[side*.042,-.012,.051],[side*.05,-.016,.135],.063,.071,14)
    .tube(ink,[side*.048,-.014,.085],[side*.051,-.015,.113],.069,.073,14)
    .tube(0xaab3b8,[side*.048,-.014,.085],[side*.048,-.014,.089],.07,.07,14)
    .tube(0xaeb4bf,[side*.005,.055,-.028],[side*.047,.063,.043],.003)
    .oval(p.knuckle,side*.05,.052,.022,.039,.02,.047)
    .oval(ink,side*.045,.064,.024,.023,.011,.042)
    .bar(p.trim,side*.047,.074,.018,.017,.004,.022)
    .bar(0x98a0a9,side*.047,.074,.036,.017,.004,.005)
    .bar(p.tab,side*.055,.052,.095,.058,.009,.032);
  return kit;
}

function pole(p) {
  // Handle at y=0. Ski pole leans backwards, swings through and plants.
  const kit=new Kit();
  kit.loft(p.shaft,[
    [-1.145,.003, .003,0,0,silver],[-1.064,.007,.007,0,0,ink],
    [-1.03,.012,.012,0,0,ink],[-.982,.007],[-.64,.008],
    [-.61,.008,.008,0,0,ink],[-.488,.008,.008,0,0,ink],
    [-.48,.008],[-.17,.009],
  ],8);
  kit.loft(ink,[[-.18,.009],[-.14,.012],[-.136,.023],[-.096,.018],
    [.055,.018],[.069,.023],[.076,.024,.024,0,0,p.hardware],[.084,.019]],10);
  kit.loft(dark,[[-1.046,.016],[-1.039,.053],[-1.035,.052],[-1.026,.016]]);
  for(let i=0;i<8;i++) {
    const a=Math.PI*i*.25;
    kit.bar(ink,.05*Math.sin(a),-1.043,.05*Math.cos(a),.013,.011,.013);
  }
  return kit;
}

function head(p) {
  const kit=new Kit();
  // Pleated mask, shaped over the chin and the bridge of the nose.
  kit.loft(0xffffff,[
    [-.194,.077,.082,-.025],[-.169,.084,.099,-.024],
    [-.142,.086,.109,-.025],[-.132,.092,.112,-.028],
    [-.113,.096,.114,-.023],[-.098,.098,.116,-.027],
    [-.073,.104,.118,-.024],[-.037,.112,.123,-.025],
    [.027,.113,.127,-.016],
  ],24,.028,.85);
  kit.mask=kit.p.length/3;
  for(let i=0;i<kit.p.length;i+=3)if(kit.p[i+2]<-.08){
    const x=kit.p[i]/.037,y=(kit.p[i+1]+.048)/.035;
    kit.p[i+2]-=.025*Math.exp(-x*x-y*y);
  }
  wrap(kit,'helmet',[
    [-.108,.114,.119,.024],[-.069,.126,.133,.017],[-.04,.129,.136,.009],
    [.035,.132,.145,-.002],[.077,.127,.135],[.104,.114,.124],
    [.125,.096,.106],[.141,.071,.079],[.151,.045,.05],[.156,.021,.024],
  ],28,0,.88);
  kit.loft(0x8393a5,[[-.042,.135,.15],[.007,.135,.15]],20,0,.93)
    .loft(ink,[[-.036,.136,.152],[.003,.136,.152]],20,0,.93)
    .loft(p.trim,[[.039,.137,.151,-.003],[.053,.134,.149,-.003]],28,0,.88)
    .bar(ink,0,-.017,.152,.027,.063,.011)
    .bar(p.trim,0,-.031,.158,.018,.009,.004);
  for(const side of [-1,1]) {
    kit.oval(plate,.114*side,-.067,-.007,.019,.057,.052)
      .oval(ink,.12*side,-.069,-.007,.015,.05,.045)
      .bar(snow,.136*side,-.014,.003,.006,.018,.047)
      .bar(p.shell,.137*side,-.014,.015,.006,.022,.013)
      .bar(ink,.134*side,-.014,.036,.008,.041,.014)
      .bar(plate,.134*side,-.014,-.046,.009,.037,.013)
      .tube(0x53647a,[side*.123,-.089,-.034],[side*.08,-.14,-.086],.006,.007,6);
  }
  visor(kit);
  return kit;
}

function bibMap(number) {
  return painted(512,448,ctx=>{
    ctx.scale(2,2);
    ctx.fillStyle='#101929';ctx.fillRect(0,0,256,224);
    ctx.fillStyle='#f6f8fa';
    ctx.font='900 33px sans-serif';
    ctx.textAlign='center';
    ctx.fillText('V E Y R A',128,39);
    ctx.font='italic 900 159px sans-serif';
    ctx.fillText(String(number),124,171);
    ctx.fillStyle='#d8fd27';ctx.fillRect(0,184,256,40);
    ctx.fillStyle='#102138';
    ctx.font='900 22px sans-serif';
    ctx.fillText('R I M E F A L L',128,212);
    ctx.setLineDash([2,2]);ctx.strokeStyle='#748699';
    ctx.strokeRect(4,4,248,216);
    for(const x of [11,245])for(const y of [11,213]){
      ctx.fillStyle='#8f99a3';ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();
      ctx.fillStyle='#13202f';ctx.beginPath();ctx.arc(x,y,2.5,0,Math.PI*2);ctx.fill();
    }
  });
}
function bib(parent,back,material){
  const g=new T.PlaneGeometry(.221,.191,12,6);
  const a=g.attributes.position;
  for(let i=0;i<a.count;i++){
    const x=a.getX(i)/.11,y=a.getY(i)/.095;
    a.setZ(i,-x*x*(back?.005:.014)-.003*y*y+.0018*Math.cos(x*9+y*2));
  }
  g.computeVertexNormals();
  const m=attach(new T.Mesh(g,material),parent);
  m.position.set(0,back?.31:.293,back?.271:-.167);
  if(!back) m.rotation.y=Math.PI;
  m.receiveShadow=true;
}

// A folded strap lies flat against the shell. Every section has the
// same width, including where it wraps over the shoulder or pack flap.
function strap(kit,colour,width,path){
  const half=.5*width;
  for(let j=0;j<path.length;j++){
    const [x,y,z]=path[j];
    const next=path[Math.min(path.length-1,j+1)];
    const prev=path[Math.max(0,j-1)];
    const dy=next[1]-prev[1],dz=next[2]-prev[2],k=.003/Math.hypot(dy,dz);
    const start=kit.p.length/3;
    for(const side of [-1,1])for(const outer of [-1,1]){
      kit.point(x+side*half,y+outer*k*dz,z-outer*k*dy,colour);
    }
    if(j){
      kit.quad(start-4,start-2,start+2,start);
      kit.quad(start-1,start-3,start+1,start+3);
      kit.quad(start-3,start-4,start,start+1);
      kit.quad(start-2,start-1,start+3,start+2);
    }
  }
}

function torso(p) {
  const kit=new Kit();
  // Gathered hem and wind shell.
  kit.oval(p.pants,0,.022,0,.213,.129,.139,16);
  kit.loft(p.shell,[
    [-.012,.212,.145,.004,0,p.shade],[.01,.227,.153,.004],
    [.039,.222,.149,.002],[.065,.229,.151],[.09,.215,.142],[.12,.223,.15],
    [.15,.197,.144],[.24,.188,.128],
    [.35,.195,.134,-.002],[.452,.226,.137],
    [.49,.182,.123,0,0,p.yoke],[.52,.127,.12,0,0,p.yoke],
  ],18,.057,.75);
  kit.loft(ink,[[.137,.221,.16],[.176,.215,.158]],20,.015,.69);
  kit.loft(plate,[[.18,.212,.148],[.324,.209,.154],[.41,.224,.155],[.444,.22,.14]],18,.01,.75);
  kit.loft(p.shade,[[.46,.153,.153,.023],[.489,.172,.179,.029],
    [.522,.163,.168,.028,0,p.shell],[.538,.15,.158,.023],
    [.565,.157,.162,.023,0,p.shell],[.584,.131,.133,.024,0,p.light],
    [.586,.101,.119,.016,0,dark]],22,.041,.84);
  kit.bar(ink,0,.47,-.145,.018,.118,.023)
    .bar(silver,0,.494,-.158,.014,.023,.008)
    .bar(ink,0,.477,-.163,.007,.029,.007)
    .bar(p.trim,0,.458,-.164,.014,.021,.007)
    .bar(dark,0,.406,-.158,.282,.026,.007)
    .bar(ink,.048,.406,-.166,.053,.034,.013)
    .bar(0x576173,.048,.406,-.174,.028,.023,.006)
    .bar(ink,0,.155,-.16,.083,.052,.012)
    .bar(0x455265,0,.155,-.167,.045,.042,.011)
    .bar(dark,-.009,.155,-.174,.015,.031,.004);
  // Safety pack and shoulder straps.
  kit.loft(ink,[[.071,.124,.049,.15],[.103,.151,.072,.156],
    [.16,.169,.086,.164],[.392,.173,.089,.166],
    [.467,.162,.083,.152],[.504,.116,.067,.136]],16,0,.48);
  kit.loft(p.pack,[[.119,.148,.058,.188],[.16,.156,.071,.186],
    [.382,.153,.078,.186],[.456,.145,.068,.179],[.484,.118,.049,.172]],16,0,.55);
  kit.bar(plate,0,.313,.255,.225,.205,.016);
  kit.bar(ink,0,.175,.251,.231,.026,.018);
  kit.bar(0x435063,0,.175,.262,.049,.034,.012);
  kit.bar(dark,0,.175,.268,.022,.024,.007);
  // Recessed top pocket with two zip pulls and a carry loop.
  kit.tube(ink,[-.105,.431,.248],[.105,.431,.248],.006,.006,6)
    .tube(silver,[-.097,.431,.253],[.09,.431,.253],.002,.002,5)
    .tube(ink,[-.052,.473,.199],[-.046,.51,.208],.011)
    .tube(ink,[-.046,.51,.208],[.046,.51,.208],.011)
    .tube(ink,[.046,.51,.208],[.052,.473,.199],.011);
  for(const side of [-1,1]) {
    const x=.14*side;
    kit.tube(dark,[x,.484,.137],[x,.505,-.083],.039,.038);
    kit.tube(dark,[x,.499,-.076],[x,.377,-.117],.041,.03);
    kit.tube(dark,[x,.392,-.117],[side*.182,.154,-.078],.031,.024);
    strap(kit,0x465465,.03,[[x,.475,.188],[x,.522,.098],[x,.543,0],
      [x,.523,-.088],[x,.472,-.137],[x,.41,-.157],[side*.172,.25,-.125],[side*.18,.157,-.091]]);
    kit.bar(p.trim,x,.401,-.162,.037,.045,.009);
    kit.bar(plate,x,.399,-.168,.04,.023,.009);
    kit.bar(silver,x,.49,-.127,.028,.007,.014,.54);
    strap(kit,ink,.024,[[x,.474,.164],[x*.958,.435,.228],[x*.969,.377,.244],
      [x*.972,.22,.247],[x*.989,.17,.234],[x,.131,.203]]);
    strap(kit,0x465269,.015,[[x*.965,.358,.249],[x*.971,.208,.251]]);
    kit.bar(ink,x,.18,.236,.039,.022,.026);
    kit.bar(0x86928a,x,.18,.253,.02,.014,.008);
    kit.bar(ink,x*.95,.391,.248,.035,.035,.014);
    kit.bar(0xaeb4b8,x*.95,.392,.258,.019,.017,.007);
    kit.bar(0x7e8591,side*.083,.43,.256,.02,.013,.01);
    kit.bar(ink,side*.083,.42,.263,.012,.025,.009);
    kit.bar(p.shell,side*.083,.418,.269,.008,.016,.004);
    for(const h of [.221,.37]){
      kit.bar(plate,.171*side,h,.14,.018,.026,.171);
      kit.bar(0x606a7b,.18*side,h,.123,.014,.032,.056);
      kit.bar(ink,.188*side,h,.121,.005,.02,.033);
    }
  }
  // Folded release handle on the left shoulder.
  kit.tube(ink,[-.142,.485,-.139],[-.177,.361,-.157],.009)
    .bar(0xfc6841,-.177,.351,-.158,.022,.049,.026)
    .bar(0xfc6841,-.177,.329,-.159,.048,.016,.024)
    .bar(snow,-.177,.351,-.172,.011,.006,.003);
  return kit;
}

const span=V(), out=V(), face=V(), poleAxis=V(0,1,0);
const basis=new T.Matrix4();
function align(mesh,a,b,back) {
  // Local +y follows the limb and +z faces the rider's back.
  span.subVectors(b,a);
  const h=Math.max(.0001,span.length());
  span.multiplyScalar(1/h);
  if(back)out.crossVectors(span,back);
  else out.set(span.y,-span.x,0);
  if(out.lengthSq()<1e-6) out.set(1,0,0);
  else out.normalize();
  face.crossVectors(out,span);
  mesh.quaternion.setFromRotationMatrix(basis.makeBasis(out,span,face));
  mesh.scale.y=h;
  mesh.position.copy(a);
}

const direction=V(), middle=V();
function bend(lower,upper,a,b,pole,length,back) {
  // Two equal links with a preferred knee/elbow side. Small length
  // extension keeps grips and skis planted even at the reach limit.
  direction.subVectors(b,a);
  const h=direction.length();
  direction.normalize();
  pole.addScaledVector(direction,-pole.dot(direction)).normalize();
  middle.lerpVectors(a,b,.5).addScaledVector(pole,Math.sqrt(Math.max(.001,length*length-h*h*.25)));
  align(lower,a,middle,back);
  align(upper,middle,b,back);
}

function limb(side,body,suit) {
  const foot=attach(xyz(0,0,0),body);
  const ski=attach(xyz(0,0,0),body);
  suit.piece(foot,p=>boot(side,p));
  makeSki(ski,side,suit);
  const hand=attach(xyz(0,0,0),body);
  suit.piece(hand,p=>mitt(side,p));
  return {
    side,foot,ski,hand,stick:suit.piece(body,pole),reachAxis:V(-.707*side,.532,.467).normalize(),
    thigh:suit.piece(body,p=>trouser(true,p)),
    shin:suit.piece(body,p=>trouser(false,p)),
    fore:suit.piece(body,()=>sleeve(false)),
    arm:suit.piece(body,()=>sleeve(true))
  };
}

const ankle=V(),hip=V(),knee=V(),shoulder=V(),wrist=V(),elbow=V(),grabTarget=V(),nearElbow=V();
const orientations=new T.Euler(0,0,0,'YXZ');
const tumble=new T.Quaternion(),flipAxis=V(1,0,0);
const freed=new T.Quaternion();
const down=V(0,-1,0),normal=V(),tangent=V(),shaft=V(),airPose=V();
const loosePole=new T.Quaternion();
const extensionAxis=V(),rearward=V(0,0,1),seam=V(),transported=V(),shoulderTurn=new T.Quaternion();
const skiGrips={
  mute:[0,-.057,-.272],japan:[0,.067,.267],
  safety:[1,.067,-.151],tail:[1,.067,.53]
};
function gripPoint(out,name,limbs){
  const [index,x,z]=skiGrips[name];
  const foot=limbs[index].foot;
  return out.set(x,.056,z).applyQuaternion(foot.quaternion).add(foot.position);
}

// Sweep the pole from behind the wrist, out and then towards the new turn.
// Solve its angle against the local snow plane. At full extension the tip
// enters the snow 4 cm, so even a steep traverse keeps the baskets visible.
function polePlant(l,back,stroke,plant,wait,turned) {
  const {side,hand,stick}=l;
  const distance=hand.position.dot(normal);
  const swing=.55+.33*stroke+1.99*plant+.64*wait+1.22*clamp((.83-distance)*1.73)*(1-plant);
  const angle=swing+turned*(1-plant)*(1.17+.271*stroke);
  tangent.set(side*Math.sin(angle),0,Math.cos(angle)*back);
  tangent.addScaledVector(normal,-tangent.dot(normal)).normalize();
  const depth=clamp((distance+.04)/1.145);
  const cos=clamp(depth-.123*(1-plant));
  shaft.copy(normal).multiplyScalar(-cos).addScaledVector(tangent,Math.sqrt(1-cos*cos));
  stick.quaternion.setFromUnitVectors(down,shaft);
}

// Enter the float over a fraction of a second, even when a cliff falls
// away almost vertically. Extend again in anticipation of snow contact.
function floatPhase(s) {
  if(s.grounded!==false)return 0;
  const gap=s.height||0;
  const closing=(s.dx||0)*(s.vx||0)+(s.dd||0)*(s.vd||0)-(s.vy||0);
  const start=(s.airTime||.16)/.16;
  const finish=gap/clamp(closing*.166,.46,2.75);
  return ease(clamp(Math.min(start,finish)));
}

// The helmet sees the wrist from just behind the goggles. Solve its bend
// relative to the downhill view, even when the shot stays level in a flip.
function sleeveView(l,pivot,reach,shift,lift) {
  const p=l.hand.position;
  nearElbow.copy(p).addScaledVector(poleAxis,-.75).applyQuaternion(pivot.quaternion);
  const side=Math.tanh(nearElbow.x*5);
  nearElbow.set((.68-.12*reach)*side+shift*.4,clamp(nearElbow.y+.04,-.16,.28),.31+.33*lift);
  nearElbow.applyQuaternion(freed).addScaledVector(poleAxis,.75);
  align(l.cuff,wrist,nearElbow);
}

// The action camera sits ahead of the helmet and points down past the bib.
// A drag to the side reveals the upper arms and waist. Join the visible
// cuffs back to the shoulders, leaving the world-space rig to cast shadows.
function helmetJacket(root,pivot,shirt,limbs) {
  const view=attach(xyz(0,0,0),root);
  const chest=attach(shirt.clone(),view);
  for(const l of limbs)l.bicep=attach(l.arm.clone(),view);
  for(const l of limbs)l.frontThigh=attach(l.thigh.clone(),view);
  // The final eye displacement takes place in the projection shader,
  // so the unshifted bounds can be outside the frustum during a flip.
  for(const piece of view.children) {
    piece.castShadow=false;
    piece.frustumCulled=false;
  }
  const inverse=new T.Quaternion(),joint=V(),armhole=V(),look=V(),start=V(),arc=V();
  const hipTurn=new T.Quaternion(),longAxis=V();
  const quarterTurn=new T.Quaternion().setFromAxisAngle(flipAxis,Math.PI*.5);
  function toEye(v) {
    return v.sub(pivot.position).applyQuaternion(pivot.quaternion).add(pivot.position).sub(view.position);
  }
  return (pov,camera,lift,s)=>{
    view.visible=pov;
    if(!pov)return;
    let glance=0;
    if(camera){
      inverse.copy(root.quaternion).invert();
      view.position.copy(camera.position).sub(root.position).applyQuaternion(inverse);
      look.set(0,0,-1).applyQuaternion(camera.quaternion).applyQuaternion(inverse);
      // Portrait screens include more of the rider beneath the helmet.
      const bottom=Math.asin(clamp(-look.y,-1,1))+camera.fov*Math.PI/360;
      glance=ease(clamp(Math.max((bottom-1.66)*2.64,(Math.abs(look.x)-.133)*4.47)));
    }else view.position.set(0,1.532,-.075);
    // Even with eyes forward, a half turn or an airborne tuck can bring
    // the tops of the trousers into the wide field of view.
    const spin=Math.cos(s.spin||0)*(s.switch?-1:1);
    const join=s.board?0:Math.max(glance,.5-.5*spin,floatPhase(s));
    if(!glance&&!join){
      view.visible=false;
      if(!s.board)for(const l of limbs)l.thigh.material=l.frontThigh.material;
      return;
    }
    view.position.y+=lift;
    chest.visible=glance>0;
    chest.geometry=shirt.geometry;
    const edge=s.edge||0,lean=s.lean||0;
    const twist=s.board?-.338*spin:.146*(1-spin)*.5;
    const yaw=twist+.081*edge-.078*(s.skid||0);
    const dip=.012*Math.sin(2.1*(s.t||0))+.023*(s.compression||0);
    chest.position.set(twist*.178-.033*edge,-.675+dip,.333+.137*Math.abs(yaw));
    chest.rotation.set(-.117-.034*lean,yaw,.075*edge,'YXZ');
    inverse.copy(pivot.quaternion).invert();
    for(const {side,cuff,arm,bicep,thigh,frontThigh} of limbs){
      // Looking over a shoulder while travelling switch can expose the
      // tops of the trousers. Fit the waist to the jacket, retaining the
      // world-space knees, fabric grain and the original shadow.
      frontThigh.visible=join>0;
      if(frontThigh.visible) {
        frontThigh.geometry=thigh.geometry;
        toEye(frontThigh.position.copy(thigh.position));
        frontThigh.quaternion.copy(pivot.quaternion).multiply(thigh.quaternion);
        longAxis.set(0,1,0).applyQuaternion(frontThigh.quaternion);
        joint.set(.104*side*spin,0,-.019).applyQuaternion(chest.quaternion)
          .add(chest.position).sub(frontThigh.position);
        arc.copy(longAxis).multiplyScalar(thigh.scale.y).lerp(joint,.876*join);
        frontThigh.scale.y=arc.length();
        frontThigh.quaternion.premultiply(hipTurn.setFromUnitVectors(longAxis,arc.normalize()));
        // Transport the front seam from a relaxed leg. At the top of a
        // flip the true thigh can point directly away from this link.
        frontThigh.quaternion.slerp(hipTurn.setFromUnitVectors(rearward,arc)
          .multiply(quarterTurn),ease(clamp(join*2.4)));
      }else if(!s.board)thigh.material=frontThigh.material;
      bicep.visible=glance>0;
      if(!glance)continue;
      toEye(joint.set(0,cuff.scale.y,0).applyQuaternion(cuff.quaternion).add(cuff.position));
      const outward=clamp(joint.x*2.9,-1,1);
      armhole.set(.207*outward,.44,0).applyQuaternion(chest.quaternion).add(chest.position);
      // In a sideways glance the elbow itself comes into frame. Bring it
      // in to a relaxed bend between the grip and the shoulder seam.
      toEye(start.copy(cuff.position));
      arc.lerpVectors(armhole,start,.51);
      arc.x+=.121*outward;
      arc.y-=.091;
      arc.z+=.108;
      joint.lerp(arc,.774*glance);
      arc.copy(joint).add(view.position).sub(pivot.position).applyQuaternion(inverse).add(pivot.position);
      align(cuff,cuff.position,arc);
      bicep.geometry=arm.geometry;
      align(bicep,joint,armhole);
    }
  };
}

// An uncut helmet view during an inversion can put the upward ski or
// a raised glove between the sensor and the near plane. Estimate their
// paths in camera space. The world pose still casts the real shadow.
const pass=V(),tip=V();
function crossing(mesh,pivot,x,y,z,guard){
  pass.set(x,y,z).applyQuaternion(mesh.quaternion).add(mesh.position)
    .addScaledVector(poleAxis,-.75).applyQuaternion(pivot.quaternion);
  const near=ease(clamp((1.13-Math.hypot(pass.x,pass.z+.08))/.924));
  return near*Math.max(0,pass.y-guard);
}
function raisedPole(stick,pivot){
  pass.copy(stick.position).addScaledVector(poleAxis,-.75).applyQuaternion(pivot.quaternion);
  tip.copy(down).applyQuaternion(stick.quaternion).applyQuaternion(pivot.quaternion).multiplyScalar(1.145/4);
  let lift=0;
  for(let j=0;j<4;j++){
    pass.add(tip);
    const near=ease(clamp((2.1-Math.hypot(pass.x,pass.z+.08))/1.933));
    lift=Math.max(lift,near*(pass.y-.514));
  }
  return lift;
}

// With automatic trick cuts turned off the eye stays level as the body
// inverts. Move the eye clear of the skis in the colour pass only. Keep
// world-space lighting and the full airborne silhouette at the real height.
function helmetClearance(body) {
  const lift={value:0,axis:{value:V(0,1,0)}},materials=new Set();
  body.traverse(o=>{
    if(o.isMesh&&o.material.isMeshPhongMaterial) materials.add(o.material);
  });
  for(const mat of materials) {
    const shade=mat.onBeforeCompile;
    mat.onBeforeCompile=shader=>{
      shade.call(mat,shader);
      shader.uniforms.eyeLift=lift;
      shader.uniforms.eyeAxis=lift.axis;
      shader.vertexShader='uniform float eyeLift; uniform vec3 eyeAxis;\n'+shader.vertexShader
        .replace('#include <project_vertex>',`
          #include <project_vertex>
          gl_Position -= projectionMatrix * viewMatrix * vec4(eyeAxis * eyeLift,0.);
        `);
    };
  }
  return lift;
}

// Sample under each binding after rotating the stance. The two feet may be
// at quite different elevations when traversing, or on the edge of a spine.
const underFoot={};
function skiContact(s,foot,ground,sample,switchDir,twist,roll,flutter,pressure) {
  const p=foot.position, yaw=s.heading+twist;
  const c=Math.cos(s.heading)*switchDir,h=Math.sin(s.heading)*switchDir;
  const x=p.x*c-p.z*h, d=-p.x*h-p.z*c;
  const g=sample?.(s.x+x,s.d+d,underFoot)||ground;
  const grade=g.dx*Math.sin(yaw)+g.dd*Math.cos(yaw);
  const cross=g.dx*Math.cos(yaw)-g.dd*Math.sin(yaw);
  const pitch=Math.atan(grade)*switchDir+flutter;
  foot.rotation.set(pitch,-twist,Math.atan(cross*Math.cos(pitch))*switchDir+roll,'YXZ');
  const rise=sample&&g.y!==undefined ? g.y-s.y : x*g.dx+d*g.dd;
  p.y=clamp(rise,-.32,.32)+.057*Math.abs(Math.sin(roll))/Math.max(.65,Math.cos(pitch))
    -.008*pressure+Math.abs(flutter)*.18;
}

// The simulation clock remains parked at the start. Only the gate may
// supply a separate clock for checking the face and loosening the knees.
// Once the rider moves, every pose comes entirely from the run record.
const still={active:0,gaze:0,dip:0,tilt:0,check:0,sway:0};
function standby(s,clock) {
  if(!Number.isFinite(clock)||s.speed>=1||s.grounded===false)return still;
  const active=ease(clamp(1-s.speed)),t=clock%12.8;
  const glance=(start,end,width)=>active*(ease(clamp((t-start)/width))-ease(clamp((t-end)/width)));
  const gaze=.42*glance(1.03,2.03,.44)-.39*glance(3.56,4.32,.29)
    +.26*glance(10.52,11.24,.51);
  const tilt=glance(6.15,7.34,.38);
  const dip=glance(5.96,6.6,.594)+.63*glance(7.04,7.47,.42);
  const check=glance(4.04,4.67,.34)-glance(8.57,9.21,.39);
  return {active,gaze,dip,tilt,check,sway:active*Math.sin(t*1.473)};
}

export function createRider(scene) {
  const root=attach(xyz(0,0,0),scene);
  const pivot=attach(xyz(0,.75,0),root);
  const body=attach(xyz(0,-.75,0),pivot);
  const mat=new T.MeshPhongMaterial({vertexColors:true,specular:0x12151c,shininess:15});
  clothFinish(mat);
  const shell=attach(xyz(0,0,0),body);
  const helmet=attach(xyz(0,.67,0),shell);
  const suit=wardrobe(mat);
  const shirt=suit.piece(shell,torso);
  let number=17;
  const bibs={17:bibMap(17)},bibCloth=new T.MeshLambertMaterial({map:bibs[17]});
  bib(shell,false,bibCloth);
  bib(shell,true,bibCloth);
  suit.piece(helmet,head).material=suit.mirror;
  const limbs=[limb(-1,body,suit),limb(1,body,suit)];
  const hidden=mat.clone();
  hidden.colorWrite=false; hidden.depthWrite=false;
  // Draw the invisible parts into the shadow pass in first person.
  const mask=[];
  for(const part of [shell,...limbs.flatMap(l=>[l.arm,l.fore,l.thigh])]) {
    part.traverse(o=>{ if(o.isMesh) mask.push([o,o.material]); });
  }
  for(const l of limbs) {
    l.cuff=attach(l.fore.clone(),body);
    l.cuff.castShadow=false;
  }
  const jacket=helmetJacket(root,pivot,shirt,limbs);
  const eyeLift=helmetClearance(body);
  const rig={root,pivot,body,shell,helmet,limbs,bend,align,eyeLift,floatPhase,hidden};
  const spill=createSpill(rig,ride);
  let boarder,onBoard=false;
  function update(s,pov=false,sample=null,kit=0,bibNumber=17,idleClock,camera) {
    eyeLift.axis.value.set(0,1,0);
    const bibNo=Number.isInteger(bibNumber)&&bibNumber>=21&&bibNumber<=29?bibNumber:17;
    if(bibNo!==number){
      number=bibNo;
      bibCloth.map=bibs[number]??=bibMap(number);
    }
    const board=!!s.board;
    if(suit.wear(kit,board,number))for(const l of limbs)l.cuff.geometry=l.fore.geometry;
    if(board!==onBoard){
      boarder??=createBoarder(rig,suit);
      rig.boarder=boarder;
      boarder.select(board);
      onBoard=board;
    }
    if(s.crashed){
      jacket(false);
      return spill.update(s);
    }
    spill.reset();
    const mount=pov&&camera?.userData?.mount;
    const pose=mount?{...s,spin:s.spin-mount.spin,flip:s.flip-mount.flip}:s;
    ride(pose,pov,sample,idleClock);
    jacket(pov,mount||camera,eyeLift.value,pose);
    if(mount){
      root.quaternion.multiply(mount.turn);
      eyeLift.axis.value.applyQuaternion(root.quaternion);
      root.position.set(0,-.75,0).applyQuaternion(root.quaternion);
      root.position.x+=s.x;root.position.y+=s.y+.75;root.position.z-=s.d;
    }
  }
  function ride(s,pov,sample,idleClock) {
    root.position.set(s.x,s.y,-s.d);
    root.rotation.set(0,-s.heading,0);
    for(const [o,m] of mask)o.material=pov?hidden:m;
    const ready=standby(s,idleClock);
    const t=ready.active?idleClock:s.t||0;
    if(s.board)return boarder.pose(s,pov,sample,t,ready);
    const edge=s.edge||0;
    const speed=clamp((s.speed||0)/18);
    const turn=.68*Math.tanh(edge*2.74)+.32*edge;
    const crouch=s.crouch||0, sink=s.compression||0;
    const lean=s.lean||0, brake=s.brake||0;
    const jump=floatPhase(s);
    const age=s.timeSinceLand??1;
    const rebound=age<.74?clamp((s.lastLanding?.impact||0)/10)*Math.exp(-5.4*age)*Math.sin(16.7*age):0;
    const wait=(1-ease(clamp(speed*2.7)))*(1-jump);
    const soft=clamp(((s.depth||0)-.12)*1.6)*speed;
    const chatter=s.chatter||0;
    const cadence=t*2.47+s.d*.041+.52*Math.sin(t*.96)+s.heading*.51;
    const load=Math.sin(t*3.24+.068*s.d+.82*Math.sin(s.d*.035));
    const active=speed*(1-jump);
    // A ski moving through soft snow steers ahead of the body. Release
    // the inside edge and let the shovels wander as the pressure changes.
    const skid=s.skid||0;
    const twist=clamp(skid+active*(turn*(.22+.081*soft)*(1-brake)
      +.042*load+.034*Math.sin(s.heading*2)),-1.57,1.57);
    const flip=s.flip||0, spin=(s.spin||0)+(s.switch?Math.PI:0);
    const wobble=(s.wobble||0)*Math.sin(t*18)+chatter*.13*Math.sin(t*38);
    const grab=s.grab, amount=s.grabMix||0;
    const hold=ease(clamp(amount*2.4));
    const previous=s.previousGrab,change=previous?ease(s.grabBlend??1):1;
    const pose=name=>amount*(grab===name?change:previous===name?1-change:0);
    const shifty=pose('shifty'), spread=pose('spread'), daffy=pose('daffy');
    const mute=pose('mute'), safety=pose('safety'), tail=pose('tail'), japan=pose('japan');
    const grabs=mute+safety+tail+japan;
    const rotate=clamp((Math.abs(s.spinRate||0)+Math.abs(s.flipRate||0))*.12)*jump;
    eyeLift.value=pov?.139*rotate+.424*(1-Math.cos(flip))*jump:0;
    const breath=Math.sin(t*3)*.008;
    const tuck=clamp(.21*speed+.38*crouch+.51*sink+.144*rebound+.19*Math.abs(turn)+.085*jump
      +.14*rotate+.41*grabs+.061*load*active+.09*brake-.17*(spread+daffy)+.151*ready.dip);
    const pitch=s.pitch||0;
    const ground=s.dx===undefined?sample?.(s.x,s.d):s;
    const terrain=s.grounded!==false?ground:null;
    // Spin and flip around the skier's centre of mass, never the tips.
    pivot.rotation.set(0,-spin,0);
    pivot.quaternion.premultiply(tumble.setFromAxisAngle(flipAxis,flip));
    pivot.position.set(0,.75,0);
    const switchDir=Math.cos(spin);
    const turned=(1-switchDir)*.5*(1-jump);
    // Ease weight from one leg to the other while surveying the face.
    const idle=pov?ready.active:wait;
    const survey=idle*(.36*Math.sin(.91*t)+.095*Math.sin(2.1*t))+ready.gaze;
    const shift=(turn*.257*(.54+.46*speed)+wobble*.11)*switchDir
      +idle*(.017*Math.sin(t*1.67)+.008*Math.sin(t*.74));
    const stride=.877-.34*tuck+breath;
    const drive=clamp(.54*Math.tanh(edge*3.35)+.32*Math.tanh(skid*5)
      +.28*Math.tanh(1.89*s.heading),-1,1)*(.27+.73*speed)*switchDir;
    freed.copy(pivot.quaternion).invert();
    normal.set(-(ground?.dx||0),1,ground?.dd??Math.tan(pitch)).normalize()
      .applyAxisAngle(poleAxis,s.heading).applyQuaternion(freed);
    // Travelling backwards on a steep pitch, settle the seat downhill
    // over the boot cuffs. A vertical stance would drive the knees
    // through the topsheets at the bottom of a hard compression.
    // The helmet looks over the shoulder from the boot line. Keep its
    // near hip behind that eye so that the uphill ski tails stay visible.
    const weight=(pov?.115:1)*turned*ease(clamp((normal.z-.06)*2.5));
    const sit=weight*stride*normal.z*(.84+.18*sink);
    shell.position.set(shift,stride*(1-.3*weight*(1-normal.y)),
      (.084+.093*tuck-.055*lean)*(1-(pov?1.77:.42)*turned)+sit);
    shell.rotation.set(-.259-tuck*.44-.23*lean-.043*speed-.15*(safety+mute)+.17*(tail+japan+spread+daffy),
      twist*.46+turn*.22+shifty*.42+.54*mute-.81*tail-.63*japan+turned*.83+survey*.21,
      -.18*turn*switchDir-.19*wobble-.35*grabs+.18*shifty,'YXZ');
    helmet.rotation.set(.184+tuck*.27+.18*lean+pitch*.26+idle*.061*Math.sin(2.07*t)-.285*ready.tilt,
      -turn*.18-twist*.5+1.15*turned+survey,.108*turn+.055*survey,'YXZ');
    for(const l of limbs) {
      const {side,foot,ski,stick,hand}=l;
      const inside=Math.max(0,drive*side),outside=Math.max(0,-drive*side);
      const shimmy=chatter*(.014*Math.sin(t*59+side*1.4)+.007*Math.sin(t*81+side*.64));
      // Pull up the ski that is being grabbed. The opposite leg extends
      // through the japan and drops under the crossed tips on the mute.
      const held=side===1?tail+safety:japan+mute;
      const rear=side===1?tail:japan;
      const advance=active*(.11*turn*side+.042*load*side+.048*lean*switchDir)
        -.059*wait*side+.045*inside*switchDir+daffy*side*.418-rear*.147+.16*japan*(side===1)
        +.064*mute+.031*jump;
      const width=.148-.014*wait+active*(.014*load-.017*soft)+.054*brake+.028*inside+.476*spread;
      const open=active*clamp(.029*Math.sin(cadence*1.69+side*.44)
        +.026*soft*load-.003+.025*inside,.09-width,width-.09);
      const skiPitch=pitch*switchDir*(1-.58*jump-.42*amount)+.13*jump
        +.76*daffy*side-.62*rear-.19*mute-.16*spread+.09*shifty*side;
      const skiTwist=twist+side*open+wait*.053*(side<0)+1.11*shifty+side*(spread*.654-.34*mute)
        -japan*(side===1?.28:.68)+safety*(side===1?.2:0);
      const roll=-edge*.71*switchDir+1.5*shimmy;
      const lift=.14*jump+.05*rotate+.14*held+.08*daffy+.064*shifty*side;
      foot.position.set(side*width,lift,-advance).applyAxisAngle(poleAxis,-twist-.92*shifty);
      if(terrain) skiContact(s,foot,terrain,sample,switchDir,skiTwist,roll,shimmy,soft);
      else foot.rotation.set(skiPitch,-skiTwist,roll+side*(.11*jump+.27*spread)-.24*japan,'YXZ');
      ski.position.copy(foot.position); ski.quaternion.copy(foot.quaternion);
      ankle.set(0,.19,0).applyQuaternion(foot.quaternion).add(foot.position);
      knee.set((.084+.68*spread)*side+.51*turn*switchDir,-.04,-1)
        .applyAxisAngle(poleAxis,-twist*.64-.79*shifty+.34*japan);
      hip.set(.106*side,0,0);
      if(!pov) hip.applyQuaternion(shell.quaternion);
      hip.add(shell.position);
      if(hold){
        extensionAxis.subVectors(hip,ankle).normalize();
        seam.copy(knee).negate().projectOnPlane(extensionAxis).normalize().lerp(rearward,1-hold);
      }
      bend(l.shin,l.thigh,ankle,hip,knee,pov?.361:.397,hold?seam:null);
      shoulder.set(.208*side,.438,0).applyQuaternion(shell.quaternion).add(shell.position);

      // Counterbalance the turn with the downhill arm. Reach, plant and
      // recover on different beats so that one hand can fall out of shot.
      const beat=cadence+.33*side+.25*drive;
      const swing=side*Math.sin(beat)*.81+.19*Math.sin(1.63*beat+side);
      const stroke=ease(clamp((swing+.45)*.8))*(1-wait);
      const plant=wait+(1-wait)*stroke*stroke
        *clamp(.262+.943*inside+.24*outside+.81*(1-speed)+.67*brake)*(1-jump);
      const reach=clamp(.77*stroke+.82*outside-.43*inside+.17*brake);
      const up=spread+daffy*.63;
      const forward=.184+.42*reach-.14*inside-.077*lean-.13*crouch+.074*wait
        +.04*brake+.071*sink+.098*rebound-(pov?.173:0)*(1-wait)-.053*side*wait
        +.061*side*ready.check+.023*ready.sway;
      hand.position.set(
        side*(.595+.074*inside-.207*outside-.113*stroke+.048*load*active
          +up*.28-.08*crouch)+shift*.82+.029*wait,
        .878-.188*tuck+breath-.15*inside-.048*outside+.084*active*swing
          +.069*side*Math.cos(beat)*(1-wait)+.49*up+shimmy+.129*rebound
          +idle*(.012*Math.sin(2.53*t)+.017*side*Math.sin(1.77*t))
          +.076*Math.max(0,side*ready.check),
        (-forward+up*.13)*switchDir+turned*(side*.12-.09)+sit*.57);
      if(jump) {
        // Draw in to rotate, then open the arms to spot the landing.
        airPose.set(side*(.687-.39*rotate+.2*up+.32*rotate*amount),
          .964+.19*rotate+.286*up-.12*side*shifty,
          -.281-.17*rotate+.24*up+side*(.35*shifty+.19*Math.sin(spin)));
        hand.position.lerp(airPose,jump);
      }
      if(grabs&&side===1) {
        if(previous&&skiGrips[previous]&&skiGrips[grab]){
          // Travel over the boots when changing edges in one flight.
          gripPoint(grabTarget,previous,limbs).lerp(gripPoint(airPose,grab,limbs),change);
          grabTarget.y+=.77*change*(1-change);
        }else gripPoint(grabTarget,skiGrips[grab]?grab:previous,limbs);
        hand.position.lerp(grabTarget,grabs);
      } else if(grabs){
        const advance=previous?.05-.41*(tail+japan)/grabs:tail||japan?-.36:.05;
        hand.position.lerp(airPose.set(-.736,1.14,advance),grabs);
      }
      hand.rotation.set(-.48+.72*plant+up*.27-.16*reach,
        side*(-.24+.47*outside+.14*stroke)+turned*(2.54+side*.28*swing),
        -side*(.15+up*.46+.34*reach+.15*rebound),'YXZ');
      wrist.set(side*.041,-.01,.105).applyQuaternion(hand.quaternion).add(hand.position);
      const extension=wrist.distanceTo(shoulder);
      if(extension>.724&&!(grabs&&side===1)) {
        direction.subVectors(shoulder,wrist).multiplyScalar(1-.724/extension);
        hand.position.add(direction);
        wrist.add(direction);
      }
      elbow.set(.72*side,-1,.55);
      if(hold){
        // Carry the bend with the arm as the wrist crosses the body.
        // Otherwise a nearly vertical reach for the tail can turn the
        // inside of the elbow out for one frame, especially mid-combo.
        extensionAxis.subVectors(shoulder,wrist).normalize();
        transported.copy(elbow).projectOnPlane(l.reachAxis).normalize()
          .applyQuaternion(shoulderTurn.setFromUnitVectors(l.reachAxis,extensionAxis));
        elbow.lerp(transported,hold);
        seam.copy(transported).lerp(rearward,1-hold);
      }
      bend(l.fore,l.arm,wrist,shoulder,elbow,.346,hold?seam:null);
      l.cuff.visible=pov;
      if(pov) sleeveView(l,pivot,reach,shift,eyeLift.value);
      stick.position.copy(hand.position);
      polePlant(l,switchDir,stroke,plant,wait,turned);
      if(jump) {
        loosePole.setFromEuler(orientations.set(-1.16-grabs*.46,
          .3*turn+shifty*.31,side*(.49+up*1.15+.35*grabs)+.18*turn,'YXZ'));
        stick.quaternion.slerp(loosePole,jump);
      }
    }
    if(pov&&jump){
      for(const {hand,ski,stick} of limbs){
        eyeLift.value=Math.max(eyeLift.value,jump*Math.max(
          crossing(hand,pivot,0,0,.055,.432),
          crossing(ski,pivot,0,.096,-1.1,.502),
          crossing(ski,pivot,0,.069,.85,.502),raisedPole(stick,pivot)));
      }
    }
  }
  return {root,update};
}
