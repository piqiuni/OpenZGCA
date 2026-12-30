// Fast headless Node extractor (--skip-canvas mode).
// Produces the same binary batch + metadata layout as harness.js without browser Canvas baking.
import fs from 'node:fs'
import path from 'node:path'

const outDir = process.argv[2]
if (!outDir) {
  console.error('Usage: node tools/usd/extract_node.mjs <temp-dir>')
  process.exit(1)
}
fs.mkdirSync(path.join(outDir, 'batches'), { recursive: true })
fs.mkdirSync(path.join(outDir, 'textures'), { recursive: true })

// Minimal Canvas2D + Image stub so procedural modules execute purely in Node.
const noop = () => {}
const fakeCtx = new Proxy({
  createLinearGradient: () => ({ addColorStop: noop }),
  createRadialGradient: () => ({ addColorStop: noop }),
  createPattern: () => ({}),
  createImageData: (w, h) => ({ data: new Uint8ClampedArray(Math.max(1, (w || 1) * (h || 1) * 4)), width: w || 1, height: h || 1 }),
  getImageData: (_, __, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, (w || 1) * (h || 1) * 4)), width: w || 1, height: h || 1 }),
  measureText: t => ({ width: String(t || '').length * 10 }),
}, {
  get(target, prop) {
    if (prop in target) return target[prop]
    return noop
  },
  set() { return true },
})
globalThis.document = {
  createElement: () => ({ width: 256, height: 256, getContext: () => fakeCtx }),
}
globalThis.location = { search: '?quality=high' }

const {
  batches, obstacles, paths, footprints,
} = await import('../../src/maps/zgca/model/src/geometry.js')
const { marks } = await import('../../src/maps/zgca/model/src/marks.js')
marks.plaque = marks.academy = marks.a = { height: 1, width: 1 }
const { campus } = await import('../../src/maps/zgca/model/src/site.js')
const { district } = await import('../../src/maps/zgca/model/src/context.js')
const { basement, floorY } = await import('../../src/maps/zgca/model/src/courtPlan.js')
const { northVoid } = await import('../../src/maps/zgca/model/src/lowerNorth.js')
const { dVoids, dBasement } = await import('../../src/maps/zgca/model/src/dPlan.js')
const { joyVoid, joyBottom } = await import('../../src/maps/zgca/model/src/joyPlan.js')
const { worldBoundary, northAzimuth, MAP_EAST_ANGLE } = await import('../../src/maps/zgca/model/src/region-plan.js')
const { courtLevels } = await import('../../src/maps/zgca/model/src/court-levels.js')

const { at: c2At, A: c2A, B: c2B, level: c2Level, height: c2Height, beginLight: c2BeginLight } = await import('../../src/maps/zgca/model/c2/build.js')
const { apartments: c2Apartments } = await import('../../src/maps/zgca/model/c2/upper.js')
const { floorNumber: c2FloorNumber } = await import('../../src/maps/zgca/model/c2/fixtures.js')
const { groundHall: c2GroundHall, groundLink: c2GroundLink, gates: c2Gates } = await import('../../src/maps/zgca/model/c2/lobby.js')
const { stairs: c2Stairs } = await import('../../src/maps/zgca/model/c2/stairs.js')
const { gateRows: c2GateRows } = await import('../../src/maps/zgca/model/c2/layout.js')

const SKIP_MATS = new Set(['sky', 'hill', 'shade'])
const HALL_PARTS = new Set(['C5 · 5301', 'C7 · assembly', 'C7 · seminar', 'C8 · exhibition'])
const HALL_MAT_RE = /^(?:D3-|D5-|C7-|ceilingUnits|exhibits|pennant|cove|loungeGlass|welcomeEvent|terrazzo|eventBoard|assembly|education|convocation)/

function classifyBatch(domain, part, k) {
  if (domain === 'c2_interior') return 'c2_interior'
  if (HALL_PARTS.has(part)) return 'procedural_halls'
  if ((part === 'D3' || part === 'D5') && HALL_MAT_RE.test(k)) return 'procedural_halls'
  if (k === 'leaf' || k === 'willow') return 'vegetation'
  if (/^C[1-9]|^Sunken courtyard|^Entrance garden|^Skywalk · (?:main|stairs|spur)/.test(part)) return 'campus_c'
  if (/^D[1-9 ]|^D grounds|^West field/.test(part)) return 'campus_d'
  if (/Joy City|North · Joy/.test(part)) return 'joy_city'
  if (/^Paving$|^District streets$|^Detail roads$|^Outer roads$|^Region · road$|^Palace roads$|^District$/.test(part)) return 'streets_roads'
  return 'surround_context'
}

function snapshotBatches(domain) {
  const out = []
  for (const [key, b] of batches.entries()) {
    if (!b.i.length || SKIP_MATS.has(b.k)) continue
    out.push({
      domain,
      group: classifyBatch(domain, b.part, b.k),
      key,
      part: b.part,
      k: b.k,
      p: new Float32Array(b.p),
      n: new Float32Array(b.n),
      u: new Float32Array(b.u),
      c: new Float32Array(b.c),
      i: new Uint32Array(b.i),
    })
  }
  return out
}

campus()
district(false)
const outdoorObsCount = obstacles.length
const outdoorPathCount = paths.length
const exteriorBatches = snapshotBatches('exterior')
const outdoorObstacles = obstacles.slice(0, outdoorObsCount)
const outdoorPaths = paths.slice(0, outdoorPathCount)
const outdoorFootprints = footprints.slice()

// Build C2 1-6F interior
batches.clear()
const obStart = obstacles.length
const pathStart = paths.length
c2BeginLight()
c2Level(3)
c2Apartments()
const std = []
for (const [, b] of batches.entries()) {
  if (!b.i.length) continue
  std.push({ part: b.part, k: b.k, p: b.p.slice(), n: b.n.slice(), u: b.u.slice(), c: b.c.slice(), i: b.i.slice() })
}
const c2BaseObs = obstacles.slice(obStart)
const c2BasePaths = paths.slice(pathStart)
const replicated = []
for (const n of [2, 4, 5, 6]) {
  const dy = c2Height(n) - c2Height(3)
  for (const s of std) {
    const pCopy = new Float32Array(s.p)
    for (let j = 1; j < pCopy.length; j += 3) pCopy[j] += dy
    replicated.push({
      domain: 'c2_interior',
      group: 'c2_interior',
      key: `C2 interior ${n}|${s.k}`,
      part: `C2 interior ${n}`,
      k: s.k,
      p: pCopy,
      n: new Float32Array(s.n),
      u: new Float32Array(s.u),
      c: new Float32Array(s.c),
      i: new Uint32Array(s.i),
    })
  }
  for (const o of c2BaseObs) obstacles.push({ ...o, base: o.base + dy, top: o.top + dy })
  for (const p of c2BasePaths) paths.push({ ...p, y: p.y + dy, end: p.end + dy })
}
for (const n of [2, 3, 4, 5, 6]) {
  c2Level(n)
  c2At(...c2A, () => {
    c2FloorNumber(n)
    if (n === 6) c2Gates(...c2GateRows[6])
  })
  c2Stairs(n)
}
c2BeginLight()
c2Level(1)
c2At(...c2A, () => {
  c2GroundHall()
  c2GroundLink()
  c2FloorNumber(1)
})
c2Stairs(1)
const c2Batches = [...replicated, ...snapshotBatches('c2_interior')]
const allBatches = [...exteriorBatches, ...c2Batches]

// Copy static source images for non-canvas fallback (Python converts webp -> jpg/png).
const staticMap = {
  regionGround: 'src/maps/zgca/model/src/region-color.webp',
  road: 'src/maps/zgca/model/src/road.webp',
  lawn: 'src/maps/zgca/model/src/lawn.webp',
}
const matMeta = {}
const usedKinds = new Set(allBatches.map(b => b.k))
for (const k of usedKinds) {
  if (SKIP_MATS.has(k)) continue
  const isGlass = k === 'glass' || k === 'rail' || k === 'loungeGlass' || k === 'poolWater'
  const info = {
    kind: k,
    hasMap: false,
    textureFile: null,
    hasAlpha: false,
    width: 0,
    height: 0,
    transparent: isGlass,
    opacity: k === 'rail' ? 0.25 : k === 'glass' ? 0.35 : 1.0,
    alphaTest: k === 'leaf' || k === 'willow' ? 0.22 : 0,
    doubleSided: k === 'rail' || k === 'leaf' || k === 'willow' || k.startsWith('c2'),
    vertexColors: k !== 'regionGround',
    color: [1, 1, 1],
    wrapRepeat: k === 'road' || k === 'lawn' || k === 'pave' || k === 'roof',
    emissive: k === 'lit' || k === 'c2lit' ? [1, 0.95, 0.85] : [0, 0, 0],
    isUnlit: false,
    isSignOrDecal: false,
  }
  if (staticMap[k] && fs.existsSync(staticMap[k])) {
    const destName = `static_${k}.webp`
    fs.copyFileSync(staticMap[k], path.join(outDir, 'textures', destName))
    info.hasMap = true
    info.textureFile = destName
    info.wrapRepeat = k !== 'regionGround'
  }
  matMeta[k] = info
}

const batchIndex = []
for (let idx = 0; idx < allBatches.length; idx++) {
  const b = allBatches[idx]
  const id = `b_${String(idx).padStart(4, '0')}`
  const total = b.p.byteLength + b.n.byteLength + b.u.byteLength + b.c.byteLength + b.i.byteLength
  const buf = Buffer.allocUnsafe(total)
  let off = 0
  for (const arr of [b.p, b.n, b.u, b.c, b.i]) {
    Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).copy(buf, off)
    off += arr.byteLength
  }
  fs.writeFileSync(path.join(outDir, 'batches', `${id}.bin`), buf)
  batchIndex.push({
    id,
    domain: b.domain,
    group: b.group,
    key: b.key,
    part: b.part,
    k: b.k,
    vertexCount: b.p.length / 3,
    uvCount: b.u.length / 2,
    indexCount: b.i.length,
    hasColors: b.c.length === b.p.length,
  })
}

const meta = {
  mode: 'skip-canvas',
  northAzimuthRad: northAzimuth,
  mapEastAngleRad: MAP_EAST_ANGLE,
  courtLevels,
  voids: {
    basement: { polygon: basement, floorY },
    northVoid: { polygon: northVoid, floorY: -4.65 },
    dVoids: dVoids.map(poly => ({ polygon: poly, floorY: dBasement })),
    joyVoid: { polygon: joyVoid, floorY: joyBottom },
  },
  worldBoundary,
  materials: matMeta,
  batches: batchIndex,
  outdoorObstacles,
  outdoorPaths,
  outdoorFootprints,
  c2Obstacles: obstacles.slice(obStart),
  c2Paths: paths.slice(pathStart),
  c2Pose: { A: c2A, B: c2B },
}
fs.writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta))
console.log(`extract_node: ${batchIndex.length} batches, ${Object.keys(matMeta).length} materials, ${outdoorObstacles.length} outdoor obstacles`)
