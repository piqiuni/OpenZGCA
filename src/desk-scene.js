import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { byType } from './desk-config.js'
import { makeObject, loadOpenObject, tintOpenObject } from './desk-objects.js'

const defaults = {
  chair:true, cabinet:true, display:true, portrait:true, laptop:true, divider:true, carpet:true,
  chairOffset:0, chairAngle:0, chairLift:0, seatSwivel:0, backTilt:0, headTilt:0, armLift:0,
  footrestSlide:0, monitorLift:0, monitorSide:0, monitorDepth:0, monitorSwivel:0, monitorTilt:0,
  cabinetOffset:0,
  desktopColor:null, chairColor:null, dividerColor:null,
}
const templateCache = new Map()
const templateRequests = new Map()

function shareTemplateResources(root) {
  root.traverse(node => {
    if (!node.isMesh) return
    if (node.geometry) {
      node.geometry.userData ??= {}
      node.geometry.userData.shared = true
    }
    for (const material of [node.material].flat(Infinity)) {
      if (!material) continue
      material.userData ??= {}
      material.userData.shared = true
      for (const value of Object.values(material)) {
        if (!value?.isTexture) continue
        value.userData ??= {}
        value.userData.shared = true
      }
    }
  })
}

function templateScene(kind, onProgress) {
  const cached = templateCache.get(kind)
  if (cached) return Promise.resolve(cached)
  let request = templateRequests.get(kind)
  if (!request) {
    request = new GLTFLoader().loadAsync(`/templates/desk-${kind}.glb`,onProgress).then(gltf => {
      shareTemplateResources(gltf.scene)
      templateCache.set(kind,gltf.scene)
      return gltf.scene
    }).finally(() => templateRequests.delete(kind))
    templateRequests.set(kind,request)
  }
  return request
}

function cloneTemplate(source) {
  return source.clone(true)
}

export function release(model) {
  if (!model) return
  const geometries = new Set(), materials = new Set(), textures = new Set()
  model.traverse(node => {
    if (!node.isMesh) return
    if (node.geometry && !node.geometry.userData?.shared) geometries.add(node.geometry)
    for (const material of [node.material].flat(Infinity)) if (material && !material.userData?.shared) materials.add(material)
  })
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value)
    material.dispose()
  }
  for (const texture of textures) {
    if (texture?.isTexture && !texture.userData?.shared) texture.dispose()
  }
  for (const geometry of geometries) geometry.dispose()
  model.removeFromParent()
}

// Each station has multi-primitive groups. Part roots move or hide together;
// the chair and monitor assets keep their articulated joints inside them.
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
function jointKind(name) {
  return articulated.find(([pattern]) => pattern.test(name))?.[1] || null
}
function partKind(name) {
  // GLTFLoader strips the dots Blender adds to duplicated names (Chair.001 -> Chair001).
  if (/^Carbon_Monitor(?:\.?\d+)?$/.test(name)) return 'display'
  if (/^Silver_Monitor(?:\.?\d+)?$/.test(name)) return 'portrait'
  if (name === 'Environment') return 'carpet'
  const match = /^(Chair|Cabinet|Display|Portrait|Laptop|Divider|Desktop|Frame)[._]?\d+$/.exec(name)
  return match ? match[1].toLowerCase() : null
}
function bindParts(model) {
  const parts = [], finishes = [], joints = []
  model.traverse(node => {
    const key = partKind(node.name)
    if (!key) return
    parts.push({ node, key, x:node.position.x, z:node.position.z, angle:node.rotation.y })
    if (key === 'chair' || key === 'display' || key === 'portrait') {
      node.traverse(child => {
        const kind = jointKind(child.name)
        if (!kind) return
        const joint = { node:child, kind, position:child.position.clone(), rotation:child.rotation.clone() }
        if (kind === 'arm') {
          const pad = child.children.find(value => /^Arm_pad_pivot(?:\.?\d+)?$/.test(value.name))
          const stem = child.children.find(value => /^Telescopic_stem(?:\.?\d+)?$/.test(value.name))
          if (pad && stem) {
            stem.geometry.computeBoundingBox()
            const bounds = stem.geometry.boundingBox
            Object.assign(joint, {
              pad,padPosition:pad.position.clone(),
              stem,stemPosition:stem.position.clone(),stemScale:stem.scale.y,
              stemMin:bounds.min.y,stemHeight:Math.max(.001,bounds.max.y-bounds.min.y),
            })
          }
        }
        joints.push(joint)
      })
    }
    node.traverse(mesh => {
      if (!mesh.isMesh) return
      mesh.castShadow = key !== 'carpet'
      mesh.receiveShadow = true
      // The original desktop, cabinet and frame share a white lacquer material.
      const finish = mesh.material.name
      let color
      if (key === 'desktop') color = 'desktopColor'
      if (key === 'chair' && finish === 'Finish.019') color = 'chairColor'
      if ((key === 'divider' || key === 'frame') && finish === 'Finish.008') color = 'dividerColor'
      if (!color) return
      mesh.material = mesh.material.clone()
      mesh.material.userData = { ...mesh.material.userData, shared: false }
      finishes.push({ color, material:mesh.material, original:mesh.material.color.clone() })
    })
  })
  const { clamp, degToRad } = T.MathUtils
  const value = (options, key, min, max) => clamp(Number(options[key]) || 0, min, max)
  return options => {
    for (const { node, key, x, z, angle } of parts) {
      node.visible = options[key] !== false
      if (key === 'chair') {
        node.position.z = z + value(options,'chairOffset',0,45)/100
        node.rotation.y = angle + degToRad(value(options,'chairAngle',-45,45))
      }
      if (key === 'cabinet') node.position.z = z + value(options,'cabinetOffset',0,40)/100
      if (key === 'display' || key === 'portrait') {
        node.position.x = x + value(options,'monitorSide',-35,35)/100
        node.position.z = z + value(options,'monitorDepth',-16,16)/100
      }
    }
    for (const joint of joints) {
      const { node, kind, position, rotation } = joint
      node.position.copy(position)
      node.rotation.copy(rotation)
      if (kind === 'seat') {
        node.position.y = position.y + value(options,'chairLift',-6,10)/100
        node.rotation.y = rotation.y + degToRad(value(options,'seatSwivel',-90,90))
      } else if (kind === 'back') {
        node.rotation.x = rotation.x + degToRad(value(options,'backTilt',0,30))
      } else if (kind === 'head') {
        node.rotation.x = rotation.x + degToRad(value(options,'headTilt',-20,30))
      } else if (kind === 'arm') {
        const lift = value(options,'armLift',0,10)/100
        if (joint.pad) joint.pad.position.y = joint.padPosition.y + lift
        else node.position.y = position.y + lift
        if (joint.stem) {
          const scale = joint.stemScale*(joint.stemHeight+lift)/joint.stemHeight
          joint.stem.scale.y = scale
          joint.stem.position.y = joint.stemPosition.y + joint.stemMin*(joint.stemScale-scale)
        }
      } else if (kind === 'footrest') {
        node.position.z = position.z - value(options,'footrestSlide',0,32)/100
      } else if (kind === 'monitorSwivel') {
        node.rotation.y = rotation.y + degToRad(value(options,'monitorSwivel',-45,45))
      } else if (kind === 'monitorLift') {
        node.position.y = position.y + value(options,'monitorLift',-8,18)/100
      } else if (kind === 'monitorTilt') {
        node.rotation.x = rotation.x + degToRad(value(options,'monitorTilt',-20,20))
      }
    }
    for (const { color, material, original } of finishes) material.color.set(options[color] || original)
  }
}

function positionItem(object,item) {
  object.position.set(1.5*item.seat+item.x/100,.75,-.354+item.z/100)
  object.rotation.y = item.angle*Math.PI/180
  object.updateMatrixWorld(true)
}

export async function buildDeskModel(kind, settings, onProgress) {
  const options = {...defaults,items:[],...settings,kind}
  const items = options.items.filter(item=>!item.seat || kind==='row3')
  const [source, accessories] = await Promise.all([
    templateScene(kind,onProgress),
    Promise.all(items.map(async item => {
      const object = await loadOpenObject(item.type,item.color).catch(()=>null) || makeObject(item.type,item.color)
      positionItem(object,item)
      return object
    })),
  ])
  const model = cloneTemplate(source)
  bindParts(model)(options)
  for (const object of accessories) model.add(object)
  return model
}

export function createDeskScene(container, onSelect, onDrag) {
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true})
  const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4
  renderer.setPixelRatio(Math.min(devicePixelRatio, lowPower ? 1 : 1.5))
  renderer.toneMapping = T.AgXToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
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
  const shadowSize = lowPower || innerWidth < 760 ? 1024 : 2048
  sun.shadow.mapSize.set(shadowSize,shadowSize)
  Object.assign(sun.shadow.camera,{left:-3.5,right:3.5,top:3.5,bottom:-3.5,near:.5,far:15})
  sun.shadow.bias = -.00015
  sun.shadow.normalBias = .002
  const floor = new T.Mesh(new T.PlaneGeometry(30,30),new T.ShadowMaterial({opacity:.18}))
  floor.rotation.x = -Math.PI/2
  floor.position.y = -.012
  floor.receiveShadow = true
  const hemisphere = new T.HemisphereLight(0xf6faff,0xe3dbd4,.85)
  scene.add(floor,sun,hemisphere)

  let model, configure, options, layout, generation = 0, disposed = false, drawFrame = 0
  function renderNow() {
    if (drawFrame) {
      cancelAnimationFrame(drawFrame)
      drawFrame = 0
    }
    if (!disposed && model) renderer.render(scene,camera)
  }
  function scheduleDraw() {
    if (disposed || drawFrame) return
    drawFrame = requestAnimationFrame(() => {
      drawFrame = 0
      renderNow()
    })
  }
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
    scheduleDraw()
  }
  function arrange() {
    renderer.shadowMap.needsUpdate = true
    const visible = options.items.filter(item=>!item.seat || options.kind==='row3')
    for (const [item,entry] of objects) {
      if (!visible.includes(item)) {
        release(entry.object)
        objects.delete(item)
      }
    }
    for (const item of visible) {
      let entry = objects.get(item)
      if (!entry) {
        const fallback = makeObject(item.type,item.color)
        model.add(fallback)
        entry = {object:fallback,color:item.color,loading:null,open:false}
        objects.set(item,entry)
        if (byType.get(item.type).open) {
          entry.loading = loadOpenObject(item.type,item.color).then(real=>{
            if (!real) { entry.loading = null; return }
            if (disposed || objects.get(item)!==entry) return release(real)
            tintOpenObject(real,item.color,byType.get(item.type).color)
            const old = entry.object
            model.add(real)
            release(old)
            entry.object = real
            entry.open = true
            entry.loading = null
            positionItem(real,item)
            renderer.shadowMap.needsUpdate = true
            highlight(selected)
            renderNow()
          }).catch(error=>{
            console.warn('桌面模型载入失败，保留基础模型',item.type,error)
            entry.loading = null
          })
        }
      } else if (entry.color !== item.color) {
        entry.color = item.color
        if (entry.open) {
          tintOpenObject(entry.object,item.color,byType.get(item.type).color)
        } else {
          release(entry.object)
          entry.object = makeObject(item.type,item.color)
          model.add(entry.object)
        }
      }
      const {object} = objects.get(item)
      positionItem(object,item)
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
    const entry = [...objects].find(([,value]) => {
      for (let o = hit?.object; o && o !== model; o = o.parent) {
        if (o === value.object) return true
      }
      return false
    })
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
    renderNow()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(container)
  controls.addEventListener('change',scheduleDraw)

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
      const source = await templateScene(kind)
      if (disposed || current !== generation) return
      if (model) release(model)
      objects.clear()
      model = cloneTemplate(source)
      configure = bindParts(model)
      configure(options)
      scene.add(model)
      model.updateMatrixWorld(true)
      arrange()
      resetView()
      renderer.shadowMap.needsUpdate = true
      renderNow()
    },
    update(settings, shouldArrange = true) {
      options = {...options,...settings}
      configure?.(options)
      renderer.shadowMap.needsUpdate = true
      if (model && shouldArrange) arrange()
      renderNow()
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
      renderNow()
    },
    async exportGLB() {
      if (!model || disposed) throw new Error('工位模型尚未载入')
      await Promise.allSettled([...objects.values()].map(entry=>entry.loading).filter(Boolean))
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
      const data = await new GLTFExporter().parseAsync(model,{binary:true,onlyVisible:true})
      return new Blob([data],{type:'model/gltf-binary'})
    },
    dispose() {
      disposed = true
      if (drawFrame) {
        cancelAnimationFrame(drawFrame)
        drawFrame = 0
      }
      observer.disconnect()
      outline.dispose()
      objects.clear()
      controls.dispose()
      if (model) release(model)
      release(floor)
      sun.shadow.dispose()
      sun.dispose?.()
      hemisphere.dispose?.()
      scene.remove(sun,hemisphere)
      environment.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
