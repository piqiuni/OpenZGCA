import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { printCatalog } from '../server/print-catalog.js'
import { dispose, loadContribution } from './view/explorer.js'
import { apiUrl } from './api.js'
import './print.css'

const $ = id => document.getElementById(id)
const dialog = $('printDialog'), stage = $('printStage'), select = $('printModel'), size = $('printSize')
const options = $('printOptions'), download = $('printDownload')
let version = 0, session = 0, source, preview, routeHash = ''
const tasks = new Map()

export function printPlace(id) {
  return ({dorm:'c3-dorm', gate:'zone-c', plaza:'c5', north:'c2', gardens:'c3',
    dwalk:'zone-d', atrium:'d5', shop:'mall'})[id] ?? (Object.hasOwn(printCatalog,id) ? id : 'zone-c')
}

export function printableTask(task) {
  return Boolean(task && task.kind === '建模' && task.status === 'done' && task.scope === 'exterior' &&
    task.openSource === true && task.files?.some(f => f.url === task.modelUrl && f.openSource === true)
  )
}

function addTask(task) {
  const key = `task-${task.id}`
  if (!tasks.has(key)) select.add(new Option(`共建 · ${task.title}`, key))
  tasks.set(key, task)
  return key
}

export async function openPrint(item) {
  const token = ++session
  const requestedTaskKey = typeof item === 'string' && item.startsWith('task-') ? item : null
  routeHash = location.hash.startsWith('#print/') ? location.hash : ''
  tasks.clear()
  select.replaceChildren(...Object.entries(printCatalog).map(([id,name]) => new Option(name,id)))
  select.value = typeof item === 'string' ? printPlace(item) : item && printableTask(item) ? addTask(item) : 'zone-c'
  if (requestedTaskKey) {
    select.add(new Option('正在载入共建模型…', requestedTaskKey))
    select.value = requestedTaskKey
  }
  size.value = '180'
  if (!dialog.open) dialog.showModal()
  if (requestedTaskKey) {
    $('printStatus').textContent = '正在读取共建模型…'
    measure()
  } else load()
  try {
    const res = await fetch(apiUrl('/api/tasks'), { cache: 'no-store' })
    if (!res.ok) throw Error()
    const data = await res.json()
    if (token !== session) return
    const printable = Array.isArray(data) ? data.filter(printableTask) : []
    printable.forEach(addTask)
    if (requestedTaskKey && select.value === requestedTaskKey) {
      select.value = tasks.has(requestedTaskKey) ? requestedTaskKey : 'zone-c'
      load()
    }
  } catch {
    /* Built-in prints work independently of the task service. */
    if (requestedTaskKey && token === session && select.value === requestedTaskKey) {
      select.value = 'zone-c'
      load()
    }
  }
}

// Flatten static meshes with world transforms. Mirrored instances need reversed winding.
async function contribution(task) {
  const root = await loadContribution(task.modelUrl)
  try {
    root.updateMatrixWorld(true)
    const draws = []
    let triangles = 0
    const bounds = new T.Box3()
    root.traverseVisible(o => {
      if (!o.isMesh) return
      const g = o.geometry
      const position = g?.attributes?.position
      if (!g || !position) throw Error('模型包含缺少顶点的网格')
      const vertexCount = g.index ? g.index.count : position.count
      if (!Number.isInteger(vertexCount) || vertexCount <= 0 || vertexCount % 3) {
        throw Error('模型包含非三角形网格')
      }
      let matrices
      if (o.isInstancedMesh) {
        const instances = Math.max(0, Number(o.count) || 0)
        const attribute = o.instanceMatrix
        if (!attribute?.array || instances * 16 > attribute.array.length) throw Error('实例数据不完整')
        matrices = []
        for (let index = 0; index < instances; index++) {
          const instance = new T.Matrix4().fromArray(attribute.array, index * 16)
          matrices.push(new T.Matrix4().multiplyMatrices(o.matrixWorld, instance))
        }
      } else matrices = [o.matrixWorld]
      if (!matrices.length) return
      triangles += (vertexCount / 3) * matrices.length
      if (triangles > 1500000) throw Error('模型面数超出范围')
      if (!g.boundingBox) g.computeBoundingBox()
      if (!g.boundingBox || g.boundingBox.isEmpty() || !g.boundingBox.min.toArray().every(Number.isFinite)) {
        throw Error('网格缺少有效的坐标边界')
      }
      for (const matrix of matrices) bounds.union(g.boundingBox.clone().applyMatrix4(matrix))
      draws.push({ geometry:g, position, vertexCount, matrices })
    })
    if (!draws.length) throw Error('模型没有可打印的网格')
    if (![bounds.min.x, bounds.min.y, bounds.min.z, bounds.max.x, bounds.max.y, bounds.max.z].every(Number.isFinite)) {
      throw Error('模型边界包含无效数值')
    }
    const totalVertices = Math.round(triangles) * 3
    const data = new Float32Array(totalVertices * 3), v = new T.Vector3()
    let offset = 0
    for (const { geometry:g, position, vertexCount, matrices } of draws) {
      const triangleCount = vertexCount / 3
      for (const matrix of matrices) {
        const mirrored = matrix.determinant() < 0
        for (let triangle = 0; triangle < triangleCount; triangle++) {
          for (let corner = 0; corner < 3; corner++) {
            const vertexSlot = triangle * 3 + (mirrored ? 2 - corner : corner)
            const index = g.index ? g.index.getX(vertexSlot) : vertexSlot
            if (!Number.isInteger(index) || index < 0 || index >= position.count) {
              throw Error('模型索引超出顶点范围')
            }
            v.fromBufferAttribute(position, index).applyMatrix4(matrix)
            data[offset++] = v.x
            data[offset++] = -v.z
            data[offset++] = v.y
          }
        }
      }
    }
    if (offset !== data.length) throw Error('模型三角化结果不完整')
    const geometry = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(data,3))
    geometry.computeVertexNormals()
    return geometry
  } finally { dispose(root) }
}

async function load() {
  const token = ++version, id = select.value, task = tasks.get(id)
  clear()
  $('printStatus').textContent = '正在准备模型…'
  $('printNote').textContent = ''
  try {
    const geometry = task ? await contribution(task) : await new STLLoader().loadAsync(`/print/${id}.stl`)
    if (version !== token) return geometry.dispose()
    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    const dims = box.getSize(new T.Vector3()).toArray()
    if (!dims.every(n => Number.isFinite(n) && n > 0)) {
      geometry.dispose()
      throw Error('模型缺少有效厚度')
    }
    geometry.translate(-box.min.x, -box.min.y, -box.min.z)
    source = {id, geometry, dims, length:Math.max(...dims)}
    $('printStatus').textContent = ''
    $('printNote').textContent = task ? '共建模型 · 未检查封闭性、壁厚和悬空部件，请先在切片软件中检查。' :
      id === 'c3-dorm' ? '公开模板 · 一体式剖面，家具已加厚。请在切片时检查悬挑支撑。' :
      '缩尺外景 · 含底座，立面已简化。原作 liwenyu2002，校园适配 Campus Games。'
    measure()
    try {
      preview = renderPreview(source)
      $('printReset').hidden = false
    } catch {
      $('printStatus').textContent = '浏览器无法显示 3D 预览，仍可下载 STL。'
    }
  } catch (e) {
    if (version === token) $('printStatus').textContent = `模型无法载入。${task ? e.message : '请重新选择或稍后重试。'}`
  }
}

function measure() {
  const valid = size.validity.valid
  download.disabled = !valid || !source
  $('printDims').value = !valid ? '请输入 30 至 500 的整数' : !source ? '待载入' :
    source.dims.map(d => (d * size.valueAsNumber / source.length).toFixed(1)).join(' × ') + ' mm'
  for (const b of $('printPresets').children) {
    b.classList.toggle('selected', b.textContent === size.value)
    b.setAttribute('aria-pressed', b.classList.contains('selected'))
  }
}

function renderPreview({geometry,dims,length,id}) {
  let renderer, controls, material, grid, shadow, sun, resize, disposed = false
  const cleanup = () => {
    if (disposed) return
    disposed = true
    resize?.disconnect()
    controls?.dispose()
    material?.dispose()
    grid?.dispose()
    if (shadow) dispose(shadow)
    sun?.shadow?.dispose()
    renderer?.dispose()
    renderer?.forceContextLoss()
    renderer?.domElement?.remove()
    $('printReset').onclick = null
  }
  try {
    renderer = new T.WebGLRenderer({antialias:true, alpha:true})
    renderer.setPixelRatio(Math.min(devicePixelRatio,2))
    const scene = new T.Scene()
    const camera = new T.OrthographicCamera(-1,1,1,-1,.01,12)
    controls = new OrbitControls(camera,renderer.domElement)
    controls.minZoom = .5
    controls.maxZoom = 8
    controls.enablePan = false
    material = new T.MeshStandardMaterial({color:0x92cdbf,roughness:.8,flatShading:true,side:T.DoubleSide})
    const mesh = new T.Mesh(geometry,material)
    mesh.rotation.x = -Math.PI/2
    mesh.scale.setScalar(1/length)
    mesh.position.set(-dims[0],-dims[2],dims[1]).multiplyScalar(.5/length)
    grid = new T.GridHelper(8,160,0xb2c7c6,0xd6e3e0)
    grid.position.y = mesh.position.y-.002
    sun = new T.DirectionalLight(0xfff8ec,2.45)
    sun.position.set(-3,5,2)
    sun.castShadow = mesh.castShadow = mesh.receiveShadow = renderer.shadowMap.enabled = true
    sun.shadow.mapSize.set(1024,1024)
    Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1})
    sun.shadow.bias = -.00008
    sun.shadow.normalBias = .002
    renderer.shadowMap.type = T.PCFSoftShadowMap
    shadow = new T.Mesh(new T.PlaneGeometry(8,8),new T.ShadowMaterial({opacity:.16}))
    shadow.rotation.x = -Math.PI/2
    shadow.position.y = grid.position.y+.0002
    shadow.receiveShadow = true
    scene.add(mesh,grid,shadow,sun,new T.HemisphereLight(0xffffff,0xcdd8df,1.5))
    const draw = () => renderer.render(scene,camera)
    let verticalHalf = 0
    function resizeView() {
      const w = stage.clientWidth, h = stage.clientHeight
      if (!w || !h) return
      renderer.setSize(w,h)
      if (verticalHalf) {
        camera.left = -verticalHalf * w / h
        camera.right = verticalHalf * w / h
        camera.top = verticalHalf
        camera.bottom = -verticalHalf
        camera.updateProjectionMatrix()
      }
      draw()
    }
    function reset() {
      camera.position.set(id === 'c3-dorm' ? -1 : 1.25, 2.2, 2.7)
      camera.lookAt(0,0,0)
      camera.zoom = 1
      camera.updateMatrixWorld()
      mesh.updateMatrixWorld()
      const bounds = geometry.boundingBox.clone().applyMatrix4(
        new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld))
      const span = bounds.getSize(new T.Vector3())
      const w = Math.max(1,stage.clientWidth), h = Math.max(1,stage.clientHeight)
      verticalHalf = Math.max(span.y,span.x*h/w)*.59
      controls.target.set(0,0,0)
      controls.update()
      resizeView()
    }
    renderer.domElement.setAttribute('aria-label','3D 打印预览')
    stage.prepend(renderer.domElement)
    controls.addEventListener('change',draw)
    resize = new ResizeObserver(resizeView)
    resize.observe(stage)
    $('printReset').onclick = reset
    reset()
    return cleanup
  } catch (error) {
    cleanup()
    throw error
  }
}

function clear() {
  preview?.()
  preview = null
  source?.geometry.dispose()
  source = null
  $('printReset').hidden = true
  measure()
}

options.onsubmit = event => {
  event.preventDefault()
  if (!source || !size.validity.valid) return
  const mesh = new T.Mesh(source.geometry)
  mesh.scale.setScalar(size.valueAsNumber / source.length)
  mesh.updateMatrixWorld()
  const data = new STLExporter().parse(mesh,{binary:true})
  mesh.material.dispose()
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], {type:'model/stl'}))
  a.download = `OpenZGCA-${source.id}-${size.valueAsNumber}mm.stl`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),30000)
}
size.oninput = measure
select.onchange = load
$('printPresets').onclick = e => {
  if (!e.target.matches('button')) return
  size.value = e.target.textContent
  measure()
}
$('printClose').onclick = () => { if (dialog.open) dialog.close() }
dialog.onclose = () => {
  session++
  version++
  clear()
  tasks.clear()
  if (routeHash && location.hash === routeHash) history.replaceState(null,'',location.pathname+location.search)
  routeHash = ''
}
