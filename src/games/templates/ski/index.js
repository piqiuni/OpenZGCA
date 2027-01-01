import { defineTemplate } from '../shared/define.js'
import { mountCampus3D, bindVirtualStick } from '../../campus/runtime3d.js'
import { GRABS } from '../../engines/rimefall/physics.js'
import { createRider } from '../../engines/rimefall/rider.js'
import { createAudio } from '../../engines/rimefall/audio.js'
import { floorY as B1_Y } from '../../../maps/zgca/model/src/courtPlan.js'
import { c8Center, c8Angle, c8Size, c8OpenWindows, c8Point } from '../../../maps/zgca/model/src/c8-plan.js'
import config from './config.json' with { type: 'json' }
export { config }

const GRAB_ZH = {
  mute: 'Mute 抓板', safety: 'Safety 抓板', tail: 'Tail 抓尾',
  japan: 'Japan 反抓', shifty: 'Shifty 拧板', spread: 'Spread 展鹰', daffy: 'Daffy 剪刀腿',
}

const C8_FLOOR_Y = 14.12
const C8_CEIL_Y = 18.05
const southWin = c8OpenWindows[0] // [-54.38, -69.38], normal south
const eastWin = c8OpenWindows[1]
const westWin = c8OpenWindows[2]  // [-87.41, -80.75], normal west

// Helper: check if world (x, y, z) is inside C8 4th floor OR passing cleanly through an open 4F window
function c8Local(x, z) {
  const dx = x - c8Center[0], dz = z - c8Center[1]
  const c = Math.cos(c8Angle), s = Math.sin(c8Angle)
  return [dx * c + dz * s, -dx * s + dz * c]
}
function insideC8FourthFloor(x, y, z) {
  if (y < 13.5 || y > 18.5) return false
  const [u, v] = c8Local(x, z)
  return Math.abs(u) < c8Size[0] * 0.5 - 0.35 && Math.abs(v) < c8Size[1] * 0.5 - 0.35
}
function nearC8OpenWindow(x, y, z) {
  if (y < 13.6 || y > 18.2) return false
  for (const w of c8OpenWindows) {
    const d = Math.hypot(x - w.point[0], z - w.point[1])
    if (d < w.w * 0.58) return true
  }
  return false
}

// 6 SOLID Closed Volumetric Snow Slopes (ZERO physical fences/barriers!):
// 1. C5/C9 Central Canyon Main Drop -> Underground Plaza B1
// 2. West Stair Drop -> West Underground Plaza B1
// 3. Underground Plaza B1 Snow Bowl Traverse
// 4. B1 North Exit -> C8 South Plaza
// 5. ★ C8 4th Floor Open-Window Snow Ramp (rides STRAIGHT INTO snow-covered C8 4F!)
// 6. ★ C8 4th Floor West-Window Plunge Landing Slope!
const swX = southWin.point[0], swZ = southWin.point[1]
const snX = southWin.normal[0], snZ = southWin.normal[1]
const wwX = westWin.point[0], wwZ = westWin.point[1]
const wnX = westWin.normal[0], wnZ = westWin.normal[1]

const SLOPE_DEFS = [
  {
    id: 'c5-c9-main-drop',
    name: 'C5/C9 峡谷主雪坡 → 地下广场 B1',
    width: 14.2,
    bank: 0.65,
    pts: [
      [0.0, 12.2, 16.0],
      [0.0, 10.2, 6.0],
      [0.5, 6.8, -6.0],
      [2.0, 2.8, -20.0],
      [4.5, -1.6, -34.0],
      [6.2, B1_Y + 0.14, -46.5],
      [4.0, B1_Y + 0.10, -56.0],
    ],
  },
  {
    id: 'west-stair-drop',
    name: 'C9 西大台阶雪坡 → 西地下广场',
    width: 11.0,
    bank: 0.50,
    pts: [
      [-52.0, 5.8, -47.5],
      [-44.0, 1.8, -47.5],
      [-35.0, -2.2, -48.0],
      [-26.5, B1_Y + 0.14, -50.5],
      [-20.0, B1_Y + 0.10, -55.5],
    ],
  },
  {
    id: 'b1-bowl-traverse',
    name: '地下广场 B1 贯通雪槽',
    width: 15.0,
    bank: 0.72,
    pts: [
      [15.0, B1_Y + 0.14, -51.0],
      [4.0, B1_Y + 0.10, -56.0],
      [-8.5, B1_Y + 0.12, -57.5],
      [-22.0, B1_Y + 0.12, -56.0],
      [-33.0, B1_Y + 0.55, -51.5],
    ],
  },
  {
    id: 'b1-north-exit',
    name: '地下广场北出坡 → C8 广场',
    width: 11.5,
    bank: 0.45,
    pts: [
      [-8.5, B1_Y + 0.12, -58.0],
      [-9.5, -3.4, -67.5],
      [-10.5, -1.1, -76.5],
      [-12.5, 0.16, -86.0],
      [-24.0, 0.14, -93.0],
      [-40.0, 0.12, -96.0],
    ],
  },
  {
    id: 'c8-4f-entry-ramp',
    name: '★ 冲入 C8 四楼高空实心雪坡',
    width: 5.3, // fits cleanly inside C8 4F's 6.2m physically opened south window!
    bank: 0.22,
    pts: [
      [swX + snX * 36, 20.6, swZ + snZ * 36],
      [swX + snX * 24, 18.6, swZ + snZ * 24],
      [swX + snX * 13, 16.0, swZ + snZ * 13],
      [swX + snX * 4, C8_FLOOR_Y + 0.35, swZ + snZ * 4],
      [swX - snX * 3.0, C8_FLOOR_Y + 0.06, swZ - snZ * 3.0],
    ],
  },
  {
    id: 'c8-4f-west-exit',
    name: '★ C8 四楼西窗飞跃着陆雪坡',
    width: 8.5,
    bank: 0.45,
    pts: [
      [wwX + wnX * 5.5, 11.4, wwZ + wnZ * 5.5],
      [wwX + wnX * 16.0, 6.2, wwZ + wnZ * 16.0],
      [wwX + wnX * 28.0, 2.0, wwZ + wnZ * 28.0],
      [wwX + wnX * 42.0, 0.14, wwZ + wnZ * 42.0],
    ],
  },
]

const KICKERS = [
  { x: 1.4, z: -15.0, yaw: -0.10, len: 7.5, w: 5.8, h: 1.55 },
  { x: -1.5, z: -56.8, yaw: -Math.PI / 2, len: 8.0, w: 5.8, h: 1.85 },
  { x: -34.0, z: -48.2, yaw: Math.PI / 2, len: 7.0, w: 5.2, h: 1.45 },
  { x: -24.0, z: -93.2, yaw: -Math.PI / 2, len: 8.5, w: 5.8, h: 1.95 },
]

// Build 100% SOLID Closed Volumetric Snowdrifts (thick grounded side skirts + closed start/end faces, ZERO fences!)
function buildSolidSlopeSystem(T, scene, groundFn) {
  const slopes = []
  const snowMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.02,
  })

  for (const def of SLOPE_DEFS) {
    const curve = new T.CatmullRomCurve3(def.pts.map(([x, y, z]) => new T.Vector3(x, y, z)), false, 'centripetal', 0.5)
    const segs = 40
    const samples = []
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    const hw = def.width * 0.5
    const skirtExtra = 2.6

    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      const p = curve.getPointAt(t)
      const tan = curve.getTangentAt(t)
      const rx = -tan.z, rz = tan.x
      const rLen = Math.hypot(rx, rz) || 1
      const nx = rx / rLen, nz = rz / rLen
      samples.push({ x: p.x, y: p.y, z: p.z, tx: tan.x, ty: tan.y, tz: tan.z, nx, nz, t })
      minX = Math.min(minX, p.x - hw - skirtExtra); maxX = Math.max(maxX, p.x + hw + skirtExtra)
      minZ = Math.min(minZ, p.z - hw - skirtExtra); maxZ = Math.max(maxZ, p.z + hw + skirtExtra)
    }

    // Closed volumetric cross-section: left base skirt -> left rim -> ski deck -> right rim -> right base skirt!
    // Each vertex row has 9 points forming a thick, grounded, solid 3D snow mass (never a floating paper sheet!)
    const cols = 9
    const pos = [], col = [], idx = []
    const rowPts = []
    for (let i = 0; i <= segs; i++) {
      const sp = samples[i]
      const gCenter = groundFn(sp.x, sp.z, sp.y + 1.5)
      const baseFloor = Math.min(gCenter - 0.65, sp.y - 0.9)
      // 9-point solid arch profile:
      // 0: left grounded toe, 1: left mid snow wall, 2: left deck edge, 3..5: sculpted ski deck, 6: right deck edge, 7: right mid snow wall, 8: right grounded toe
      const profile = [
        [-hw - skirtExtra, baseFloor, 0.72],
        [-hw - 0.9, (sp.y + baseFloor) * 0.5 + 0.3, 0.84],
        [-hw, sp.y + def.bank, 0.94],
        [-hw * 0.5, sp.y + def.bank * 0.25, 0.98],
        [0, sp.y, 1.0],
        [hw * 0.5, sp.y + def.bank * 0.25, 0.98],
        [hw, sp.y + def.bank, 0.94],
        [hw + 0.9, (sp.y + baseFloor) * 0.5 + 0.3, 0.84],
        [hw + skirtExtra, baseFloor, 0.72],
      ]
      const pts = []
      for (let c = 0; c < cols; c++) {
        const [lat, wy, shade] = profile[c]
        const wx = sp.x + sp.nx * lat
        const wz = sp.z + sp.nz * lat
        pos.push(wx, wy, wz)
        col.push(0.92 * shade, 0.955 * shade, 1.0 * Math.min(1, shade + 0.06))
        pts.push([wx, wy, wz])
      }
      rowPts.push({ pts, baseFloor })

      if (i > 0) {
        const r0 = (i - 1) * cols, r1 = i * cols
        for (let c = 0; c < cols - 1; c++) {
          // Outward/upward CCW winding
          idx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c)
        }
      }
    }

    // Close front & back end-caps so the snowbank is a 100% solid closed 3D volume from every camera angle!
    for (const [rowIdx, flip] of [[0, true], [segs, false]]) {
      const baseIdx = pos.length / 3
      const sp = samples[rowIdx]
      const { pts, baseFloor } = rowPts[rowIdx]
      // Bottom center anchor vertex
      pos.push(sp.x, baseFloor, sp.z)
      col.push(0.74, 0.80, 0.88)
      for (let c = 0; c < cols; c++) {
        pos.push(pts[c][0], pts[c][1], pts[c][2])
        col.push(0.84, 0.89, 0.96)
      }
      for (let c = 0; c < cols - 1; c++) {
        if (flip) idx.push(baseIdx, baseIdx + 1 + c + 1, baseIdx + 1 + c)
        else idx.push(baseIdx, baseIdx + 1 + c, baseIdx + 1 + c + 1)
      }
    }

    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(col, 3))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    const mesh = new T.Mesh(geo, snowMat)
    mesh.receiveShadow = true
    scene.add(mesh)

    slopes.push({ def, curve, samples, hw, bank: def.bank, minX, maxX, minZ, maxZ })
  }

  // Compact solid snow kickers (no fences!)
  const kickerMat = new T.MeshStandardMaterial({ color: 0xeef6fd, roughness: 0.52 })
  for (const k of KICKERS) {
    const baseY = slopeHeightOnly(slopes, k.x, k.z, groundFn(k.x, k.z, 2))
    const g = new T.Group()
    g.position.set(k.x, baseY, k.z)
    g.rotation.y = k.yaw
    const segs = 10, pos = [], idx = [], hw = k.w * 0.5
    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      const v = k.len * 0.5 - t * k.len
      const y = t <= 0.92 ? k.h * Math.pow(t / 0.92, 1.55) : k.h * Math.max(0, 1 - (t - 0.92) / 0.09)
      pos.push(-hw, y + 0.02, v, hw, y + 0.02, v, -hw, -0.6, v, hw, -0.6, v)
      if (i > 0) {
        const b = i * 4, p = (i - 1) * 4
        idx.push(p, p + 1, b, p + 1, b + 1, b)
        idx.push(p, b, p + 2, b, b + 2, p + 2)
        idx.push(p + 1, p + 3, b + 1, b + 1, p + 3, b + 3)
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    const ramp = new T.Mesh(geo, kickerMat)
    ramp.receiveShadow = true
    g.add(ramp)
    scene.add(g)
  }

  return slopes
}

// Snow-covered C8 4th Floor Interior! (deep drifted snow floor, snow-capped desks/columns, icicles at open windows)
function buildSnowyC8FourthFloor(T, scene) {
  const g = new T.Group()
  g.name = 'Snowy C8-4F Ski Interior'
  const [w, d] = c8Size
  g.position.set(c8Center[0], 13.94, c8Center[1])
  g.rotation.y = -c8Angle

  // Sculpted snowdrift carpet covering the entire C8 4F floor!
  const fGeo = new T.PlaneGeometry(w - 0.6, d - 0.6, 26, 14)
  fGeo.rotateX(-Math.PI / 2)
  const fp = fGeo.attributes.position
  const fc = new Float32Array(fp.count * 3)
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i), z = fp.getZ(i)
    // Deeper wind-blown snow drifts piled near the open south/west windows & corners!
    const nearEdge = Math.max(Math.abs(x) / (w * 0.5), Math.abs(z) / (d * 0.5))
    const drift = 0.14 + Math.sin(x * 0.22) * Math.cos(z * 0.26) * 0.08 + Math.max(0, nearEdge - 0.72) * 0.55
    fp.setY(i, drift)
    const sh = 0.90 + (drift * 0.12)
    fc[i * 3] = 0.92 * sh; fc[i * 3 + 1] = 0.96 * sh; fc[i * 3 + 2] = 1.0
  }
  fGeo.setAttribute('color', new T.BufferAttribute(fc, 3))
  fGeo.computeVertexNormals()
  const snowFloor = new T.Mesh(fGeo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }))
  snowFloor.receiveShadow = true
  g.add(snowFloor)

  // Frost-lit ceiling & bright winter interior lights
  const ceil = new T.Mesh(new T.PlaneGeometry(w - 0.8, d - 0.8), new T.MeshStandardMaterial({ color: 0xdce6f0, roughness: 0.85 }))
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 4.35
  g.add(ceil)
  const stripMat = new T.MeshBasicMaterial({ color: 0xf0f9ff })
  for (const lx of [-18, 0, 18]) {
    const pt = new T.PointLight(0xdbeafe, 6.5, 32)
    pt.position.set(lx, 3.6, 0)
    g.add(pt)
    const bar = new T.Mesh(new T.BoxGeometry(11, 0.08, 0.32), stripMat)
    bar.position.set(lx, 4.28, 0)
    g.add(bar)
  }

  // Structural columns & snow-dusted modern workstations tucked along north/south bays (leaving wide central ski corridor!)
  const colMat = new T.MeshStandardMaterial({ color: 0xb0b8c0, roughness: 0.72 })
  const snowCapMat = new T.MeshStandardMaterial({ color: 0xf1f7fc, roughness: 0.55 })
  const deskMat = new T.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.55 })
  for (const cx of [-20, -8, 8, 20]) {
    for (const cz of [-9.5, 9.5]) {
      const col = new T.Mesh(new T.BoxGeometry(0.75, 4.3, 0.75), colMat)
      col.position.set(cx, 2.15, cz)
      const driftMound = new T.Mesh(new T.CylinderGeometry(0.7, 1.35, 0.42, 10), snowCapMat)
      driftMound.position.set(cx, 0.25, cz)
      g.add(col, driftMound)
    }
  }
  for (let i = 0; i < 6; i++) {
    const dx = -22 + i * 8.6
    const desk = new T.Mesh(new T.BoxGeometry(3.0, 0.76, 1.15), deskMat)
    desk.position.set(dx, 0.42, -11.2)
    const snowTop = new T.Mesh(new T.BoxGeometry(3.06, 0.14, 1.2), snowCapMat)
    snowTop.position.set(dx, 0.85, -11.2)
    g.add(desk, snowTop)
  }

  // Small indoor snow launch kicker aimed straight out the open West Window!
  const exitRamp = new T.Mesh(new T.BoxGeometry(4.6, 0.75, 3.8), snowCapMat)
  exitRamp.position.set(-w * 0.5 + 3.2, 0.36, 0)
  exitRamp.rotation.z = 0.22
  g.add(exitRamp)

  scene.add(g)
}

function slopeHeightOnly(slopes, x, z, fallbackY, refY = 100) {
  let bestY = fallbackY
  let bestScore = Infinity
  let found = false
  for (let sIdx = 0; sIdx < slopes.length; sIdx++) {
    const sl = slopes[sIdx]
    if (x < sl.minX || x > sl.maxX || z < sl.minZ || z > sl.maxZ) continue
    const arr = sl.samples
    let bestD2 = Infinity, bestI = 0
    for (let i = 0; i < arr.length; i++) {
      const dx = x - arr[i].x, dz = z - arr[i].z
      const d2 = dx * dx + dz * dz
      if (d2 < bestD2) { bestD2 = d2; bestI = i }
    }
    const i0 = Math.max(0, bestI - 1), i1 = Math.min(arr.length - 1, bestI + 1)
    const a = arr[i0], b = arr[i1]
    const abx = b.x - a.x, abz = b.z - a.z
    const abLen2 = abx * abx + abz * abz || 1
    const u = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / abLen2))
    const cx = a.x + abx * u, cy = a.y + (b.y - a.y) * u, cz = a.z + abz * u
    const lat = Math.hypot(x - cx, z - cz)
    const edge = lat / sl.hw
    if (edge <= 1.25) {
      const h = edge <= 1.0 ? cy + edge * edge * sl.bank : cy + sl.bank - (edge - 1.0) * 3.0
      // Prefer slope closest to rider's current altitude (prevents snapping up 15m from ground onto C8 4F bridge!)
      if (h <= refY + 2.8) {
        const score = Math.abs(h - refY)
        if (!found || score < bestScore) { bestY = h; bestScore = score; found = true }
      }
    }
  }
  return bestY
}

function kickerBonus(x, z) {
  let maxH = 0
  for (let i = 0; i < KICKERS.length; i++) {
    const k = KICKERS[i]
    const dx = x - k.x, dz = z - k.z
    if (dx * dx + dz * dz > 120) continue
    const c = Math.cos(-k.yaw), s = Math.sin(-k.yaw)
    const u = dx * c - dz * s
    const v = dx * s + dz * c
    const hw = k.w * 0.5
    if (Math.abs(u) > hw + 0.3) continue
    const t = (k.len * 0.5 - v) / k.len
    if (t <= 0 || t >= 1.04) continue
    const fade = Math.abs(u) <= hw - 0.4 ? 1 : Math.max(0, 1 - (Math.abs(u) - (hw - 0.4)) / 0.7)
    const prof = t <= 0.92 ? Math.pow(t / 0.92, 1.55) : Math.max(0, 1 - (t - 0.92) / 0.12)
    const h = k.h * prof * fade
    if (h > maxH) maxH = h
  }
  return maxH
}

export async function mountCampusSki(ctx, settings) {
  return mountCampus3D(ctx, {
    name: 'ZGCA C-Zone & C8-4F Solid Ski',
    lighting: { time: 0, season: 2 },
    fov: 74,
    near: 0.08,
    fullDistrict: false,
  }, ({ hud, scene, camera, campus, keys, banner, T, ground, hit, canvas }) => {
    let mode = settings.mode === 'freestyle' ? 'freestyle' : 'speed'
    let useBoard = settings.board !== 'skis'
    let weather = (Number(settings.storm) || 0.75) >= 0.65 ? 'storm' : 'day'
    let camMode = 'chase'
    let startRunIdx = 0 // 0 = C5/C9 峡谷主雪坡, 1 = 冲入 C8 四楼雪坡, 2 = 西大台阶
    let muted = false
    let grabIndex = 0

    const rider = createRider(scene)
    const rfAudio = createAudio()
    let audioStarted = false
    const wakeAudio = () => {
      if (audioStarted || muted) return
      audioStarted = true
      void rfAudio.start()
    }
    ctx.on(window, 'keydown', wakeAudio)
    ctx.on(canvas, 'pointerdown', wakeAudio)
    ctx.cleanup(() => rfAudio.destroy())

    // Build 100% SOLID Volumetric Snow Slopes (ZERO physical fences!) + Snow-Covered C8 4th Floor Interior!
    const slopes = buildSolidSlopeSystem(T, scene, ground)
    buildSnowyC8FourthFloor(T, scene)

    function surfaceHeight(x, z, feetY) {
      if (feetY > 12.8 && insideC8FourthFloor(x, feetY, z)) {
        return C8_FLOOR_Y
      }
      const gY = ground(x, z, feetY)
      const sY = slopeHeightOnly(slopes, x, z, gY, feetY)
      const kb = kickerBonus(x, z)
      return sY + kb
    }

    function sampleCampus(x, d, out = {}) {
      const z = -d
      const refY = (out.y ?? 12) + 2.0
      const y = surfaceHeight(x, z, refY)
      const yX = surfaceHeight(x + 0.45, z, y + 2.0)
      const yD = surfaceHeight(x, z - 0.45, y + 2.0)
      out.y = y
      out.dx = (yX - y) / 0.45
      out.dd = (yD - y) / 0.45
      out.surface = kickerBonus(x, z) > 0.1 ? 'tracked' : 'powder'
      out.depth = 0.34
      return out
    }

    // 10 Slalom Gates (no fences!)
    const GATE_COORDS = [
      [0.2, 2], [1.2, -12], [2.8, -26], [5.4, -40],
      [4.2, -55.5], [-8.5, -57.5], [-9.8, -68], [-11.5, -80],
      [-22.0, -92], [-36.0, -95.5],
    ]
    const gates = []
    const gatePoleGeo = new T.CylinderGeometry(0.075, 0.09, 3.0, 7)
    const gateFlagGeo = new T.PlaneGeometry(7.2, 0.78)
    for (let i = 0; i < GATE_COORDS.length; i++) {
      const [gx, gz] = GATE_COORDS[i]
      const [nx, nz] = GATE_COORDS[Math.min(GATE_COORDS.length - 1, i + 1)]
      const gy = surfaceHeight(gx, gz, 16)
      const col = i % 2 === 0 ? 0xef4444 : 0x2563eb
      const grp = new T.Group()
      grp.position.set(gx, gy, gz)
      grp.rotation.y = Math.atan2(nx - gx, nz - gz)
      const pMat = new T.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.32, roughness: 0.35 })
      const pL = new T.Mesh(gatePoleGeo, pMat); pL.position.set(-3.6, 1.5, 0)
      const pR = new T.Mesh(gatePoleGeo, pMat); pR.position.set(3.6, 1.5, 0)
      const flag = new T.Mesh(gateFlagGeo, new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.34, side: T.DoubleSide }))
      flag.position.set(0, 2.55, 0)
      grp.add(pL, pR, flag)
      scene.add(grp)
      gates.push({ x: gx, y: gy, z: gz, grp, flag, passed: false })
    }

    // Carved track trail + snowstorm + carve powder spray
    const TRAIL_MAX = 220
    const trailPos = new Float32Array(TRAIL_MAX * 6)
    const trailGeo = new T.BufferGeometry()
    trailGeo.setAttribute('position', new T.BufferAttribute(trailPos, 3))
    scene.add(new T.Points(trailGeo, new T.PointsMaterial({ color: 0xcbe3f7, size: 0.36, transparent: true, opacity: 0.7, depthWrite: false })))
    let trailIdx = 0

    const SNOW_N = 520
    const snowArr = new Float32Array(SNOW_N * 3)
    for (let i = 0; i < SNOW_N; i++) {
      snowArr[i * 3] = (Math.random() - 0.5) * 54
      snowArr[i * 3 + 1] = Math.random() * 22
      snowArr[i * 3 + 2] = (Math.random() - 0.5) * 54
    }
    const snowGeo = new T.BufferGeometry()
    snowGeo.setAttribute('position', new T.BufferAttribute(snowArr, 3))
    const snowPts = new T.Points(snowGeo, new T.PointsMaterial({ color: 0xf8fbff, size: 0.28, transparent: true, opacity: 0.74, depthWrite: false }))
    scene.add(snowPts)

    const SPRAY_N = 120
    const sprayPos = new Float32Array(SPRAY_N * 3)
    const sprayVel = new Float32Array(SPRAY_N * 3)
    const sprayLife = new Float32Array(SPRAY_N)
    let sprayIdx = 0
    const sprayGeo = new T.BufferGeometry()
    sprayGeo.setAttribute('position', new T.BufferAttribute(sprayPos, 3))
    scene.add(new T.Points(sprayGeo, new T.PointsMaterial({ color: 0xffffff, size: 0.76, transparent: true, opacity: 0.58, depthWrite: false })))

    function emitSpray(x, y, z, vx, vy, vz, count) {
      for (let i = 0; i < count; i++) {
        const k = sprayIdx
        sprayIdx = (sprayIdx + 1) % SPRAY_N
        sprayPos[k * 3] = x + (Math.random() - 0.5) * 0.4
        sprayPos[k * 3 + 1] = y + 0.14
        sprayPos[k * 3 + 2] = z + (Math.random() - 0.5) * 0.4
        sprayVel[k * 3] = vx + (Math.random() - 0.5) * 2.6
        sprayVel[k * 3 + 1] = vy + 1.2 + Math.random() * 2.2
        sprayVel[k * 3 + 2] = vz + (Math.random() - 0.5) * 2.6
        sprayLife[k] = 0.42 + Math.random() * 0.3
      }
    }

    const DROP_NAMES = ['起点: C5/C9 雪坡', '起点: 冲入 C8 四楼', '起点: 西大台阶']
    const top = document.createElement('div')
    top.className = 'zg3d-top'
    top.innerHTML = `<div class="zg3d-card">
      <div class="zg3d-stat"><small>速度</small><strong data-spd class="accent">0 km/h</strong></div>
      <div class="zg3d-stat"><small data-m-lbl>${mode === 'speed' ? 'C区俯冲用时' : '特技总分'}</small><strong data-main>0.0 s</strong></div>
      <div class="zg3d-stat"><small data-s-lbl>${mode === 'speed' ? '红蓝旗门' : '最近动作'}</small><strong data-sub class="warn">0 / ${gates.length}</strong></div>
      <div class="zg3d-stat"><small>所在区域</small><strong data-loc>C5/C9 雪坡</strong></div>
    </div>
    <div class="zg3d-tools">
      <button type="button" class="zg3d-btn ${mode === 'speed' ? 'active' : ''}" data-mode="speed">速度回转</button>
      <button type="button" class="zg3d-btn ${mode === 'freestyle' ? 'active' : ''}" data-mode="freestyle">自由特技</button>
      <button type="button" class="zg3d-btn warn" data-c8drop>冲入 C8 四楼 (V)</button>
      <button type="button" class="zg3d-btn" data-drop>${DROP_NAMES[startRunIdx]}</button>
      <button type="button" class="zg3d-btn" data-gear>${useBoard ? '装备: 单板' : '装备: 双板'}</button>
      <button type="button" class="zg3d-btn" data-cam>视角: 跟拍</button>
      <button type="button" class="zg3d-btn" data-reset>重开 (R)</button>
      <button type="button" class="zg3d-btn" data-mute>🔊</button>
    </div>`

    const bottom = document.createElement('div')
    bottom.className = 'zg3d-bottom'
    bottom.innerHTML = `<div class="zg3d-pad" aria-label="滑行摇杆"><i></i></div>
      <div class="zg3d-hint">W 俯冲加速 · A/D 刻滑/空中转体 · S 甩雪刹车 · Space 蓄力起跳 · Shift/E 7种抓板 · V 冲入雪覆 C8 四楼 · C 切视角 · R 重开</div>
      <div class="zg3d-touch-actions">
        <button type="button" class="zg3d-btn warn" data-grab>抓板</button>
        <button type="button" class="zg3d-btn active" data-jump>起跳</button>
      </div>`
    hud.append(top, bottom)

    const spdEl = top.querySelector('[data-spd]')
    const mainEl = top.querySelector('[data-main]')
    const subEl = top.querySelector('[data-sub]')
    const locEl = top.querySelector('[data-loc]')
    const mLbl = top.querySelector('[data-m-lbl]')
    const sLbl = top.querySelector('[data-s-lbl]')
    const dropBtn = top.querySelector('[data-drop]')
    const stick = bindVirtualStick(ctx, bottom.querySelector('.zg3d-pad'))
    let touchJump = false, touchGrab = false
    const hold = (el, f) => {
      ctx.on(el, 'pointerdown', () => { wakeAudio(); f(true) })
      ctx.on(el, 'pointerup', () => f(false))
      ctx.on(el, 'pointercancel', () => f(false))
    }
    hold(bottom.querySelector('[data-jump]'), v => { touchJump = v })
    hold(bottom.querySelector('[data-grab]'), v => { touchGrab = v })

    const kit = { jacket: 1, helmet: 0, skis: 1 }
    let clock = 0, finished = false, nextGate = 0, gatesHit = 0, trickTotal = 0, lastTrickLabel = '—'
    let prevJumpHeld = false, chargeT = 0, hudTimer = 0, wasInC8 = false

    const s = {
      x: 0, y: 12.2, d: -14.5,
      vx: 0, vy: 0, vz: -8,
      speed: 8, heading: 0,
      edge: 0, turn: 0, lean: 0, brake: 0, skid: 0, crouch: 0,
      grounded: true, airTime: 0,
      spin: 0, flip: 0, spinRate: 0, flipRate: 0,
      grab: '', grabMix: 0, previousGrab: '', grabBlend: 1, grabsUsed: new Set(),
      board: useBoard, switch: false, crashed: false,
      pitch: 0, dx: 0, dd: 0, surface: 'powder', depth: 0.34,
      sink: 0, rebound: 0, chatter: 0, wobble: 0,
      t: 0, events: [],
    }

    const camPos = new T.Vector3()
    const camLook = new T.Vector3()
    const wantPos = new T.Vector3()
    const wantLook = new T.Vector3()
    const fwd = new T.Vector3()
    const rightV = new T.Vector3()
    const sampleOut = {}
    let camInit = false

    function applyWeatherLighting() {
      campus.setLighting?.(0, 2)
      snowPts.visible = weather !== 'day'
      if (campus.scene.fog) {
        campus.scene.fog.color.setHex(weather === 'storm' ? 0xd2e1ee : 0xe4eff8)
        campus.scene.fog.density = weather === 'storm' ? 0.0024 : 0.0011
      }
    }

    function startRun(nextMode = mode) {
      mode = nextMode
      for (const b of top.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === mode)
      dropBtn.textContent = DROP_NAMES[startRunIdx]
      mLbl.textContent = mode === 'speed' ? 'C区俯冲用时' : '特技总分'
      sLbl.textContent = mode === 'speed' ? '红蓝旗门' : '最近动作'
      const c8EntryHdg = Math.atan2(-snX, snZ) // heading directly north-northwest into C8 4F south open window!
      const sp = startRunIdx === 0
        ? { x: 0.0, z: 14.5, y: 12.2, hdg: 0.0 }
        : startRunIdx === 1
          ? { x: swX + snX * 24, z: swZ + snZ * 24, y: 18.8, hdg: c8EntryHdg }
          : { x: -50.0, z: -47.5, y: 6.0, hdg: Math.PI / 2 }
      s.x = sp.x; s.d = -sp.z; s.y = surfaceHeight(sp.x, sp.z, sp.y + 1.0)
      s.heading = sp.hdg; s.speed = startRunIdx === 1 ? 12.5 : 8.5
      s.vx = Math.sin(sp.hdg) * s.speed; s.vz = -Math.cos(sp.hdg) * s.speed; s.vy = 0
      s.edge = 0; s.turn = 0; s.lean = 0; s.brake = 0; s.skid = 0; s.crouch = 0
      s.grounded = true; s.airTime = 0; s.spin = 0; s.flip = 0; s.spinRate = 0; s.flipRate = 0
      s.grab = ''; s.grabMix = 0; s.grabsUsed.clear()
      s.board = useBoard; s.crashed = false; s.t = 0; s.events = []
      trailPos.fill(-999); trailGeo.attributes.position.needsUpdate = true
      nextGate = 0; gatesHit = 0; trickTotal = 0; lastTrickLabel = '—'; finished = false; camInit = false; wasInC8 = false
      for (const g of gates) {
        g.passed = false
        g.flag.material.opacity = mode === 'speed' ? 0.36 : 0.12
        g.grp.visible = mode === 'speed' && startRunIdx === 0
      }
      applyWeatherLighting()
      banner(startRunIdx === 1
        ? '🪟 C8 四楼冲窗实心雪坡：直冲敞开南窗进入积雪覆盖的 C8 四楼，左转可从西窗飞跃落地！'
        : startRunIdx === 0
          ? '🎿 C5/C9 峡谷实心雪坡（无围栏）：俯冲 17 米进地下广场 B1，按 V 可直飞 C8 四楼雪坡！'
          : '🏂 西大台阶实心雪坡出发：俯冲西侧下沉广场雪池！', 3.0)
    }

    for (const b of top.querySelectorAll('[data-mode]')) ctx.on(b, 'click', () => { wakeAudio(); startRun(b.dataset.mode) })
    ctx.on(top.querySelector('[data-c8drop]'), 'click', () => { wakeAudio(); startRunIdx = 1; startRun('freestyle') })
    ctx.on(dropBtn, 'click', () => { wakeAudio(); startRunIdx = (startRunIdx + 1) % 3; startRun(mode) })
    const gearBtn = top.querySelector('[data-gear]')
    ctx.on(gearBtn, 'click', () => { wakeAudio(); useBoard = !useBoard; s.board = useBoard; gearBtn.textContent = useBoard ? '装备: 单板' : '装备: 双板' })
    const camBtn = top.querySelector('[data-cam]')
    const camList = ['chase', 'helmet', 'side']
    const camName = { chase: '跟拍', helmet: '头盔 FPV', side: '低角跟拍' }
    const cycleCam = () => { camMode = camList[(camList.indexOf(camMode) + 1) % camList.length]; camBtn.textContent = `视角: ${camName[camMode]}`; camInit = false }
    ctx.on(camBtn, 'click', cycleCam)
    ctx.action({ KeyC: 'cam', KeyR: 'reset', KeyV: 'c8' }, act => {
      if (act === 'cam') cycleCam()
      else if (act === 'c8') { startRunIdx = 1; startRun('freestyle') }
      else startRun(mode)
    })
    ctx.on(top.querySelector('[data-reset]'), 'click', () => startRun(mode))
    const muteBtn = top.querySelector('[data-mute]')
    ctx.on(muteBtn, 'click', () => { muted = !muted; muteBtn.textContent = muted ? '🔇' : '🔊'; if (!muted) wakeAudio() })

    startRun(mode)

    return {
      tick(dt) {
        if (finished) return
        if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.d)) { startRun(mode); return }
        clock += dt
        s.t += dt
        s.events.length = 0

        const steerIn = Math.max(-1, Math.min(1, keys.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + stick.x))
        const gasIn = Math.max(0, Number(keys.down('KeyW', 'ArrowUp')), -Math.min(0, stick.y))
        const brkIn = Math.max(0, Number(keys.down('KeyS', 'ArrowDown')), Math.max(0, stick.y))
        const jumpHeld = keys.down('Space') || touchJump
        const wantGrab = keys.down('ShiftLeft', 'ShiftRight', 'KeyE') || touchGrab

        s.turn = T.MathUtils.damp(s.turn, steerIn, 12, dt)
        s.lean = T.MathUtils.damp(s.lean, gasIn - brkIn * 0.8, 9, dt)
        s.brake = T.MathUtils.damp(s.brake, brkIn, 10, dt)
        s.rebound = Math.max(0, s.rebound - dt * 3.5)
        s.sink = Math.max(0, s.sink - dt * 4.0)

        if (s.grounded) {
          const turnRate = (2.35 / (1 + s.speed * 0.024)) * (1 + brkIn * 0.45)
          s.heading += s.turn * turnRate * dt
          s.edge = T.MathUtils.damp(s.edge, s.turn * (0.45 + Math.min(0.55, s.speed / 26)), 10, dt)
          s.skid = T.MathUtils.damp(s.skid, brkIn > 0.2 ? s.turn * 0.55 : s.turn * 0.14, 9, dt)

          const slopeDown = -(s.dx * Math.sin(s.heading) + s.dd * Math.cos(s.heading))
          const gravBoost = Math.max(-4.5, Math.min(14.0, slopeDown * 18.5))
          const targetMax = 28.0
          if (gasIn > 0.05) {
            s.speed = Math.min(targetMax, s.speed + (13.5 * gasIn + Math.max(0, gravBoost)) * dt)
          } else if (brkIn > 0.05) {
            s.speed = Math.max(0, s.speed - (18.0 * brkIn) * dt)
          } else {
            s.speed = Math.max(3.5, Math.min(targetMax, s.speed + gravBoost * dt) * Math.exp(-0.20 * dt))
          }
          if (Math.abs(s.turn) > 0.32 && s.speed > 6 && Math.random() < 0.72) {
            const side = -Math.sign(s.turn)
            emitSpray(s.x, s.y, -s.d, Math.cos(s.heading) * side * 3.0, 1.4, Math.sin(s.heading) * side * 3.0, brkIn > 0.2 ? 3 : 2)
          }

          const wantVx = Math.sin(s.heading) * s.speed
          const wantVz = -Math.cos(s.heading) * s.speed
          const grip = brkIn > 0.2 ? 4.8 : 9.2
          s.vx = T.MathUtils.damp(s.vx, wantVx, grip, dt)
          s.vz = T.MathUtils.damp(s.vz, wantVz, grip, dt)

          if (jumpHeld) {
            chargeT = Math.min(0.45, chargeT + dt)
            s.crouch = T.MathUtils.damp(s.crouch, 0.85, 14, dt)
          } else if (prevJumpHeld) {
            const onK = kickerBonus(s.x, -s.d) > 0.1
            const pop = 6.4 + chargeT * 7.5 + (onK ? 3.2 : 0)
            s.vy = pop; s.grounded = false; s.airTime = 0; s.crouch = 0; chargeT = 0
            s.events.push({ type: 'takeoff', pop })
            emitSpray(s.x, s.y, -s.d, 0, 2.2, 0, 10)
          } else {
            s.crouch = T.MathUtils.damp(s.crouch, 0, 10, dt)
            chargeT = 0
          }
          if (wantGrab) grabIndex = (grabIndex + 1) % GRABS.length
        } else {
          s.airTime += dt
          s.vy -= 14.5 * dt
          s.spinRate = steerIn * 6.4
          s.flipRate = (gasIn - brkIn) * 5.6
          s.spin += s.spinRate * dt
          s.flip += s.flipRate * dt
          if (wantGrab) {
            const gName = GRABS[grabIndex]
            if (s.grab !== gName) {
              s.previousGrab = s.grab; s.grab = gName; s.grabsUsed.add(gName)
              banner(`🏂 ${GRAB_ZH[gName] || gName}`, 0.9)
            }
            s.grabMix = T.MathUtils.damp(s.grabMix, 1, 14, dt)
          } else {
            s.grabMix = T.MathUtils.damp(s.grabMix, 0, 12, dt)
          }
        }
        prevJumpHeld = jumpHeld

        // Anti-clipping building collision with explicit C8 4F open-window & elevated snow-ramp clearance!
        const nx = s.x + s.vx * dt
        const nz = -s.d + s.vz * dt
        const inC8Now = insideC8FourthFloor(nx, s.y, nz)
        const atC8Win = nearC8OpenWindow(nx, s.y, nz) || nearC8OpenWindow(s.x, s.y, -s.d)
        const onHighRamp = s.y > 14.4 && !inC8Now && Math.hypot(nx - swX, nz - swZ) < 38
        const nextSurfY = surfaceHeight(nx, nz, s.y + 2.2)
        const checkH = Math.max(s.y, nextSurfY) + 0.65
        const blockX = !inC8Now && !atC8Win && !onHighRamp && hit(nx, -s.d, checkH)
        const blockZ = !inC8Now && !atC8Win && !onHighRamp && hit(s.x, nz, checkH)
        if (!blockX) s.x = Math.max(-165, Math.min(115, nx))
        else s.vx *= -0.2
        if (!blockZ) s.d = -Math.max(-155, Math.min(60, nz))
        else s.vz *= -0.2

        // Inside C8 4F: keep rider cleanly inside the room walls except through the 3 open windows!
        const nowInC8 = insideC8FourthFloor(s.x, s.y, -s.d)
        if (nowInC8 && !wasInC8) {
          trickTotal += 600
          lastTrickLabel = '穿窗冲入 C8 四楼 +600'
          banner('❄ 成功冲入积雪覆盖的 C8 四楼室内！左转可从西窗飞跃落地！', 2.6)
          rfAudio.cue('gate')
        }
        wasInC8 = nowInC8

        sampleOut.y = s.y
        sampleCampus(s.x, s.d, sampleOut)
        s.dx = sampleOut.dx; s.dd = sampleOut.dd; s.surface = sampleOut.surface; s.depth = sampleOut.depth
        s.pitch = Math.atan2(-(s.dx * Math.sin(s.heading) + s.dd * Math.cos(s.heading)), 1)

        if (s.grounded) {
          const prevY = s.y
          if (sampleOut.y < prevY - 0.5 && s.speed > 7) {
            // Smooth drop off any snow ledge or out C8 4F west open window!
            s.grounded = false; s.airTime = 0
            s.vy = Math.max(2.5, Math.min(9.5, s.speed * 0.22))
            s.events.push({ type: 'takeoff', pop: s.vy })
            emitSpray(s.x, prevY, -s.d, 0, 2.0, 0, 12)
          } else {
            s.y = sampleOut.y
            if (s.speed > 3.5) {
              const rx = Math.cos(s.heading) * (useBoard ? 0.08 : 0.19)
              const rz = Math.sin(s.heading) * (useBoard ? 0.08 : 0.19)
              const p = trailIdx * 6
              trailPos[p] = s.x - rx; trailPos[p + 1] = s.y + 0.05; trailPos[p + 2] = -s.d - rz
              trailPos[p + 3] = s.x + rx; trailPos[p + 4] = s.y + 0.05; trailPos[p + 5] = -s.d + rz
              trailIdx = (trailIdx + 1) % TRAIL_MAX
              trailGeo.attributes.position.needsUpdate = true
            }
          }
        } else {
          s.y += s.vy * dt
          if (nowInC8 && s.y > C8_CEIL_Y - 1.6) { s.y = C8_CEIL_Y - 1.6; s.vy = Math.min(0, s.vy) }
          if (s.y <= sampleOut.y) {
            const impact = Math.abs(s.vy)
            s.y = sampleOut.y; s.vy = 0; s.grounded = true
            s.sink = Math.min(1, impact / 12); s.rebound = 0.7
            const spinDeg = Math.round(Math.abs(s.spin) * 180 / Math.PI / 180) * 180
            const flipCnt = Math.round(Math.abs(s.flip) / (Math.PI * 1.6))
            const grabCnt = s.grabsUsed.size
            if (s.airTime > 0.3 && (spinDeg >= 180 || flipCnt >= 1 || grabCnt >= 1 || impact > 11)) {
              const pts = Math.round(s.airTime * 160 + spinDeg * 1.5 + flipCnt * 500 + grabCnt * 280)
              trickTotal += pts
              const parts = []
              if (flipCnt > 0) parts.push(flipCnt > 1 ? '双空翻' : '空翻')
              if (spinDeg >= 180) parts.push(`${spinDeg}°`)
              if (grabCnt > 0) parts.push(GRAB_ZH[[...s.grabsUsed][0]] || '抓板')
              lastTrickLabel = parts.join(' + ') || '高空飞跃'
              banner(`✨ ${lastTrickLabel} 完美落地  +${pts}`, 2.0)
              s.speed = Math.min(28, s.speed + 2.0)
            }
            s.events.push({ type: 'land', airTime: s.airTime, impact, grade: 'stomped' })
            emitSpray(s.x, s.y, -s.d, 0, 2.0, 0, 14)
            s.spin = 0; s.flip = 0; s.spinRate = 0; s.flipRate = 0
            s.grab = ''; s.grabMix = 0; s.grabsUsed.clear(); s.airTime = 0
          }
        }

        // Slalom gate checks
        if (mode === 'speed' && startRunIdx === 0 && nextGate < gates.length) {
          const g = gates[nextGate]
          if (Math.hypot(s.x - g.x, -s.d - g.z) < 5.5) {
            g.passed = true
            g.flag.material.opacity = 0.06
            gatesHit++; nextGate++
            s.speed = Math.min(28, s.speed + 2.2)
            rfAudio.cue('gate')
            if (nextGate >= gates.length) {
              finished = true
              rfAudio.update(s, dt, { sound: false })
              const bestKey = `bestCZoneSki:${useBoard ? 'board' : 'skis'}`
              const best = Math.min(s.t, ctx.store.get(bestKey, Infinity))
              ctx.store.set(bestKey, best)
              ctx.finish(`🏁 C 区楼群 & 地下广场滑雪完赛 · ${s.t.toFixed(2)}s（${gatesHit}/${gates.length} 旗门）· 最佳 ${best.toFixed(2)}s`)
              return
            }
          }
        }

        if (snowPts.visible) {
          const sArr = snowGeo.attributes.position.array
          for (let i = 0; i < SNOW_N; i++) {
            let x = sArr[i * 3] - dt * 2.0
            let y = sArr[i * 3 + 1] - dt * 3.8
            let z = sArr[i * 3 + 2] + dt * 1.0
            if (y < s.y - 2) {
              x = s.x + (Math.random() - 0.5) * 54
              y = s.y + 13 + Math.random() * 12
              z = -s.d + (Math.random() - 0.5) * 54
            }
            sArr[i * 3] = x; sArr[i * 3 + 1] = y; sArr[i * 3 + 2] = z
          }
          snowGeo.attributes.position.needsUpdate = true
        }
        for (let i = 0; i < SPRAY_N; i++) {
          if (sprayLife[i] > 0) {
            sprayLife[i] -= dt
            sprayPos[i * 3] += sprayVel[i * 3] * dt
            sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * dt
            sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * dt
            sprayVel[i * 3 + 1] -= 6.5 * dt
          } else {
            sprayPos[i * 3 + 1] = -999
          }
        }
        sprayGeo.attributes.position.needsUpdate = true

        // Camera framing with anti-clipping pull-in inside C8 4F ceiling!
        fwd.set(Math.sin(s.heading), 0, -Math.cos(s.heading))
        rightV.set(Math.cos(s.heading), 0, Math.sin(s.heading))
        if (camMode === 'helmet') {
          camera.position.set(s.x + fwd.x * 0.15, s.y + 1.58, -s.d + fwd.z * 0.15)
          camLook.set(s.x + fwd.x * 20, s.y + 1.0 + Math.sin(s.pitch) * 6, -s.d + fwd.z * 20)
          camera.lookAt(camLook)
          camera.fov = T.MathUtils.damp(camera.fov, 82 + s.speed * 0.35, 6, dt)
        } else {
          const inTight = nowInC8 || atC8Win
          const back = inTight ? 3.8 : (camMode === 'side' ? 4.3 : 5.5 + Math.min(1.3, s.speed * 0.05))
          const up = inTight ? 1.75 : (camMode === 'side' ? 1.85 : 2.65)
          const lat = !inTight && camMode === 'side' ? 2.2 : 0
          wantPos.set(s.x - fwd.x * back + rightV.x * lat, s.y + up, -s.d - fwd.z * back + rightV.z * lat)
          if (nowInC8 && wantPos.y > C8_CEIL_Y - 0.5) wantPos.y = C8_CEIL_Y - 0.5
          wantLook.set(s.x + fwd.x * 9, s.y + 0.95, -s.d + fwd.z * 9)
          if (!camInit) { camPos.copy(wantPos); camLook.copy(wantLook); camInit = true }
          else {
            camPos.lerp(wantPos, 1 - Math.exp(-dt * 10))
            camLook.lerp(wantLook, 1 - Math.exp(-dt * 13))
          }
          camera.position.copy(camPos)
          camera.lookAt(camLook)
          camera.fov = T.MathUtils.damp(camera.fov, 72 + s.speed * 0.3, 6, dt)
        }
        camera.updateProjectionMatrix()

        rider.update(s, camMode === 'helmet', sampleCampus, kit, 18, clock, camera)
        rfAudio.update(s, dt, { sound: !muted, weather, mode: camMode === 'helmet' ? 'helmet' : 'chase' })

        hudTimer += dt
        if (hudTimer >= 0.08) {
          hudTimer = 0
          const kmh = Math.round(s.speed * 3.6)
          const loc = nowInC8 ? '❄ C8 四楼雪覆室内' : s.y < -2.2 ? '地下广场 B1' : -s.d < -78 ? 'C8 广场' : 'C5/C9 雪坡'
          spdEl.textContent = `${kmh} km/h`
          mainEl.textContent = mode === 'speed' ? `${s.t.toFixed(1)} s` : `${trickTotal}`
          subEl.textContent = mode === 'speed' ? `${gatesHit} / ${gates.length}` : lastTrickLabel
          locEl.textContent = loc
          ctx.status(`${loc} · ${kmh} km/h · ${mode === 'speed' ? `旗门 ${gatesHit}/${gates.length}` : `特技 ${trickTotal}`}`)
        }
      },
    }
  })
}

export default defineTemplate(config, {
  category: '三维极限运动',
  tagline: '实心无围栏 C5/C9 峡谷雪坡俯冲地下广场 B1，更可沿着高空雪坡直接穿窗冲入积雪覆盖的 C8 四楼室内再从西窗飞跃落地！',
  controls: 'W 加速 · A/D 刻滑/转体 · S 甩雪刹车 · Space 起跳 · Shift/E 7种抓板 · V 冲入 C8 四楼 · C 切视角 · R 重开',
  setup: mountCampusSki,
})
