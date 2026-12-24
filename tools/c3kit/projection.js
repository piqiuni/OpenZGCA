import { WebIO } from '@gltf-transform/core'
import { Vector3, Matrix4 } from 'three'
import { crc32, deflateSync } from 'node:zlib'
import { transformPoint } from '../../src/floor-layout.js'

// Orthographic height maps. No GL context, textures, browser or native image modules on the client.
function frame(points, resolution, margin) {
  let x=Infinity,z=Infinity,right=-Infinity,bottom=-Infinity
  for (const [u,v] of points) {
    x=Math.min(x,u); z=Math.min(z,v)
    right=Math.max(right,u); bottom=Math.max(bottom,v)
  }
  const step=Math.max(.005,(Math.max(right-x,bottom-z)+2*margin)/resolution)
  return {x:x-margin,z:z-margin,step,w:Math.ceil((right-x+2*margin)/step),h:Math.ceil((bottom-z+2*margin)/step)}
}

function uint(n) {
  const b=Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}

function png({w,h},pixels) {
  const chunk=(name,data)=>{
    const body=Buffer.concat([Buffer.from(name),data])
    return Buffer.concat([uint(data.length),body,uint(crc32(body))])
  }
  const rows=Buffer.alloc((4*w+1)*h)
  for (let i=0;i<h;i++) pixels.copy(rows,i*(4*w+1)+1,i*w*4,(i+1)*w*4)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([uint(w),uint(h),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))])
}

export async function project(glb,subject=false) {
  const io=new WebIO(), data=await io.binaryToJSON(glb)
  if (data.json.buffers?.some(b=>b.uri) || data.json.images?.some(i=>i.uri)) throw Error('模型含外部资源')
  const doc=await io.readJSON(data)
  const meshes=[], bounds=[]
  let budget=0
  doc.getRoot().listScenes()[0].traverse(node=>{
    if (!node.getMesh()) return
    const matrix=new Matrix4().fromArray(node.getWorldMatrix())
    for (const p of node.getMesh().listPrimitives()) {
      const attr=p.getAttribute('POSITION'), indices=p.getIndices()?.getArray()
      budget+=attr.getCount()+(indices?.length || 0)
      if (budget>6000000 || p.getMode()!==4) throw Error('投影需要轻量三角网格')
      const vertices=Array.from({length:attr.getCount()},(_,i)=>{
        const {x,y,z}=new Vector3().fromArray(attr.getElement(i,[])).applyMatrix4(matrix)
        if (![x,y,z].every(Number.isFinite)) throw Error('无效顶点')
        bounds.push([x,z])
        return [x,z,y]
      })
      meshes.push({vertices,indices})
    }
  })
  if (!bounds.length) throw Error('模型没有可投影几何')
  const box=frame(bounds,subject?800:1200,.03), {x,z,w,h,step}=box
  const heights=new Float32Array(w*h).fill(-Infinity)
  let rasterBudget=0
  for (const {vertices,indices} of meshes) {
    for (const p of vertices) { p[0]=(p[0]-x)/step; p[1]=(p[1]-z)/step }
    const at=i=>vertices[indices?indices[i]:i]
    for (let i=0;i<(indices?.length ?? vertices.length);i+=3) {
      const a=at(i),b=at(i+1),c=at(i+2)
      const [ax,az,ay]=a, dx=b[0]-ax,dz=b[1]-az,ex=c[0]-ax,ez=c[1]-az
      const det=dx*ez-dz*ex
      if (!det) continue
      const right=Math.max(ax,b[0],c[0]), bottom=Math.max(az,b[1],c[1])
      const left=Math.floor(Math.min(ax,b[0],c[0]))
      rasterBudget+=(Math.ceil(right)-left)*(Math.ceil(bottom)-Math.floor(Math.min(az,b[1],c[1])))
      if (rasterBudget>100000000) throw Error('俯视投影计算量过大，请先简化模型')
      for (let v=Math.floor(Math.min(az,b[1],c[1]));v<bottom;v++) for (let u=left;u<right;u++) {
        const s=((u+.5-ax)*ez-(v+.5-az)*ex)/det,t=(dx*(v+.5-az)-dz*(u+.5-ax))/det
        if (s<0 || t<0 || s+t>1) continue
        const y=ay+s*(b[2]-ay)+t*(c[2]-ay)
        if (y<=2.15 && y>heights[v*w+u]) heights[v*w+u]=y
      }
    }
  }
  const pixels=Buffer.alloc(4*w*h)
  for (let i=0;i<heights.length;i++) {
    if (!Number.isFinite(heights[i])) continue
    const shade=Math.min(1,Math.max(0,heights[i]/2.15))
    const edge=Math.abs(heights[i]-heights[i-1])>.1 || Math.abs(heights[i]-heights[i-w])>.1
    const rgb=subject?[245,150-shade*70,55]:[172-shade*130,208-shade*94,206-shade*72]
    for (let k=0;k<3;k++) pixels[i*4+k]=rgb[k]*(edge ? .65 : 1)
    pixels[i*4+3]=255
  }
  if (!pixels.some(Boolean)) throw Error('2.15 m 剖切下没有可见几何')
  return {...box,pixels}
}

export function image(layer) {
  const {pixels,...box}=layer
  return {...box,src:'data:image/png;base64,'+png(box,pixels).toString('base64')}
}

// Inverse sample rotated layers at the floor's resolution. Local origin stays fixed.
function paint(canvas,layer,pose) {
  const {x,z,step,w,h,pixels}=canvas
  const [u,v]=pose.point, angle=pose.yaw*Math.PI/180,scale=pose.scale ?? 1
  const c=Math.cos(angle)/scale,s=Math.sin(angle)/scale
  const corners=[[0,0],[0,layer.h],[layer.w,0],[layer.w,layer.h]].map(([i,j])=>
    transformPoint([layer.x+i*layer.step,layer.z+j*layer.step],pose))
  const left=Math.max(0,Math.floor((Math.min(...corners.map(p=>p[0]))-x)/step))
  const top=Math.max(0,Math.floor((Math.min(...corners.map(p=>p[1]))-z)/step))
  const right=Math.min(w,(Math.max(...corners.map(p=>p[0]))-x)/step)
  const bottom=Math.min(h,(Math.max(...corners.map(p=>p[1]))-z)/step)
  for (let j=top;j<bottom;j++) for (let i=left;i<right;i++) {
    const dx=x+(i+.5)*step-u,dz=z+(j+.5)*step-v
    const a=Math.floor((c*dx-s*dz-layer.x)/layer.step),b=Math.floor((s*dx+c*dz-layer.z)/layer.step)
    if (a<0 || b<0 || a>=layer.w || b>=layer.h) continue
    const offset=(b*layer.w+a)*4
    if (layer.pixels[offset+3]) pixels.writeUInt32BE(layer.pixels.readUInt32BE(offset),4*(j*w+i))
  }
}

export function floorMap(polygon) {
  const box=frame(polygon,2000,3), {x,z,w,h,step}=box
  const pixels=Buffer.alloc(w*h*4)
  for (let j=0;j<h;j++) {
    const v=z+step*(j+.5), cuts=[]
    polygon.forEach(([a,b],k)=>{
      const [c,d]=polygon.at(k-1)
      if ((b>v)!==(d>v)) cuts.push(a+(c-a)*(v-b)/(d-b))
    })
    cuts.sort((a,b)=>a-b)
    let k=0
    for (let i=0;i<w;i++) {
      const u=x+step*(i+.5)
      while (u>cuts[k]) k++
      const grid=Math.min(Math.abs(u-Math.round(u)),Math.abs(v-Math.round(v)))<step*.45
      pixels.writeUInt32BE(k%2 ? (grid?0xd9e7e5ff:0xf1f8f6ff) : 0xfafbfaff,(j*w+i)*4)
    }
  }
  return {...box,pixels}
}

export function outline(canvas,polygon,color=0x26877dff) {
  for (const [k,[a,b]] of polygon.entries()) {
    const [c,d]=polygon.at(k-1), n=Math.ceil(Math.hypot(c-a,d-b)/canvas.step)
    for (let i=0;i<=n;i++) {
      const t=i/(n || 1)
      const x=Math.floor((a+(c-a)*t-canvas.x)/canvas.step),z=Math.floor((b+(d-b)*t-canvas.z)/canvas.step)
      for (let j=z-1;j<=z+1;j++) if (j>=0 && j<canvas.h && x>0 && x<canvas.w-1) {
        for (let u=x-1;u<=x+1;u++) canvas.pixels.writeUInt32BE(color,4*(j*canvas.w+u))
      }
    }
  }
}

export function composite(base,subject,pose) {
  const canvas={...base,pixels:Buffer.from(base.pixels)}
  paint(canvas,subject,pose)
  return png(canvas,canvas.pixels)
}

export {paint}
