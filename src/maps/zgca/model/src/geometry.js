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
let frame=[0,0,1,0],part='site',semanticStack=[]
let sectionBatches=new Map()
const sectionMaps=new Map([[part,sectionBatches]])
export function resetGeometryState(){
 model.clear()
 obstacles.length=0
 paths.length=0
 footprints.length=0
 batches.clear()
 sectionMaps.clear()
 part='site'
 frame=[0,0,1,0]
 semanticStack=[]
 sectionBatches=new Map()
 sectionMaps.set(part,sectionBatches)
}
export function subpart(id,fn){
 const label=typeof id==='string'&&id.trim()?id.trim():''
 if(!label)return fn()
 const prevSemantic=semanticStack.at(-1)||''
 semanticStack.push(label)
 const snaps=new Map()
 for(const b of sectionBatches.values())snaps.set(b,b._ic)
 try{
  return fn()
 }finally{
  for(const b of sectionBatches.values()){
   const start=snaps.get(b)??0
   if(b._ic>start)b._spans.push({id:label,part:b.part,kind:b.k,iStart:start,iCount:b._ic-start,parentId:prevSemantic||null})
  }
  semanticStack.pop()
 }
}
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
const EMPTY_F32=new Float32Array(0)
const NO_UV_KINDS=new Set(['solid','bark','glass','lit','rail','line','far','outerContext','outerGround','hill','signStone','paint'])
// Reserve only known large campus batches. Smaller sections keep the 64-vertex default.
const vertexHints=new Map([
 ['Sunken courtyard|pave',86016],
 ['Skywalk · main|solid',114688],
 ['C4 · Tea house and glass lift|solid',77824],
 ['District streets|solid',126976],
 ['D5|D5-interior',77824],
 ['C1–3 · Sunken plaza|solid',73728],
 ['C2 · Apartments|solid',66000],
 ['C1 · Apartments|solid',64000],
 ['North · Courts|solid',64000],
 ['C3 · Apartments|solid',64000],
 ['Sunken courtyard|solid',60000],
 ['North · Courts|leaf',53000],
 ['District streets|leaf',41000],
 ['C5-1|solid',39000],
 ['C9|solid',36000],
 ['District streets|line',28000],
 ['Edges|solid',26000],
])
class Batch{
 constructor(partName,k){
  this.part=partName;this.k=k
  const capacity=vertexHints.get(partName+'|'+k)??64
  const indexCapacity=Math.max(96,(capacity*3)>>1)
  this._p=new Float32Array(capacity*3)
  this._n=new Float32Array(capacity*3)
  this._c=new Float32Array(capacity*3)
  this._u=NO_UV_KINDS.has(k)?null:new Float32Array(capacity*2)
  this._i=capacity>65536?new Uint32Array(indexCapacity):new Uint16Array(indexCapacity)
  this._v=0;this._ic=0
  this._spans=[]
 }
 get p(){return this._p.subarray(0,this._v*3)}
 get n(){return this._n.subarray(0,this._v*3)}
 get c(){return this._c.subarray(0,this._v*3)}
 get u(){return this._u?this._u.subarray(0,this._v*2):EMPTY_F32}
 get i(){return this._i.subarray(0,this._ic)}
}
function ensureVerts(b,add){
 const need=b._v+add
 if(need*3<=b._p.length)return
 let cap=b._p.length/3
 while(cap<need)cap*=2
 const p=new Float32Array(cap*3);p.set(b._p.subarray(0,b._v*3));b._p=p
 const n=new Float32Array(cap*3);n.set(b._n.subarray(0,b._v*3));b._n=n
 const c=new Float32Array(cap*3);c.set(b._c.subarray(0,b._v*3));b._c=c
 if(b._u){const u=new Float32Array(cap*2);u.set(b._u.subarray(0,b._v*2));b._u=u}
}
function ensureIndices(b,add){
 const need=b._ic+add
 // Vertex capacity is reserved before each index reservation.
 // A batch can cross the 16-bit limit while its index buffer still has room.
 const wide=b._p.length>65536*3
 if(need<=b._i.length&&(!wide||b._i.BYTES_PER_ELEMENT===4))return
 let cap=b._i.length
 while(cap<need)cap*=2
 const idx=wide?new Uint32Array(cap):new Uint16Array(cap)
 idx.set(b._i.subarray(0,b._ic));b._i=idx
}
export function batch(k){
 let b=sectionBatches.get(k)
 if(!b){b=new Batch(part,k);sectionBatches.set(k,b);batches.set(part+'|'+k,b)}
 return b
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
function mergeGroupOf(partName,lite){
 if(partName==='C7 · court'||partName==='C8 · court')return partName
 if(!lite&&/^(Sunken courtyard|C1–3 · Sunken plaza)/.test(partName))return 'Sunken courtyard'
 if(!lite&&/^D[1-9 ]/.test(partName))return 'D1-9'
 return zoneOf(partName)
}
export function finish(options={}){
 const {merge=false,lite=false}=options
 let groups
 if(merge){
  groups=new Map()
  for(const [,b] of batches){
   if(!b._ic)continue
   const zone=mergeGroupOf(b.part,lite)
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
  const mat=mats[k]??mats.solid,needUv=Boolean(mat?.map||k==='poolWater'||k==='regionGround')
  let totalV=0,totalI=0
  for(const b of list){totalV+=b._v;totalI+=b._ic}
  if(!totalI)continue
  const pos=new Float32Array(totalV*3)
  let unitN=true,unitC=true
  for(const b of list){
   if(!unitN&&!unitC)break
   const n=b._n,c=b._c,len=b._v*3
   if(unitN&&unitC){
    for(let j=0;j<len;j++){
     const nv=n[j],cv=c[j]
     if(!(nv>=-1.001&&nv<=1.001))unitN=false
     if(!(cv>=0&&cv<=1))unitC=false
     if(!unitN&&!unitC)break
    }
   }else if(unitN){
    for(let j=0;j<len;j++)if(!(n[j]>=-1.001&&n[j]<=1.001)){unitN=false;break}
   }else{
    for(let j=0;j<len;j++)if(!(c[j]>=0&&c[j]<=1)){unitC=false;break}
   }
  }
  const nArr=unitN?new Int16Array(totalV*3):new Float32Array(totalV*3)
  const cArr=unitC?new Uint16Array(totalV*3):new Float32Array(totalV*3)
  const uArr=needUv?new Float32Array(totalV*2):null
  const iArr=totalV>65535?new Uint32Array(totalI):new Uint16Array(totalI)
  let vOff=0,iOff=0
  const parts=[]
  for(const b of list){
   const vc=b._v,v3=vOff*3,nLen=vc*3,ic=b._ic
   pos.set(b._p.subarray(0,nLen),v3)
   if(unitN){
    const src=b._n
    for(let j=0;j<nLen;j++){
     const v=src[j]
     nArr[v3+j]=v<=-1?-32767:v>=1?32767:(v>=0?(v*32767+.5)|0:(v*32767-.5)|0)
    }
   }else nArr.set(b._n.subarray(0,nLen),v3)
   if(unitC){
    const src=b._c
    for(let j=0;j<nLen;j++)cArr[v3+j]=(src[j]*65535+.5)|0
   }else cArr.set(b._c.subarray(0,nLen),v3)
   if(uArr&&b._u)uArr.set(b._u.subarray(0,vc*2),vOff*2)
   const idx=b._i
   for(let j=0;j<ic;j++)iArr[iOff+j]=idx[j]+vOff
   const recordSpan=(span)=>{
    const start=iOff+span.iStart,count=span.iCount
    if(!count)return
    let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity
    for(let j=start;j<start+count;j++){
     const vi=iArr[j]*3,px=pos[vi],py=pos[vi+1],pz=pos[vi+2]
     if(px<minX)minX=px;if(px>maxX)maxX=px
     if(py<minY)minY=py;if(py>maxY)maxY=py
     if(pz<minZ)minZ=pz;if(pz>maxZ)maxZ=pz
    }
    if(minX<=maxX)parts.push({id:span.id,part:span.part,kind:span.kind,iStart:start,iCount:count,bounds:[minX,minY,minZ,maxX,maxY,maxZ]})
   }
   if(b._spans.length){
    for(const sp of b._spans)recordSpan(sp)
   }else{
    recordSpan({id:`${b.part}|${b.k}`,part:b.part,kind:b.k,iStart:0,iCount:ic})
   }
   vOff+=vc;iOff+=ic
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(pos,3))
  g.setAttribute('normal',new T.BufferAttribute(nArr,3,unitN))
  if(uArr)g.setAttribute('uv',new T.BufferAttribute(uArr,2))
  g.setAttribute('color',new T.BufferAttribute(cArr,3,unitC))
  g.setIndex(new T.BufferAttribute(iArr,1))
  g.computeBoundingSphere()
  const m=new T.Mesh(g,mat);m.name=name;m.userData.group=grp;m.userData.kind=k;m.userData.parts=parts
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
function pushQuad(b,x0,y0,z0,x1,y1,z1,x2,y2,z2,x3,y3,z3,nx,ny,nz,cr,cg,cb,ao0,ao1,ao2,ao3,u0,v0,u1,v1,u2,v2,u3,v3){
 const [ox,oz,cs,sn]=frame
 const base=b._v,o3=base*3,bp=b._p,bn=b._n,bc=b._c,bi=b._i,ic=b._ic
 const rnx=cs*nx-sn*nz,rnz=sn*nx+cs*nz
 bp[o3]=ox+cs*x0-sn*z0;bp[o3+1]=y0;bp[o3+2]=oz+sn*x0+cs*z0
 bp[o3+3]=ox+cs*x1-sn*z1;bp[o3+4]=y1;bp[o3+5]=oz+sn*x1+cs*z1
 bp[o3+6]=ox+cs*x2-sn*z2;bp[o3+7]=y2;bp[o3+8]=oz+sn*x2+cs*z2
 bp[o3+9]=ox+cs*x3-sn*z3;bp[o3+10]=y3;bp[o3+11]=oz+sn*x3+cs*z3
 bn[o3]=rnx;bn[o3+1]=ny;bn[o3+2]=rnz
 bn[o3+3]=rnx;bn[o3+4]=ny;bn[o3+5]=rnz
 bn[o3+6]=rnx;bn[o3+7]=ny;bn[o3+8]=rnz
 bn[o3+9]=rnx;bn[o3+10]=ny;bn[o3+11]=rnz
 bc[o3]=cr*ao0;bc[o3+1]=cg*ao0;bc[o3+2]=cb*ao0
 bc[o3+3]=cr*ao1;bc[o3+4]=cg*ao1;bc[o3+5]=cb*ao1
 bc[o3+6]=cr*ao2;bc[o3+7]=cg*ao2;bc[o3+8]=cb*ao2
 bc[o3+9]=cr*ao3;bc[o3+10]=cg*ao3;bc[o3+11]=cb*ao3
 if(b._u){
  const bu=b._u,o2=base*2
  bu[o2]=u0;bu[o2+1]=v0;bu[o2+2]=u1;bu[o2+3]=v1
  bu[o2+4]=u2;bu[o2+5]=v2;bu[o2+6]=u3;bu[o2+7]=v3
 }
 bi[ic]=base;bi[ic+1]=base+1;bi[ic+2]=base+2
 bi[ic+3]=base;bi[ic+4]=base+2;bi[ic+5]=base+3
 b._v=base+4;b._ic=ic+6
}
export function flatQuad(b,x0,z0,x1,z1,y,cr,cg,cb,u0,v0,u1,v1){
 ensureVerts(b,4);ensureIndices(b,6)
 pushQuad(b,x0,y,z1, x1,y,z1, x1,y,z0, x0,y,z0, 0,1,0, cr,cg,cb, 1,1,1,1, u0,v0,u0,v1,u1,v1,u1,v0)
}
export function face(verts,color,key='solid',uv=quadUV,norm=null,ao=null){
 const vlen=verts.length
 for(let j=0;j<vlen;j++){
  const v=verts[j]
  if(!Number.isFinite(v[0])||!Number.isFinite(v[1])||!Number.isFinite(v[2]))throw new Error("Invalid face in "+part+key+JSON.stringify(verts))
 }
 const b=batch(key),base=b._v,c=tint(color),[ox,oz,cs,sn]=frame
 const cr=c.r,cg=c.g,cb=c.b
 ensureVerts(b,vlen)
 ensureIndices(b,vlen===4?6:3)
 let nx,ny,nz
 const perVertex=norm&&norm.length>3
 if(!norm){
  const [a,d,e]=verts
  tmp.set(d[0]-a[0],d[1]-a[1],d[2]-a[2]).cross(tmp2.set(e[0]-a[0],e[1]-a[1],e[2]-a[2])).normalize()
  nx=tmp.x;ny=tmp.y;nz=tmp.z
 }else if(!perVertex){nx=norm[0];ny=norm[1];nz=norm[2]}
 const bp=b._p,bn=b._n,bc=b._c,bu=b._u
 for(let j=0;j<vlen;j++){
  const v=verts[j],x=v[0],y=v[1],z=v[2],f=ao?ao[j]:1
  if(perVertex){const i=j*3;nx=norm[i];ny=norm[i+1];nz=norm[i+2]}
  const o3=(base+j)*3
  bp[o3]=ox+cs*x-sn*z;bp[o3+1]=y;bp[o3+2]=oz+sn*x+cs*z
  bn[o3]=cs*nx-sn*nz;bn[o3+1]=ny;bn[o3+2]=sn*nx+cs*nz
  bc[o3]=cr*f;bc[o3+1]=cg*f;bc[o3+2]=cb*f
  if(bu){const o2=(base+j)*2;bu[o2]=uv[j*2];bu[o2+1]=uv[j*2+1]}
 }
 const bi=b._i,ic=b._ic
 bi[ic]=base;bi[ic+1]=base+1;bi[ic+2]=base+2
 if(vlen===4){bi[ic+3]=base;bi[ic+4]=base+2;bi[ic+5]=base+3;b._ic=ic+6}
 else b._ic=ic+3
 b._v=base+vlen
}
export function flatTris(points,y,c,k='solid',tile=7){
 const triVerts=(points.length>>1)-((points.length>>1)%3)
 if(triVerts<3)return
 const b=batch(k),base=b._v,col=tint(c),cr=col.r,cg=col.g,cb=col.b,[ox,oz,cs,sn]=frame
 ensureVerts(b,triVerts);ensureIndices(b,triVerts)
 const bp=b._p,bn=b._n,bc=b._c,bu=b._u,bi=b._i,ic=b._ic,inv=1/tile
 for(let j=0;j<triVerts;j++){
  const x=points[j*2],z=points[j*2+1],o3=(base+j)*3
  bp[o3]=ox+cs*x-sn*z;bp[o3+1]=y;bp[o3+2]=oz+sn*x+cs*z
  bn[o3]=0;bn[o3+1]=1;bn[o3+2]=0
  bc[o3]=cr;bc[o3+1]=cg;bc[o3+2]=cb
  if(bu){const o2=(base+j)*2;bu[o2]=x*inv;bu[o2+1]=-z*inv}
  bi[ic+j]=base+j
 }
 b._v=base+triVerts;b._ic=ic+triVerts
}
const white='ffffff'
export function plane(x,y,z,w,h,c,k='solid',uv=quadUV,ao){
 if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||!Number.isFinite(w)||!Number.isFinite(h)){
  return face([[x-w/2,y,z],[x+w/2,y,z],[x+w/2,y+h,z],[x-w/2,y+h,z]],c,k,uv,[0,0,1],ao)
 }
 const b=batch(k),col=tint(c),hw=w*.5
 ensureVerts(b,4);ensureIndices(b,6)
 pushQuad(b,
  x-hw,y,z, x+hw,y,z, x+hw,y+h,z, x-hw,y+h,z,
  0,0,1, col.r,col.g,col.b,
  ao?ao[0]:1,ao?ao[1]:1,ao?ao[2]:1,ao?ao[3]:1,
  uv[0],uv[1],uv[2],uv[3],uv[4],uv[5],uv[6],uv[7])
}
export function slab(x,y,z,w,d,c,k='solid',rep=0){
 if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||!Number.isFinite(w)||!Number.isFinite(d)){
  return face([[x-w/2,y,z+d/2],[x+w/2,y,z+d/2],[x+w/2,y,z-d/2],[x-w/2,y,z-d/2]],c,k,rep?[0,0,w/rep,0,w/rep,d/rep,0,d/rep]:quadUV,[0,1,0])
 }
 const b=batch(k),col=tint(c),hw=w*.5,hd=d*.5
 ensureVerts(b,4);ensureIndices(b,6)
 const ru=rep?w/rep:1,rv=rep?d/rep:1
 pushQuad(b,
  x-hw,y,z+hd, x+hw,y,z+hd, x+hw,y,z-hd, x-hw,y,z-hd,
  0,1,0, col.r,col.g,col.b,
  1,1,1,1,
  0,0,ru,0,ru,rv,0,rv)
}
export function box(x,y,z,w,h,d,c,k='solid',ao=.89){
 if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||!Number.isFinite(w)||!Number.isFinite(h)||!Number.isFinite(d)){
  const l=x-w/2,r=x+w/2,s=z+d/2,n=z-d/2,t=y+h
  const a=[l,y,s],b=[r,y,s],e=[r,t,s],f=[l,t,s],A=[l,y,n],B=[r,y,n],E=[r,t,n],F=[l,t,n]
  const q=[ao,ao,1,1]
  face([a,b,e,f],c,k,quadUV,[0,0,1],q);face([B,A,F,E],c,k,quadUV,[0,0,-1],q)
  face([b,B,E,e],c,k,quadUV,[1,0,0],q);face([A,a,f,F],c,k,quadUV,[-1,0,0],q)
  face([f,e,E,F],c,k,quadUV,[0,1,0]);face([A,B,b,a],c,k,quadUV,[0,-1,0])
  return
 }
 const b=batch(k),col=tint(c),cr=col.r,cg=col.g,cb=col.b
 const hw=w*.5,hd=d*.5,l=x-hw,r=x+hw,s=z+hd,n=z-hd,t=y+h
 ensureVerts(b,24);ensureIndices(b,36)
 pushQuad(b,l,y,s, r,y,s, r,t,s, l,t,s, 0,0,1, cr,cg,cb, ao,ao,1,1, 0,0,1,0,1,1,0,1)
 pushQuad(b,r,y,n, l,y,n, l,t,n, r,t,n, 0,0,-1, cr,cg,cb, ao,ao,1,1, 0,0,1,0,1,1,0,1)
 pushQuad(b,r,y,s, r,y,n, r,t,n, r,t,s, 1,0,0, cr,cg,cb, ao,ao,1,1, 0,0,1,0,1,1,0,1)
 pushQuad(b,l,y,n, l,y,s, l,t,s, l,t,n, -1,0,0, cr,cg,cb, ao,ao,1,1, 0,0,1,0,1,1,0,1)
 pushQuad(b,l,t,s, r,t,s, r,t,n, l,t,n, 0,1,0, cr,cg,cb, 1,1,1,1, 0,0,1,0,1,1,0,1)
 pushQuad(b,l,y,n, r,y,n, r,y,s, l,y,s, 0,-1,0, cr,cg,cb, 1,1,1,1, 0,0,1,0,1,1,0,1)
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
 // Headless geometry consumers need the vertex colours, not the texture atlas.
 if(typeof document==='undefined')return new T.Texture()
 let im=document.createElement('canvas');im.width=w;im.height=h
 f(im.getContext('2d'),w,h)
 let t=new T.CanvasTexture(im);t.colorSpace=T.SRGBColorSpace;t.anisotropy=4
 if(repeat)t.wrapS=t.wrapT=T.RepeatWrapping
 return t
}
const ATLAS_SIZE=2048,PAD=4,decalPages=[]
export function label(x,y,z,w,h,draw,px=1024,py=256){
 if(typeof document==='undefined')return
 const atlasSize=viewerLite?1024:ATLAS_SIZE
 const maxEdge=viewerLite?(px/Math.max(1,py)>=4?256:160):(px/Math.max(1,py)>=4?768:512)
 const s=Math.min(1,maxEdge/Math.max(px,py)),tw=Math.max(2,Math.round(px*s)),th=Math.max(2,Math.round(py*s))
 let page=null,shelf=null,bestWaste=Infinity
 for(const candidate of decalPages){
  for(const sh of candidate.shelves){
   if(sh.x+tw+PAD<=candidate.size&&th<=sh.h){
    const waste=sh.h-th
    if(waste<bestWaste){bestWaste=waste;page=candidate;shelf=sh}
   }
  }
 }
 if(!page){
  for(const candidate of decalPages){
   if(candidate.nextY+th+PAD<=candidate.size){
    page=candidate
    shelf={y:candidate.nextY,h:th,x:PAD}
    candidate.shelves.push(shelf)
    candidate.nextY+=th+PAD
    break
   }
  }
 }
 if(!page){
  const im=document.createElement('canvas'),ctx=(im.width=im.height=atlasSize,im.getContext('2d'))
  const tex=new T.CanvasTexture(im);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=viewerLite?2:4
  const key='decalAtlas'+decalPages.length
  decals.push(key)
  mats[key]=new T.MeshLambertMaterial({map:tex,alphaTest:.12,alphaToCoverage:true,side:T.DoubleSide,emissiveMap:tex,emissive:0x333333})
  shelf={y:PAD,h:th,x:PAD}
  page={im,ctx,tex,key,size:atlasSize,shelves:[shelf],nextY:PAD+th+PAD,dirty:true}
  decalPages.push(page)
 }
 const ox=shelf.x,oy=shelf.y
 shelf.x+=tw+PAD;page.dirty=true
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
