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
let version = 0, session = 0, source, preview
const tasks = new Map()

export function printPlace(id) {
  return ({dorm:'c3-dorm', gate:'zone-c', plaza:'c5', north:'c2', gardens:'c3',
    dwalk:'zone-d', atrium:'d5', shop:'mall'})[id] ?? (Object.hasOwn(printCatalog,id) ? id : 'zone-c')
}

export function printableTask(task) {
  return task.kind === '建模' && task.status === 'done' && task.scope === 'exterior' &&
    task.openSource === true && task.files?.some(f => f.url === task.modelUrl && f.openSource === true)
}

function addTask(task) {
  const key = `task-${task.id}`
  if (!tasks.has(key)) select.add(new Option(`共建 · ${task.title}`, key))
  tasks.set(key, task)
  return key
}

export async function openPrint(item) {
  const token = ++session
  tasks.clear()
  select.replaceChildren(...Object.entries(printCatalog).map(([id,name]) => new Option(name,id)))
  select.value = typeof item === 'string' ? printPlace(item) : printableTask(item) ? addTask(item) : 'zone-c'
  size.value = '180'
  dialog.showModal()
  load()
  try {
    const res = await fetch(apiUrl('/api/tasks'))
    if (!res.ok) return
    const data = await res.json()
    if (token === session) data.filter(printableTask).forEach(addTask)
  } catch { /* Built-in prints work independently of the task service. */ }
}

// Flatten static meshes with world transforms. Mirrored instances need reversed winding.
async function contribution(task) {
  const root = await loadContribution(task.modelUrl)
  try {
    root.updateMatrixWorld(true)
    const meshes = []
    let count = 0
    root.traverseVisible(o => {
      if (!o.isMesh) return
      const g = o.geometry
      count += g.index?.count ?? g.attributes.position.count
      meshes.push(o)
    })
    if (!count || count > 1500000) throw Error('模型面数超出范围')
    const data = new Float32Array(count*3), v = new T.Vector3()
    let offset = 0
    for (const {geometry:g, matrixWorld:matrix} of meshes) {
      const mirrored = matrix.determinant() < 0
      const n = g.index?.count ?? g.attributes.position.count
      for (let i = 0; i < n; i++) {
        const j = mirrored ? i + 2 - 2*(i%3) : i
        v.fromBufferAttribute(g.attributes.position, g.index ? g.index.getX(j) : j).applyMatrix4(matrix)
        data[offset++] = v.x
        data[offset++] = -v.z
        data[offset++] = v.y
      }
    }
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
  const renderer = new T.WebGLRenderer({antialias:true, alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,12)
  const controls = new OrbitControls(camera,renderer.domElement)
  controls.minZoom = .5
  controls.maxZoom = 8
  controls.enablePan = false
  const material = new T.MeshStandardMaterial({color:0x92cdbf,roughness:.8,flatShading:true,side:T.DoubleSide})
  const mesh = new T.Mesh(geometry,material)
  mesh.rotation.x = -Math.PI/2
  mesh.scale.setScalar(1/length)
  mesh.position.set(-dims[0],-dims[2],dims[1]).multiplyScalar(.5/length)
  const grid = new T.GridHelper(8,160,0xb2c7c6,0xd6e3e0)
  grid.position.y = mesh.position.y-.002
  const sun = new T.DirectionalLight(0xfff8ec,2.45)
  sun.position.set(-3,5,2)
  sun.castShadow = mesh.castShadow = mesh.receiveShadow = renderer.shadowMap.enabled = true
  sun.shadow.mapSize.set(1024,1024)
  Object.assign(sun.shadow.camera,{left:-1,right:1,top:1,bottom:-1})
  sun.shadow.bias = -.00008
  sun.shadow.normalBias = .002
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const shadow = new T.Mesh(new T.PlaneGeometry(8,8),new T.ShadowMaterial({opacity:.16}))
  shadow.rotation.x = -Math.PI/2
  shadow.position.y = grid.position.y+.0002
  shadow.receiveShadow = true
  scene.add(mesh,grid,shadow,sun,new T.HemisphereLight(0xffffff,0xcdd8df,1.5))
  const draw = () => renderer.render(scene,camera)
  function reset() {
    const w = stage.clientWidth, h = stage.clientHeight
    if (!w || !h) return
    renderer.setSize(w,h)
    camera.position.set(id === 'c3-dorm' ? -1 : 1.25, 2.2, 2.7)
    camera.lookAt(0,0,0)
    camera.updateMatrixWorld()
    mesh.updateMatrixWorld()
    const bounds = geometry.boundingBox.clone().applyMatrix4(
      new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld))
    const span = bounds.getSize(new T.Vector3())
    const half = Math.max(span.y,span.x*h/w)*.59
    Object.assign(camera,{left:-half*w/h,right:half*w/h,top:half,bottom:-half,zoom:1})
    camera.updateProjectionMatrix()
    controls.update()
    draw()
  }
  renderer.domElement.setAttribute('aria-label','3D 打印预览')
  stage.prepend(renderer.domElement)
  controls.addEventListener('change',draw)
  const resize = new ResizeObserver(reset)
  resize.observe(stage)
  $('printReset').onclick = reset
  reset()
  return () => {
    resize.disconnect()
    controls.dispose()
    material.dispose()
    grid.dispose()
    dispose(shadow)
    sun.shadow.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement.remove()
    $('printReset').onclick = null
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
$('printClose').onclick = () => dialog.close()
dialog.onclose = () => {
  session++
  version++
  clear()
  tasks.clear()
  if (location.hash.startsWith('#print/')) history.replaceState(null,'',location.pathname+location.search)
}
