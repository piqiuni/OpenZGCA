import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { getRenderer, requestRenderer } from './renderer.js'
import map from '../maps/zgca/map.json'
import {boundary,detailBoundary,regionFeatures,northAzimuth} from '../maps/zgca/model/src/region-plan.js'
import {routes} from '../maps/zgca/model/src/sky-plan.js'
import { apiUrl, cachedJson } from '../api.js'
import { elevationOf } from '../maps/zgca/model/src/court-levels.js'
import { normalizeSpatialTransform } from '../spatial-transform.js'
import { blenderCameraToThree, parseScenePatch } from '../scene-patch.js'

const $ = id => document.getElementById(id)
const host = $('viewport')
const camera = new T.PerspectiveCamera(51, 1, .085, 3200)
const vec = new T.Vector3()
let renderer, controls, terrain, dorm, current, scheduled, loadingRoom, campusWalk, campusWalkPromise
let compatMode = false, compatImageResolver = null, compatZoom = 1, compatPanX = 0, compatPanY = 0
export const isCompatMode = () => compatMode
export function setCompatImageResolver(fn) { compatImageResolver = fn }
let walkLighting, walkSession = 0
let mode = 'cut'
let smartHome, walk
let lastCamY = 10, inDampingUpdate = false, dirtyWhileOccluded = false, dragging = false, lastNorthTf = ''
let viewW = 0, viewH = 0, footerH = 0, toolsW = 0
let roomModeToken = 0
let flyFrame = null, flyCancel = null
// Scratch objects keep draw()/overviewOrbit() allocation-free.
const _ovBack = new T.Vector3(), _ovRight = new T.Vector3(), _ovUp = new T.Vector3(), _ovCenter = new T.Vector3(), _ovTmp = new T.Vector3()
const _ovBox = new T.Box3(), _prevCamPos = new T.Vector3(), _prevTarget = new T.Vector3(), _ovPoints = {}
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
const patchedIndexBackup = new Map()
const patchedGeoBackup = new Map()
const patchOverlayGroup = new T.Group()
patchOverlayGroup.name = 'ScenePatchOverlay'
let preview, previewBox, previewLocalBounds, previewLocalCenter, previewPivot, previewVersion = 0, catalogueVersion = 0
let previewPatch = null, previewPatchActive = true, previewCoordinateSpace = 'local'
let previewTaskId = null, previewCompareMode = 'improved', previewGuidesVisible = true
const previewMatBackup = new WeakMap()
let previewPoint, previewTranslateGizmo, previewRotateGizmo
let previewGizmoMode = null, previewGizmoSpace = 'world', previewGizmoHandler = null, previewGizmoDragHandler = null
let previewGizmoDragging = false, previewCameraListener = null
let TransformControls = null
let transformControlsPromise = null
function loadTransformControls() {
  return transformControlsPromise ??= import('three/addons/controls/TransformControls.js').then(module => {
    TransformControls = module.TransformControls
    return TransformControls
  })
}
const layoutCache=new Map()
const compactViewport = matchMedia('(pointer:coarse)').matches || innerWidth < 700
const lowPowerDevice = (navigator.hardwareConcurrency || 8) <= 2 || (navigator.deviceMemory || 8) <= 2
const layoutCacheLimit = lowPowerDevice ? 3 : 6
const LOADING_STAGES = [
  ['white', '白模'],
  ['detail', '精密模型'],
  ['material', '树木材质'],
  ['lighting', '光影'],
]
function renderLoadingStages(activeStage) {
  const el = $('loading')
  const activeIdx = Math.max(0, LOADING_STAGES.findIndex(([id]) => id === activeStage))
  el.dataset.mode = 'stages'
  el.hidden = false
  if (!el.querySelector('.stage-track')) {
    const track = document.createElement('div')
    track.className = 'stage-track'
    LOADING_STAGES.forEach(([id, label], idx) => {
      if (idx > 0) {
        const sep = document.createElement('span')
        sep.className = 'stage-sep'
        sep.setAttribute('aria-hidden', 'true')
        track.append(sep)
      }
      const step = document.createElement('span')
      step.className = 'stage-step'
      step.dataset.step = id
      const dot = document.createElement('span')
      dot.className = 'stage-dot'
      dot.setAttribute('aria-hidden', 'true')
      step.append(dot, document.createTextNode(label))
      track.append(step)
    })
    const bar = document.createElement('div')
    bar.className = 'stage-bar'
    const fill = document.createElement('div')
    fill.className = 'stage-fill'
    bar.append(fill)
    el.replaceChildren(track, bar)
  }
  el.querySelectorAll('.stage-step').forEach((step, idx) => {
    step.classList.toggle('is-done', idx < activeIdx)
    step.classList.toggle('active', idx === activeIdx)
    if (idx === activeIdx) step.setAttribute('aria-current', 'step')
    else step.removeAttribute('aria-current')
  })
  el.querySelectorAll('.stage-sep').forEach((sep, idx) => {
    sep.classList.toggle('is-done', idx < activeIdx)
  })
  const fill = el.querySelector('.stage-fill')
  if (fill) fill.style.width = `${((activeIdx + 1) / LOADING_STAGES.length) * 100}%`
}
function clearLoadingStages() {
  delete $('loading').dataset.mode
  delete host.dataset.stage
}
const paintFrame = () => document.hidden
  ? new Promise(r => setTimeout(r, 0))
  : new Promise(r => requestAnimationFrame(r))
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
  if (layoutCache.size > layoutCacheLimit) {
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

// Bounded LRU of downloaded GLB bytes (never detached: GLTFLoader slices its input), keyed by layoutKey(url).
const contributionByteCache = new Map(), contributionByteLoads = new Map()
const BYTE_CACHE_MAX = 32 * 1024 * 1024
let byteCacheSize = 0
function cacheContributionBytes(key, bytes) {
  if (bytes.byteLength > BYTE_CACHE_MAX) return
  byteCacheSize -= contributionByteCache.get(key)?.byteLength || 0
  contributionByteCache.delete(key)
  contributionByteCache.set(key, bytes)
  byteCacheSize += bytes.byteLength
  for (const [oldKey, old] of contributionByteCache) {
    if (byteCacheSize <= BYTE_CACHE_MAX || oldKey === key) break
    contributionByteCache.delete(oldKey)
    byteCacheSize -= old.byteLength
  }
}
function fetchContributionBytes(url) {
  if (!/^\/api\/(?:files\/[\w-]+\/[\w-]+|floor-previews\/[a-f0-9]{64})$/.test(url)) return Promise.reject(new Error('模型地址无效'))
  const key = layoutKey(url), hit = contributionByteCache.get(key)
  if (hit) {
    contributionByteCache.delete(key)
    contributionByteCache.set(key, hit)
    return Promise.resolve(hit)
  }
  let load = contributionByteLoads.get(key)
  if (!load) {
    load = fetch(apiUrl(key)).then(async res => {
      if (!res.ok) throw new Error('无法读取模型，请检查登录状态')
      const bytes = await res.arrayBuffer()
      cacheContributionBytes(key, bytes)
      return bytes
    }).finally(() => contributionByteLoads.delete(key))
    contributionByteLoads.set(key, load)
  }
  return load
}
const isOutdoorApproved = t => t.status === 'done' && t.openSource !== false && t.scope !== 'interior' && t.modelUrl && t.point && t.transform

export async function loadContribution(url) {
  return parseContribution(await fetchContributionBytes(url))
}

const CUTOUT_RE = /leaf|foliage|hedge|shrub|grate|picket/i
const DECAL_RE = /zebra|crossing|firebox|mark|line|decal|guide|tactile/i
// Runtime-only GLB fixes: texture colour space, foliage cutouts, shadows and coplanar decal z-fighting.
function hardenContribution(root) {
  const aniso = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 4)
  const box = new T.Box3(), size = new T.Vector3()
  const meshes = [], mats = new Map()
  root.updateMatrixWorld(true)
  root.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || !o.geometry || !o.material) return
    box.setFromObject(o)
    if (box.isEmpty()) return
    box.getSize(size)
    const list = [o.material].flat().filter(Boolean)
    const cutout = list.some(m => m.alphaTest > 0 || CUTOUT_RE.test((m.name || '') + ' ' + (o.name || '')))
    const flat = size.y < 0.04 && box.min.y >= -0.05 && box.max.y <= 0.35
    const decal = !cutout && (flat || (size.y < 0.3 && DECAL_RE.test(o.name || '')))
    const rec = {o, list, cutout, decal, height: size.y}
    meshes.push(rec)
    for (const m of list) {
      const use = mats.get(m) || {decal: 0, other: 0}
      use[decal ? 'decal' : 'other']++
      mats.set(m, use)
    }
  })
  const done = new Set()
  for (const {o, list, cutout, decal, height} of meshes) {
    const next = list.map(m => {
      let mat = m
      if (decal && mats.get(m).other) mat = m.clone()
      if (decal) Object.assign(mat, {polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2})
      if (done.has(mat)) return mat
      done.add(mat)
      for (const key of ['map', 'emissiveMap']) {
        const tex = mat[key]
        if (!tex) continue
        if (tex.colorSpace !== T.SRGBColorSpace) { tex.colorSpace = T.SRGBColorSpace; tex.needsUpdate = true }
        tex.anisotropy = Math.max(tex.anisotropy || 1, aniso)
      }
      if (cutout) {
        mat.side = T.DoubleSide
        mat.alphaToCoverage = true
        mat.needsUpdate = true
      }
      return mat
    })
    if (next.some((m, i) => m !== list[i])) o.material = Array.isArray(o.material) ? next : next[0]
    if (decal) {
      o.castShadow = false
      o.receiveShadow = true
    } else if (cutout) {
      o.castShadow = o.receiveShadow = true
    } else if (!list.some(m => m.transparent)) {
      o.receiveShadow = true
      o.castShadow = height > 0.08
    }
  }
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
  hardenContribution(scene)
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

function placeModel(group, point, transform, updateShadow = true, coordinateSpace = 'local') {
  transform = normalizeSpatialTransform(transform)
  if (coordinateSpace === 'world') {
    group.position.set(transform.translation[0], transform.translation[1], transform.translation[2])
  } else {
    group.position.fromArray(point.target)
    group.position.x += transform.translation[0]
    group.position.y += transform.translation[1]
    group.position.z += transform.translation[2]
  }
  group.rotation.set(
    T.MathUtils.degToRad(transform.rotation[0]),
    T.MathUtils.degToRad(transform.rotation[1]),
    T.MathUtils.degToRad(transform.rotation[2]),
    'XYZ',
  )
  group.scale.setScalar(transform.scale)
  if (updateShadow && renderer) renderer.shadowMap.needsUpdate = true
  redraw()
}

const _pivotOffset = new T.Vector3()
const _boundCorner = new T.Vector3()
const _deltaAxis = new T.Vector3()
const _deltaQuat = new T.Quaternion()
const _tmpEuler = new T.Euler()
const _meshWorldBox = new T.Box3()

function buildPreviewOutline(bounds) {
  const size = bounds.getSize(new T.Vector3())
  const center = bounds.getCenter(new T.Vector3())
  const geo = new T.EdgesGeometry(new T.BoxGeometry(
    Math.max(size.x, 0.06),
    Math.max(size.y, 0.06),
    Math.max(size.z, 0.06),
  ))
  const solidMat = new T.LineBasicMaterial({
    color: 0xff6b00,
    transparent: true,
    opacity: 0.96,
    depthTest: true,
    depthWrite: false,
  })
  const xrayMat = new T.LineBasicMaterial({
    color: 0xffa040,
    transparent: true,
    opacity: 0.38,
    depthTest: false,
    depthWrite: false,
  })
  const solid = new T.LineSegments(geo, solidMat)
  const xray = new T.LineSegments(geo, xrayMat)
  solid.renderOrder = 997
  xray.renderOrder = 998
  solid.raycast = () => {}
  xray.raycast = () => {}
  const group = new T.Group()
  group.name = 'PreviewBoundingBox'
  group.userData.isPreviewOutline = true
  group.position.copy(center)
  group.add(solid, xray)
  return group
}

function previewWorldBounds() {
  const box = new T.Box3()
  if (!preview) return box
  preview.updateMatrixWorld(true)
  if (!previewLocalBounds || previewLocalBounds.isEmpty()) {
    return box.setFromObject(preview)
  }
  const { min, max } = previewLocalBounds
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _boundCorner.set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z)
        _boundCorner.applyMatrix4(preview.matrixWorld)
        box.expandByPoint(_boundCorner)
      }
    }
  }
  return box
}

function exactPreviewWorldBounds() {
  if (!preview) return new T.Box3()
  const wasBoxVisible = previewBox ? previewBox.visible : false
  if (previewBox) previewBox.visible = false
  preview.updateMatrixWorld(true)
  const box = new T.Box3()
  preview.traverse(o => {
    if (o.userData?.isPreviewOutline) return
    if (o.isMesh && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
      if (o.geometry.boundingBox) {
        _meshWorldBox.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)
        box.union(_meshWorldBox)
      }
    }
  })
  if (previewBox) previewBox.visible = wasBoxVisible
  return box.isEmpty() ? previewWorldBounds() : box
}

function syncPreviewPivot() {
  if (!preview || !previewPivot) return
  if (previewLocalCenter) {
    _pivotOffset.copy(previewLocalCenter).multiply(preview.scale).applyQuaternion(preview.quaternion)
  } else {
    _pivotOffset.set(0, 0, 0)
  }
  previewPivot.position.copy(preview.position).add(_pivotOffset)
  previewPivot.quaternion.copy(preview.quaternion)
  previewPivot.scale.copy(preview.scale)
  previewPivot.updateMatrixWorld(false)
}

function applyPivotToPreview() {
  if (!preview || !previewPivot) return
  preview.quaternion.copy(previewPivot.quaternion)
  preview.scale.copy(previewPivot.scale)
  if (previewLocalCenter) {
    _pivotOffset.copy(previewLocalCenter).multiply(preview.scale).applyQuaternion(preview.quaternion)
  } else {
    _pivotOffset.set(0, 0, 0)
  }
  preview.position.copy(previewPivot.position).sub(_pivotOffset)
}

function currentPreviewTransform() {
  if (!preview || !previewPoint) return null
  _tmpEuler.setFromQuaternion(preview.quaternion, 'XYZ')
  const isWorld = previewCoordinateSpace === 'world'
  return normalizeSpatialTransform({
    translation: isWorld
      ? [preview.position.x, preview.position.y, preview.position.z]
      : [
          preview.position.x - previewPoint.target[0],
          preview.position.y - previewPoint.target[1],
          preview.position.z - previewPoint.target[2],
        ],
    rotation: [
      T.MathUtils.radToDeg(_tmpEuler.x),
      T.MathUtils.radToDeg(_tmpEuler.y),
      T.MathUtils.radToDeg(_tmpEuler.z),
    ],
    scale: preview.scale.x,
  })
}

function notifyPreviewCamera() {
  if (!previewCameraListener || !camera) return
  previewCameraListener({
    cameraQuaternion: camera.quaternion,
    previewQuaternion: preview?.quaternion || null,
    cameraDistance: controls?.getDistance?.() || 30,
    mode: previewGizmoMode,
    space: previewGizmoSpace,
  })
}

function createGizmo(mode, size) {
  const gizmo = new TransformControls(camera, renderer.domElement)
  gizmo.setMode(mode)
  gizmo.setSize(size)
  gizmo.enabled = false
  gizmo.addEventListener('dragging-changed', event => {
    const active = Boolean(event.value)
    previewGizmoDragging = active
    dragging = active
    controls.enabled = !active
    const other = gizmo === previewTranslateGizmo ? previewRotateGizmo : previewTranslateGizmo
    if (active) {
      stopFly()
      if (other) other.enabled = false
    } else {
      syncPreviewGizmos()
      if (renderer) renderer.shadowMap.needsUpdate = true
      redraw()
    }
    previewGizmoDragHandler?.(active, mode)
  })
  gizmo.addEventListener('objectChange', () => {
    if (!preview || !previewPoint) return
    applyPivotToPreview()
    const pose = currentPreviewTransform()
    if (pose) previewGizmoHandler?.(pose, { dragging: previewGizmoDragging, mode })
    notifyPreviewCamera()
    redraw()
  })
  gizmo.addEventListener('change', () => redraw())
  const helper = gizmo.getHelper()
  helper.traverse(o => {
    if (o.isMesh || o.isLine) o.renderOrder = 1000
  })
  return gizmo
}

function ensurePreviewGizmos() {
  if (!renderer || !controls || !terrain?.scene) return false
  if (!previewGizmoMode && !previewTranslateGizmo && !previewRotateGizmo) return false
  if (!TransformControls) {
    if (!previewGizmoMode) return false
    loadTransformControls().then(() => {
      if (renderer && controls && terrain?.scene && previewGizmoMode) {
        syncPreviewGizmos()
        redraw()
      }
    }).catch(error => {
      transformControlsPromise = null
      console.warn('Unable to load preview transform controls', error)
    })
    return false
  }
  if (!previewPivot) {
    previewPivot = new T.Object3D()
    previewPivot.name = 'PreviewGizmoPivot'
  }
  if (previewPivot.parent !== terrain.scene) terrain.scene.add(previewPivot)
  if (!previewTranslateGizmo) previewTranslateGizmo = createGizmo('translate', .95)
  if (!previewRotateGizmo) previewRotateGizmo = createGizmo('rotate', .62)
  for (const gizmo of [previewTranslateGizmo, previewRotateGizmo]) {
    const helper = gizmo.getHelper()
    if (helper.parent !== terrain.scene) terrain.scene.add(helper)
  }
  return true
}

function configureGizmo(gizmo, active, size) {
  if (!gizmo) return
  const helper = gizmo.getHelper()
  if (!active || !preview || !previewPivot || !previewGuidesVisible || previewCompareMode === 'original') {
    gizmo.detach()
    gizmo.enabled = false
    helper.visible = false
    return
  }
  gizmo.setSpace(previewGizmoSpace)
  gizmo.setSize(size)
  gizmo.showX = gizmo.showY = gizmo.showZ = true
  gizmo.enabled = !previewGizmoDragging || gizmo.dragging
  helper.visible = true
  if (gizmo.object !== previewPivot) gizmo.attach(previewPivot)
}

function syncPreviewGizmos() {
  if (!ensurePreviewGizmos()) return
  if (preview) syncPreviewPivot()
  const showTranslate = previewGizmoMode === 'both' || previewGizmoMode === 'translate'
  const showRotate = previewGizmoMode === 'both' || previewGizmoMode === 'rotate'
  configureGizmo(previewTranslateGizmo, showTranslate, .95)
  configureGizmo(previewRotateGizmo, showRotate, previewGizmoMode === 'both' ? .62 : .82)
  notifyPreviewCamera()
  redraw()
}

function attachPreviewGizmo() {
  syncPreviewGizmos()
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
  clearLoadingStages()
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

async function showWalkFloor(place) {
  if (!place?.items?.length) return null
  clearFloor()
  activeFloor=place
  const version=floorVersion
  const {floor,items}=place, base=elevationOf(floor)
  const results=await Promise.allSettled(items.map(item=>loadLayout(item.modelUrl)))
  if (version!==floorVersion || results.some(r=>r.status==='rejected')) {
    for (const r of results) if (r.status==='fulfilled') dispose(r.value)
    if (version===floorVersion) activeFloor=null
    return null
  }
  results.forEach(({value},i)=>{
    placeFloorModel(value,items[i],base,false)
    indoor.add(value)
  })
  host.dataset.floor=floor.id
  redraw(true)
  return {place,base,items,group:indoor}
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

function disposePatchOverlays() {
  for (const child of [...patchOverlayGroup.children]) {
    patchOverlayGroup.remove(child)
    child.geometry?.dispose?.()
    if (child.material && child.userData?.ownsMaterial) {
      for (const m of [child.material].flat()) m.dispose?.()
    }
  }
}

function restoreSourcePatches() {
  for (const [mesh, visible] of patchedSource) mesh.visible = visible
  patchedSource.clear()
  for (const [mesh, originalGeo] of patchedGeoBackup) {
    if (mesh.geometry && mesh.geometry !== originalGeo) mesh.geometry.dispose()
    mesh.geometry = originalGeo
  }
  patchedGeoBackup.clear()
  for (const [mesh, originalIndex] of patchedIndexBackup) {
    if (mesh.geometry && originalIndex) mesh.geometry.setIndex(originalIndex)
  }
  patchedIndexBackup.clear()
  disposePatchOverlays()
}

function signedArea2D(pts) {
  let s = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]
  }
  return s * 0.5
}

function opCutouts(op, ranges = null) {
  const b = op.targetBounds || null
  const yMin = b ? b[1] : -Infinity
  const yMax = b ? b[4] : Infinity
  const polys = []
  if (Array.isArray(op.targetPolygon) && op.targetPolygon.length >= 3) {
    const ring = op.targetPolygon.map(([x, z]) => [x, z])
    if (ring.length === 3) {
      if (signedArea2D(ring) < 0) ring.reverse()
      polys.push(ring)
    } else {
      const vecs = ring.map(([x, z]) => new T.Vector2(x, z))
      for (const ids of T.ShapeUtils.triangulateShape(vecs, [])) {
        const tri = ids.map(i => ring[i])
        if (Math.abs(signedArea2D(tri)) < 1e-6) continue
        if (signedArea2D(tri) < 0) tri.reverse()
        polys.push(tri)
      }
    }
  } else if (b) {
    polys.push([[b[0], b[2]], [b[3], b[2]], [b[3], b[5]], [b[0], b[5]]])
  }
  return polys.map(poly => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (const [x, z] of poly) {
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
    }
    return { poly, minX, maxX, minZ, maxZ, yMin, yMax, ranges }
  })
}

function clipHalfPlane(poly, a, b, keepInside) {
  if (!poly.length) return poly
  const dx = b[0] - a[0], dz = b[1] - a[1], sgn = keepInside ? 1 : -1
  const out = []
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i], nxt = poly[(i + 1) % poly.length]
    const dc = sgn * (dx * (cur[2] - a[1]) - dz * (cur[0] - a[0]))
    const dn = sgn * (dx * (nxt[2] - a[1]) - dz * (nxt[0] - a[0]))
    if (dc >= -1e-7) out.push(cur)
    if ((dc >= 0) !== (dn >= 0) && Math.abs(dc - dn) > 1e-9) {
      const t = dc / (dc - dn)
      const v = new Array(cur.length)
      for (let k = 0; k < cur.length; k++) v[k] = cur[k] + (nxt[k] - cur[k]) * t
      out.push(v)
    }
  }
  return out
}

function subtractConvexXZ(triVerts, poly) {
  let rem = triVerts
  const kept = []
  for (let i = 0; i < poly.length && rem.length >= 3; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const outside = clipHalfPlane(rem, a, b, false)
    if (outside.length >= 3) kept.push(outside)
    rem = clipHalfPlane(rem, a, b, true)
  }
  return kept
}

function clipSpanWithCutouts(mesh, originalIndex, dropMask, cutouts) {
  const g = mesh.geometry
  const p = g.getAttribute('position')
  const n = g.getAttribute('normal')
  const u = g.getAttribute('uv')
  const c = g.getAttribute('color')
  const arr = originalIndex.array
  const readV = i => [
    p.getX(i), p.getY(i), p.getZ(i),
    n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0,
    u ? u.getX(i) : 0, u ? u.getY(i) : 0,
    c ? c.getX(i) : 1, c ? c.getY(i) : 1, c ? c.getZ(i) : 1,
  ]
  const outP = [], outN = [], outU = [], outC = []
  const pushV = v => {
    outP.push(v[0], v[1], v[2])
    if (n) outN.push(v[3], v[4], v[5])
    if (u) outU.push(v[6], v[7])
    if (c) outC.push(v[8], v[9], v[10])
  }
  let clippedAny = false
  for (let t = 0; t < dropMask.length; t++) {
    if (dropMask[t]) continue
    const k = t * 3
    let polys = [[readV(arr[k]), readV(arr[k + 1]), readV(arr[k + 2])]]
    const [a, b, d] = polys[0]
    const tMinX = Math.min(a[0], b[0], d[0]), tMaxX = Math.max(a[0], b[0], d[0])
    const tMinY = Math.min(a[1], b[1], d[1]), tMaxY = Math.max(a[1], b[1], d[1])
    const tMinZ = Math.min(a[2], b[2], d[2]), tMaxZ = Math.max(a[2], b[2], d[2])
    for (const cut of cutouts) {
      if (cut.ranges && !cut.ranges.some(([s, e]) => t >= s && t < e)) continue
      if (tMaxX < cut.minX || tMinX > cut.maxX || tMaxZ < cut.minZ || tMinZ > cut.maxZ ||
          tMaxY < cut.yMin || tMinY > cut.yMax) continue
      const next = []
      for (const poly of polys) next.push(...subtractConvexXZ(poly, cut.poly))
      polys = next
      clippedAny = true
      if (!polys.length) break
    }
    for (const poly of polys) {
      for (let i = 1; i + 1 < poly.length; i++) {
        pushV(poly[0]); pushV(poly[i]); pushV(poly[i + 1])
      }
    }
  }
  if (!clippedAny) return false
  if (!outP.length) {
    patchedSource.set(mesh, mesh.visible)
    mesh.visible = false
    return true
  }
  const nextGeo = new T.BufferGeometry()
  nextGeo.setAttribute('position', new T.Float32BufferAttribute(outP, 3))
  if (n) nextGeo.setAttribute('normal', new T.Float32BufferAttribute(outN, 3))
  if (u) nextGeo.setAttribute('uv', new T.Float32BufferAttribute(outU, 2))
  if (c) nextGeo.setAttribute('color', new T.Float32BufferAttribute(outC, 3))
  nextGeo.computeBoundingSphere()
  patchedGeoBackup.set(mesh, g)
  mesh.geometry = nextGeo
  return true
}

function opSemanticIds(op) {
  const list = []
  if (op.targetSemanticId) list.push(op.targetSemanticId)
  if (Array.isArray(op.targetSemanticIds)) list.push(...op.targetSemanticIds)
  return list
}

function boundsOverlap(a, b) {
  return a[0] <= b[3] && a[3] >= b[0] &&
    a[1] <= b[4] && a[4] >= b[1] &&
    a[2] <= b[5] && a[5] >= b[2]
}

function pointInBounds(x, y, z, b) {
  return x >= b[0] && x <= b[3] && y >= b[1] && y <= b[4] && z >= b[2] && z <= b[5]
}

function extractMaskedSubMesh(mesh, matchedIndices, op) {
  const srcGeo = mesh.geometry
  const posAttr = srcGeo.getAttribute('position')
  const normAttr = srcGeo.getAttribute('normal')
  const uvAttr = srcGeo.getAttribute('uv')
  const colAttr = srcGeo.getAttribute('color')
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', posAttr)
  if (normAttr) geo.setAttribute('normal', normAttr)
  if (uvAttr) geo.setAttribute('uv', uvAttr)
  if (colAttr) geo.setAttribute('color', colAttr)
  geo.setIndex(new T.BufferAttribute(matchedIndices, 1))
  geo.computeBoundingSphere()
  let material = mesh.material
  let ownsMaterial = false
  if (op.op === 'UPDATE_MATERIAL' && op.material && !Array.isArray(material)) {
    material = material.clone()
    ownsMaterial = true
    if (op.material.color) material.color?.set?.(op.material.color)
    if (op.material.roughness != null && 'roughness' in material) material.roughness = op.material.roughness
    if (op.material.metalness != null && 'metalness' in material) material.metalness = op.material.metalness
    if (op.material.opacity != null) {
      material.opacity = op.material.opacity
      material.transparent = op.material.opacity < 1
    }
  }
  const overlay = new T.Mesh(geo, material)
  overlay.name = `patch:${op.id}`
  overlay.userData.ownsMaterial = ownsMaterial
  overlay.castShadow = mesh.castShadow
  overlay.receiveShadow = mesh.receiveShadow
  if (op.op === 'TRANSFORM' && op.transform) {
    const t = op.transform
    overlay.position.set(t.translation[0], t.translation[1], t.translation[2])
    overlay.rotation.set(
      T.MathUtils.degToRad(t.rotation[0]),
      T.MathUtils.degToRad(t.rotation[1]),
      T.MathUtils.degToRad(t.rotation[2]),
      'XYZ',
    )
    overlay.scale.setScalar(t.scale)
  }
  patchOverlayGroup.add(overlay)
}

function applyStructuredPatchOps(patchList) {
  let affected = 0
  if (!patchList.length || !terrain?.source) return 0
  if (patchOverlayGroup.parent !== terrain.scene) terrain.scene.add(patchOverlayGroup)
  const continuousKinds = new Set(['pave', 'road', 'lawn'])
  for (const mesh of terrain.source.children) {
    if (!mesh.isMesh || !mesh.visible || !mesh.geometry) continue
    const standaloneId = mesh.userData?.semanticId
    if (standaloneId && patchList.some(op => op.op !== 'ADD' && opSemanticIds(op).includes(standaloneId))) {
      patchedSource.set(mesh, mesh.visible)
      mesh.visible = false
      affected++
      continue
    }
    const originalIndex = patchedIndexBackup.get(mesh) || mesh.geometry.getIndex()
    if (!originalIndex) continue
    const parts = Array.isArray(mesh.userData?.parts) ? mesh.userData.parts : []
    const posAttr = mesh.geometry.getAttribute('position')
    const arr = originalIndex.array
    const count = arr.length
    const hideMask = new Uint8Array(count / 3)
    const cutouts = []
    let meshHit = false
    const isContinuousMesh = continuousKinds.has(mesh.userData?.kind)
    for (const op of patchList) {
      if (op.op === 'ADD') continue
      const ids = opSemanticIds(op)
      const wantsCutout = (op.op === 'REMOVE' || op.op === 'REPLACE' || op.op === 'UPDATE_GEOMETRY') &&
        (Boolean(op.targetPolygon) || (Boolean(op.targetBounds) && isContinuousMesh && !ids.length && !op.targetPart))
      if (wantsCutout) {
        if (ids.length || op.targetPart) {
          const ranges = []
          for (const sp of parts) {
            const idMatch = ids.length && ids.includes(sp.id)
            const partMatch = op.targetPart && sp.part === op.targetPart
            if (!idMatch && !partMatch) continue
            if (op.targetBounds && !boundsOverlap(sp.bounds, op.targetBounds)) continue
            ranges.push([Math.floor(sp.iStart / 3), Math.min(hideMask.length, Math.floor((sp.iStart + sp.iCount) / 3))])
          }
          if (ranges.length) {
            cutouts.push(...opCutouts(op, ranges))
            affected++
          }
        } else if (isContinuousMesh || op.targetBounds) {
          cutouts.push(...opCutouts(op, null))
          affected++
        }
        continue
      }
      const extracted = []
      let opHit = false
      if (ids.length || op.targetPart) {
        for (const sp of parts) {
          const idMatch = ids.length && ids.includes(sp.id)
          const partMatch = op.targetPart && sp.part === op.targetPart
          if (!idMatch && !partMatch) continue
          if (op.targetBounds && !boundsOverlap(sp.bounds, op.targetBounds)) continue
          const tStart = Math.floor(sp.iStart / 3)
          const tEnd = Math.min(hideMask.length, Math.floor((sp.iStart + sp.iCount) / 3))
          for (let t = tStart; t < tEnd; t++) {
            hideMask[t] = 1
            opHit = true
            if (op.op === 'TRANSFORM' || op.op === 'UPDATE_MATERIAL') {
              const b = t * 3
              extracted.push(arr[b], arr[b + 1], arr[b + 2])
            }
          }
        }
      } else if (op.targetBounds) {
        const b = op.targetBounds
        for (let t = 0; t < hideMask.length; t++) {
          const k = t * 3
          const i0 = arr[k], i1 = arr[k + 1], i2 = arr[k + 2]
          const cx = (posAttr.getX(i0) + posAttr.getX(i1) + posAttr.getX(i2)) / 3
          const cy = (posAttr.getY(i0) + posAttr.getY(i1) + posAttr.getY(i2)) / 3
          const cz = (posAttr.getZ(i0) + posAttr.getZ(i1) + posAttr.getZ(i2)) / 3
          if (!pointInBounds(cx, cy, cz, b)) continue
          hideMask[t] = 1
          opHit = true
          if (op.op === 'TRANSFORM' || op.op === 'UPDATE_MATERIAL') extracted.push(i0, i1, i2)
        }
      }
      if (opHit) {
        meshHit = true
        affected++
        if (extracted.length) {
          const IndexCtor = posAttr.count > 65535 ? Uint32Array : Uint16Array
          extractMaskedSubMesh(mesh, new IndexCtor(extracted), op)
        }
      }
    }
    if (cutouts.length) {
      if (clipSpanWithCutouts(mesh, originalIndex, hideMask, cutouts)) continue
    }
    if (!meshHit) continue
    if (!patchedIndexBackup.has(mesh)) patchedIndexBackup.set(mesh, originalIndex)
    const kept = []
    for (let t = 0; t < hideMask.length; t++) {
      if (hideMask[t]) continue
      const k = t * 3
      kept.push(arr[k], arr[k + 1], arr[k + 2])
    }
    if (!kept.length) {
      patchedSource.set(mesh, mesh.visible)
      mesh.visible = false
    } else {
      const IndexCtor = posAttr.count > 65535 ? Uint32Array : Uint16Array
      mesh.geometry.setIndex(new T.BufferAttribute(new IndexCtor(kept), 1))
    }
  }
  return affected
}

let activeAppliedTasks = []
let activeAppliedSpaces = []

// Tasks whose approved model + scenePatch are temporarily hidden for the public original/improved comparison.
const comparisonOriginal = new Set()
function syncCommunityPreviewSuppression() {
  for (const model of community.children) {
    const id = model.userData?.taskId
    model.visible = !(preview && previewTaskId && id === previewTaskId) && !comparisonOriginal.has(id)
  }
}

// Client-side only: never mutates server state. showOriginal=true hides the task's model and scenePatch.
export function setCommunityTaskComparison(taskId, showOriginal = true) {
  if (taskId == null) return false
  if (showOriginal) comparisonOriginal.add(taskId)
  else if (!comparisonOriginal.delete(taskId)) return false
  syncCommunityPreviewSuppression()
  if (terrain) applySourcePatches()
  redraw(true)
  return true
}

let gatesApi = null, gatesLoad = null
export const getInteractiveAssetStates = () => gatesApi?.states() || []
function mountInteractions(model, task) {
  if (!task.interactionSchema?.objects?.length && !model.userData.gateSig) return
  return (gatesLoad ??= import('./gates.js').then(m => (gatesApi = m.createGates(redraw)))).then(api => {
    if (!model.parent || !terrain) return
    api.mount(model, task)
    api.hook(terrain)
    api.attach(renderer.domElement, camera, () => !campusWalk?.active && !gameOwnsCanvas && current?.id !== 'dorm' && !isCovered())
  }).catch(error => console.warn('可动对象载入失败', error))
}

function applyPreviewOverlayStyle(overlayActive) {
  if (!preview) return
  preview.traverse(o => {
    if (!o.isMesh || !o.material) return
    let p = o
    while (p) {
      if (p.userData?.isPreviewOutline) return
      p = p.parent
    }
    for (const m of [o.material].flat().filter(Boolean)) {
      if (!previewMatBackup.has(m)) {
        previewMatBackup.set(m, {
          transparent: Boolean(m.transparent),
          opacity: Number.isFinite(m.opacity) ? m.opacity : 1,
          depthWrite: m.depthWrite !== false,
        })
      }
      const orig = previewMatBackup.get(m)
      if (overlayActive) {
        m.transparent = true
        m.opacity = Math.min(orig.opacity, 0.58)
        if (!(m.alphaTest > 0)) m.depthWrite = false
        m.needsUpdate = true
      } else {
        m.transparent = orig.transparent
        m.opacity = orig.opacity
        m.depthWrite = orig.depthWrite
        m.needsUpdate = true
      }
    }
  })
}

function applySourcePatches(tasks = activeAppliedTasks, spaces = activeAppliedSpaces) {
  activeAppliedTasks = tasks
  activeAppliedSpaces = spaces
  restoreSourcePatches()
  const effectiveTasks = (preview && previewTaskId ? tasks.filter(t => t.id !== previewTaskId) : tasks)
    .filter(t => !comparisonOriginal.has(t.id))
  const structuredOps = []
  for (const task of effectiveTasks) {
    if (task.scenePatch?.ops?.length) structuredOps.push(...task.scenePatch.ops)
  }
  if (preview && previewCompareMode === 'improved' && previewPatchActive && previewPatch?.ops?.length) {
    structuredOps.push(...previewPatch.ops)
  }
  let patchCount = applyStructuredPatchOps(structuredOps)
  // Legacy fallback for historical sourceEdit tasks without a Scene Patch manifest.
  const revisions = effectiveTasks.filter(t => t.sourceEdit && !t.scenePatch?.ops?.length).map(task => {
    const space = spaces.find(s => s.id === task.spaceId)
    const point = task.point?.target
    return {polygon:space?.kind==='zone' ? null : space?.polygon, radius:space?.kind==='zone' ? 36 : 18,
      x:point?.[0], z:point?.[2]}
  })
  if (revisions.length) {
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
      patchCount++
    }
  }
  host.dataset.sourcePatches = String(patchCount)
  redraw(true)
}

export function setPreviewPatch(patch, active = true) {
  previewPatch = patch ? parseScenePatch(patch) : null
  previewPatchActive = Boolean(active)
  if (terrain) applySourcePatches()
  return Boolean(previewPatch)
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
  const tasks = rows.filter(isOutdoorApproved)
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
    model.userData.taskId = task.id
    if (!model.parent) community.add(model)
    placeModel(model, task.point, task.transform, true, task.coordinateSpace || 'local')
    mountInteractions(model, task)
  }
  syncCommunityPreviewSuppression()
  host.dataset.models = community.children.length
  redraw(true)
}

export function stopPreview() {
  ++previewVersion
  ++clearanceAsyncJob
  previewGizmoDragging = false
  const hadTaskSuppression = Boolean(previewTaskId)
  for (const gizmo of [previewTranslateGizmo, previewRotateGizmo]) {
    if (!gizmo) continue
    gizmo.detach()
    gizmo.enabled = false
    gizmo.getHelper().visible = false
  }
  if (previewPivot?.parent) previewPivot.removeFromParent()
  if (preview) dispose(preview)
  preview = null
  previewBox = null
  previewLocalBounds = null
  previewLocalCenter = null
  previewPoint = null
  previewCoordinateSpace = 'local'
  previewTaskId = null
  previewCompareMode = 'improved'
  previewGuidesVisible = true
  previewGizmoMode = null
  previewGizmoHandler = null
  previewGizmoDragHandler = null
  previewCameraListener = null
  syncCommunityPreviewSuppression()
  if (previewPatch || hadTaskSuppression) {
    previewPatch = null
    previewPatchActive = true
    if (terrain) applySourcePatches()
  }
  delete host.dataset.preview
  delete host.dataset.previewCompare
  delete host.dataset.previewGuides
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
  const hidden = [preview, community, previewTranslateGizmo?.getHelper(), previewRotateGizmo?.getHelper()].filter(o => o?.visible)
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
    placeModel(model,point,task.transform,true,task.coordinateSpace || 'local')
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

function mountLoadedPreview(result, point, transform, patch, coordinateSpace = 'local', taskId = null) {
  preview = result
  previewCoordinateSpace = coordinateSpace === 'world' ? 'world' : 'local'
  previewTaskId = taskId || null
  previewCompareMode = 'improved'
  previewGuidesVisible = true
  preview.position.set(0, 0, 0)
  preview.rotation.set(0, 0, 0)
  preview.scale.setScalar(1)
  preview.updateMatrixWorld(true)
  previewLocalBounds = new T.Box3().setFromObject(preview)
  previewLocalCenter = previewLocalBounds.getCenter(new T.Vector3())
  previewBox = buildPreviewOutline(previewLocalBounds)
  preview.add(previewBox)
  terrain.scene.add(preview)
  previewPoint = point
  syncCommunityPreviewSuppression()
  if (patch) setPreviewPatch(patch, true)
  else if (previewTaskId) applySourcePatches()
  adjustPreview(point, transform, true)
  attachPreviewGizmo()
  host.dataset.preview = 'ready'
  host.dataset.previewCompare = 'improved'
  host.dataset.previewGuides = 'on'
}

export function setPreviewCompareMode(mode = 'improved') {
  const normalized = mode === 'original' || mode === 'overlay' ? mode : 'improved'
  previewCompareMode = normalized
  if (preview) preview.visible = normalized !== 'original'
  if (previewBox) previewBox.visible = previewGuidesVisible && normalized !== 'original'
  applyPreviewOverlayStyle(normalized === 'overlay')
  syncCommunityPreviewSuppression()
  if (terrain) applySourcePatches()
  syncPreviewGizmos()
  host.dataset.previewCompare = previewCompareMode
  redraw(true)
  return previewCompareMode
}

export function getPreviewCompareMode() {
  return previewCompareMode
}

export function setPreviewGuidesVisible(visible = true) {
  previewGuidesVisible = Boolean(visible)
  if (previewBox) previewBox.visible = previewGuidesVisible && previewCompareMode !== 'original'
  syncPreviewGizmos()
  host.dataset.previewGuides = previewGuidesVisible ? 'on' : 'off'
  redraw(true)
  return previewGuidesVisible
}

export async function previewModel(url, point, transform, patch = null, coordinateSpace = 'local', taskId = null) {
  stopPreview()
  const version = previewVersion
  if (!terrain) await loadCampus()
  if (!terrain) throw new Error('请等待校园加载完成')
  const result = await loadContribution(url)
  if (version !== previewVersion) { dispose(result); return }
  mountLoadedPreview(result, point, transform, patch, coordinateSpace, taskId)
}

export async function previewModelBytes(bytes, point, transform, patch = null, coordinateSpace = 'local', taskId = null) {
  stopPreview()
  const version = previewVersion
  if (!terrain) await loadCampus()
  if (!terrain) throw new Error('请等待校园加载完成')
  const result = await parseContribution(bytes)
  if (version !== previewVersion) { dispose(result); return }
  mountLoadedPreview(result, point, transform, patch, coordinateSpace, taskId)
}

export function getPreviewWorldBottomCenter() {
  if (!preview) return null
  const bounds = exactPreviewWorldBounds()
  if (bounds.isEmpty()) return null
  const center = bounds.getCenter(new T.Vector3())
  return [center.x, bounds.min.y, center.z]
}

export function adjustPreview(point, transform, focus = false, { shadow = true } = {}) {
  if (!preview) return
  previewPoint = point
  placeModel(preview, point, transform, shadow, previewCoordinateSpace)
  syncPreviewPivot()
  if (previewGizmoMode) syncPreviewGizmos()
  else notifyPreviewCamera()
  if (!focus) return
  const bounds = previewWorldBounds()
  const size = bounds.getSize(new T.Vector3()).length()
  const distance = Math.min(800, Math.max(2, size * 1.65 / Math.min(1, camera.aspect)))
  bounds.getCenter(controls.target)
  camera.position.setFromSphericalCoords(distance, 1, point.orbit[0]).add(controls.target)
  controls.update()
  notifyPreviewCamera()
}

export function setPreviewTransformHandler(handler) {
  previewGizmoHandler = typeof handler === 'function' ? handler : null
}

export function setPreviewDragHandler(handler) {
  previewGizmoDragHandler = typeof handler === 'function' ? handler : null
}

export function setPreviewTransformMode(mode = null, space = 'world') {
  previewGizmoMode = ['both', 'translate', 'rotate'].includes(mode) ? mode : null
  previewGizmoSpace = space === 'local' ? 'local' : 'world'
  attachPreviewGizmo()
  return previewGizmoMode
}

export function setPreviewCameraListener(listener) {
  previewCameraListener = typeof listener === 'function' ? listener : null
  notifyPreviewCamera()
}

export function setPreviewInteractiveDrag(active) {
  const next = Boolean(active)
  previewGizmoDragging = next
  dragging = next
  if (controls) controls.enabled = !next
  if (next) {
    stopFly()
  } else {
    syncPreviewGizmos()
    if (renderer) renderer.shadowMap.needsUpdate = true
    redraw()
  }
}

export function applyPreviewDelta({ kind, axis, delta, space = previewGizmoSpace }) {
  if (!preview || !previewPoint || !previewPivot || !Number.isFinite(delta)) return null
  if (axis === 'x') _deltaAxis.set(1, 0, 0)
  else if (axis === 'y') _deltaAxis.set(0, 1, 0)
  else if (axis === 'z') _deltaAxis.set(0, 0, 1)
  else return null
  if (space === 'local') _deltaAxis.applyQuaternion(previewPivot.quaternion).normalize()
  if (kind === 'translate') {
    previewPivot.position.addScaledVector(_deltaAxis, delta)
  } else if (kind === 'rotate') {
    _deltaQuat.setFromAxisAngle(_deltaAxis, T.MathUtils.degToRad(delta))
    previewPivot.quaternion.premultiply(_deltaQuat).normalize()
  } else {
    return null
  }
  previewPivot.updateMatrixWorld(false)
  applyPivotToPreview()
  const pose = currentPreviewTransform()
  notifyPreviewCamera()
  redraw()
  return pose
}

const groundRaycaster = new T.Raycaster()
const downVec = new T.Vector3(0, -1, 0)
const rayOrigin = new T.Vector3()
const hitNormal = new T.Vector3()
const normalMatrix = new T.Matrix3()
const NON_SUPPORT_KINDS = new Set(['far', 'hill', 'outerContext', 'leaf', 'bark', 'shade', 'glass', 'rail', 'lit', 'label'])
const groundMeshBoxCache = new WeakMap()

function meshWorldBox(mesh) {
  let cached = groundMeshBoxCache.get(mesh)
  if (!cached) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    if (!mesh.geometry.boundingBox) return null
    mesh.updateMatrixWorld(false)
    cached = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld)
    groundMeshBoxCache.set(mesh, cached)
  }
  return cached
}

function insideCampusBounds(x, z) {
  return x >= -2400 && x <= 2050 && z >= -1750 && z <= 2650
}

function sampleMeshGroundAt(x, z, anchor, targets) {
  if (!targets.length) return null
  rayOrigin.set(x, anchor + 2.2, z)
  groundRaycaster.set(rayOrigin, downVec)
  groundRaycaster.near = 0
  groundRaycaster.far = 8.2
  const hits = groundRaycaster.intersectObjects(targets, false)
  let best = null
  for (const hit of hits) {
    if (!Number.isFinite(hit.point.y) || hit.point.y < anchor - 6 || hit.point.y > anchor + 2.2) continue
    if (hit.face?.normal) {
      normalMatrix.getNormalMatrix(hit.object.matrixWorld)
      hitNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize()
      if (hitNormal.y < 0.55) continue
    }
    if (best === null || hit.point.y > best) best = hit.point.y
  }
  return best
}

function samplePreviewGround(point, transform, bounds) {
  if (!Number.isFinite(bounds.min.x) || !Number.isFinite(bounds.max.x)) return null
  const cx = (bounds.min.x + bounds.max.x) * 0.5
  const cz = (bounds.min.z + bounds.max.z) * 0.5
  if (!insideCampusBounds(cx, cz) && !insideCampusBounds(point.target[0], point.target[2])) return null
  const anchor = terrain?.groundAt ? terrain.groundAt(point.target[0], point.target[2], point.target[1]) : point.target[1]
  const pad = 1.5
  const groundMeshes = terrain?.source?.children
    ? terrain.source.children.filter(m => {
        if (!m.isMesh || !m.visible || NON_SUPPORT_KINDS.has(m.userData?.kind)) return false
        const box = meshWorldBox(m)
        if (!box) return true
        return box.max.x >= bounds.min.x - pad && box.min.x <= bounds.max.x + pad &&
          box.max.z >= bounds.min.z - pad && box.min.z <= bounds.max.z + pad
      })
    : []
  const heights = []
  let meshHits = 0
  let fallbackHits = 0
  const steps = [0, .25, .5, .75, 1]
  for (const u of steps) {
    for (const v of steps) {
      const x = T.MathUtils.lerp(bounds.min.x, bounds.max.x, u)
      const z = T.MathUtils.lerp(bounds.min.z, bounds.max.z, v)
      const meshY = sampleMeshGroundAt(x, z, anchor, groundMeshes)
      if (meshY !== null) {
        heights.push(meshY)
        meshHits++
      } else if (terrain?.groundAt && insideCampusBounds(x, z)) {
        const y = terrain.groundAt(x, z, anchor)
        if (Number.isFinite(y)) {
          heights.push(y)
          fallbackHits++
        }
      }
    }
  }
  if (heights.length < 4) return null
  const minY = Math.min(...heights)
  const maxY = Math.max(...heights)
  const round = value => Math.round(value * 10000) / 10000
  const spread = round(maxY - minY)
  const method = meshHits && fallbackHits ? 'hybrid' : meshHits ? 'mesh-raycast' : 'terrain-height'
  return {
    source: 'campus-terrain',
    method,
    minY: round(minY),
    maxY: round(maxY),
    spread,
    samples: heights.length,
    stable: spread <= .12,
    clearanceMin: round(bounds.min.y - maxY),
    clearanceMax: round(bounds.min.y - minY),
  }
}

function samplePreviewGroundFast(point, bounds) {
  if (!Number.isFinite(bounds.min.x) || !Number.isFinite(bounds.max.x)) return null
  const cx = (bounds.min.x + bounds.max.x) * 0.5
  const cz = (bounds.min.z + bounds.max.z) * 0.5
  if (!insideCampusBounds(cx, cz) && !insideCampusBounds(point.target[0], point.target[2])) return null
  if (!terrain?.groundAt) return null
  const anchor = terrain.groundAt(point.target[0], point.target[2], point.target[1])
  const heights = []
  const steps = [0, .25, .5, .75, 1]
  for (const u of steps) {
    for (const v of steps) {
      const x = T.MathUtils.lerp(bounds.min.x, bounds.max.x, u)
      const z = T.MathUtils.lerp(bounds.min.z, bounds.max.z, v)
      if (!insideCampusBounds(x, z)) continue
      const y = terrain.groundAt(x, z, anchor)
      if (Number.isFinite(y)) heights.push(y)
    }
  }
  if (heights.length < 4) return null
  const minY = Math.min(...heights)
  const maxY = Math.max(...heights)
  const round = value => Math.round(value * 10000) / 10000
  const spread = round(maxY - minY)
  return {
    source: 'campus-terrain',
    method: 'terrain-height',
    minY: round(minY),
    maxY: round(maxY),
    spread,
    samples: heights.length,
    stable: spread <= .12,
    clearanceMin: round(bounds.min.y - maxY),
    clearanceMax: round(bounds.min.y - minY),
  }
}

export function measurePreviewClearance(point, input, { fast = false } = {}) {
  if (!preview || !terrain) return { ok: false, reason: '场景尚未加载，暂时无法测量离地间隙' }
  const transform = normalizeSpatialTransform(input)
  placeModel(preview, point, transform, false, previewCoordinateSpace)
  syncPreviewPivot()
  const bounds = fast ? previewWorldBounds() : exactPreviewWorldBounds()
  const surface = fast ? samplePreviewGroundFast(point, bounds) : samplePreviewGround(point, transform, bounds)
  if (!surface) return { ok: false, reason: '模型占地范围内没有可用的校园地面' }
  return { ok: true, surface }
}

let clearanceAsyncJob = 0
export function measurePreviewClearanceAsync(point, input, onDone) {
  const job = ++clearanceAsyncJob
  if (!preview || !terrain) { onDone?.({ ok: false, reason: '场景尚未加载，暂时无法测量离地间隙' }); return () => {} }
  const transform = normalizeSpatialTransform(input)
  const bounds = exactPreviewWorldBounds()
  if (!Number.isFinite(bounds.min.x) || !Number.isFinite(bounds.max.x)) {
    onDone?.({ ok: false, reason: '模型占地范围内没有可用的校园地面' })
    return () => {}
  }
  const cx = (bounds.min.x + bounds.max.x) * 0.5
  const cz = (bounds.min.z + bounds.max.z) * 0.5
  if (!insideCampusBounds(cx, cz) && !insideCampusBounds(point.target[0], point.target[2])) {
    onDone?.({ ok: false, reason: '模型占地范围内没有可用的校园地面' })
    return () => {}
  }
  const anchor = terrain?.groundAt ? terrain.groundAt(point.target[0], point.target[2], point.target[1]) : point.target[1]
  const pad = 1.5
  const groundMeshes = terrain?.source?.children
    ? terrain.source.children.filter(m => {
        if (!m.isMesh || !m.visible || NON_SUPPORT_KINDS.has(m.userData?.kind)) return false
        const box = meshWorldBox(m)
        if (!box) return true
        return box.max.x >= bounds.min.x - pad && box.min.x <= bounds.max.x + pad &&
          box.max.z >= bounds.min.z - pad && box.min.z <= bounds.max.z + pad
      })
    : []
  const coords = []
  const steps = [0, .25, .5, .75, 1]
  for (const u of steps) {
    for (const v of steps) {
      coords.push([T.MathUtils.lerp(bounds.min.x, bounds.max.x, u), T.MathUtils.lerp(bounds.min.z, bounds.max.z, v)])
    }
  }
  const heights = []
  let meshHits = 0
  let fallbackHits = 0
  let idx = 0
  let timer = 0
  const cancel = () => {
    clearTimeout(timer)
    if (clearanceAsyncJob === job) clearanceAsyncJob++
  }
  const step = () => {
    if (job !== clearanceAsyncJob || !preview || previewGizmoDragging) return
    const end = Math.min(coords.length, idx + 4)
    for (; idx < end; idx++) {
      const [x, z] = coords[idx]
      const meshY = sampleMeshGroundAt(x, z, anchor, groundMeshes)
      if (meshY !== null) {
        heights.push(meshY)
        meshHits++
      } else if (terrain?.groundAt && insideCampusBounds(x, z)) {
        const y = terrain.groundAt(x, z, anchor)
        if (Number.isFinite(y)) {
          heights.push(y)
          fallbackHits++
        }
      }
    }
    if (idx < coords.length) {
      timer = setTimeout(step, 16)
      return
    }
    if (heights.length < 4) {
      onDone?.({ ok: false, reason: '模型占地范围内没有可用的校园地面' })
      return
    }
    const minY = Math.min(...heights)
    const maxY = Math.max(...heights)
    const round = value => Math.round(value * 10000) / 10000
    const spread = round(maxY - minY)
    const method = meshHits && fallbackHits ? 'hybrid' : meshHits ? 'mesh-raycast' : 'terrain-height'
    onDone?.({
      ok: true,
      surface: {
        source: 'campus-terrain',
        method,
        minY: round(minY),
        maxY: round(maxY),
        spread,
        samples: heights.length,
        stable: spread <= .12,
        clearanceMin: round(bounds.min.y - maxY),
        clearanceMax: round(bounds.min.y - minY),
      },
    })
  }
  timer = setTimeout(step, 16)
  return cancel
}

export function fitPreviewToGround(point, input) {
  if (!preview || !terrain) return { ok: false, reason: '场景尚未加载，暂时无法读取地面' }
  const transform = normalizeSpatialTransform(input)
  placeModel(preview, point, transform, false, previewCoordinateSpace)
  const bounds = exactPreviewWorldBounds()
  const surface = samplePreviewGround(point, transform, bounds)
  if (!surface) return { ok: false, reason: '模型占地范围内没有可用的校园地面' }
  const delta = surface.maxY - bounds.min.y
  const fitted = normalizeSpatialTransform({
    ...transform,
    translation: [
      transform.translation[0],
      transform.translation[1] + delta,
      transform.translation[2],
    ],
  })
  placeModel(preview, point, fitted, true, previewCoordinateSpace)
  attachPreviewGizmo()
  return {
    ok: true,
    transform: fitted,
    surface: {
      ...surface,
      clearanceMin: 0,
      clearanceMax: Math.round((surface.maxY - surface.minY) * 10000) / 10000,
    },
  }
}

export function setCameraPose(view) {
  if (!camera || !controls || !view) return false
  stopFly()
  const converted = blenderCameraToThree({
    location: view.location,
    rotationEuler: view.rotationEuler,
    focalMm: view.focalMm,
    sensorWidthMm: view.sensorWidthMm,
    aspect: camera.aspect || 16 / 9,
  })
  camera.position.fromArray(converted.position)
  camera.up.fromArray(converted.up)
  camera.fov = T.MathUtils.clamp(converted.fovDeg, 12, 125)
  camera.updateProjectionMatrix()
  controls.target.fromArray(converted.target)
  controls.update()
  camera.up.set(0, 1, 0)
  redraw(true)
  return true
}

let districtScheduled = false
function scheduleDistrict() {
  if (districtScheduled) return
  districtScheduled = true
  const load = () => {
    if (document.hidden || current?.id === 'dorm' || campusWalk?.active || isCovered()) {
      districtScheduled = false
      dirtyWhileOccluded = true
      return
    }
    terrain.ensureFullDistrict?.()
  }
  if (window.requestIdleCallback) window.requestIdleCallback(load, {timeout: 1000})
  else setTimeout(load, 100)
}

function isCovered() {
  return !$('atlas').hidden || !$('featurePage').hidden || $('deskStudio').open ||
    $('localAlignment').open || $('examplesDialog').open
}

function draw(timestamp) {
  scheduled = false
  if (document.hidden || isCovered()) {
    dirtyWhileOccluded = true
    return
  }
  if (!current) return
  if (!renderer || !$('still').hidden || renderer.getContext().isContextLost()) return
  const scene = current?.id === 'dorm' ? dorm : terrain?.scene
  if (!scene) return
  // A pending redraw can run while go() is still preparing a deep link.
  if (scene !== dorm && current.id !== 'home' && current.id !== 'gate' && !terrain.campusDetailsReady && !campusWalk?.active) return
  if (current.directWalk && !campusWalk?.active) return
  // Resizing clears the drawing buffer. Always paint before yielding to the browser.
  if (walkLighting) walkLighting.sampleFrame(timestamp)
  const ratio = renderRatio()
  if (!dragging && renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
  if (controls?.enabled && controls.enableDamping && !campusWalk?.active) {
    _prevCamPos.copy(camera.position)
    _prevTarget.copy(controls.target)
    inDampingUpdate = true
    const moved = controls.update()
    inDampingUpdate = false
    clampCampusCamera()
    // Stop the damping loop once the camera has settled: idle scenes cost 0 FPS / 0% GPU.
    if (moved && (_prevCamPos.distanceToSquared(camera.position) >= 1e-10 || _prevTarget.distanceToSquared(controls.target) >= 1e-10)) redraw()
  }
  camera.updateMatrixWorld()
  if (previewCameraListener) notifyPreviewCamera()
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
  if (walkLighting) walkLighting.render()
  else {
    renderer.shadowMap.enabled = scene === dorm ? !lowPowerDevice : !terrain?.lite
    renderer.render(scene, camera)
  }
  if (!walkLighting) noteRenderTime(performance.now() - renderStarted)
  if (mode === 'smart') smartHome?.project(camera, host.clientWidth, host.clientHeight)
  if (mode === 'walk') walk?.project()
  if (host.dataset.scene !== current?.id) {
    clearLoadingStages()
    $('loading').hidden = true
    host.dataset.scene = current?.id
    const mark = `openzgca:scene:${current.id}`
    performance.clearMarks(mark)
    performance.mark(mark)
    document.dispatchEvent(new CustomEvent('openzgca-scene-ready', { detail: current?.id }))
  }
  if (scene === dorm) return
  if (campusWalk?.active) {
    const {x,z}=camera.position
    if (!terrain.campusDetailsReady && (x < -60 || z < -40 || x > 65)) loadDetails()
    if (!terrain.fullDistrictReady && (x < -155 || x > 190 || z < -185 || z > 80)) terrain.ensureFullDistrict?.()
    return
  }
  if (!campusWarmupQueued) {
    campusWarmupQueued = true
    requestAnimationFrame(() => {
      if (window.requestIdleCallback) window.requestIdleCallback(warmCampusShaders, { timeout: 1400 })
      else setTimeout(warmCampusShaders, 700)
    })
  }
  if (!terrain.campusDetailsReady && !detailsQueued) {
    detailsQueued = true
    requestAnimationFrame(() => {
      const load=()=>{
        if (campusWalk?.active) { detailsQueued=false; return }
        loadDetails()
      }
      if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 1200 })
      else setTimeout(load, 100)
    })
  }
  scheduleDistrict()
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
  if (document.hidden) {
    dirtyWhileOccluded = true
    return
  }
  if (!scheduled) requestAnimationFrame(draw)
  scheduled = true
}

let qualityTimer = 0, slowSamples = 0, degraded = false, lastSlowFrame = 0
const nativeRatio = () => Math.min(window.devicePixelRatio, (lowPowerDevice || compactViewport || (navigator.deviceMemory || 8) <= 4) ? 1 : 1.25)
function renderRatio() {
  if (walkLighting) return Math.min(nativeRatio(), Math.sqrt(2100000/Math.max(1,viewW*viewH))) * walkLighting.scale
  return degraded ? Math.min(0.85,nativeRatio()*.78) : nativeRatio()
}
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
  if (gameOwnsCanvas) return
  const { clientWidth: w, clientHeight: h } = host
  viewW = w
  viewH = h
  footerH = document.querySelector('footer')?.offsetHeight || 0
  toolsW = $('tools')?.offsetWidth || 0
  if (!renderer || w === 0 || h === 0) return
  for (const pin of $('pins').children) pin._halfW = null
  renderer.setPixelRatio(renderRatio())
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
  const points=_ovPoints[bridge]??=bridge?routes.flatMap(r=>r.points.map(([x,z])=>new T.Vector3(x,9.32,z))):[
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
  const back=_ovBack.setFromSphericalCoords(1,Math.PI/2-e,a)
  const right=_ovRight.crossVectors(camera.up,back).normalize()
  const up=_ovUp.crossVectors(back,right)
  const slope=Math.tan(T.MathUtils.degToRad(camera.fov/2))
  const fitX=(w-side-16)/h*slope*.94,fitY=(h-top-bottom)/h*slope*.92
  const dx=(16-side)/h*slope,dy=(bottom-top)/h*slope
  const center=_ovBox.setFromPoints(points).getCenter(_ovCenter)
  let radius=0
  for(const p of points){
    const v=_ovTmp.copy(p).sub(center),z=v.dot(back)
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
  const [GLTFLoader, bytes] = await Promise.all([getGLTFLoader(), res.arrayBuffer()])
  if (current?.id === 'dorm' && $('still').hidden) $('loading').textContent = '正在解析宿舍模型'
  const gltf = await new GLTFLoader().parseAsync(bytes, '/dorm/')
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
  if (compatMode) {
    mode = 'still'
    const still = $('still')
    if (still) {
      if (!still.getAttribute('src') && still.dataset.src) still.src = still.dataset.src
      still.hidden = false
    }
    $('loading').hidden = true
    $('tools').hidden = false
    document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === 'still'))
    return
  }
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
  if (mode === 'still') {
    const still = $('still')
    if (!still.getAttribute('src') && still.dataset.src) still.src = still.dataset.src
  }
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
  clearLoadingStages()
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
  if (compatMode) {
    clearLoadingStages()
    $('loading').hidden = true
    const still = $('still')
    const resolved = place.id === 'dorm'
      ? '/dorm/render.webp'
      : (compatImageResolver?.(place.id) || compatImageResolver?.('home') || '')
    if (still && resolved) {
      still.src = resolved
      still.alt = `${place.name || '北京中关村学院'} 高清预览`
      still.hidden = false
    }
    resetCompatView()
    if (place.id === 'dorm') {
      $('roomModes').hidden = false
      document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === 'still'))
    }
    $('tools').hidden = false
    host.dataset.scene = place.id
    const mark = `openzgca:scene:${place.id}`
    performance.clearMarks(mark)
    performance.mark(mark)
    document.dispatchEvent(new CustomEvent('openzgca-scene-ready', { detail: place.id }))
    return
  }
  if (place.directWalk) {
    void Promise.allSettled([import('./campus-walk.js'), import('./walk-lighting.js').then(m=>m.preloadWalkTextures()), import('./walk-people.js')])
  }
  if (renderer && host.clientWidth > 0 && (renderer.domElement.clientWidth !== host.clientWidth || renderer.domElement.clientHeight !== host.clientHeight)) size()
  host.removeAttribute('data-scene')
  clearLoadingStages()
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
    renderLoadingStages('white')
    await loadCampus()
    if (version !== goVersion) return
  }
  if (place.id !== 'dorm' && place.id !== 'home') {
    if (!place.directWalk || place.id !== 'gate') await terrain?.ensureCampusDetails()
    if (version !== goVersion) return
    await terrain?.preparePlace?.(place)
    if (version !== goVersion) return
  }
  if (place.campusWalk && place.id !== 'dorm' && terrain) {
    const walkCtrl = await ensureCampusWalk()
    if (version !== goVersion || current !== place || !terrain) return
    walkCtrl.start({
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

function ensureCampusWalk() {
  if (campusWalk) return Promise.resolve(campusWalk)
  return (campusWalkPromise ??= import('./campus-walk.js').then(({ createCampusWalk }) => {
    campusWalk = createCampusWalk({
      camera, renderer, canvas: renderer.domElement, host, controls, redraw, getTerrain: () => terrain, landmarks: map.places,
      getGatesApi: () => gatesApi,
      getWalkLighting: () => walkLighting,
      getLighting: getSceneLighting,
      setLighting: setSceneLighting,
      preparePlace: p => terrain?.preparePlace?.(p),
      ensureDistrict: () => terrain?.ensureFullDistrict?.(),
      getFloorPlaces: () => floorPlaces,
      ensureFloorPlaces: async () => { if (!floorPlaces.length) await refreshModels(); return floorPlaces },
      enterWalkFloor: place => showWalkFloor(place),
      leaveWalkFloor: () => { if (activeFloor) clearFloor() },
      getColliderRoots: () => ({ source: terrain?.source, indoor, community }),
      onChange(active) {
        const session = ++walkSession
        if (!active) {
          if (current?.directWalk) current.directWalk = false
          walkLighting?.dispose()
          walkLighting = null
          restoreQuality()
          return
        }
        stopFly()
        import('./walk-lighting.js').then(({ createWalkLighting }) => {
          if (session !== walkSession) return
          walkLighting = createWalkLighting({ renderer, terrain, camera, redraw, lowPowerDevice: lowPowerDevice || compactViewport })
          campusWalk?.onLightingReady?.(walkLighting)
          redraw(true)
        }).catch(error => console.warn('步行光照载入失败', error))
      },
    })
    return campusWalk
  }).catch(err => {
    campusWalkPromise = null
    throw err
  }))
}

export const getCampusWalkDebug = () => campusWalk?.debug?.() || null

function applyCompatTransform() {
  const still = $('still')
  if (!still) return
  still.style.transform = compatZoom > 1.001 || compatPanX || compatPanY
    ? `translate(${compatPanX}px, ${compatPanY}px) scale(${compatZoom})`
    : ''
}
function resetCompatView() {
  compatZoom = 1
  compatPanX = 0
  compatPanY = 0
  applyCompatTransform()
}
function enableCompatMode() {
  if (compatMode) return
  compatMode = true
  clearLoadingStages()
  $('loading').hidden = true
  document.body.classList.add('compat-2d')
  const still = $('still')
  if (still) {
    let drag = null
    still.addEventListener('pointerdown', e => {
      if (!compatMode || e.button !== 0 || compatZoom <= 1.01) return
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: compatPanX, oy: compatPanY }
      still.setPointerCapture?.(e.pointerId)
    })
    still.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.id) return
      const maxX = host.clientWidth * (compatZoom - 1) * 0.5
      const maxY = host.clientHeight * (compatZoom - 1) * 0.5
      compatPanX = Math.max(-maxX, Math.min(maxX, drag.ox + (e.clientX - drag.x)))
      compatPanY = Math.max(-maxY, Math.min(maxY, drag.oy + (e.clientY - drag.y)))
      applyCompatTransform()
    })
    const endDrag = () => { drag = null }
    still.addEventListener('pointerup', endDrag)
    still.addEventListener('pointercancel', endDrag)
    still.addEventListener('wheel', e => {
      if (!compatMode) return
      e.preventDefault()
      compatZoom = Math.max(1, Math.min(3, compatZoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))
      if (compatZoom <= 1.01) resetCompatView()
      else applyCompatTransform()
    }, { passive: false })
  }
  $('reset').onclick = resetCompatView
  $('in').onclick = () => {
    compatZoom = Math.min(3, compatZoom * 1.28)
    applyCompatTransform()
  }
  $('out').onclick = () => {
    compatZoom = Math.max(1, compatZoom / 1.28)
    if (compatZoom <= 1.01) resetCompatView()
    else applyCompatTransform()
  }
  if (!$('compatBanner')) {
    const banner = document.createElement('div')
    banner.id = 'compatBanner'
    banner.className = 'surface compat-banner'
    banner.setAttribute('role', 'status')
    banner.innerHTML = '<span><strong>兼容图览模式</strong>：当前浏览器未启用 WebGL 2，已自动切换高清图览；地标浏览、共建地图、共建体验与 2D 校园小游戏均可正常使用。开启硬件加速或使用新版 Chrome / Edge / Safari / Firefox 可体验完整 3D。</span><button type="button" aria-label="关闭兼容模式提示">知道了</button>'
    banner.querySelector('button').onclick = () => banner.remove()
    host.parentElement?.append(banner)
  }
}

export async function init() {
  if (controls || compatMode) return
  try {
    renderer = requestRenderer()
    if (!renderer) {
      enableCompatMode()
      return
    }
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
    $('pins').addEventListener('wheel',event=>{
      event.preventDefault()
      renderer.domElement.dispatchEvent(new WheelEvent('wheel',event))
    },{passive:false})
    size()
    reset()
    new ResizeObserver(size).observe(host)
    $('reset').onclick = reset
    const resumeDraw = () => {
      if (dirtyWhileOccluded) {
        dirtyWhileOccluded = false
        redraw()
      }
    }
    document.addEventListener('openzgca-visibility', resumeDraw)
    document.addEventListener('visibilitychange', resumeDraw)
    const viewKeys = new Map([['0','reset'],['+','in'],['=','in'],['-','out'],['_','out']])
    host.addEventListener('keydown', event => {
      if (event.target !== host || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
          !controls.enabled || campusWalk?.active || mode === 'walk' || !$('still').hidden || isCovered()) return
      if (event.key === 'Escape') {
        host.blur()
        return
      }
      const action = viewKeys.get(event.key)
      const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
      const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
      if (!action && !dx && !dy) return
      event.preventDefault()
      stopFly()
      if (action) return $(action).click()
      const step = Math.PI / 24
      camera.position.setFromSphericalCoords(controls.getDistance(),
        T.MathUtils.clamp(controls.getPolarAngle() + dy * step, .001, controls.maxPolarAngle),
        controls.getAzimuthalAngle() + dx * step).add(controls.target)
      controls.update()
      clampCampusCamera()
      redraw()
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
  } catch (err) { error(err) }
}

export async function ensureCampus() {
  if (!renderer) await init()
  if (!terrain) await loadCampus()
  return terrain
}

// Play and Studio cover the explorer. Hand over the canvas, never the explorer's camera or controls.
let gameOwnsCanvas = false
async function acquireCampusCanvas(stage, signal, ariaLabel) {
  const campus = await ensureCampus()
  await campus?.ensureCampusDetails()
  signal.throwIfAborted()
  if (!campus || !renderer || !controls) throw Error('校园场景不可用')
  if (gameOwnsCanvas) throw Error('校园画布已被占用')
  stopFly()
  stopCampusWalk()
  const canvas = renderer.domElement
  const previous = {
    enabled: controls.enabled,
    style: canvas.getAttribute('style'),
    label: canvas.getAttribute('aria-label'),
    shadows: renderer.shadowMap.enabled,
    toneMapping: renderer.toneMapping,
    toneMappingExposure: renderer.toneMappingExposure,
  }
  gameOwnsCanvas = true
  controls.enabled = false
  stage.prepend(canvas)
  canvas.setAttribute('aria-label', ariaLabel)
  canvas.style.width = canvas.style.height = '100%'
  renderer.shadowMap.enabled = !campus.lite
  renderer.shadowMap.needsUpdate = true
  signal.addEventListener('abort', () => {
    gameOwnsCanvas = false
    host.append(canvas)
    for (const [attr, value] of [['style', previous.style], ['aria-label', previous.label]]) {
      if (value == null) canvas.removeAttribute(attr)
      else canvas.setAttribute(attr, value)
    }
    controls.enabled = previous.enabled
    renderer.shadowMap.enabled = previous.shadows
    renderer.toneMapping = previous.toneMapping
    renderer.toneMappingExposure = previous.toneMappingExposure
    size()
    redraw(true)
  }, { once: true })
  return { campus, renderer, canvas }
}

export function useCampusForGame(stage, signal) {
  return acquireCampusCanvas(stage, signal, '三维校园飞行地图')
}

export function useCampusForStudio(stage, signal) {
  return acquireCampusCanvas(stage, signal, 'Studio 三维运镜视口')
}

export async function toggleCampusWalk(options={}) {
  if (compatMode) return
  if (campusWalk?.active) return campusWalk.stop()
  if (current?.id === 'dorm') return
  const version = goVersion
  if (!terrain) await loadCampus()
  if (current?.id !== 'home' && current?.id !== 'gate') await terrain?.ensureCampusDetails()
  if (!terrain || current?.id === 'dorm' || version !== goVersion || gameOwnsCanvas || isCovered()) return
  const walkCtrl = await ensureCampusWalk()
  if (!terrain || current?.id === 'dorm' || version !== goVersion || gameOwnsCanvas || isCovered()) return
  const mapped = current?.walk ? {walk:current.walk,walkPitch:current.walkPitch} : {}
  walkCtrl.start({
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
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    controls.target.copy(endTarget)
    camera.position.copy(endPos)
    controls.update()
    clampCampusCamera()
    redraw()
    return
  }
  if (startPos.distanceTo(endPos) < 0.8 && startTarget.distanceTo(endTarget) < 0.8) {
    redraw()
    return
  }
  const t0 = performance.now()
  // Glide over rooftops: blend azimuth/elevation/radius around the moving target and add a parabolic altitude arc.
  const startSph = new T.Spherical().setFromVector3(startPos.clone().sub(startTarget))
  const endSph = new T.Spherical().setFromVector3(endPos.clone().sub(endTarget))
  const dAzimuth = Math.atan2(Math.sin(endSph.theta - startSph.theta), Math.cos(endSph.theta - startSph.theta))
  const horizDist = Math.hypot(endTarget.x - startTarget.x, endTarget.z - startTarget.z)
  const lift = Math.min(48, horizDist * 0.16)
  const sph = new T.Spherical(), offset = new T.Vector3()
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
      sph.set(
        T.MathUtils.lerp(startSph.radius, endSph.radius, k),
        T.MathUtils.clamp(T.MathUtils.lerp(startSph.phi, endSph.phi, k), 0.001, Math.PI - 0.001),
        startSph.theta + dAzimuth * k)
      camera.position.copy(controls.target).add(offset.setFromSpherical(sph))
      camera.position.y += lift * Math.sin(Math.PI * k)
      controls.update()
      clampCampusCamera()
      redraw()
      if (u >= 1) finish()
      else flyFrame = requestAnimationFrame(step)
    }
    flyFrame = requestAnimationFrame(step)
  })
}

let campusLoad, campusWarmupQueued = false, detailsQueued = false
function loadDetails() {
  if (document.hidden || current?.id === 'dorm' || dragging || isCovered()) {
    detailsQueued = false
    return
  }
  terrain.ensureCampusDetails().catch(error => console.warn('校园细节加载失败', error))
}
async function warmCampusShaders() {
  if (document.hidden || current?.id === 'dorm' || campusWalk?.active || !terrain || dragging || renderer.getContext().isContextLost()) {
    campusWarmupQueued = false
    return
  }
  try { await renderer.compileAsync?.(terrain.scene, camera) } catch {}
}
function loadCampus() {
  return campusLoad ??= buildCampus().catch(err => {
    campusLoad = null
    if (current?.id !== 'dorm') error(err)
  })
}
async function buildCampus() {
    // Fetch the catalogue while stages 1-4 build; large community GLBs wait for the first frame.
    const warm = Promise.all([cachedJson('/api/tasks'), cachedJson('/api/spaces')]).then(([rows, catalogue]) => {
      setPreviewVersions(catalogue?.previewVersions)
      return [rows, catalogue]
    }).catch(() => [])
    const {createScene} = await import('../maps/zgca/scene.js')
    terrain = await createScene(map, async info => {
      if (current?.id === 'dorm' || isCovered()) return
      renderLoadingStages(info.stage)
      host.dataset.stage = info.stage
      if (info.skipRender) return
      if (!document.hidden && renderer && $('still').hidden && !renderer.getContext().isContextLost()) {
        renderer.shadowMap.enabled = Boolean(info.shadows)
        if (info.shadows) renderer.shadowMap.needsUpdate = true
        camera.updateMatrixWorld()
        renderer.render(info.scene, camera)
      }
      await paintFrame()
    })
    terrain.redraw = shadow => redraw(shadow)
    terrain.onGeometryUpdated = () => applySourcePatches()
    terrain.scene.add(community,indoor)
    renderer.shadowMap.needsUpdate = true
    redraw(true)
    requestAnimationFrame(() => {
      // Community GLBs can be large and must not compete with the campus first frame.
      warm.then(([rows, catalogue]) => refreshModels(catalogue, rows)).catch(console.warn)
      if (!terrain.lite) {
        Promise.resolve(terrain?.prepare?.({ onPrimaryReady: () => redraw(true) }))
          .then(() => redraw(true))
          .catch(error => console.warn('校园反射预热失败', error))
      }
    })
}
