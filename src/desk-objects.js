import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { byType, openModels } from './desk-config.js'

const ink = '#232938', white = '#fff8e9', metal = '#a8b2b9', mint = '#6bbdaa'
const gold = '#ffb04c', red = '#ee654a', blue = '#357fc2', green = '#348558'
const palette = [gold,red,blue,mint,white,green]
const sources = new Map()
const materialColors = new WeakMap()

async function sourceFor(id) {
  if (!sources.has(id)) {
    const request = new GLTFLoader().loadAsync(`/desk-assets/${id}.glb`).catch(error => {
      sources.delete(id)
      throw error
    })
    sources.set(id,request)
  }
  return sources.get(id)
}

// Normalize a CC0 Poly Haven model into the catalog footprint. Geometry and
// materials are cloned for tinting and disposal; embedded textures stay shared
// with the cached source and are marked so disposal leaves them intact.
export async function loadOpenObject(type,color) {
  const id = openModels[type]
  if (!id) return null
  const item = byType.get(type)
  const source = (await sourceFor(id)).scene
  const tinted = color !== item.color
  const tint = tinted ? new T.Color(color) : null
  const root = new T.Group()
  root.name = `Accessory_${type}`
  const inner = source.clone(true)
  inner.updateMatrixWorld(true)
  const bounds = new T.Box3().setFromObject(inner)
  const size = bounds.getSize(new T.Vector3()), center = bounds.getCenter(new T.Vector3())
  const scale = Math.min((item.w/100)/Math.max(size.x,.001),(item.d/100)/Math.max(size.z,.001))
  inner.scale.multiplyScalar(scale)
  inner.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale)
  inner.traverse(node => {
    if (!node.isMesh) return
    node.geometry = node.geometry.clone()
    const materials = [node.material].flat().map(material => {
      const copy = material.clone()
      for (const texture of Object.values(copy)) {
        if (texture?.isTexture) {
          texture.userData ??= {}
          texture.userData.shared = true
        }
      }
      if (copy.color) {
        materialColors.set(copy,copy.color.clone())
        if (tint) copy.color.multiply(tint)
      }
      return copy
    })
    node.material = Array.isArray(node.material) ? materials : materials[0]
    node.castShadow = true
    node.receiveShadow = true
  })
  root.add(inner)
  return root
}

export function tintOpenObject(root,color,originalColor) {
  const tint = color !== originalColor ? new T.Color(color) : null
  root.traverse(node => {
    if (!node.isMesh) return
    for (const material of [node.material].flat()) {
      const original = materialColors.get(material)
      if (!original || !material.color) continue
      material.color.copy(original)
      if (tint) material.color.multiply(tint)
    }
  })
  return root
}

// Build in centimetres. Batch the small pieces of each finish into one draw.
export function makeObject(type,color) {
  const groups = new Map()
  function part(geometry,finish,x,y,z,rx=0,ry=0,rz=0) {
    if (!groups.has(finish)) groups.set(finish,[])
    geometry.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z)
    groups.get(finish).push(geometry)
  }
  const box = (c,x,y,z,w,h,d,r=0,rx=0,ry=0,rz=0) =>
    part(r ? new RoundedBoxGeometry(w,h,d,1,r) : new T.BoxGeometry(w,h,d),c,x,y,z,rx,ry,rz)
  const cyl = (c,x,y,z,r,h,b=r,rx=0,rz=0) => part(new T.CylinderGeometry(r,b,h,24),c,x,y,z,rx,0,rz)
  const oval = (c,x,y,z,a,b=a,d=a,rz=0,ry=0) => {
    const small = Math.max(a,b,d)<2
    part(new T.SphereGeometry(1,small?10:16,small?7:10).scale(a,b,d),c,x,y,z,0,ry,rz)
  }
  const ring = (c,x,y,z,r,t,rx=0,arc=Math.PI*2) => part(new T.TorusGeometry(r,t,8,32,arc),c,x,y,z,rx)
  const half = Math.PI/2
  const base = () => { cyl(color,0,.7,0,5.5,1.4); cyl(metal,0,6,0,.6,11) }
  const screen = (w,h,y,z) => {
    box(ink,0,y,z,w,h,.8,.35)
    box('#27587a',0,y,z+.41,w-.8,h-.8,.08)
    box(mint,-w*.19,y+h*.19,z+.47,w*.44,h*.07,.05)
    box(white,-w*.25,y+h*.07,z+.47,w*.32,h*.04,.05)
  }
  switch (type) {
    case 'keyboard':
      box(color,0,1,0,36,2,14,.7)
      for (let j=0;j<5;j++) for (let i=0;i<15;i++) {
        if (j===4 && i>3 && i<10) continue
        box(i===0 && !j ? red : i%14===0 || !j ? mint : white,
          (i-7)*2.26,2.28,(j-2)*2.52,2.04,.85,2.18)
      }
      box(white,-1.13,2.28,5.04,13.3,.85,2.18)
      break
    case 'mouse':
      oval(ink,0,.85,0,3.3,.85,5.6)
      oval(color,0,1.9,0,3.45,1.88,5.8)
      box(ink,0,3.44,-1.5,.21,.38,2.7)
      oval(ink,0,3.68,-1.6,.38,.39,.9)
      break
    case 'phone':
      box(color,0,.5,0,8,1,10,.45)
      box(color,0,4,-2,5,8,1,.3)
      screen(7.5,15,9,0)
      box(color,0,1.9,.7,8,1.2,1,.22)
      break
    case 'headset':
      base()
      cyl(metal,0,16,0,.55,11)
      ring(color,0,15,0,7.1,1.1,0,Math.PI)
      for (const s of [-1,1]) {
        cyl(color,s*7.4,11.6,0,4,3,4,0,half)
        cyl(ink,s*5.4,11.6,0,3.8,1.6,3.8,0,half)
      }
      break
    case 'speaker':
      box(color,0,9,0,11,18,11,1.1)
      for (const [y,r] of [[6,4.3],[13.7,2.3]]) {
        cyl(ink,0,y,5.5,r,.6,r,half)
        ring(metal,0,y,5.88,r*.87,.13)
        oval('#505666',0,y,5.8,r*.44,r*.44,.6)
      }
      break
    case 'tablet':
      box(color,0,.65,0,23,1.3,16,.65)
      box(ink,0,1.32,0,22,.1,15)
      box('#295977',0,1.4,0,21,.1,14)
      for (let i=0;i<5;i++) box(palette[i],(i-2)*2,1.48,4.8,1.4,.1,1.4)
      break
    case 'camera':
      box(color,0,4.8,-1.8,13,9.6,5.5,.7)
      box(metal,0,9,-1.8,12,1,5,.3)
      box(ink,0,10,-2,5,2,4,.4)
      cyl(ink,0,4.8,2.6,4,4,4,half)
      ring(metal,0,4.8,4.6,3.5,.25)
      cyl('#194466',0,4.8,4.7,2.8,.3,2.8,half)
      cyl(red,-4,10,-2,1,.8)
      break
    case 'console':
      box(ink,0,1,0,20,2,10.5,.8)
      box('#42638c',0,2,0,15,.1,9)
      for (const s of [-1,1]) {
        box(s<0?color:red,s*10,1,0,4,2,10.5,.8)
        cyl(ink,s*10,2.5,s*2,1.25,1)
        for (let i=0;i<4;i++) cyl(ink,s*10+Math.cos(i*half),2.2,-s*2+Math.sin(i*half),.4,.4)
      }
      break
    case 'drive':
      box(color,0,.65,0,9,1.3,6,.55)
      box(ink,0,.6,3,3,.5,.15)
      box(mint,3,.65,3,.6,.22,.15)
      break
    case 'pencils':
      cyl(color,0,5,0,4,10,3.65)
      cyl(ink,0,10,0,3.55,.1)
      for (let i=0;i<7;i++) {
        const x = 2.5*Math.cos(i*5), z = 2.5*Math.sin(i*5), y = 13+i%4
        cyl(palette[i%6],x,y,z,.48,(y-9)*2)
        cyl('#ebce95',x,2*y-8.4,z,.03,1.4,.5)
      }
      break
    case 'books':
    case 'journal':
      for (let i=0;i<(type==='books'?3:1);i++) {
        const w = type==='books'?20-i:15, d = type==='books'?15-i:21, y = i*3
        const c = [color,red,blue][i]
        box(c,0,y+1.5,0,w,3,d,.32)
        box(white,.2,y+1.5,.02,w-.53,2.35,d+.04)
        box(gold,w*.29,y+3,0,.6,.12,d)
      }
      break
    case 'sticky':
      for (let i=0;i<4;i++) box([mint,red,white,color][i],0,i*.72+.36,0,8,.72,8,.1)
      break
    case 'calendar':
      box(color,0,.45,0,16,.9,8,.2)
      box(color,0,6,0,16,12,1,.4)
      box(white,0,5.5,.6,15,10,.25)
      for (let i=0;i<7;i++) {
        ring(ink,(i-3)*2,11.8,0,.77,.13,0)
        for (let j=0;j<4;j++) box(i>4?red:'#647886',(i-3)*2,2+j*2,.78,.95,.7,.1)
      }
      break
    case 'files':
      for (let i=-1;i<=1;i++) {
        const x = i*5.45
        box(i===0?white:color,x,14,0,5,28,22,.5)
        box(i===0?red:white,x,19,11,3.6,9,.1)
        cyl(ink,x,5,11,1,.3,1,half)
      }
      break
    case 'pencil':
      cyl(color,0,.55,0,.55,13,.55,0,half)
      cyl(red,7,.55,0,.55,1,.55,0,half)
      cyl('#f2d2a7',-7.2,.55,0,.04,1.5,.55,0,half)
      break
    case 'calculator':
      box(color,0,1,0,10,2,15,.65)
      box('#add0b3',0,2,-4.9,8,.2,3.6)
      for (let j=0;j<4;j++) for (let i=0;i<4;i++) box(i===3?gold:white,(i-1.5)*2.2,2.3,j*2.4-1.5,1.8,.6,2)
      break
    case 'tray':
      box(color,0,.55,0,21,1.1,12,.45)
      for (const s of [-1,1]) {
        box(color,s*10,1.5,0,1,3,12,.4)
        box(color,0,1.5,s*5.5,20,3,1,.4)
      }
      break
    case 'mug':
      cyl(color,-1.6,5,0,4.6,10,4)
      ring(color,3,5,0,2.6,.85)
      cyl('#513025',-1.6,10,0,4.1,.12)
      ring(white,-1.6,10,0,4.36,.22,half)
      break
    case 'bottle':
      cyl(color,0,10,0,3.7,20)
      cyl(metal,0,20,0,3.65,1.2)
      cyl(color,0,22.4,0,3.75,3.7)
      break
    case 'takeout':
      cyl(white,0,7,0,4.6,14,3.4)
      cyl(color,0,7,0,4.38,7,3.8)
      cyl(ink,0,14.5,0,4.95,1)
      cyl(ink,0,15.6,0,4,1.2,4.7)
      break
    case 'soda':
      cyl(color,0,6.4,0,3.35,12,3.35)
      for (const y of [.38,12.5]) cyl(metal,0,y,0,3.2,.75)
      ring(white,0,7,0,3.35,.32,half-.35)
      box(ink,0,13,.7,1,.18,2,.09)
      break
    case 'tea':
      oval(color,0,5,0,6,5,6)
      cyl(color,0,9.8,0,3.5,1.3)
      oval(gold,0,11,0,1)
      ring(color,6,6,0,2.9,.6)
      cyl(color,-6,7,0,1.2,7,2.3,0,.72)
      break
    case 'tissue':
      box(color,0,4.6,0,20,9.2,12,1.1)
      box(ink,0,9.2,0,11,.2,2)
      box(white,0,11.2,0,9,5,.4,.15,.18,0,.1)
      break
    case 'fan':
      base()
      cyl(color,0,16,0,8.6,4,8.6,half)
      cyl(ink,0,16,2,7.7,.1,7.7,half)
      for (let i=0;i<5;i++) {
        const a = i*Math.PI*2/5
        oval(white,Math.cos(a)*4,16+Math.sin(a)*4,2.4,3.3,1.85,.55,a+.3)
      }
      cyl(color,0,16,3,2,.8,2,half)
      break
    case 'lamp':
      cyl(color,0,.8,-4,7,1.6)
      cyl(metal,0,16,-4,.65,32)
      cyl(metal,0,32,1,.65,11,.65,half)
      cyl(color,0,29,5,3,9,6)
      cyl(white,0,24.5,5,5.7,.25)
      break
    case 'clock':
      box(color,0,1,0,10,2,6,.6)
      cyl(color,0,7.8,0,6.7,5,6.7,half)
      cyl(white,0,7.8,2.5,5.9,.2,5.9,half)
      box(ink,0,10,2.7,.43,4.6,.2)
      box(ink,1.25,7.1,2.7,.48,3.4,.2,0,0,0,1.1)
      oval(red,0,7.8,2.9,.5)
      break
    case 'plant':
    case 'succulent':
    case 'flowers':
    case 'cactus': {
      const h = type==='flowers'?14:type==='succulent'?6:10
      cyl(color,0,h/2,0,5.4,h,4.2)
      cyl('#503727',0,h,0,5,.18)
      ring(color,0,h,0,5.2,.42,half)
      if (type==='cactus') {
        oval(green,0,16,0,3.2,9,3)
        oval('#63a869',3.9,16,0,1.9,4,2,-.36)
        oval('#5e9d62',-3.7,19,0,1.9,3.8,2,.52)
        oval(red,0,25,0,1.3)
      } else if (type==='flowers') {
        for (let i=0;i<6;i++) {
          const x=5*Math.cos(i*5),z=4*Math.sin(i*5),y=23+i%3*3
          cyl(green,x*.8,(y+h)/2,z*.8,.22,y-h)
          for (let j=0;j<5;j++) oval(i%2?white:red,x*.8+2*Math.cos(j*1.257),y+2*Math.sin(j*1.257),z*.8,1.52)
          oval(gold,x*.8,y,z*.8+1,1.27)
        }
      } else {
        const s = type==='plant'?1:.65
        for (let i=0;i<14;i++) {
          const a=i*2.4, r=(i<8?4.4:2.5)*s
          const leaf = new T.SphereGeometry(1,12,8).scale(2.6*s,5.5*s,1.4*s)
          leaf.rotateZ(i<8?-1.05:-.46).rotateY(-a)
          part(leaf,[green,'#82b552','#398c6c'][i%3],r*Math.cos(a),h+(i<8?3.5:6.5)*s,r*Math.sin(a))
        }
      }
      break
    }
    case 'frame':
      box(color,0,7,0,18,14,1.4,.4)
      box('#96cfe4',0,7,.72,16,12,.1)
      oval(gold,4,10,.81,1.75,1.75,.1)
      oval(green,-2,3,.83,6,2,.15)
      oval(mint,3,2.4,.93,5,1.4,.15)
      box(color,0,1,0,12,2,7,.4)
      break
    case 'globe':
      base()
      oval(color,0,13,0,7.5)
      for (let i=0;i<8;i++) oval('#7db470',6*Math.cos(i*5),13+3*Math.sin(i*9),6*Math.sin(i*5),1.6,2.6,1.6,i)
      ring(gold,0,13,0,7.9,.26,half-.32)
      break
    case 'cube':
      box(ink,0,3,0,5.95,5.95,5.95,.22)
      for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) for (const s of [-1,1]) {
        const c = n=>[color,gold,white,green,blue,'#fc8a31'][(a*7+b*5+n+s+18)%6]
        box(c(0),a*2,3+b*2,3*s,1.83,1.83,.1)
        box(c(1),a*2,3+2.99*s,b*2,1.83,.1,1.83)
        box(c(3),3*s,3+a*2,b*2,.1,1.83,1.83)
      }
      break
    case 'robot':
      box(color,0,5,0,6,6,5,.8)
      box(color,0,11,0,10,6,7,1.5)
      box(ink,0,11,3.45,8,4,.6,.3)
      for (const s of [-1,1]) {
        oval(mint,s*2,11,3.8,.55,.9,.2)
        box(ink,s*2,1.2,0,3,2.4,5,.5)
        box(metal,s*4.1,5,0,2,5,3,.6)
      }
      break
    case 'lantern':
      cyl(white,0,6,0,3,12,5)
      part(new T.SphereGeometry(8,24,12,0,Math.PI*2,0,half),color,0,10,0)
      cyl(white,0,10,0,7.9,.3)
      break
    default: throw new Error('未知桌面物品')
  }
  const root = new T.Group()
  root.name = `Accessory_${type}`
  for (const [finish,pieces] of groups) {
    const indexed = pieces.every(g=>g.index)
    const geometries = indexed ? pieces : pieces.map(g=>g.index?g.toNonIndexed():g)
    const geometry = mergeGeometries(geometries)
    geometry.deleteAttribute('uv')
    geometry.scale(.01,.01,.01)
    const material = new T.MeshStandardMaterial({color:finish,roughness:finish===metal ? .33 : .58,metalness:finish===metal ? .65 : 0})
    const mesh = new T.Mesh(geometry,material)
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
  return root
}
