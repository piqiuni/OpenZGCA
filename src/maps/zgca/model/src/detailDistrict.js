import {at,block,box,face,outlineBlock,pole,poly,section,slab,span,tint,PI} from './geometry.js'
import {MAP_EAST_ANGLE,tdDetailPoint} from './region-plan.js'
import {lamp,tree} from './garden.js'
import buildingsData from './detail-buildings.json' with {type:'json'}
import roadsData from './detail-roads.json' with {type:'json'}
import prunedData from './surround-pruned.json' with {type:'json'}

const PRUNED_DETAIL_XZ = prunedData.prunedDetailXZ || []
function isPrunedByAligned(x, z) {
 for (let i = 0; i < PRUNED_DETAIL_XZ.length; i++) {
  const b = PRUNED_DETAIL_XZ[i]
  if (x >= b[0] - 1.5 && x <= b[2] + 1.5 && z >= b[1] - 1.5 && z <= b[3] + 1.5) return true
 }
 return false
}

const schoolOrange='d37249'
const schoolTrim='c4643f'
const creamBand='ece5d8'
const schoolGlass='3c5160'
const turfGreen='5c9670'
const trackRed='c76b4f'
const alphaWhite='ecebe6'
const alphaTrim='dcdad2'
const alphaGlass='465c6b'
const redRoof='b35c44'
const redRoofDark='a34e38'
const villaWall='e2d9c9'
const slabRoof='595e60'
const slabWall='dad5cc'
const instRoof='e3ded3'
const instWall='d6d0c4'
const walkPale='ddd7ca'
const poolWater='6a9ca5'
const chalk='eeece4'

function pitchedRoof(w,d,y,h,cFront,cBack,ridge){
 const hw=w/2,hd=d/2,top=y+h
 face([[-hw,y,hd],[hw,y,hd],[hw,top,0],[-hw,top,0]],cFront,'solid',undefined,[0,.84,.54])
 face([[hw,y,-hd],[-hw,y,-hd],[-hw,top,0],[hw,top,0]],cBack,'solid',undefined,[0,.84,-.54])
 face([[hw,y,hd],[hw,y,-hd],[hw,top,0]],cBack,'solid',undefined,[1,0,0])
 face([[-hw,y,-hd],[-hw,y,hd],[-hw,top,0]],cBack,'solid',undefined,[-1,0,0])
 box(0,top-.12,0,w+.2,.3,.45,ridge,'solid',.94)
}

function copse(cx,cz,h,col='769360'){
 pole(cx,0,cz,Math.max(.35,h*.04),h*.35,'6b5a49',6,Math.max(.22,h*.028),'outerContext')
 pole(cx,h*.28,cz,h*.36,h*.42,tint(col,.94),7,h*.18,'outerContext')
 pole(cx,h*.6,cz,h*.25,h*.38,tint(col,1.06),7,h*.04,'outerContext')
}

function sportsTrack(u,v,w,d,rad){
 at(...tdDetailPoint([u,v]),MAP_EAST_ANGLE+rad,()=>{
  slab(0,.02,0,w,d,trackRed,'solid')
  slab(0,.035,0,w*.68,d*.76,turfGreen,'solid')
  slab(0,.045,0,w*.64,.25,chalk,'solid')
  for(const s of [-1,1]){
   slab(0,.045,s*d*.36,w*.64,.22,chalk,'solid')
   slab(s*w*.32,.045,0,.22,d*.72,chalk,'solid')
  }
 })
}

function drawSchoolRect(w,d,h){
 box(0,0,0,w,h,d,schoolOrange,'solid',.9)
 box(0,h,0,w+.6,.65,d+.6,schoolTrim,'solid',.94)
 for(let y=3.2;y<h-2.0;y+=3.6){
  box(0,y,0,w+.32,1.6,d+.32,schoolGlass,'glass',.94)
  box(0,y-.42,0,w+.4,.38,d+.4,creamBand,'solid',.94)
 }
}

function drawAlphaRing(w,d,h){
 const th=Math.max(8,Math.min(w,d)*.25)
 slab(0,.05,0,Math.max(1,w-th*1.8),Math.max(1,d-th*1.8),'dcd8ce','solid')
 for(const s of [-1,1]){
  box(0,0,s*(d/2-th/2),w,h,th,alphaWhite,'solid',.9)
  box(0,h,s*(d/2-th/2),w+.45,.6,th+.45,alphaTrim,'solid',.94)
  for(let y=3.8;y<h-2.2;y+=4.2)box(0,y,s*(d/2-th/2),w+.28,1.75,th+.28,alphaGlass,'glass',.94)
 }
 const innerD=Math.max(1,d-th*2+.3)
 for(const s of [-1,1]){
  box(s*(w/2-th/2),0,0,th,h,innerD,alphaWhite,'solid',.9)
  box(s*(w/2-th/2),h,0,th+.45,.6,innerD,alphaTrim,'solid',.94)
  for(let y=3.8;y<h-2.2;y+=4.2)box(s*(w/2-th/2),y,0,th+.28,1.75,Math.max(1,d-th*2+.1),alphaGlass,'glass',.94)
 }
}

function drawAlphaSolid(w,d,h){
 box(0,0,0,w,h,d,alphaWhite,'solid',.9)
 box(0,h,0,w+.5,.65,d+.5,alphaTrim,'solid',.94)
 for(let y=3.8;y<h-2.2;y+=4.2)box(0,y,0,w+.3,1.8,d+.3,alphaGlass,'glass',.94)
 box(0,h+.6,0,w*.48,1.8,d*.42,'d5d2ca','solid',.92)
}

function drawVilla(w,d,h){
 box(0,0,0,w,h,d,villaWall,'solid',.88)
 for(let y=2.8;y<h-2.5;y+=3.3)box(0,y,0,w+.24,1.3,d+.24,'485861','glass',.92)
 pitchedRoof(w+1.0,d+1.2,h-.1,Math.min(3.4,Math.max(2.1,Math.min(w,d)*.21)),redRoof,redRoofDark,'8e4332')
}

function drawDarkSlab(w,d,h){
 box(0,0,0,w,h,d,slabWall,'solid',.88)
 box(0,h,0,w+.45,.68,d+.45,slabRoof,'solid',.92)
 const step=h>24?3.6:3.3
 for(let y=3.2;y<h-2.4;y+=step)box(0,y,0,w+.24,1.45,d+.24,'44525a','glass',.92)
 if(w>=22&&d>=10){
  const pw=Math.min(7.5,w*.18),pd=Math.min(5.2,d*.38)
  for(const s of (w>=46?[-1,1]:[0])){
   box(s*w*.26,h+.68,0,pw,1.9,pd,'8d9194','solid',.92)
  }
 }
}

function drawInstHall(w,d,h){
 box(0,0,0,w,h,d,instWall,'solid',.9)
 box(0,h,0,w+.55,.65,d+.55,instRoof,'solid',.94)
 for(let y=3.4;y<h-2.2;y+=4.0)box(0,y,0,w+.28,1.6,d+.28,'465864','glass',.94)
 if(w>=28&&d>=14){
  box(0,h+.65,0,w*.34,2.1,d*.36,'cdc8bd','solid',.92)
 }
}

function drawPolyBuilding(pts,h,style){
 const isSchool=style==='school'
 const wallCol=isSchool?schoolOrange:instWall
 const trimCol=isSchool?schoolTrim:instRoof
 const bandCol=isSchool?creamBand:'ebe6dc'
 const glassCol=isSchool?schoolGlass:'465864'
 const n=pts.length
 poly(pts,h,trimCol,'solid',h+.05,8)
 for(let i=0;i<n;i++){
  const a=pts[i],b=pts[(i+1)%n]
  const len=Math.hypot(b[0]-a[0],b[1]-a[1])
  if(len<.4)continue
  span(a,b,w=>{
   box(0,0,0,w,h,.5,wallCol,'solid',.89)
   box(0,h,0,w+.2,.6,.75,trimCol,'solid',.94)
   if(w>=5){
    const step=isSchool?3.6:4.0
    for(let y=3.2;y<h-2.0;y+=step){
     box(0,y,0,w-.4,1.55,.72,glassCol,'glass',.94)
     if(isSchool)box(0,y-.4,0,w-.1,.36,.78,bandCol,'solid',.94)
    }
   }
  })
 }
 outlineBlock(pts,h,0,false)
}

function sportsAndParks(){
 const rad=-.29
 at(...tdDetailPoint([412,1048]),MAP_EAST_ANGLE+rad,()=>{
  slab(0,.025,0,58,52,turfGreen,'solid')
  slab(0,.04,0,54,.24,chalk,'solid')
  for(const s of [-1,1])slab(s*27,.04,0,.24,48,chalk,'solid')
 })
 sportsTrack(438,1112,92,44,rad)
 sportsTrack(1476,322,64,114,-.33)
 at(...tdDetailPoint([1414,336]),MAP_EAST_ANGLE-.33,()=>{
  for(const ox of [-11,11])for(const oz of [-14,14]){
   slab(ox,.02,oz,16,24,'558894','solid')
   slab(ox,.03,oz,14,22,'c67456','solid')
  }
 })
 sportsTrack(1494,918,56,112,-.33)
 const pc=tdDetailPoint([382,812])
 at(...pc,MAP_EAST_ANGLE-.12,()=>{
  poly([[-52,-68],[46,-74],[58,64],[-44,72]],.01,'d2c4a6','outerContext')
  poly([[-28,-36],[24,-38],[30,30],[-24,36]],.025,poolWater,'outerContext')
 })
 for(const pathPts of roadsData.parkPaths){
  for(let i=1;i<pathPts.length;i++){
   const a=pathPts[i-1],b=pathPts[i]
   const len=Math.hypot(b[0]-a[0],b[1]-a[1])
   if(len<.8)continue
   span(a,b,w=>slab(0,.016,0,w+1.4,3.1,walkPale,'outerContext'))
  }
 }
 const trees=[
  [705,120,12],[738,96,14],[768,145,13],[852,115,15],[888,158,12],[722,195,14],
  [742,272,13],[776,315,12],[855,310,13],[895,268,14],[918,195,13],[835,192,11],
  [788,248,12],[408,116,9],[486,118,10],[568,116,9],[636,118,11],
  [1065,120,11],[1145,140,12],[1245,95,11],[1315,180,12],[1395,145,11],[1465,205,12],
 ]
 for(const [u,v,h] of trees){
  const [x,z]=tdDetailPoint([u,v])
  copse(x,z,h)
 }
}

export function detailBuildings(contains){
 section('Detail district')
 const {styles,rects,polys}=buildingsData
 for(const [cx,cz,w,d,h,deg,sIdx] of rects){
  if(contains&&!contains(cx,cz))continue
  if(isPrunedByAligned(cx,cz))continue
  const style=styles[sIdx]||'inst'
  at(cx,cz,deg*PI/180,()=>{
   if(style==='school')drawSchoolRect(w,d,h)
   else if(style==='alpha_ring')drawAlphaRing(w,d,h)
   else if(style==='alpha_solid')drawAlphaSolid(w,d,h)
   else if(style==='villa')drawVilla(w,d,h)
   else if(style==='dark_slab')drawDarkSlab(w,d,h)
   else drawInstHall(w,d,h)
   block(0,0,w+.6,d+.6,h,0,false)
  })
 }
 for(const {s,h,p} of polys){
  if(!p||p.length<3)continue
  if(contains&&!p.every(([x,z])=>contains(x,z)))continue
  let px=0,pz=0
  for(const [x,z] of p){px+=x;pz+=z}
  if(isPrunedByAligned(px/p.length,pz/p.length))continue
  drawPolyBuilding(p,h,styles[s]||'inst')
 }
}

// Render triangulated polygon faces oriented with +Y upward normals (matching region.js).
function triMesh(flat,y,color,kind,tile=8){
 for(let i=0;i<flat.length;i+=6){
  const x0=flat[i],z0=flat[i+1],x1=flat[i+2],z1=flat[i+3],x2=flat[i+4],z2=flat[i+5]
  face([[x0,y,z0],[x1,y,z1],[x2,y,z2]],color,kind,[x0/tile,-z0/tile,x1/tile,-z1/tile,x2/tile,-z2/tile],[0,1,0])
 }
}

function drawQuadFlat(x0,z0,x1,z1,y,color,kind='solid'){
 const tx=x1-x0,tz=z1-z0,len=Math.hypot(tx,tz)
 if(len<.1)return
 const w=len
 at((x0+x1)/2,(z0+z1)/2,Math.atan2(tz,tx),()=>slab(0,y,0,w,.18,color,kind))
}

function drawKerbs(kerbs){
 const roadY=.076,paveY=.036,topY=.193
 for(const ring of kerbs){
  for(let i=1;i<ring.length;i++){
   const [ax,az]=ring[i-1],[bx,bz]=ring[i]
   const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
   if(len<.35)continue
   // Outward normal (-dz/len, dx/len) points away from asphalt (oriented by Python baker).
   const nx=-dz/len,nz=dx/len
   const mx=(ax+bx)/2,mz=(az+bz)/2
   at(mx,mz,Math.atan2(dz,dx),()=>{
    // Stone kerb wall & cap shifted slightly outward so cap never covers asphalt markings
    box(0,paveY,.1,len+.04,topY-paveY,.2,'c0bcb6','solid',.94)
    // White painted shoulder edge line strictly inside asphalt
    slab(0,roadY+.009,-.44,len,.11,'eeeae1','line')
   })
   // Keep unused reference silenced without changing geometry
   void nx;void nz
  }
 }
}

function drawDashedCenter(pts,y,dashLen,gapLen,width,color){
 const period=dashLen+gapLen
 for(let i=1;i<pts.length;i++){
  const [ax,az]=pts[i-1],[bx,bz]=pts[i]
  const dx=bx-ax,dz=bz-az,segL=Math.hypot(dx,dz)
  if(segL<dashLen*.6)continue
  const ang=Math.atan2(dz,dx),ux=dx/segL,uz=dz/segL
  for(let t=.5;t+dashLen*.5<segL;t+=period){
   const d=Math.min(dashLen,segL-t)
   const cx=ax+ux*(t+d/2),cz=az+uz*(t+d/2)
   at(cx,cz,ang,()=>slab(0,y,0,d,width,color,'line'))
  }
 }
}

function drawCenterLines(runs){
 const y=.076
 for(const {w,p} of runs){
  if(!p||p.length<2)continue
  const lanes=w>=22?3:w>=14?2:1
  for(let i=1;i<p.length;i++){
   const [ax,az]=p[i-1],[bx,bz]=p[i]
   const dx=bx-ax,dz=bz-az,len=Math.hypot(dx,dz)
   if(len<.6)continue
   const ang=Math.atan2(dz,dx)
   at((ax+bx)/2,(az+bz)/2,ang,()=>{
    if(w>=20){
     slab(0,y+.078,0,len,.68,'828c65','lawn')
     for(const s of [-1,1])box(0,y,s*.398,len,.105,.116,'c3bdaf','solid',.92)
    }else{
     for(const s of [-1,1])slab(0,y+.009,s*.12,len,.09,'dcb053','line')
    }
   })
  }
  if(lanes>1){
   for(const s of [-1,1])for(let j=1;j<lanes;j++){
    const offset=s*(w/2)*(j/lanes)
    const offPts=[]
    for(let i=0;i<p.length;i++){
     const prev=p[Math.max(0,i-1)],next=p[Math.min(p.length-1,i+1)]
     const tx=next[0]-prev[0],tz=next[1]-prev[1],tl=Math.hypot(tx,tz)||1
     offPts.push([p[i][0]+(-tz/tl)*offset,p[i][1]+(tx/tl)*offset])
    }
    drawDashedCenter(offPts,y+.009,2.6,3.8,.11,'eeeae1')
   }
  }else if(w<20){
   // Single-lane minor detail roads already have double yellow only when wider than 9.2m
   void drawQuadFlat
  }
 }
}

function drawCrosswalks(crosswalks){
 const y=.076+.01
 for(const [cx,cz,ang,w] of crosswalks){
  const count=Math.max(3,Math.floor((w-.5)/.95))
  at(cx,cz,ang,()=>{
   for(let i=0;i<count;i++)slab(0,y,(i-(count-1)*.5)*.95,3.4,.42,'e5e4dd','line')
  })
 }
}

function drawUnionedRoads(){
 // Keep section names 'Detail roads' / 'Outer roads' so region.js preserves them!
 section('Detail roads')
 triMesh(roadsData.sidewalkDetail,.036,'dedbd5','pave',8)
 triMesh(roadsData.asphaltDetail,.076,'aaa9a9','road',8)
 drawKerbs(roadsData.kerbs)
 drawCenterLines(roadsData.centerLines)
 drawCrosswalks(roadsData.crosswalks)

 for(const [x,z,yaw] of roadsData.lamps){
  at(x,z,yaw,()=>lamp(0,0,.04,7.4))
 }
 for(const [x,z,scale] of roadsData.trees){
  at(x,z,0,()=>{
   slab(0,.056,0,1.25,1.2,'595549')
   tree(0,0,6.2*scale,.05,0,0)
  })
 }

 section('Outer roads')
 triMesh(roadsData.sidewalkOuter,.032,'dedbd5','pave',12)
 triMesh(roadsData.asphaltOuter,.068,'aaa9a9','road',12)
 for(const pts of roadsData.outerLines){
  drawDashedCenter(pts,.076,4.2,5.8,.14,'e5e4dd')
 }
}

export function detailDistrict(){
 detailBuildings()
 sportsAndParks()
 drawUnionedRoads()
}
