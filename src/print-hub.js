import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createIcons, X, FileDown, RotateCcw, Building2, Box, Monitor, RefreshCw, SlidersHorizontal } from 'lucide'
import { printCatalog } from '../server/print-catalog.js'
import { openFeaturePage, closeFeaturePage } from './feature-state.js'
import { normalizeDesign, parts as deskParts, byType } from './desk-config.js'
import { makeObject, loadOpenObject } from './desk-objects.js'
import './feature-pages.css'
import './print-hub.css'

const icons = { X, FileDown, RotateCcw, Building2, Box, Monitor, RefreshCw, SlidersHorizontal }

const stlCache = new Map()
const glbCache = new Map()
const stlLoader = new STLLoader()
const gltfLoader = new GLTFLoader()

function loadStl(id) {
  if (!stlCache.has(id)) {
    stlCache.set(id, stlLoader.loadAsync(`/print/${id}.stl`).then(geo => {
      geo.computeBoundingBox()
      const b = geo.boundingBox
      geo.translate(-b.min.x, -b.min.y, -b.min.z)
      geo.computeBoundingBox()
      return geo
    }).catch(err => {
      stlCache.delete(id)
      throw err
    }))
  }
  return stlCache.get(id)
}

function loadGlb(url) {
  if (!glbCache.has(url)) {
    glbCache.set(url, gltfLoader.loadAsync(url).then(gltf => gltf.scene).catch(err => {
      glbCache.delete(url)
      throw err
    }))
  }
  return glbCache.get(url)
}

// Convert a list of visible Three.js meshes (Y-up) into a single flat Z-up STL geometry.
function meshesToZUpGeometry(root) {
  root.updateMatrixWorld(true)
  const draws = []
  let totalVerts = 0
  root.traverse(obj => {
    if (!obj.isMesh) return
    let p = obj
    while (p) {
      if (!p.visible) return
      p = p.parent
    }
    const g = obj.geometry
    const pos = g?.attributes?.position
    if (!g || !pos) return
    const vCount = g.index ? g.index.count : pos.count
    if (vCount <= 0 || vCount % 3) return
    totalVerts += vCount
    draws.push({ g, pos, vCount, mat: obj.matrixWorld.clone() })
  })
  if (!draws.length || !totalVerts) return null
  const out = new Float32Array(totalVerts * 3)
  const v = new T.Vector3()
  let offset = 0
  for (const { g, pos, vCount, mat } of draws) {
    const mirrored = mat.determinant() < 0
    const tris = vCount / 3
    for (let t = 0; t < tris; t++) {
      for (let c = 0; c < 3; c++) {
        const slot = t * 3 + (mirrored ? 2 - c : c)
        const idx = g.index ? g.index.getX(slot) : slot
        v.fromBufferAttribute(pos, idx).applyMatrix4(mat)
        out[offset++] = v.x
        out[offset++] = -v.z
        out[offset++] = v.y
      }
    }
  }
  const geo = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(out, 3))
  geo.computeBoundingBox()
  const b = geo.boundingBox
  if (b && !b.isEmpty()) geo.translate(-b.min.x, -b.min.y, -b.min.z)
  geo.computeBoundingBox()
  geo.computeVertexNormals()
  return geo
}

// Merge already-Z-up BufferGeometries (with optional Matrix4 transforms) into one BufferGeometry.
function mergeZUp(entries) {
  const chunks = []
  let totalVerts = 0
  for (const { geo, matrix } of entries) {
    const pos = geo.attributes?.position
    if (!pos) continue
    const vCount = geo.index ? geo.index.count : pos.count
    if (vCount <= 0 || vCount % 3) continue
    totalVerts += vCount
    chunks.push({ geo, pos, vCount, matrix })
  }
  if (!totalVerts) return null
  const out = new Float32Array(totalVerts * 3)
  const v = new T.Vector3()
  let offset = 0
  for (const { geo, pos, vCount, matrix } of chunks) {
    const mirrored = matrix ? matrix.determinant() < 0 : false
    const tris = vCount / 3
    for (let t = 0; t < tris; t++) {
      for (let c = 0; c < 3; c++) {
        const slot = t * 3 + (mirrored ? 2 - c : c)
        const idx = geo.index ? geo.index.getX(slot) : slot
        v.fromBufferAttribute(pos, idx)
        if (matrix) v.applyMatrix4(matrix)
        out[offset++] = v.x
        out[offset++] = v.y
        out[offset++] = v.z
      }
    }
  }
  const merged = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(out, 3))
  merged.computeBoundingBox()
  const b = merged.boundingBox
  if (b && !b.isEmpty()) merged.translate(-b.min.x, -b.min.y, -b.min.z)
  merged.computeBoundingBox()
  merged.computeVertexNormals()
  return merged
}

function deskPartKind(name) {
  if (/^Carbon_Monitor(?:\.?\d+)?$/.test(name)) return 'display'
  if (/^Silver_Monitor(?:\.?\d+)?$/.test(name)) return 'portrait'
  if (name === 'Environment') return 'carpet'
  const m = /^(Chair|Cabinet|Display|Portrait|Laptop|Divider|Desktop|Frame)[._]?\d+$/.exec(name)
  return m ? m[1].toLowerCase() : null
}

const articulated = [
  [/^Seat_swivel_and_lift(?:\.?\d+)?$/, 'seat'],
  [/^Back_recline(?:\.?\d+)?$/, 'back'],
  [/^Head_tilt(?:\.?\d+)?$/, 'head'],
  [/^Arm_height_[LR](?:\.?\d+)?$/, 'arm'],
  [/^Footrest_slide(?:\.?\d+)?$/, 'footrest'],
  [/^Swivel(?:\.?\d+)?$/, 'monitorSwivel'],
  [/^Lift(?:\.?\d+)?$/, 'monitorLift'],
  [/^Tilt(?:\.?\d+)?$/, 'monitorTilt'],
]

function applyDeskConfig(root, opts) {
  const { clamp, degToRad } = T.MathUtils
  const val = (k, lo, hi) => clamp(Number(opts[k]) || 0, lo, hi)
  root.traverse(node => {
    const key = deskPartKind(node.name)
    if (!key) return
    node.visible = opts[key] !== false
    if (key === 'chair') {
      node.position.z += val('chairOffset', 0, 45) / 100
      node.rotation.y += degToRad(val('chairAngle', -45, 45))
    } else if (key === 'cabinet') {
      node.position.z += val('cabinetOffset', 0, 40) / 100
    } else if (key === 'display' || key === 'portrait') {
      node.position.x += val('monitorSide', -35, 35) / 100
      node.position.z += val('monitorDepth', -16, 16) / 100
    }
    if (key === 'chair' || key === 'display' || key === 'portrait') {
      node.traverse(child => {
        const hit = articulated.find(([pat]) => pat.test(child.name))?.[1]
        if (!hit) return
        if (hit === 'seat') {
          child.position.y += val('chairLift', -6, 10) / 100
          child.rotation.y += degToRad(val('seatSwivel', -90, 90))
        } else if (hit === 'back') child.rotation.x += degToRad(val('backTilt', 0, 30))
        else if (hit === 'head') child.rotation.x += degToRad(val('headTilt', -20, 30))
        else if (hit === 'arm') child.position.y += val('armLift', 0, 10) / 100
        else if (hit === 'footrest') child.position.z -= val('footrestSlide', 0, 32) / 100
        else if (hit === 'monitorSwivel') child.rotation.y += degToRad(val('monitorSwivel', -45, 45))
        else if (hit === 'monitorLift') child.position.y += val('monitorLift', -8, 18) / 100
        else if (hit === 'monitorTilt') child.rotation.x += degToRad(val('monitorTilt', -20, 20))
      })
    }
  })
}

async function readSavedDeskDraft(tasks) {
  let user = null
  try { user = await tasks?.user?.() } catch {}
  const keys = user?.account ? [`openzgca.desk.v1.${user.login}`, 'openzgca.desk.v1'] : ['openzgca.desk.v1']
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw)
      const norm = normalizeDesign(parsed?.design ?? parsed)
      if (norm) return { design: norm, saved: true, key }
    } catch {}
  }
  return { design: null, saved: false, key: keys[0] }
}

export async function openPrintHub(initialLevel = 'campus', { openDesk, openLegacyPrint, tasks } = {}) {
  const root = openFeaturePage('print-hub')
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))

  const levelKey = ['campus', 'dorm', 'desk'].includes(initialLevel) ? initialLevel : 'campus'
  const baseHash = `#print-hub${levelKey === 'campus' ? '' : '/' + levelKey}`
  if (location.hash !== baseHash) history.replaceState(null, '', location.pathname + location.search + baseHash)

  root.innerHTML = `<div class="fp-shell">
    <div class="fp-head">
      <div>
        <small>3D PRINT HUB</small>
        <h1>3D 打印中心</h1>
        <p>覆盖学院组合沙盘、宿舍三档细节、以及工位白模/定制模型，浏览器内实时预览并导出 Z 轴向上的二进制 STL。</p>
      </div>
      <button type="button" class="fp-close" data-ph-close title="关闭" aria-label="关闭 3D 打印中心"><i data-lucide="x"></i></button>
    </div>
    <div class="fp-tabs" role="tablist" aria-label="3D 打印层级">
      <button type="button" role="tab" data-ph-level="campus" class="${levelKey === 'campus' ? 'active' : ''}" aria-selected="${levelKey === 'campus'}"><i data-lucide="building-2"></i>学院级别</button>
      <button type="button" role="tab" data-ph-level="dorm" class="${levelKey === 'dorm' ? 'active' : ''}" aria-selected="${levelKey === 'dorm'}"><i data-lucide="box"></i>宿舍级别</button>
      <button type="button" role="tab" data-ph-level="desk" class="${levelKey === 'desk' ? 'active' : ''}" aria-selected="${levelKey === 'desk'}"><i data-lucide="monitor"></i>工位级别</button>
    </div>
    <div class="ph-grid">
      <section class="ph-stage-card">
        <div class="ph-stage-head">
          <div><strong id="phStageTitle">准备预览…</strong> <small id="phStageMeta"></small></div>
          <button type="button" id="phReset"><i data-lucide="rotate-ccw"></i>重置视角</button>
        </div>
        <div class="ph-viewport" id="phViewport">
          <div class="ph-status" id="phStatus" role="status">正在载入模型…</div>
        </div>
      </section>
      <aside class="ph-side">
        <section class="fp-panel ph-panel" data-ph-panel="campus"${levelKey === 'campus' ? '' : ' hidden'}>
          <h2>可组合学院模型</h2>
          <p>自由勾选 C 区、D 区与海淀大悦城，组合成一个整体 STL 沙盘。</p>
          <div class="ph-checks">
            <label class="ph-check"><span class="ph-check-left"><input type="checkbox" data-campus-part="zone-c" checked>C 区建筑沙盘</span><small>核心教学与公寓</small></label>
            <label class="ph-check"><span class="ph-check-left"><input type="checkbox" data-campus-part="zone-d" checked>D 区建筑沙盘</span><small>西侧科研院区</small></label>
            <label class="ph-check"><span class="ph-check-left"><input type="checkbox" data-campus-part="mall">海淀大悦城</span><small>东侧商业地标</small></label>
          </div>
          <h3>组合排布</h3>
          <div class="ph-seg" role="group" aria-label="组合排布">
            <button type="button" data-campus-layout="relative" class="active">真实方位比例</button>
            <button type="button" data-campus-layout="compact">紧凑拼排</button>
          </div>
          <label class="ph-toggle"><input type="checkbox" id="phBasePlate" checked>添加统一连接底板（适合多区一体打印）</label>
          <h3>单栋建筑快速打印</h3>
          <div class="ph-single-row">
            <select id="phSingleSelect">${Object.entries(printCatalog).map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>
            <button type="button" class="secondary" id="phSingleOpen">单栋预览</button>
          </div>
        </section>
        <section class="fp-panel ph-panel" data-ph-panel="dorm"${levelKey === 'dorm' ? '' : ' hidden'}>
          <h2>宿舍三档打印</h2>
          <p>基于 C3 宿舍模型，按需求逐步叠加建筑壳体、硬装家具与个人物品。</p>
          <div class="ph-tier-cards" role="radiogroup" aria-label="宿舍打印层级">
            <button type="button" class="ph-tier-card" data-dorm-tier="shell">
              <strong>1. 白模（空间壳体）</strong>
              <small>仅保留墙体、地板与门窗洞口，适合空间改造与方案推演。</small>
            </button>
            <button type="button" class="ph-tier-card active" data-dorm-tier="furniture">
              <strong>2. 增加家具（硬装与家具）</strong>
              <small>在白模基础上加入卧室、卫浴与厨房等固定家具。</small>
            </button>
            <button type="button" class="ph-tier-card" data-dorm-tier="personal">
              <strong>3. 增加个人物品（完整生活版）</strong>
              <small>进一步保留桌椅软装与日常陈设物品（Furnishings）。</small>
            </button>
          </div>
          <label class="ph-toggle"><input type="checkbox" id="phDormCutaway" checked>剖面展示（隐藏前墙与屋顶便于观察室内）</label>
        </section>
        <section class="fp-panel ph-panel" data-ph-panel="desk"${levelKey === 'desk' ? '' : ' hidden'}>
          <h2>工位打印</h2>
          <p>支持直接导出简洁白模，或读取你在工位定制器中的当前方案导出定制 STL。</p>
          <div class="ph-seg" role="group" aria-label="工位模式">
            <button type="button" data-desk-mode="blank" class="active">白模</button>
            <button type="button" data-desk-mode="custom">定制</button>
          </div>
          <div id="phDeskBlankOpts" class="ph-panel">
            <h3>工位版型</h3>
            <div class="ph-seg" role="group" aria-label="工位版型">
              <button type="button" data-desk-layout="single" class="active">单工位</button>
              <button type="button" data-desk-layout="row3">三联排工位</button>
            </div>
            <h3>白模组成</h3>
            <div class="ph-seg" role="group" aria-label="白模组成">
              <button type="button" data-desk-detail="pure" class="active">纯净白模</button>
              <button type="button" data-desk-detail="full">含椅与双屏</button>
            </div>
          </div>
          <div id="phDeskCustomOpts" class="ph-panel" hidden>
            <p id="phDeskSummary" class="ph-note">正在读取已保存的工位定制方案…</p>
            <div class="ph-sub-actions">
              <button type="button" class="secondary" id="phOpenDesk"><i data-lucide="sliders-horizontal"></i>打开工位定制器修改</button>
              <button type="button" class="secondary" id="phRefreshDesk"><i data-lucide="rotate-ccw"></i>刷新方案</button>
            </div>
          </div>
        </section>
        <section class="fp-panel ph-panel">
          <h3>打印尺寸与导出</h3>
          <div class="ph-size-row">
            <label for="phSize" style="font-size:13px;font-weight:600;white-space:nowrap">最长边 (mm)</label>
            <input id="phSize" type="number" min="30" max="500" step="1" value="180" required>
          </div>
          <div class="ph-presets" id="phPresets">
            ${[100, 150, 180, 240, 300].map(v => `<button type="button" data-size="${v}" class="${v === 180 ? 'active' : ''}">${v}</button>`).join('')}
          </div>
          <div class="ph-dims">成品尺寸 · X × Y × Z<output id="phDims">待载入</output></div>
          <div class="ph-note" id="phNote"></div>
          <button type="button" class="primary ph-export-btn" id="phExport" disabled><i data-lucide="file-down"></i>下载 STL 文件</button>
        </section>
      </aside>
    </div>
  </div>`

  createIcons({ root, icons })
  root.querySelector('[data-ph-close]').onclick = () => closeFeaturePage()

  const state = {
    level: levelKey,
    campusParts: new Set(['zone-c', 'zone-d']),
    campusLayout: 'relative',
    basePlate: true,
    dormTier: 'furniture',
    dormCutaway: true,
    deskMode: 'blank',
    deskLayout: 'single',
    deskDetail: 'pure',
  }

  const viewport = root.querySelector('#phViewport')
  const statusEl = root.querySelector('#phStatus')
  const dimsEl = root.querySelector('#phDims')
  const noteEl = root.querySelector('#phNote')
  const exportBtn = root.querySelector('#phExport')
  const sizeInput = root.querySelector('#phSize')
  const stageTitle = root.querySelector('#phStageTitle')
  const stageMeta = root.querySelector('#phStageMeta')

  let renderer, controls, scene, camera, currentMesh, material, grid, shadow, sun, ro
  let currentGeo = null, currentDims = null, currentMax = 1, currentName = 'model', buildToken = 0
  let disposed = false

  scene = new T.Scene()
  scene.background = new T.Color(0xedf4f2)
  camera = new T.PerspectiveCamera(38, 1.4, 0.01, 20)
  material = new T.MeshStandardMaterial({ color: 0x8cc9ba, roughness: 0.78, metalness: 0.04, flatShading: true, side: T.DoubleSide })
  grid = new T.GridHelper(6, 60, 0xb0c6c2, 0xd8e4e1)
  scene.add(grid)
  sun = new T.DirectionalLight(0xfff8ec, 2.2)
  sun.position.set(2.5, 4.5, 3.0)
  scene.add(sun, new T.HemisphereLight(0xffffff, 0xcbd7dc, 1.55))

  try {
    renderer = new T.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.PCFSoftShadowMap
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.008
    Object.assign(sun.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: 0.2, far: 12 })
    shadow = new T.Mesh(new T.PlaneGeometry(8, 8), new T.ShadowMaterial({ opacity: 0.14 }))
    shadow.rotation.x = -Math.PI / 2
    shadow.receiveShadow = true
    scene.add(shadow)
    viewport.prepend(renderer.domElement)
    controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.1
  } catch (err) {
    statusEl.textContent = `3D 预览不可用（${err.message || 'WebGL'}），仍可配置并下载 STL。`
  }

  const resize = () => {
    if (!renderer) return
    const w = Math.max(1, viewport.clientWidth)
    const h = Math.max(1, viewport.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  ro = new ResizeObserver(resize)
  ro.observe(viewport)
  resize()

  let raf = null
  const loop = () => {
    raf = null
    if (disposed || !renderer) return
    controls?.update()
    renderer.render(scene, camera)
    raf = requestAnimationFrame(loop)
  }
  if (renderer) raf = requestAnimationFrame(loop)

  function frameMesh() {
    if (!currentMesh) return
    const box = new T.Box3().setFromObject(currentMesh)
    const size = box.getSize(new T.Vector3())
    const center = box.getCenter(new T.Vector3())
    const radius = Math.max(0.4, size.length() * 0.55)
    if (controls) {
      controls.target.copy(center)
      camera.position.set(center.x + radius * 1.15, Math.max(center.y + radius * 0.95, 0.45), center.z + radius * 1.45)
      controls.update()
    }
  }

  function updateMeasure() {
    const valid = sizeInput.validity.valid && Number(sizeInput.value) >= 30 && Number(sizeInput.value) <= 500
    exportBtn.disabled = !valid || !currentGeo
    dimsEl.value = !valid ? '请输入 30–500 的整数'
      : !currentDims ? '待载入'
        : currentDims.map(d => (d * Number(sizeInput.value) / currentMax).toFixed(1)).join(' × ') + ' mm'
    root.querySelectorAll('#phPresets button').forEach(b => {
      b.classList.toggle('active', b.dataset.size === sizeInput.value)
    })
  }

  function showGeometry(geo, title, note, filenameSlug, tint = 0x8cc9ba) {
    if (currentMesh) {
      scene.remove(currentMesh)
      currentMesh = null
    }
    if (currentGeo) currentGeo.dispose()
    currentGeo = geo
    if (!geo) {
      currentDims = null
      stageTitle.textContent = title
      stageMeta.textContent = ''
      noteEl.textContent = note
      updateMeasure()
      return
    }
    geo.computeBoundingBox()
    const box = geo.boundingBox
    const dims = box.getSize(new T.Vector3()).toArray()
    const maxLen = Math.max(...dims)
    if (!dims.every(n => Number.isFinite(n) && n > 0)) {
      geo.dispose()
      currentGeo = null
      currentDims = null
      statusEl.textContent = '当前模型缺少有效厚度。'
      updateMeasure()
      return
    }
    currentDims = dims
    currentMax = maxLen
    currentName = filenameSlug
    material.color.setHex(tint)
    currentMesh = new T.Mesh(geo, material)
    currentMesh.rotation.x = -Math.PI / 2
    currentMesh.scale.setScalar(1 / maxLen)
    currentMesh.position.set(-dims[0] * 0.5 / maxLen, 0, dims[1] * 0.5 / maxLen)
    currentMesh.castShadow = true
    currentMesh.receiveShadow = true
    scene.add(currentMesh)
    grid.position.y = -0.002
    if (shadow) shadow.position.y = -0.001
    stageTitle.textContent = title
    const triCount = Math.round((geo.index ? geo.index.count : geo.attributes.position.count) / 3)
    stageMeta.textContent = `${triCount.toLocaleString('zh-CN')} 三角面`
    noteEl.textContent = note
    statusEl.textContent = ''
    frameMesh()
    updateMeasure()
  }

  async function buildCampusModel() {
    const selected = ['zone-d', 'zone-c', 'mall'].filter(id => state.campusParts.has(id))
    if (!selected.length) {
      statusEl.textContent = '请至少勾选一个学院模块。'
      return showGeometry(null, '未选择模型', '请勾选 C 区、D 区或海淀大悦城。', 'campus-empty')
    }
    const token = ++buildToken
    statusEl.textContent = '正在组合学院模型…'
    const geos = await Promise.all(selected.map(id => loadStl(id)))
    if (disposed || token !== buildToken) return

    const partsInfo = selected.map((id, i) => {
      const g = geos[i]
      const sz = g.boundingBox.getSize(new T.Vector3())
      return { id, geo: g, w: sz.x, d: sz.y, h: sz.z }
    })
    const entries = []
    if (state.campusLayout === 'relative' && partsInfo.length > 1) {
      // Arrange using real campus bearing without overlapping: D-zone West, C-zone Center, Mall SE.
      const mapInfo = new Map(partsInfo.map(p => [p.id, p]))
      const gap = 8
      const c = mapInfo.get('zone-c')
      const d = mapInfo.get('zone-d')
      const m = mapInfo.get('mall')
      if (c) entries.push({ geo: c.geo, matrix: new T.Matrix4().makeTranslation(0, 0, 0) })
      if (d) {
        const dx = c ? -(d.w + gap) : 0
        const dy = c ? (c.d - d.d) * 0.45 : 0
        entries.push({ geo: d.geo, matrix: new T.Matrix4().makeTranslation(dx, dy, 0) })
      }
      if (m) {
        const scale = 0.65
        const mx = c ? c.w + gap : (d ? d.w + gap : 0)
        const my = c ? -m.d * scale * 0.35 : 0
        const mat = new T.Matrix4().makeTranslation(mx, my, 0).multiply(new T.Matrix4().makeScale(scale, scale, scale))
        entries.push({ geo: m.geo, matrix: mat })
      }
    } else {
      let cursorX = 0
      for (const p of partsInfo) {
        entries.push({ geo: p.geo, matrix: new T.Matrix4().makeTranslation(cursorX, 0, 0) })
        cursorX += p.w + 8
      }
    }

    let merged = mergeZUp(entries)
    if (state.basePlate && partsInfo.length >= 2 && merged) {
      merged.computeBoundingBox()
      const b = merged.boundingBox
      const pad = 4, thick = 2.6
      const plate = new T.BoxGeometry(b.max.x - b.min.x + pad * 2, b.max.y - b.min.y + pad * 2, thick)
      const cx = (b.min.x + b.max.x) / 2
      const cy = (b.min.y + b.max.y) / 2
      const plateMat = new T.Matrix4().makeTranslation(cx, cy, -thick / 2)
      const withBase = mergeZUp([
        { geo: merged, matrix: new T.Matrix4() },
        { geo: plate, matrix: plateMat },
      ])
      plate.dispose()
      merged.dispose()
      merged = withBase
    }

    const labelMap = { 'zone-c': 'C区', 'zone-d': 'D区', mall: '大悦城' }
    const title = selected.map(id => labelMap[id]).join(' + ')
    showGeometry(
      merged,
      `学院组合 · ${title}`,
      '缩尺外景组合，含底座与简化立面。导出的 STL 为 Z 轴向上，切片前建议核对悬挑与底板厚度。',
      `campus-${selected.join('-')}`,
      0x8cc9ba,
    )
  }

  async function buildDormModel() {
    const token = ++buildToken
    statusEl.textContent = '正在载入宿舍模型…'
    try {
      const source = await loadGlb('/dorm/room.glb')
      if (disposed || token !== buildToken) return
      const clone = source.clone(true)
      const showFurniture = state.dormTier === 'furniture' || state.dormTier === 'personal'
      const showPersonal = state.dormTier === 'personal'
      clone.traverse(node => {
        if (!node.isMesh && !node.name) return
        if (node.name === 'Structure') node.visible = true
        else if (node.name === 'CutawayInner') node.visible = true
        else if (node.name === 'CutawayFront' || node.name === 'CutawayRoof') node.visible = !state.dormCutaway
        else if (node.name === 'Bedroom' || node.name === 'Bathroom' || node.name === 'Kitchen') node.visible = showFurniture
        else if (node.name === 'Furnishings') node.visible = showPersonal
      })
      const geo = meshesToZUpGeometry(clone)
      const names = {
        shell: '白模（空间壳体）',
        furniture: '增加家具（硬装与家具）',
        personal: '增加个人物品（完整生活版）',
      }
      const notes = {
        shell: '仅含空间壳体（Structure + 剖面墙），适合室内改造方案推演。',
        furniture: '含空间壳体与卧室 / 卫浴 / 厨房固定家具，不含个人物品。',
        personal: '包含全部家具与日常软装物品（Furnishings），切片时请开启支撑。',
      }
      const tints = { shell: 0xcbd6d3, furniture: 0x93cbc0, personal: 0x7cb8ad }
      showGeometry(geo, `宿舍 · ${names[state.dormTier]}`, notes[state.dormTier], `dorm-${state.dormTier}`, tints[state.dormTier])
    } catch {
      if (disposed || token !== buildToken) return
      const fallback = (await loadStl('c3-dorm')).clone()
      showGeometry(fallback, '宿舍 · 公开脱敏剖面', '当前环境未加载私有 room.glb，已切换至公开脱敏宿舍剖面 STL。', 'dorm-public', 0x93cbc0)
    }
  }

  async function buildDeskModel() {
    const token = ++buildToken
    statusEl.textContent = '正在载入工位模型…'
    const summaryEl = root.querySelector('#phDeskSummary')

    let layout = state.deskLayout
    let opts = null
    let items = []
    let savedInfo = null

    if (state.deskMode === 'custom') {
      savedInfo = await readSavedDeskDraft(tasks)
      if (disposed || token !== buildToken) return
      if (savedInfo.design) {
        layout = savedInfo.design.kind === 'row3' ? 'row3' : 'single'
        opts = savedInfo.design
        items = Array.isArray(savedInfo.design.items) ? savedInfo.design.items : []
        const enabledParts = Object.entries(deskParts).filter(([k]) => opts[k] !== false).map(([, v]) => v)
        summaryEl.textContent = `已载入本机定制方案：${layout === 'row3' ? '三联排' : '单工位'} · 启用 ${enabledParts.length} 项部件（${enabledParts.join('、')}）· ${items.length} 件桌面物品。`
      } else {
        opts = { chair: true, cabinet: true, display: true, portrait: true, laptop: true, divider: true, carpet: true }
        summaryEl.textContent = '暂未检测到已保存的定制方案，当前展示标准工位预览。点击下方「打开工位定制器修改」后刷新即可导出你的专属工位。'
      }
    } else {
      opts = state.deskDetail === 'pure'
        ? { chair: false, cabinet: true, display: false, portrait: false, laptop: false, divider: true, carpet: false }
        : { chair: true, cabinet: true, display: true, portrait: true, laptop: true, divider: true, carpet: true }
    }

    const source = await loadGlb(`/templates/desk-${layout}.glb`)
    if (disposed || token !== buildToken) return
    const clone = source.clone(true)
    applyDeskConfig(clone, opts)

    // Use exact desk-scene.js placement coordinates so custom items sit flush on the desktop.
    if (state.deskMode === 'custom' && items.length) {
      const visibleItems = items.filter(item => !item.seat || layout === 'row3')
      for (const item of visibleItems) {
        if (!byType.has(item.type)) continue
        let obj = null
        try {
          obj = await loadOpenObject(item.type, item.color)
        } catch {}
        if (!obj) {
          try { obj = makeObject(item.type, item.color) } catch {}
        }
        if (!obj) continue
        obj.position.set(
          1.5 * (item.seat || 0) + (Number(item.x) || 0) / 100,
          0.75,
          -0.354 + (Number(item.z) || 0) / 100,
        )
        obj.rotation.y = T.MathUtils.degToRad(Number(item.angle) || 0)
        clone.add(obj)
      }
      if (disposed || token !== buildToken) return
    }

    const geo = meshesToZUpGeometry(clone)
    const layoutLabel = layout === 'row3' ? '三联排工位' : '单工位'
    const modeLabel = state.deskMode === 'custom'
      ? `定制版（${items.length} 件桌面物品）`
      : state.deskDetail === 'pure' ? '纯净白模（桌架/隔板/活动柜）' : '整套白模（含椅与双屏）'
    const tint = state.deskMode === 'custom' ? 0x87c6b9 : 0xcbd6d3
    showGeometry(
      geo,
      `工位 · ${layoutLabel} · ${modeLabel}`,
      '工位模板精细部件较多，建议打印尺寸 ≥150 mm 并检查椅臂、屏幕支架等悬空位置。',
      `desk-${state.deskMode}-${layout}`,
      tint,
    )
  }

  function rebuild() {
    if (state.level === 'campus') buildCampusModel()
    else if (state.level === 'dorm') buildDormModel()
    else buildDeskModel()
  }

  function setLevel(level) {
    state.level = level
    root.querySelectorAll('[data-ph-level]').forEach(b => {
      const on = b.dataset.phLevel === level
      b.classList.toggle('active', on)
      b.setAttribute('aria-selected', String(on))
    })
    root.querySelectorAll('[data-ph-panel]').forEach(el => {
      el.hidden = el.dataset.phPanel !== level
    })
    const hash = `#print-hub${level === 'campus' ? '' : '/' + level}`
    if (location.hash !== hash) history.replaceState(null, '', location.pathname + location.search + hash)
    rebuild()
  }

  root.querySelectorAll('[data-ph-level]').forEach(b => {
    b.onclick = () => setLevel(b.dataset.phLevel)
  })
  root.querySelectorAll('[data-campus-part]').forEach(input => {
    input.onchange = () => {
      if (input.checked) state.campusParts.add(input.dataset.campusPart)
      else state.campusParts.delete(input.dataset.campusPart)
      rebuild()
    }
  })
  root.querySelectorAll('[data-campus-layout]').forEach(b => {
    b.onclick = () => {
      state.campusLayout = b.dataset.campusLayout
      root.querySelectorAll('[data-campus-layout]').forEach(x => x.classList.toggle('active', x === b))
      rebuild()
    }
  })
  root.querySelector('#phBasePlate').onchange = e => { state.basePlate = e.target.checked; rebuild() }
  root.querySelector('#phSingleOpen').onclick = () => {
    const id = root.querySelector('#phSingleSelect').value
    closeFeaturePage()
    openLegacyPrint?.(id)
  }

  root.querySelectorAll('[data-dorm-tier]').forEach(b => {
    b.onclick = () => {
      state.dormTier = b.dataset.dormTier
      root.querySelectorAll('[data-dorm-tier]').forEach(x => x.classList.toggle('active', x === b))
      rebuild()
    }
  })
  root.querySelector('#phDormCutaway').onchange = e => { state.dormCutaway = e.target.checked; rebuild() }

  root.querySelectorAll('[data-desk-mode]').forEach(b => {
    b.onclick = () => {
      state.deskMode = b.dataset.deskMode
      root.querySelectorAll('[data-desk-mode]').forEach(x => x.classList.toggle('active', x === b))
      root.querySelector('#phDeskBlankOpts').hidden = state.deskMode !== 'blank'
      root.querySelector('#phDeskCustomOpts').hidden = state.deskMode !== 'custom'
      rebuild()
    }
  })
  root.querySelectorAll('[data-desk-layout]').forEach(b => {
    b.onclick = () => {
      state.deskLayout = b.dataset.deskLayout
      root.querySelectorAll('[data-desk-layout]').forEach(x => x.classList.toggle('active', x === b))
      rebuild()
    }
  })
  root.querySelectorAll('[data-desk-detail]').forEach(b => {
    b.onclick = () => {
      state.deskDetail = b.dataset.deskDetail
      root.querySelectorAll('[data-desk-detail]').forEach(x => x.classList.toggle('active', x === b))
      rebuild()
    }
  })
  root.querySelector('#phOpenDesk').onclick = () => openDesk?.()
  root.querySelector('#phRefreshDesk').onclick = () => rebuild()

  root.querySelector('#phReset').onclick = frameMesh
  sizeInput.oninput = updateMeasure
  root.querySelectorAll('#phPresets button').forEach(b => {
    b.onclick = () => { sizeInput.value = b.dataset.size; updateMeasure() }
  })
  exportBtn.onclick = () => {
    if (!currentGeo || !sizeInput.validity.valid) return
    const targetMm = Number(sizeInput.value)
    const mesh = new T.Mesh(currentGeo)
    mesh.scale.setScalar(targetMm / currentMax)
    mesh.updateMatrixWorld()
    const data = new STLExporter().parse(mesh, { binary: true })
    mesh.material.dispose()
    const url = URL.createObjectURL(new Blob([data], { type: 'model/stl' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `OpenZGCA-${currentName}-${targetMm}mm.stl`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }

  root.addEventListener('featurepage-dispose', () => {
    disposed = true
    if (raf !== null) cancelAnimationFrame(raf)
    ro?.disconnect()
    controls?.dispose()
    if (currentMesh) scene.remove(currentMesh)
    if (currentGeo) currentGeo.dispose()
    material?.dispose()
    grid?.geometry?.dispose()
    grid?.material?.dispose?.()
    shadow?.geometry?.dispose()
    shadow?.material?.dispose?.()
    renderer?.dispose()
    renderer?.forceContextLoss?.()
    renderer?.domElement?.remove()
  }, { once: true })

  rebuild()
}
