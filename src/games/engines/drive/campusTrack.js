import * as THREE from 'three'
import { Track, setTrackWidth, ROAD_HALF, CURB_W } from './track.js'
import { ground } from '../../../maps/zgca/model/src/walking.js'

// Closed Grand Prix perimeter circuit running right along real ZGCA roads:
// East Gate Straight -> Southeast Ave -> Joy City Hairpin -> Yuhu Lakefront ->
// North Apartments Sweep -> West Football Field Curves -> D-Zone West Blvd -> South Straight
const CONTROL_POINTS = [
  [30, 56],
  [92, 56],
  [162, 62],
  [236, 86],
  [264, 52],
  [238, -22],
  [208, -96],
  [144, -148],
  [44, -162],
  [-48, -198],
  [-136, -158],
  [-176, -68],
  [-158, 22],
  [-86, 56],
  [-24, 56],
]

const SEGMENT_NAMES = [
  '学院东门发车直道',
  '东南科创大道',
  '海淀大悦城发卡弯',
  '玉湖滨水极速直道',
  '北区公寓高速弧弯',
  '西侧足球场连续 S 弯',
  'D 区西外环高速段',
  '学院南路冲线直道',
]

export function createCampusTrack() {
  setTrackWidth(6.2)
  const ctrl = CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, ground(x, z, 2), z))
  const curve = new THREE.CatmullRomCurve3(ctrl, true, 'centripetal', 0.45)
  const approxLen = curve.getLength()
  const step = 3.0
  const n = Math.max(120, Math.round(approxLen / step))
  const points = []
  for (let i = 0; i < n; i++) {
    const p = curve.getPointAt(i / n)
    const y = Math.max(0.05, ground(p.x, p.z, 2) + 0.06)
    points.push([p.x, y, p.z])
  }
  const segCount = SEGMENT_NAMES.length
  const segments = SEGMENT_NAMES.map((name, idx) => ({
    name,
    s: (idx / segCount) * n * step,
  }))
  return new Track({ name: '中关村学院 · 玉湖环线 GP', step, points, segments })
}

// Builds clean motorsport kerbs, painted edge lines, braking markers, and start/finish gantry
// layered gently over the real ZGCA perimeter roads without obscuring campus scenery.
export function buildCampusTrackDecor(scene, track) {
  const group = new THREE.Group()
  group.name = 'ZGCA GP Track Decor'

  // Painted red/white apex kerbs at high-curvature corners
  const kerbPos = [], kerbCol = [], kerbIdx = []
  const n = track.n
  for (let i = 0; i < n; i++) {
    if (!track.curb[i]) continue
    const j = (i + 1) % n
    const side = track.curv[i] > 0 ? -1 : 1
    const r0 = ROAD_HALF, r1 = ROAD_HALF + CURB_W + 0.2
    const c = (i % 2 === 0) ? [0.88, 0.14, 0.14] : [0.95, 0.96, 0.98]
    const baseIdx = kerbPos.length / 3
    for (const k of [i, j]) {
      for (const off of [r0, r1]) {
        kerbPos.push(track.px[k] + track.rx[k] * side * off, track.py[k] + 0.09, track.pz[k] + track.rz[k] * side * off)
        kerbCol.push(c[0], c[1], c[2])
      }
    }
    kerbIdx.push(baseIdx, baseIdx + 2, baseIdx + 1, baseIdx + 1, baseIdx + 2, baseIdx + 3)
  }
  if (kerbPos.length) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(kerbPos, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(kerbCol, 3))
    geo.setIndex(kerbIdx)
    geo.computeVertexNormals()
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, side: THREE.DoubleSide })))
  }

  // Subtle glowing racing line guide chevrons along the circuit
  const chevGeo = new THREE.PlaneGeometry(2.6, 1.1)
  chevGeo.rotateX(-Math.PI / 2)
  const chevMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.24, depthWrite: false })
  for (let i = 0; i < n; i += 8) {
    const m = new THREE.Mesh(chevGeo, chevMat)
    m.position.set(track.px[i], track.py[i] + 0.11, track.pz[i])
    m.rotation.y = Math.atan2(track.tx[i], track.tz[i])
    group.add(m)
  }

  // Start / Finish Motorsport Gantry at s = 0
  const gantry = new THREE.Group()
  gantry.position.set(track.px[0], track.py[0], track.pz[0])
  gantry.rotation.y = Math.atan2(track.tx[0], track.tz[0])
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.55, roughness: 0.35 })
  const bannerMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.35 })
  const pL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 6.8, 0.65), pillarMat); pL.position.set(-ROAD_HALF - 1.4, 3.4, 0)
  const pR = pL.clone(); pR.position.x = ROAD_HALF + 1.4
  const span = new THREE.Mesh(new THREE.BoxGeometry((ROAD_HALF + 1.8) * 2, 1.35, 0.8), bannerMat); span.position.set(0, 6.4, 0)
  // Checkered start line strip
  const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2, 1.6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }))
  line.rotation.x = -Math.PI / 2; line.position.y = 0.12
  gantry.add(pL, pR, span, line)
  group.add(gantry)

  scene.add(group)
  return group
}
