import * as T from 'three'
import { avenues, atRoad } from '../maps/zgca/model/src/streetGrid.js'
import { hit } from '../maps/zgca/model/src/walking.js'
import { computeGpsRoute, projectToRoadGraph, pickApproachSpawn } from './walk-map.js'

export const VEHICLE_SPECS = {
  bike: {
    label: '共享单车',
    maxSpeed: 6.8, reverseSpeed: 1.8, accel: 5.0, brake: 9.2, drag: 2.1,
    wheelBase: 1.06, halfW: 0.34, halfL: 0.88, steerMax: 0.56,
    seatPos: [0, 0.07, 0.20], eyePos: [0, 1.56, 0.04],
  },
  shuttle: {
    label: '校园观光车',
    maxSpeed: 9.2, reverseSpeed: 3.4, accel: 4.5, brake: 9.2, drag: 1.6,
    wheelBase: 2.35, halfW: 0.82, halfL: 1.9, steerMax: 0.52,
    seatPos: [-0.36, 0.04, 0.12], eyePos: [-0.36, 1.56, 0.08],
  },
  robotaxi: {
    label: '智行无人车',
    maxSpeed: 14.5, reverseSpeed: 4.8, accel: 6.8, brake: 12.8, drag: 1.35,
    wheelBase: 2.68, halfW: 0.92, halfL: 2.24, steerMax: 0.5,
    seatPos: [-0.36, -0.34, 0.14], eyePos: [-0.36, 1.2, 0.06],
    passengerSeatPos: [0.36, -0.34, 0.14], passengerEyePos: [0.36, 1.2, 0.06],
  },
  car: {
    label: '保时捷 911 GT3',
    maxSpeed: 24.5, reverseSpeed: 6.5, accel: 10.5, brake: 16.5, drag: 1.15,
    wheelBase: 2.46, halfW: 0.94, halfL: 2.26, steerMax: 0.48,
    seatPos: [-0.36, -0.34, 0.14], eyePos: [-0.36, 1.12, 0.12],
  },
}

const CAR_COLORS = [0x1c3d4f, 0xdbe2e9, 0x1e6b62, 0x8d2f2b, 0x2a313b, 0xcbd5e1, 0x3b4d6b]
const BIKE_COLORS = [0x10b981, 0xf59e0b, 0x0ea5e9]
const clamp = T.MathUtils.clamp
const damp = T.MathUtils.damp

// Soft grounded contact shadow shared under every vehicle
let shadowTex = null
function makeVehicleShadow(width, length) {
  if (!shadowTex && typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = 64; c.height = 128
    const ctx = c.getContext('2d')
    const g = ctx.createRadialGradient(32, 64, 6, 32, 64, 58)
    g.addColorStop(0, 'rgba(0,0,0,0.62)')
    g.addColorStop(0.55, 'rgba(0,0,0,0.34)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 128)
    shadowTex = new T.CanvasTexture(c)
  }
  const mat = new T.MeshBasicMaterial({
    map: shadowTex, color: shadowTex ? 0xffffff : 0x000000,
    transparent: true, opacity: shadowTex ? 0.9 : 0.4, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  })
  const m = new T.Mesh(new T.PlaneGeometry(width, length).rotateX(-Math.PI / 2), mat)
  m.position.y = 0.025
  return m
}

function makePlateTexture(text = '京A·ZG888', bg = '#bae6fd', fg = '#082f49') {
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = 320; c.height = 96
  const ctx = c.getContext('2d')
  const g = ctx.createLinearGradient(0, 0, 0, 96)
  g.addColorStop(0, '#f8fafc')
  g.addColorStop(1, bg)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 320, 96)
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 6
  ctx.strokeRect(5, 5, 310, 86)
  ctx.fillStyle = fg
  ctx.font = '900 44px system-ui, "PingFang SC", sans-serif'
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.fillText(text, 160, 50)
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function makeWheel(radius, width, rimColor = 0xbec5cc, caliper = false) {
  const pivot = new T.Group()
  const tyre = new T.Mesh(
    new T.CylinderGeometry(radius, radius, width, 20).rotateZ(Math.PI / 2),
    new T.MeshStandardMaterial({ color: 0x181b20, roughness: 0.88, metalness: 0.06 }),
  )
  const rim = new T.Mesh(
    new T.CylinderGeometry(radius * 0.64, radius * 0.64, width + 0.015, 16).rotateZ(Math.PI / 2),
    new T.MeshStandardMaterial({ color: 0x20262e, roughness: 0.4, metalness: 0.72 }),
  )
  const hub = new T.Mesh(
    new T.CylinderGeometry(radius * 0.22, radius * 0.22, width + 0.032, 12).rotateZ(Math.PI / 2),
    new T.MeshStandardMaterial({ color: rimColor, roughness: 0.22, metalness: 0.92 }),
  )
  const spokeMat = new T.MeshStandardMaterial({ color: rimColor, roughness: 0.24, metalness: 0.9 })
  pivot.add(tyre, rim, hub)
  for (let i = 0; i < 5; i++) {
    const sp = new T.Mesh(new T.BoxGeometry(width + 0.025, radius * 0.6, radius * 0.11), spokeMat)
    const a = (i * Math.PI * 2) / 5
    sp.position.set(0, Math.sin(a) * radius * 0.34, Math.cos(a) * radius * 0.34)
    sp.rotation.x = -a + Math.PI / 2
    pivot.add(sp)
  }
  if (caliper) {
    const cal = new T.Mesh(
      new T.BoxGeometry(width * 0.72, radius * 0.34, radius * 0.24),
      new T.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.4 }),
    )
    cal.position.set(0, radius * 0.12, -radius * 0.38)
    pivot.add(cal)
  }
  return pivot
}

function makeBikeWheel(radius = 0.34) {
  const pivot = new T.Group()
  const tyre = new T.Mesh(
    new T.TorusGeometry(radius - 0.024, 0.026, 8, 28).rotateY(Math.PI / 2),
    new T.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.88, metalness: 0.06 }),
  )
  const rim = new T.Mesh(
    new T.TorusGeometry(radius - 0.048, 0.012, 6, 24).rotateY(Math.PI / 2),
    new T.MeshStandardMaterial({ color: 0xd0d7de, roughness: 0.25, metalness: 0.88 }),
  )
  const hub = new T.Mesh(
    new T.CylinderGeometry(0.026, 0.026, 0.08, 10).rotateZ(Math.PI / 2),
    new T.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.3, metalness: 0.85 }),
  )
  const spokeMat = new T.MeshStandardMaterial({ color: 0xc9d1d9, roughness: 0.28, metalness: 0.9 })
  pivot.add(tyre, rim, hub)
  for (let i = 0; i < 8; i++) {
    const sp = new T.Mesh(new T.CylinderGeometry(0.003, 0.003, (radius - 0.05) * 2, 4), spokeMat)
    sp.rotation.x = (i * Math.PI) / 8
    pivot.add(sp)
  }
  return pivot
}

function buildBikeModel(colorHex) {
  const root = new T.Group()
  root.add(makeVehicleShadow(0.75, 1.95))
  const frameMat = new T.MeshStandardMaterial({ color: colorHex, roughness: 0.32, metalness: 0.65 })
  const darkMat = new T.MeshStandardMaterial({ color: 0x1e2329, roughness: 0.72, metalness: 0.35 })
  const chromeMat = new T.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.2, metalness: 0.9 })
  const rearWheel = makeBikeWheel(0.34)
  rearWheel.position.set(0, 0.34, 0.53)
  root.add(rearWheel)

  const steerPivot = new T.Group()
  steerPivot.position.set(0, 0.66, -0.44)
  const frontWheel = makeBikeWheel(0.34)
  frontWheel.position.set(0, -0.32, -0.1)
  const fork = new T.Mesh(new T.CylinderGeometry(0.018, 0.018, 0.42, 6), frameMat)
  fork.position.set(0, -0.12, -0.05); fork.rotation.x = 0.24
  const stem = new T.Mesh(new T.CylinderGeometry(0.016, 0.016, 0.36, 6), chromeMat)
  stem.position.set(0, 0.18, 0.04)
  const bar = new T.Mesh(new T.CylinderGeometry(0.015, 0.015, 0.56, 8).rotateZ(Math.PI / 2), darkMat)
  bar.position.set(0, 0.34, 0.06)
  const basket = new T.Mesh(new T.BoxGeometry(0.28, 0.16, 0.2), darkMat)
  basket.position.set(0, 0.14, -0.18)
  const headLamp = new T.Mesh(new T.BoxGeometry(0.06, 0.045, 0.04), new T.MeshStandardMaterial({ color: 0xfff8dc, emissive: 0xffe4a0, emissiveIntensity: 0 }))
  headLamp.position.set(0, 0.09, -0.28)
  steerPivot.add(frontWheel, fork, stem, bar, basket, headLamp)
  root.add(steerPivot)

  const topTube = new T.Mesh(new T.CylinderGeometry(0.022, 0.022, 0.68, 6).rotateX(Math.PI / 2), frameMat)
  topTube.position.set(0, 0.72, -0.08)
  const downTube = new T.Mesh(new T.CylinderGeometry(0.026, 0.026, 0.72, 6), frameMat)
  downTube.position.set(0, 0.52, -0.12); downTube.rotation.x = -0.82
  const seatTube = new T.Mesh(new T.CylinderGeometry(0.022, 0.022, 0.58, 6), frameMat)
  seatTube.position.set(0, 0.62, 0.2); seatTube.rotation.x = 0.2
  const rearStay = new T.Mesh(new T.BoxGeometry(0.11, 0.03, 0.48), frameMat)
  rearStay.position.set(0, 0.4, 0.36)
  const saddle = new T.Mesh(new T.BoxGeometry(0.16, 0.055, 0.25), darkMat)
  saddle.position.set(0, 0.91, 0.22)
  const saddleNose = new T.Mesh(new T.BoxGeometry(0.08, 0.045, 0.12), darkMat)
  saddleNose.position.set(0, 0.915, 0.08)
  const tailLamp = new T.Mesh(new T.BoxGeometry(0.06, 0.04, 0.03), new T.MeshStandardMaterial({ color: 0x8b1e1e, emissive: 0xff2a2a, emissiveIntensity: 0.25 }))
  tailLamp.position.set(0, 0.68, 0.58)
  const rearFender = new T.Mesh(new T.TorusGeometry(0.365, 0.022, 6, 16, Math.PI * 0.72).rotateY(Math.PI / 2), darkMat)
  rearFender.position.set(0, 0.34, 0.53); rearFender.rotation.x = -0.35
  // Handlebar rubber grips + brake levers at exact ±0.25 width
  for (const sx of [-0.245, 0.245]) {
    const grip = new T.Mesh(new T.CylinderGeometry(0.021, 0.021, 0.12, 8).rotateZ(Math.PI / 2), darkMat)
    grip.position.set(sx, 0.34, 0.06)
    const lever = new T.Mesh(new T.BoxGeometry(0.09, 0.012, 0.018), chromeMat)
    lever.position.set(sx * 0.78, 0.325, 0.02)
    steerPivot.add(grip, lever)
  }
  // Bottom bracket, chainring, rotating crank arms (0.165 m) and counter-rotating level pedals
  const bbShell = new T.Mesh(new T.CylinderGeometry(0.036, 0.036, 0.12, 10).rotateZ(Math.PI / 2), darkMat)
  bbShell.position.set(0, 0.31, 0.08)
  const crankPivot = new T.Group()
  crankPivot.position.set(0, 0.31, 0.08)
  const chainring = new T.Mesh(new T.CylinderGeometry(0.105, 0.105, 0.012, 18).rotateZ(Math.PI / 2), chromeMat)
  chainring.position.set(-0.078, 0, 0)
  const armL = new T.Mesh(new T.BoxGeometry(0.016, 0.03, 0.18), chromeMat)
  armL.position.set(0.105, 0, -0.0825)
  const armR = new T.Mesh(new T.BoxGeometry(0.016, 0.03, 0.18), chromeMat)
  armR.position.set(-0.105, 0, 0.0825)
  const bikeL = new T.Group()
  bikeL.position.set(0.155, 0, -0.165)
  const pedalL = new T.Mesh(new T.BoxGeometry(0.09, 0.022, 0.078), darkMat)
  bikeL.add(pedalL)
  const bikeR = new T.Group()
  bikeR.position.set(-0.155, 0, 0.165)
  const pedalR = new T.Mesh(new T.BoxGeometry(0.09, 0.022, 0.078), darkMat)
  bikeR.add(pedalR)
  crankPivot.add(chainring, armL, armR, bikeL, bikeR)
  // Upper seatstays connecting seat tube to rear axle
  for (const sx of [-0.06, 0.06]) {
    const stay = new T.Mesh(new T.CylinderGeometry(0.01, 0.01, 0.49, 6), frameMat)
    stay.position.set(sx, 0.56, 0.39); stay.rotation.x = -0.68
    root.add(stay)
  }
  root.add(topTube, downTube, seatTube, rearStay, saddle, saddleNose, tailLamp, rearFender, bbShell, crankPivot)
  return { root, wheels: [frontWheel, rearWheel], steerPivots: [steerPivot], headMats: [headLamp.material], tailMats: [tailLamp.material], wheelRadius: 0.34, lidar: null, crankPivot, pedalL: bikeL, pedalR: bikeR }
}

function buildShuttleModel() {
  const root = new T.Group()
  root.add(makeVehicleShadow(2.25, 4.4))
  const whiteMat = new T.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.28, metalness: 0.22 })
  const accentMat = new T.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.34, metalness: 0.32 })
  const darkMat = new T.MeshStandardMaterial({ color: 0x1e2530, roughness: 0.78 })
  const glassMat = new T.MeshStandardMaterial({ color: 0x142230, roughness: 0.1, metalness: 0.72, transparent: true, opacity: 0.18 })

  const chassis = new T.Mesh(new T.BoxGeometry(1.56, 0.28, 3.65), darkMat)
  chassis.position.set(0, 0.38, 0)
  const nose = new T.Mesh(new T.BoxGeometry(1.56, 0.64, 0.88), whiteMat)
  nose.position.set(0, 0.72, -1.32)
  const bumper = new T.Mesh(new T.BoxGeometry(1.62, 0.16, 0.22), darkMat)
  bumper.position.set(0, 0.44, -1.78)
  const stripe = new T.Mesh(new T.BoxGeometry(1.6, 0.14, 3.64), accentMat)
  stripe.position.set(0, 0.56, 0)
  const rear = new T.Mesh(new T.BoxGeometry(1.56, 0.54, 0.64), whiteMat)
  rear.position.set(0, 0.68, 1.52)
  const roof = new T.Mesh(new T.BoxGeometry(1.62, 0.12, 3.16), whiteMat)
  roof.position.set(0, 2.02, 0.14)
  const banner = new T.Mesh(new T.BoxGeometry(1.32, 0.16, 0.1), accentMat)
  banner.position.set(0, 2.1, -1.38)
  const windshield = new T.Mesh(new T.BoxGeometry(1.44, 0.88, 0.06), glassMat)
  windshield.position.set(0, 1.48, -1.24); windshield.rotation.x = 0.16
  root.add(chassis, nose, bumper, stripe, rear, roof, banner, windshield)

  for (const sx of [-0.72, 0.72]) {
    for (const sz of [-1.05, 0.15, 1.42]) {
      const post = new T.Mesh(new T.BoxGeometry(0.06, 1.24, 0.06), darkMat)
      post.position.set(sx, 1.42, sz); root.add(post)
    }
  }
  for (const sz of [0.16, 1.05]) {
    const bench = new T.Mesh(new T.BoxGeometry(1.36, 0.14, 0.52), accentMat)
    bench.position.set(0, 0.62, sz)
    const back = new T.Mesh(new T.BoxGeometry(1.36, 0.42, 0.1), accentMat)
    back.position.set(0, 0.88, sz + 0.22)
    root.add(bench, back)
  }

  // Front dash cowl, steering column, and rotating steering wheel so driver hands grip visibly.
  const dashCowl = new T.Mesh(new T.BoxGeometry(1.42, 0.16, 0.24), darkMat)
  dashCowl.position.set(0, 0.94, -0.84)
  const steerCol = new T.Mesh(new T.CylinderGeometry(0.032, 0.036, 0.56, 8), darkMat)
  steerCol.position.set(-0.36, 0.85, -0.62)
  steerCol.rotation.x = Math.atan2(0.32, 0.46)
  const steerWheelPivot = new T.Group()
  steerWheelPivot.position.set(-0.36, 1.08, -0.46)
  steerWheelPivot.rotation.x = -0.52
  const swRim = new T.Mesh(new T.TorusGeometry(0.155, 0.017, 8, 22), darkMat)
  const swHub = new T.Mesh(new T.CylinderGeometry(0.042, 0.044, 0.026, 12).rotateX(Math.PI / 2), accentMat)
  const swSpokeL = new T.Mesh(new T.BoxGeometry(0.12, 0.022, 0.016), darkMat); swSpokeL.position.set(-0.08, 0, 0)
  const swSpokeR = new T.Mesh(new T.BoxGeometry(0.12, 0.022, 0.016), darkMat); swSpokeR.position.set(0.08, 0, 0)
  steerWheelPivot.add(swRim, swHub, swSpokeL, swSpokeR)
  root.add(dashCowl, steerCol, steerWheelPivot)

  // Hinged left-side entry rail / low door for boarding animation
  const driverDoorPivot = new T.Group()
  driverDoorPivot.position.set(-0.78, 0.62, -0.82)
  const doorBar = new T.Mesh(new T.BoxGeometry(0.06, 0.36, 0.78), accentMat)
  doorBar.position.set(0, 0, 0.39)
  driverDoorPivot.add(doorBar)
  root.add(driverDoorPivot)

  const headMats = [], tailMats = []
  for (const sx of [-0.52, 0.52]) {
    const hMat = new T.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0c4, emissiveIntensity: 0.25 })
    const h = new T.Mesh(new T.BoxGeometry(0.24, 0.12, 0.06), hMat)
    h.position.set(sx, 0.78, -1.78); root.add(h); headMats.push(hMat)
    const tMat = new T.MeshStandardMaterial({ color: 0x8f1d1d, emissive: 0xff2a2a, emissiveIntensity: 0.5 })
    const t = new T.Mesh(new T.BoxGeometry(0.28, 0.12, 0.06), tMat)
    t.position.set(sx, 0.74, 1.86); root.add(t); tailMats.push(tMat)
  }

  const wheelRadius = 0.29, wheels = [], steerPivots = []
  for (const [sx, sz, front] of [[-0.74, -1.16, true], [0.74, -1.16, true], [-0.74, 1.18, false], [0.74, 1.18, false]]) {
    const pivot = new T.Group()
    pivot.position.set(sx, wheelRadius, sz)
    const w = makeWheel(wheelRadius, 0.18, 0xd1d5db, false)
    pivot.add(w); root.add(pivot); wheels.push(w)
    if (front) steerPivots.push(pivot)
  }
  return { root, wheels, steerPivots, headMats, tailMats, wheelRadius, lidar: null, driverDoorPivot, steerWheelPivot }
}

function buildCarModel(colorHex, { simple = false, robotaxi = false, suv = false, plateText = '京A·ZGCA1' } = {}) {
  const root = new T.Group()
  root.add(makeVehicleShadow(2.45, suv ? 5.25 : 5.1))
  const bodyMat = new T.MeshStandardMaterial({
    color: robotaxi ? 0xf3f6fa : colorHex, roughness: robotaxi ? 0.2 : 0.22, metalness: robotaxi ? 0.38 : 0.68,
  })
  const darkMat = new T.MeshStandardMaterial({ color: 0x13171d, roughness: 0.76, metalness: 0.2 })
  const trimMat = new T.MeshStandardMaterial({ color: 0x262f3b, roughness: 0.28, metalness: 0.74 })
  const glassMat = new T.MeshStandardMaterial({ color: 0x0b1622, roughness: 0.06, metalness: 0.9, transparent: true, opacity: 0.86 })

  // Lower sculpted body profile extruded along vehicle width (X)
  const roofH = suv ? 1.62 : 1.42
  const profile = new T.Shape()
  profile.moveTo(-2.18, 0.25)
  profile.lineTo(-2.22, 0.58)
  profile.quadraticCurveTo(-2.12, 0.82, -1.68, 0.89)
  profile.lineTo(-0.88, 0.96)
  profile.lineTo(-0.22, roofH)
  profile.lineTo(suv ? 1.48 : 0.84, roofH)
  profile.quadraticCurveTo(suv ? 1.98 : 1.5, roofH - 0.06, 2.08, 0.96)
  profile.lineTo(2.24, 0.86)
  profile.lineTo(2.24, 0.3)
  profile.lineTo(2.05, 0.22)
  profile.lineTo(-2.02, 0.22)
  profile.closePath()
  const bodyGeo = new T.ExtrudeGeometry(profile, {
    depth: 1.72, bevelEnabled: true, bevelThickness: 0.075, bevelSize: 0.055, bevelSegments: 2,
  })
  bodyGeo.translate(0, 0, -0.86)
  bodyGeo.rotateY(-Math.PI / 2)
  root.add(new T.Mesh(bodyGeo, bodyMat))

  // Two-tone gloss black skirt / front splitter / rear diffuser
  const skirt = new T.Mesh(new T.BoxGeometry(1.88, 0.13, 4.18), darkMat)
  skirt.position.set(0, 0.25, 0)
  const frontLip = new T.Mesh(new T.BoxGeometry(1.78, 0.1, 0.22), darkMat)
  frontLip.position.set(0, 0.26, -2.2)
  const rearDiff = new T.Mesh(new T.BoxGeometry(1.76, 0.18, 0.2), darkMat)
  rearDiff.position.set(0, 0.31, 2.2)
  root.add(skirt, frontLip, rearDiff)

  // Distinct sloped dark glass greenhouse proud of bevel so windows gleam clearly
  const winProfile = new T.Shape()
  winProfile.moveTo(-0.9, 0.96)
  winProfile.lineTo(-0.22, roofH + 0.04)
  winProfile.lineTo(suv ? 1.48 : 0.84, roofH + 0.04)
  winProfile.lineTo(suv ? 1.98 : 1.92, 0.98)
  winProfile.closePath()
  const winGeo = new T.ExtrudeGeometry(winProfile, { depth: 1.66, bevelEnabled: false })
  winGeo.translate(0, 0, -0.83)
  winGeo.rotateY(-Math.PI / 2)
  const greenhouse = new T.Mesh(winGeo, glassMat)
  greenhouse.scale.set(1.135, 1.0, 1.01)
  greenhouse.position.y = 0.025
  root.add(greenhouse)

  // Flush sloped rear fastback glass above quadratic bevel curve so dark glass gleams cleanly from chase view
  const rearGlassGeo = new T.PlaneGeometry(1.44, suv ? 0.56 : 0.94)
  const rearGlass = new T.Mesh(rearGlassGeo, new T.MeshStandardMaterial({ color: 0x071019, roughness: 0.04, metalness: 0.96, side: T.DoubleSide }))
  if (suv) {
    rearGlass.position.set(0, 1.34, 2.13)
    rearGlass.rotation.x = -0.35
  } else {
    rearGlass.position.set(0, 1.335, 1.48)
    rearGlass.rotation.x = -1.215
  }
  root.add(rearGlass)

  // Roof cap + B-pillar framing
  const roofCap = new T.Mesh(new T.BoxGeometry(1.5, 0.075, suv ? 1.85 : 1.18), robotaxi ? darkMat : bodyMat)
  roofCap.position.set(0, roofH + 0.068, suv ? 0.6 : 0.32)
  root.add(roofCap)

  // Recessed dark wheel arches
  for (const [sx, sz] of [[-0.86, -1.34], [0.86, -1.34], [-0.86, 1.34], [0.86, 1.34]]) {
    const well = new T.Mesh(new T.CylinderGeometry(0.4, 0.4, 0.28, 16).rotateZ(Math.PI / 2), darkMat)
    well.position.set(sx * 0.94, 0.36, sz)
    root.add(well)
  }

  let lidar = null, lidarRingMat = null
  if (robotaxi) {
    // Autonomous sensor rack + spinning LiDAR turret + cyan ring
    const mount = new T.Mesh(new T.BoxGeometry(0.86, 0.08, 0.72), darkMat)
    mount.position.set(0, roofH + 0.12, 0.26)
    const ringMat = new T.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x22d3ee, emissiveIntensity: 1.9, roughness: 0.2 })
    lidarRingMat = ringMat
    const ring = new T.Mesh(new T.CylinderGeometry(0.18, 0.2, 0.05, 16), ringMat)
    ring.position.set(0, roofH + 0.18, 0.26)
    lidar = new T.Group()
    lidar.position.set(0, roofH + 0.24, 0.26)
    const dome = new T.Mesh(new T.CylinderGeometry(0.12, 0.13, 0.11, 14), trimMat)
    const visor = new T.Mesh(new T.BoxGeometry(0.08, 0.05, 0.26), new T.MeshStandardMaterial({ color: 0x020617, emissive: 0x06b6d4, emissiveIntensity: 0.9 }))
    lidar.add(dome, visor)
    root.add(mount, ring, lidar)
    // Cyan livery accent stripe + rear header indicator strip
    const stripeMat = new T.MeshStandardMaterial({ color: 0x0891b2, roughness: 0.3, metalness: 0.4 })
    const stripe = new T.Mesh(new T.BoxGeometry(1.9, 0.06, 3.6), stripeMat)
    stripe.position.set(0, 0.56, 0)
    const rearStrip = new T.Mesh(
      new T.BoxGeometry(1.18, 0.045, 0.04),
      new T.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x22d3ee, emissiveIntensity: 1.4 }),
    )
    rearStrip.position.set(0, roofH + 0.06, 0.92)
    root.add(stripe, rearStrip)
  }

  if (!simple) {
    for (const sx of [-0.95, 0.95]) {
      const mirror = new T.Mesh(new T.BoxGeometry(0.18, 0.09, 0.14), bodyMat)
      mirror.position.set(sx, 0.94, -0.62)
      root.add(mirror)
    }
    if (!suv) {
      const spoiler = new T.Mesh(new T.BoxGeometry(1.56, 0.055, 0.22), trimMat)
      spoiler.position.set(0, 1.0, 2.13)
      root.add(spoiler)
    }
  }

  // Sharp front DRL lightbar + dual headlamps
  const headMats = [], tailMats = []
  const frontBarMat = new T.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xfff3cf, emissiveIntensity: 0.5 })
  const frontBar = new T.Mesh(new T.BoxGeometry(1.58, 0.055, 0.07), frontBarMat)
  frontBar.position.set(0, 0.69, -2.3)
  root.add(frontBar); headMats.push(frontBarMat)
  for (const sx of [-0.62, 0.62]) {
    const hMat = new T.MeshStandardMaterial({ color: 0xfff8e7, emissive: 0xfff3cf, emissiveIntensity: 0.35 })
    const h = new T.Mesh(new T.BoxGeometry(0.36, 0.09, 0.08), hMat)
    h.position.set(sx, 0.62, -2.29); root.add(h); headMats.push(hMat)
  }
  // Sharp glowing rear LED lightbar + sculpted black fascia + crisp license plate pocket
  const rearFascia = new T.Mesh(new T.BoxGeometry(1.7, 0.22, 0.05), darkMat)
  rearFascia.position.set(0, 0.77, 2.285)
  root.add(rearFascia)
  const brakeBarMat = new T.MeshStandardMaterial({ color: 0xb91c1c, emissive: 0xff2222, emissiveIntensity: 1.05 })
  const brakeBar = new T.Mesh(new T.BoxGeometry(1.62, 0.055, 0.07), brakeBarMat)
  brakeBar.position.set(0, 0.78, 2.31); root.add(brakeBar); tailMats.push(brakeBarMat)
  for (const sx of [-0.64, 0.64]) {
    const pod = new T.Mesh(new T.BoxGeometry(0.32, 0.1, 0.075), brakeBarMat)
    pod.position.set(sx, 0.77, 2.315); root.add(pod)
  }

  const platePocket = new T.Mesh(new T.BoxGeometry(0.62, 0.2, 0.03), darkMat)
  platePocket.position.set(0, 0.48, 2.3)
  root.add(platePocket)
  const plateTex = makePlateTexture(robotaxi ? '京A·AI008' : plateText, robotaxi ? '#67e8f9' : '#7dd3fc')
  const plateMat = plateTex
    ? new T.MeshBasicMaterial({ map: plateTex })
    : new T.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35 })
  const plateRear = new T.Mesh(new T.PlaneGeometry(0.56, 0.165), plateMat)
  plateRear.position.set(0, 0.48, 2.332)
  root.add(plateRear)

  const wheelRadius = suv ? 0.37 : 0.34
  const wheels = [], steerPivots = []
  for (const [sx, sz, front] of [[-0.86, -1.34, true], [0.86, -1.34, true], [-0.86, 1.34, false], [0.86, 1.34, false]]) {
    const pivot = new T.Group()
    pivot.position.set(sx, wheelRadius, sz)
    const w = makeWheel(wheelRadius, 0.24, simple ? 0xa3adb8 : 0xdbe2e9, !simple)
    pivot.add(w); root.add(pivot); wheels.push(w)
    if (front) steerPivots.push(pivot)
  }

  // Hinged left driver & right passenger doors for animated boarding/alighting on procedural cars/robotaxis.
  let driverDoorPivot = null
  let passengerDoorPivot = null
  if (!simple) {
    driverDoorPivot = new T.Group()
    driverDoorPivot.position.set(-0.92, 0.65, -0.78)
    const doorSkin = new T.Mesh(new T.BoxGeometry(0.055, 0.56, 1.02), bodyMat)
    doorSkin.position.set(0, 0, 0.51)
    const doorGlass = new T.Mesh(new T.BoxGeometry(0.032, 0.34, 0.86), glassMat)
    doorGlass.position.set(0.015, 0.42, 0.52)
    const doorHandle = new T.Mesh(new T.BoxGeometry(0.03, 0.045, 0.14), trimMat)
    doorHandle.position.set(-0.032, 0.14, 0.82)
    driverDoorPivot.add(doorSkin, doorGlass, doorHandle)
    root.add(driverDoorPivot)

    passengerDoorPivot = new T.Group()
    passengerDoorPivot.position.set(0.92, 0.65, -0.78)
    const pDoorSkin = new T.Mesh(new T.BoxGeometry(0.055, 0.56, 1.02), bodyMat)
    pDoorSkin.position.set(0, 0, 0.51)
    const pDoorGlass = new T.Mesh(new T.BoxGeometry(0.032, 0.34, 0.86), glassMat)
    pDoorGlass.position.set(-0.015, 0.42, 0.52)
    const pDoorHandle = new T.Mesh(new T.BoxGeometry(0.03, 0.045, 0.14), trimMat)
    pDoorHandle.position.set(0.032, 0.14, 0.82)
    passengerDoorPivot.add(pDoorSkin, pDoorGlass, pDoorHandle)
    root.add(passengerDoorPivot)
  }
  return { root, wheels, steerPivots, headMats, tailMats, wheelRadius, lidar, lidarRingMat, driverDoorPivot, passengerDoorPivot }
}

function buildBusModel() {
  const root = new T.Group()
  root.add(makeVehicleShadow(2.75, 9.4))
  const body = new T.Mesh(new T.BoxGeometry(2.36, 2.55, 8.6), new T.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.18 }))
  body.position.set(0, 1.62, 0)
  const band = new T.Mesh(new T.BoxGeometry(2.4, 0.55, 8.62), new T.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.4 }))
  band.position.set(0, 0.85, 0)
  const win = new T.Mesh(new T.BoxGeometry(2.4, 0.92, 7.6), new T.MeshStandardMaterial({ color: 0x0e1d2a, roughness: 0.1, metalness: 0.7 }))
  win.position.set(0, 1.98, 0)
  root.add(body, band, win)
  const headMats = [], tailMats = []
  for (const sx of [-0.78, 0.78]) {
    const hm = new T.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3cf, emissiveIntensity: 0.3 })
    const h = new T.Mesh(new T.BoxGeometry(0.38, 0.16, 0.08), hm); h.position.set(sx, 0.72, -4.32); root.add(h); headMats.push(hm)
    const tm = new T.MeshStandardMaterial({ color: 0x991b1b, emissive: 0xff2222, emissiveIntensity: 0.7 })
    const t = new T.Mesh(new T.BoxGeometry(0.38, 0.18, 0.08), tm); t.position.set(sx, 0.78, 4.32); root.add(t); tailMats.push(tm)
  }
  const wheelRadius = 0.46, wheels = []
  for (const [sx, sz] of [[-1.12, -2.75], [1.12, -2.75], [-1.12, 2.75], [1.12, 2.75]]) {
    const w = makeWheel(wheelRadius, 0.28, 0x94a3b8, false)
    w.position.set(sx, wheelRadius, sz); root.add(w); wheels.push(w)
  }
  return { root, wheels, steerPivots: [], headMats, tailMats, wheelRadius, lidar: null }
}

function buildStaticCarBoxes() {
  const boxes = []
  for (const run of avenues) {
    const { width, length, id } = run
    const h = width * 0.5
    const lanes = width >= 22 ? 3 : width >= 14 ? 2 : 1
    for (let t = 8, j = 0; t < length - 7; t += 13.2, j++) {
      if ((j + id) % 8 !== 1) continue
      const s = j % 3 === 1 ? 1 : -1
      const [u, v] = atRoad(run, t, s * h * (1 - 0.5 / lanes))
      boxes.push({ x: u, z: v, r: 2.35 })
    }
  }
  return boxes
}

export function createWalkVehicles({ terrain, camera, compact = false, getGatesApi, getCollider, getPedestrians, onDistrictNeeded, onBarrierOpen, onHorn, onTaxiEvent }) {
  const scene = terrain.scene
  const staticCars = buildStaticCarBoxes()
  const group = new T.Group()
  group.name = 'WalkVehicles'
  scene.add(group)

  const headlight = new T.SpotLight(0xfff4d6, 0, 46, 0.46, 0.55, 1.35)
  headlight.target.position.set(0, 0, -12)
  group.add(headlight, headlight.target)

  // Pooled drift tire smoke puffs
  const smokePool = []
  const smokeGeo = new T.SphereGeometry(0.28, 6, 5)
  for (let i = 0; i < (compact ? 10 : 20); i++) {
    const m = new T.Mesh(smokeGeo, new T.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0, depthWrite: false }))
    m.visible = false
    group.add(m)
    smokePool.push({ mesh: m, life: 0, maxLife: 0.65, vx: 0, vy: 0, vz: 0 })
  }
  let smokeIdx = 0

  function emitSmoke(x, y, z) {
    const s = smokePool[smokeIdx++ % smokePool.length]
    s.mesh.position.set(x, y + 0.16, z)
    s.mesh.scale.setScalar(0.6)
    s.mesh.visible = true
    s.life = s.maxLife
    s.vx = (Math.random() - 0.5) * 1.1
    s.vy = 0.6 + Math.random() * 0.5
    s.vz = (Math.random() - 0.5) * 1.1
  }

  const vehicles = []
  let active = null
  let activeSeat = 'driver'
  let taxiRide = null
  let trafficEnabled = true
  const prevGateOpen = new Set()

  const wrapAng = a => {
    let r = a
    while (r > Math.PI) r -= Math.PI * 2
    while (r < -Math.PI) r += Math.PI * 2
    return r
  }
  const pathLength = pts => {
    let d = 0
    for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    return d
  }
  const getTaxiSnapshot = () => {
    if (!taxiRide) return null
    return {
      phase: taxiRide.phase,
      vehicleId: taxiRide.vehicle.id,
      destName: taxiRide.destName,
      destXZ: taxiRide.destXZ,
      pickupXZ: taxiRide.pickupXZ,
      remainingDist: taxiRide.remainingDist,
      speed: Math.abs(taxiRide.vehicle.speed || 0),
      etaSec: Math.max(0, Math.round(taxiRide.remainingDist / Math.max(3.5, Math.abs(taxiRide.vehicle.speed || 0) || 6.5))),
    }
  }

  function safeGround(x, z, prev = 0) {
    const h = terrain.groundAt ? terrain.groundAt(x, z, prev) : (terrain.walk?.(x, z, prev) ?? 0)
    return Number.isFinite(h) ? h : prev
  }

  function hullClear(v, nx, nz, nyaw, ground, gatesApi) {
    const sin = Math.sin(nyaw), cos = Math.cos(nyaw)
    const { halfW, halfL } = v.spec
    const maxStepH = v.type === 'bike' ? 0.22 : 0.11
    const pts = v.type === 'bike'
      ? [[0, -halfL * 0.85], [0, halfL * 0.85]]
      : [
          [-halfW * 0.82, -halfL * 0.88], [halfW * 0.82, -halfL * 0.88],
          [-halfW * 0.88, 0], [halfW * 0.88, 0],
          [-halfW * 0.82, halfL * 0.88], [halfW * 0.82, halfL * 0.88],
        ]
    const commBoxes = getCollider?.()?.getCommunityBoxes?.() || []
    for (const [lx, lz] of pts) {
      const px = nx + lx * cos + lz * sin
      const pz = nz - lx * sin + lz * cos
      const h = terrain.walk(px, pz, ground)
      if (!Number.isFinite(h) || Math.abs(h - ground) > maxStepH) return false
      if (terrain.indoors?.({ x: px, y: ground + 1.0, z: pz })) return false
      if (gatesApi?.isBarrierBlocking?.(px, pz, v.type === 'bike' ? 0.55 : 0.9)) return false
      if (hit(px, pz, ground + 0.95) || hit(px, pz, ground + 0.42)) return false
      for (const box of commBoxes) {
        if (ground + 0.95 >= box.min.y && ground + 0.25 <= box.max.y &&
            px >= box.min.x - 0.25 && px <= box.max.x + 0.25 &&
            pz >= box.min.z - 0.25 && pz <= box.max.z + 0.25) return false
      }
    }
    for (const sc of staticCars) {
      const dx = nx - sc.x, dz = nz - sc.z
      if (dx * dx + dz * dz < (halfL + 0.9) ** 2 && Math.hypot(dx, dz) < sc.r + halfW * 0.7) return false
    }
    for (const other of vehicles) {
      if (other === v || Math.abs(other.y - ground) > 1.8) continue
      const dx = nx - other.x, dz = nz - other.z
      if (Math.hypot(dx, dz) < Math.max(halfW, halfL) * 0.72 + Math.max(other.spec.halfW, other.spec.halfL) * 0.72) return false
    }
    if (trafficEnabled) {
      for (const ai of trafficPool) {
        if (!ai.model.root.visible || Math.abs(ai.y - ground) > 1.8) continue
        const ar = ai.kind === 'bus' ? 2.4 : 1.5
        if (Math.hypot(nx - ai.x, nz - ai.z) < ar + halfW * 0.9) return false
      }
    }
    const peds = getPedestrians?.() || []
    for (let i = 0; i < peds.length; i++) {
      const ped = peds[i]
      if (Math.abs(ped.y - ground) > 1.8) continue
      const dx = ped.x - nx, dz = ped.z - nz
      const lx = dx * cos - dz * sin
      const lz = dx * sin + dz * cos
      if (Math.abs(lx) < halfW + 0.42 && Math.abs(lz) < halfL + 0.42) {
        if (Math.hypot(nx - ped.x, nz - ped.z) < Math.hypot(v.x - ped.x, v.z - ped.z) - 1e-4) return false
      }
    }
    return true
  }

  function isBlockedForPlayer(x, z, feetY, pad = 0.34) {
    for (const v of vehicles) {
      if (v === active || Math.abs(feetY - v.y) > 1.8) continue
      const dx = x - v.x, dz = z - v.z
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw)
      const lx = dx * c - dz * s
      const lz = dx * s + dz * c
      if (Math.abs(lx) < v.spec.halfW + pad && Math.abs(lz) < v.spec.halfL + pad) return true
    }
    if (trafficEnabled) {
      for (const ai of trafficPool) {
        if (!ai.model.root.visible || Math.abs(feetY - ai.y) > 1.8) continue
        const dx = x - ai.x, dz = z - ai.z
        const hw = ai.kind === 'bus' ? 1.2 : 0.94
        const hl = ai.kind === 'bus' ? 4.35 : 2.28
        const c = Math.cos(ai.yaw), s = Math.sin(ai.yaw)
        const lx = dx * c - dz * s
        const lz = dx * s + dz * c
        if (Math.abs(lx) < hw + pad && Math.abs(lz) < hl + pad) return true
      }
    }
    return false
  }

  function getObstacles() {
    const out = vehicles.map(v => ({
      x: v.x, y: v.y, z: v.z, yaw: v.yaw,
      halfW: v.spec.halfW, halfL: v.spec.halfL, speed: v.speed,
      r: Math.max(v.spec.halfW, v.spec.halfL) + 0.3,
    }))
    if (trafficEnabled) {
      for (const ai of trafficPool) {
        if (!ai.model.root.visible) continue
        const halfW = ai.kind === 'bus' ? 1.2 : 0.94
        const halfL = ai.kind === 'bus' ? 4.35 : 2.28
        out.push({ x: ai.x, y: ai.y, z: ai.z, yaw: ai.yaw, halfW, halfL, speed: ai.speed, r: ai.kind === 'bus' ? 4.4 : 2.3 })
      }
    }
    return out
  }

  function getCameraBoxes(excludeVeh = null) {
    const boxes = []
    const pushOBB = (cx, cy, cz, yaw, hw, hl, y0, y1) => {
      const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw))
      const ex = hw * c + hl * s
      const ez = hw * s + hl * c
      boxes.push(new T.Box3(new T.Vector3(cx - ex, cy + y0, cz - ez), new T.Vector3(cx + ex, cy + y1, cz + ez)))
    }
    for (const v of vehicles) {
      if (v === excludeVeh) continue
      const y0 = v.type === 'bike' ? 0.1 : 0.15
      const y1 = v.type === 'bike' ? 1.2 : 1.75
      pushOBB(v.x, v.y, v.z, v.yaw, v.spec.halfW, v.spec.halfL, y0, y1)
    }
    if (trafficEnabled) {
      for (const ai of trafficPool) {
        if (!ai.model.root.visible) continue
        if (Math.hypot(ai.x - camera.position.x, ai.z - camera.position.z) > 30) continue
        const isBus = ai.kind === 'bus'
        pushOBB(ai.x, ai.y, ai.z, ai.yaw, isBus ? 1.2 : 0.94, isBus ? 4.35 : 2.28, isBus ? 0.2 : 0.15, isBus ? 2.8 : 1.75)
      }
    }
    return boxes
  }

  function addVehicle(type, x, z, yaw, colorHex) {
    const spec = VEHICLE_SPECS[type]
    const model = type === 'bike'
      ? buildBikeModel(colorHex)
      : type === 'shuttle'
        ? buildShuttleModel()
        : type === 'robotaxi'
          ? buildCarModel(0xf3f6fa, { robotaxi: true })
          : buildCarModel(colorHex, { plateText: `京A·ZG${vehicles.length}8` })
    const y = safeGround(x, z, 0)
    const v = {
      id: `${type}-${vehicles.length}`, type, spec, x, y, z, yaw,
      speed: 0, vx: 0, vz: 0, steerAngle: 0, wheelSpin: 0, pedalPhase: 0,
      roll: 0, pitch: 0, braking: false, drifting: false,
      doorAngle: 0, targetDoorAngle: 0,
      passengerDoorAngle: 0, targetPassengerDoorAngle: 0,
      seat: 'driver',
      paintColor: type === 'robotaxi' ? 0xf3f6fa : colorHex,
      modelKey: null, glbLoaded: false, model,
      getRiderTransform(seat = v.seat) {
        const usePass = seat === 'passenger' && v.spec.passengerSeatPos
        const [sx, sy, sz] = usePass ? v.spec.passengerSeatPos : v.spec.seatPos
        const sin = Math.sin(v.yaw), cos = Math.cos(v.yaw)
        return {
          x: v.x + sx * cos + sz * sin, y: v.y + sy, z: v.z - sx * sin + sz * cos,
          yaw: v.yaw, roll: type === 'bike' ? v.roll : 0, pitch: v.pitch * 0.35,
          steerAngle: v.steerAngle, pedalPhase: v.pedalPhase,
        }
      },
      getDriverEyePose(seat = v.seat) {
        const usePass = seat === 'passenger' && v.spec.passengerEyePos
        const [ex, ey, ez] = usePass ? v.spec.passengerEyePos : v.spec.eyePos
        const sin = Math.sin(v.yaw), cos = Math.cos(v.yaw)
        return { x: v.x + ex * cos + ez * sin, y: v.y + ey, z: v.z - ex * sin + ez * cos }
      },
    }
    model.root.position.set(x, y, z)
    model.root.rotation.order = 'YXZ'
    model.root.rotation.y = yaw
    group.add(model.root)
    vehicles.push(v)
    return v
  }

  // Reuse real Draco-compressed GLB exteriors (911.glb & ferrari.glb) from the drive game engine.
  let driveKitPromise = null
  let disposed = false
  function upgradeCarToRealGlb(v, carKey, paintColor, customLabel, maxSpeed) {
    v.modelKey = carKey
    v.paintColor = paintColor
    v.spec = {
      ...v.spec,
      label: customLabel,
      maxSpeed: maxSpeed ?? v.spec.maxSpeed,
    }
    if (typeof window === 'undefined') return
    if (!driveKitPromise) {
      driveKitPromise = Promise.all([
        import('../games/engines/drive/car.js'),
        import('../games/engines/drive/cars.js'),
      ]).catch(err => { console.warn('Real car GLB loader unavailable', err); return null })
    }
    driveKitPromise.then(mods => {
      if (!mods || disposed) return
      const [{ buildExteriorKit }, { CARS }] = mods
      const base = CARS[carKey]
      if (!base) return
      const clonedSpec = {
        ...base,
        visual: { ...base.visual, color: paintColor, model: { ...base.visual.model } },
      }
      buildExteriorKit(clonedSpec, kit => {
        if (disposed || !kit?.wrap) return
        const root = v.model.root
        const W = clonedSpec.wheels
        const shadow = root.children[0]
        const glbRoot = new T.Group()
        glbRoot.name = `RealCar_${carKey}`
        glbRoot.userData.sharedGlb = true
        // Shift kit so tire bottoms touch y = 0 in campus world coordinates
        const wheelY = W.radius
        const yLift = wheelY - kit.staticWheelY
        kit.wrap.traverse(o => {
          if (!o.isMesh || !o.material) return
          if (o.material.name === clonedSpec.visual.model.paint) {
            const mat = o.material.clone()
            mat.color.set(paintColor)
            mat.userData = { ...(mat.userData || {}), ownedByWalk: true }
            o.material = mat
          }
        })
        kit.wrap.position.y += yLift
        glbRoot.add(kit.wrap)

        const corners = [
          [-W.htF, wheelY, W.fz, true],
          [W.htF, wheelY, W.fz, true],
          [-W.htR, wheelY, W.rz, false],
          [W.htR, wheelY, W.rz, false],
        ]
        const newWheels = []
        const newSteer = []
        kit.wheels.forEach((wg, i) => {
          if (!wg) return
          const [cx, cy, cz, isFront] = corners[i]
          const pivot = new T.Group()
          pivot.position.set(kit.wheelXFix?.[i] ?? cx, cy, cz)
          pivot.add(wg)
          glbRoot.add(pivot)
          newWheels.push(wg.userData?.spin || wg)
          if (isFront) newSteer.push(pivot)
        })

        // Add subtle driver door sill welcome glow for GLB boarding animation (no fake boxy door slab)
        const welcomeGlow = new T.Mesh(
          new T.PlaneGeometry(0.95, 0.55).rotateX(-Math.PI / 2),
          new T.MeshBasicMaterial({ color: 0xfff0c4, transparent: true, opacity: 0, depthWrite: false }),
        )
        welcomeGlow.userData.ownedByWalk = true
        welcomeGlow.position.set(-1.25, 0.035, -0.05)
        glbRoot.add(welcomeGlow)

        // Hide temporary procedural body meshes, keeping the grounded contact shadow
        for (const child of [...root.children]) {
          if (child !== shadow) child.visible = false
        }
        root.add(glbRoot)
        v.model.wheels = newWheels
        v.model.steerPivots = newSteer
        v.model.wheelRadius = W.radius
        v.model.headMats = kit.headlightMat ? [kit.headlightMat] : []
        v.model.tailMats = kit.tailMat ? [kit.tailMat] : []
        v.model.driverDoorPivot = null
        v.model.welcomeGlow = welcomeGlow
        v.glbLoaded = true
        v.spec = { ...v.spec, wheelBase: Math.abs(W.rz - W.fz) }
      })
    })
  }

  addVehicle('bike', 13.6, 22.8, 0.3, BIKE_COLORS[0])
  addVehicle('bike', 97.5, 17.5, 1.1, BIKE_COLORS[1])
  addVehicle('bike', 118.2, -132.5, 0.2, BIKE_COLORS[2])
  addVehicle('shuttle', 25.5, 11.2, 1.18, 0xf0f4f8)
  addVehicle('shuttle', -350, -52, 0.5, 0xf0f4f8)
  const car911Yellow = addVehicle('car', 15.8, 43.2, -0.305, 0xf2c200)
  upgradeCarToRealGlb(car911Yellow, 'gt3', 0xf2c200, '保时捷 911 GT3', 24.5)
  addVehicle('robotaxi', 2.2, 10.6, -Math.PI / 2, 0xf3f6fa)
  const ferrariBlue = addVehicle('car', -21.5, 10.2, Math.PI / 2, 0x1f6fb2)
  upgradeCarToRealGlb(ferrariBlue, 'ferrari', 0x1f6fb2, '法拉利 458 Italia', 25.0)
  const car911Red = addVehicle('car', 460, 97, -1.5, 0xb91c1c)
  upgradeCarToRealGlb(car911Red, 'gt3', 0xb91c1c, '保时捷 911 GT3', 24.5)

  // Expanded multi-class AI traffic: sedans, SUVs, spinning-LiDAR RoboTaxis, campus bus
  const trafficPool = []
  const maxTraffic = compact ? 8 : 16
  const validRuns = avenues.filter(r => r.width >= 14 && r.length > 140)
  for (let i = 0; i < maxTraffic; i++) {
    const run = validRuns[i % validRuns.length]
    const sign = i % 2 === 0 ? 1 : -1
    const laneOffset = sign * (run.width >= 20 ? 3.2 : run.width * 0.23)
    const t = ((i * 61) % Math.max(40, run.length - 40)) + 20
    const isBus = i === 0 || (i === 9 && run.width >= 20)
    const isRobo = !isBus && i % 4 === 1
    const isSuv = !isBus && !isRobo && i % 3 === 0
    const color = CAR_COLORS[(i + 1) % CAR_COLORS.length]
    const model = isBus
      ? buildBusModel()
      : buildCarModel(color, { simple: true, robotaxi: isRobo, suv: isSuv })
    group.add(model.root)
    trafficPool.push({
      type: 'ai', kind: isBus ? 'bus' : isRobo ? 'robotaxi' : isSuv ? 'suv' : 'sedan',
      run, sign, laneOffset, t,
      cruise: isBus ? 5.2 : 6.8 + (i % 4) * 1.45,
      speed: 6.5, x: 0, y: 0.09, z: 0, vx: 0, vz: 0, yaw: 0, wheelSpin: 0, model,
    })
  }

  function nearest(x, z, maxDist = 4.4) {
    let best = null, bestD = maxDist
    for (const v of vehicles) {
      const d = Math.hypot(v.x - x, v.z - z)
      if (d < bestD) { bestD = d; best = v }
    }
    return best
  }

  function enterVehicleDirect(v, seat = 'driver') {
    if (!v) return null
    active = v
    activeSeat = seat
    v.seat = seat
    if (seat === 'passenger') v.targetPassengerDoorAngle = 0
    else v.targetDoorAngle = 0
    onDistrictNeeded?.()
    return active
  }

  function enterNearest(player) {
    if (active) return active
    return enterVehicleDirect(nearest(player.x, player.z, 4.4))
  }

  function exit(player) {
    if (!active) return null
    const v = active
    const wasPassenger = activeSeat === 'passenger'
    active = null
    activeSeat = 'driver'
    v.seat = 'driver'
    v.braking = true; v.drifting = false
    const sideDist = v.type === 'bike' ? 0.95 : 1.65
    const sides = wasPassenger ? [1, -1, 0] : [-1, 1, 0]
    for (const side of sides) {
      const px = v.x + Math.cos(v.yaw) * sideDist * side
      const pz = v.z - Math.sin(v.yaw) * sideDist * side
      const h = terrain.walk(px, pz, v.y)
      if (Number.isFinite(h) && Math.abs(h - v.y) < 0.5) {
        player.x = px; player.z = pz
        return { x: px, z: pz, ground: h, yaw: v.yaw, seat: wasPassenger ? 'passenger' : 'driver' }
      }
    }
    player.x = v.x; player.z = v.z
    return { x: v.x, z: v.z, ground: v.y, yaw: v.yaw, seat: wasPassenger ? 'passenger' : 'driver' }
  }

  function hailRobotaxi(dest, player) {
    const rt = vehicles.find(item => item.type === 'robotaxi' && item !== active)
      || vehicles.find(item => item.type === 'robotaxi')
    if (!rt || !dest) return null
    const pickupProj = projectToRoadGraph(player.x, player.z)
    const pickupX = pickupProj.x, pickupZ = pickupProj.z
    const destProj = projectToRoadGraph(dest.x, dest.z)
    const destX = destProj.x, destZ = destProj.z
    let spawnXZ = pickApproachSpawn(pickupX, pickupZ, player.x, player.z, 26, 52)
    if (Math.hypot(spawnXZ[0] - pickupX, spawnXZ[1] - pickupZ) < 10) {
      spawnXZ = [pickupX + 30, pickupZ]
    }
    const approachRoute = computeGpsRoute(spawnXZ, [pickupX, pickupZ])
    const pts = approachRoute.points.slice()
    // Stop ~2.6 m shy of player when curbside pickup aligns very close to player position.
    if (pts.length >= 2 && Math.hypot(player.x - pickupX, player.z - pickupZ) < 4.5) {
      const a = pts[pts.length - 2], b = pts[pts.length - 1]
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (segLen > 3.6) {
        const keep = (segLen - 2.6) / segLen
        pts[pts.length - 1] = [a[0] + (b[0] - a[0]) * keep, a[1] + (b[1] - a[1]) * keep]
      }
    }
    const p0 = pts[0], p1 = pts[1] || [pickupX, pickupZ]
    rt.x = p0[0]; rt.z = p0[1]; rt.y = safeGround(p0[0], p0[1], 0)
    rt.yaw = Math.atan2(-(p1[0] - p0[0]), -(p1[1] - p0[1]))
    rt.speed = 0; rt.vx = 0; rt.vz = 0; rt.steerAngle = 0; rt.braking = false; rt.drifting = false
    rt.targetDoorAngle = 0; rt.targetPassengerDoorAngle = 0
    rt.model.root.position.set(rt.x, rt.y, rt.z)
    rt.model.root.rotation.order = 'YXZ'
    rt.model.root.rotation.set(0, rt.yaw, 0)

    const tripRoute = computeGpsRoute([pickupX, pickupZ], [destX, destZ])
    taxiRide = {
      phase: 'approaching',
      vehicle: rt,
      destName: dest.name || '目的地',
      destXZ: [destX, destZ],
      rawDestXZ: [dest.x, dest.z],
      pickupXZ: [pts.at(-1)[0], pts.at(-1)[1]],
      path: pts,
      tripPath: tripRoute.points,
      segIdx: 0,
      remainingDist: pathLength(pts),
    }
    onDistrictNeeded?.()
    const snap = getTaxiSnapshot()
    onTaxiEvent?.('approaching', snap, rt)
    return snap
  }

  function startTaxiTrip() {
    if (!taxiRide) return null
    const v = taxiRide.vehicle
    const tripRoute = computeGpsRoute([v.x, v.z], taxiRide.destXZ)
    taxiRide.phase = 'riding'
    taxiRide.path = tripRoute.points.length >= 2 ? tripRoute.points : [[v.x, v.z], taxiRide.destXZ]
    taxiRide.segIdx = 0
    taxiRide.remainingDist = pathLength(taxiRide.path)
    v.targetPassengerDoorAngle = 0
    const snap = getTaxiSnapshot()
    onTaxiEvent?.('riding', snap, v)
    return snap
  }

  function skipTaxiTrip(player) {
    if (!taxiRide || taxiRide.phase !== 'riding') return false
    const v = taxiRide.vehicle
    const pts = taxiRide.path
    if (!pts || pts.length < 2) return false
    const end = pts.at(-1)
    const prev = pts[pts.length - 2]
    const dx = end[0] - prev[0], dz = end[1] - prev[1]
    const segLen = Math.hypot(dx, dz) || 1
    const backDist = Math.min(10, segLen * 0.85)
    v.x = end[0] - (dx / segLen) * backDist
    v.z = end[1] - (dz / segLen) * backDist
    v.y = safeGround(v.x, v.z, v.y)
    v.yaw = Math.atan2(-dx, -dz)
    v.speed = 4.2
    v.steerAngle = 0
    taxiRide.segIdx = pts.length - 2
    taxiRide.remainingDist = backDist
    if (player) { player.x = v.x; player.z = v.z }
    return true
  }

  function cancelTaxi() {
    if (!taxiRide) return false
    const v = taxiRide.vehicle
    taxiRide = null
    v.speed = 0; v.vx = 0; v.vz = 0; v.braking = true
    v.targetPassengerDoorAngle = 0
    onTaxiEvent?.('cancelled', null, v)
    return true
  }

  function stepAutonomousPath(v, ride, dt, gatesApi) {
    const pts = ride.path
    if (!pts || pts.length < 2) {
      v.speed = 0; v.braking = true; ride.remainingDist = 0
      return true
    }
    const end = pts.at(-1)
    // Advance segment index whenever we pass close to or beyond the current waypoint.
    while (ride.segIdx < pts.length - 2) {
      const target = pts[ride.segIdx + 1]
      const segDx = target[0] - pts[ride.segIdx][0]
      const segDz = target[1] - pts[ride.segIdx][1]
      const dToTarget = Math.hypot(target[0] - v.x, target[1] - v.z)
      const proj = (v.x - target[0]) * segDx + (v.z - target[1]) * segDz
      if (dToTarget < 4.2 || proj > 0) ride.segIdx++
      else break
    }
    // Compute remaining polyline distance from car position.
    let rem = Math.hypot(pts[ride.segIdx + 1][0] - v.x, pts[ride.segIdx + 1][1] - v.z)
    for (let i = ride.segIdx + 1; i < pts.length - 1; i++) {
      rem += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    }
    ride.remainingDist = rem

    // Pure-pursuit lookahead point along polyline.
    const lookahead = clamp(3.8 + Math.abs(v.speed) * 0.45, 3.8, 9.5)
    let lx = end[0], lz = end[1]
    let acc = 0
    let cx = v.x, cz = v.z
    for (let i = ride.segIdx + 1; i < pts.length; i++) {
      const nx = pts[i][0], nz = pts[i][1]
      const d = Math.hypot(nx - cx, nz - cz)
      if (acc + d >= lookahead && d > 1e-4) {
        const t = (lookahead - acc) / d
        lx = cx + (nx - cx) * t
        lz = cz + (nz - cz) * t
        break
      }
      acc += d; cx = nx; cz = nz
    }

    const desiredYaw = Math.atan2(-(lx - v.x), -(lz - v.z))
    const yawErr = wrapAng(desiredYaw - v.yaw)
    const s = v.spec

    // Check if closed East Gate barrier, pedestrian, or another vehicle blocks the forward corridor.
    const fx0 = -Math.sin(v.yaw), fz0 = -Math.cos(v.yaw)
    const rx0 = Math.cos(v.yaw), rz0 = -Math.sin(v.yaw)
    let gateHold = false
    let obstacleStop = false
    let speedCap = Infinity
    let steerBias = 0
    if (gatesApi?.isBarrierBlocking) {
      for (const distAhead of [2.8, 5.4]) {
        if (gatesApi.isBarrierBlocking(v.x + fx0 * distAhead, v.z + fz0 * distAhead, 1.0)) {
          gateHold = true; break
        }
      }
    }
    const peds = getPedestrians?.() || []
    for (let i = 0; i < peds.length; i++) {
      const ped = peds[i]
      if (Math.abs(ped.y - v.y) > 1.8) continue
      const dx = ped.x - v.x, dz = ped.z - v.z
      const ahead = dx * fx0 + dz * fz0
      const lat = dx * rx0 + dz * rz0
      if (ahead > -0.6 && ahead < 6.8 && Math.abs(lat) < s.halfW + 0.85) {
        if (ahead < 4.0) obstacleStop = true
        else speedCap = Math.min(speedCap, 2.2)
        if (ahead > 2.2) steerBias += (lat >= 0 ? 1 : -1) * 0.18 * (1 - ahead / 7.2)
      }
    }
    for (let i = 0; i < vehicles.length; i++) {
      const other = vehicles[i]
      if (other === v || Math.abs(other.y - v.y) > 1.8) continue
      const dx = other.x - v.x, dz = other.z - v.z
      const ahead = dx * fx0 + dz * fz0
      const lat = dx * rx0 + dz * rz0
      if (ahead > 0.2 && ahead < 6.5 && Math.abs(lat) < s.halfW + other.spec.halfW + 0.3) {
        if (ahead < 3.4) obstacleStop = true
        else speedCap = Math.min(speedCap, 2.8)
        steerBias += (lat >= 0 ? 1 : -1) * 0.22 * (1 - ahead / 6.8)
      }
    }
    if (trafficEnabled) {
      for (let i = 0; i < trafficPool.length; i++) {
        const ai = trafficPool[i]
        if (!ai.model.root.visible || Math.abs(ai.y - v.y) > 1.8) continue
        const otherHalfW = ai.kind === 'bus' ? 1.2 : 0.94
        const dx = ai.x - v.x, dz = ai.z - v.z
        const ahead = dx * fx0 + dz * fz0
        const lat = dx * rx0 + dz * rz0
        if (ahead > 0.2 && ahead < 6.5 && Math.abs(lat) < s.halfW + otherHalfW + 0.3) {
          if (ahead < 3.4) obstacleStop = true
          else speedCap = Math.min(speedCap, 2.8)
          steerBias += (lat >= 0 ? 1 : -1) * 0.2 * (1 - ahead / 6.8)
        }
      }
    }
    const targetSteerWithBias = clamp(yawErr * 1.45 + steerBias, -s.steerMax, s.steerMax)
    v.steerAngle = damp(v.steerAngle, targetSteerWithBias, 10, dt)

    const cruise = ride.phase === 'approaching' ? 7.8 : 10.5
    let targetSpeed = Math.min(cruise, speedCap)
    if (Math.abs(yawErr) > 0.38) targetSpeed = Math.min(targetSpeed, 4.2)
    if (rem < 14) targetSpeed = Math.min(targetSpeed, Math.max(1.2, (rem / 14) * cruise))
    if (rem < 2.2) targetSpeed = Math.min(targetSpeed, 0.75)
    if (gateHold || obstacleStop) targetSpeed = 0

    const prevSpd = v.speed
    const rate = targetSpeed < v.speed ? 6.8 : 3.2
    v.speed = damp(v.speed, targetSpeed, rate, dt)
    if ((gateHold || obstacleStop) && Math.abs(v.speed) < 0.08) v.speed = 0
    v.braking = gateHold || obstacleStop || targetSpeed < prevSpd - 0.15 || rem < 3.5

    if (Math.abs(v.speed) > 0.08) {
      // Combine kinematic steering with gentle heading tracking so sharp 90° campus turns stay on road.
      const kinTurn = (v.speed / s.wheelBase) * Math.tan(v.steerAngle) * dt
      const assistTurn = clamp(yawErr, -1.6 * dt, 1.6 * dt) * 0.55
      v.yaw += Math.abs(yawErr) > 0.32 ? assistTurn + kinTurn * 0.65 : kinTurn + assistTurn * 0.35
    }
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw)
    const stepD = Math.min(rem, Math.max(0, v.speed * dt))
    v.x += fx * stepD
    v.z += fz * stepD
    const nextY = safeGround(v.x, v.z, v.y)
    v.y = damp(v.y, nextY, 16, dt)
    v.vx = fx * v.speed
    v.vz = fz * v.speed
    v.wheelSpin += (v.speed / v.model.wheelRadius) * dt
    v.roll = damp(v.roll, clamp(v.steerAngle * v.speed * 0.012, -0.07, 0.07), 9, dt)
    v.pitch = damp(v.pitch, clamp((prevSpd - v.speed) * 0.008, -0.03, 0.03), 8, dt)

    if ((rem < 1.4 && Math.abs(v.speed) < 0.85) || rem < 0.65) {
      v.speed = 0; v.vx = 0; v.vz = 0; v.braking = true; ride.remainingDist = 0
      return true
    }
    return false
  }

  function summon(type, player, yaw) {
    const v = vehicles.find(item => item.type === type && item !== active)
      || vehicles.find(item => item.type === type)
    if (!v) return null
    const gatesApi = getGatesApi?.()
    for (let dist = 5.5; dist <= 24; dist += 2.5) {
      for (let i = 0; i < 12; i++) {
        const a = yaw + (i * Math.PI * 2 / 12)
        const nx = player.x - Math.sin(a) * dist
        const nz = player.z - Math.cos(a) * dist
        const h = terrain.walk(nx, nz, 0)
        if (!Number.isFinite(h)) continue
        if (hullClear(v, nx, nz, a, h, gatesApi)) {
          v.x = nx; v.y = h; v.z = nz; v.yaw = a; v.speed = 0; v.vx = 0; v.vz = 0
          v.model.root.position.set(nx, h, nz)
          v.model.root.rotation.set(0, a, 0)
          return v
        }
      }
    }
    return null
  }

  function update(dt, now, player, keys, isNight = false) {
    const gatesApi = getGatesApi?.()
    const syncList = []

    for (const v of vehicles) {
      const isTaxiVeh = taxiRide && taxiRide.vehicle === v
      const autoDriving = isTaxiVeh && (taxiRide.phase === 'approaching' || taxiRide.phase === 'riding')
      if (v.model.lidar) v.model.lidar.rotation.y += dt * (isTaxiVeh ? 8.2 : 4.5)
      if (v.model.lidarRingMat) {
        v.model.lidarRingMat.emissiveIntensity = isTaxiVeh
          ? 2.2 + 1.2 * Math.sin(now * 0.01)
          : 1.9
      }
      if (autoDriving) {
        const arrived = stepAutonomousPath(v, taxiRide, dt, gatesApi)
        if (taxiRide.phase === 'riding') {
          player.x = v.x; player.z = v.z
        }
        if (arrived) {
          v.targetPassengerDoorAngle = 1.05
          if (taxiRide.phase === 'approaching') {
            taxiRide.phase = 'arrived_pickup'
            onTaxiEvent?.('arrived_pickup', getTaxiSnapshot(), v)
          } else {
            taxiRide.phase = 'arrived_dest'
            onTaxiEvent?.('arrived_dest', getTaxiSnapshot(), v)
          }
        }
        if (isNight && taxiRide.phase === 'riding') {
          const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw)
          headlight.intensity = 30
          headlight.position.set(v.x + fx * 1.8, v.y + 0.9, v.z + fz * 1.8)
          headlight.target.position.set(v.x + fx * 20, v.y + 0.2, v.z + fz * 20)
        }
      } else if (v === active && activeSeat === 'driver') {
        const throttle = Number(keys.has('KeyW') || keys.has('ArrowUp'))
        const back = Number(keys.has('KeyS') || keys.has('ArrowDown'))
        const steer = Number(keys.has('KeyA') || keys.has('ArrowLeft')) - Number(keys.has('KeyD') || keys.has('ArrowRight'))
        const handbrake = keys.has('Space')
        const s = v.spec
        let accel = 0
        v.braking = handbrake
        if (handbrake) accel = -Math.sign(v.speed) * s.brake * 1.4
        else if (throttle) accel = v.speed < 0 ? s.brake : s.accel
        else if (back) {
          if (v.speed > 0.25) { accel = -s.brake; v.braking = true }
          else accel = -s.accel * 0.55
        } else accel = -Math.sign(v.speed) * s.drag

        v.speed += accel * dt
        if (!throttle && !back && Math.abs(v.speed) < 0.08) v.speed = 0
        if (handbrake && Math.abs(v.speed) < 0.2) v.speed = 0
        v.speed = clamp(v.speed, -s.reverseSpeed, s.maxSpeed)

        const targetSteer = steer * s.steerMax * (1 - 0.32 * Math.min(1, Math.abs(v.speed) / s.maxSpeed))
        v.steerAngle = damp(v.steerAngle, targetSteer, 11, dt)
        v.drifting = Boolean(v.type !== 'bike' && handbrake && Math.abs(v.speed) > 4.2 && Math.abs(v.steerAngle) > 0.12)
        if (Math.abs(v.speed) > 0.08) {
          const turnFactor = handbrake ? 1.45 : 1.0
          v.yaw += (v.speed / s.wheelBase) * Math.tan(v.steerAngle) * turnFactor * dt
        }
        const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw)
        const nx = v.x + fx * v.speed * dt
        const nz = v.z + fz * v.speed * dt
        const nextY = safeGround(nx, nz, v.y)
        if (hullClear(v, nx, nz, v.yaw, nextY, gatesApi)) {
          v.x = nx; v.z = nz; v.y = damp(v.y, nextY, 16, dt)
        } else if (hullClear(v, nx, v.z, v.yaw, v.y, gatesApi)) {
          v.x = nx; v.speed *= 0.72
        } else if (hullClear(v, v.x, nz, v.yaw, v.y, gatesApi)) {
          v.z = nz; v.speed *= 0.72
        } else {
          v.speed *= -0.15
          if (Math.abs(v.speed) < 0.2) v.speed = 0
        }
        v.vx = -Math.sin(v.yaw) * v.speed
        v.vz = -Math.cos(v.yaw) * v.speed
        const targetRoll = v.type === 'bike'
          ? -clamp(v.steerAngle * Math.abs(v.speed) * 0.14, -0.34, 0.34)
          : clamp(v.steerAngle * v.speed * 0.012, -0.08, 0.08)
        v.roll = damp(v.roll, targetRoll, 9, dt)
        v.pitch = damp(v.pitch, clamp(-accel * 0.004, -0.04, 0.04), 8, dt)
        v.wheelSpin += (v.speed / v.model.wheelRadius) * dt
        if (v.type === 'bike') v.pedalPhase += v.speed * 1.45 * dt
        player.x = v.x; player.z = v.z

        if (v.drifting && Math.random() < dt * 24) {
          const rx = Math.cos(v.yaw) * 0.82, rz = -Math.sin(v.yaw) * 0.82
          emitSmoke(v.x - fx * 1.3 + rx, v.y, v.z - fz * 1.3 + rz)
          emitSmoke(v.x - fx * 1.3 - rx, v.y, v.z - fz * 1.3 - rz)
        }
        if (v.type !== 'bike' && isNight) {
          headlight.intensity = v.type === 'shuttle' ? 18 : 30
          headlight.position.set(v.x + fx * 1.8, v.y + 0.9, v.z + fz * 1.8)
          headlight.target.position.set(v.x + fx * 20, v.y + 0.2, v.z + fz * 20)
        } else headlight.intensity = 0
      } else {
        v.speed = damp(v.speed, 0, 8, dt)
        v.vx = -Math.sin(v.yaw) * v.speed
        v.vz = -Math.cos(v.yaw) * v.speed
        v.drifting = false
        v.roll = damp(v.roll, 0, 10, dt)
        v.pitch = damp(v.pitch, 0, 10, dt)
      }
      v.model.root.position.set(v.x, v.y, v.z)
      v.model.root.rotation.order = 'YXZ'
      v.model.root.rotation.set(v.pitch, v.yaw, v.roll)
      for (const sp of v.model.steerPivots) sp.rotation.y = v.steerAngle
      if (v.model.steerWheelPivot) v.model.steerWheelPivot.rotation.z = v.steerAngle * 2.4
      for (const w of v.model.wheels) w.rotation.x = -v.wheelSpin
        if (v.model.crankPivot) {
  // Match avatar local frame (avatar rotated by PI around Y): bike -Z maps to avatar +Z.
  // So crankPivot.rotation.x = +v.pedalPhase rotates left pedal arm (-Z at φ=0 -> +Z in avatar) down & forward.
          v.model.crankPivot.rotation.x = v.pedalPhase
          if (v.model.pedalL) v.model.pedalL.rotation.x = -v.pedalPhase
          if (v.model.pedalR) v.model.pedalR.rotation.x = -v.pedalPhase
        }
      v.doorAngle = damp(v.doorAngle || 0, v.targetDoorAngle || 0, 9.5, dt)
      v.passengerDoorAngle = damp(v.passengerDoorAngle || 0, v.targetPassengerDoorAngle || 0, 9.5, dt)
      if (v.model.driverDoorPivot) v.model.driverDoorPivot.rotation.y = -v.doorAngle
      if (v.model.passengerDoorPivot) v.model.passengerDoorPivot.rotation.y = v.passengerDoorAngle
      if (v.model.welcomeGlow) v.model.welcomeGlow.material.opacity = Math.max(v.doorAngle, v.passengerDoorAngle) * 0.36
      for (const hm of v.model.headMats) hm.emissiveIntensity = isNight ? (v === active ? 2.8 : 0.75) : (v === active ? 0.55 : 0.1)
      for (const tm of v.model.tailMats) tm.emissiveIntensity = v.braking ? 3.2 : (isNight ? 1.3 : 0.7)
      syncList.push(v)
    }
    if (!active) headlight.intensity = 0

    // Drift smoke simulation
    let smokeBusy = false
    for (const s of smokePool) {
      if (s.life <= 0) continue
      smokeBusy = true
      s.life -= dt
      if (s.life <= 0) { s.mesh.visible = false; continue }
      const p = 1 - s.life / s.maxLife
      s.mesh.position.x += s.vx * dt
      s.mesh.position.y += s.vy * dt
      s.mesh.position.z += s.vz * dt
      s.mesh.scale.setScalar(0.6 + p * 1.9)
      s.mesh.material.opacity = (1 - p) * 0.42
    }

    // AI traffic update
    const peds = getPedestrians?.() || []
    for (const car of trafficPool) {
      car.model.root.visible = trafficEnabled
      if (!trafficEnabled) continue
      if (car.model.lidar) car.model.lidar.rotation.y += dt * 4.5
      const len = car.run.length
      let blocked = false
      const [px, pz, ang] = atRoad(car.run, car.t, car.laneOffset)
      const fx = Math.cos(ang) * car.sign
      const fz = Math.sin(ang) * car.sign
      car.x = px; car.z = pz; car.yaw = Math.atan2(-fx, -fz); car.y = safeGround(px, pz, 0.09)

      const dxP = player.x - car.x, dzP = player.z - car.z
      const aheadP = dxP * fx + dzP * fz
      const latP = Math.abs(-dxP * fz + dzP * fx)
      if (aheadP > 0 && aheadP < 12 && latP < 2.7) blocked = true
      if (!blocked && gatesApi?.isBarrierBlocking?.(car.x + fx * 3.5, car.z + fz * 3.5, 1.0)) blocked = true
      if (!blocked) {
        for (let i = 0; i < peds.length; i++) {
          const ped = peds[i]
          if (Math.abs(ped.y - car.y) > 1.8) continue
          const dx = ped.x - car.x, dz = ped.z - car.z
          const ahead = dx * fx + dz * fz
          const lat = Math.abs(-dx * fz + dz * fx)
          if (ahead > 0 && ahead < 10 && lat < 2.2) { blocked = true; break }
        }
      }
      if (!blocked) {
        for (const v of vehicles) {
          if (Math.abs(v.y - car.y) > 1.8) continue
          const dx = v.x - car.x, dz = v.z - car.z
          const ahead = dx * fx + dz * fz
          const lat = Math.abs(-dx * fz + dz * fx)
          if (ahead > 0 && ahead < 12 && lat < 2.5) { blocked = true; break }
        }
      }
      if (!blocked) {
        for (const other of trafficPool) {
          if (other === car) continue
          const dx = other.x - car.x, dz = other.z - car.z
          const ahead = dx * fx + dz * fz
          const lat = Math.abs(-dx * fz + dz * fx)
          if (ahead > 0 && ahead < 12 && lat < 2.2) { blocked = true; break }
        }
      }
      car.speed = damp(car.speed, blocked ? 0 : car.cruise, blocked ? 7 : 3, dt)
      car.t += car.sign * car.speed * dt
      if (car.t > len - 14) car.t = 14
      if (car.t < 14) car.t = len - 14
      car.vx = fx * car.speed; car.vz = fz * car.speed
      car.wheelSpin += (car.speed / car.model.wheelRadius) * dt

      const distSq = (car.x - camera.position.x) ** 2 + (car.z - camera.position.z) ** 2
      car.model.root.visible = distSq < 300 ** 2
      if (car.model.root.visible) {
        car.model.root.position.set(car.x, car.y, car.z)
        car.model.root.rotation.order = 'YXZ'
        car.model.root.rotation.y = car.yaw
        for (const w of car.model.wheels) w.rotation.x = -car.wheelSpin
        for (const hm of car.model.headMats) hm.emissiveIntensity = isNight ? 2.0 : 0.16
        for (const tm of car.model.tailMats) tm.emissiveIntensity = blocked ? 2.8 : (isNight ? 1.1 : 0.45)
      }
      syncList.push(car)
    }

    const barrierBusy = Boolean(gatesApi?.syncVehicles?.(syncList, now))
    const states = gatesApi?.states?.() || []
    for (const gs of states) {
      if (/boom/i.test(gs.nodeName)) {
        if (gs.open && !prevGateOpen.has(gs.nodeName)) {
          prevGateOpen.add(gs.nodeName)
          onBarrierOpen?.(gs.nodeName)
        } else if (!gs.open) prevGateOpen.delete(gs.nodeName)
      }
    }
    return Boolean(active || taxiRide || trafficEnabled || barrierBusy || smokeBusy)
  }

  function dispose() {
    disposed = true
    group.removeFromParent()
    const skipShared = n => {
      let cur = n
      while (cur) {
        if (cur.userData?.sharedGlb) return !n.userData?.ownedByWalk
        cur = cur.parent
      }
      return false
    }
    group.traverse(n => {
      if (skipShared(n)) return
      n.geometry?.dispose?.()
      if (n.material && !Array.isArray(n.material)) n.material.dispose?.()
    })
  }

  return {
    vehicles, trafficPool,
    get active() { return active },
    get activeSeat() { return activeSeat },
    get taxiRide() { return getTaxiSnapshot() },
    get trafficEnabled() { return trafficEnabled },
    setTrafficEnabled(on) { trafficEnabled = Boolean(on) },
    nearest, enterNearest, enterVehicleDirect, exit, summon,
    hailRobotaxi, startTaxiTrip, skipTaxiTrip, cancelTaxi,
    isBlockedForPlayer, getObstacles, getCameraBoxes,
    horn() { if (active) onHorn?.(active.type) },
    update, dispose,
    getMapMarkers() {
      return [
        ...vehicles.map(v => ({ type: v.type, x: v.x, z: v.z, yaw: v.yaw, active: v === active })),
        ...(trafficEnabled ? trafficPool.map(c => ({ type: 'ai', x: c.x, z: c.z, yaw: c.yaw })) : []),
      ]
    },
  }
}
