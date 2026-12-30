import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { refineClips, refineSurface, makeGaze } from './walk-pose.js'

// Paved stretches: model, starting x/z, heading towards +Z, level, speed.
// Each person stays on a single level, including on the raised walkways.
const routes = [
  ['walker', 4.4, 19.4, 1.65, 0, 1.24, 9],
  ['hiker', 8.1, 16.2, -1.55, 0, 1.13, 9, 6],
  ['older', 8.1, 3.4, Math.PI, 0, 1.03, 10, 2.5],
  ['walker', 12.3, -49.8, 1.53, -5.24, 1.17],
  ['hiker', 107, 17.5, 1.84, 0, 1.25],
  ['older', 82, -34.4, -3.01, 9.32, 1.05],
  ['walker', 110.2, -82.6, 2.4, 0, 1.21],
  ['hiker', 119, -132, -.18, 0, 1.18],
  ['older', -33, -160, 1.57, 0, 1.02],
  ['walker', -364, -63, 2.55, 0, 1.28],
  ['hiker', -291, -151, -1.56, 0, 1.19],
  ['older', -224, -152, 2.34, 9.32, 1.07],
  ['walker', 491, 110, 2.05, 0, 1.21],
  ['hiker', 306, 125, -.75, -5.3, 1.13],
]

function contactShadow() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(0,0,0,.54)')
  gradient.addColorStop(.42, 'rgba(0,0,0,.26)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 64, 64)
  const material = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const shadow = new T.Mesh(new T.PlaneGeometry(1.03, 1.31), material)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = .007
  return shadow
}

function release(model) {
  model.traverse(node => {
    if (!node.isMesh) return
    node.skeleton?.dispose()
    node.geometry.dispose()
    for (const value of Object.values(node.material)) if (value?.isTexture) {
      value.dispose()
      value.image?.close?.()
    }
    node.material.dispose()
  })
}

// Probe both directions against the same clearance and ground data as the camera.
function pathFor(terrain, route) {
  const [, x, z, yaw, level, speed, forward = 12, back = forward] = route
  const y = terrain.walk(x, z, level)
  if (y == null || Math.abs(y - level) > .25) return null
  const dx = Math.sin(yaw), dz = Math.cos(yaw)
  const reach = sign => {
    let length = 0
    while (length < (sign > 0 ? forward : back)) {
      const d = sign * (length + .25)
      const h = terrain.walk(x + d * dx, z + d * dz, y)
      if (h == null || Math.abs(h - y) > .04) break
      length += .25
    }
    return Math.max(0, length - .4)
  }
  const min = -reach(-1), max = reach(1)
  if (max - min < 3) return null
  return { x, y, z, yaw, speed, dx, dz, min, max, distance: 0, sign: 1, turn: 0 }
}

// The shadow pass also renders root.children[0] directly. Both passes can
// reuse the evaluated world matrices until the next pose or root transform.
class PoseGroup extends T.Group {
  dirty = true
  updateMatrixWorld() {
    if (!this.dirty) return
    this.dirty = false
    super.updateMatrixWorld(true)
  }
}

function step(actor, dt, eye, frustum, bounds, daylight) {
  const { root, path, walk, idle, mixer } = actor
  const p = path
  const dx = eye.x - root.position.x, dz = eye.z - root.position.z
  const ahead = (dx * p.dx + dz * p.dz) * p.sign
  const yielding = Math.abs(eye.y - p.y - 1.65) < 1 && ahead > 0 && ahead < 1.3 &&
    Math.abs(dx * p.dz - dz * p.dx) < .58
  const remaining = p.sign > 0 ? p.max - p.distance : p.distance - p.min
  if (!p.turn && remaining < .03) p.turn = 1
  const target = p.turn || yielding ? 0 : Math.min(1, .27 + remaining * 1.3)
  walk.weight = T.MathUtils.damp(walk.weight, target, 10, dt)
  idle.weight = 1 - walk.weight
  if (p.turn) {
    p.turn = Math.max(0, p.turn - dt * .75)
    if (!p.turn) p.sign *= -1
  } else {
    p.distance += p.sign * Math.min(remaining, dt * p.speed * walk.weight)
  }
  root.rotation.y = p.yaw + (p.sign < 0 ? Math.PI : 0) +
    (p.turn ? Math.PI * T.MathUtils.smoothstep(1 - p.turn, .16, .95) : 0)
  root.position.set(p.x + p.distance * p.dx, p.y, p.z + p.distance * p.dz)
  const d2 = root.position.distanceToSquared(eye)
  bounds.center.copy(root.position)
  bounds.center.y += .91
  const inView = frustum.intersectsSphere(bounds)
  root.visible = inView || (daylight && d2 < 19 ** 2)
  actor.elapsed += dt
  if (!root.visible) {
    actor.sleeping = true
    return
  }
  const interval = !inView ? 1 / 15 : d2 > 25 ** 2 ? 1 / 16 : d2 > 13 ** 2 ? 1 / 24 : 0
  if (!actor.sleeping && actor.elapsed < interval) return
  root.dirty = root.children[0].dirty = true
  actor.sleeping = false
  actor.gaze.restore()
  mixer.update(actor.elapsed)
  actor.gaze.look(Math.min(actor.elapsed, .12), dx, dz, root.rotation.y, p.turn, eye.y - p.y)
  actor.elapsed = 0
}

export function createWalkPeople({ terrain, camera, redraw }) {
  const actors = new Map(), loader = new GLTFLoader()
  const paths = new Map()
  const frustum = new T.Frustum(), viewProjection = new T.Matrix4()
  const bounds = new T.Sphere(new T.Vector3(), 1.15)
  let disposed = false, body

  function createBody(model,animations) {
    const root = new T.Group()
    const avatar = clone(model)
    root.userData.pedestrian = true
    root.name = 'First person body'
    root.add(new PoseGroup().add(avatar))
    // Clip only the wearer's head in the eye pass. The independent overhead
    // shadow pass still sees the complete animated silhouette.
    const ceiling = {value:0}, back = {value:new T.Vector3()}
    avatar.traverse(mesh=>{
      if (!mesh.isMesh) return
      mesh.material = mesh.material.clone()
      mesh.material.onBeforeCompile = shader=>{
        refineSurface(shader)
        shader.uniforms.eyeCut = ceiling
        shader.uniforms.bodyBack = back
        shader.vertexShader = 'uniform vec3 bodyBack; uniform float eyeCut; varying float bodyY;\n' + shader.vertexShader.replace(
          '#include <project_vertex>',`
          vec4 bodyPos = modelMatrix * vec4(transformed,1.);
          bodyY = bodyPos.y;
          bodyPos.xyz += bodyBack * smoothstep(eyeCut-.8,eyeCut,bodyY);
          vec4 mvPosition = viewMatrix * bodyPos;
          gl_Position = projectionMatrix * mvPosition;`)
        shader.fragmentShader = 'uniform float eyeCut; varying float bodyY;\n' +
          shader.fragmentShader.replace('#include <clipping_planes_fragment>','if (bodyY > eyeCut) discard;')
      }
    })
    const mixer = new T.AnimationMixer(avatar)
    const walk = mixer.clipAction(T.AnimationClip.findByName(animations,'walk')).play()
    const idle = mixer.clipAction(T.AnimationClip.findByName(animations,'idle')).play()
    terrain.scene.add(root)
    return {root,ceiling,back,mixer,walk,idle,phase:null,stride:null}
  }

  function placeBody(player,ground,yaw,motion) {
    if (!body) return
    const {root,ceiling,back,mixer,walk,idle} = body
    const x = player.x + .17 * Math.sin(yaw), z = player.z + .17 * Math.cos(yaw)
    const changed = body.stride !== motion.stride || (motion.stride > 0 && body.phase !== motion.phase)
    if (!changed && root.position.x === x && root.position.z === z &&
        root.position.y === ground && root.rotation.y === Math.PI + yaw) return
    root.children[0].dirty = true
    root.position.set(x,ground,z)
    root.rotation.y = Math.PI+yaw
    ceiling.value = ground+1.46
    back.value.set(Math.sin(yaw)*.34,0,Math.cos(yaw)*.34)
    if (!changed) return
    body.phase = motion.phase
    body.stride = motion.stride
    walk.weight = motion.stride
    idle.weight = 1-motion.stride
    walk.time = walk.getClip().duration*motion.phase/(Math.PI*2)
    mixer.update(0)
  }

  async function load(name) {
    actors.set(name, null)
    try {
      const { scene, animations } = await loader.loadAsync(`${import.meta.env.BASE_URL}walk-people/${name}.glb`)
      if (disposed) return release(scene)
      refineClips(animations)
      scene.traverse(node => {
        if (!node.isMesh) return
        node.castShadow = false
        node.receiveShadow = true
        node.material.onBeforeCompile = refineSurface
      })
      if (name === 'walker') body = createBody(scene,animations)
      const root = new PoseGroup()
      root.name = `Campus pedestrian: ${name}`
      root.userData.pedestrian = true
      root.visible = false
      const model = new PoseGroup().add(scene)
      root.add(model, contactShadow())
      const mixer = new T.AnimationMixer(scene)
      const walk = mixer.clipAction(T.AnimationClip.findByName(animations, 'walk')).play()
      const idle = mixer.clipAction(T.AnimationClip.findByName(animations, 'idle')).play()
      idle.weight = 0
      actors.set(name, { root, mixer, walk, idle, gaze: makeGaze(scene, name), elapsed: 0, sleeping: true })
      terrain.scene.add(root)
      redraw()
    } catch (error) {
      if (!disposed) console.warn(`Campus pedestrian unavailable: ${name}`, error)
    }
  }

  function update(dt) {
    if (disposed) return false
    const eye = camera.position
    camera.updateMatrixWorld()
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth)
    const daylight = terrain.getLighting?.().time !== 2
    let moving = false
    for (const actor of actors.values()) if (actor) actor.assigned = false
    for (const route of routes) {
      const [name, x, z, , level] = route
      if ((x - eye.x) ** 2 + (z - eye.z) ** 2 > 46 ** 2 || Math.abs(eye.y - 1.65 - level) > 5) continue
      if (!paths.has(route)) paths.set(route, pathFor(terrain, route))
      const path = paths.get(route)
      if (!path) continue
      if (!actors.has(name)) load(name)
      const actor = actors.get(name)
      if (!actor || actor.assigned) continue
      actor.assigned = true
      if (actor.path !== path) {
        actor.path = path
        actor.sleeping = true
        actor.elapsed = 0
        actor.root.position.set(x, path.y, z)
        // In the source animation the planted heel travels backwards at 1.30 m/s.
        actor.walk.timeScale = path.speed / 1.3
        actor.walk.time = Math.abs(x) % 1
      }
      step(actor, dt, eye, frustum, bounds, daylight)
      moving = true
    }
    for (const actor of actors.values()) if (actor && !actor.assigned) {
      actor.root.visible = false
      actor.sleeping = true
    }
    return moving
  }

  function dispose() {
    disposed = true
    if (body) {
      body.root.removeFromParent()
      body.mixer.stopAllAction()
      body.root.traverse(node=>{
        node.material?.dispose()
        node.skeleton?.dispose()
      })
    }
    for (const actor of actors.values()) if (actor) {
      actor.root.removeFromParent()
      actor.mixer.stopAllAction()
      release(actor.root)
    }
    actors.clear()
    paths.clear()
  }

  load('walker')
  update(0)
  return { update, dispose, placeBody }
}
