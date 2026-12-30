import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

export function createPrintPreview(viewport) {
  const renderer = new T.WebGLRenderer({antialias:true})
  const small = innerWidth<760 || navigator.hardwareConcurrency<=4
  renderer.setPixelRatio(Math.min(devicePixelRatio,small ? 1.25 : 1.75))
  renderer.domElement.setAttribute('aria-label','可旋转的打印模型')
  viewport.prepend(renderer.domElement)
  const scene = new T.Scene(), camera = new T.OrthographicCamera(-1,1,1,-1,.01,30)
  const controls = new OrbitControls(camera,renderer.domElement)
  controls.minZoom=.4
  controls.maxZoom=16
  const stage = new T.Group()
  const grid = new T.GridHelper(8,160,0xc3cbd3,0xdce1e6)
  const sun = new T.DirectionalLight(0xfff6e8,2.1)
  const white = new T.MeshStandardMaterial({color:0xffffff,roughness:.82,side:T.DoubleSide})
  const original = new WeakMap()
  const shade = new T.Mesh(new T.PlaneGeometry(8,8),new T.ShadowMaterial({opacity:.16}))
  sun.position.set(-2,4,2)
  sun.castShadow = renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  sun.shadow.mapSize.setScalar(small ? 512 : 1024)
  Object.assign(sun.shadow.camera,{left:-.92,right:.92,top:.92,bottom:-.92,near:.1,far:10})
  sun.shadow.bias=-.00015
  sun.shadow.normalBias=.001
  shade.rotation.x = -Math.PI/2
  shade.receiveShadow = true
  scene.background = new T.Color(0xf1f4f6)
  scene.add(stage,grid,shade,sun,new T.HemisphereLight(0xffffff,0xd4dfeb,1.58))
  let span, level, frame, model
  function draw() {
    if (!frame) frame=requestAnimationFrame(()=>{
      frame=0
      renderer.render(scene,camera)
    })
  }
  function resize() {
    const w=viewport.clientWidth, h=viewport.clientHeight
    if (!w || !h || !span) return
    renderer.setSize(w,h,false)
    const half=Math.max(span.y,span.x*h/w)*.555
    Object.assign(camera,{left:-half*w/h,right:half*w/h,top:half,bottom:-half})
    camera.updateProjectionMatrix()
    draw()
  }
  function reset() {
    if (!model) return
    camera.position.set(...(level==='dorm' ? [-1.25,4.4,2.65] : level==='campus' ? [1.35,3.8,3] : level==='meeting' ? [2.4,4.4,3.6] : [2,2.5,4.5]))
    camera.zoom=1
    controls.target.set(0,0,0)
    controls.update()
    camera.updateMatrixWorld()
    stage.updateMatrixWorld(true)
    const box=new T.Box3(), m=new T.Matrix4()
    model.traverseVisible(node=>{
      if (!node.isMesh) return
      m.multiplyMatrices(camera.matrixWorldInverse,node.matrixWorld)
      if (node.isInstancedMesh && !node.boundingBox) node.computeBoundingBox()
      box.union((node.boundingBox || node.geometry.boundingBox).clone().applyMatrix4(m))
    })
    span=box.getSize(new T.Vector3())
    const shift=box.getCenter(new T.Vector3())
    shift.z=0
    shift.applyQuaternion(camera.quaternion)
    controls.target.add(shift)
    camera.position.add(shift)
    controls.update()
    resize()
  }
  function finish(blank) {
    model?.traverse(node=>{
      if (node.isMesh) node.material=blank ? white : original.get(node)
    })
    renderer.shadowMap.needsUpdate=true
    draw()
  }
  function clear() {
    if (model) {
      model.traverse(node=>{ if (node.isMesh) node.material=original.get(node) })
      stage.clear()
      model=null
    }
    draw()
  }
  controls.addEventListener('change',draw)
  const observer=new ResizeObserver(resize)
  observer.observe(viewport)
  return {
    show(root,info,nextLevel,blank,keepView) {
      clear()
      model=root.clone(true)
      level=nextLevel
      model.traverse(node=>{
        if (!node.isMesh) return
        original.set(node,node.material)
        node.castShadow=node.receiveShadow=true
      })
      stage.scale.setScalar(1/info.length)
      stage.position.copy(info.box.getCenter(new T.Vector3())).multiplyScalar(-1/info.length)
      stage.add(model)
      grid.position.y=-info.dims[2]/info.length/2-.002
      shade.position.y=grid.position.y+.0005
      finish(blank)
      if (!keepView || !span) reset()
    },
    finish,reset,clear,
    dispose() {
      clear()
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      grid.dispose()
      shade.material.dispose()
      shade.geometry.dispose()
      white.dispose()
      sun.shadow.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
