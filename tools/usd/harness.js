import * as T from 'three'
import {
  batches, mats, obstacles, paths, footprints, decals, setViewerLite, rnd, pick,
} from '../../src/maps/zgca/model/src/geometry.js'
import { loadDetailSurfaces, materials, renderer } from '../../src/maps/zgca/model/src/light.js'
import { decoded } from '../../src/maps/zgca/model/src/surfaces.js'
import { loadMarks } from '../../src/maps/zgca/model/src/marks.js'
import { leafMap } from '../../src/maps/zgca/model/src/garden.js'
import { campus } from '../../src/maps/zgca/model/src/site.js'
import { district } from '../../src/maps/zgca/model/src/context.js'
import { basement, floorY } from '../../src/maps/zgca/model/src/courtPlan.js'
import { northVoid } from '../../src/maps/zgca/model/src/lowerNorth.js'
import { dVoids, dBasement } from '../../src/maps/zgca/model/src/dPlan.js'
import { joyVoid, joyBottom } from '../../src/maps/zgca/model/src/joyPlan.js'
import { worldBoundary, northAzimuth, MAP_EAST_ANGLE } from '../../src/maps/zgca/model/src/region-plan.js'
import { courtLevels } from '../../src/maps/zgca/model/src/court-levels.js'

import { at as c2At, A as c2A, B as c2B, level as c2Level, height as c2Height, beginLight as c2BeginLight } from '../../src/maps/zgca/model/c2/build.js'
import { apartments as c2Apartments } from '../../src/maps/zgca/model/c2/upper.js'
import { floorNumber as c2FloorNumber } from '../../src/maps/zgca/model/c2/fixtures.js'
import { groundHall as c2GroundHall, groundLink as c2GroundLink, gates as c2Gates } from '../../src/maps/zgca/model/c2/lobby.js'
import { stairs as c2Stairs } from '../../src/maps/zgca/model/c2/stairs.js'
import { gateRows as c2GateRows } from '../../src/maps/zgca/model/c2/layout.js'

const statusEl = document.getElementById('status')
const setStatus = msg => { statusEl.textContent = msg; console.log('[usd-harness]', msg) }

const params = new URLSearchParams(location.search)
const INGEST = params.get('ingest') || '/__export'

const SKIP_MATS = new Set(['sky', 'hill', 'shade'])
const HALL_PARTS = new Set([
  'C5 · 5301', 'C7 · assembly', 'C7 · seminar', 'C8 · exhibition',
])
const HALL_MAT_RE = /^(?:D3-|D5-|C7-|ceilingUnits|exhibits|pennant|cove|loungeGlass|welcomeEvent|terrazzo|eventBoard|assembly|education|convocation)/

async function postJson(path, data) {
  const res = await fetch(`${INGEST}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error(`POST ${path} failed: ${res.status}`)
  return res.json()
}

async function postBinary(path, buffer, headers = {}) {
  const res = await fetch(`${INGEST}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...headers },
    body: buffer,
  })
  if (!res.ok) throw new Error(`POST ${path} failed: ${res.status}`)
  return res.json()
}

function classifyBatch(domain, part, k) {
  if (domain === 'c2_interior') return 'c2_interior'
  if (HALL_PARTS.has(part)) return 'procedural_halls'
  if ((part === 'D3' || part === 'D5') && HALL_MAT_RE.test(k)) return 'procedural_halls'
  if (k === 'leaf' || k === 'willow') return 'vegetation'
  if (/^C[1-9]|^Sunken courtyard|^Entrance garden|^Paving$|^Skywalk · (?:main|stairs|spur)/.test(part)
      && part !== 'Paving') return 'campus_c'
  if (/^D[1-9 ]|^D grounds|^West field/.test(part)) return 'campus_d'
  if (/Joy City|North · Joy/.test(part)) return 'joy_city'
  if (/^Paving$|^District streets$|^Detail roads$|^Outer roads$|^Region · road$|^Palace roads$|^District$/.test(part)) {
    return 'streets_roads'
  }
  return 'surround_context'
}

function hasAlphaPixels(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) return true
  }
  return false
}

function extractTextureInfo(mat) {
  const map = mat?.map
  if (!map?.image) return null
  const img = map.image
  const w = img.naturalWidth || img.width || 0
  const h = img.naturalHeight || img.height || 0
  if (!w || !h) return null
  const maxDim = 2048
  const scale = Math.min(1, maxDim / Math.max(w, h))
  const tw = Math.max(1, Math.round(w * scale))
  const th = Math.max(1, Math.round(h * scale))
  const c = document.createElement('canvas')
  c.width = tw
  c.height = th
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0, tw, th)
  const alpha = hasAlphaPixels(ctx, tw, th)
  return { canvas: c, width: tw, height: th, hasAlpha: alpha }
}

async function canvasToBytes(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) return reject(new Error('canvas.toBlob failed'))
      blob.arrayBuffer().then(resolve, reject)
    }, mime, quality)
  })
}

function isOpaque(mat, key) {
  if (key === 'glass' || key === 'rail' || key === 'loungeGlass' || key === 'poolWater') return false
  if (mat.transparent && (mat.opacity ?? 1) < 0.99) return false
  return true
}

function snapshotBatches(domain) {
  const out = []
  for (const [key, b] of batches.entries()) {
    if (!b.i.length) continue
    if (SKIP_MATS.has(b.k)) continue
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

function buildC2Batches() {
  // Mirror interior.js floor replication while keeping plain geometry batches.
  batches.clear()
  const obStart = obstacles.length
  const pathStart = paths.length

  c2BeginLight()
  c2Level(3)
  c2Apartments()
  const standardSnapshot = []
  for (const [, b] of batches.entries()) {
    if (!b.i.length) continue
    standardSnapshot.push({
      part: b.part,
      k: b.k,
      p: b.p.slice(),
      n: b.n.slice(),
      u: b.u.slice(),
      c: b.c.slice(),
      i: b.i.slice(),
    })
  }
  const c2BaseObstacles = obstacles.slice(obStart)
  const c2BasePaths = paths.slice(pathStart)

  const replicated = []
  for (const n of [2, 4, 5, 6]) {
    const dy = c2Height(n) - c2Height(3)
    for (const s of standardSnapshot) {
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
    for (const o of c2BaseObstacles) obstacles.push({ ...o, base: o.base + dy, top: o.top + dy })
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

  const rest = snapshotBatches('c2_interior')
  return {
    batches: [...replicated, ...rest],
    obstacles: obstacles.slice(obStart),
    paths: paths.slice(pathStart),
  }
}

function bakeStoneCanvas(mode) {
  const w = 1024, h = 1024
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const c = cv.getContext('2d')
  c.fillStyle = { pave: '#888a8b', road: '#666573', lawn: '#819055', roof: '#94938f' }[mode] || '#888a8b'
  c.fillRect(0, 0, w, h)
  const photo = decoded[mode]
  if (photo) c.drawImage(photo, 0, 0, w, h)
  if (mode === 'pave' || mode === 'roof') {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x <= (mode === 'roof' ? 16 : 8); x++) {
        const g = (mode === 'roof' ? 149 : pick([197, 201, 204, 205, 211, 215, 217, 193, 192])) + Math.floor(rnd() * 6)
        c.fillStyle = `rgb(${g},${g + 1},${g + 3})`
        const sz = mode === 'roof' ? 64 : 128
        const X = sz * x - (y % 2) * sz * 0.5
        c.fillRect(X + 1, y * 64 + 1, sz - 1, 63)
        c.fillStyle = '#ffffff45'
        c.fillRect(X + 1, y * 64 + 1, sz - 2, 1)
      }
    }
  }
  const im = c.getImageData(0, 0, w, h)
  const a = im.data
  const grain = { pave: 23, lawn: photo ? 21 : 64, road: photo ? 8 : 37, roof: 16 }[mode] || 16
  for (let j = 0; j < a.length; j += 4) {
    const b = (rnd() + rnd() - 1) * grain
    if (photo && mode === 'lawn') {
      const dry = a[j] - a[j + 1] - 14
      a[j] += 16 + 0.47 * dry + b
      a[j + 1] += 47 - 0.67 * dry + b
      a[j + 2] += 27 + b
    } else if (photo && mode === 'road') {
      a[j] += b + 8; a[j + 1] += b + 5; a[j + 2] += b + 6
    } else {
      a[j] += b; a[j + 1] += b; a[j + 2] += b
    }
  }
  c.putImageData(im, 0, 0)
  if (mode === 'lawn') {
    for (let i = 0; i < 35000; i++) {
      c.fillStyle = pick(['#d3d65999', '#ffffaaa0', '#455b3990', '#204b4680'])
      c.fillRect(rnd() * 1024, rnd() * 1024, 1.4, 5)
    }
  }
  return cv
}

function summarizeColor(mat) {
  if (!mat?.color) return [1, 1, 1]
  return [mat.color.r, mat.color.g, mat.color.b]
}

async function run() {
  try {
    setStatus('Loading textures and marks...')
    setViewerLite(false)
    await Promise.all([loadDetailSurfaces(), loadMarks()])
    // Let surfacesReady.then() assign decoded images to regionColorMap / cloudMap.
    await new Promise(r => setTimeout(r, 80))
    const leaves = leafMap()
    materials(leaves)
    // Guarantee rich baked ground/road/roof/lawn textures even when WebGL falls back to SwiftShader (lite=true).
    for (const mode of ['pave', 'road', 'roof', 'lawn']) {
      if (!mats[mode]?.map?.image) {
        const cv = bakeStoneCanvas(mode)
        const tex = new T.CanvasTexture(cv)
        tex.colorSpace = T.SRGBColorSpace
        tex.wrapS = tex.wrapT = T.RepeatWrapping
        if (mats[mode]) mats[mode].map = tex
      }
    }
    if (!mats.regionGround?.map?.image && decoded.regionColor) {
      const tex = new T.Texture(decoded.regionColor)
      tex.colorSpace = T.SRGBColorSpace
      if (mats.regionGround) mats.regionGround.map = tex
    }
    if (!mats.leaf?.map?.image && leaves) {
      if (mats.leaf) mats.leaf.map = leaves
    }

    setStatus('Generating exterior & procedural hall geometry...')
    campus()
    district(false)
    const outdoorObsCount = obstacles.length
    const outdoorPathCount = paths.length
    const exteriorBatches = snapshotBatches('exterior')
    const outdoorObstacles = obstacles.slice(0, outdoorObsCount)
    const outdoorPaths = paths.slice(0, outdoorPathCount)
    const outdoorFootprints = footprints.slice()

    setStatus('Generating C2 procedural interior (1-6F)...')
    const c2 = buildC2Batches()

    const allBatches = [...exteriorBatches, ...c2.batches]
    setStatus(`Captured ${allBatches.length} batches. Extracting Canvas textures...`)

    const matMeta = {}
    const usedKinds = new Set(allBatches.map(b => b.k))
    let texCount = 0
    for (const k of usedKinds) {
      if (SKIP_MATS.has(k)) continue
      const m = mats[k]
      const info = {
        kind: k,
        hasMap: false,
        textureFile: null,
        hasAlpha: false,
        width: 0,
        height: 0,
        transparent: Boolean(m?.transparent),
        opacity: m?.opacity ?? 1,
        alphaTest: m?.alphaTest ?? 0,
        doubleSided: m ? m.side === T.DoubleSide : false,
        vertexColors: m ? Boolean(m.vertexColors) : true,
        color: summarizeColor(m),
        wrapRepeat: m?.map ? (m.map.wrapS === T.RepeatWrapping || m.map.wrapT === T.RepeatWrapping) : false,
        emissive: m?.emissive ? [m.emissive.r, m.emissive.g, m.emissive.b] : [0, 0, 0],
        isUnlit: Boolean(m?.isMeshBasicMaterial),
        isSignOrDecal: k.startsWith('decalAtlas') || k.startsWith('c2print') || ['exhibits', 'welcomeEvent', 'assembly', 'assemblyWall', 'assemblyColumn', 'assemblyRelay', 'convocation', 'education', 'C7-screen', 'D3-wayfinding', 'D3-left', 'D3-post', 'D3-relay', 'ceilingUnits', 'pennant', 'loungeGlass'].includes(k),
      }
      if (m?.map?.image) {
        try {
          const tex = extractTextureInfo(m)
          if (tex) {
            const preferPng = tex.hasAlpha || info.isSignOrDecal || info.alphaTest > 0
            const ext = preferPng ? 'png' : 'jpg'
            const mime = preferPng ? 'image/png' : 'image/jpeg'
            const bytes = await canvasToBytes(tex.canvas, mime, preferPng ? undefined : 0.9)
            const safeName = k.replace(/[^A-Za-z0-9_-]/g, '_')
            const filename = `proc_${safeName}.${ext}`
            await postBinary(`/texture?name=${encodeURIComponent(filename)}`, bytes)
            info.hasMap = true
            info.textureFile = filename
            info.hasAlpha = tex.hasAlpha
            info.width = tex.width
            info.height = tex.height
            texCount++
          }
        } catch (err) {
          console.warn('Texture export failed for', k, err)
        }
      }
      matMeta[k] = info
    }

    setStatus(`Exported ${texCount} textures. Streaming ${allBatches.length} geometry batches...`)
    const batchIndex = []
    for (let idx = 0; idx < allBatches.length; idx++) {
      const b = allBatches[idx]
      const pBytes = new Uint8Array(b.p.buffer, b.p.byteOffset, b.p.byteLength)
      const nBytes = new Uint8Array(b.n.buffer, b.n.byteOffset, b.n.byteLength)
      const uBytes = new Uint8Array(b.u.buffer, b.u.byteOffset, b.u.byteLength)
      const cBytes = new Uint8Array(b.c.buffer, b.c.byteOffset, b.c.byteLength)
      const iBytes = new Uint8Array(b.i.buffer, b.i.byteOffset, b.i.byteLength)
      const total = pBytes.byteLength + nBytes.byteLength + uBytes.byteLength + cBytes.byteLength + iBytes.byteLength
      const packed = new Uint8Array(total)
      let off = 0
      for (const arr of [pBytes, nBytes, uBytes, cBytes, iBytes]) {
        packed.set(arr, off)
        off += arr.byteLength
      }
      const id = `b_${String(idx).padStart(4, '0')}`
      await postBinary(`/batch?id=${id}`, packed.buffer)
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

    const payload = {
      mode: 'playwright',
      rendererLite: Boolean(renderer === null),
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
      c2Obstacles: c2.obstacles,
      c2Paths: c2.paths,
      c2Pose: { A: c2A, B: c2B },
    }
    await postJson('/meta', payload)
    await postJson('/done', { ok: true, batches: batchIndex.length, textures: texCount })
    window.__EXPORT_DONE__ = true
    setStatus(`DONE: ${batchIndex.length} batches, ${texCount} textures.`)
  } catch (err) {
    console.error(err)
    window.__EXPORT_ERROR__ = String(err?.stack || err)
    setStatus(`ERROR: ${err?.message || err}`)
    try { await postJson('/done', { ok: false, error: window.__EXPORT_ERROR__ }) } catch {}
  }
}

run()
