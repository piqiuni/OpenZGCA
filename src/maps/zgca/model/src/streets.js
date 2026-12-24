import {avenues,atRoad,onRoad,opening,nodes} from './streetGrid.js'
import {at,face,slab,poly,section,PI,paths,obstacles,viewerLite} from './geometry.js'
import {lamp,tree} from './garden.js'
import {canalAxis,regionFeatures} from './region-plan.js'

const banks=regionFeatures.filter(f=>f.water).map(f=>f.polygon)
function inside(o,x,z){
 let dx=x-o.x,dz=z-o.z
 return Math.abs(dx*o.c+dz*o.s)<o.w+2.25&&Math.abs(dz*o.c-dx*o.s)<o.d+2.25
}
function indexGrid(grid,items,size){
 for(const o of items){
  const hx=Math.abs(o.c)*o.w+Math.abs(o.s)*o.d+2.25
  const hz=Math.abs(o.s)*o.w+Math.abs(o.c)*o.d+2.25
  const x0=Math.floor((o.x-hx)/size),x1=Math.floor((o.x+hx)/size)
  const z0=Math.floor((o.z-hz)/size),z1=Math.floor((o.z+hz)/size)
  for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){
   const key=x+','+z
   let cell=grid.get(key)
   if(!cell)grid.set(key,cell=[])
   cell.push(o)
  }
 }
}
function besideWater(x,z){
 for(const bank of banks){
  let inside=false
  for(const [i,[u,v]] of bank.entries()){
   const [a,b]=bank.at(i-1)
   if((v>z)!==(b>z)&&x<u+(a-u)*(z-v)/(b-v))inside=!inside
  }
  if(inside)return true
 }
 return canalAxis.some(([u,v],i)=>{
  if(!i)return false
  const [a,b]=canalAxis[i-1],dx=u-a,dz=v-b
  const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)))
  return Math.hypot(x-a-dx*t,z-b-dz*t)<10
 })
}

const sides=[-1,1],tracks=[0,...sides]

function roadHit(list,x,z,buffer=0,skip=-1){
 for(const {rows,width,id} of list){
  if(skip===id)continue
  const w=width/2+buffer
  for(const {a,c,s,l} of rows){
   const u=x-a[0],v=z-a[1],d=u*c+v*s
   if(d>=-buffer&&d<=l+buffer&&Math.abs(v*c-u*s)<w)return true
  }
 }
 return false
}
function isNode(nodeList,p){
 if(nodeList.includes(p))return true
 const [x,z]=p
 return nodeList.some(([u,v])=>Math.hypot(u-x,v-z)<1.2)
}
function isOpening(nodeList,x,z,extra=0,isExtra=false){
 if(isExtra){
  return nodeList.some(([u,v])=>Math.hypot(u-x,v-z)<11+extra)
 }
 return opening(x,z,extra)
}
// Each arm has one crossing. Check the full width, including both landings,
// before placing the stop bar, median nose and break in the kerb.
function crossings(run,allRuns,nodeList,isExtra=false){
 const result=[]
 const hitOther=(x,z,b)=>isExtra?roadHit(allRuns,x,z,b,run.id):onRoad(x,z,b,run.id)
 for(const row of run.rows)for(const dir of sides){
  const node=dir>0?row.a:row.b
  if(!isNode(nodeList,node))continue
  const start=dir>0?row.from:row.from+row.l
  for(let d=isExtra?12:19.6;d<row.l-3.2;d+=isExtra?.5:.25){
   const t=start+dir*d
   let free=true
   for(let i=-6;i<=6;i++){
    const [x,z]=atRoad(run,t,i*run.width/12)
    if(isOpening(nodeList,x,z,isExtra?1.5:2.5,isExtra)||hitOther(x,z,isExtra?1.8:3)){free=false;break}
   }
   if(!free)continue
   const end=t+dir*3.8
   result.push({row,node,t,dir,lo:Math.min(start,end),hi:Math.max(start,end)})
   break
  }
 }
 return result
}

function markings(run,{row,node,t,dir},lanes,y,allRuns=avenues){
 const h=run.width/2
 const [x,z,a]=atRoad(run,t)
 at(x,z,a+(dir>0?0:PI),()=>{
  const count=Math.floor((run.width-.5)/.9)
  for(let i=0;i<count;i++)slab(0,y,(i-(count-1)*.5)*.9,4.12,.413,'e5e4dd','line')
  const inner=run.width>=20?.69:.35,outer=h-.67
  slab(3,y,-(inner+outer)/2,.24,outer-inner,'ebebe7','line')
 })
 // In an incoming driver's frame +X is forward and +Z is right.
 const u=-dir*row.c,v=-dir*row.s,turns=new Set()
 for(const other of allRuns)for(const r of other.rows){
  if(r===row)continue
  const sameA=r.a===node||Math.hypot(r.a[0]-node[0],r.a[1]-node[1])<1.2
  const sameB=r.b===node||Math.hypot(r.b[0]-node[0],r.b[1]-node[1])<1.2
  const s=sameA?1:sameB?-1:0
  if(!s)continue
  turns.add(s*(u*r.c+v*r.s)>.82?0:Math.sign(s*(u*r.s-v*r.c)))
 }
 for(let j=0;j<lanes;j++){
  const left=turns.has(-1)&&(j===0||turns.size===1)
  const right=turns.has(1)&&(j===lanes-1||turns.size===1)
  const ahead=turns.has(0)&&(!left&&!right||lanes===1||turns.size>lanes&&right)
  const flank=(s,bend)=>[[-2.13,.1*s],...(bend?[
   [-.22,.1*s],[.17,.46*s],[.17,.59*s],[-.15,.48*s],[.27,1.27*s],
   [.69,.48*s],[.37,.59*s],[.37,.36*s],[.09,.1*s]
  ]:[])]
  const tip=ahead?[[.81,.1],[.65,.47],[2.08,0],[.65,-.47],[.81,-.1]]:
   [[.16,.1*(Number(left)-Number(right))]]
  const [X,Z,r]=atRoad(run,t+dir*8,-dir*h*(j+.5)/lanes)
  at(X,Z,r+(dir>0?PI:0),()=>{
   poly([...flank(1,right),...tip,...flank(-1,left).reverse()],y,'e9e7e0','line')
  })
 }
}

// The shared mitres are the exact edges of the asphalt and paving. All
// smaller strips use the same cross sections and continuous metre-based UVs.
function station(t,x,z,nx,nz){
 return {t,nx,nz,point:(r,y)=>[x+r*nx,y,z+r*nz]}
}
function band(a,b,l,r,y,color,kind='solid',tile=8){
 if(l>r)[l,r]=[r,l]
 const q=[a.point(r,y),b.point(r,y),b.point(l,y),a.point(l,y)]
 face(q,color,kind,[a.t,r,b.t,r,b.t,l,a.t,l].map(k=>k/tile),[0,1,0])
 return q
}
function wall(a,b,bottom,color){
 face([[a[0],bottom,a[2]],[b[0],bottom,b[2]],b,a],color,'solid',undefined,null,[.7,.7,1,1])
}

// A raised median with two stone edges. Close the ends at every opening.
function median(p,q,lo,hi,y){
 const grass=band(p,q,-.34,.34,y+.078,'828c65','lawn',3)
 if(p.t===lo)wall(grass[3],grass[0],y,'948e87')
 if(q.t===hi)wall(grass[1],grass[2],y,'948e87')
 for(const side of sides){
  const lip=band(p,q,side*.34,side*.456,y+.105,'c3bdaf')
  wall(lip[0],lip[1],side>0?y:y+.078,'948e87')
  wall(lip[2],lip[3],side<0?y:y+.078,'948e87')
  if(p.t===lo)wall(lip[3],lip[0],y,'a7a098')
  if(q.t===hi)wall(lip[1],lip[2],y,'a7a098')
 }
}

function kerb(p,q,s,lo,hi,cut,h,y,pave,step){
 const left=p.t,right=q.t
 band(p,q,s*(h-.53),s*(h-.411),y+.009,'eeeae1','line')
 band(p,q,s*(h-.36),s*(h-.013),y+.004,'767479')
 const inner=s*(h-.013),outer=s*(h+.187),top=y+.117
 const l=Math.min(inner,outer),r=Math.max(inner,outer)
 wall(p.point(r,top),q.point(r,top),pave,'948e87')
 wall(q.point(l,top),p.point(l,top),pave,'948e87')
 if(left===lo)wall(p.point(l,top),p.point(r,top),pave,'a7a098')
 if(right===hi)wall(q.point(r,top),q.point(l,top),pave,'a7a098')
 if(viewerLite){
  band(p,q,inner,outer,top,'c0bcb6')
  return
 }
 // Infill each 14 mm joint with mortar. Split even a single joint or
 // drain grille if it straddles a bend.
 function stone(start,finish,color,d=inner,e=outer,level=top){
  const u=Math.max(left,start),v=Math.min(right,finish)
  if(v-u>1e-7)band(cut(u),cut(v),d,e,level,color)
 }
 for(let j=Math.floor(left/step);j*step<right;j++){
  const start=j*step,end=(j+1)*step
  const split=end===hi?end:end-.014
  stone(start,split,j%4?'c3bfb9':'b5b1ac')
  stone(split,end,'87827d')
  if(j%10!==2)continue
  const t=(start+end)/2
  stone(t-.32,t+.32,'413e3c',s*(h-.34),s*(h-.035),y+.012)
  for(let k=-3;k<=3;k++){
   const x=t+k*.077
   stone(x-.0135,x+.0135,'777570',s*(h-.325),s*(h-.05),y+.018)
  }
 }
}

function draw(run,vehicle,blockedAt,opts={}){
 const isExtra=Boolean(opts.isExtra)
 const tier=opts.tier||'detail'
 const outer=tier==='outer'
 const allRuns=opts.allRuns||avenues
 const nodeList=opts.nodeList||nodes
 const hitOther=(x,z,b)=>isExtra?roadHit(allRuns,x,z,b,run.id):onRoad(x,z,b,run.id)
 const {width,rows,length,id}=run,h=width*.5,y=isExtra?(outer?.068:.076):.09,pave=isExtra?.036:.043
 const lanes=width>=22?3:width>=14?2:1
 const stops=outer?[]:crossings(run,allRuns,nodeList,isExtra)
 const reserved=(lo,hi)=>stops.some(c=>hi>c.lo&&lo<c.hi)
 const bayStep=isExtra?(outer?12:4.5):2.28
 const n=Math.max(1,Math.ceil(length/bayStep)),step=length/n
 // Merge consecutive bays before tessellating. A gate can interrupt one
 // kerb independently of the other. No bay may straddle a crossing.
 const spans=[],last={}
 for(let j=0;j<n;j++){
  const lo=j*step,hi=j===n-1?length:(j+1)*step,t=(lo+hi)/2
  if(reserved(lo,hi))continue
  const [x,z]=atRoad(run,t)
  if(!outer&&(isOpening(nodeList,x,z,step/2,isExtra)||hitOther(x,z,isExtra?2.2:3)))continue
  for(const s of tracks){
   if(s&&!outer){
    const [u,v]=atRoad(run,t,s*h)
    if(isOpening(nodeList,u,v,step/2,isExtra)||hitOther(u,v,isExtra?1.5:2))continue
   }
   if(last[s]?.hi===lo)last[s].hi=hi
   else spans.push(last[s]={lo,hi,s})
  }
 }
 function edge(i){
  const p=rows[Math.max(i-1,0)],q=rows[Math.min(i,rows.length-1)]
  const f=1+p.c*q.c+p.s*q.s
  const [x,z]=i===0?p.a:p.b
  if(f<.08)return station(i?p.from+p.l:0,x,z,-q.s,q.c)
  return station(i?p.from+p.l:0,x,z,-(p.s+q.s)/f,(p.c+q.c)/f)
 }
 const sw=outer?1.8:2.8
 let prev=edge(0)
 rows.forEach(({a,b,c,s:sin,from,l},i)=>{
  const next=edge(i+1),end=from+l
  const walk=band(prev,next,-h-sw,h+sw,pave,'dedbd5','pave')
  const road=band(prev,next,-h,h,y,'aaa9a9','road')
  for(const j of [0,2]){
   wall(walk[j],walk[j+1],-.08,'aba89f')
   wall(road[j],road[j+1],pave,'757476')
  }
  // A sharp corner at a junction is inside the unmarked area. Its long
  // mitre must not drag a stop line or a kerb back across the crosswalk.
  const startNormal=isNode(nodeList,a)?{nx:-sin,nz:c}:prev
  const endNormal=isNode(nodeList,b)?{nx:-sin,nz:c}:next
  function cut(t){
   if(t===from)return prev
   if(t===end)return next
   const k=(t-from)/l
   return station(t,a[0]+c*(t-from),a[1]+sin*(t-from),
    startNormal.nx*(1-k)+endNormal.nx*k,startNormal.nz*(1-k)+endNormal.nz*k)
  }
  for(const {lo,hi,s} of spans){
   const left=Math.max(from,lo),right=Math.min(end,hi)
   if(right-left<1e-7)continue
   const p=cut(left),q=cut(right)
   if(!s){
    if(width>=20)median(p,q,lo,hi,y)
    else for(const side of sides)band(p,q,side*.073,side*.163,y+.009,'dcb053','line')
    // Clip only at bends. Dashes keep their phase from the road origin.
    const dashPeriod=outer?10:6.4,dashHalf=outer?2.1:1.34
    for(let t=4+Math.ceil((left-dashPeriod+dashHalf)/dashPeriod)*dashPeriod;t-dashHalf<right;t+=dashPeriod){
     if(t-dashHalf<lo||t+dashHalf>hi)continue
     const a=Math.max(left,t-dashHalf),b=Math.min(right,t+dashHalf)
     if(b-a<1e-7)continue
     for(const side of sides)for(let j=1;j<lanes;j++){
      const d=side*h*j/lanes
      band(cut(a),cut(b),d-.057,d+.057,y+.009,'eeeae1','line')
     }
    }
    continue
   }
   kerb(p,q,s,lo,hi,cut,h,y,pave,step)
  }
  prev=next
 })
 for(const stop of stops)markings(run,stop,lanes,y+.009,allRuns)
 if(outer)return
 const propStep=isExtra?18:13.2
 for(let t=8,j=0;t<length-7;t+=propStep,j++){
  const [x,z,a]=atRoad(run,t)
  if(reserved(t-1,t+1)||isOpening(nodeList,x,z,isExtra?2.5:4,isExtra)||hitOther(x,z,isExtra?3.5:6))continue
  for(const s of sides){
   const [u,v]=atRoad(run,t,s*(h+2.15))
   if(roadHit(allRuns,u,v,1.6)||opening(u,v,isExtra?2:3)||besideWater(u,v))continue
   const blocked=blockedAt?blockedAt(u,v):obstacles.some(o=>inside(o,u,v))||paths.some(o=>inside(o,u,v))
   if(blocked)continue
   at(u,v,a+(s>0?PI:0),()=>{
    if(j%4===1)lamp(0,0,.058,7.6)
    else{
     slab(0,.073,0,1.32,1.27,'595549')
     for(let k of sides)slab(.53*k,.081,0,.21,1.22,'86847a')
     tree(0,0,6.14+Math.sin(t)*1.16,.07,0,0)
    }
   })
  }
  if(vehicle&&!isExtra&&(j+id)%8===1&&!reserved(t-9,t+9)){
   const s=j%3===1?1:-1
   const [u,v]=atRoad(run,t,s*h*(1-.5/lanes))
   vehicle(u,v,a+(s===1?0:PI),['d9d9d4','727b85','333942','f0f0ec','515d6a'][j%5])
  }
 }
}
export function streets(vehicle){
 section('District streets')
 const grid=new Map(),size=12
 indexGrid(grid,obstacles,size)
 indexGrid(grid,paths,size)
 const blockedAt=(x,z)=>{
  const cell=grid.get(Math.floor(x/size)+','+Math.floor(z/size))
  return !!cell?.some(o=>inside(o,x,z))
 }
 for(const run of avenues)draw(run,vehicle,blockedAt)
}
export function extraStreets(specs,vehicle,sectionName='Detail roads'){
 section(sectionName)
 const runs=[]
 const counts=new Map()
 for(let idx=0;idx<specs.length;idx++){
  const {width,points,tier='detail'}=specs[idx]
  if(!points||points.length<2)continue
  const clean=[points[0]]
  for(let i=1;i<points.length;i++){
   if(Math.hypot(points[i][0]-clean.at(-1)[0],points[i][1]-clean.at(-1)[1])>.8)clean.push(points[i])
  }
  if(clean.length<2)continue
  const rows=[]
  let length=0
  for(let i=1;i<clean.length;i++){
   const a=clean[i-1],b=clean[i],l=Math.hypot(b[0]-a[0],b[1]-a[1])
   rows.push({a,b,c:(b[0]-a[0])/l,s:(b[1]-a[1])/l,l,from:length})
   length+=l
  }
  if(length<4)continue
  runs.push({width,route:clean,rows,length,id:1000+idx,tier})
  for(const p of clean){
   const k=Math.round(p[0]/3)+','+Math.round(p[1]/3)
   const e=counts.get(k)||{p,n:0}
   e.n++
   counts.set(k,e)
  }
 }
 const extraNodes=[...nodes]
 for(const e of counts.values())if(e.n>=2)extraNodes.push(e.p)
 const allRuns=[...avenues,...runs]
 const grid=new Map(),size=12
 indexGrid(grid,obstacles,size)
 indexGrid(grid,paths,size)
 const blockedAt=(x,z)=>{
  const cell=grid.get(Math.floor(x/size)+','+Math.floor(z/size))
  return !!cell?.some(o=>inside(o,x,z))
 }
 for(const run of runs){
  draw(run,vehicle,blockedAt,{isExtra:true,tier:run.tier,allRuns,nodeList:extraNodes})
 }
}
