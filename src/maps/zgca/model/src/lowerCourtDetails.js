import {FrontSide,ShapeUtils,Vector2} from 'three'
import {at,section,box,plane,pole,face,beam,slab,block,label,text,PI,decals,mats} from './geometry.js'
import {letters} from './buildings.js'
import {bridgeAxis,east,hall,coffee,food,books,runs,lifts,floorY as F} from './courtPlan.js'
const frame='374049',wood='ac744d',oak='d4aa78'
const fixture=(x,z,w,d)=>block(x,z,w,d,F+1.19,F,false)
function panel(x,y,z,w,h,title,sub,col='#073674'){
 label(x,y,z,w,h,(c,W,H)=>{
  const g=c.createLinearGradient(0,0,0,H)
  g.addColorStop(0,col);g.addColorStop(.78,col);g.addColorStop(1,'#367cb3')
  c.fillStyle=g;c.fillRect(0,0,W,H)
  text(c,title,W/2,H*.39,H*.47,'#fff',undefined,600,W*.924)
  text(c,sub,W/2,H*.786,H*.183,'#e6f3ff',undefined,500,W*.936)
 },768,Math.ceil(768*h/w))
}
function chair(x,z,s,c){
 box(x,F+.428,z,.457,.067,.46,c)
 box(x,F+.467,z+s*.211,.445,.345,.055,c)
 for(const t of [-1,1])box(x+t*.17,F,z,.034,.444,.292,frame)
}
function table(x,z,w=1.61,c='a97954'){
 box(x,F+.735,z,w,.073,.821,oak,'signStone')
 for(const s of [-1,1]){
  box(x+w*.32*s,F,z,.078,.75,.584,frame)
  for(const t of [-1,1])chair(x+t*.415,z+s*.612,s,c)
 }
 fixture(x,z,w,1.624)
}
function pendant(x,z){
 pole(x,F+2.79,z,.014,1.74,frame,4)
 pole(x,F+2.57,z,.241,.223,'88614a',12,.078)
 pole(x,F+2.533,z,.21,.047,'ffdda8',12,.21,'lit')
}
function serviceDesk(x,z,w,tone){
 box(x,F,z,w,.992,.731,tone)
 box(x,F+.992,z,w+.13,.077,.812,'e8ded0')
 box(x,F+.081,z+.37,w,.086,.049,'71695e')
 for(let i=.12;i<w;i+=.181)plane(x+i-w*.5,F+.217,z+.377,.021,.757,'756254')
 fixture(x,z,w,.741)
}
function screen(x,z){
 box(x,F+1.067,z,.061,.184,.168,frame)
 box(x,F+1.21,z,.497,.326,.053,frame)
 plane(x,F+1.237,z+.032,.451,.277,'5b8fab','lit')
}
// Quadrant of honed stone between the shop front and the stair cheek.
// Work in the local frame of the shop, with +Z pointing out into B1.
let harborEdges=null
function buildHarborEdges(w,h,y,z){
 const W=246,H=56,im=document.createElement('canvas')
 im.width=W;im.height=H
 const c=im.getContext('2d',{willReadFrequently:true})
 const draw=(ctx,cw,ch,col)=>{
  text(ctx,'A',.131*cw,.526*ch,ch*1.015,col,'Arial',950,cw*.261)
  text(ctx,'港湾',.675*cw,.502*ch,ch*.966,col,undefined,900,cw*.632)
  ctx.fillStyle=col;ctx.fillRect(.285*cw,.383*ch,cw*.059,ch*.496)
  ctx.beginPath();ctx.arc(.3145*cw,ch*.236,ch*.143,0,PI*2);ctx.fill()
  ctx.fillRect(.266*cw,.195*ch,.096*cw,.092*ch)
 }
 draw(c,W,H,'#ffffff')
 const mask=c.getImageData(0,0,W,H).data
 const solid=(i,j)=>i>=0&&j>=0&&i<W&&j<H&&mask[4*(j*W+i)+3]>127
 const edges=[]
 const push=(x,i,j,k,l)=>{
  const A=x+i*w/W,B=y+(H-j)*h/H,C=x+k*w/W,D=y+(H-l)*h/H
  edges.push([A,B,C,D])
 }
 for(let j=0;j<H;j++)for(let i=0;i<W;i++){
  if(!solid(i,j))continue
  if(!solid(i,j-1))push(0,i,j,i+1,j)
  if(!solid(i+1,j))push(0,i+1,j,i+1,j+1)
  if(!solid(i,j+1))push(0,i+1,j+1,i,j+1)
  if(!solid(i-1,j))push(0,i,j+1,i,j)
 }
 return {edges,draw,z}
}
function harborSign(){
 if(typeof document==='undefined')return
 // Extrude the outlines of the actual glyphs. Using the same canvas as
 // the cap keeps the blue side returns attached even on substitute fonts.
 const w=4.01,h=.995,x=3.526,y=F+4.116,z=.487
 harborEdges??=buildHarborEdges(w,h,y,z)
 for(const [A,B,C,D] of harborEdges.edges){
  face([[x+A,B,z],[x+C,D,z],[x+C,D,.311],[x+A,B,.311]],'166b98')
 }
 label(x+w/2,y,z+.002,w,h,(c,W,H)=>{
  harborEdges.draw(c,W,H,'#129cde')
  c.fillStyle='#003e65'
  for(const s of [-1,1])c.fillRect((.3145+s*.012)*W,H*.224,.009*W,H*.047)
 },984,224)
 box(x+1.451,F+4.092,.387,2.86,.057,.187,'187eac')
 letters(x+3.459,F+4.041,.496,1.194,.19,'AI HARBOR','#14658c',false)
 box(7.77,F+4.105,.391,.277,.946,.152,'1288c7')
 label(7.77,F+4.128,.481,.241,.895,(c,W,H)=>{
  for(const [i,t] of [...'社区服务站'].entries())text(c,t,W*.497,H*(.104+i*.198),H*.17,'#ffffff')
 },80,288)
}
function commonsDetails(){
 section('Sunken courtyard · AI 港湾')
 at(...hall.pose,()=>{
  box(-2.17,F+4.012,.412,5.39,1.092,.138,'242468')
  label(-2.17,F+4.021,.496,5.36,1.072,(c,W,H)=>{
   const g=c.createLinearGradient(0,0,0,H)
   g.addColorStop(0,'#17175c');g.addColorStop(1,'#35318d')
   c.fillStyle=g;c.fillRect(0,0,W,H)
   c.fillStyle='#dee7ee';for(let k of [.071,.92])c.fillRect(.024*W,k*H,W*.952,.018*H)
   for(const [r,col] of [[.277,'#d6c491'],[.241,'#285577'],[.176,'#a6252d']]){
    c.beginPath();c.arc(W*.114,H*.475,H*r,0,2*PI);c.fillStyle=col;c.fill()
   }
   text(c,'★',W*.114,H*.48,H*.236,'#f7d086')
   text(c,'永丰派出所',W*.497,H*.392,H*.423,'#f9faff',undefined,650,W*.568)
   text(c,'POLICE STATION',W*.497,H*.756,H*.138,'#fff')
   text(c,'学 院',W*.866,H*.361,H*.203,'white')
   text(c,'警务室',W*.866,H*.658,H*.203,'white')
  },1024,205)
  harborSign()
  // The blue-green frosted bay is immediately left of the reception door.
  label(-3.968,F+.126,.045,1.327,2.77,(c,W,H)=>{
   const tint=c.createLinearGradient(0,0,0,H)
   tint.addColorStop(0,'#36748a');tint.addColorStop(.53,'#b6e0e7');tint.addColorStop(1,'#51869b')
   c.fillStyle=tint;c.fillRect(0,0,W,H)
   c.fillStyle='#21486a';c.fillRect(W*.196,H*.283,W*.608,H*.067)
   text(c,'学院警务室',W*.5,H*.315,H*.043,'#f1f7ff')
   for(let i=0;i<5;i++)c.fillRect(W*.22,H*(.435+i*.046),W*(i%2?.38:.55),H*.006)
   c.fillRect(W*.195,H*.701,W*.61,H*.018)
  },192,400)
  if(decals.length)mats[decals.at(-1)].side=FrontSide
  // Public-facing reception and seating only.
  serviceDesk(-3.41,-4.773,4.923,'57718e')
  screen(-4.56,-4.66)
  panel(-3.2,F+1.29,-6.725,6.38,1.29,'学 院 警 务 室','永丰派出所')
  for(let i=0;i<4;i++)chair(-8.88+i*.567,-4.968,-1,'577493')
  for(let i=0;i<2;i++){
   const x=3.49+i*3.79
   box(x,F+.021,-4.271,1.99,.084,.688,'584739')
   box(x,F+.094,-4.271,2.191,.34,.82,'96a9a9')
   for(const s of [-1,1])box(x+s*.439,F+.435,-4.196,.863,.066,.655,'a7b8b8')
   box(x,F+.363,-4.651,2.19,.514,.145,'809798')
   for(let s of [-1,1])box(x+s*.991,F+.318,-4.27,.19,.317,.773,'7c9196')
   pole(x,F+.021,-3.04,.233,.039,'836549',12)
   pole(x,F+.058,-3.04,.069,.367,wood,9)
   pole(x,F+.421,-3.04,.469,.082,oak,18)
   pendant(x,-3.04)
   fixture(x,-4.27,2.19,.87)
   fixture(x,-3.04,.878,.878)
  }
  letters(6,F+1.78,-6.737,4.72,.79,'Ai港湾','#286a91')
 })
}
// The Academy's spring camp photographs show a pale reading wall with
// alternating shelf widths, double-height planters and upholstered shells.
// Its use here is illustrative. The photographs do not establish a floor.
function shelfPlant(x,y,z){
 pole(x,y,z,.072,.143,'efefed',9,.092)
 pole(x,y+.143,z,.078,.005,'514538',9)
 for(let i=0;i<9;i++){
  const a=i*2.4,dx=Math.cos(a),dz=Math.sin(a),r=.121+.018*(i%4)
  const h=.219+.03*((i*3)%5)
  const o=[x,y+.141,z],p=[x+dx*r*.62,y+h,z+dz*r*.62]
  const q=[x+dx*r,y+h-.021,z+dz*r]
  for(const s of [-1,1]){
   const v=[p[0]-s*dz*.035,p[1]+.018,p[2]+s*dx*.035]
   const verts=[o,v,q,p],green=['52794c','3e6139','779058'][i%3]
   face(verts,green);face(verts.reverse(),green)
  }
 }
}
function bookcase(x,z,w,index){
 const veneer='bf9e7e',shelf='d2b196'
 const palette=['a44732','3c6576','e3d7c0','354968','aba8a1','c99556','5d7167','355087','d5ccb5','792d29']
 const left=x-w/2,right=x+w/2
 box(x,F+.024,z-.14,w,2.639,.055,veneer)
 box(x,F+.024,z,w,.084,.345,veneer)
 const sizes=index%2?[.515,.246,.402,.517,.51]:[.292,.433,.323,.572,.57]
 let u=left
 for(const [col,width] of sizes.entries()){
  box(u+.012,F+.079,z,.024,2.585,.373,shelf)
  const pocket=col===3&&index%3!==1,level=(index%2?2:3)
  for(let j=0;j<=7;j++){
   if(pocket&&j===level+1)continue
   const y=F+.106+j*.362
   box(u+width/2,y-.023,z,width,.023,.379,shelf)
   if(j===7)continue
   if(pocket&&j===level){
    shelfPlant(u+width/2,y,z+.036)
    continue
   }
   // Leave some shelves sparsely filled above the conversation area.
   const id=47*index+13*col+7*j
   const span=width-.084,capacity=Math.floor(span/.041),thickness=span/capacity
   const n=index<2&&id%3!==0?Math.ceil(capacity*.48):capacity
   for(let k=0;k<n;k++){
    const seed=id+k*19,th=thickness-.004,h=.217+.012*(seed%9)
    const l=u+.034+k*thickness,r=l+th
    const lean=k>=n-2&&id%2?(n<capacity?.078:.025):0
    const b=z+.142+.004*(seed%7)
    face([[l,y,b],[r,y,b],[r+lean,y+h,b],[l+lean,y+h,b]],palette[seed%10])
    if(j<5)face([[l+lean,y+h,b],[r+lean,y+h,b],[r+lean,y+h,z-.092],[l+lean,y+h,z-.092]],'d3c5ad')
    if(k===0||lean&&k===n-2)face([[l,y,z-.092],[l,y,b],[l+lean,y+h,b],[l+lean,y+h,z-.092]],palette[seed%10])
    if(k===n-1)face([[r,y,b],[r,y,z-.092],[r+lean,y+h,z-.092],[r+lean,y+h,b]],palette[seed%10])
    if(!lean&&seed%3===1)plane(l+th/2,y+h*.79,b+.003,th*.8,.015,'e4decb')
   }
  }
  u+=width
 }
 box(right-.012,F+.079,z,.024,2.585,.373,shelf)
}
// The two-tone upholstered modules and footstool in the interview photograph.
// Sweep rounded corners through a small bevel at the top of each cushion.
function lounge(){
 function cushion(x,z,w,d,y,h,r,color){
  const ring=(inset,height)=>Array.from({length:24},(_,i)=>{
   const quadrant=Math.floor(i/6),a=(quadrant+i%6/5)*PI/2
   return [x+(quadrant<2?1:-1)*(w/2-r)+(r-inset)*Math.sin(a),
    F+y+height,z+([0,3].includes(quadrant)?1:-1)*(d/2-r)+(r-inset)*Math.cos(a)]
  })
  const bottom=ring(.016,0),side=ring(0,h-.053),top=ring(.034,h)
  for(let i=0;i<top.length;i++){
   const j=(i+1)%top.length
   face([bottom[i],bottom[j],side[j],side[i]],color,'solid',undefined,null,[.68,.68,.95,.95])
   face([side[i],side[j],top[j],top[i]],color)
   face([top[i],top[j],[x,F+y+h,z]],color)
  }
 }
 const linen='e0cdb6',amber='da8b2f'
 for(const s of [-1,1])at(-6.73+s*1.045,-2.98,s*.25,()=>{
  box(0,F+.021,0,1.71,.065,.654,'574841')
  cushion(0,0,1.96,.891,.086,.389,.283,linen)
  cushion(0,-.303,1.68,.271,.465,.382,.126,amber)
  fixture(0,0,1.92,.868)
 })
 pole(-6.73,F+.021,-1.855,.26,.405,amber,24)
 pole(-6.73,F+.426,-1.855,.26,.049,linen,24,.228)
 fixture(-6.73,-1.855,.49,.49)
}
function readingCabinet(x){
 // Pale cabinet with a white inset and counter at the end of the book wall.
 const z=-6.449
 box(x,F+.02,-6.705,2.19,2.64,.063,'f5f2ec')
 for(const s of [-1,1]){
  box(x+s*.549,F+.031,z,1.087,.798,.429,'d6bda3')
  box(x+s*.549,F+1.827,z-.077,1.087,.836,.313,'d6bda3')
  box(x-.586+s*.112,F+1.197,-6.628,.104,.298,.088,'eeeeed')
  plane(x-.586+s*.112,F+1.29,-6.582,.012,.162,'67675e')
 }
 box(x,F+.829,z,2.19,.061,.482,'f5f1eb')
 slab(x+.234,F+.892,z,.605,.324,'959ca2')
 const tap=x+.234
 pole(tap,F+.889,z-.19,.017,.269,'a7a8a5')
 beam([tap,F+1.158,z-.19],[tap,F+1.158,z],.023,'a7a8a5')
 pole(tap,F+1.093,z,.017,.069,'a7a8a5')
 fixture(x,z,2.19,.482)
}
function readingSeat(x,z,a,tone){
 at(x,z,a,()=>{
  for(const i of [-1,1])for(const j of [-1,1]){
   beam([i*.199,F+.021,j*.198],[i*.139,F+.444,j*.135],.028,'af825c','solid',.035)
  }
  pole(0,F+.431,0,.223,.071,tone,12,.243)
  // Wrap the seat back round both sides and flare the upper rim slightly.
  function station(i,r,y){
   const t=i*.164
   return [r*Math.sin(t),F+y+.068*Math.cos(t),r*Math.cos(t)]
  }
  for(let i=-9;i<9;i++){
   const strip=(r,h,R,H,c)=>{
    face([station(i,r,h),station(i+1,r,h),station(i+1,R,H),station(i,R,H)],c)
   }
   strip(.223,.419,.283,.787,tone)
   strip(.251,.787,.197,.419,tone)
   strip(.283,.787,.251,.787,tone)
  }
  for(let i of [-9,9]){
   const cap=[station(i,.223,.419),station(i,.283,.787),station(i,.251,.787),station(i,.197,.419)]
   face(i<0?cap:cap.reverse(),tone)
  }
 })
}
function readingRoomDetails(){
 section('Sunken courtyard · 图书馆（位置估测）')
 at(...books.pose,()=>{
  // The D-facing stair also carries blue service-station lettering.
  harborSign()
  panel(-2.34,F+4.06,.367,5.51,.995,'图 书 馆','临时导览 · 位置估测','#405849')
  for(let j=0;j<7;j++)bookcase((j-3.5)*2.24-.84,-6.54,2.19,j)
  readingCabinet(7)
  lounge()
  for(const [i,x] of [-3.06,2.4,4.91,7.51].entries()){
   const z=-2.715
   pole(x,F+.021,z,.259,.036,'a98461',14)
   pole(x,F+.057,z,.057,.702,'a58260',8)
   pole(x,F+.759,z,.545,.039,'f2eee6',22)
   for(let s of [-1,1])for(let t of [-1,1]){
    readingSeat(x+s*.407,z+t*.579,Math.atan2(-s*.407,t*.579),(i+(s===t?0:1))%2?'8990a5':'d99330')
   }
   fixture(x,z,1.42,1.68)
   for(let s of [-1,1]){
    const u=x+s*.233
    box(u,F+.8,z,.315,.022,.23,'e8e1d0')
    box(u,F+.822,z,.006,.004,.231,'998c73')
   }
  }
  fixture(-.84,-6.54,18.53,.41)
 })
}
function diningDetails(){
 section('Sunken courtyard · 学院餐厅')
 at(...food.pose,()=>{
  panel(-4.18,F+4.03,.405,6.78,1.051,'学 院 餐 厅','DINING HALL','#234166')
  for(let j=0;j<4;j++){
   const u=-11.88+4.862*j
   serviceDesk(u,-4.116,4.78,'b9855d')
   const names=['面 食','热 菜','主 食','汤 粥']
   panel(u,F+2.113,-5.076,4.22,.776,names[j],'学院餐厅','#22554f')
   for(let k=0;k<5;k++){
    const X=u+(k-2)*.766
    box(X,F+1.073,-4.031,.612,.084,.442,'b4b6b4')
    const color=['dfb867','a96f44','c7a771','778846','c45f3c'][k]
    slab(X,F+1.162,-4.031,.548,.362,color,'signStone')
    for(let r=0;r<4;r++)pole(X+(r%2-.5)*.232,F+1.166,-4.031+(r<2?.066:-.076),.097,.017+.013*((k+r)%3),color,6,.064,'signStone')
   }
   screen(u+1.931,-4.06)
   plane(u,F+1.176,-3.796,4.384,.473,'a4c2ca','rail')
   box(u,F+1.641,-4,4.45,.076,.432,'686965')
   plane(u,F+1.637,-3.771,4.39,.031,'ffdda0','lit')
   for(let s of [-1,1])box(u+s*2.196,F+1.063,-3.803,.043,.61,.054,'737571')
  }
  for(let i=0;i<5;i++){
   const x=[-12.23,-6.7,-4.82,1.68,4.38][i]
   table(x,-1.23,1.52,i%2?'68898a':'b17b50')
   pendant(x,-1.23)
  }
 })
}
// One continuous cap avoids seams at the joins between overlapping strokes.
// Draw the outline clockwise and any counter in the opposite direction.
function raisedSign(x,y,front,back,outline,holes,color,edge){
 const rings=[outline,...holes]
 const vectors=rings.map(r=>r.map(([u,v])=>new Vector2(u,v)))
 const points=rings.flat()
 const point=([u,v],z)=>[x+u,y+v,z]
 for(const tri of ShapeUtils.triangulateShape(vectors[0],vectors.slice(1))){
  face(tri.map(i=>point(points[i],front)),color,'signStone')
  face(tri.reverse().map(i=>point(points[i],back)),edge)
 }
 for(const ring of rings)for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length]
  face([point(a,front),point(b,front),point(b,back),point(a,back)],edge)
 }
}
function mapleSign(){
 // The leaf hangs directly over the entrance beneath the crossing. Model the
 // outline as a thin sign with red returns so it reads from the terrace too.
 const right=[[0,.615],[.101,.441],[.21,.505],[.168,.212],[.324,.353],
  [.351,.259],[.541,.309],[.493,.141],[.619,.086],[.39,-.132],
  [.454,-.231],[.199,-.26],[.242,-.365],[.028,-.316],[.026,-.422]]
 const leaf=right.concat(right.slice(1).reverse().map(([x,y])=>[-x,y]))
 raisedSign(0,F+3.44,.389,.285,leaf,[],'e11b39','96142a')
 for(const x of [-.19,.19])box(x,F+3.38,.187,.067,.129,.212,frame)
 label(0,F+3.279,.395,.891,.411,(c,W,H)=>{
  c.scale(W/300,H/140)
  c.strokeStyle='#fff8ed';c.lineWidth=15;c.lineJoin='round';c.lineCap='round'
  c.beginPath()
  c.moveTo(12,49);c.bezierCurveTo(30,15,95,33,118,11)
  c.moveTo(76,29);c.lineTo(43,120)
  c.moveTo(99,61);c.bezierCurveTo(70,134,108,112,129,78)
  c.moveTo(111,32);c.lineTo(108,38)
  c.moveTo(138,57);c.lineTo(120,110)
  c.bezierCurveTo(161,36,191,33,161,103)
  c.bezierCurveTo(202,31,231,35,206,83)
  c.bezierCurveTo(194,120,241,88,256,52)
  c.bezierCurveTo(278,20,288,39,260,45)
  c.bezierCurveTo(242,52,287,80,257,92)
  c.bezierCurveTo(244,98,236,93,233,89)
  c.stroke()
 },480,224)
 if(decals.length)mats[decals.at(-1)].side=FrontSide
 letters(0,F+2.821,.399,.92,.178,'天好咖啡','#fff5e5',false)
}
function cafeDetails(){
 section('Sunken courtyard · Tims')
 at(...coffee.pose,()=>{
  at(-1.11,0,0,mapleSign)
  label(.738,F+1.196,.012,.686,.942,(c,W,H)=>{
   c.strokeStyle='#ffe1a9';c.lineWidth=5
   for(const r of [.469,.425]){c.beginPath();c.ellipse(W/2,H/2,W*r,H*r,0,0,PI*2);c.stroke()}
   text(c,'Tims',W/2,H*.452,H*.218,'#ffe4ad','Georgia',900,W*.756)
   text(c,'COFFEE',W/2,H*.656,H*.073,'#ffe4ad')
   text(c,'✦',W/2,H*.232,H*.087,'#ffe4ad')
  },224,308)
  serviceDesk(.13,-4.061,6.86,'985638')
  screen(-1.48,-4.03)
  for(let j=0;j<2;j++){
   const u=.06+j*1.48
   box(u,F+1.075,-4.171,1.117,.491,.496,'4e5252')
   box(u,F+1.431,-4.077,1.19,.202,.789,'bcc1c1')
   for(let k of [-1,1]){
    pole(u+k*.266,F+1.274,-3.835,.033,.178,'946b52',6)
    pole(u+k*.266,F+1.069,-3.835,.075,.141,'fff2d7',12,.085)
    pole(u+k*.266,F+1.21,-3.835,.072,.004,'6e3924',12)
   }
  }
  for(let k=0;k<3;k++)panel(-2.18+k*2.245,F+1.869,-5.103,2.09,1.062,['Coffee','Bagels','Tea'][k],'Tims','#60272a')
  table(2.28,-1.348,1.51,wood);pendant(2.28,-1.348)
 })
}
function directory(x,z,a){
 at(x,z,a,()=>{
  box(0,F,0,1.45,2.12,.183,'485460')
  box(0,F+.027,0,1.62,.104,.448,'898783')
  label(0,F+.198,.104,1.312,1.832,(c,W,H)=>{
   c.fillStyle='#173152';c.fillRect(0,0,W,H)
   text(c,'B1',W*.202,H*.119,W*.17,'#ffffff')
   text(c,'下沉庭院',W*.681,H*.11,W*.098,'#ffffff')
   text(c,'临 时 导 览',W*.678,H*.186,W*.042,'#b5d2e4')
   for(let [i,s] of ['学院餐厅','永丰派出所学院警务室','Ai 港湾','Tims 天好咖啡','图书馆 · 位置估测'].entries()){
    const y=(.292+i*.132)*H
    c.fillStyle='#90aec8';c.fillRect(.076*W,y-.056*H,.848*W,1.17)
    text(c,s,W*.5,y,W*.067,i>3?'#f9cd84':'#fff',undefined,500,W*.854)
   }
   text(c,'室内陈设为示意',W*.5,H*.933,W*.049,'#d4eafb')
  },384,536)
  fixture(0,0,1.43,.33)
 })
}
function posters(){
 // The freestanding pair of notice boards at the edge of the C5 courtyard.
 at(-20.56,-38.12,PI+.13,()=>{
  for(const x of [-2.93,0,2.93])box(x,.014,0,.14,3.012,.144,frame)
  box(0,2.971,0,6.115,.129,.893,'555a5b')
  for(let s of [-1,1]){
   box(s*1.47,.761,0,2.834,1.849,.14,'505a5c')
   label(s*1.47,.827,.082,2.713,1.73,(c,W,H)=>{
    const g=c.createLinearGradient(0,0,W,H)
    g.addColorStop(0,s<0?'#111855':'#186660')
    g.addColorStop(.61,s<0?'#3944c7':'#71ad79')
    g.addColorStop(1,s<0?'#ad4274':'#fbc65e')
    c.fillStyle=g;c.fillRect(0,0,W,H)
    for(let i=0;i<9;i++){
     c.strokeStyle='#e3f1fc50';c.lineWidth=4
     c.beginPath();c.arc(W*.88,H*1.2,(.38+.04*i)*H,0,PI*2);c.stroke()
    }
    text(c,s<0?'星海共赴  无界启航':'北京中关村学院',W*.5,H*.452,W*.083,'white')
    text(c,s<0?'2026 级新生季':'ZHONGGUANCUN  ACADEMY',W*.5,H*.618,W*.032,'white')
   },512,326)
  }
  block(0,0,6.07,.16,3.03,0,false)
 })
}
function landingSigns(){
 const west=runs[1][0]
 for(const [x,z,a,access] of [[...food(-5.8,0),.13,west],[-16.21,-65.53,-.022,lifts],[-12.93,-63.43,1.187,lifts]]){
  const [u,v]=access(0,0)
  const right=(u-x)*Math.cos(a)+(v-z)*Math.sin(a)>0
  at(x,z,a,()=>{
   box(0,.166,0,.824,1.036,.025,'20507d')
   for(const turn of [0,PI])at(0,0,turn,()=>label(0,.178,.023,.817,1.014,(c,W,H)=>{
    const g=c.createLinearGradient(0,0,0,H)
    g.addColorStop(0,'#102f78');g.addColorStop(.56,'#093c93');g.addColorStop(1,'#a9dced')
    c.fillStyle=g;c.fillRect(0,0,W,H)
    text(c,'餐 厅',W*.5,H*.188,W*.203,'#fff')
    text(c,'DINING HALL',W*.5,H*.369,W*.099,'#fff')
    const pointRight=right===(turn===0)
    text(c,pointRight?'↘':'↙',W*(pointRight?.695:.305),H*.672,W*.428,'#fff')
   },192,240))
  })
 }
}
function stairDisplay(){
 at(...east(-1.48,-6.43),hall.pose[2],()=>{
  box(0,F+.022,0,3.827,2.394,.142,'34314f')
  label(0,F+.066,.093,3.713,2.315,(c,W,H)=>{
   const g=c.createLinearGradient(0,0,W,H)
   g.addColorStop(0,'#4072d2');g.addColorStop(.41,'#4729b0')
   g.addColorStop(.77,'#ae4288');g.addColorStop(1,'#5616ac')
   c.fillStyle=g;c.fillRect(0,0,W,H)
   for(let j=0;j<17;j++){
    c.strokeStyle='#efa1fa76';c.lineWidth=5
    c.beginPath();c.arc(.622*W,-.79*H,H*(.75+.018*j),0,PI);c.stroke()
   }
   text(c,'2026 迎新交流晚会',W*.5,H*.416,W*.088,'#fff')
   text(c,'星海共赴  无界启航',W*.5,H*.568,W*.042,'#fff')
  },544,340)
  box(0,F,.872,2.816,.79,.69,'ebe9e4')
  for(let j=0;j<34;j++)plane((j-16.5)*.081,F+.013,1.228,.014,.715,'cfcac9')
  for(let j=0;j<4;j++)box((j-1.5)*.637,F+.48,.36,.461,.462,.106,'353c44')
  fixture(0,.47,3.77,1.423)
 })
 // Four individually mounted cut-out letters along the stair cheek.
 // The reverse faces are plain white, the faces towards the lawn coloured.
 const glyphs=[
  [[-.41,.41],[.41,.41],[.41,.215],[-.064,-.195],[.41,-.195],[.41,-.41],[-.41,-.41],[-.41,-.214],[.063,.196],[-.41,.196]],
  [[-.41,.41],[.41,.41],[.41,.205],[-.204,.205],[-.204,-.205],[.204,-.205],[.204,-.067],[.005,-.067],[.005,.112],[.41,.112],[.41,-.41],[-.41,-.41]],
  [[-.41,.41],[.41,.41],[.41,.203],[-.202,.203],[-.202,-.204],[.41,-.204],[.41,-.41],[-.41,-.41]],
  [[-.174,.41],[.174,.41],[.445,-.41],[.223,-.41],[.169,-.245],[-.169,-.245],[-.223,-.41],[-.445,-.41]]
 ]
 const counter=[[-.112,-.06],[.112,-.06],[.027,.202],[-.027,.202]]
 at(...east(-10.29,-4.15),east.pose[2]+PI,()=>{
  for(let i=0;i<4;i++){
   const x=(i-1.5)*1.301
   box(x,F+.009,-.079,1.136,.253,.491,'f1f1ef')
   // White angled apron at the foot of each separate letter.
   const l=x-.568,r=x+.568,base=F+.009,top=F+.262
   face([[l,base,.395],[r,base,.395],[r,top,.166],[l,top,.166]],'f7f6f4')
   face([[l,base,.166],[l,base,.395],[l,top,.166]],'edebe8')
   face([[r,base,.395],[r,base,.166],[r,top,.166]],'edebe8')
   raisedSign(x,F+.672,.142,-.142,glyphs[i],i===3?[counter]:[],
    ['8ace43','398ade','a351bc','ffba24'][i],'f8f7f4')
  }
  fixture(0,.036,5.12,.715)
 })
}
function parasol(){
 const rib=i=>[1.342*Math.sin(i*PI/4),F+2.157,1.342*Math.cos(i*PI/4)]
 const hub=[0,F+2.588,0]
 pole(0,F+.776,0,.023,1.866,'343435',10)
 pole(0,F+2.638,0,.051,.063,'611d2c',10,.016)
 for(let i=0;i<8;i++){
  const a=rib(i),b=rib(i+1),p=[a[0],a[1]-.096,a[2]],q=[b[0],b[1]-.096,b[2]]
  const tone=i%2?'ac1f3c':'b72440'
  face([a,b,hub],tone)
  face([b,a,hub],'812036')
  face([p,q,b,a],tone)
  face([q,p,a,b],'782234')
  beam([0,hub[1]-.019,0],[a[0],a[1]-.021,a[2]],.014,'392e30')
  beam([0,F+2.053,0],[a[0]*.44,F+2.377,a[2]*.44],.011,'493737')
 }
}
function patio(){
 for(const z of [-3.61,-1.11,3.85]){
  const x=1.49
  pole(x,F,z,.226,.069,frame,12)
  pole(x,F,z,.044,.737,frame,8)
  pole(x,F+.735,z,.404,.05,'3f3936',20)
  if(Math.abs(z)>3)at(x,z,0,parasol)
  for(const s of [-1,1]){
   const Z=z+.648*s
   for(const t of [-1,1])for(const k of [-1,1]){
    const leg=[x+t*.192,F,Z+k*.197]
    beam(leg,[x+t*.177,F+.432,Z+k*.173],.019,'34383a')
    if(k===s)beam([x+t*.177,F+.43,Z+s*.173],[x+t*.177,F+.825,Z+s*.232],.017,'34383a')
   }
   for(let k=0;k<4;k++)box(x,F+.424,Z+(k-1.5)*.102,.416,.036,.093,'464343')
   for(let k=0;k<3;k++)box(x,F+.62+k*.073,Z+s*(.203+k*.011),.393,.057,.026,'3e4041')
  }
  fixture(x,z,.79,1.78)
 }
}
export function lowerCourtDetails(){
 section('Sunken courtyard')
 directory(-9.2,-73.53,0)
 posters()
 landingSigns()
 stairDisplay()
 commonsDetails()
 diningDetails()
 cafeDetails()
 section('Sunken courtyard')
 at(...bridgeAxis.pose,()=>at(2.28,-.7,0,patio))
 readingRoomDetails()
}

