import {FrontSide,ShapeUtils,Vector2} from 'three'
import {at,batch,section,box,plane,pole,span,face,flatQuad,beam,slab,block,label,text,tint,PI,path,decals,mats,canvas} from './geometry.js'
import {hedge,shade,bench} from './garden.js'
import {escalators} from './grandStair.js'
import {basement,voids,columns,lawns,bridgeAxis,east,hall,coffee,food,books,runs,lifts,liftRun,floorY as F} from './courtPlan.js'
const ivory='e6e2d9',steel='a9aaa6',frame='374049'
const wall=(x,z,w,d)=>block(x,z,w,d,-.63,F,false)
const fixture=(x,z,w,d)=>block(x,z,w,d,F+1.19,F,false)
function terrace(railing){
 const loops=voids,outer=basement
 const mouths=runs.map(([f,,w])=>[f(0,-w/2),f(0,w/2)]).concat([[lifts(0,-1.66),lifts(0,1.66)]])
 const close=([a,b],[c,d])=>Math.hypot(c-a,d-b)<.001
 const points=outer.concat(...loops)
 const contour=pts=>pts.map(([x,z])=>new Vector2(x,z))
 for(const tri of ShapeUtils.triangulateShape(contour(outer),loops.map(contour))){
  // Earcut returns triangles in counterclockwise plan order.
  const pts=tri.map(i=>points[i])
  face(pts.map(([x,z])=>[x,-.71,z]),'dbd6cc')
  pts.reverse()
  face(pts.map(([x,z])=>[x,0,z]),'fcfaf7','pave',pts.flatMap(([x,z])=>[x/5.76,-z/5.76]))
 }
 for(const [j,loop] of loops.entries())for(let i=0;i<loop.length;i++){
  const [x,z]=loop[i],[u,v]=loop[(i+1)%loop.length]
  if(mouths.some(([a,b])=>close([x,z],a)&&close([u,v],b)))continue
  span([x,z],[u,v],w=>{
   box(0,-.788,0,w,.783,.103,'aba8a3')
   const n=Math.ceil(w/1.38)
   for(let k=0;k<n;k++)box(((k+.5)/n-.5)*w,-.771,0,w/n-.012,.75,.121,ivory)
   if(w>.92){
    const art=j===1&&w>8.5&&(x>14||x<1&&z> -42)
    railing(0,0,w,0,art)
    if(art && decals.length){
     // The reverse UVs keep the lettering legible from the upper walk.
     const key=decals.at(-1)
     mats[key].side=FrontSide
     at(0,0,PI,()=>plane(0,.16,.023,w,1.01,'ffffff',key,[1,0,0,0,0,1,1,1]))
    }
   }else{
    box(0,0,0,w+.016,.16,.23,'dcd9cf')
    box(0,1.2,0,w+.015,.061,.092,'b2b2a9')
    plane(0,.157,0,w,1.045,'88cbd2','rail')
    if(i%3===0)box(-w/2,.13,0,.042,1.08,.045,steel)
   }
   block(0,0,w,.103,1.265,-.12,false)
  })
 }
 // Three narrow bands set out along the line between the opposing foyers.
 at(...bridgeAxis.pose,()=>{
  for(const [x,w] of [[-1.03,.18],[-.24,.69],[.36,.137],[1.43,.18]]){
   slab(x,.008,0,w,39.4,'cac9c6','pave',5.76)
  }
  for(const z of [-16,-11.5,-6.6,5.84,10.73,15.45])for(const x of [-1.8,1.8]){
   box(x,-.763,z,.733,.074,.132,'f9ead5','lit')
  }
 })
 for(const [x,z] of columns){
  pole(x,F,z,.381,4.53,'999586',32,.381,'signStone')
  for(const [y,r,c] of [[F,.422,'6e6b65'],[F+.096,.4,'b3ae9c'],[-.96,.4,'726f68'],[-.82,.454,'a5a193']])pole(x,y,z,r,.105,c,28)
  fixture(x,z,.72,.72)
 }
}
// A recessed glazed plinth connects the upper curtain wall to B1. Use
// opaque spandrels and deep bronze reveals behind the reflection layer.
function plinth(a,b,deck=false){
 span(a,b,w=>{
  const bays=Math.ceil(w/1.48),d=w/bays
  box(0,F,-.28,w,4.53,.44,'292d33')
  wall(0,-.13,w,.21)
  if(deck){
   // The reception-side return has a strip of timber with a pale stone rim.
   slab(0,F+.011,1.243,w,2.46,'523d35')
   const boards=['967565','997769','896856','967162']
   for(let k=0;k<16;k++){
    const z=.094+k*.153
    const seam=(k%3-1)*1.37
    for(const [l,r] of [[-w/2,seam],[seam,w/2]]){
     slab((l+r)/2,F+.014,z,r-l-.006,.146,boards[(k+(l===seam?1:0))%4])
    }
   }
   slab(0,F+.013,2.65,w,.35,'cecac2')
   for(const z of [2.49,2.523,2.556])slab(0,F+.016,z,w,.017,'524c49')
  }
  for(let i=0;i<bays;i++){
   const x=-w/2+d*(i+.5)
   box(x-d*.5,F,.037,.058,4.53,.18,'594e49')
   plane(x,F+.12,.044,d-.052,3.38,i%3?'4d6774':'5d7881','glass')
   plane(x,F+3.56,.035,d-.052,.919,'31424b','glass')
   box(x,F+3.505,.037,d,.074,.135,frame)
   if(i%4===0)box(x-d*.4,F,.135,.34,4.532,.315,'905e45')
  }
  box(0,F,.053,w,.127,.164,'66665f')
 })
}
function stair(a,b,w,north){
 // Three twelve-riser flights and two level landings. Each ramp has
 // its own ground segment, so the eye height also pauses at landings.
 span(a,b,L=>{
  const run=(L-2.6)/3,rise=-F/3
  const niche=2.49,depth=1.18,holeY=F+2.37
  // The underside of the upper flight has a recessed service bay beside
  // the event display. Split the cheek and the step supports at its lintel.
  const recess=north?L*.5-run:Infinity
  const jamb=recess+niche
  const side=-w/2-.188
  if(north){
   for(const x of [recess,jamb])box(x,F,side+depth*.5,.051,2.378,depth,'bdafa3')
   box(recess+niche*.5,holeY,side+depth*.5,niche,.05,depth,'ac9e93')
   box(recess+niche*.5,F,side+depth,niche,2.4,.072,'716c69')
   for(const k of [-1,1]){
    box(recess+niche*.5+k*.434,F,side+depth-.06,.857,2.14,.048,'635e5e')
    box(recess+niche*.5+k*.091,F+.83,side+depth-.09,.039,.42,.05,'d8d2ca')
   }
   fixture(recess+niche/2,side+depth,niche,.09)
  }
  for(let j=0;j<3;j++){
   const x=-L*.5+j*(run+1.3),y=F+j*rise
   path(x+run/2,0,run,w,y,y+rise)
   for(let i=0;i<12;i++){
    const t=x+i*run/12,h=y+(i+1)*rise/12
    const base=t>=recess&&t<jamb?holeY:F-.02
    box(t+run/24,base,0,run/12,h-base,w,'c7c6c2')
    box(t+.035,h-.036,0,.085,.042,w-.04,'e1dfd7')
    for(let k=0;k<2;k++)slab(t+.071+.031*k,h+.013,0,.017,w-.17,'848078')
   }
   const len=j<2?1.3:0
   if(len){
    box(x+run+.65,F-.026,0,1.3,y+rise-F+.026,w,'c7c6c2')
    path(x+run+.65,0,1.3,w,y+rise)
   }
   for(let v of [-.485,-.166,.166,.485]){
    const z=w*v
    beam([x,y+1.044,z],[x+run,y+rise+1.044,z],.035,'797b7b')
    if(len)beam([x+run,y+rise+1.044,z],[x+run+len,y+rise+1.044,z],.035,'797b7b')
    for(let k=0;k<5;k++)pole(x+run*k/4,y+rise*k/4,z,.026,1.045,steel,7)
    block(x+run*.5+len*.5,z,run+len,.045,y+rise+1.04,y-.21,false)
   }
   // Limestone cheek facing the court, with a sloping coping.
   const z=(north?-1:1)*(w*.5+.092)
   for(let s of [-1,1]){
    const Z=z+s*.096
    const u=x>=recess?niche:run/2
    for(const [a,b] of [[0,u],[u,run]]){
     const low=x>=recess&&!a?holeY:F-.03
     const hi=t=>y+t/run*rise+.28
     const p=[[x+a,low,Z],[x+b,low,Z],[x+b,hi(b),Z],[x+a,hi(a),Z]]
     face(s===1?p:p.reverse(),ivory)
     if(s===(north?-1:1)){
      const H=hi(a)-low
      if(H>.1)box(x+a,low,Z+s*.002,.015,H,.008,'999590')
      for(let h=F+1.27;h<hi(a);h+=1.28)if(h>low)box(x+(a+b)/2,h,Z+s*.003,b-a,.014,.009,'a59e94')
     }
    }
   }
   beam([x,y+.265,z],[x+run,y+rise+.265,z],.154,ivory)
   if(len)box(x+run+len*.5,F,z,len,y+rise-F+.376,.202,ivory)
  }
  if(north){
   at(-L*.5-.095,-w*.5-.168,PI/2,()=>{
    box(0,F,0,.49,1.98,.185,'485961')
    label(0,F+.83,.108,.431,1.05,(c,W,H)=>{
     text(c,'B1',W*.5,H*.2,W*.55,'white')
     text(c,'↑   1F',W*.5,H*.61,W*.255,'#f7f4eb')
    },128,320)
   })
  }
 })
}
function retaining(w){
 box(0,F-.08,-.076,w,5.32,.152,'aca9a1')
 wall(0,0,w,.16)
 const count=Math.ceil(w/1.58)
 for(let i=0;i<count;i++){
  const x=((i+.5)/count-.5)*w
  for(let j=0;j<5;j++)plane(x,F+j*1.045,.026,w/count-.018,1.024,j%2?ivory:'e1ddd6')
  if(i%4===2){
   box(x,F+2.42,.137,.18,.18,.207,'777777')
   plane(x,F+2.443,.244,.166,.086,'fff1c0','lit')
  }
 }
}
function windows(a,b){
 if(b-a<.03)return
 const n=Math.max(1,Math.round((b-a)/1.44)),u=(b-a)/n
 for(let j=0;j<n;j++){
  const x=a+(j+.5)*u
  plane(x,F+.122,0,u-.053,2.794,'5d859a','rail')
  box(x-u*.5,F,.021,.061,3.066,.126,frame)
  plane(x,F+.962,.028,u-.056,.032,'c2cfcd')
  box(x,F,.006,u,.121,.115,'666b6f')
 }
 box(b,F,.021,.067,3.066,.127,frame)
 wall((a+b)/2,0,b-a,.09)
}
function frontage(w,depth,doors,{community=false,reading=false}={}){
 box(0,F,-depth,w,4.53,.126,'dbd4c9')
 wall(0,-depth,w,.126)
 box(0,F+.02,-depth+.076,w-.23,.122,.035,'8d8982')
 for(const s of [-1,1]){
  box(s*(w*.5-.055),F,-depth*.5,.11,4.53,depth,'e2ded4')
  wall(s*(w*.5-.055),-depth*.5,.11,depth)
  box(s*(w*.5-.124),F+.02,-depth*.5,.035,.121,depth-.11,'8d8982')
 }
 box(0,F+2.939,-.071,w,1.03,.217,'33373b')
 for(let j=0;j<18;j++){
  const h=F+2.963+j*.054
  // Horizontal blades return to a dark recess under the stone fascia.
  face([[-w/2,h,.088],[w/2,h,.088],[w/2,h+.04,.049],[-w/2,h+.04,.049]],'65635f')
 }
 box(0,F+3.943,.044,w,1.285,.54,ivory)
 const n=Math.ceil(w/1.62)
 for(let j=0;j<n;j++){
  box(w*(j/n-.5),F+2.94,.08,.058,1,.113,'4e4e4b')
  plane(w*(j/n-.5),F+3.973,.331,.016,1.26,'adaba4')
  if(j%2===1){
   box(w*(j/n-.5),F+2.956,.28,.177,.125,.39,'64696c')
   plane(w*(j/n-.5),F+2.97,.488,.133,.066,'ffefcf','lit')
  }
 }
 let end=-w*.5
 for(const x of doors){
  windows(end,x-1.14)
  end=x+1.14
  for(const s of [-1,1]){
   const u=x+1.12*s
   box(u,F,0,.115,2.993,.194,community?'34383c':'777c7c')
   if(community&&x>0&&s>0){
    // The stair-side glass leaf is held open perpendicular to the shopfront.
    at(u-.035,.63,PI/2,()=>{
     plane(0,F+.096,0,.984,2.64,'477483','rail')
     for(const side of [-1,1]){
      box(side*.502,F+.03,0,.054,2.758,.064,'353b40')
      box(.409,F+.696,side*.074,.026,1.337,.034,'c4c4be')
     }
     for(const h of [.03,2.715])box(0,F+h,0,.984,.072,.064,'353b40')
     for(const h of [.75,1.982])box(.409,F+h,0,.023,.024,.173,steel)
     wall(0,0,1.063,.064)
    })
   }else{
    box(u,F+.687,.156,.041,1.434,.053,'c9cbc7')
    for(const h of [.745,2.036])box(u,F+h,.116,.034,.027,.077,steel)
   }
  }
  box(x,F+2.81,.066,2.35,.153,.231,community?'393e42':'737371')
  // A shallow solid sill spans the joint between inner and outer paving.
  box(x,F+.001,.014,2.14,.024,.189,'696a68')
  if(!community)box(x,F+.001,.443,2.37,.017,.679,'45484a')
 }
 windows(end,w*.5)
 for(let dx=1.25-w/2;dx<w*.5;dx+=2.08){
  box(dx,-.793,-depth*.52,.132,.081,depth*.82,'646769')
  box(dx,-.802,-depth*.52,.109,.011,depth*.81,'f5e5d4','lit')
 }
 // Overlap the sill, skirting and rear wall so no exterior tiles show through.
 slab(0,F+.021,-depth*.5,w-.2,depth-.076,reading?'c5c4c5':'d6d0c0',reading?'solid':'pave',4.6)
}
function returnWall(){
 box(9.42,F,-3.384,1.97,4.56,6.787,'cfcac2')
 wall(9.42,-3.384,1.97,6.787)
 let prev=[8.72,0]
 for(let k=1;k<=8;k++){
  const a=k*PI/16,p=[8.72+1.7*Math.sin(a),1.7*(1-Math.cos(a))]
  span(prev,p,w=>{
   box(0,F,-.095,w+.06,4.78,.199,'a6a298')
   for(let j=0;j<3;j++)box(0,F+j*1.316,.008,w-.006,1.306,.076,j===1?'e2dfd7':ivory)
   box(0,F+3.944,.053,w-.006,1.278,.172,ivory)
   wall(0,0,w,.126)
  })
  prev=p
 }
 for(let k=0;k<2;k++){
  const x=8.78+k*.26
  box(x,F+2.614,.137,.18,.137,.175,'d4d3cd')
  plane(x,F+2.64,.228,.087,.089,'545450')
 }
}
function commonsShell(){
 section('Sunken courtyard · AI 港湾')
 at(...hall.pose,()=>{
  at(-.84,0,0,()=>frontage(18.88,6.82,[-1.29,7.2],{community:true}))
  returnWall()
  box(1.77,F,-3.37,.16,4.53,6.732,'d8d3cd')
  wall(1.77,-3.37,.16,6.732)
 })
}
function readingRoomShell(){
 section('Sunken courtyard · 图书馆（位置估测）')
 at(...books.pose,()=>{
  at(-.84,0,0,()=>frontage(18.88,6.82,[.28],{reading:true}))
 })
}
function diningShell(){
 section('Sunken courtyard · 学院餐厅')
 at(...food.pose,()=>{
  at(-4.31,0,0,()=>frontage(20.46,5.19,[-4.94,2.11]))
 })
}
function cafeShell(){
 section('Sunken courtyard · Tims')
 at(...coffee.pose,()=>{
  frontage(8.56,5.19,[-1.11])
 })
}
function willow(x,z,h,seed){
 // Fork above eye level, arch outwards, then let individual sprays hang
 // vertically. Keep the understory open for sight lines to the shops.
 let state=seed
 const sample=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)
 if(!mats.willow&&mats.leaf){
  const mat=mats.willow=mats.leaf.clone()
  mat.onBeforeCompile=mats.leaf.onBeforeCompile
  mat.customProgramCacheKey=mats.leaf.customProgramCacheKey
  mat.map=canvas(256,768,(c,W,H)=>{
   c.lineCap='round'
   for(let s=0;s<5;s++){
    const dx=38*(s-2),len=H*(.615+.33*sample()),tilt=sample()*19-9
    for(let i=0;i<62;i++){
     const t=i/61,u=1-Math.exp(-6*t)
     const X=W/2+u*dx+tilt*Math.sin(t*6.73),Y=len*t
     if(i===0){c.beginPath();c.moveTo(X,Y)}
     c.lineTo(X,Y);c.strokeStyle='#908453';c.lineWidth=2.25-.98*t;c.stroke()
     const a=(i%2?-1:1)*(.20+.74*sample())
     const size=(13+sample()*15)*(1-.25*t)
     const v=157+Math.floor(84*sample())
     c.fillStyle='rgb('+v+','+(v+7)+','+(v-19)+')'
     c.beginPath();c.ellipse(X-size*Math.sin(a),Y+size*Math.cos(a),2.4+2.06*sample(),size,a,0,2*PI);c.fill()
     c.beginPath();c.moveTo(X,Y)
    }
   }
  })
  state=seed
 }
 const bark='675948',y=F+.2
 pole(x,y,z,.143,h*.418,bark,9,.085)
 shade(x,z,3.38,y)
 for(let i=0;i<13;i++){
  const a=i*2.4+.4*sample(),u=i/13,r=(.33-.23*u)*h
  const p=[x,y+h*(.286+.128*u),z],q=[x+.42*r*Math.cos(a),y+h*(.566+.312*u),z+.42*r*Math.sin(a)]
  beam(p,q,.064,bark,'solid',.031)
  for(let k=0;k<5;k++){
   const angle=a+(k-2)*.193,R=(.727+.387*sample())*r
   const X=x+R*Math.cos(angle),Z=z+R*Math.sin(angle),Y=q[1]+h*(sample()*.143-.065)
   beam(q,[X,Y,Z],.027,bark,'solid',.009)
   for(let j=0;j<4;j++){
    const v=angle+j*1.47,c=Math.cos(v),s=Math.sin(v),size=.214+.243*sample()
    const top=Y+h*(sample()-.45)*.115,bottom=top-h*(.127+.26*sample())
    const l=X+.23*c,m=Z+.23*s,t=.346*c,u=.346*s
    const color=['c1c567','b3bf62','a0ae57','95af5f','84a450','87974e'][(sample()*6)|0]
    face([[l+t-size*s,bottom,m+u+size*c],[l+t+size*s,bottom,m+u-size*c],
          [l+size*s,top,m-size*c],[l-size*s,top,m+size*c]],color,mats.willow?'willow':'leaf',undefined,[c,.29,s],[.76,.69,1,.96])
   }
  }
 }
}
function island(x,z,w,d){
 box(x,F+.003,z,w,.182,d,'c8c5ba')
 slab(x,F+.196,z,w-.2,d-.2,'aebc69','lawn',4.7)
 for(let s of [-1,1]){
  hedge(x,z+s*(d/2-.56),w-.64,.78,F+.192,.59,s===1?'7e9c4c':'637f35')
  for(let k of [-1,1]){
   const u=x+k*(w/2+.24),v=z+s*(d/2-.23)
   pole(u,F,v,.087,.482,'474a49',7,.065)
   pole(u,F+.427,v,.088,.073,'fcdda4',8,.086,'lit')
  }
 }
 fixture(x,z,w,d)
 bench(x,z+d*.5+.686,F)
 fixture(x,z+d*.5+.686,2.17,.53)
}
function bands(){
 const shades=['edece7','fffefa','eeedea','d3d3d2','fcfaf3','f7f6f3','a6a7a9','dededb','c4c5c7','f2f1ed','d7d6d4','eae6e0']
 const palette=shades.map(c=>tint(c))
 const b=batch('pave')
 const nx=300,nz=68
 // Map one offset paving sample onto each aligned, long granite strip.
 // Vary the tone in a deterministic sequence independent of garden RNG.
 let seed=7329
 for(let i=0;i<nx;i++)for(let j=0;j<nz;j++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0
  const a=-54+i*.3,z0=-84+j*.8,X=a+.3,Z=Math.min(z0+.8,-30)
  const v=(seed>>>14)%16,u=((seed>>>6)%8-(v%2)*.5)/8
  // Canvas rows count downwards. Sample the matching row so the grout
  // lands on the strip edge, never halfway across a single stone.
  const t=(15-v)/16
  const col=palette[(seed>>>20)%palette.length]
  flatQuad(b,a,z0,X,Z,F,col.r,col.g,col.b,u,t,u+.125,t+.0625)
 }
 // Carry joints all the way to the walls, below the interior finishes.
 for(const z of [-66.29,-47.35,-44.57])slab(-9,F+.007,z,89.95,.036,'828282')
 for(const x of [-29.88,-13.02,-5.05,11.71,15.41])slab(x,F+.008,-57,.036,53.95,'828282')
}
export function lowerCourt(railing){
 section('Sunken courtyard')
 bands()
 terrace(railing)
 for(let i=0;i<4;i++)span(basement[i],basement[(i+1)%4],retaining)
 for(const [f,L,w] of runs)stair(f(-L,0),f(0,0),w,f===east)
 // Solid outer cheek of the C3 stair. Its street edge carries the glass rail.
 at(...east.pose,()=>at(-7.255,3.51,PI,()=>retaining(14.51)))
 at(...lifts.pose,()=>at(-liftRun,0,0,()=>escalators(liftRun,-F,'b1',F,0)))
 plinth([-41.36,-70.41],[-24.22,-69.12])
 plinth([-10.56,-75.44],[11.62,-78.76])
 plinth([11.62,-78.76],hall(-10.28,0),true)
 plinth(east(-14.51,4.65),[-3.57,-34.7])
 plinth([-3.57,-34.7],food(-14.54,-.87))
 for(const bed of lawns)island(...bed)
 willow(-24.65,-48.31,8.07,439)
 willow(-.88,-58.3,8.12,72)
 willow(7.41,-52.74,7.11,37)
 commonsShell()
 diningShell()
 cafeShell()
 readingRoomShell()
}
