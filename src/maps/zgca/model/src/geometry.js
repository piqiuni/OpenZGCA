import * as T from 'three'
export const V=T.Vector3, PI=Math.PI, tau=2*PI
let seed=20260917
export const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
export const pick=a=>a[Math.floor(rnd()*a.length)]
const palette={}
export function tint(c,k=1){const v=typeof c==='string'?(palette[c]??=new T.Color('#'+c)):c;return k===1?v:v.clone().multiplyScalar(k)}
export const model=new T.Group(),obstacles=[],paths=[],footprints=[],batches=new Map(),mats={},decals=[]
export let viewerLite=false
export function setViewerLite(v){viewerLite=Boolean(v)}
let frame=[0,0,1,0],part='site'
let sectionBatches=new Map()
const sectionMaps=new Map([[part,sectionBatches]])
export function section(name){
 part=name
 sectionBatches=sectionMaps.get(part)
 if(!sectionBatches)sectionMaps.set(part,sectionBatches=new Map())
}
export function to(x,z){let [u,v,c,s]=frame;return [u+c*x-s*z,v+s*x+c*z]}
export function at(x,z,a,fn){
 let f=frame,[u,v]=to(x,z),b=Math.atan2(f[3],f[2])+a
 frame=[u,v,Math.cos(b),Math.sin(b)];fn();frame=f
}
export function span(a,b,fn){
 let dx=b[0]-a[0],dz=b[1]-a[1]
 at((a[0]+b[0])/2,(a[1]+b[1])/2,Math.atan2(dz,dx),()=>fn(Math.hypot(dx,dz)))
}
export function batch(k){
 let b=sectionBatches.get(k)
 if(!b){b={part,k,p:[],n:[],u:[],c:[],i:[]};sectionBatches.set(k,b);batches.set(part+'|'+k,b)}
 return b
}
function keepBatchSeparate(partName,lite){
 if(partName==='C7 · court'||partName==='C8 · court')return true
 if(!lite&&(/^(Sunken courtyard|C1–3 · Sunken plaza)/.test(partName)||/^D[1-9 ]/.test(partName)))return true
 return false
}
function zoneOf(partName){
 if(/^D[1-9 ]|^D grounds|West field/.test(partName))return 'Zone:D'
 if(/Joy City|North · Joy/.test(partName))return 'Zone:Joy'
 if(/East ·|Feicui ·/.test(partName))return 'Zone:East'
 if(/^Detail /.test(partName))return 'Zone:Detail'
 if(/palace-north|north-|Palace roads/.test(partName))return 'Zone:Palace'
 if(/Outer |Region · se-/.test(partName))return 'Zone:Outer'
 if(/District streets/.test(partName))return 'Zone:Streets'
 if(/^Edges$|^Region · (road|water|bank)/.test(partName))return 'Zone:Ground'
 return 'Zone:Campus'
}
export function finish(options={}){
 const {merge=false,lite=false}=options
 let groups
 if(merge){
  groups=new Map()
  for(const [name,b] of batches){
   if(!b.i.length)continue
   if(keepBatchSeparate(b.part,lite)){
    groups.set(name,{part:b.part,k:b.k,list:[b]})
    continue
   }
   const zone=zoneOf(b.part)
   const mKey=zone+'|'+b.k
   let g=groups.get(mKey)
   if(!g){g={part:zone,k:b.k,list:[]};groups.set(mKey,g)}
   g.list.push(b)
  }
 }else{
  groups=new Map()
  for(const [name,b] of batches)groups.set(name,{part:b.part,k:b.k,list:[b]})
 }
 for(const [name,{part:grp,k,list}] of groups){
  const mat=mats[k],needUv=Boolean(mat?.map||k==='poolWater'||k==='regionGround')
  let totalV=0,totalI=0
  for(const b of list){totalV+=b.p.length/3;totalI+=b.i.length}
  if(!totalI)continue
  const pos=new Float32Array(totalV*3)
  let unitN=true,unitC=true
  for(const b of list){
   const n=b.n,c=b.c
   if(unitN)for(let j=0;j<n.length;j++)if(!(n[j]>=-1&&n[j]<=1)){unitN=false;break}
   if(unitC)for(let j=0;j<c.length;j++)if(!(c[j]>=0&&c[j]<=1)){unitC=false;break}
  }
  const nArr=unitN?new Int16Array(totalV*3):new Float32Array(totalV*3)
  const cArr=unitC?new Uint16Array(totalV*3):new Float32Array(totalV*3)
  const uArr=needUv?new Float32Array(totalV*2):null
  const iArr=totalV>65535?new Uint32Array(totalI):new Uint16Array(totalI)
  let vOff=0,iOff=0
  for(const b of list){
   const vc=b.p.length/3,v3=vOff*3
   pos.set(b.p,v3)
   if(unitN){for(let j=0;j<b.n.length;j++)nArr[v3+j]=Math.round(b.n[j]*32767)}
   else nArr.set(b.n,v3)
   if(unitC){for(let j=0;j<b.c.length;j++)cArr[v3+j]=Math.round(b.c[j]*65535)}
   else cArr.set(b.c,v3)
   if(uArr&&b.u.length===vc*2)uArr.set(b.u,vOff*2)
   for(let j=0;j<b.i.length;j++)iArr[iOff+j]=b.i[j]+vOff
   vOff+=vc;iOff+=b.i.length
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(pos,3))
  g.setAttribute('normal',new T.BufferAttribute(nArr,3,unitN))
  if(uArr)g.setAttribute('uv',new T.BufferAttribute(uArr,2))
  g.setAttribute('color',new T.BufferAttribute(cArr,3,unitC))
  g.setIndex(new T.BufferAttribute(iArr,1))
  g.computeBoundingSphere()
  const m=new T.Mesh(g,mat);m.name=name;m.userData.group=grp;m.userData.kind=k
  m.castShadow=!['rail','paint','shade','far','lit','pave','lawn','road','line','label','hill','outerGround','outerContext','regionGround'].includes(k)
  m.receiveShadow=!['far','hill','outerGround','outerContext'].includes(k)
  m.renderOrder=k==='rail'?3:k==='shade'?1:0
  model.add(m)
 }
 batches.clear()
 sectionMaps.clear();sectionBatches=new Map();sectionMaps.set(part,sectionBatches)
 for(const page of decalPages)if(page.dirty){page.tex.needsUpdate=true;page.dirty=false}
 model.name='Zhongguancun Academy'
}
const quadUV=[0,0,1,0,1,1,0,1]
const tmp=new V(),tmp2=new V()
export function face(verts,color,key='solid',uv=quadUV,norm=null,ao=null){
 for(const v of verts)if(!Number.isFinite(v[0])||!Number.isFinite(v[1])||!Number.isFinite(v[2]))throw new Error("Invalid face in "+part+key+JSON.stringify(verts))
 let b=batch(key),base=b.p.length/3,c=tint(color),[ox,oz,cs,sn]=frame
 let nx,ny,nz
 const perVertex=norm&&norm.length>3
 if(!norm){
  const [a,d,e]=verts
  tmp.set(d[0]-a[0],d[1]-a[1],d[2]-a[2]).cross(tmp2.set(e[0]-a[0],e[1]-a[1],e[2]-a[2])).normalize()
  nx=tmp.x;ny=tmp.y;nz=tmp.z
 }else if(!perVertex){nx=norm[0];ny=norm[1];nz=norm[2]}
 for(let j=0;j<verts.length;j++){
  let [x,y,z]=verts[j],f=ao?ao[j]:1
  if(perVertex){const i=j*3;nx=norm[i];ny=norm[i+1];nz=norm[i+2]}
  b.p.push(ox+cs*x-sn*z,y,oz+sn*x+cs*z)
  b.n.push(cs*nx-sn*nz,ny,sn*nx+cs*nz)
  b.c.push(c.r*f,c.g*f,c.b*f);b.u.push(uv[j*2],uv[j*2+1])
 }
 b.i.push(base,base+1,base+2);if(verts.length===4)b.i.push(base,base+2,base+3)
}
const white='ffffff'
export function plane(x,y,z,w,h,c,k='solid',uv=quadUV,ao){
 face([[x-w/2,y,z],[x+w/2,y,z],[x+w/2,y+h,z],[x-w/2,y+h,z]],c,k,uv,[0,0,1],ao)
}
export function slab(x,y,z,w,d,c,k='solid',rep=0){
 face([[x-w/2,y,z+d/2],[x+w/2,y,z+d/2],[x+w/2,y,z-d/2],[x-w/2,y,z-d/2]],c,k,rep?[0,0,w/rep,0,w/rep,d/rep,0,d/rep]:quadUV,[0,1,0])
}
export function box(x,y,z,w,h,d,c,k='solid',ao=.89){
 const l=x-w/2,r=x+w/2,s=z+d/2,n=z-d/2,t=y+h
 let a=[l,y,s],b=[r,y,s],e=[r,t,s],f=[l,t,s],A=[l,y,n],B=[r,y,n],E=[r,t,n],F=[l,t,n]
 let q=[ao,ao,1,1]
 face([a,b,e,f],c,k,quadUV,[0,0,1],q);face([B,A,F,E],c,k,quadUV,[0,0,-1],q)
 face([b,B,E,e],c,k,quadUV,[1,0,0],q);face([A,a,f,F],c,k,quadUV,[-1,0,0],q)
 face([f,e,E,F],c,k,quadUV,[0,1,0]);face([A,B,b,a],c,k,quadUV,[0,-1,0])
}
export function poly(pts,y,c,k='solid',h=0,repeat=6){
 const arr=pts.map(([x,z])=>new T.Vector2(x,z))
 for(let tri of T.ShapeUtils.triangulateShape(arr,[])){
  let [a,b,d]=tri.map(i=>pts[i]);if((b[0]-a[0])*(d[1]-a[1])>(b[1]-a[1])*(d[0]-a[0]))[b,d]=[d,b]
  face([a,b,d].map(([x,z])=>[x,y,z]),c,k,[a,b,d].flatMap(([x,z])=>[x/repeat,-z/repeat]),[0,1,0])
 }
 if(h)for(let i=0;i<pts.length;i++)span(pts[i],pts[(i+1)%pts.length],w=>{plane(0,y-h,0,w,h,c,'solid',undefined,[.5,.5,1,1]);at(0,0,PI,()=>plane(0,y-h,0,w,h,c,'solid'))})
}
export function pole(x,y,z,r,h,c,n=9,rt=r,k='solid'){
 for(let j=0;j<n;j++){
  let a=tau*j/n,b=tau*(j+1)/n,u=Math.sin(a),v=Math.cos(a),U=Math.sin(b),W=Math.cos(b)
  let p=[x+r*u,y,z+r*v],q=[x+r*U,y,z+r*W],t=[x+rt*U,y+h,z+rt*W],s=[x+rt*u,y+h,z+rt*v]
  face([p,q,t,s],c,k,quadUV,[u,0,v,U,0,W,U,0,W,u,0,v],[.74,.74,1,1])
  if(rt>0)face([s,t,[x,y+h,z]],c,k,quadUV,[0,1,0])
 }
}
export function beam(p,q,r,c,k='solid',end=r){
 let a=new V(...p),b=new V(...q),u=b.clone().sub(a).normalize()
 let n=u.clone().cross(Math.abs(u.y)>.98?new V(0,0,1):new V(0,1,0)).normalize(),m=u.clone().cross(n)
 let pts=[n,m,n.clone().negate(),m.clone().negate()].map(v=>[a.clone().addScaledVector(v,r).toArray(),b.clone().addScaledVector(v,end).toArray()])
 for(let i=0;i<4;i++){let j=(i+1)%4;face([pts[i][0],pts[j][0],pts[j][1],pts[i][1]],c,k)}
}
export function block(x,z,w,d,top,base=0,map=true){
 let [u,v]=to(x,z),o={x:u,z:v,c:frame[2],s:frame[3],w:w/2,d:d/2,top,base}
 obstacles.push(o)
 if(map)footprints.push([[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]].map(p=>to(...p)))
}
export function outlineBlock(points,top,base=0,map=true){
 const polygon=points.map(p=>to(...p)),xs=polygon.map(p=>p[0]),zs=polygon.map(p=>p[1])
 const left=Math.min(...xs),right=Math.max(...xs),bottom=Math.min(...zs),upper=Math.max(...zs)
 obstacles.push({x:(left+right)/2,z:(bottom+upper)/2,c:1,s:0,w:(right-left)/2,d:(upper-bottom)/2,top,base,polygon})
 if(map)footprints.push(polygon)
}
export function path(x,z,w,d,y,end=y){
 let [u,v]=to(x,z);paths.push({x:u,z:v,c:frame[2],s:frame[3],w:w/2,d:d/2,y,end})
}
export function canvas(w,h,f,repeat=false){
 let im=document.createElement('canvas');im.width=w;im.height=h
 f(im.getContext('2d'),w,h)
 let t=new T.CanvasTexture(im);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4
 if(repeat)t.wrapS=t.wrapT=T.RepeatWrapping
 return t
}
const ATLAS_SIZE=2048,PAD=4,decalPages=[]
export function label(x,y,z,w,h,draw,px=1024,py=256){
 const atlasSize=viewerLite?1024:ATLAS_SIZE
 const maxEdge=viewerLite?(px/Math.max(1,py)>=4?256:160):(px/Math.max(1,py)>=4?768:512)
 const s=Math.min(1,maxEdge/Math.max(px,py)),tw=Math.max(2,Math.round(px*s)),th=Math.max(2,Math.round(py*s))
 let page=null
 for(const candidate of decalPages){
  if(candidate.x+tw+PAD<=candidate.size&&candidate.y+th+PAD<=candidate.size){
   page=candidate;break
  }
  if(candidate.y+candidate.rowH+PAD+th+PAD<=candidate.size){
   candidate.y+=candidate.rowH+PAD;candidate.x=PAD;candidate.rowH=0
   page=candidate;break
  }
 }
 if(!page){
  const im=document.createElement('canvas'),ctx=(im.width=im.height=atlasSize,im.getContext('2d'))
  const tex=new T.CanvasTexture(im);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=viewerLite?2:4
  const key='decalAtlas'+decalPages.length
  decals.push(key)
  mats[key]=new T.MeshLambertMaterial({map:tex,alphaTest:.12,alphaToCoverage:true,side:T.DoubleSide,emissiveMap:tex,emissive:0x333333})
  page={im,ctx,tex,key,size:atlasSize,x:PAD,y:PAD,rowH:0,dirty:true}
  decalPages.push(page)
 }
 const ox=page.x,oy=page.y
 page.x+=tw+PAD;page.rowH=Math.max(page.rowH,th);page.dirty=true
 const ctx=page.ctx
 ctx.save()
 try{
  ctx.beginPath();ctx.rect(ox,oy,tw,th);ctx.clip();ctx.translate(ox,oy);ctx.scale(tw/px,th/py);draw(ctx,px,py)
 }finally{ctx.restore()}
 const u0=ox/page.size,u1=(ox+tw)/page.size,vTop=1-oy/page.size,vBottom=1-(oy+th)/page.size
 plane(x,y,z,w,h,white,page.key,[u0,vBottom,u1,vBottom,u1,vTop,u0,vTop])
}
export function text(ctx,str,x,y,size,color,font='Arial, "PingFang SC", sans-serif',weight=600,max=2400){
 ctx.fillStyle=color;ctx.font=weight+' '+size+'px '+font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(str,x,y,max)
}

// Cut the actual apertures in all ground strata, including the landscape
// substrate. The ground query uses the same perimeter in walking.js.
export function groundPolygon(outline,y,color,kind,tile,holes=[],uvFn=null){
 const loop=pts=>pts.map(([x,z])=>new T.Vector2(x,z))
 const vertices=outline.concat(...holes)
 for(const ids of T.ShapeUtils.triangulateShape(loop(outline),holes.map(loop))){
  let [a,b,c]=ids.map(i=>vertices[i])
  if((b[0]-a[0])*(c[1]-a[1])>(c[0]-a[0])*(b[1]-a[1]))[b,c]=[c,b]
  const tri=[a,b,c]
  const uv=uvFn?tri.flatMap(p=>uvFn(p)):tri.flatMap(([x,z])=>[x/tile,-z/tile])
  face(tri.map(([x,z])=>[x,y,z]),color,kind,uv,[0,1,0])
 }
}
export function groundPlate(x,z,w,d,y,color,kind,tile,holes=[]){
 const rect=[[x-w/2,z-d/2],[x-w/2,z+d/2],[x+w/2,z+d/2],[x+w/2,z-d/2]]
 groundPolygon(rect,y,color,kind,tile,holes)
}
