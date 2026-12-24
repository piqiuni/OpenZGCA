// Shared by the editor and the server. Positive Three.js yaw turns east (X) towards north (-Z).
export function transformPoint([x,z], {point:[u,v],yaw,scale=1}) {
  const angle=yaw*Math.PI/180, c=Math.cos(angle)*scale, s=Math.sin(angle)*scale
  return [u+c*x+s*z,v-s*x+c*z]
}

export function localOutline({point:[u,v],yaw,scale=1,polygon}) {
  if (!scale) throw Error('模型缩放不能为 0')
  if (!polygon?.length) return []
  return polygon.map(([x,z])=>transformPoint([x-u,z-v],{point:[0,0],yaw:-yaw,scale:1/scale}))
}

const cross = ([x,z],[u,v],[a,b])=>(u-x)*(b-z)-(v-z)*(a-x)
const edges = poly=>poly.map((a,i)=>[a,poly[(i+1)%poly.length]])
const distanceToEdge=(p,[a,b])=>{
  const dx=b[0]-a[0], dz=b[1]-a[1], length=dx*dx+dz*dz
  if (!length) return Math.hypot(p[0]-a[0],p[1]-a[1])
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dz)/length))
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dz)
}

export function withinFloor(floor,point,polygon) {
  if (!floor?.length) return false
  const walls=edges(floor)
  function inside(p) {
    const [x,z]=p
    let odd=false
    for (const [a,b] of walls) {
      if (distanceToEdge(p,[a,b])<1e-4) return true
      if ((a[1]>z)!==(b[1]>z) && x<a[0]+(z-a[1])*(b[0]-a[0])/(b[1]-a[1])) odd=!odd
    }
    return odd
  }
  if (!inside(point) || !polygon.every(inside)) return false
  // A concave floor can have both endpoints inside but part of the edge outside.
  return edges(polygon).every(([a,b])=>{
    const cuts=[0,1]
    for (const [c,d] of walls) {
      const length=Math.hypot(d[0]-c[0],d[1]-c[1])
      if (!length) continue
      const u=cross(c,d,a)/length, v=cross(c,d,b)/length
      if (Math.abs(u-v)<1e-10 || u*v>1e-10) continue
      const t=u/(u-v)
      if (t>0 && t<1) cuts.push(t)
    }
    cuts.sort((x,y)=>x-y)
    return cuts.slice(1).every((t,i)=>inside(a.map((x,k)=>x+(b[k]-x)*(t+cuts[i])/2)))
  })
}

export const wrapYaw = degrees=>((degrees+180)%360+360)%360-180

// Least-squares rigid alignment in plan view. Never change the contributor's scale.
export function registerPairs(pairs,pose) {
  if (!pairs?.length) throw Error('请先完成参考点配对')
  const mean = i=>[0,1].map(k=>pairs.reduce((sum,p)=>sum+p[i][k],0)/pairs.length)
  const [ax,az]=mean(0), [bx,bz]=mean(1)
  let dot=0, turn=0
  for (const [[x,z],[u,v]] of pairs) {
    dot+=(x-ax)*(u-bx)+(z-az)*(v-bz)
    turn+=(z-az)*(u-bx)-(x-ax)*(v-bz)
  }
  if (Math.hypot(dot,turn)<.005) throw Error('参考点太近或方向不明确，请重新选点')
  const yaw=Math.atan2(turn,dot)*180/Math.PI
  const apply=([x,z])=>transformPoint([x-ax,z-az],{point:[bx,bz],yaw})
  const [x,z]=apply([pose.x,pose.z])
  const error=Math.sqrt(pairs.reduce((sum,[a,b])=>{
    const [u,v]=apply(a)
    return sum+(u-b[0])**2+(v-b[1])**2
  },0)/pairs.length)
  if (error>.1) console.warn(`配准误差较大：${error.toFixed(3)} m`)
  return {pose:{...pose,x,z,yaw:wrapYaw(pose.yaw+yaw)},error}
}

export function snapOffset(polygon,targets,tolerance) {
  let best
  for (const wall of targets) for (const [[x,z],[u,v]] of edges(wall)) {
    const dx=u-x,dz=v-z,length=dx*dx+dz*dz
    if (!length) continue
    for (const [a,b] of polygon) {
      const t=Math.max(0,Math.min(1,((a-x)*dx+(b-z)*dz)/length))
      const offset=[x+t*dx-a,z+t*dz-b]
      const distance=Math.hypot(...offset)
      if (distance<tolerance) { best=offset; tolerance=distance }
    }
  }
  return best
}
