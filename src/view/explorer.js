import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { getRenderer } from './renderer.js'
import map from '../maps/zgca/map.json'
import { apiUrl } from '../api.js'
import { setupSmartHome } from './smart-home.js'
import { createRoomWalk } from './room-walk.js'

const $ = id => document.getElementById(id)
const host = $('viewport')
const camera = new T.PerspectiveCamera(51, 1, .085, 3200)
const vec = new T.Vector3()
let renderer, controls, terrain, dorm, current, scheduled, loadingRoom
let mode = 'cut'
let smartHome, walk
const community = new T.Group()
const patchedSource = new Map()
let preview, previewVersion = 0, catalogueVersion = 0

export async function loadContribution(url) {
  if (!/^\/api\/files\/[\w-]+\/[\w-]+$/.test(url)) throw new Error('模型地址无效')
  const res = await fetch(apiUrl(url))
  if (!res.ok) throw new Error('无法读取模型，请检查登录状态')
  return parseContribution(await res.arrayBuffer())
}

export async function parseContribution(bytes) {
  const manager = new T.LoadingManager()
  manager.setURLModifier(path => {
    if (!path.startsWith('blob:')) throw new Error('仅支持内嵌资源')
    return path
  })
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
  redraw()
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
  redraw()
}

export async function refreshModels() {
  const version = ++catalogueVersion
  const res = await fetch(apiUrl('/api/tasks'))
  if (!res.ok) return
  const tasks = (await res.json()).filter(t => t.status === 'done' && t.openSource !== false && t.scope !== 'interior' && t.modelUrl && t.point && t.transform)
  const spacesRes = await fetch(apiUrl('/api/spaces'))
  const spaces = spacesRes.ok ? (await spacesRes.json()).spaces || [] : []
  if (version !== catalogueVersion) return
  applySourcePatches(tasks,spaces)
  for (const model of [...community.children]) {
    if (!tasks.some(t => t.modelUrl === model.name)) dispose(model)
  }
  redraw()
  for (const task of tasks) {
    if (version !== catalogueVersion) return
    try {
      let model = community.children.find(o => o.name === task.modelUrl)
      if (!model) {
        model = await loadContribution(task.modelUrl)
        if (version !== catalogueVersion) { dispose(model); return }
        model.name = task.modelUrl
        community.add(model)
      }
      placeModel(model, task.point, task.transform)
    } catch (e) { console.warn('共建模型载入失败',task.id,e.message) }
  }
  host.dataset.models = community.children.length
}

export function stopPreview() {
  ++previewVersion
  if (preview) dispose(preview)
  preview = null
  delete host.dataset.preview
  redraw()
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
  if (!current || !renderer || !$('still').hidden) return
  const scene = current.id === 'dorm' ? dorm : terrain?.scene
  if (!scene) return
  // Resizing clears the drawing buffer. Always paint before yielding to the browser.
  const ratio = mode === 'walk' && slowFrames >= 3 ? Math.min(.8,nativeRatio()*.72) : nativeRatio()
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
  camera.updateMatrixWorld()
  if (scene !== dorm) terrain.update(performance.now() * .001, camera)
  renderer.render(scene, camera)
  if (mode === 'smart') smartHome?.project(camera, host.clientWidth, host.clientHeight)
  if (mode === 'walk') walk.project()
  if (host.dataset.scene !== current.id) {
    $('loading').hidden = true
    host.dataset.scene = current.id
  }
  if (scene === dorm) return
  $('north').style.transform = `rotate(${controls.getAzimuthalAngle()}rad)`
  const occupied = []
  const { clientWidth: w, clientHeight: h } = host
  const bottom = h - document.querySelector('footer').offsetHeight
  for (const pin of $('pins').children) {
    const p = pin.place
    vec.fromArray(p.target).project(camera)
    const x = (1 + vec.x) * w / 2, y = (1 - vec.y) * h / 2
    const hidden = scene === dorm || vec.z > 1 || vec.z < -1 || x < 67 || x > w - 105 ||
      y < 112 || y > bottom || (!pin.dataset.point && controls.getDistance() < 65) ||
      occupied.some(([a,b]) => Math.abs(x-a) < 144 && Math.abs(y-b) < 64)
    pin.hidden = hidden
    if (hidden) continue
    occupied.push([x,y])
    pin.style.left = `${x}px`
    pin.style.top = `${y}px`
  }
}

function redraw() {
  if (!scheduled) requestAnimationFrame(draw)
  scheduled = true
}

let qualityTimer, previousMotion = 0, slowFrames = 0
const nativeRatio = () => Math.min(window.devicePixelRatio, 1.5)
function motionRedraw() {
  if (renderer && mode === 'walk') {
    const now = performance.now()
    if (now - previousMotion > 28) slowFrames++
    previousMotion = now
    clearTimeout(qualityTimer)
    qualityTimer = setTimeout(restoreQuality, 260)
  }
  redraw()
}
function restoreQuality() {
  clearTimeout(qualityTimer)
  slowFrames = 0
  if (renderer && renderer.getPixelRatio() !== nativeRatio()) redraw()
}
function size() {
  const { clientWidth: w, clientHeight: h } = host
  renderer.setPixelRatio(nativeRatio())
  renderer.setSize(w, h)
  camera.aspect = w / h
  if (mode === 'walk') walk?.resize()
  camera.updateProjectionMatrix()
  if (current?.id === 'dorm' && mode !== 'walk') reset()
  redraw()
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
  if (!controls || !current) return
  const room = current.id === 'dorm'
  camera.fov = room ? 32 : 51
  camera.near = room ? .015 : .085
  camera.updateProjectionMatrix()
  controls.minDistance = room ? .18 : .5
  controls.maxDistance = room ? 55 : 1050
  controls.maxPolarAngle = room ? Math.PI * .505 : Math.PI * .545
  controls.target.fromArray(current.target)
  const [a,e,r] = current.orbit
  const radius = room ? roomDistance(a,e) : current.id === 'home' && !current.point && camera.aspect < 1 ? 194 : r
  if (room) controls.maxDistance = Math.max(55, radius * 2)
  camera.position.setFromSphericalCoords(radius, Math.PI/2 - e, a).add(controls.target)
  controls.update()
  redraw()
}

async function loadRoom() {
  const res = await fetch('/dorm/room.glb')
  if (res.status === 404) {
    throw Object.assign(new Error('室内模型暂不对外开源，当前发布版未包含宿舍三维模型（可切换查看静态渲染图）。'), { name: 'IndoorRestrictedError' })
  }
  if (!res.ok) throw new Error(`宿舍模型读取失败 (${res.status})`)
  const gltf = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '/dorm/')
  const scene = new T.Scene()
  scene.background = new T.Color(0xe4ebe9)
  const sun = new T.DirectionalLight(0xfff6df, 2.4)
  sun.position.set(-2, 8, 5)
  sun.castShadow = true
  sun.target.position.set(3.6, 0, 1.3)
  Object.assign(sun.shadow.camera, {left:-5, right:5, top:5, bottom:-5, near:.1, far:25})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = .008
  const floor = new T.Mesh(new T.PlaneGeometry(90,90), new T.ShadowMaterial({opacity:.16}))
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -.13
  floor.receiveShadow = true
  gltf.scene.traverse(obj => { if (obj.isMesh) obj.castShadow = obj.receiveShadow = true })
  scene.add(gltf.scene, sun, sun.target, floor, new T.HemisphereLight(0xf7fbff, 0xffecd4, 2))
  walk = createRoomWalk(scene, camera, host, motionRedraw, () => smartHome)
  return scene
}

export function roomMode(value) {
  const walking = value === 'walk'
  const smart = value === 'smart' || walking
  if (current?.id === 'dorm' && (smart || ['#c3-smart','#c3-walk'].includes(location.hash))) {
    history.replaceState(null, '', location.pathname + location.search + (smart ? `#c3-${value}` : '#c3-dorm'))
  }
  if (smart && dorm) smartHome ??= setupSmartHome(dorm, redraw)
  const leaving = mode === 'walk' && !walking
  smartHome?.show(smart, walking)
  mode = value
  if (controls) controls.enabled = !walking
  walk?.setMode(mode)
  if (leaving) { restoreQuality(); reset() }
  $('still').hidden = mode !== 'still'
  $('tools').hidden = mode === 'still' || walking
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === mode))
  for (const name of ['CutawayFront','CutawayInner','CutawayRoof']) {
    const object = dorm?.getObjectByName(name)
    if (object) object.visible = name === 'CutawayInner' || mode === 'full' || walking
  }
  if (renderer) renderer.shadowMap.needsUpdate = true
  redraw()
}

function error(err) {
  console.error(err)
  $('loading').hidden = false
  $('loading').textContent = (err.name === 'NotSupportedError' || err.name === 'IndoorRestrictedError') ? err.message : '模型载入失败，请刷新重试'
}

export async function go(place) {
  current = place
  host.removeAttribute('data-scene')
  if (place.id === 'dorm' && import.meta.env.OPENZGCA_RENDER_ONLY) {
    $('roomModes').hidden = true
    $('loading').hidden = true
    roomMode('still')
    return
  }
  roomMode('cut')
  reset()
  if (place.id !== 'dorm' && renderer && !terrain) {
    $('loading').hidden = false
    $('loading').textContent = '正在载入校园'
    await loadCampus()
  }
  if (place.id === 'dorm' && !dorm) {
    $('loading').hidden = false
    $('loading').textContent = '正在载入宿舍模型'
    try {
      loadingRoom ??= loadRoom()
      dorm = await loadingRoom
      if (current.id === 'dorm') roomMode(mode)
    } catch (err) {
      loadingRoom = null
      if (current.id === 'dorm') error(err)
    }
  }
}

export function pickPoint(event) {
  if (!terrain || current.id === 'dorm') return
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
    controls = new OrbitControls(camera, renderer.domElement)
    controls.mouseButtons.MIDDLE = T.MOUSE.PAN
    renderer.domElement.onauxclick = event => event.preventDefault()
    controls.addEventListener('change', redraw)
    controls.zoomToCursor = true
    size()
    reset()
    new ResizeObserver(size).observe(host)
    $('reset').onclick = reset
    $('north').onclick = () => {
      camera.position.setFromSphericalCoords(controls.getDistance(),controls.getPolarAngle(),0).add(controls.target)
      controls.update()
    }
    for (const [id,factor] of [['in',.72], ['out',1/.72]]) $(id).onclick = () => {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      controls.update()
    }
    if (current.id !== 'dorm') await loadCampus()
  } catch (err) { error(err) }
}

let campusLoad
function loadCampus() {
  return campusLoad ??= buildCampus().catch(err => {
    campusLoad = null
    if (current.id !== 'dorm') error(err)
  })
}
async function buildCampus() {
    const {createScene} = await import('../maps/zgca/scene.js')
    terrain = await createScene(map, async msg => {
      if (current.id !== 'dorm') $('loading').textContent = msg
      await new Promise(resolve => setTimeout(resolve, 16))
    })
    terrain.scene.add(community)
    refreshModels().catch(console.warn)
    renderer.shadowMap.needsUpdate = true
    redraw()
}
