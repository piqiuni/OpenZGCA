import massing from './region-massing.json' with {type:'json'}
import {detailDistrict} from './detailDistrict.js'
import {palaceNorth} from './palaceNorth.js'
import {surround} from './surround.js'
import {at,section,box,pole,face,slab,rnd,tint,PI,flatTris} from './geometry.js'
import {loadGroundDeferred} from './ground-deferred.js'

function skyline(){
 for(let j=0;j<3;j++){
  let D=3200+j*220
  const point=i=>{
   let a=i*.008
   return [Math.cos(a)*D,5+(Math.cos(a+1.41)*.45+.6)*(34+11*j+11*Math.sin(a*14+j*41)+6*Math.cos(a*39+j)+rnd()*4.5+Math.sin(a*5)*15),Math.sin(a)*D]
  }
  let p=point(0)
  for(let i=1;i<788;i++){
   let q=point(i)
   face([[p[0],-12,p[2]],[q[0],-12,q[2]],q,p],['7495a2','7092a6','6483a1'][j],'hill',undefined,[0,.68,.4])
   p=q
  }
 }
}

function outerMassing(){
 section('Outer extension')
 const {palette,blocks,trees}=massing
 for(const [cx,cz,w,d,h,deg,cIdx] of blocks){
  const col=palette[cIdx]||palette[0]
  at(cx,cz,deg*PI/180,()=>{
   box(0,-.078,0,w,h,d,col,'outerContext',.92)
   slab(0,h-.068,0,w-.4,d-.4,tint(col,.92),'outerContext')
  })
 }
 for(const [tx,tz,h] of trees){
  pole(tx,0,tz,Math.max(.35,h*.04),h*.35,'6b5a49',5,Math.max(.22,h*.028),'outerContext')
  pole(tx,h*.26,tz,h*.36,h*.44,'759160',6,h*.16,'outerContext')
  pole(tx,h*.6,tz,h*.24,h*.38,'829d6b',6,h*.04,'outerContext')
 }
}

function deferredGround(){
 for(const [kind,color,y,points] of loadGroundDeferred()){
  section('Region · '+kind)
  flatTris(points,y,color,kind==='road'?'road':'solid',7)
 }
}

export function deferredDistrictSteps(vehicle){
 return [
  deferredGround,
  skyline,
  // outerMassing() is replaced by Stage 224 Surround_Aligned (1,360 satellite/OSM aligned buildings)
  palaceNorth,
  () => { section('District'); surround() },
  () => detailDistrict(vehicle),
 ]
}
