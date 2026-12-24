import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { getRenderer } from './renderer.js'
import map from '../maps/zgca/map.json'
import {boundary,detailBoundary,regionFeatures,northAzimuth} from '../maps/zgca/model/src/region-plan.js'
import {routes} from '../maps/zgca/model/src/sky-plan.js'
import { apiUrl } from '../api.js'
import { elevationOf } from '../maps/zgca/model/src/court-levels.js'
import { createCampusWalk } from './campus-walk.js'

const $ = id => document.getElementById(id)
const host = $('viewport')
const camera = new T.PerspectiveCamera(51, 1, .085, 3200)
const vec = new T.Vector3()
let renderer, controls, terrain, dorm, current, scheduled, loadingRoom, campusWalk
let mode = 'cut'
let smartHome, walk
let lastCamY = 10, inDampingUpdate = false, dirtyWhileOccluded = false, dragging = false, lastNorthTf = ''
let viewW = 0, viewH = 0, footerH = 0, toolsW = 0
let roomModeToken = 0
let flyFrame = null, flyCancel = null
let gltfModPromise
const getGLTFLoader = () => (gltfModPromise ??= import('three/addons/loaders/GLTFLoader.js').then(m => m.GLTFLoader))
let smartModPromise
const getSmartHomeMod = () => (smartModPromise ??= import('./smart-home.js'))
let walkModPromise
const getRoomWalkMod = () => (walkModPromise ??= import('./room-walk.js'))
export function getCameraState() {
  return {
    pos: camera.position.toArray(),
    target: controls?.target.toArray() || null,
    scene: current?.id || null,
    groundAtCam: terrain?.groundAt ? terrain.groundAt(camera.position.x, camera.position.z, 0) : null,
  }
}
const community = new T.Group()
const indoor = new T.Group(), cutMaterials = new Map()
let floorVersion=0
const patchedSource = new Map()
let preview, previewVersion = 0, catalogueVersion = 0
const layoutCache=new Map()
let versions={}
let goVersion=0
export function setPreviewVersions(next={}) {
  versions=next
}
export function layoutKey(url) {
  return versions[url] ? `${url}?v=${encodeURIComponent(versions[url])}` : url
}

function disposeLayout(ready) {
  Promise.resolve(ready).then(group => dispose(group),()=>{})
}

// Keep decoded GLBs per page. Each view needs independent clipping planes and transforms.
export function prepareLayout(url) {
  const key=layoutKey(url)
  let ready=layoutCache.get(key)
  if (ready) layoutCache.delete(key)
  else ready=loadContribution(url).catch(error=>{
    if (layoutCache.get(key)===ready) layoutCache.delete(key)
    throw error
  })
  layoutCache.set(key,ready)
  if (layoutCache.size>6) {
    const [evicted,group]=layoutCache.entries().next().value
    layoutCache.delete(evicted)
    disposeLayout(group)
  }
  return ready
}

export async function loadLayout(url) {
  const group=(await prepareLayout(url)).clone()
  group.traverse(o=>{
    if (!o.isMesh) return
    if (o.geometry) o.geometry=o.geometry.clone()
    if (!o.material) return
    const copy=m=>{
      const next=m.clone()
      for (const [key,value] of Object.entries(m)) if (value?.isTexture) next[key]=value.clone()
      return next
    }
    o.material=Array.isArray(o.material)?o.material.map(copy):copy(o.material)
  })
  return group
}

export async function loadContribution(url) {
  if (!/^\/api\/(?:files\/[\w-]+\/[\w-]+|floor-previews\/[a-f0-9]{64})$/.test(url)) throw new Error('模型地址无效')
  const res = await fetch(apiUrl(layoutKey(url)))
  if (!res.ok) throw new Error('无法读取模型，请检查登录状态')
  return parseContribution(await res.arrayBuffer())
}

export async function parseContribution(bytes) {
  const manager = new T.LoadingManager()
  manager.setURLModifier(path => {
    if (!path.startsWith('blob:')) throw new Error('仅支持内嵌资源')
    return path
  })
  const GLTFLoader = await getGLTFLoader()
  const {scene} = await new GLTFLoader(manager).parseAsync(bytes, '')
  const box = new T.Box3().setFromObject(scene)
  const size = box.getSize(new T.Vector3()).length()
  if (!Number.isFinite(size) || size <= 0) throw new Error('模型尺寸无效')
  const group = new T.Group()
  group.add(scene)
  return group
}

export function dispose(group) {
  group.removeFromParent()
  group.traverse(o => {
    o.geometry?.dispose()
    for (const mat of [o.material].flat().filter(Boolean)) {
      for (const texture of Object.values(mat)) if (texture?.isTexture) texture.dispose()
      mat.dispose()
    }
  })
}

function placeModel(group, point, transform) {
  group.position.fromArray(point.target)
  group.position.y += transform.lift
  group.rotation.y = T.MathUtils.degToRad(transform.yaw)
  group.scale.setScalar(transform.scale)
  if (renderer) renderer.shadowMap.needsUpdate = true
  redraw()
}

export function placeFloorModel(group,item,base,clipped=true) {
  const [x,z]=item.center, y=base+(item.height ?? 0)
  group.position.set(x,y,z)
  group.rotation.y=T.MathUtils.degToRad(item.yaw)
  group.scale.setScalar(item.scale ?? 1)
  const slice=y+2.15*group.scale.x
  const planes=clipped ? [new T.Plane(new T.Vector3(0,-1,0),slice)] : []
  group.traverse(o=>{
    if (!o.isMesh) return
    o.userData.pin=item.id
    o.userData.slice=clipped ? slice : Infinity
    for (const mat of [o.material].flat()) mat.clippingPlanes=planes
  })
}

let floorPlaces=[], activeFloor, floorPending=false
function clearFloor() {
  floorVersion++
  if (floorPending) $('loading').hidden=true
  floorPending=false
  activeFloor=null
  for (const [mesh,material] of cutMaterials) {
    mesh.material.dispose()
    mesh.material=material
  }
  cutMaterials.clear()
  for (const group of [...indoor.children]) dispose(group)
  if (renderer) renderer.shadowMap.needsUpdate = true
  delete host.dataset.floor
}

async function showFloor(place) {
  if (activeFloor===place) return
  clearFloor()
  activeFloor=place
  floorPending=true
  const version=floorVersion
  const {floor,items}=place, base=elevationOf(floor)
  $('loading').textContent='正在载入楼层布局'
  $('loading').hidden=false
  const results=await Promise.allSettled(items.map(item=>loadLayout(item.modelUrl)))
  if (version!==floorVersion || results.some(r=>r.status==='rejected')) {
    for (const r of results) if (r.status==='fulfilled') dispose(r.value)
    if (version===floorVersion) {
      floorPending=false
      activeFloor=null
      error(new Error('楼层布局加载失败'))
    }
    return
  }
  // Only cut the selected building. Materials are otherwise shared across the campus.
  renderer.localClippingEnabled=true
  const planes=[new T.Plane(new T.Vector3(0,-1,0),base+.04)]
  for (const mesh of terrain.source.children) {
    if (!mesh.isMesh || mesh.userData.group!==`${floor.parentId.toUpperCase()} · court`) continue
    cutMaterials.set(mesh,mesh.material)
    mesh.material=mesh.material.clone()
    mesh.material.clippingPlanes=planes
  }
  results.forEach(({value},i)=>{
    placeFloorModel(value,items[i],base)
    indoor.add(value)
  })
  $('loading').hidden=true
  floorPending=false
  host.dataset.floor=floor.id
  redraw(true)
}

// Zoom-to-cursor can move the camera far from the orbit target. Intersect the
// viewing ray with the storey itself, with a wider exit range to avoid flicker.
const sight=new T.Vector3()
function clampCampusCamera() {
  if (!controls || current?.id === 'dorm' || !terrain || campusWalk?.active) return
  controls.target.x = T.MathUtils.clamp(controls.target.x, -1150, 1550)
  controls.target.z = T.MathUtils.clamp(controls.target.z, -750, 850)
  if (camera.position.y > 26 && controls.target.y >= 0) {
    lastCamY = camera.position.y
    return
  }
  const getGround = (x, z, feet) =>
    terrain.groundAt ? terrain.groundAt(x, z, feet) : terrain.height(x, z)
  const targetFeet = controls.target.y < -0.6 ? -0.61 : 0
  const minTargetY = Math.min(0, getGround(controls.target.x, controls.target.z, targetFeet))
  if (controls.target.y < minTargetY) controls.target.y = minTargetY
  const allowSubgrade = controls.target.y < -0.6 || lastCamY < -0.6
  const camFloor = getGround(camera.position.x, camera.position.z, allowSubgrade ? -0.61 : 0)
  const minCamY = camFloor + Math.max(0.45, camera.near * 2.5)
  if (camera.position.y < minCamY) {
    camera.position.y = minCamY
    camera.lookAt(controls.target)
  }
  lastCamY = camera.position.y
}
function followFloor() {
  if (!floorPlaces.length || current?.floor || current?.exterior || !current || current?.id==='dorm' || campusWalk?.active) return
  camera.getWorldDirection(sight)
  let nearest, distance=Infinity
  for (const place of floorPlaces) {
    const [x,y,z]=place.target, eye=camera.position
    const range=place===activeFloor?95:74
    if (eye.y<y-3 || Math.hypot(eye.x-x,eye.z-z,eye.y-y)>range) continue
    const t=Math.max(0,Math.min(range,(x-eye.x)*sight.x+(y-eye.y)*sight.y+(z-eye.z)*sight.z))
    const d=Math.hypot(eye.x+t*sight.x-x,eye.z+t*sight.z-z,eye.y+t*sight.y-y)
    const over=insidePolygon([eye.x,eye.z],place.floor.polygon)
    if (d<distance && (over || d<(place===activeFloor?39:28))) {
      distance=d
      nearest=place
    }
  }
  if (nearest && nearest!==activeFloor) showFloor(nearest)
  else if (!nearest && activeFloor) clearFloor()
}

function insidePolygon([x,z], polygon) {
  let inside = false
  for (let i=0, j=polygon.length-1; i<polygon.length; j=i++) {
    const [xi,zi] = polygon[i], [xj,zj] = polygon[j]
    if ((zi>z) !== (zj>z) && x < (xj-xi)*(z-zi)/(zj-zi)+xi) inside = !inside
  }
  return inside
}

function restoreSourcePatches() {
  for (const [mesh,visible] of patchedSource) mesh.visible = visible
  patchedSource.clear()
}

function applySourcePatches(tasks, spaces) {
  restoreSourcePatches()
  const revisions = tasks.filter(t => t.sourceEdit).map(task => {
    const space = spaces.find(s => s.id === task.spaceId)
    const point = task.point?.target
    return {polygon:space?.kind==='zone' ? null : space?.polygon, radius:space?.kind==='zone' ? 36 : 18,
      x:point?.[0], z:point?.[2]}
  })
  if (!revisions.length) {
    host.dataset.sourcePatches = '0'
    return
  }
  const box = new T.Box3(), size = new T.Vector3(), center = new T.Vector3()
  for (const mesh of terrain.source.children) {
    if (!mesh.isMesh || !mesh.visible) continue
    box.setFromObject(mesh)
    if (box.isEmpty()) continue
    box.getSize(size)
    // Keep broad flat site layers visible; revisions replace vertical structures.
    if (size.y < 1.5) continue
    box.getCenter(center)
    if (!revisions.some(r => r.polygon ? insidePolygon([center.x,center.z],r.polygon) :
      r.x!=null && Math.hypot(center.x-r.x,center.z-r.z)<=r.radius)) continue
    patchedSource.set(mesh,mesh.visible)
    mesh.visible = false
  }
  host.dataset.sourcePatches = patchedSource.size
  redraw(true)
}

export async function refreshModels(catalogue,knownRows) {
  if (!terrain) return
  const version = ++catalogueVersion
  const read=async path=>{
    const res=await fetch(apiUrl(path))
    if (!res.ok) throw Error('读取校园布局失败')
    return res.json()
  }
  const [rows,{spaces=[],previews=[],layoutCopies={},previewVersions}]=await Promise.all([
    knownRows || read('/api/tasks'),catalogue || read('/api/spaces')])
  setPreviewVersions(previewVersions)
  const tasks = rows.filter(t => t.status === 'done' && t.openSource !== false && t.scope !== 'interior' && t.modelUrl && t.point && t.transform)
  if (version !== catalogueVersion) return
  const entries=[...previews,...rows.filter(t=>t.status==='done' && t.scope==='interior' && t.floorPlacement && t.modelUrl && !previews.some(p=>p.ownTask===t.id))
    .map(t=>({...t.floorPlacement,spaceId:t.spaceId,modelUrl:layoutCopies[t.modelUrl] || t.modelUrl}))]
  const floors=[]
  for (const floor of spaces.filter(s=>s.kind==='floor' && ['c7','c8'].includes(s.parentId))) {
    const items=entries.filter(p=>p.spaceId===floor.id).map(p=>({...p,center:p.point}))
    if (!items.length) continue
    const bounds=new T.Box2().setFromPoints(items.flatMap(p=>p.polygon.map(q=>new T.Vector2(...q))))
    const center=bounds.getCenter(new T.Vector2()), size=bounds.getSize(new T.Vector2())
    floors.push({id:floor.id,name:`${floor.parentId.toUpperCase()} · ${floor.level} 层`,floor,items,
      target:[center.x,elevationOf(floor)+1,center.y],orbit:[.25,1.15,Math.max(14,size.length()*1.42/Math.min(1,camera.aspect))]})
  }
  floorPlaces=floors
  if (!floors.length && activeFloor) clearFloor()
  const scheduleIdle = window.requestIdleCallback || (fn => setTimeout(fn, 800))
  scheduleIdle(() => {
    for (const item of entries.slice(0,3)) prepareLayout(item.modelUrl).catch(()=>{})
  })
  host.dispatchEvent(new CustomEvent('floorplaces',{detail:floors}))
  if (current?.floor) {
    const updated=floors.find(p=>p.id===current?.id)
    if (updated) showFloor(updated)
    else clearFloor()
  }
  applySourcePatches(tasks,spaces)
  for (const model of [...community.children]) {
    if (!tasks.some(t => t.modelUrl === model.name)) dispose(model)
  }
  redraw()
  const loads = new Map()
  const results = await Promise.allSettled(tasks.map(async task => {
    let model = community.children.find(o => o.name === task.modelUrl)
    if (model) return {task,model,fresh:false}
    let request = loads.get(task.modelUrl)
    if (!request) {
      request = loadContribution(task.modelUrl)
      loads.set(task.modelUrl,request)
    }
    model = await request
    model.name = task.modelUrl
    return {task,model,fresh:true}
  }))
  if (version !== catalogueVersion) {
    const stale = new Set()
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.fresh) stale.add(result.value.model)
    }
    for (const model of stale) dispose(model)
    return
  }
  for (const result of results) {
    if (result.status === 'rejected') {
      console.warn('共建模型载入失败',result.reason?.message || result.reason)
      continue
    }
    const {task,model} = result.value
    if (!model.parent) community.add(model)
    model.position.fromArray(task.point.target)
    model.position.y += task.transform.lift
    model.rotation.y = T.MathUtils.degToRad(task.transform.yaw)
    model.scale.setScalar(task.transform.scale)
  }
  host.dataset.models = community.children.length
  redraw(true)
}

export function stopPreview() {
  ++previewVersion
  if (preview) dispose(preview)
  preview = null
  delete host.dataset.preview
  redraw(true)
}

// Capture an isolated comparison against the bundled campus, without changing the visitor's camera.
export async function captureExample(point, task) {
  await loadCampus()
  if (!terrain) throw Error('校园场景暂不可用')
  const model = task && await loadContribution(task.modelUrl)
  const scene = terrain.scene
  const target = new T.WebGLRenderTarget(960,600,{colorSpace:T.SRGBColorSpace})
  const previous = renderer.getRenderTarget()
  const hidden = [preview,community].filter(o=>o?.visible)
  const cam = new T.PerspectiveCamera(48,1.6,.08,3200)
  const center = new T.Vector3().fromArray(point.target)
  let distance = point.orbit[2]
  function shoot(elevation, angle) {
    cam.position.setFromSphericalCoords(distance,Math.PI/2-elevation,angle).add(center)
    cam.lookAt(center)
    cam.updateMatrixWorld()
    terrain.update(0,cam)
    renderer.setRenderTarget(target)
    renderer.render(scene,cam)
    const {width,height} = target
    const bytes = new Uint8Array(width*height*4)
    renderer.readRenderTargetPixels(target,0,0,width,height,bytes)
    const result = document.createElement('canvas')
    result.width=width
    result.height=height
    const ctx = result.getContext('2d')
    const image = ctx.createImageData(width,height)
    for (let row=0;row<height;row++) {
      image.data.set(bytes.subarray(row*width*4,(row+1)*width*4),(height-row-1)*width*4)
    }
    ctx.putImageData(image,0,0)
    return result.toDataURL('image/webp',.9)
  }
  try {
    for (const o of hidden) o.visible = false
    if (!model) return {photo:shoot(point.orbit[1],point.orbit[0])}
    placeModel(model,point,task.transform)
    const bounds = new T.Box3().setFromObject(model)
    bounds.getCenter(center)
    distance = Math.max(2,bounds.getSize(new T.Vector3()).length()*1.6)
    const before = shoot(.65,point.orbit[0])
    scene.add(model)
    return {before,after:shoot(.65,point.orbit[0]),photo:shoot(.27,point.orbit[0]+.35)}
  } finally {
    if (model) dispose(model)
    for (const o of hidden) o.visible = true
    renderer.setRenderTarget(previous)
    target.dispose()
    terrain.update(performance.now()*.001,camera)
    redraw()
  }
}

export async function previewModel(url, point, transform) {
  stopPreview()
  const version = previewVersion
  if (!terrain) throw new Error('请等待校园加载完成')
  const result = await loadContribution(url)
  if (version !== previewVersion) { dispose(result); return }
  preview = result
  terrain.scene.add(preview)
  adjustPreview(point, transform, true)
  host.dataset.preview = 'ready'
}

export async function previewModelBytes(bytes, point, transform) {
  stopPreview()
  const version = previewVersion
  if (!terrain) throw new Error('请等待校园加载完成')
  const result = await parseContribution(bytes)
  if (version !== previewVersion) { dispose(result); return }
  preview = result
  terrain.scene.add(preview)
  adjustPreview(point, transform, true)
  host.dataset.preview = 'ready'
}

export function adjustPreview(point, transform, focus = false) {
  if (!preview) return
  placeModel(preview,point,transform)
  if (!focus) return
  const bounds = new T.Box3().setFromObject(preview)
  const size = bounds.getSize(new T.Vector3()).length()
  const distance = Math.min(800, Math.max(2, size * 1.65 / Math.min(1,camera.aspect)))
  bounds.getCenter(controls.target)
  camera.position.setFromSphericalCoords(distance, 1, point.orbit[0]).add(controls.target)
  controls.update()
}

function draw() {
  scheduled = false
  const occluded = Boolean((
    $('atlas') && !$('atlas').hidden
  ) || (
    $('featurePage') && !$('featurePage').hidden
  ) || $('deskStudio')?.open || $('localAlignment')?.open || $('examplesDialog')?.open)
  if (occluded) {
    dirtyWhileOccluded = true
    return
  }
  if (!current) return
  if (!renderer || !$('still').hidden || renderer.getContext().isContextLost()) return
  const scene = current?.id === 'dorm' ? dorm : terrain?.scene
  if (!scene) return
  // Resizing clears the drawing buffer. Always paint before yielding to the browser.
  const ratio = degraded ? Math.min(0.85, nativeRatio() * 0.78) : nativeRatio()
  if (!dragging && renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
  if (controls?.enabled && controls.enableDamping && !campusWalk?.active) {
    inDampingUpdate = true
    const moved = controls.update()
    inDampingUpdate = false
    clampCampusCamera()
    if (moved) redraw()
  }
  camera.updateMatrixWorld()
  if (scene !== dorm) {
    // Give distant court markings enough depth precision without clipping close-ups.
    if (!campusWalk?.active && controls) {
      const near=Math.max(.085,(camera.position.y-80)*.025)
      if(camera.near!==near){camera.near=near;camera.updateProjectionMatrix()}
    }
    followFloor()
    terrain.update(performance.now() * .001, camera)
  }
  const renderStarted = performance.now()
  renderer.shadowMap.enabled = scene === dorm ? true : !terrain?.lite
  renderer.render(scene, camera)
  noteRenderTime(performance.now() - renderStarted)
  if (mode === 'smart') smartHome?.project(camera, host.clientWidth, host.clientHeight)
  if (mode === 'walk') walk?.project()
  if (host.dataset.scene !== current?.id) {
    $('loading').hidden = true
    host.dataset.scene = current?.id
  }
  if (scene === dorm) return
  const northTf = `rotate(${(controls.getAzimuthalAngle()-northAzimuth).toFixed(4)}rad)`
  if (northTf !== lastNorthTf) {
    lastNorthTf = northTf
    $('north').style.transform = northTf
  }
  if ($('pins').hidden || campusWalk?.active) return
  const occupied = []
  const w = viewW, h = viewH, bottom = h - footerH
  const candidates = []
  const overview = current.overview && current.overview!=='bridge' && controls.getDistance()>850
  const setPinHidden = (pin, next) => {
    if (pin._hid !== next) {
      pin._hid = next
      pin.hidden = next
    }
  }
  for (const pin of $('pins').children) {
    if(!pin.dataset.point && Boolean(pin.dataset.region)!==Boolean(overview)){
      setPinHidden(pin, true)
      continue
    }
    const p = pin.place
    vec.fromArray(p.target).project(camera)
    candidates.push({pin,x:(1 + vec.x) * w / 2,y:(1 - vec.y) * h / 2,depth:vec.z})
  }
  candidates.sort((a,b) => (b.pin.dataset.point ? 1 : 0) - (a.pin.dataset.point ? 1 : 0) || a.depth - b.depth)
  for (const {pin,x,y,depth} of candidates) {
    if(pin.dataset.region){
      const hideOut=depth>1||depth< -1||x<6||x>w-6||y<46||y>bottom+28
      setPinHidden(pin, hideOut)
      if(hideOut)continue
      if (!pin._posInit) {
        pin.style.left = '0'
        pin.style.top = '0'
        pin._posInit = true
      }
      pin._halfW ??= pin.offsetWidth / 2 || 48
      const half = pin._halfW
      const left=T.MathUtils.clamp(x,half+6,w-half-6-(toolsW+20))
      const hideOcc=occupied.some(([a,b])=>Math.abs(left-a)<100&&Math.abs(y-b)<35)
      setPinHidden(pin, hideOcc)
      if(!hideOcc){
        occupied.push([left,y])
        const qx=Math.round(x*2)/2,qy=Math.round(y*2)/2,ql=Math.round(left*2)/2
        const shift=`${ql-qx}px`
        if (pin._shift !== shift) {
          pin._shift = shift
          pin.style.setProperty('--shift',shift)
        }
        const tf=`translate3d(${qx}px,${qy}px,0) translate(calc(-50% + ${shift}),calc(-100% - 16px))`
        if (pin._tf !== tf) {
          pin._tf = tf
          pin.style.transform = tf
        }
      }
      continue
    }
    const hidden = current.floor || activeFloor || scene === dorm || depth > 1 || depth < -1 || x < 67 || x > w - 105 ||
      y < 112 || y > bottom || (!pin.dataset.point && controls.getDistance() < 65) ||
      (!pin.dataset.point && occupied.some(([a,b]) => Math.abs(x-a) < 144 && Math.abs(y-b) < 64))
    setPinHidden(pin, hidden)
    if (hidden) continue
    occupied.push([x,y])
    if (!pin._posInit) {
      pin.style.left = '0'
      pin.style.top = '0'
      pin._posInit = true
    }
    const qx=Math.round(x*2)/2,qy=Math.round(y*2)/2
    const tf=`translate3d(${qx}px,${qy}px,0) translate(-50%,calc(-100% - 16px))`
    if (pin._tf !== tf) {
      pin._tf = tf
      pin.style.transform = tf
    }
    const zi=String(Math.round((10-depth)*100))
    if (pin._zi !== zi) {
      pin._zi = zi
      pin.style.zIndex = zi
    }
  }
}

function redraw(shadow = false) {
  if (shadow === true && renderer) renderer.shadowMap.needsUpdate = true
  if (!scheduled) requestAnimationFrame(draw)
  scheduled = true
}

let qualityTimer = 0, slowSamples = 0, degraded = false, lastSlowFrame = 0
const nativeRatio = () => Math.min(window.devicePixelRatio, (navigator.hardwareConcurrency || 8) <= 4 ? 1 : 1.25)
function motionRedraw() {
  redraw()
}
function scheduleQualityRestore() {
  clearTimeout(qualityTimer)
  qualityTimer = setTimeout(() => {
    qualityTimer = 0
    if (performance.now()-lastSlowFrame >= 900) restoreQuality()
    else scheduleQualityRestore()
  },900)
}
function noteRenderTime(elapsed) {
  if (elapsed > 32 || (mode === 'walk' && elapsed > 28)) {
    lastSlowFrame = performance.now()
    scheduleQualityRestore()
    if (!degraded && ++slowSamples >= 5) {
      degraded = true
      slowSamples = 0
      if (!dragging) redraw()
    }
  } else if (!degraded) {
    slowSamples = Math.max(0,slowSamples-1)
  }
}
function restoreQuality() {
  clearTimeout(qualityTimer)
  qualityTimer = 0
  slowSamples = 0
  degraded = false
  if (renderer && renderer.getPixelRatio() !== nativeRatio()) redraw()
}
function size() {
  const { clientWidth: w, clientHeight: h } = host
  viewW = w
  viewH = h
  footerH = document.querySelector('footer')?.offsetHeight || 0
  toolsW = $('tools')?.offsetWidth || 0
  if (!renderer || w === 0 || h === 0) return
  for (const pin of $('pins').children) pin._halfW = null
  renderer.setPixelRatio(degraded ? Math.min(0.85, nativeRatio() * 0.78) : nativeRatio())
  renderer.setSize(w, h)
  camera.aspect = w / h
  if (mode === 'walk') walk?.resize()
  campusWalk?.resize()
  camera.updateProjectionMatrix()
  if(current?.overview && !campusWalk?.active) reset()
  redraw()
}

// Fit both the boundary and roof vertices inside the unobstructed viewport.
function overviewOrbit(view){
  const w=host.clientWidth,h=host.clientHeight
  const bridge=view==='bridge'
  const points=bridge?routes.flatMap(r=>r.points.map(([x,z])=>new T.Vector3(x,9.32,z))):[
    ...boundary.map(([x,z])=>new T.Vector3(x,0,z)),
    ...detailBoundary.map(([x,z])=>new T.Vector3(x,0,z)),
    ...regionFeatures.flatMap(f=>f.polygon.map(([x,z])=>new T.Vector3(x,f.height,z))),
  ]
  const top=Math.min(h*.24,$('finder').offsetTop+56)
  const bottom=Math.min(h*.36,document.querySelector('footer').offsetHeight-20)
  const side=Math.min(w*.2,$('tools').offsetWidth+28)
  const portrait=w-side<h-top-bottom
  const a=view==='north'?northAzimuth:portrait?(bridge?-1.15:northAzimuth):(bridge ? .4 : .06)
  const e=view==='north'?Math.PI/2-.00001:bridge?1.31:1.05
  const back=new T.Vector3().setFromSphericalCoords(1,Math.PI/2-e,a)
  const right=new T.Vector3().crossVectors(camera.up,back).normalize()
  const up=new T.Vector3().crossVectors(back,right)
  const slope=Math.tan(T.MathUtils.degToRad(camera.fov/2))
  const fitX=(w-side-16)/h*slope*.94,fitY=(h-top-bottom)/h*slope*.92
  const dx=(16-side)/h*slope,dy=(bottom-top)/h*slope
  const center=new T.Box3().setFromPoints(points).getCenter(new T.Vector3())
  let radius=0
  for(const p of points){
    const v=p.clone().sub(center),z=v.dot(back)
    radius=Math.max(radius,z+Math.abs(v.dot(right)+dx*z)/fitX,z+Math.abs(v.dot(up)+dy*z)/fitY)
  }
  controls.target.copy(center).addScaledVector(right,-dx*radius).addScaledVector(up,-dy*radius)
  // Keep the orbit pivot on the ground (or deck) when the footer offsets the view.
  const shift=((bridge?9.32:0)-controls.target.y)/back.y
  controls.target.addScaledVector(back,shift)
  return [a,e,radius-shift]
}

function roomDistance(a, e) {
  // Fit every corner in camera space, including the near side of the room.
  const back = new T.Vector3().setFromSphericalCoords(1, Math.PI/2 - e, a)
  const right = new T.Vector3().crossVectors(camera.up, back).normalize()
  const up = new T.Vector3().crossVectors(back, right)
  const slope = Math.tan(T.MathUtils.degToRad(camera.fov / 2))
  let distance = 0
  for (const x of [-.24,7.44]) for (const y of [-.12,2.62]) for (const z of [-.24,2.815]) {
    const v = new T.Vector3(x,y,z).sub(controls.target)
    distance = Math.max(distance, v.dot(back) + Math.max(
      Math.abs(v.dot(right)) / (slope * camera.aspect * .87),
      Math.abs(v.dot(up)) / (slope * .78),
    ))
  }
  return distance
}

function reset() {
  if (!current) return
  if (!controls) return
  const room = current?.id === 'dorm'
  camera.fov = room ? 32 : 51
  camera.near = room ? .015 : .085
  camera.updateProjectionMatrix()
  controls.minDistance = room ? .18 : .5
  controls.screenSpacePanning = room
  controls.maxPolarAngle = room ? Math.PI * .505 : Math.PI * .545
  controls.target.fromArray(current.target)
  const [a,e,r] = current.overview ? overviewOrbit(current.overview) : current.orbit
  const radius = room ? roomDistance(a,e) : current.span ? Math.max(r,current.span/Math.max(.42,camera.aspect)) : current.exterior ? Math.max(r,85/camera.aspect) :
    current?.id === 'home' && !current.point && camera.aspect < 1 ? 194 : r
  controls.maxDistance = room ? Math.max(55,radius*2) : Math.max(6000,radius*1.25)
  camera.far=room?3200:Math.max(terrain?.far||5100,controls.maxDistance+2300)
  camera.updateProjectionMatrix()
  camera.position.setFromSphericalCoords(radius, Math.PI/2 - e, a).add(controls.target)
  controls.update()
  clampCampusCamera()
  redraw()
}

async function loadRoom() {
  const res = await fetch('/dorm/room.glb')
  if (res.status === 404) {
    throw Object.assign(new Error('室内模型暂不对外开源，当前发布版未包含宿舍三维模型（可切换查看静态渲染图）。'), { name: 'IndoorRestrictedError' })
  }
  if (!res.ok) throw new Error(`宿舍模型读取失败 (${res.status})`)
  const GLTFLoader = await getGLTFLoader()
  const gltf = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '/dorm/')
  const scene = new T.Scene()
  scene.background = new T.Color(0xe4ebe9)
  const sun = new T.DirectionalLight(0xfff6df, 2.4)
  sun.position.set(-2, 8, 5)
  sun.castShadow = true
  sun.target.position.set(3.6, 0, 1.3)
  Object.assign(sun.shadow.camera, {left:-5, right:5, top:5, bottom:-5, near:.1, far:25})
  sun.shadow.camera.updateProjectionMatrix()
  const shadowSize = (navigator.hardwareConcurrency || 8) <= 4 || innerWidth < 760 ? 1024 : 2048
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  sun.shadow.normalBias = .008
  const floor = new T.Mesh(new T.PlaneGeometry(90,90), new T.ShadowMaterial({opacity:.16}))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -.13
  floor.receiveShadow = true
  gltf.scene.traverse(obj => { if (obj.isMesh) obj.castShadow = obj.receiveShadow = true })
  scene.add(gltf.scene, sun, sun.target, floor, new T.HemisphereLight(0xf7fbff, 0xffecd4, 2))
  return scene
}

function ensureRoomWalk(createRoomWalk) {
  if (walk || !dorm || typeof createRoomWalk !== 'function') return walk
  walk = createRoomWalk(dorm, camera, host, motionRedraw, () => smartHome, firstPerson => {
    updateCutawayVisibility(firstPerson)
    redraw(true)
  })
  return walk
}

function updateCutawayVisibility(firstPersonOverride) {
  const firstPerson = mode === 'walk' &&
    (typeof firstPersonOverride === 'boolean' ? firstPersonOverride : walk?.isFirstPerson())
  for (const name of ['CutawayFront', 'CutawayInner', 'CutawayRoof']) {
    const object = dorm?.getObjectByName(name)
    if (!object) continue
    object.visible = name === 'CutawayRoof'
      ? firstPerson
      : name === 'CutawayInner' || mode === 'full' || mode === 'walk'
  }
}

export function roomMode(value) {
  const token = ++roomModeToken
  const walking = value === 'walk'
  const smart = value === 'smart' || walking
  if (current?.id === 'dorm') campusWalk?.stop()
  if (current?.id === 'dorm' && (smart || ['#c3-smart','#c3-walk'].includes(location.hash))) {
    history.replaceState(null, '', location.pathname + location.search + (smart ? `#c3-${value}` : '#c3-dorm'))
  }
  const leaving = mode === 'walk' && !walking
  smartHome?.show(smart, walking)
  mode = value
  if (controls) controls.enabled = !walking
  const needsSmart = smart && dorm && !smartHome
  const needsWalk = walking && dorm && !walk
  if (needsSmart || needsWalk) {
    Promise.all([
      needsSmart ? getSmartHomeMod() : null,
      needsWalk ? getRoomWalkMod() : null,
    ]).then(([smartModule, walkModule]) => {
      if (token !== roomModeToken || current?.id !== 'dorm' || mode !== value) return
      if (smartModule && !smartHome) smartHome = smartModule.setupSmartHome(dorm, redraw)
      if (walkModule && !walk) ensureRoomWalk(walkModule.createRoomWalk)
      smartHome?.show(true, value === 'walk')
      walk?.setMode(value)
      if (value === 'walk') walk?.lock()
      updateCutawayVisibility()
      redraw(true)
    }).catch(err => console.warn('室内交互模块载入失败',err))
  }
  walk?.setMode(mode)
  if (walking) walk?.lock()
  if (leaving) { restoreQuality(); reset() }
  $('still').hidden = mode !== 'still'
  if (mode === 'still') $('loading').hidden = true
  $('tools').hidden = mode === 'still' || walking
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === mode))
  updateCutawayVisibility()
  if (renderer) renderer.shadowMap.needsUpdate = true
  redraw()
}

function error(err) {
  console.error(err)
  const loading = $('loading')
  const restricted = err.name === 'NotSupportedError' || err.name === 'IndoorRestrictedError'
  const message = restricted ? err.message : '模型载入失败，请检查网络后重试'
  loading.hidden = false
  loading.replaceChildren(document.createTextNode(message))
  if (restricted) return
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重试'
  retry.style.marginLeft = '10px'
  retry.onclick = () => {
    retry.disabled = true
    if (current) go(current)
    else location.reload()
  }
  loading.append(retry)
}

export async function go(place) {
  stopFly()
  const version = ++goVersion
  if (activeFloor && !place.floor) clearFloor()
  campusWalk?.stop()
  current = place
  if (place.id === 'dorm') {
    const still = $('still')
    if (!still.getAttribute('src') && still.dataset.src) still.src = still.dataset.src
  }
  if (renderer && host.clientWidth > 0 && (renderer.domElement.clientWidth !== host.clientWidth || renderer.domElement.clientHeight !== host.clientHeight)) size()
  host.removeAttribute('data-scene')
  if (place.id === 'dorm' && import.meta.env.OPENZGCA_RENDER_ONLY) {
    $('roomModes').hidden = true
    $('loading').hidden = true
    roomMode('still')
    return
  }
  roomMode('cut')
  reset()
  if (place.floor && terrain) return showFloor(place)
  if (place.id !== 'dorm' && renderer && !terrain) {
    $('loading').hidden = false
    $('loading').textContent = '正在载入校园'
    await loadCampus()
    if (version !== goVersion) return
  }
  if (place.id !== 'dorm' && place.id !== 'home') {
    await terrain?.preparePlace?.(place)
    if (version !== goVersion) return
  }
  if (place.campusWalk && place.id !== 'dorm' && terrain) {
    campusWalk?.start({
      target:[place.target[0],place.target[2]],lookAt:place.lookAt,standOff:place.standOff,
      walk:place.walk,walkPitch:place.walkPitch,
    })
  }
  if (place.id === 'dorm' && !dorm) {
    $('loading').hidden = false
    $('loading').textContent = '正在载入宿舍模型'
    let request
    try {
      request = loadingRoom ??= loadRoom()
      const loaded = await request
      if (version !== goVersion) return
      dorm = loaded
      if (current?.id === 'dorm') roomMode(mode)
    } catch (err) {
      if (loadingRoom === request) loadingRoom = null
      if (version !== goVersion) return
      if (current?.id === 'dorm') error(err)
    }
  }
}

export function pickPoint(event) {
  if (!terrain || current?.id === 'dorm') return
  const box = host.getBoundingClientRect()
  const ray = new T.Raycaster()
  ray.setFromCamera({x:2*(event.clientX-box.x)/box.width-1, y:1-2*(event.clientY-box.y)/box.height},camera)
  const meshes = []
  if (preview) preview.visible = false
  terrain.scene.traverseVisible(obj => { if (obj.isMesh && obj.material.depthWrite !== false) meshes.push(obj) })
  if (preview) preview.visible = true
  const hit = ray.intersectObjects(meshes, false)[0]
  if (!hit || hit.distance > 1350) return
  const offset = camera.position.clone().sub(hit.point)
  const {theta,phi,radius} = new T.Spherical().setFromVector3(offset)
  return { target:hit.point.toArray(), orbit:[theta,Math.PI/2-phi,Math.min(radius,75)] }
}

export async function init() {
  try {
    renderer = getRenderer()
    host.append(renderer.domElement)
    renderer.domElement.addEventListener('webglcontextlost', () => { scheduled = false })
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      size()
      redraw(true)
    })
    controls = new OrbitControls(camera, renderer.domElement)
    controls.mouseButtons.MIDDLE = T.MOUSE.PAN
    renderer.domElement.onauxclick = event => event.preventDefault()
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controls.screenSpacePanning = current?.id === 'dorm'
    controls.maxPolarAngle = current?.id === 'dorm' ? Math.PI * .505 : Math.PI * .545
    controls.addEventListener('start', () => { dragging = true; stopFly() })
    controls.addEventListener('end', () => { dragging = false })
    controls.addEventListener('change', () => {
      if (inDampingUpdate) return
      clampCampusCamera()
      redraw()
    })
    controls.zoomToCursor = true
    campusWalk = createCampusWalk({
      camera,canvas:renderer.domElement,host,controls,redraw,getTerrain:()=>terrain,
    })
    $('pins').addEventListener('wheel',event=>{
      event.preventDefault()
      renderer.domElement.dispatchEvent(new WheelEvent('wheel',event))
    },{passive:false})
    size()
    reset()
    new ResizeObserver(size).observe(host)
    $('reset').onclick = reset
    document.addEventListener('openzgca-visibility', () => {
      if (dirtyWhileOccluded) {
        dirtyWhileOccluded = false
        redraw()
      }
    })
    $('north').onclick = () => {
      camera.position.setFromSphericalCoords(controls.getDistance(),controls.getPolarAngle(),northAzimuth).add(controls.target)
      controls.update()
      clampCampusCamera()
      redraw()
    }
    for (const [id,factor] of [['in',.72], ['out',1/.72]]) $(id).onclick = () => {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      controls.update()
      clampCampusCamera()
      redraw()
    }
    if (current?.id !== 'dorm') await loadCampus()
  } catch (err) { error(err) }
}

export async function toggleCampusWalk(options={}) {
  if (campusWalk?.active) return campusWalk.stop()
  if (current?.id === 'dorm') return
  if (!terrain) await loadCampus()
  if (!terrain || current?.id === 'dorm') return
  const mapped = current?.walk ? {walk:current.walk,walkPitch:current.walkPitch} : {}
  campusWalk?.start({
    ...(options.target ? options : {target:[controls.target.x,controls.target.z]}),
    ...mapped,
  })
}

export function stopCampusWalk() {
  campusWalk?.stop()
}

export function stopFly() {
  if (flyFrame !== null) {
    cancelAnimationFrame(flyFrame)
    flyFrame = null
  }
  flyCancel?.()
  flyCancel = null
}

export function setSceneLighting(timeIdx, seasonIdx) {
  if (!terrain?.setLighting) return null
  const result = terrain.setLighting(timeIdx, seasonIdx)
  if (renderer) renderer.shadowMap.needsUpdate = true
  redraw(true)
  return result
}

export function getSceneLighting() {
  return terrain?.getLighting?.() || { time: 0, season: 1 }
}

export async function flyToPlace(place, durationMs = 1100) {
  stopFly()
  if (!place) return
  if (!terrain || !controls || current?.id === 'dorm' || place.overview || place.floor) {
    return go(place)
  }
  current = place
  const endTarget = new T.Vector3(...place.target)
  const [a, e, r] = place.orbit || [0.45, 0.72, 120]
  const radius = place.span ? Math.max(r, place.span / Math.max(0.42, camera.aspect)) : r
  const endPos = new T.Vector3().setFromSphericalCoords(radius, Math.PI / 2 - e, a).add(endTarget)
  const startTarget = controls.target.clone()
  const startPos = camera.position.clone()
  if (startPos.distanceTo(endPos) < 0.8 && startTarget.distanceTo(endTarget) < 0.8) {
    redraw()
    return
  }
  const t0 = performance.now()
  return new Promise(resolve => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      if (flyFrame !== null) {
        cancelAnimationFrame(flyFrame)
        flyFrame = null
      }
      flyCancel = null
      resolve()
    }
    flyCancel = finish
    const step = now => {
      if (done) return
      const u = Math.min(1, Math.max(0, (now - t0) / Math.max(120, durationMs)))
      const k = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
      controls.target.lerpVectors(startTarget, endTarget, k)
      camera.position.lerpVectors(startPos, endPos, k)
      controls.update()
      clampCampusCamera()
      redraw()
      if (u >= 1) finish()
      else flyFrame = requestAnimationFrame(step)
    }
    flyFrame = requestAnimationFrame(step)
  })
}

let campusLoad
function loadCampus() {
  return campusLoad ??= buildCampus().catch(err => {
    campusLoad = null
    if (current?.id !== 'dorm') error(err)
  })
}
async function buildCampus() {
    const {createScene} = await import('../maps/zgca/scene.js')
    terrain = await createScene(map, async msg => {
      if (current?.id !== 'dorm') $('loading').textContent = msg
      await new Promise(resolve => setTimeout(resolve, 16))
    })
    terrain.redraw = () => redraw()
    terrain.scene.add(community,indoor)
    refreshModels().catch(console.warn)
    renderer.shadowMap.needsUpdate = true
    redraw(true)
    const warm = () => {
      Promise.resolve(terrain?.prepare?.()).then(() => {
        renderer.shadowMap.needsUpdate = true
        redraw()
      }).catch(error => console.warn('校园反射预热失败',error))
    }
    setTimeout(warm,1200)
}
