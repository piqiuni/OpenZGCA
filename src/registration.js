import * as T from 'three'

// Use upward horizontal surface area, not the underside of a structural slab.
export function floorSurface(group) {
  group.updateMatrixWorld(true)
  const box=new T.Box3().setFromObject(group)
  const limit=box.min.y+Math.min(.45,(box.max.y-box.min.y)*.22)
  const bins=new Map(), a=new T.Vector3(), b=a.clone(), c=a.clone()
  const ab=new T.Vector3(), ac=new T.Vector3(), normal=new T.Vector3()
  const matrix=new T.Matrix4(), instance=new T.Matrix4()
  const minSlope=Math.cos(T.MathUtils.degToRad(5)), binSize=.02
  group.traverse(o=>{
    if (!o.isMesh) return
    const {index,attributes:{position:p}}=o.geometry
    const read=(v,i,m)=>v.fromBufferAttribute(p,index?index.getX(i):i).applyMatrix4(m)
    const count=o.isInstancedMesh?o.count:1
    for(let instanceIndex=0;instanceIndex<count;instanceIndex++) {
      if (o.isInstancedMesh) {
        o.getMatrixAt(instanceIndex,instance)
        matrix.multiplyMatrices(o.matrixWorld,instance)
      } else matrix.copy(o.matrixWorld)
      // A negative determinant mirrors the mesh without changing what its
      // authored front face means, so restore that winding before filtering.
      const winding=Math.sign(matrix.determinant()) || 1
      for(let i=0;i<(index || p).count;i+=3) {
        read(a,i,matrix); read(b,i+1,matrix); read(c,i+2,matrix)
        if (Math.min(a.y,b.y,c.y)>limit) continue
        ab.subVectors(b,a); ac.subVectors(c,a)
        normal.crossVectors(ab,ac).multiplyScalar(winding)
        const length=normal.length()
        if (length<1e-9 || normal.y/length<minSlope) continue
        const area=normal.y/2, h=(a.y+b.y+c.y)/3
        const key=Math.round(h/binSize), bin=bins.get(key) || {area:0,total:0}
        bin.area+=area
        bin.total+=h*area
        bins.set(key,bin)
      }
    }
  })
  const best=[...bins.values()].sort((a,b)=>b.area-a.area)[0]
  const area=best?.area || 0, height=best?.total/best.area
  return area>(box.max.x-box.min.x)*(box.max.z-box.min.z)*.08 ? height : box.min.y
}

// Match parallel glass runs and the opening immediately beside each run.
export function meetingFit(source,reference,placement) {
  const bounds=(root,re)=>{
    const box=new T.Box3()
    root.traverse(o=>{if(o.isMesh && re.test(o.name)) box.expandByObject(o,true)})
    return box
  }
  const glass=bounds(source,/^Glazing/), old=bounds(reference,/^MeetingGlass/)
  const door=bounds(source,/^Leaf$/), jamb=bounds(reference,/^EntryJamb/)
  if ([glass,old,door,jamb].some(b=>b.isEmpty())) return
  const mid=b=>b.getCenter(new T.Vector3())
  const dx=mid(old).x-mid(glass).x
  const pieces=[]
  source.traverse(o=>{
    if (o.isMesh && /^Partition/.test(o.name)) pieces.push(new T.Box3().setFromObject(o,true))
  })
  const sides=pieces.filter(b=>b.min.z>=glass.max.z-.01).sort((a,b)=>a.min.z-b.min.z)
  if (sides.length!==2 || sides[1].min.z<=sides[0].max.z) return
  const dz=mid(jamb).z-(sides[0].max.z+sides[1].min.z)/2
  const offset=new T.Vector3(dx,0,dz).multiplyScalar(placement.scale??1)
    .applyAxisAngle(new T.Vector3(0,1,0),T.MathUtils.degToRad(placement.yaw))
  const carpet=bounds(source,/^Carpet$/), office=bounds(source,/^OfficeSlab$/), hall=bounds(source,/^Slab$/)
  return {x:placement.point[0]+offset.x,z:placement.point[1]+offset.z,
    floors:[carpet,office,hall].filter(b=>!b.isEmpty()),glass,doorCenter:sides[0].max.z+(sides[1].min.z-sides[0].max.z)/2,
    yaw:placement.yaw,scale:placement.scale??1, height:placement.height??0,
    residual:[glass.min.z+dz-old.min.z,glass.max.z+dz-old.max.z]}
}
