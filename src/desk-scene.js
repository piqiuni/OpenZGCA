import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { makeObject } from './desk-objects.js'

const defaults = {
  chair:true, cabinet:true, display:true, portrait:true, laptop:true, divider:true, carpet:true,
  chairOffset:0, chairAngle:0, cabinetOffset:0, desktopColor:null, chairColor:null, dividerColor:null,
}

function release(model) {
  const resources = new Set()
  model.traverse(node => {
    if (!node.isMesh) return
    resources.add(node.geometry)
    resources.add(node.material)
  })
  for (const resource of resources) resource.dispose()
  model.removeFromParent()
}

// Each station has multi-primitive groups. Only the named roots move or hide together.
function bindParts(model) {
  const parts = [], finishes = []
  model.traverse(node => {
    const match = /^(Chair|Cabinet|Display|Portrait|Laptop|Divider|Desktop|Frame)_\d+$/.exec(node.name)
    if (!match && node.name !== 'Environment') return
    const key = match ? match[1].toLowerCase() : 'carpet'
    parts.push({ node, key, z:node.position.z, angle:node.rotation.y })
    node.traverse(mesh => {
      if (!mesh.isMesh) return
      mesh.castShadow = key !== 'carpet'
      mesh.receiveShadow = true
      // The original desktop, cabinet and frame share a white lacquer material.
      const finish = mesh.material.name
      let color
      if (key === 'desktop') color = 'desktopColor'
      if (key === 'chair' && finish === 'Finish.015') color = 'chairColor'
      if ((key === 'divider' || key === 'frame') && finish === 'Finish.008') color = 'dividerColor'
      if (!color) return
      mesh.material = mesh.material.clone()
      finishes.push({ color, material:mesh.material, original:mesh.material.color.clone() })
    })
  })
  return options => {
    for (const { node, key, z, angle } of parts) {
      node.visible = options[key] !== false
      if (key === 'chair') {
        node.position.z = z + T.MathUtils.clamp(options.chairOffset,0,45)/100
        node.rotation.y = angle + T.MathUtils.degToRad(T.MathUtils.clamp(options.chairAngle,-45,45))
      }
      if (key === 'cabinet') node.position.z = z + T.MathUtils.clamp(options.cabinetOffset,0,40)/100
    }
    for (const { color, material, original } of finishes) material.color.set(options[color] || original)
  }
}

export function createDeskScene(container, onSelect, onDrag) {
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.toneMapping = T.AgXToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label','工位三维预览')
  Object.assign(canvas.style,{display:'block',width:'100%',height:'100%'})
  container.prepend(canvas)

  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,50)
  const controls = new OrbitControls(camera,canvas)
  controls.minZoom = .35
  controls.maxZoom = 8
  controls.maxPolarAngle = Math.PI/2-.02
  controls.mouseButtons.MIDDLE = T.MOUSE.PAN
  const room = new RoomEnvironment()
  const pmrem = new T.PMREMGenerator(renderer)
  const environment = pmrem.fromScene(room,.04)
  pmrem.dispose()
  room.dispose()
  scene.environment = environment.texture
  scene.environmentIntensity = .55
  const sun = new T.DirectionalLight(0xfff5e1,2.1)
  sun.position.set(-3,6,3)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-3.5,right:3.5,top:3.5,bottom:-3.5,near:.5,far:15})
  sun.shadow.bias = -.00015
  sun.shadow.normalBias = .002
  const floor = new T.Mesh(new T.PlaneGeometry(30,30),new T.ShadowMaterial({opacity:.18}))
  floor.rotation.x = -Math.PI/2
  floor.position.y = -.012
  floor.receiveShadow = true
  scene.add(floor,sun,new T.HemisphereLight(0xf6faff,0xe3dbd4,.85))

  let model, configure, options, layout, generation = 0, disposed = false
  const draw = () => { if (!disposed && model) renderer.render(scene,camera) }
  const objects = new Map()
  const pointer = new T.Vector2(), ray = new T.Raycaster()
  const surface = new T.Plane(new T.Vector3(0,1,0),-.75)
  const outline = new T.Box3Helper(new T.Box3(),0x09866d)
  outline.visible = false
  scene.add(outline)
  let selected, drag
  function highlight(item) {
    selected = item
    const object = objects.get(item)?.object
    outline.visible = !!object
    if (object) outline.box.setFromObject(object,true).expandByScalar(.006)
    draw()
  }
  function arrange() {
    const visible = options.items.filter(item=>!item.seat || options.kind==='row3')
    for (const [item,entry] of objects) {
      if (visible.includes(item) && entry.color===item.color) continue
      release(entry.object)
      objects.delete(item)
    }
    for (const item of visible) {
      if (!objects.has(item)) {
        const object = makeObject(item.type,item.color)
        model.add(object)
        objects.set(item,{object,color:item.color})
      }
      const {object} = objects.get(item)
      object.position.set(1.5*item.seat+item.x/100,.75,-.354+item.z/100)
      object.rotation.y = item.angle*Math.PI/180
      object.updateMatrixWorld(true)
    }
    highlight(selected)
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect()
    pointer.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height)
    ray.setFromCamera(pointer,camera)
    return ray.ray.intersectPlane(surface,new T.Vector3())
  }
  canvas.addEventListener('pointerdown',event=>{
    if (!event.isPrimary || event.button!==0 || !model || !objects.size || container.inert) return
    const start = point(event)
    if (!start) return
    const [hit] = ray.intersectObject(model)
      .filter(({object})=>{ for(let o=object;o;o=o.parent) if (!o.visible) return false; return true })
    const entry = [...objects].find(([,v])=>v.object===hit?.object.parent)
    if (!entry) return
    event.stopImmediatePropagation()
    canvas.setPointerCapture(event.pointerId)
    controls.enabled = false
    const [item] = entry
    drag = {item,start,x:item.x,z:item.z,id:event.pointerId}
    onSelect(item)
  },true)
  canvas.addEventListener('pointermove',event=>{
    if (!drag || drag.id!==event.pointerId) return
    const p = point(event)
    if (p) onDrag(drag.item,{x:drag.x+100*(p.x-drag.start.x),z:drag.z+100*(p.z-drag.start.z)})
  })
  canvas.addEventListener('lostpointercapture',event=>{
    if (drag?.id===event.pointerId) {
      drag = null
      controls.enabled = true
    }
  })
  const resize = () => {
    const w = container.clientWidth, h = container.clientHeight
    if (!w || !h || !model) return
    renderer.setSize(w,h,false)
    const half = Math.max(layout.height,layout.width*h/w)*.56
    Object.assign(camera,{left:-half*w/h,right:half*w/h,top:half,bottom:-half})
    camera.updateProjectionMatrix()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  controls.addEventListener('change',draw)

  function resetView() {
    if (!model) return
    const row = Boolean(model.getObjectByName('StationRoot_3'))
    camera.position.set(row ? 2.5 : 4.3,4.5,8)
    controls.target.set(0,.6,.04)
    camera.zoom = 1
    controls.update()
    camera.updateMatrixWorld()
    // Fit both the floor tiles and the raised screens, regardless of viewport aspect.
    const bounds = new T.Box3()
    model.traverse(node => {
      if (!node.isMesh) return
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
      const matrix = new T.Matrix4().multiplyMatrices(camera.matrixWorldInverse,node.matrixWorld)
      bounds.union(node.geometry.boundingBox.clone().applyMatrix4(matrix))
    })
    const center = bounds.getCenter(new T.Vector3())
    const shift = new T.Vector3(center.x,center.y,0).applyQuaternion(camera.quaternion)
    camera.position.add(shift)
    controls.target.add(shift)
    controls.update()
    layout = {width:bounds.max.x-bounds.min.x,height:bounds.max.y-bounds.min.y}
    resize()
  }

  return {
    async load(kind, settings = {}) {
      if (kind !== 'single' && kind !== 'row3') throw new Error('未知工位模板')
      const current = ++generation
      options = {...defaults,items:[],...settings,kind}
      const gltf = await new GLTFLoader().loadAsync(`/templates/desk-${kind}.glb`)
      if (disposed || current !== generation) return release(gltf.scene)
      if (model) release(model)
      objects.clear()
      model = gltf.scene
      configure = bindParts(model)
      configure(options)
      scene.add(model)
      model.updateMatrixWorld(true)
      arrange()
      resetView()
    },
    update(settings) {
      options = {...options,...settings}
      configure?.(options)
      if (model) arrange()
    },
    highlight,
    focus(seat) {
      if (!model) return
      const x = 1.5*seat
      camera.position.set(x,5,2)
      controls.target.set(x,.75,-.354)
      camera.zoom = 1
      layout = {width:1.55,height:1.04}
      controls.update()
      resize()
    },
    resetView,
    zoom(factor) {
      camera.zoom = T.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
      camera.updateProjectionMatrix()
      draw()
    },
    async exportGLB() {
      if (!model || disposed) throw new Error('工位模型尚未载入')
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
      const data = await new GLTFExporter().parseAsync(model,{binary:true,onlyVisible:true})
      return new Blob([data],{type:'model/gltf-binary'})
    },
    dispose() {
      disposed = true
      observer.disconnect()
      outline.dispose()
      objects.clear()
      controls.dispose()
      if (model) release(model)
      release(floor)
      sun.shadow.dispose()
      environment.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
