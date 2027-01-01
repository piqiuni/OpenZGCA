import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { refineClips, refineSurface, makeGaze, createPlayerPoseRig, buildUmbrellaProp, OUTFIT_PALETTES } from './walk-pose.js'

// Paved stretches: model, starting x/z, heading towards +Z, level, speed, forward, back, paletteIdx.
// Each person stays on a single level, including on the raised walkways.
const routes = [
  ['walker', 4.4, 19.4, 1.65, 0, 1.24, 9, 9, 0],
  ['hiker', 9.2, 18.8, -1.55, 0, 1.13, 7, 5, 0],
  ['older', 9.8, 21.8, Math.PI, 0, 1.03, 5, 4, 0],
  ['walker', -3.6, 17.8, -0.45, 0, 1.18, 7, 5, 3],
  ['walker', 12.3, -49.8, 1.53, -5.24, 1.17, 12, 12, 0],
  ['hiker', 107, 17.5, 1.84, 0, 1.25, 12, 12, 0],
  ['older', 82, -34.4, -3.01, 9.32, 1.05, 12, 12, 0],
  ['walker', 110.2, -82.6, 2.4, 0, 1.21, 12, 12, 4],
  ['hiker', 119, -132, -.18, 0, 1.18, 12, 12, 0],
  ['older', -33, -160, 1.57, 0, 1.02, 12, 12, 0],
  ['walker', -364, -63, 2.55, 0, 1.28, 12, 12, 0],
  ['hiker', -291, -151, -1.56, 0, 1.19, 12, 12, 0],
  ['older', -224, -152, 2.34, 9.32, 1.07, 12, 12, 1],
  ['walker', 491, 110, 2.05, 0, 1.21, 12, 12, 0],
  ['hiker', 306, 125, -.75, -5.3, 1.13, 12, 12, 0],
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

function release(model, sharedTextures = false) {
  model.traverse(node => {
    if (!node.isMesh) return
    node.skeleton?.dispose?.()
    if (!sharedTextures) node.geometry?.dispose?.()
    const mat = node.material
    if (mat && !Array.isArray(mat)) {
      if (!sharedTextures) {
        for (const value of Object.values(mat)) if (value?.isTexture) {
          value.dispose()
          value.image?.close?.()
        }
      }
      mat.dispose?.()
    }
  })
}

function addBackpack(scene, name) {
  // Grab3D models (including hiker with sculpted trekking pack) keep their clean silhouettes.
  if (name === 'hiker' || scene.getObjectByName('Spine02')) return null
  const spine = scene.getObjectByName('chest') || scene.getObjectByName('spine1')
  if (!spine) return null
  const pack = new T.Group()
  pack.name = 'NpcBackpack'
  const body = new T.Mesh(
    new T.BoxGeometry(0.22, 0.3, 0.1),
    new T.MeshStandardMaterial({ color: [0x2b3640, 0x3b4d3e, 0x5c4332][Math.floor(Math.random() * 3)], roughness: 0.85 }),
  )
  const pocket = new T.Mesh(
    new T.BoxGeometry(0.18, 0.12, 0.04),
    new T.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.82 }),
  )
  pocket.position.set(0, -0.06, -0.06)
  pack.add(body, pocket)
  pack.position.set(0, 0.0, -0.105)
  spine.add(pack)
  return pack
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

function step(actor, dt, eye, playerPos, vehicleObs, frustum, bounds, daylight, rainIntensity) {
  const { root, path, walk, idle, mixer, umbrella } = actor
  const p = path
  const avoidX = playerPos ? playerPos.x : eye.x
  const avoidZ = playerPos ? playerPos.z : eye.z
  const avoidY = playerPos ? playerPos.y : eye.y - 1.65
  const dx = avoidX - root.position.x, dz = avoidZ - root.position.z
  const ahead = (dx * p.dx + dz * p.dz) * p.sign
  let yielding = Math.abs(avoidY - p.y) < 1.3 && ahead > 0 && ahead < 1.1 &&
    Math.abs(dx * p.dz - dz * p.dx) < 0.48
  const baseX = p.x + p.distance * p.dx
  const baseZ = p.z + p.distance * p.dz
  const curX = baseX + actor.avoidX
  const curZ = baseZ + actor.avoidZ
  let pushX = 0, pushZ = 0, intruding = false
  if (vehicleObs?.length) {
    for (let i = 0; i < vehicleObs.length; i++) {
      const vo = vehicleObs[i]
      if (Math.abs(vo.y - p.y) > 1.8) continue
      const vx = curX - vo.x, vz = curZ - vo.z
      if (vo.halfW != null && vo.halfL != null && vo.yaw != null) {
        const c = Math.cos(vo.yaw), s = Math.sin(vo.yaw)
        const lx = vx * c - vz * s
        const lz = vx * s + vz * c
        if (Math.abs(lx) < vo.halfW + 1.05 && lz > -vo.halfL - 2.8 && lz < vo.halfL + 0.9) {
          yielding = true
        }
        if (Math.abs(lx) < vo.halfW + 0.65 && Math.abs(lz) < vo.halfL + 0.65) {
          const side = lx >= 0 ? 1 : -1
          const shift = side * (vo.halfW + 0.9) - lx
          pushX += shift * c
          pushZ += -shift * s
          intruding = true
        }
      } else {
        const rx = vo.x - root.position.x, rz = vo.z - root.position.z
        const va = (rx * p.dx + rz * p.dz) * p.sign
        const vl = Math.abs(rx * p.dz - rz * p.dx)
        if (va > 0 && va < vo.r + 0.55 && vl < vo.r * 0.45 + 0.35) { yielding = true; break }
      }
    }
  }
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
  if (intruding) {
    actor.avoidX = T.MathUtils.damp(actor.avoidX, actor.avoidX + pushX, 12, dt)
    actor.avoidZ = T.MathUtils.damp(actor.avoidZ, actor.avoidZ + pushZ, 12, dt)
  } else {
    actor.avoidX = T.MathUtils.damp(actor.avoidX, 0, 3, dt)
    actor.avoidZ = T.MathUtils.damp(actor.avoidZ, 0, 3, dt)
  }
  root.rotation.y = p.yaw + (p.sign < 0 ? Math.PI : 0) +
    (p.turn ? Math.PI * T.MathUtils.smoothstep(1 - p.turn, .16, .95) : 0)
  root.position.set(p.x + p.distance * p.dx + actor.avoidX, p.y, p.z + p.distance * p.dz + actor.avoidZ)
  const d2 = root.position.distanceToSquared(eye)
  bounds.center.copy(root.position)
  bounds.center.y += .91
  const inView = frustum.intersectsSphere(bounds)
  root.visible = inView || (daylight && d2 < 20 ** 2)
  if (umbrella) umbrella.visible = rainIntensity > 0.25 && root.visible
  actor.elapsed += dt
  if (!root.visible) {
    actor.sleeping = true
    return
  }
  const interval = !inView ? 1 / 15 : d2 > 26 ** 2 ? 1 / 16 : d2 > 14 ** 2 ? 1 / 24 : 0
  if (!actor.sleeping && actor.elapsed < interval) return
  root.dirty = root.children[0].dirty = true
  actor.sleeping = false
  actor.gaze.restore()
  mixer.update(actor.elapsed)
  actor.gaze.look(Math.min(actor.elapsed, .12), dx, dz, root.rotation.y, p.turn, eye.y - p.y, rainIntensity > 0.25)
  actor.elapsed = 0
}

export function createWalkPeople({ terrain, camera, redraw, compact = false }) {
  const templates = new Map()
  const loading = new Set()
  const pool = []
  const maxActors = compact ? 4 : 7
  const paths = new Map()
  const frustum = new T.Frustum(), viewProjection = new T.Matrix4()
  const bounds = new T.Sphere(new T.Vector3(), 1.15)
  let disposed = false, body = null
  let currentModel = 'walker'
  let currentPalette = OUTFIT_PALETTES[0]
  let rainIntensity = 0
  let lastPlayerYaw = 0, smoothedTurnRate = 0

  function makeTintUniform(palette) {
    const rgb = palette?.rgb || [1, 1, 1]
    return { value: new T.Vector3(rgb[0], rgb[1], rgb[2]) }
  }

  // Build per-vertex anatomical head/neck weight attribute so 1P view cleanly hides only the head.
  function buildHeadMaskAttribute(mesh) {
    const geo = mesh.geometry
    const skinIdx = geo.attributes.skinIndex
    const skinWgt = geo.attributes.skinWeight
    const bones = mesh.skeleton?.bones
    if (!skinIdx || !skinWgt || !bones?.length) return null
    const weights = new Float32Array(bones.length)
    for (let i = 0; i < bones.length; i++) {
      const n = bones[i]?.name || ''
      if (/^(head|head_end|headfront|headtop_end|eye_[LR]|lefteye|righteye|jaw)$/i.test(n)) weights[i] = 1.0
      else if (/^neck$/i.test(n)) weights[i] = 0.85
    }
    const mask = new Float32Array(skinIdx.count)
    for (let i = 0; i < skinIdx.count; i++) {
      const sum =
        weights[skinIdx.getX(i)] * skinWgt.getX(i) +
        weights[skinIdx.getY(i)] * skinWgt.getY(i) +
        weights[skinIdx.getZ(i)] * skinWgt.getZ(i) +
        weights[skinIdx.getW(i)] * skinWgt.getW(i)
      mask[i] = Math.min(1, sum)
    }
    return new T.BufferAttribute(mask, 1)
  }

  function createBody(model, animations, palette) {
    const root = new T.Group()
    const avatar = clone(model)
    root.userData.pedestrian = true
    root.name = 'First person body'
    root.add(new PoseGroup().add(avatar))
    // True GTA6 1P full-body awareness: hide only head/neck vertices via bone-weight mask.
    const fpMode = { value: 0 }, back = { value: new T.Vector3() }
    const tint = makeTintUniform(palette)
    avatar.traverse(mesh => {
      if (!mesh.isMesh) return
      mesh.castShadow = false
      mesh.receiveShadow = true
      if (mesh.isSkinnedMesh) {
        const clonedGeo = mesh.geometry.clone()
        const headMaskAttr = buildHeadMaskAttribute(mesh)
        if (headMaskAttr) clonedGeo.setAttribute('aHeadMask', headMaskAttr)
        else clonedGeo.setAttribute('aHeadMask', new T.BufferAttribute(new Float32Array(clonedGeo.attributes.position.count), 1))
        mesh.geometry = clonedGeo
        mesh.userData.ownedGeo = true
      }
      mesh.material = mesh.material.clone()
      mesh.material.customProgramCacheKey = () => 'walk-player-body-v2'
      mesh.material.onBeforeCompile = shader => {
        refineSurface(shader, tint)
        shader.uniforms.uFirstPerson = fpMode
        shader.uniforms.uBodyBack = back
        shader.vertexShader = 'attribute float aHeadMask; uniform vec3 uBodyBack; uniform float uFirstPerson; varying float vHeadMask;\n' +
          shader.vertexShader.replace('#include <project_vertex>', `
            vHeadMask = aHeadMask;
            vec4 bodyPos = modelMatrix * vec4(transformed, 1.);
            if (uFirstPerson > 0.5) bodyPos.xyz += uBodyBack;
            vec4 mvPosition = viewMatrix * bodyPos;
            gl_Position = projectionMatrix * mvPosition;`)
        shader.fragmentShader = 'uniform float uFirstPerson; varying float vHeadMask;\n' +
          shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
            #include <clipping_planes_fragment>
            if (uFirstPerson > 0.5 && vHeadMask > 0.30) discard;`)
      }
    })
    const mixer = new T.AnimationMixer(avatar)
    const walk = mixer.clipAction(T.AnimationClip.findByName(animations, 'walk')).play()
    const idle = mixer.clipAction(T.AnimationClip.findByName(animations, 'idle')).play()
    const runClip = T.AnimationClip.findByName(animations, 'run')
    const run = runClip ? mixer.clipAction(runClip).play() : null
    walk.weight = 0
    if (run) run.weight = 0
    idle.weight = 1
    mixer.update(0)
    const rig = createPlayerPoseRig(avatar)
    terrain.scene.add(root)
    return { root, avatar, fpMode, back, tint, mixer, walk, idle, run, rig, phase: null, stride: null }
  }

  function disposeBody() {
    if (!body) return
    body.rig?.dispose()
    body.root.removeFromParent()
    body.mixer.stopAllAction()
    body.root.traverse(node => {
      if (node.userData?.ownedGeo) node.geometry?.dispose?.()
      node.material?.dispose?.()
      node.skeleton?.dispose?.()
    })
    body = null
  }

  function setAppearance({ model, palette } = {}) {
    if (palette) {
      const found = typeof palette === 'string'
        ? OUTFIT_PALETTES.find(p => p.id === palette)
        : palette
      if (found) {
        currentPalette = found
        if (body) body.tint.value.set(...found.rgb)
      }
    }
    if (model && ['walker', 'hiker', 'older'].includes(model) && model !== currentModel) {
      currentModel = model
      if (!templates.has(model)) {
        loadTemplate(model).then(() => {
          if (disposed || currentModel !== model) return
          const tpl = templates.get(model)
          if (tpl) {
            disposeBody()
            body = createBody(tpl.scene, tpl.animations, currentPalette)
            redraw()
          }
        })
      } else {
        const tpl = templates.get(model)
        if (tpl) {
          disposeBody()
          body = createBody(tpl.scene, tpl.animations, currentPalette)
          redraw()
        }
      }
    }
  }

  function placeBody(player, ground, bodyYaw, motion, state = {}) {
    if (!body) return
    const { root, fpMode, back, mixer, walk, idle, run, rig } = body
    const thirdPerson = Boolean(state.thirdPerson)
    const vehicle = state.vehicle || null
    const vehTransition = state.vehTransition || null
    const enclosedCar = Boolean(vehicle && (vehicle.type === 'car' || vehicle.type === 'robotaxi'))
    // Keep body visible in 1P on foot & bike/shuttle (head masked cleanly by aHeadMask).
    // Hide inside dark-glass enclosed cars (1P & 3P) and the cabin-interior portion of
    // enter/exit transitions so the body never pokes through roofs or pillars.
    const transEnclosed = Boolean(vehTransition && (vehTransition.vehicle?.type === 'car' || vehTransition.vehicle?.type === 'robotaxi'))
    const transU = vehTransition ? Math.min(1, vehTransition.t / Math.max(0.01, vehTransition.duration)) : 0
    const hideInTrans = transEnclosed && ((vehTransition.kind === 'enter' && transU > 0.78) || (vehTransition.kind === 'exit' && transU < 0.24))
    const hideBody = Boolean(state.closeFallback) || (enclosedCar && !vehTransition) || hideInTrans
    const dt = Number.isFinite(state.dt) ? Math.max(0, state.dt) : 0
    if (dt > 0.0005) {
      const rawTurn = bodyYaw - lastPlayerYaw
      const wrappedTurn = Math.atan2(Math.sin(rawTurn), Math.cos(rawTurn))
      const instTurn = T.MathUtils.clamp(wrappedTurn / dt, -6, 6)
      smoothedTurnRate = T.MathUtils.damp(smoothedTurnRate, instTurn, 10, dt)
      lastPlayerYaw = bodyYaw
    }

    const camPitch = state.camPitch || 0
    const shiftBack = thirdPerson ? 0 : (vehicle?.type === 'bike' ? 0.04 : (0.14 + 0.08 * T.MathUtils.clamp((-camPitch - 0.3) / 0.9, 0, 1)))
    fpMode.value = thirdPerson ? 0 : 1
    back.value.set(Math.sin(bodyYaw) * shiftBack, 0, Math.cos(bodyYaw) * shiftBack)

    if (vehicle && !vehTransition && vehicle.getRiderTransform) {
      const rider = vehicle.getRiderTransform()
      root.children[0].dirty = true
      root.position.set(rider.x, rider.y, rider.z)
      root.rotation.order = 'YXZ'
      root.rotation.set(rider.pitch || 0, Math.PI + rider.yaw, rider.roll || 0)
      if (!thirdPerson) {
        const s = vehicle.type === 'bike' ? 0.04 : (0.14 + 0.06 * T.MathUtils.clamp((-camPitch - 0.3) / 0.9, 0, 1))
        back.value.set(Math.sin(rider.yaw) * s, 0, Math.cos(rider.yaw) * s)
      }
      root.visible = !hideBody
      if (hideBody) return
      rig.restore()
      if (dt > 0.0005) {
        walk.weight = 0
        if (run) run.weight = 0
        idle.weight = 1
        mixer.update(dt)
        rig.save()
      }
      rig.apply({
        dt, thirdPerson, speed: Math.abs(vehicle.speed || 0), stride: 0, phase: 0, running: false,
        turnRate: smoothedTurnRate, phoneOpen: false, vehicle,
        steerAngle: rider.steerAngle || 0, pedalPhase: rider.pedalPhase || 0,
        lookPitch: camPitch, lookYaw: 0, actionState: state.actionState || null,
        hasRunClip: Boolean(run),
      })
      return
    }

    const sprintFactor = !vehicle && !vehTransition && motion.grounded !== false && (motion.running || (motion.speed || 0) > 2.25)
      ? Math.min(1, Math.max(motion.running ? 1 : 0, ((motion.speed || 0) - 2.25) / 1.4)) : 0
    const runBounce = run ? 0 : Math.abs(Math.sin(motion.phase || 0)) * 0.052 * sprintFactor
    const jumpY = vehTransition ? 0 : (motion.jumpHeight || 0)
    root.children[0].dirty = true
    root.position.set(player.x, ground + jumpY + runBounce, player.z)
    root.rotation.order = 'YXZ'
    root.rotation.set(0, Math.PI + bodyYaw, 0)
    body.phase = motion.phase
    body.stride = motion.stride
    root.visible = !hideBody
    if (hideBody) return
    rig.restore()
    if (dt > 0.0005) {
      const wStride = vehTransition ? 0 : (motion.stride || 0)
      walk.weight = run ? wStride * (1 - sprintFactor) : wStride
      if (run) {
        run.weight = wStride * sprintFactor
        if (wStride > 0 && sprintFactor > 0.01) {
          run.timeScale = Math.max(0.75, Math.min(1.5, (motion.speed || 3.4) / 3.4))
          run.time = run.getClip().duration * ((((motion.phase || 0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2)
        }
      }
      idle.weight = Math.max(0, 1 - wStride)
      if (!vehTransition && wStride > 0) {
        walk.timeScale = Math.max(0.65, Math.min(2.1, (motion.speed || 1.32) / 1.32))
        walk.time = walk.getClip().duration * motion.phase / (Math.PI * 2)
      }
      mixer.update(dt)
      rig.save()
    }
    const lookYaw = state.camYaw != null ? Math.atan2(Math.sin(state.camYaw - bodyYaw), Math.cos(state.camYaw - bodyYaw)) : 0
    rig.apply({
      dt, thirdPerson, speed: vehTransition ? 0 : (motion.speed || 0), stride: vehTransition ? 0 : (motion.stride || 0),
      phase: motion.phase || 0, running: Boolean(!vehTransition && motion.running),
      turnRate: smoothedTurnRate, phoneOpen: Boolean(state.phoneOpen), vehicle: null,
      lookPitch: camPitch, lookYaw, grounded: motion.grounded !== false,
      justLanded: Boolean(motion.justLanded),
      actionState: state.actionState || null,
      vehTransition,
      hasRunClip: Boolean(run),
    })
  }

  function spawnActor(name, paletteIdx, routeKey) {
    const tpl = templates.get(name)
    if (!tpl) return null
    const avatar = clone(tpl.scene)
    const palette = OUTFIT_PALETTES[paletteIdx % OUTFIT_PALETTES.length]
    const tint = makeTintUniform(palette)
    avatar.traverse(node => {
      if (!node.isMesh) return
      node.castShadow = false
      node.receiveShadow = true
      node.material = node.material.clone()
      node.material.customProgramCacheKey = () => 'walk-npc'
      node.material.onBeforeCompile = shader => refineSurface(shader, tint)
    })
    const umbrella = buildUmbrellaProp()
    const backpack = (name === 'walker' || paletteIdx % 3 === 1) ? addBackpack(avatar, name) : null
    const root = new PoseGroup()
    root.name = `Campus pedestrian: ${name}`
    root.userData.pedestrian = true
    root.visible = false
    const model = new PoseGroup().add(avatar)
    root.add(model, contactShadow(), umbrella)
    const mixer = new T.AnimationMixer(avatar)
    const walk = mixer.clipAction(T.AnimationClip.findByName(tpl.animations, 'walk')).play()
    const idle = mixer.clipAction(T.AnimationClip.findByName(tpl.animations, 'idle')).play()
    idle.weight = 0
    const actor = {
      name, routeKey, root, avatar, mixer, walk, idle, umbrella, backpack,
      gaze: makeGaze(avatar, name), elapsed: 0, sleeping: true, assigned: false, path: null,
      avoidX: 0, avoidZ: 0,
    }
    terrain.scene.add(root)
    pool.push(actor)
    return actor
  }

  async function loadTemplate(name) {
    if (templates.has(name) || loading.has(name)) return
    loading.add(name)
    try {
      const { scene, animations } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}walk-people/${name}.glb`)
      if (disposed) return release(scene)
      refineClips(animations)
      templates.set(name, { scene, animations })
      if (name === currentModel && !body) body = createBody(scene, animations, currentPalette)
      redraw()
    } catch (error) {
      if (!disposed) console.warn(`Campus pedestrian unavailable: ${name}`, error)
    } finally {
      loading.delete(name)
    }
  }

  function update(dt, { playerPos = null, vehicles = null } = {}) {
    if (disposed) return false
    const eye = camera.position
    camera.updateMatrixWorld()
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth)
    const daylight = terrain.getLighting?.().time !== 2
    let moving = false
    for (const actor of pool) actor.assigned = false

    let activeCount = 0
    for (const route of routes) {
      if (activeCount >= maxActors) break
      const [name, x, z, , level, , , , paletteIdx = 0] = route
      if ((x - eye.x) ** 2 + (z - eye.z) ** 2 > 54 ** 2 || Math.abs(eye.y - 1.65 - level) > 7) continue
      if (!paths.has(route)) paths.set(route, pathFor(terrain, route))
      const path = paths.get(route)
      if (!path) continue
      if (!templates.has(name)) {
        loadTemplate(name)
        continue
      }
      let actor = pool.find(a => a.routeKey === route && !a.assigned)
        || pool.find(a => a.name === name && !a.assigned && !a.root.visible)
        || (pool.length < maxActors ? spawnActor(name, paletteIdx, route) : null)
      if (!actor) continue
      actor.assigned = true
      actor.routeKey = route
      activeCount++
      if (actor.path !== path) {
        actor.path = path
        actor.sleeping = true
        actor.elapsed = 0
        actor.avoidX = 0
        actor.avoidZ = 0
        actor.root.position.set(x, path.y, z)
        actor.walk.timeScale = path.speed / 1.3
        actor.walk.time = Math.abs(x) % 1
      }
      step(actor, dt, eye, playerPos, vehicles, frustum, bounds, daylight, rainIntensity)
      moving = true
    }
    for (const actor of pool) {
      if (!actor.assigned) {
        actor.root.visible = false
        actor.sleeping = true
      }
    }
    return moving
  }

  function setWeather({ rain = 0 } = {}) {
    rainIntensity = rain
  }

  function dispose() {
    disposed = true
    disposeBody()
    for (const actor of pool) {
      actor.umbrella?.removeFromParent()
      actor.backpack?.removeFromParent()
      actor.root.removeFromParent()
      actor.mixer.stopAllAction()
      release(actor.root, true)
    }
    pool.length = 0
    for (const tpl of templates.values()) release(tpl.scene, false)
    templates.clear()
    paths.clear()
  }

  loadTemplate('walker')
  update(0)
  function getPedestrians() {
    const out = []
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i]
      if (!a.assigned || !a.root.visible) continue
      out.push({ x: a.root.position.x, y: a.root.position.y, z: a.root.position.z, r: 0.42 })
    }
    return out
  }

  function isBlockedForPlayer(fromX, fromZ, toX, toZ, feetY, pad = 0.48) {
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i]
      if (!a.assigned || !a.root.visible) continue
      const p = a.root.position
      if (Math.abs(p.y - feetY) >= 1.5) continue
      const nextDist = Math.hypot(toX - p.x, toZ - p.z)
      if (nextDist < pad) {
        const curDist = Math.hypot(fromX - p.x, fromZ - p.z)
        if (nextDist < curDist - 1e-4) return true
      }
    }
    return false
  }

  return {
    update,
    dispose,
    placeBody,
    setAppearance,
    setWeather,
    getPedestrians,
    isBlockedForPlayer,
    get appearance() { return { model: currentModel, palette: currentPalette.id } },
  }
}
