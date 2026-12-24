import {at,box,face,outlineBlock,pole,section,slab,span,PI} from './geometry.js'
import {MAP_EAST_ANGLE,regionFeatures,tdCleanPoint} from './region-plan.js'

const goldMain='d4a64a'
const goldShade='c39137'
const goldRidge='e5c46d'
const eaveGold='c9973e'
const redWall='923b31'
const redDark='7e3129'
const marble='e3ded2'
const marbleTrim='ded8cb'
const courtStone='d8d2c6'
const glass='354b58'
const whiteHall='ece9e1'
const slateRoof='52565b'
const slateDark='43474c'
const steelBlue='537ca8'

function pitchedBar(w,d,y,h,roofCol,sideCol,ridgeCol=goldRidge){
 const hw=w/2,hd=d/2,top=y+h
 // Sloped north & south pitches + gable triangles
 face([[-hw,y,hd],[hw,y,hd],[hw,top,0],[-hw,top,0]],roofCol,'solid',undefined,[0,0.84,0.54])
 face([[hw,y,-hd],[-hw,y,-hd],[-hw,top,0],[hw,top,0]],sideCol,'solid',undefined,[0,0.84,-0.54])
 face([[hw,y,hd],[hw,y,-hd],[hw,top,0]],sideCol,'solid',undefined,[1,0,0])
 face([[-hw,y,-hd],[-hw,y,hd],[-hw,top,0]],sideCol,'solid',undefined,[-1,0,0])
 box(0,top-.16,0,w+.35,.55,.85,ridgeCol,'solid',.94)
}

function goldenWing(cx,cz,w,d,thick,baseY,wallH,roofH){
 at(cx,cz,0,()=>{
  // Limestone courtyard floor
  slab(0,baseY+.06,0,w-thick*1.8,d-thick*1.8,courtStone,'solid')
  // Four perimeter museum halls framing the open courtyard
  for(const s of [-1,1]){
   const z=s*(d/2-thick/2)
   box(0,baseY,z,w,wallH,thick,redWall,'solid',.88)
   box(0,baseY,z,w+.4,1.35,thick+.4,marbleTrim,'solid',.92)
   box(0,baseY+wallH-1.2,z,w+1.9,1.15,thick+1.8,eaveGold,'solid',.9)
   // Dark-bronze museum glass bays on exterior & courtyard faces
   for(const fs of [-1,1]){
    const fz=z+fs*(thick/2+.08)
    const count=Math.max(4,Math.floor(w/9.5))
    for(let i=0;i<count;i++){
     const gx=(i+.5-count/2)*(w-8)/count
     box(gx,baseY+2.0,fz,4.8,wallH-4.2,.18,glass,'glass',.95)
    }
   }
   at(0,z,0,()=>pitchedBar(w+2.8,thick+2.8,baseY+wallH-.1,roofH,goldMain,goldShade))
  }
  const innerD=d-thick*2
  for(const s of [-1,1]){
   const x=s*(w/2-thick/2)
   box(x,baseY,0,thick,wallH,innerD+.4,redWall,'solid',.88)
   box(x,baseY,0,thick+.4,1.35,innerD+.4,marbleTrim,'solid',.92)
   box(x,baseY+wallH-1.2,0,thick+1.8,1.15,innerD+.8,eaveGold,'solid',.9)
   for(const fs of [-1,1]){
    const fx=x+fs*(thick/2+.08)
    const count=Math.max(2,Math.floor(innerD/10))
    for(let i=0;i<count;i++){
     const gz=(i+.5-count/2)*(innerD-4)/count
     box(fx,baseY+2.0,gz,.18,wallH-4.2,4.8,glass,'glass',.95)
    }
   }
   at(x,0,PI/2,()=>pitchedBar(d+1.4,thick+2.8,baseY+wallH-.1,roofH,goldMain,goldShade))
  }
 })
}

function grandHall(baseY){
 const w=78,d=64,lowerH=9.0,drumH=5.0
 // Lower colonnade volume
 box(0,baseY,0,w,lowerH,d,redDark,'solid',.88)
 box(0,baseY,0,w+1.4,1.5,d+1.4,marbleTrim,'solid',.93)
 // Tall bronze-framed glazing bays and palace red piers
 for(const fs of [-1,1]){
  const z=fs*(d/2+.12)
  for(let i=-4;i<=4;i++){
   box(i*7.6,baseY+1.6,z,1.35,lowerH-2.4,.55,redWall,'solid',.92)
   if(i<4)box(i*7.6+3.8,baseY+1.8,z-.18*fs,5.9,lowerH-2.8,.22,glass,'glass',.95)
  }
 }
 // Lower overhanging golden eave
 box(0,baseY+lowerH-.1,0,w+6.4,1.35,d+5.8,eaveGold,'solid',.9)
 box(0,baseY+lowerH+1.25,0,w+4.4,1.15,d+4.0,goldShade,'solid',.9)
 // Upper red drum / clerestory
 const uw=64,ud=46,uy=baseY+lowerH+2.4
 box(0,uy,0,uw,drumH,ud,redWall,'solid',.9)
 for(const fs of [-1,1]){
  const z=fs*(ud/2+.12)
  for(let i=-3;i<=3;i++){
   box(i*8.2,uy+1.0,z,5.4,drumH-2.0,.2,glass,'glass',.95)
  }
 }
 box(0,uy+drumH-.6,0,uw+4.4,1.0,ud+4.4,eaveGold,'solid',.92)
 // Iconic gently curved sweeping golden glazed upper roof (segmented ridge bow)
 const roofBase=uy+drumH+.2
 const segs=12,spanW=uw+8.8,spanD=ud+10.0,step=spanW/segs
 for(let i=0;i<segs;i++){
  const t0=i/segs-.5,t1=(i+1)/segs-.5
  const x0=t0*spanW,x1=t1*spanW
  // Graceful dipped saddle curve: ~1.9m lower at centre, lifted towards gables
  const sag=t=>1.9*(1-4*t*t)
  const r0=roofBase+7.2-sag(t0),r1=roofBase+7.2-sag(t1)
  const e0=roofBase-.1-.55*(1-4*t0*t0),e1=roofBase-.1-.55*(1-4*t1*t1)
  const hd=spanD/2
  face([[x0,e0,hd],[x1,e1,hd],[x1,r1,0],[x0,r0,0]],goldMain,'solid',undefined,[0,.82,.57])
  face([[x1,e1,-hd],[x0,e0,-hd],[x0,r0,0],[x1,r1,0]],goldShade,'solid',undefined,[0,.82,-.57])
  // Under-eave fascia strip
  box((x0+x1)/2,(e0+e1)/2-.45,0,step+.05,.55,spanD+.4,eaveGold,'solid',.9)
  // Subtle glazed-tile standing seam rib
  box(x0,(e0+r0)/2,0,.32,.28,spanD+.2,goldRidge,'solid',.94)
  // Sweeping ridge beam
  const ry=(r0+r1)/2
  box((x0+x1)/2,ry-.22,0,step+.15,.65,1.05,goldRidge,'solid',.96)
 }
 // East & West triangular sweeping gable ends
 for(const s of [-1,1]){
  const x=s*spanW/2,hd=spanD/2
  face([[x,roofBase-.1,hd*s],[x,roofBase-.1,-hd*s],[x,roofBase+7.2,0]],goldShade,'solid',undefined,[s,0,0])
 }
}

function northA(){
 const c=tdCleanPoint([387.5,191.5])
 at(...c,MAP_EAST_ANGLE,()=>{
  box(0,0,0,45,15.0,104,whiteHall,'solid',.9)
  box(0,15.0,0,46,.7,105,'d9d4c9','solid',.94)
  for(const y of [3.5,7.2,11.0]){
   box(0,y,0,45.5,1.5,104.5,'3e5462','glass',.94)
  }
  // Rooftop mechanical penthouse
  box(-4,15.6,-12,18,2.6,28,'cfc9be','solid',.9)
 })
 const lWing=tdCleanPoint([399.5,206.5])
 at(...lWing,MAP_EAST_ANGLE,()=>{
  box(0,0,0,34,11.0,62,'e5e1d8','solid',.9)
  box(0,11.0,0,35,.6,63,'d4cfc4','solid',.94)
  for(const y of [3.2,6.8])box(0,y,0,34.4,1.5,62.4,'3e5462','glass',.94)
 })
}

function northB(){
 // Angled dark charcoal-slate Chinese pitched-roof courtyard cluster
 const bars=[
  [412,179,54,18,-.58],
  [428,176,56,18,.34],
  [423,190,62,17,-.36],
 ]
 for(const [u,v,w,d,ang] of bars){
  const p=tdCleanPoint([u,v])
  at(...p,MAP_EAST_ANGLE+ang,()=>{
   box(0,0,0,w,6.8,d,'d8d2c6','solid',.88)
   box(0,2.1,0,w+.3,2.2,d+.3,'394b56','glass',.92)
   pitchedBar(w+2.0,d+2.2,6.7,3.4,slateRoof,slateDark,'62676c')
  })
 }
}

function northC(){
 // Crisp white square hollow-ring ('回'-shaped) courtyard building
 const c=tdCleanPoint([385.5,237])
 at(...c,MAP_EAST_ANGLE,()=>{
  const w=58,d=60,th=12.5,h=12.5
  slab(0,.08,0,w-th*1.8,d-th*1.8,courtStone,'solid')
  for(const s of [-1,1]){
   box(0,0,s*(d/2-th/2),w,h,th,'eeece5','solid',.9)
   box(0,h,s*(d/2-th/2),w+.5,.6,th+.5,'d8d3c8','solid',.94)
   for(const y of [3.1,7.0])box(0,y,s*(d/2-th/2),w+.3,1.6,th+.3,'415765','glass',.94)
  }
  for(const s of [-1,1]){
   box(s*(w/2-th/2),0,0,th,h,d-th*2+.4,'eeece5','solid',.9)
   box(s*(w/2-th/2),h,0,th+.5,.6,d-th*2+.4,'d8d3c8','solid',.94)
   for(const y of [3.1,7.0])box(s*(w/2-th/2),y,0,th+.3,1.6,d-th*2+.2,'415765','glass',.94)
  }
 })
}

function northEast(){
 const c=tdCleanPoint([624.5,189.5])
 at(...c,MAP_EAST_ANGLE,()=>{
  // West blue-roofed steel bay & modular parallel light-grey utility halls
  box(-46,0,-20,38,11.5,58,'dfe3e6','solid',.9)
  pitchedBar(39,59,11.4,2.8,steelBlue,'46688f','6d91ba')
  for(let r=0;r<4;r++){
   const z=-40+r*18
   box(14,0,z,58,10.5,12,'e1e4e6','solid',.9)
   box(14,10.5,z,59,.55,13,r===0?steelBlue:'cfd5d9','solid',.94)
   box(14,3.8,z,58.3,1.8,12.3,'455967','glass',.94)
  }
  // Southern courtyard block
  box(4,0,34,116,11.5,24,'d8dcde','solid',.9)
  box(4,11.5,34,117,.6,25,'c6cbd0','solid',.94)
  for(const y of [3.2,7.2])box(4,y,34,116.4,1.6,24.4,'445866','glass',.94)
 })
}

export function palaceNorth(){
 section('Region · palace-north')
 const center=tdCleanPoint([502.5,201.5])
 at(...center,MAP_EAST_ANGLE,()=>{
  // Raised pale marble ceremonial plinth terrace
  const pw=282,pd=74,plinthH=2.0
  box(0,-.15,0,pw,plinthH+.15,pd,marble,'solid',.92)
  // Stone parapet curb around plinth edge
  for(const s of [-1,1]){
   box(0,plinthH,s*(pd/2-.5),pw,.45,.9,marbleTrim,'solid',.94)
   // Broad north & south ceremonial staircases
   for(let st=0;st<5;st++){
    box(0,st*.4,s*(pd/2+2.5+st*1.1),44,.42,1.3,marbleTrim,'solid',.92)
   }
  }
  goldenWing(-88,0,94,58,12,plinthH,9.4,5.4)
  grandHall(plinthH)
  goldenWing(88,0,94,58,12,plinthH,9.4,5.4)
 })
 // Southwest bright-white gallery annex + linking wing
 const swAnnex=tdCleanPoint([452,217.5])
 at(...swAnnex,MAP_EAST_ANGLE,()=>{
  box(0,0,0,52,13.0,44,whiteHall,'solid',.9)
  box(0,13.0,0,53,.65,45,'d6d1c6','solid',.94)
  for(const y of [3.2,7.6])box(0,y,0,52.4,1.7,44.4,'3e5462','glass',.94)
 })
 const swLink=tdCleanPoint([470,213.5])
 at(...swLink,MAP_EAST_ANGLE,()=>{
  box(0,0,0,46,10.5,22,'e9e6de','solid',.9)
  box(0,10.5,0,47,.55,23,'d5d0c5','solid',.94)
 })
 // East entry pavilion
 const eastPav=tdCleanPoint([552,202])
 at(...eastPav,MAP_EAST_ANGLE,()=>{
  box(0,0,0,22,9.5,38,'e5e1d8','solid',.9)
  pitchedBar(23.5,39.5,9.5,2.6,'6a90a2','567787','89aab9')
 })
 // North ceremonial axial forecourt & linear reflecting pool (leading to riverside road)
 const axis=tdCleanPoint([502.5,170])
 at(...axis,MAP_EAST_ANGLE,()=>{
  slab(0,.04,0,34,94,courtStone,'solid')
  slab(0,.085,0,14,74,'5b94a4','solid')
  for(const s of [-1,1]){
   box(s*14.5,0,0,2.8,1.15,82,'6f8959','solid',.9)
  }
 })
 section('Region · north-a')
 northA()
 section('Region · north-b')
 northB()
 section('Region · north-c')
 northC()
 section('Region · north-east')
 northEast()
 // Register collision outlines matching region-plan.js polygons
 for(const id of ['palace-north','north-a','north-b','north-c','north-east']){
  const f=regionFeatures.find(item=>item.id===id)
  if(f)outlineBlock(f.polygon,f.height,0,false)
 }
}
