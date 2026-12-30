import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createElement, Check, AlertTriangle, Upload, Download, RotateCcw, Crosshair, Box } from 'lucide'
import { inspectGLB } from './templates.js'

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function buildHumanScale() {
  const group = new T.Group()
  const mat = new T.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.55, metalness: 0.05 })
  const add = (geo, y) => {
    const m = new T.Mesh(geo, mat)
    m.position.y = y
    group.add(m)
  }
  add(new T.CylinderGeometry(0.11, 0.13, 0.82, 12), 0.41)
  add(new T.CylinderGeometry(0.16, 0.12, 0.56, 12), 1.10)
  add(new T.SphereGeometry(0.12, 16, 12), 1.58)
  group.name = 'ScaleReference170cm'
  return group
}

export function mountLabInspector(container, { onSubmitModel, onOpenAlignment } = {}) {
  container.innerHTML = `<div class="lab-wb">
    <section class="lab-stage-card">
      <div class="lab-toolbar" role="toolbar" aria-label="三维检视选项">
        <button type="button" data-lab-toggle="wireframe" aria-pressed="false" title="查看三角网格拓扑">线框 (网格)</button>
        <button type="button" data-lab-toggle="normals" aria-pressed="false" title="检查面片朝向（颜色代表法线方向）">法线 (面朝向)</button>
        <button type="button" data-lab-toggle="bbox" aria-pressed="true" title="显示模型外框尺寸边界">包围盒 (外框)</button>
        <button type="button" data-lab-toggle="grid" aria-pressed="true">米制网格</button>
        <button type="button" data-lab-toggle="scale" aria-pressed="true">1.7m 比例尺</button>
        <button type="button" id="labResetCam" title="重置视角" aria-label="重置视角"></button>
      </div>
      <div class="lab-viewport" id="labViewport">
        <div class="lab-empty-overlay" id="labEmpty">
          <div class="lab-empty-icon"></div>
          <strong>拖入本地 .glb 开始 3D 质检</strong>
          <small>支持旋转/缩放检查线框、法线、包围盒与 1.7m 比例尺</small>
          <div class="lab-empty-btns">
            <label class="primary lab-pick-btn">选择 GLB 文件<input id="labFileInput" type="file" accept=".glb,model/gltf-binary" hidden></label>
            <button type="button" class="secondary" id="labLoadSample">载入示例模型（单工位）</button>
          </div>
        </div>
      </div>
    </section>
    <aside class="lab-side">
      <section class="fp-panel lab-upload-bar">
        <div class="fp-panel-head"><div><small>本地检视</small><h2>GLB 3D 质检台</h2></div></div>
        <div class="lab-side-actions" hidden>
          <label class="secondary lab-pick-btn">更换 .glb<input id="labFileInputSide" type="file" accept=".glb,model/gltf-binary" hidden></label>
          <button type="button" class="secondary" id="labLoadSampleSide">示例模型</button>
        </div>
        <output id="labStatus" class="fp-status" aria-live="polite">文件仅在浏览器本机解析，不会自动上传。</output>
      </section>
      <section class="fp-panel lab-report" id="labReport" aria-live="polite">
        <p class="fp-empty">载入 GLB 后将自动生成面数、贴图、尺寸与贴地偏移报告。</p>
      </section>
      <section class="fp-panel lab-fix-card">
        <h3>一键修复与下一步</h3>
        <p class="lab-fix-desc">自动将模型 XZ 中心对齐原点 (0,0)，底面贴合地面 Y = 0，并导出修复后的 .glb。</p>
        <div class="lab-fix-actions">
          <button type="button" class="primary" id="labAutoFix" disabled>一键居中贴地并导出 GLB</button>
          <button type="button" class="secondary" id="labSubmitModel">直接提交模型</button>
          <button type="button" class="secondary" id="labOpenAlign">在本地对齐中打开</button>
        </div>
      </section>
    </aside>
  </div>`

  container.querySelector('.lab-empty-icon')?.append(createElement(Box))
  container.querySelector('#labResetCam')?.append(createElement(RotateCcw), '重置视角')
  container.querySelector('#labAutoFix')?.prepend(createElement(Download))
  container.querySelector('#labSubmitModel')?.prepend(createElement(Upload))
  container.querySelector('#labOpenAlign')?.prepend(createElement(Crosshair))

  const viewport = container.querySelector('#labViewport')
  const emptyOverlay = container.querySelector('#labEmpty')
  const reportEl = container.querySelector('#labReport')
  const statusEl = container.querySelector('#labStatus')
  const autoFixBtn = container.querySelector('#labAutoFix')

  const scene = new T.Scene()
  scene.background = new T.Color(0xeef3f1)
  const camera = new T.PerspectiveCamera(45, 1.4, 0.05, 500)
  camera.position.set(3.2, 2.2, 3.6)

  let renderer = null
  let controls = null
  let contextLost = false
  try {
    renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'default' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = T.SRGBColorSpace
    renderer.domElement.className = 'lab-canvas'
    viewport.prepend(renderer.domElement)
    controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.1
    renderer.domElement.addEventListener('webglcontextlost', e => {
      e.preventDefault()
      contextLost = true
      statusEl.textContent = 'WebGL 上下文已暂停，请关闭其他 3D 标签页或刷新重试。'
    })
  } catch (err) {
    statusEl.textContent = `3D 预览不可用（${err.message || 'WebGL 初始化失败'}），仍可进行文件预检。`
  }

  scene.add(new T.HemisphereLight(0xffffff, 0xcad8d5, 1.6))
  const sun = new T.DirectionalLight(0xfff8ec, 1.8)
  sun.position.set(5, 8, 6)
  scene.add(sun)

  const grid = new T.GridHelper(16, 16, 0x7ba39b, 0xc7d7d3)
  scene.add(grid)

  const human = buildHumanScale()
  human.position.set(1.8, 0, 0)
  scene.add(human)

  let loadedGroup = null
  let bboxHelper = null
  let loadedName = 'model.glb'
  let lastResult = null
  const origMaterials = new Map()
  const normalMat = new T.MeshNormalMaterial()
  const toggles = { wireframe: false, normals: false, bbox: true, grid: true, scale: true }

  const resize = () => {
    if (!renderer) return
    const w = Math.max(1, viewport.clientWidth)
    const h = Math.max(1, viewport.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize)
  ro.observe(viewport)
  resize()

  let raf = null
  let disposed = false
  const renderLoop = () => {
    raf = null
    if (disposed || !renderer || contextLost) return
    controls?.update()
    renderer.render(scene, camera)
    raf = requestAnimationFrame(renderLoop)
  }
  if (renderer) raf = requestAnimationFrame(renderLoop)

  function disposeObject(obj) {
    obj?.traverse(child => {
      child.geometry?.dispose()
      for (const m of [child.material].flat().filter(Boolean)) {
        if (m === normalMat) continue
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose()
        m.dispose()
      }
    })
  }

  function applyToggles() {
    grid.visible = toggles.grid
    human.visible = toggles.scale
    if (bboxHelper) bboxHelper.visible = toggles.bbox
    if (loadedGroup) {
      loadedGroup.traverse(o => {
        if (!o.isMesh) return
        if (toggles.normals) {
          o.material = normalMat
        } else if (origMaterials.has(o)) {
          o.material = origMaterials.get(o)
        }
        for (const m of [o.material].flat().filter(Boolean)) {
          if ('wireframe' in m) m.wireframe = toggles.wireframe
        }
      })
    }
    container.querySelectorAll('[data-lab-toggle]').forEach(b => {
      b.setAttribute('aria-pressed', String(toggles[b.dataset.labToggle]))
      b.classList.toggle('active', toggles[b.dataset.labToggle])
    })
  }

  function refreshHelpersAndFrame() {
    if (!loadedGroup) return
    if (bboxHelper) {
      scene.remove(bboxHelper)
      bboxHelper.dispose?.()
      bboxHelper = null
    }
    const box = new T.Box3().setFromObject(loadedGroup)
    if (box.isEmpty()) return
    bboxHelper = new T.BoxHelper(loadedGroup, 0x0b8a72)
    bboxHelper.visible = toggles.bbox
    scene.add(bboxHelper)
    const size = box.getSize(new T.Vector3())
    const center = box.getCenter(new T.Vector3())
    human.position.set(box.max.x + 0.65, 0, center.z)
    const radius = Math.max(0.6, size.length() * 0.55)
    if (controls) {
      controls.target.copy(center)
      camera.position.set(center.x + radius * 1.45, Math.max(center.y + radius * 0.85, 0.8), center.z + radius * 1.65)
      controls.update()
    }
    return { box, size, center }
  }

  function renderReport(name, result, liveBounds) {
    reportEl.replaceChildren()
    const head = document.createElement('div')
    head.className = 'fp-panel-head'
    const hWrap = document.createElement('div')
    const sm = document.createElement('small')
    sm.textContent = name
    const h2 = document.createElement('h2')
    h2.textContent = result.ok ? '预检通过' : result.valid ? '发现待优化项' : 'GLB 无效'
    hWrap.append(sm, h2)
    const badge = document.createElement('span')
    badge.className = `fp-result-badge ${result.ok ? 'pass' : 'fail'}`
    badge.append(createElement(result.ok ? Check : AlertTriangle), result.ok ? '可提交' : '需处理')
    head.append(hWrap, badge)
    reportEl.append(head)

    if (result.metrics) {
      const m = result.metrics
      const minY = liveBounds ? liveBounds.box.min.y : m.bbox.min[1]
      const cx = liveBounds ? liveBounds.center.x : (m.bbox.min[0] + m.bbox.max[0]) / 2
      const cz = liveBounds ? liveBounds.center.z : (m.bbox.min[2] + m.bbox.max[2]) / 2
      const gridEl = document.createElement('dl')
      gridEl.className = 'fp-metrics'
      const pairs = [
        ['文件大小', `${(m.bytes / 1048576).toFixed(2)} MiB`],
        ['网格数 (原语)', `${m.meshes} / ${m.primitives}`],
        ['三角面', m.triangles.toLocaleString('zh-CN')],
        ['内嵌贴图', m.embeddedTextures ? `最大 ${m.maxTexture} px` : '无'],
        ['尺寸 W × D × H', `${m.bbox.width.toFixed(2)} × ${m.bbox.depth.toFixed(2)} × ${m.bbox.height.toFixed(2)} m`],
        ['中心偏移 (X, Z)', `${cx.toFixed(3)}, ${cz.toFixed(3)} m`],
        ['离地高度 (minY)', `${minY.toFixed(3)} m`],
        ['glTF 版本', `${m.glbVersion}.0`],
      ]
      for (const [k, v] of pairs) {
        const div = document.createElement('div')
        const dt = document.createElement('dt')
        dt.textContent = k
        const dd = document.createElement('dd')
        dd.textContent = v
        div.append(dt, dd)
        gridEl.append(div)
      }
      reportEl.append(gridEl)
    }

    if (result.issues?.length) {
      const ul = document.createElement('ul')
      ul.className = 'fp-issues'
      for (const issue of result.issues) {
        const li = document.createElement('li')
        li.textContent = issue
        ul.append(li)
      }
      reportEl.append(ul)
    } else {
      const p = document.createElement('p')
      p.textContent = '基础指标全部达标。可旋转检查法线、底部贴地情况与 1.7m 人体比例尺。'
      reportEl.append(p)
    }
  }

  async function loadBytes(bytes, name) {
    loadedName = name || 'model.glb'
    statusEl.textContent = `正在解析 ${loadedName}…`
    autoFixBtn.disabled = true
    const result = await inspectGLB(bytes)
    lastResult = result
    if (disposed) return

    if (loadedGroup) {
      scene.remove(loadedGroup)
      disposeObject(loadedGroup)
      loadedGroup = null
      origMaterials.clear()
    }
    if (bboxHelper) {
      scene.remove(bboxHelper)
      bboxHelper.dispose?.()
      bboxHelper = null
    }

    let liveBounds = null
    if (result.valid) {
      try {
        const manager = new T.LoadingManager()
        manager.setURLModifier(url => (url.startsWith('blob:') || url.startsWith('data:')) ? url : '')
        const loader = new GLTFLoader(manager)
        const gltf = await loader.parseAsync(bytes.slice(0), '')
        if (disposed) {
          disposeObject(gltf.scene)
          return
        }
        const wrapper = new T.Group()
        wrapper.add(gltf.scene)
        wrapper.traverse(o => {
          if (o.isMesh) origMaterials.set(o, o.material)
        })
        loadedGroup = wrapper
        scene.add(loadedGroup)
        emptyOverlay.hidden = true
        const sideActions = container.querySelector('.lab-side-actions')
        if (sideActions) sideActions.hidden = false
        liveBounds = refreshHelpersAndFrame()
        applyToggles()
        autoFixBtn.disabled = false
        statusEl.textContent = `已载入 ${loadedName}，可拖拽旋转、滚轮缩放检视。`
      } catch (err) {
        statusEl.textContent = `3D 解析失败：${err.message || '未知错误'}`
      }
    } else {
      emptyOverlay.hidden = false
      statusEl.textContent = `文件未通过基础校验：${result.issues?.[0] || ''}`
    }
    renderReport(loadedName, result, liveBounds)
  }

  async function handleFile(file) {
    if (!file) return
    const bytes = await file.arrayBuffer()
    await loadBytes(bytes, file.name)
  }

  async function loadSample() {
    statusEl.textContent = '正在载入单工位示例模型…'
    try {
      const res = await fetch('/templates/desk-single.glb')
      if (!res.ok) throw Error(`HTTP ${res.status}`)
      const bytes = await res.arrayBuffer()
      await loadBytes(bytes, 'desk-single.glb')
    } catch (err) {
      statusEl.textContent = `示例模型加载失败：${err.message}`
    }
  }

  autoFixBtn.onclick = async () => {
    if (!loadedGroup) return
    autoFixBtn.disabled = true
    statusEl.textContent = '正在居中贴地并导出 GLB…'
    try {
      // Restore original materials before exporting so normals/wireframe don't bake in
      const prevWire = toggles.wireframe
      const prevNorm = toggles.normals
      toggles.wireframe = false
      toggles.normals = false
      applyToggles()

      const box = new T.Box3().setFromObject(loadedGroup)
      const center = box.getCenter(new T.Vector3())
      loadedGroup.position.x -= center.x
      loadedGroup.position.z -= center.z
      loadedGroup.position.y -= box.min.y
      loadedGroup.updateMatrixWorld(true)

      const liveBounds = refreshHelpersAndFrame()
      if (lastResult) renderReport(loadedName, lastResult, liveBounds)

      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
      const exporter = new GLTFExporter()
      const binary = await exporter.parseAsync(loadedGroup, { binary: true })
      const base = loadedName.replace(/\.glb$/i, '') || 'model'
      downloadBlob(new Blob([binary], { type: 'model/gltf-binary' }), `${base}-fixed.glb`)
      statusEl.textContent = `已居中贴地（minY=0.000m, XZ=(0,0)）并导出 ${base}-fixed.glb`

      toggles.wireframe = prevWire
      toggles.normals = prevNorm
      applyToggles()
    } catch (err) {
      statusEl.textContent = `导出失败：${err.message || '未知错误'}`
    } finally {
      autoFixBtn.disabled = !loadedGroup
    }
  }

  container.querySelectorAll('[data-lab-toggle]').forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.labToggle
      toggles[key] = !toggles[key]
      applyToggles()
    }
  })
  container.querySelector('#labResetCam').onclick = () => refreshHelpersAndFrame()
  container.querySelector('#labFileInput').onchange = e => handleFile(e.target.files?.[0])
  container.querySelector('#labFileInputSide').onchange = e => handleFile(e.target.files?.[0])
  container.querySelector('#labLoadSample').onclick = loadSample
  container.querySelector('#labLoadSampleSide').onclick = loadSample
  container.querySelector('#labSubmitModel').onclick = () => onSubmitModel?.()
  container.querySelector('#labOpenAlign').onclick = () => onOpenAlignment?.()

  for (const type of ['dragenter', 'dragover']) {
    viewport.addEventListener(type, e => {
      e.preventDefault()
      viewport.classList.add('dragging')
    })
  }
  for (const type of ['dragleave', 'drop']) {
    viewport.addEventListener(type, e => {
      e.preventDefault()
      viewport.classList.remove('dragging')
    })
  }
  viewport.addEventListener('drop', e => {
    const file = e.dataTransfer?.files?.[0]
    if (file) handleFile(file)
  })

  applyToggles()

  return {
    destroy() {
      disposed = true
      if (raf !== null) cancelAnimationFrame(raf)
      raf = null
      ro.disconnect()
      controls?.dispose()
      if (loadedGroup) disposeObject(loadedGroup)
      if (bboxHelper) bboxHelper.dispose?.()
      normalMat.dispose()
      human.traverse(c => {
        c.geometry?.dispose()
        c.material?.dispose?.()
      })
      grid.geometry?.dispose()
      grid.material?.dispose?.()
      renderer?.dispose()
      renderer?.domElement?.remove()
    },
  }
}
