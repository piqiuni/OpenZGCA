import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { parseContribution, dispose } from './view/explorer.js'

export function createPreview(canvas) {
  const renderer = new T.WebGLRenderer({canvas,antialias:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.setClearColor(0xeff4f5)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(36,1,.01,5000)
  const orbit = new OrbitControls(camera,canvas)
  orbit.enablePan = false
  const key = new T.DirectionalLight(0xfff5e8,2.3)
  key.position.set(3,6,4)
  const grid = new T.GridHelper(4,20,0xacc3c3,0xd7e3e3)
  scene.add(grid,key,new T.HemisphereLight(0xffffff,0xbfcfdf,1.9))
  let model, radius, stopped = false
  const draw = ()=>renderer.render(scene,camera)
  orbit.addEventListener('change',draw)
  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!model || !w || !h) return
    renderer.setSize(w,h,false)
    camera.aspect = w/h
    camera.near = radius/100
    camera.far = radius*100
    camera.updateProjectionMatrix()
    const distance = radius * 3.35 / Math.min(1,camera.aspect)
    camera.position.sub(orbit.target).setLength(distance).add(orbit.target)
    orbit.minDistance = radius*.2
    orbit.maxDistance = radius*12
    orbit.update()
    draw()
  }
  const observer = new ResizeObserver(fit)
  observer.observe(canvas)
  return {
    async update(bytes,current) {
      const group = await parseContribution(bytes)
      if (stopped || !current()) { dispose(group); return }
      const direction = model ? camera.position.clone().sub(orbit.target) : new T.Vector3(4,2.8,6)
      if (model) dispose(model)
      model = group
      scene.add(group)
      const box = new T.Box3().setFromObject(group)
      radius = box.getSize(new T.Vector3()).length()/2
      box.getCenter(orbit.target)
      camera.position.copy(orbit.target).add(direction)
      grid.position.set(orbit.target.x,box.min.y-radius*.002,orbit.target.z)
      grid.scale.setScalar(radius)
      fit()
    },
    dispose() {
      stopped = true
      observer.disconnect()
      orbit.dispose()
      if (model) dispose(model)
      dispose(grid)
      renderer.dispose()
    },
  }
}
