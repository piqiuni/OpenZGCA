import {at,box,outlineBlock,poly,section,span,slab,pole,batches,face} from './geometry.js'
import {regionFeatures} from './region-plan.js'
import {palaceNorth} from './palaceNorth.js'
import terrain from './registered-ground.json' with {type:'json'}

const customNorth=new Set(['palace-north','north-a','north-b','north-c','north-east'])

function court({polygon:[a,b,,d],center,id}) {
 const tennis=id==='tennis',length=tennis?23.77:13.4,width=tennis?10.97:6.1
 const service=tennis?6.4:1.98
 at(...center,Math.atan2(d[1]-a[1],d[0]-a[0]),()=>{
  for(const x of tennis?[0]:[-10,10])at(x,0,0,()=>{
   slab(0,.044,0,length,width,'417fa3')
   for(const s of [-1,1]){
    for(const z of [width/2,width/2-(tennis?1.37:.46)])slab(0,.052,s*z,length,.09,'fffaf0')
    for(const u of [length/2,service])slab(s*u,.054,0,.09,width,'fffaf0')
    pole(0,.05,s*(width/2+.3),.07,tennis?1.05:1.55,'35434c')
   }
   slab(0,.055,0,service*2,.09,'fffaf0')
   box(0,tennis?1.08:1.58,0,.05,.06,width+.6,'fffaf0')
  })
 })
}
export function regionModel(raw=false){
 for(const item of regionFeatures){
  const {polygon,height,color,id}=item
  if(customNorth.has(id))continue
  section('Region · '+id)
  if(height){
   poly(polygon,height,color,'roof',height+.1)
   outlineBlock(polygon,height)
   polygon.forEach((p,i)=>span(p,polygon.at(i-1),w=>{
    box(0,height,0,w,.36,.35,'e6dbce')
    for(let y=2;y<height-2;y+=4)box(0,y,0,w-.5,1.43,.15,'596e77')
   }))
  }else if(id==='tennis'||id==='badminton'){
   poly(polygon,.025,color)
   court(item)
  }
 }
 if(raw)return
 palaceNorth()
 // Replace source ribbons after generating the kerbs and markings.
 for(const [key,b] of batches)if(b.k==='road'&&!key.startsWith('Detail roads')&&!key.startsWith('Palace roads')&&!key.startsWith('Outer roads'))batches.delete(key)
 for(const [kind,color,y,points] of terrain){
  section('Region · '+kind)
  for(let i=0;i<points.length;i+=6){
   const tri=[i,i+2,i+4].map(j=>[points[j],y,points[j+1]])
   face(tri,color,kind==='road'?'road':'solid',tri.flatMap(([x,,z])=>[x/7,-z/7]),[0,1,0])
  }
 }
}
