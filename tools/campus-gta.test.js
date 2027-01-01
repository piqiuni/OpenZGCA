import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { createGates } from '../src/view/gates.js'
import { createWalkCamera, CAMERA_MODES } from '../src/view/walk-camera.js'
import { createWalkWeather, WEATHER_TYPES } from '../src/view/walk-weather.js'
import { createWalkVehicles, VEHICLE_SPECS } from '../src/view/walk-vehicles.js'
import { createWalkCollider } from '../src/view/walk-collision.js'
import { createPlayerPoseRig, createFirstPersonPhoneArm, OUTFIT_PALETTES, solveBikeLegIK } from '../src/view/walk-pose.js'
import { createFirstPersonMotion, resolveWalkKey, sanitizeLookDelta } from '../src/view/first-person-motion.js'
import { buildRoadGraph, computeGpsRoute, projectToRoadGraph, pickApproachSpawn, mapScreenToWorld, mapWorldToScreen } from '../src/view/walk-map.js'
import { RADIO_CHANNELS, createWalkAudio } from '../src/view/walk-audio.js'
import { registerEscalatorLane, clearEscalatorLanes, escalatorVelocity } from '../src/maps/zgca/model/src/grandStair.js'

test('motion supports jump arc and stamina drain/recovery while staying grounded at rest', () => {
  const m = createFirstPersonMotion({ matches: true })
  const p = new T.Vector3()
  m.reset(0)
  assert.equal(m.grounded, true)
  assert.equal(m.stamina, 1)
  assert.equal(m.triggerJump(), true)
  assert.equal(m.grounded, false)
  m.step(0.1, new Set(), 0, p, 0, () => 0)
  assert.ok(m.jumpHeight > 0.3)
  for (let i = 0; i < 12; i++) m.step(0.1, new Set(), 0, p, 0, () => 0)
  assert.equal(m.grounded, true)
  assert.equal(m.jumpHeight, 0)
  for (let i = 0; i < 20; i++) m.step(0.1, new Set(['KeyW', 'ShiftLeft']), 0, p, 0, () => 0)
  assert.ok(m.stamina < 0.8)
  for (let i = 0; i < 30; i++) m.step(0.1, new Set(), 0, p, 0, () => 0)
  assert.ok(m.stamina > 0.95)
})

test('road GPS router builds connected graph and routes between campus landmarks', () => {
  const g = buildRoadGraph()
  assert.ok(g.nodes.length > 40)
  const route = computeGpsRoute([7, 24], [366, 114])
  assert.ok(route.points.length >= 4, `Expected multi-segment route, got ${route.points.length}`)
  assert.ok(route.distance > 250)
})

test('audio module exposes radio channels and handles headless environment safely', () => {
  assert.ok(RADIO_CHANNELS.length >= 4)
  const a = createWalkAudio()
  a.setRadio('lofi')
  a.playJump()
  a.playGateChime()
  a.updateAmbience({ rain: 0.5, dt: 0.016 })
  a.dispose()
})

test('gates.syncVehicles auto-opens barriers on approach and clears blocking once raised', () => {
  globalThis.requestAnimationFrame ??= () => 1
  const root = new T.Group()
  const model = new T.Group()
  const gltfScene = new T.Group()
  const boom = new T.Mesh(new T.BoxGeometry(4, 0.2, 0.2), new T.MeshBasicMaterial())
  boom.name = 'Boom_C9'
  boom.position.set(15, 1.1, 34)
  gltfScene.add(boom)
  model.add(gltfScene)
  root.add(model)

  const gates = createGates(() => {})
  gates.mount(model, {
    id: 'gate-test',
    interactionSchema: {
      objects: [{
        nodeName: 'Boom_C9',
        kind: 'barrier',
        jointType: 'hinge',
        pivot: [13, 1.1, 34],
        axis: [0, 1, 0],
        defaultState: 0,
        limits: [-83, 0],
      }],
    },
  })

  assert.equal(gates.isBarrierBlocking(15, 34, 0.9), true)
  const carFar = [{ type: 'car', x: 15, z: 65, vx: 0, vz: -1, speed: 1 }]
  gates.syncVehicles(carFar, 1000)
  assert.equal(gates.states()[0].open, false)

  const carNear = [{ type: 'car', x: 15, z: 42, vx: 0, vz: -5, speed: 5 }]
  gates.syncVehicles(carNear, 2000)
  assert.equal(gates.states()[0].open, true)
  assert.equal(gates.states()[0].autoOpened, true)

  // After vehicle leaves and hold window expires, barrier begins auto-closing.
  gates.syncVehicles([{ type: 'car', x: 15, z: 5, vx: 0, vz: -5, speed: 5 }], 6000)
  assert.equal(gates.states()[0].open, false)
})

test('walk-camera defaults to first-person, cycles modes, and supports cinematic shots', () => {
  const camera = new T.PerspectiveCamera(64, 16 / 9, 0.08, 1000)
  const terrain = { groundAt: () => 0, walk: () => 0 }
  const camCtrl = createWalkCamera({ camera, getTerrain: () => terrain, reduced: { matches: true } })
  assert.equal(camCtrl.mode, 'first')
  assert.equal(camCtrl.isThirdPerson, false)

  const seen = [camCtrl.mode]
  for (let i = 0; i < CAMERA_MODES.length - 1; i++) seen.push(camCtrl.cycleMode())
  assert.deepEqual(seen, CAMERA_MODES)

  camCtrl.setMode('cinematic')
  assert.equal(camCtrl.isCinematic, true)
  const player = new T.Vector3(0, 0, 0)
  const motion = { speed: 1.5, phase: 0, stride: 0.5, applyCamera() {} }
  const info = camCtrl.apply({ dt: 0.016, player, ground: 0, yaw: 0, pitch: 0, bodyYaw: 0, motion, vehicle: null, indoors: false, eyeState: { y: null } })
  assert.equal(info.thirdPerson, true)
  assert.equal(info.cinematic, true)
  const nextShot = camCtrl.nextCinematicShot({ type: 'car' })
  assert.ok(nextShot && typeof nextShot === 'string')
})

test('walk-weather supports instant transitions, indoor precipitation hiding, randomization, and dispose', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  let inside = false
  const terrain = { indoors: () => inside }
  const weather = createWalkWeather({ scene, terrain, camera, compact: true })
  assert.equal(weather.state.id, 'clear')
  assert.equal(WEATHER_TYPES.length, 6)

  weather.setWeather('storm', true)
  const outdoor = weather.update(0.016)
  assert.equal(outdoor.rain, 1)
  assert.equal(outdoor.wetness, 1)
  assert.equal(outdoor.indoors, false)
  assert.equal(scene.getObjectByName('WalkRainParticles').visible, true)

  inside = true
  const indoor = weather.update(0.016)
  assert.equal(indoor.indoors, true)
  assert.equal(scene.getObjectByName('WalkRainParticles').visible, false)

  const prev = weather.state.id
  const changed = weather.randomizeNow(true)
  assert.notEqual(changed, prev)

  weather.dispose()
  assert.equal(scene.getObjectByName('WalkRainParticles'), undefined)
  assert.equal(scene.getObjectByName('WalkSnowParticles'), undefined)
})

test('walk-vehicles handles driving, AI traffic, gate syncing, summon, and clean dispose', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  let lastSynced = null
  const terrain = {
    scene,
    groundAt: () => 0,
    walk: () => 0,
    indoors: () => false,
  }
  const gatesApi = {
    syncVehicles(list) { lastSynced = list; return false },
    isBarrierBlocking: () => false,
  }
  const veh = createWalkVehicles({
    terrain, camera, compact: true,
    getGatesApi: () => gatesApi,
  })
  assert.ok(veh.vehicles.some(v => v.type === 'bike'))
  assert.ok(veh.vehicles.some(v => v.type === 'shuttle'))
  assert.ok(veh.vehicles.some(v => v.type === 'car'))
  assert.ok(veh.trafficPool.length > 0)

  const car = veh.vehicles.find(v => v.type === 'car')
  const rt = veh.vehicles.find(v => v.type === 'robotaxi')
  assert.equal(typeof car.paintColor, 'number')
  assert.equal(rt.paintColor, 0xf3f6fa)
  const player = new T.Vector3(car.x, 0, car.z)
  const entered = veh.enterNearest(player)
  assert.equal(entered, car)

  const startZ = car.z
  for (let i = 0; i < 20; i++) veh.update(0.05, i * 50, player, new Set(['KeyW']), false)
  assert.ok(Math.hypot(car.x - 15.8, car.z - startZ) > 1.5)
  assert.ok(Array.isArray(lastSynced) && lastSynced.length >= veh.vehicles.length)

  const exitRes = veh.exit(player)
  assert.ok(exitRes && !veh.active)
  veh.dispose()
  assert.equal(scene.getObjectByName('WalkVehicles'), undefined)
})

test('walk-pose exports palettes and rig toggles phone prop visibility & restores pose cleanly', () => {
  assert.ok(OUTFIT_PALETTES.length >= 6)
  const avatar = new T.Group()
  const handR = new T.Object3D(); handR.name = 'hand_R'
  const spine = new T.Object3D(); spine.name = 'spine'
  avatar.add(handR, spine)
  const rig = createPlayerPoseRig(avatar)
  assert.equal(rig.phoneProp.visible, false)
  for (let i = 0; i < 15; i++) rig.apply({ dt: 0.05, thirdPerson: true, phoneOpen: true })
  assert.equal(rig.phoneProp.visible, true)
  rig.restore()
  assert.ok(Math.abs(spine.quaternion.x) < 1e-6)
  rig.dispose()
})

test('resolveWalkKey handles Edge/IME Process/229 and empty/Unidentified code fallbacks', () => {
  assert.equal(resolveWalkKey({ key: 'Process', code: 'KeyW', keyCode: 229 }), 'KeyW')
  assert.equal(resolveWalkKey({ key: 'w', code: '' }), 'KeyW')
  assert.equal(resolveWalkKey({ key: 'a', code: 'Unidentified' }), 'KeyA')
  assert.equal(resolveWalkKey({ key: '', code: '', keyCode: 83 }), 'KeyS')
  assert.equal(resolveWalkKey({ key: 'D', code: 'Unidentified', which: 68 }), 'KeyD')
  assert.equal(resolveWalkKey({ key: 'ArrowUp', code: 'ArrowUp' }), 'KeyW')
  assert.equal(resolveWalkKey({ key: 'Shift', code: 'ShiftRight' }), 'ShiftLeft')
  assert.equal(resolveWalkKey({ key: ' ', code: 'Space' }), 'Space')
})

test('escalatorVelocity returns opposite velocities on paired lanes and null outside', () => {
  clearEscalatorLanes()
  registerEscalatorLane({ ox: 10, oz: 0, dirX: 1, dirZ: 0, uMin: 0.25, uMax: 12, start: 1, end: 11, halfW: 0.65, baseY: 0, H: 4, speed: 0.5 })
  registerEscalatorLane({ ox: 10, oz: 2, dirX: 1, dirZ: 0, uMin: 0.25, uMax: 12, start: 1, end: 11, halfW: 0.65, baseY: 0, H: 4, speed: -0.5 })
  const up = escalatorVelocity(16, 2.0, 0)
  const dn = escalatorVelocity(16, 2.0, 2)
  assert.ok(up && up.vx > 0 && up.vz === 0)
  assert.ok(dn && dn.vx < 0 && dn.vz === 0)
  assert.equal(escalatorVelocity(16, 6.0, 0), null)
  assert.equal(escalatorVelocity(0, 0, 0), null)
  clearEscalatorLanes()
})

test('walk-pose rig drives sprint elbow/thigh swings and two-stage pocket pull phone pose', () => {
  const avatar = new T.Group()
  const names = ['hips', 'spine', 'spine1', 'neck', 'head', 'upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R', 'hand_R', 'thigh_L', 'calf_L', 'thigh_R', 'calf_R']
  const bones = {}
  for (const n of names) { const b = new T.Object3D(); b.name = n; avatar.add(b); bones[n] = b }
  const rig = createPlayerPoseRig(avatar)
  rig.apply({ dt: 0.2, thirdPerson: true, speed: 3.7, stride: 1, phase: Math.PI / 2, running: true })
  assert.ok(bones.forearm_L.rotation.x > 0.2 && bones.forearm_R.rotation.x > 0.2)
  assert.ok(bones.thigh_L.rotation.x !== bones.thigh_R.rotation.x)
  rig.restore()
  rig.save()
  // Early pocket reach stage
  rig.apply({ dt: 0.05, thirdPerson: true, phoneOpen: true })
  assert.equal(rig.phoneProp.visible, false)
  for (let i = 0; i < 20; i++) {
    rig.restore()
    rig.apply({ dt: 0.05, thirdPerson: true, phoneOpen: true })
  }
  assert.equal(rig.phoneProp.visible, true)
  assert.ok(bones.forearm_R.rotation.x > 0.5)
  rig.dispose()
})

test('vehicles block player collision and camera clamps strictly below indoor ceiling', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(64, 16 / 9, 0.08, 1000)
  const terrain = { scene, groundAt: () => 0, walk: () => 0, indoors: () => true }
  const veh = createWalkVehicles({ terrain, camera, compact: true })
  const car = veh.vehicles.find(v => v.type === 'car')
  assert.equal(veh.isBlockedForPlayer(car.x, car.z, car.y), true)
  assert.equal(veh.isBlockedForPlayer(car.x + 12, car.z + 12, car.y), false)
  veh.dispose()

  const collider = { measureCeiling: () => 2.6, raycastCamera: () => 10 }
  const camCtrl = createWalkCamera({ camera, getTerrain: () => terrain, getCollider: () => collider, reduced: { matches: true } })
  camCtrl.setMode('third-far')
  const info = camCtrl.apply({
    dt: 0.016, player: new T.Vector3(0, 0, 0), ground: 0, yaw: 0, pitch: -0.95, bodyYaw: 0,
    motion: { speed: 0, phase: 0, stride: 0, running: false, applyCamera() {} },
    vehicle: null, indoors: true, eyeState: { y: null },
  })
  assert.ok(camera.position.y <= 2.301, `Camera pierced ceiling: y=${camera.position.y}`)
  assert.equal(info.thirdPerson, true)
})

test('mapScreenToWorld and mapWorldToScreen round-trip accurately regardless of DPR', () => {
  for (const [w, h, cx, cz, zoom] of [[1280, 800, 20, -20, 1.05], [1440, 900, -140, 55, 0.72], [390, 844, 188, -100, 2.4]]) {
    for (const [wx, wz] of [[0, 0], [188, -100], [-320, -99], [366, 114]]) {
      const [sx, sy] = mapWorldToScreen(wx, wz, w, h, cx, cz, zoom)
      const [rx, rz] = mapScreenToWorld(sx, sy, w, h, cx, cz, zoom)
      assert.ok(Math.hypot(rx - wx, rz - wz) < 1e-6, `Round-trip mismatch: ${(wx, wz)} -> ${(rx, rz)}`)
    }
  }
})

test('computeGpsRoute ends strictly at clicked destination via edge projection', () => {
  const from = [7, 24]
  const to = [187.95, -99.81]
  const route = computeGpsRoute(from, to)
  assert.deepEqual(route.points[0], from)
  assert.deepEqual(route.points.at(-1), to)
  assert.ok(route.distance >= Math.hypot(to[0] - from[0], to[1] - from[1]) - 0.1)
  const short = computeGpsRoute([10, 10], [22, 16])
  assert.equal(short.points.length, 2)
  assert.deepEqual(short.points[1], [22, 16])
})

test('sanitizeLookDelta clamps normal steps and rejects NaN or huge edge spikes', () => {
  assert.deepEqual(sanitizeLookDelta(12, -8, 65, 220), [12, -8])
  assert.deepEqual(sanitizeLookDelta(95, -90, 65, 220), [65, -65])
  assert.deepEqual(sanitizeLookDelta(350, 0, 65, 220), [0, 0])
  assert.deepEqual(sanitizeLookDelta(NaN, 10, 65, 220), [0, 0])
  assert.equal(resolveWalkKey({ code: 'KeyG' }), 'KeyG')
  assert.equal(resolveWalkKey({ key: 'g', code: '' }), 'KeyG')
  assert.equal(resolveWalkKey({ keyCode: 71 }), 'KeyG')
})

test('solveBikeLegIK tracks pedal circle cleanly with knees forward across 360 deg', () => {
  const L1 = 0.39, L2 = 0.42
  for (let i = 0; i < 16; i++) {
    const phi = (i * Math.PI * 2) / 16
    const ik = solveBikeLegIK(phi, 1, { hipY: 0.91, bbY: 0.31 })
    const kneeZ = L1 * Math.sin(ik.thighPitch)
    const kneeY = 0.91 - L1 * Math.cos(ik.thighPitch)
    const shinAngle = ik.thighPitch - ik.kneeBend
    const footZ = kneeZ + L2 * Math.sin(shinAngle)
    const footY = kneeY - L2 * Math.cos(shinAngle)
    assert.ok(Math.hypot(footZ - ik.pedZ, footY - ik.pedY) < 0.005, `IK error at phi=${phi}`)
    assert.ok(kneeZ > 0.15, `Knee should stay forward at phi=${phi}, got ${kneeZ}`)
    assert.ok(ik.kneeBend >= 0, `Knee must flex backward (>=0), got ${ik.kneeBend}`)
  }
})

test('createPlayerPoseRig auto-calibrates Grab3D 54-joint and reversed-arm-X 24-joint rigs', () => {
  // Build Grab3D-style rig with Armature scale 0.01 and configurable arm local +Z direction
  const makeRig = (armFlipX, scale = 0.01) => {
    const avatar = new T.Group()
    const armature = new T.Group(); armature.name = 'Armature'; armature.scale.setScalar(scale)
    const hips = new T.Object3D(); hips.name = 'Hips'; hips.position.set(0, 96, 0)
    const spine02 = new T.Object3D(); spine02.name = 'Spine02'
    const spine01 = new T.Object3D(); spine01.name = 'Spine01'
    const chest = new T.Object3D(); chest.name = 'Spine'
    const neck = new T.Object3D(); neck.name = 'neck'
    const head = new T.Object3D(); head.name = 'Head'
    // Downward limb orientations: pitchAroundX(Math.PI) makes local +Y point down and local +Z point -Z
    const leftArm = new T.Object3D(); leftArm.name = 'LeftArm'
    const leftHand = new T.Object3D(); leftHand.name = 'LeftForeArm'; leftHand.position.set(0, 26, 0)
    const rightArm = new T.Object3D(); rightArm.name = 'RightArm'
    const rightHand = new T.Object3D(); rightHand.name = 'RightForeArm'; rightHand.position.set(0, 26, 0)
    const handR = new T.Object3D(); handR.name = 'RightHand'; handR.position.set(0, 24, 0)
    const thighL = new T.Object3D(); thighL.name = 'LeftUpLeg'
    const calfL = new T.Object3D(); calfL.name = 'LeftLeg'; calfL.position.set(0, 38, 0)
    const footL = new T.Object3D(); footL.name = 'LeftFoot'; footL.position.set(0, 38, 0)
    if (armFlipX) {
      // 24-joint hiker/older style: local +X=-X, +Y=-Y, +Z=+Z
      leftArm.rotation.set(0, 0, Math.PI)
      rightArm.rotation.set(0, 0, Math.PI)
    } else {
      // 54-joint walker style: local +X=+X, +Y=-Y, +Z=-Z
      leftArm.rotation.set(Math.PI, 0, 0)
      rightArm.rotation.set(Math.PI, 0, 0)
    }
    thighL.rotation.set(Math.PI, 0, 0)
    leftArm.add(leftHand); rightArm.add(rightHand); rightHand.add(handR)
    thighL.add(calfL); calfL.add(footL)
    chest.add(neck, leftArm, rightArm); neck.add(head)
    spine01.add(chest); spine02.add(spine01); hips.add(spine02, thighL)
    armature.add(hips); avatar.add(armature)
    return { avatar, hips, spine02, leftArm, leftHand, rightArm, rightHand, thighL, calfL, chest }
  }

  for (const armFlipX of [false, true]) {
    const r = makeRig(armFlipX, 0.01)
    const rig = createPlayerPoseRig(r.avatar)
    // Wave raises right arm forward (+Z) regardless of armFlipX orientation
    r.avatar.updateMatrixWorld(true)
    const pre = new T.Vector3(); r.rightHand.getWorldPosition(pre)
    rig.apply({ dt: 0.05, thirdPerson: true, actionState: { type: 'wave', t: 0.5, duration: 1.0 } })
    r.avatar.updateMatrixWorld(true)
    const post = new T.Vector3(); r.rightHand.getWorldPosition(post)
    assert.ok(post.z > pre.z + 0.1, `Expected right arm forward on armFlipX=${armFlipX}, got dz=${post.z - pre.z}`)
    // Phone prop scales inversely with 0.01 armature scale
    assert.ok(Math.abs(rig.phoneProp.scale.x - 100) < 1e-2)
    // Landing crouch scales by 1/0.01 = 100 cm/m (peaks mid-decay since sin(landBlend * PI) starts at 0)
    rig.restore()
    const baseY = r.hips.position.y
    rig.apply({ dt: 0.016, thirdPerson: true, justLanded: true })
    rig.restore()
    rig.apply({ dt: 0.06, thirdPerson: true, justLanded: false })
    const drop = baseY - r.hips.position.y
    assert.ok(drop > 5 && drop < 15, `Expected ~10-14 cm crouch drop, got ${drop}`)
    // hasRunClip:true avoids double-swinging thighs during mocap sprint
    rig.restore()
    const baseThighQ = r.thighL.quaternion.clone()
    rig.apply({ dt: 0.4, thirdPerson: true, speed: 3.7, stride: 1, phase: Math.PI / 2, running: true, hasRunClip: true })
    assert.ok(r.thighL.quaternion.angleTo(baseThighQ) < 1e-5, 'Expected thighs untouched when hasRunClip=true')
    assert.ok(r.spine02.rotation.x > 0.01, 'Expected subtle forward torso lean when hasRunClip=true')
    rig.dispose()
  }
})

test('projectToRoadGraph and pickApproachSpawn return connected campus road points', () => {
  const p = projectToRoadGraph(7, 24)
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z))
  const spawn = pickApproachSpawn(p.x, p.z, 7, 24, 26, 52)
  const d = Math.hypot(spawn[0] - p.x, spawn[1] - p.z)
  assert.ok(d >= 14, `Expected approach spawn away from pickup, got d=${d}`)
  const route = computeGpsRoute(spawn, [p.x, p.z])
  assert.ok(route.points.length >= 2 && route.distance > 10)
})

test('Robotaxi autonomous ride-hail lifecycle: approach, right-door pickup, passenger ride, skip, and right-side exit', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(64, 16 / 9, 0.08, 1000)
  const terrain = { scene, groundAt: () => 0, walk: () => 0, indoors: () => false }
  const events = []
  const veh = createWalkVehicles({ terrain, camera, compact: true, onTaxiEvent: ev => events.push(ev) })
  const player = new T.Vector3(7, 0, 24)
  const snap = veh.hailRobotaxi({ name: 'C2公寓', x: 123, z: -131 }, player, 0)
  assert.ok(snap && snap.phase === 'approaching')
  const rt = veh.vehicles.find(v => v.id === snap.vehicleId)
  const startDist = snap.remainingDist
  assert.ok(startDist > 10)
  // Step until Robotaxi arrives at pickup
  for (let i = 0; i < 600 && veh.taxiRide?.phase === 'approaching'; i++) {
    veh.update(0.05, i * 50, player, new Set(), false)
  }
  assert.equal(veh.taxiRide?.phase, 'arrived_pickup')
  assert.ok(rt.targetPassengerDoorAngle > 0.8, 'Right passenger door should open on arrival')
  // Board front-right passenger seat (副驾)
  const rightEye = rt.getDriverEyePose('passenger')
  const leftEye = rt.getDriverEyePose('driver')
  assert.ok(Math.hypot(rightEye.x - leftEye.x, rightEye.z - leftEye.z) > 0.65)
  veh.enterVehicleDirect(rt, 'passenger')
  assert.equal(veh.activeSeat, 'passenger')
  const trip = veh.startTaxiTrip()
  assert.equal(trip.phase, 'riding')
  const rideStart = { x: player.x, z: player.z }
  for (let i = 0; i < 25; i++) veh.update(0.05, 5000 + i * 50, player, new Set(), false)
  assert.ok(Math.hypot(player.x - rideStart.x, player.z - rideStart.z) > 0.5, 'Car & passenger should move autonomously')
  // Skip near destination and complete final pull-up
  assert.equal(veh.skipTaxiTrip(player), true)
  for (let i = 0; i < 160 && veh.taxiRide?.phase === 'riding'; i++) {
    veh.update(0.05, 8000 + i * 50, player, new Set(), false)
  }
  assert.equal(veh.taxiRide?.phase, 'arrived_dest')
  assert.ok(events.includes('approaching') && events.includes('arrived_pickup') && events.includes('riding') && events.includes('arrived_dest'))
  // Exit prefers right passenger side (+cos(yaw), -sin(yaw))
  const out = veh.exit(player)
  assert.equal(out.seat, 'passenger')
  assert.equal(veh.activeSeat, 'driver')
  const relRight = (out.x - rt.x) * Math.cos(rt.yaw) - (out.z - rt.z) * Math.sin(rt.yaw)
  assert.ok(relRight > 0.5, `Expected exit on right curbside (+X car local), got ${relRight}`)
  veh.dispose()
})

test('3P phone hold tucks hand inward, curls 54-joint fingers, supinates 24-joint wrist, and mounts phone flush in palm', () => {
  for (const hasFingers of [true, false]) {
    const avatar = new T.Group()
    const arm = new T.Group(); arm.name = 'Armature'; arm.scale.setScalar(0.01)
    const hips = new T.Object3D(); hips.name = 'Hips'; hips.position.set(0, 96, 0)
    const spine = new T.Object3D(); spine.name = 'Spine02'; spine.position.set(0, 14, 0)
    const chest = new T.Object3D(); chest.name = 'Spine'; chest.position.set(0, 26, 0)
    const neck = new T.Object3D(); neck.name = 'neck'; neck.position.set(0, 10, 0)
    const head = new T.Object3D(); head.name = 'Head'; head.position.set(0, 12, 0)
    const ua = new T.Object3D(); ua.name = 'RightArm'; ua.position.set(-18, 0, 0)
    const fa = new T.Object3D(); fa.name = 'RightForeArm'; fa.position.set(0, 26, 0)
    const hd = new T.Object3D(); hd.name = 'RightHand'; hd.position.set(0, 24, 0)
    const fingers = []
    if (hasFingers) {
      // 54-joint walker.glb style (palm local -Z)
      ua.rotation.set(Math.PI, 0, 0)
      for (const d of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
        for (const s of [1, 2, 3]) {
          const fb = new T.Object3D(); fb.name = `RightHand${d}${s}`
          hd.add(fb); fingers.push(fb)
        }
      }
    } else {
      // 24-joint hiker/older style (palm local -X)
      ua.rotation.set(0, 0, Math.PI)
    }
    ua.add(fa); fa.add(hd); chest.add(neck, ua); neck.add(head)
    spine.add(chest); hips.add(spine); arm.add(hips); avatar.add(arm)

    const rig = createPlayerPoseRig(avatar)
    for (let i = 0; i < 20; i++) {
      rig.restore()
      rig.apply({ dt: 0.05, thirdPerson: true, phoneOpen: true })
    }
    avatar.updateMatrixWorld(true)
    const hp = new T.Vector3(); hd.getWorldPosition(hp)
    const headP = new T.Vector3(); head.getWorldPosition(headP)
    const pw = new T.Vector3(); rig.phoneProp.getWorldPosition(pw)
    const pwq = new T.Quaternion(); rig.phoneProp.getWorldQuaternion(pwq)
    const screenN = new T.Vector3(0, 0, 1).applyQuaternion(pwq)
    const toEye = headP.clone().add(new T.Vector3(0, -0.14, 0.08)).sub(pw).normalize()
    const palmLocal = hasFingers ? new T.Vector3(0, 0, -1) : new T.Vector3(-1, 0, 0)
    const handWQ = new T.Quaternion(); hd.getWorldQuaternion(handWQ)
    const palmWorld = palmLocal.applyQuaternion(handWQ).normalize()

    assert.ok(rig.phoneProp.visible)
    assert.ok(Math.abs(hp.x) < 0.28 && pw.z > 0.24, `Expected forward chest-center phone on hasFingers=${hasFingers}, got hand=${hp.toArray()} phone=${pw.toArray()}`)
    assert.ok(screenN.dot(palmWorld) > 0.96, `Expected phone screen flush with palm normal on hasFingers=${hasFingers}, got dot=${screenN.dot(palmWorld)}`)
    assert.ok(palmWorld.dot(toEye) > 0.45, `Expected palm facing eyes (positive, not pronated) on hasFingers=${hasFingers}, got dot=${palmWorld.dot(toEye)}`)
    if (hasFingers) {
      const nonThumb = fingers.filter(f => !f.name.includes('Thumb'))
      const thumbs = fingers.filter(f => f.name.includes('Thumb'))
      assert.ok(nonThumb.every(f => Math.abs(f.rotation.z) > 0.015), 'Expected 12 right-hand non-thumb fingers curled around phone')
      assert.ok(thumbs.every(f => Math.abs(f.rotation.z) < 1e-6), 'Expected thumb relaxed alongside bezel')
      rig.restore()
      assert.ok(fingers.every(f => Math.abs(f.rotation.z) < 1e-6), 'Expected restore() to reset all finger quaternions')
    }
    rig.dispose()
  }
})

test('1P phone arm drops offscreen and hides cleanly once pull-up completes', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(64, 16 / 9, 0.08, 1000)
  const arm = createFirstPersonPhoneArm(camera, scene)
  const armRoot = camera.getObjectByName('FirstPersonPhoneArm')
  assert.equal(armRoot.visible, false)
  for (let i = 0; i < 6; i++) arm.update(0.05, true)
  assert.ok(arm.progress > 0.5 && arm.progress < 0.95 && armRoot.visible)
  for (let i = 0; i < 30; i++) arm.update(0.05, true)
  assert.equal(arm.progress, 1)
  assert.equal(armRoot.visible, false)
  arm.dispose()
})

test('shuttle raises seated driver onto deck and includes a rotating steering wheel', () => {
  assert.ok(VEHICLE_SPECS.shuttle.seatPos[1] >= 0, `Expected shuttle seatPos.y >= 0, got ${VEHICLE_SPECS.shuttle.seatPos[1]}`)
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const terrain = { scene, groundAt: () => 0, walk: () => 0, indoors: () => false }
  const veh = createWalkVehicles({ terrain, camera, compact: true })
  const shuttle = veh.vehicles.find(v => v.type === 'shuttle')
  assert.ok(shuttle?.model?.steerWheelPivot, 'Expected shuttle to expose steerWheelPivot')
  const player = new T.Vector3(shuttle.x, 0, shuttle.z)
  veh.enterVehicleDirect(shuttle, 'driver')
  for (let i = 0; i < 12; i++) veh.update(0.05, i * 50, player, new Set(['KeyW', 'KeyA']), false)
  assert.ok(Math.abs(shuttle.model.steerWheelPivot.rotation.z) > 0.1, 'Expected shuttle steering wheel to rotate when turning')
  veh.dispose()
})

test('Robotaxi autopilot stops before a pedestrian in its path', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const terrain = { scene, groundAt: () => 0, walk: () => 0, indoors: () => false }
  const peds = []
  const veh = createWalkVehicles({ terrain, camera, compact: true, getPedestrians: () => peds })
  const player = new T.Vector3(7, 0, 24)
  const snap = veh.hailRobotaxi({ name: 'C2公寓', x: 123, z: -131 }, player, 0)
  const rt = veh.vehicles.find(v => v.id === snap.vehicleId)
  // Place pedestrian directly 3.2 m ahead of the Robotaxi along its forward vector.
  const fx = -Math.sin(rt.yaw), fz = -Math.cos(rt.yaw)
  peds.push({ x: rt.x + fx * 3.2, y: rt.y, z: rt.z + fz * 3.2, r: 0.42 })
  for (let i = 0; i < 40; i++) veh.update(0.05, i * 50, player, new Set(), false)
  assert.equal(rt.speed, 0, `Expected Robotaxi to stop for pedestrian, got speed=${rt.speed}`)
  assert.equal(rt.braking, true)
  const distToPed = Math.hypot(rt.x - peds[0].x, rt.z - peds[0].z)
  assert.ok(distToPed > 2.2, `Expected Robotaxi to stay clear of pedestrian, got dist=${distToPed}`)
  veh.dispose()
})

test('walk-collision raycastCamera clips on community/vehicle boxes and raycasts large low hedges', () => {
  const comm = new T.Group()
  // Compact obstacle box (like SecurityKiosk)
  const kiosk = new T.Mesh(new T.BoxGeometry(2, 2.2, 2), new T.MeshBasicMaterial())
  kiosk.position.set(0, 1.1, -3)
  // Large low hedge mesh (>7 m span, <4.5 m tall) spanning x=[-6, 6], z=[-0.5, 0.5]
  const hedge = new T.Mesh(new T.BoxGeometry(12, 0.9, 1.0), new T.MeshBasicMaterial())
  hedge.position.set(0, 0.45, 3)
  comm.add(kiosk, hedge)

  const collider = createWalkCollider({ getRoots: () => ({ community: comm }) })
  collider.refresh(true)
  const st = collider.stats()
  assert.equal(st.community, 1)
  assert.equal(st.communityRay, 1)

  // Camera ray clipped by compact community box at z=-2
  const dComm = collider.raycastCamera(new T.Vector3(0, 1.2, 0), new T.Vector3(0, 1.2, -6), 0.28)
  assert.ok(dComm < 2.1, `Expected camera clipped before kiosk box, got ${dComm}`)

  // Camera ray clipped by extra vehicle Box3 at z=+4
  const carBox = new T.Box3(new T.Vector3(-1, 0.15, 2.5), new T.Vector3(1, 1.75, 5.5))
  const dVeh = collider.raycastCamera(new T.Vector3(0, 1.2, 0), new T.Vector3(0, 1.2, 8), 0.28, [carBox])
  assert.ok(dVeh < 2.6, `Expected camera clipped before extra vehicle box, got ${dVeh}`)

  // Large low hedge blocks direct crossing via triangle raycast, leaves open space clear
  assert.equal(collider.isSolidBlocked(0, 2.1, 0, 2.6, 0, 0.34, 'community'), true)
  assert.equal(collider.isSolidBlocked(0, 1.2, 0, 1.7, 0, 0.34, 'community'), false)
  assert.equal(collider.isSolidBlocked(8, 2.1, 8, 2.8, 0, 0.34, 'community'), false)
})
