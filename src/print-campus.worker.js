import { Color } from 'three'
import { batches, section, box, flatTris } from './maps/zgca/model/src/geometry.js'
import { loadGroundDeferred } from './maps/zgca/model/src/ground-deferred.js'
import { campusSteps, campusDetailSteps } from './maps/zgca/model/src/site.js'
import { districtSteps } from './maps/zgca/model/src/contextCore.js'
import { detailBuildings } from './maps/zgca/model/src/detailDistrict.js'
import { deck } from './maps/zgca/model/src/sky-plan.js'
import { joyPose } from './maps/zgca/model/src/joyPlan.js'
import { meeting } from './maps/zgca/model/src/seminar.js'
import { surround } from './maps/zgca/model/src/surround.js'
import { campusSolid } from './print-campus-solid.js'

const exterior = new Set(['solid', 'bark', 'roof', 'glass', 'rail', 'lit', 'pave', 'rubber', 'planks', 'pickets', 'lawn', 'road', 'line', 'signStone', 'paint', 'leaf'])
// These three walkway materials use white vertices modulated by a painted texture.
const finish = { rubber: new Color(0xe18b46), planks: new Color(0x80515a), pickets: new Color(0xa35d35) }

// Exact centerline cut points on straight main-skywalk spans, clear of piers.
const D_CUT = { point: [-162.356, -104.572], tangent: [0.8462, 0.5328] }
const C_WEST_CUT = { point: [-101.718, -98.440], tangent: [0.9145, -0.4046] }
const C_EAST_CUT = { point: [131.413, 39.079], tangent: [0.9403, 0.3403] }

function unit2([x, z]) {
  const len = Math.hypot(x, z) || 1
  return [x / len, z / len]
}

function partId(part) {
  const building = /^([CD]\d+)(?:$|-1$| · (?:Apartments|court)$)/.exec(part)
  if (building) return building[1].toLowerCase()
  if (part === 'North · Joy City' || part.startsWith('Joy City ·')) return 'mall'
  if (/^(East ·|Feicui ·)/.test(part)) return 'outer'
  if (/^(Region ·|District|Edges|Outer apron)/.test(part)) return 'district'
  if (part === 'West field') return 'zone-c'
  if (part === 'West · recreation') return 'west-recreation'
  if (/^(D |West )/.test(part)) return 'zone-d'
  if (part.startsWith('Skywalk ·')) return 'walk'
  return 'zone-c'
}

function compactBatch({ k, p, n, c }, id, indices) {
  const ids = new Uint32Array(p.length / 3)
  const index = new Uint32Array(indices.length)
  let count = 0
  for (let j = 0; j < indices.length; j++) {
    const i = indices[j]
    ids[i] ||= ++count
    index[j] = ids[i] - 1
  }
  const position = new Float32Array(count * 3)
  const normal = new Int16Array(count * 3)
  const color = new Uint8Array(count * 3)
  const tint = finish[k]?.toArray() || [1, 1, 1]
  for (let j = 0; j < ids.length; j++) {
    if (!ids[j]) continue
    const t = (ids[j] - 1) * 3
    for (let a = 0; a < 3; a++) {
      const s = j * 3 + a
      position[t + a] = a === 1 ? Math.max(0, p[s]) : p[s]
      normal[t + a] = Math.round(n[s] * 32767)
      color[t + a] = Math.min(255, Math.round(c[s] * tint[a] * 255))
    }
  }
  return { id, kind: k, position, normal, color, index }
}

function clipPolygonHalf(poly, point, normal, sign) {
  const out = []
  let a = poly.at(-1)
  for (const b of poly) {
    const da = sign * ((a.x - point[0]) * normal[0] + (a.z - point[1]) * normal[1])
    const db = sign * ((b.x - point[0]) * normal[0] + (b.z - point[1]) * normal[1])
    if ((da < 0) !== (db < 0)) {
      const f = da / (da - db)
      out.push({
        x: a.x + f * (b.x - a.x),
        y: a.y + f * (b.y - a.y),
        z: a.z + f * (b.z - a.z),
        nx: a.nx + f * (b.nx - a.nx),
        ny: a.ny + f * (b.ny - a.ny),
        nz: a.nz + f * (b.nz - a.nz),
        r: a.r + f * (b.r - a.r),
        g: a.g + f * (b.g - a.g),
        b: a.b + f * (b.b - a.b),
      })
    }
    if (db >= 0) out.push(b)
    a = b
  }
  return out
}

function appendPoly(bucket, poly) {
  if (poly.length < 3) return
  const start = bucket.pos.length / 3
  for (const v of poly) {
    bucket.pos.push(v.x, Math.max(0, v.y), v.z)
    const nLen = Math.hypot(v.nx, v.ny, v.nz) || 1
    bucket.nor.push(
      Math.round(Math.max(-1, Math.min(1, v.nx / nLen)) * 32767),
      Math.round(Math.max(-1, Math.min(1, v.ny / nLen)) * 32767),
      Math.round(Math.max(-1, Math.min(1, v.nz / nLen)) * 32767),
    )
    bucket.col.push(
      Math.min(255, Math.round(v.r * 255)),
      Math.min(255, Math.round(v.g * 255)),
      Math.min(255, Math.round(v.b * 255)),
    )
  }
  for (let j = 2; j < poly.length; j++) bucket.idx.push(start, start + j - 1, start + j)
}

function packBucket(bucket, id, kind, skyway) {
  if (!bucket.idx.length) return null
  return {
    id, kind, skyway,
    position: new Float32Array(bucket.pos),
    normal: new Int16Array(bucket.nor),
    color: new Uint8Array(bucket.col),
    index: new Uint32Array(bucket.idx),
  }
}

// Split a batch in 3D against the vertical plane through `point` with normal `normal`.
// Returns [negativeSide, positiveSide] (each null if empty).
function clipBatchPlane(batch, point, normal, idNeg, idPos, skyway = false, indices = batch.i) {
  const { k, p, n, c } = batch
  const tint = finish[k]?.toArray() || [1, 1, 1]
  const u = unit2(normal)
  const neg = { pos: [], nor: [], col: [], idx: [] }
  const pos = { pos: [], nor: [], col: [], idx: [] }
  const vertex = idx => {
    const o = idx * 3
    return {
      x: p[o], y: p[o + 1], z: p[o + 2],
      nx: n[o], ny: n[o + 1], nz: n[o + 2],
      r: c[o] * tint[0], g: c[o + 1] * tint[1], b: c[o + 2] * tint[2],
    }
  }
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [vertex(indices[t]), vertex(indices[t + 1]), vertex(indices[t + 2])]
    const d0 = (tri[0].x - point[0]) * u[0] + (tri[0].z - point[1]) * u[1]
    const d1 = (tri[1].x - point[0]) * u[0] + (tri[1].z - point[1]) * u[1]
    const d2 = (tri[2].x - point[0]) * u[0] + (tri[2].z - point[1]) * u[1]
    if (d0 <= 0 && d1 <= 0 && d2 <= 0) {
      if (idNeg) appendPoly(neg, tri)
    } else if (d0 >= 0 && d1 >= 0 && d2 >= 0) {
      if (idPos) appendPoly(pos, tri)
    } else {
      if (idNeg) appendPoly(neg, clipPolygonHalf(tri, point, u, -1))
      if (idPos) appendPoly(pos, clipPolygonHalf(tri, point, u, 1))
    }
  }
  return [idNeg ? packBucket(neg, idNeg, k, skyway) : null, idPos ? packBucket(pos, idPos, k, skyway) : null]
}

// Clip the main skywalk sequentially along D_CUT, C_WEST_CUT, and C_EAST_CUT in 3D.
function clipMainSkywalk(batch) {
  const { k, p, n, c, i } = batch
  const tint = finish[k]?.toArray() || [1, 1, 1]
  const buckets = {
    'zone-d': { pos: [], nor: [], col: [], idx: [] },
    'link-cd': { pos: [], nor: [], col: [], idx: [] },
    'zone-c': { pos: [], nor: [], col: [], idx: [] },
    'link-mall': { pos: [], nor: [], col: [], idx: [] },
  }
  const dU = unit2(D_CUT.tangent)
  const cwU = unit2(C_WEST_CUT.tangent)
  const ceU = unit2(C_EAST_CUT.tangent)
  const vertex = idx => {
    const o = idx * 3
    return {
      x: p[o], y: p[o + 1], z: p[o + 2],
      nx: n[o], ny: n[o + 1], nz: n[o + 2],
      r: c[o] * tint[0], g: c[o + 1] * tint[1], b: c[o + 2] * tint[2],
    }
  }
  for (let t = 0; t < i.length; t += 3) {
    const tri = [vertex(i[t]), vertex(i[t + 1]), vertex(i[t + 2])]
    const dPoly = clipPolygonHalf(tri, D_CUT.point, dU, -1)
    appendPoly(buckets['zone-d'], dPoly)
    const eastOfD = clipPolygonHalf(tri, D_CUT.point, dU, 1)
    if (eastOfD.length < 3) continue
    appendPoly(buckets['link-cd'], clipPolygonHalf(eastOfD, C_WEST_CUT.point, cwU, -1))
    const inCOrMall = clipPolygonHalf(eastOfD, C_WEST_CUT.point, cwU, 1)
    if (inCOrMall.length < 3) continue
    appendPoly(buckets['zone-c'], clipPolygonHalf(inCOrMall, C_EAST_CUT.point, ceU, -1))
    appendPoly(buckets['link-mall'], clipPolygonHalf(inCOrMall, C_EAST_CUT.point, ceU, 1))
  }
  return Object.entries(buckets).map(([id, b]) => packBucket(b, id, k, true)).filter(Boolean)
}

function skywayCap(id, point, tangent, faceSign) {
  const [tx, tz] = unit2(tangent)
  const nx = -tz, nz = tx
  const hw = 3.75, y0 = deck - 0.95, y1 = deck
  const fx = tx * faceSign, fz = tz * faceSign
  const p0 = [point[0] - nx * hw, y0, point[1] - nz * hw]
  const p1 = [point[0] + nx * hw, y0, point[1] + nz * hw]
  const p2 = [point[0] + nx * hw, y1, point[1] + nz * hw]
  const p3 = [point[0] - nx * hw, y1, point[1] - nz * hw]
  const position = new Float32Array([...p0, ...p1, ...p2, ...p3])
  const nPacked = [Math.round(fx * 32767), 0, Math.round(fz * 32767)]
  const normal = new Int16Array([...nPacked, ...nPacked, ...nPacked, ...nPacked])
  // Match the terracotta skywalk fascia (#c16a3c).
  const color = new Uint8Array([193, 106, 60, 193, 106, 60, 193, 106, 60, 193, 106, 60])
  const index = faceSign > 0 ? new Uint32Array([0, 2, 1, 0, 3, 2]) : new Uint32Array([0, 1, 2, 0, 2, 3])
  return { id, kind: 'solid', skyway: true, position, normal, color, index }
}

export function meetingParts(laptops) {
  batches.clear()
  section('C7 meeting')
  meeting({ laptops })
  const parts = []
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, top = 0
  for (const b of batches.values()) {
    if (b.part !== 'C7 meeting' || b.k === 'shade') continue
    parts.push(compactBatch(b, 'meeting', b.i))
    for (let i = 0; i < b.p.length; i += 3) {
      minX = Math.min(minX, b.p[i]); maxX = Math.max(maxX, b.p[i])
      minZ = Math.min(minZ, b.p[i + 2]); maxZ = Math.max(maxZ, b.p[i + 2])
      top = Math.max(top, b.p[i + 1])
    }
  }
  // Enclose the C7 meeting area in four full-height walls with a doorway on
  // the +X side. The +Z wall lives in a separate batch so preview cutaway can
  // hide it while keeping all four walls in measurements and exports.
  const cx = (minX + maxX) / 2, w = maxX - minX + 1.3
  const x0 = cx - w / 2, x1 = cx + w / 2
  const z0 = minZ - 0.12, z1 = maxZ + 0.85
  const d = z1 - z0, cz = (z0 + z1) / 2
  const H = top + 0.27, t = 0.16, floorH = 0.06
  const doorZ0 = z1 - 1.75, doorZ1 = z1 - 0.65, doorH = 2.28
  const trim = '54493e', base = '75726e', wallSide = 'd9e0e6', wallEnd = 'e5e5e1'

  section('Meeting walls')
  box(cx, 0, cz, w, floorH, d, 'c7d0d8')
  // Back screen wall (-Z)
  box(cx, 0, z0 + t / 2, w, H, t, wallEnd)
  box(cx, floorH, z0 + t + 0.02, w - 2 * t, 0.11, 0.04, base)
  // Left wall (-X) with subtle interior pilasters
  box(x0 + t / 2, 0, cz, t, H, d, wallSide)
  box(x0 + t + 0.02, floorH, cz, 0.04, 0.11, d - 2 * t, base)
  for (let i = 1; i <= 3; i++) {
    box(x0 + t + 0.02, floorH, z0 + (d * i) / 4, 0.04, H - floorH, 0.18, 'c6ced6')
  }
  // Right wall (+X) with doorway opening and wood frame
  box(x1 - t / 2, 0, (z0 + doorZ0) / 2, t, H, doorZ0 - z0, wallSide)
  box(x1 - t + 0.02 - 0.04, floorH, (z0 + doorZ0) / 2, 0.04, 0.11, Math.max(0.1, doorZ0 - z0 - t), base)
  box(x1 - t / 2, 0, (doorZ1 + z1) / 2, t, H, z1 - doorZ1, wallSide)
  box(x1 - t + 0.02 - 0.04, floorH, (doorZ1 + z1) / 2, 0.04, 0.11, Math.max(0.1, z1 - doorZ1 - t), base)
  box(x1 - t / 2, doorH, (doorZ0 + doorZ1) / 2, t, H - doorH, doorZ1 - doorZ0, wallSide)
  box(x1 - t / 2, 0, doorZ0 + 0.04, 0.2, doorH, 0.08, trim)
  box(x1 - t / 2, 0, doorZ1 - 0.04, 0.2, doorH, 0.08, trim)
  box(x1 - t / 2, doorH, (doorZ0 + doorZ1) / 2, 0.2, 0.08, doorZ1 - doorZ0 + 0.16, trim)

  section('Meeting front')
  box(cx, 0, z1 - t / 2, w, H, t, wallEnd)
  box(cx, floorH, z1 - t - 0.02, w - 2 * t, 0.11, 0.04, base)

  for (const b of batches.values()) {
    if (b.part === 'Meeting walls') parts.push(compactBatch(b, 'meeting', b.i))
    else if (b.part === 'Meeting front') parts.push(compactBatch(b, 'meeting-front', b.i))
  }
  return parts
}

// Keep the same mapped streets and lawns as the walker. Clip triangles at
// the panoramic boundary once; per-selection clipping happens in print-campus.js.
function terrain(batch, bounds) {
  const { p, i, c, k, part } = batch
  const road = k === 'road', green = part.endsWith('vegetation')
  const position = [], color = [], index = []
  for (let t = 0; t < i.length; t += 3) {
    let polygon = []
    for (let j = 0; j < 3; j++) {
      const a = i[t + j] * 3
      polygon.push([p[a], p[a + 2]])
    }
    for (const [axis, edge, sign] of bounds) {
      if (!polygon.length) break
      const clipped = []
      let a = polygon.at(-1)
      for (const b of polygon) {
        const da = sign * (a[axis] - edge), db = sign * (b[axis] - edge)
        if ((da < 0) !== (db < 0)) {
          const f = da / (da - db)
          clipped.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])])
        }
        if (db >= 0) clipped.push(b)
        a = b
      }
      polygon = clipped
    }
    if (polygon.length < 3) continue
    const start = position.length / 3, a = i[t] * 3
    for (const [x, z] of polygon) {
      position.push(x, road ? 0.07 : green ? 0.058 : 0.012, z)
      color.push(c[a] * 255, c[a + 1] * 255, c[a + 2] * 255)
    }
    for (let j = 2; j < polygon.length; j++) index.push(start, start + j - 1, start + j)
  }
  if (index.length) return {
    id: 'region-ground', kind: road ? 'road' : green ? 'lawn' : 'surface',
    position: new Float32Array(position), color: new Uint8Array(color), index: new Uint32Array(index),
  }
}

export function campusParts() {
  batches.clear()
  for (const step of [...campusSteps, ...districtSteps(), ...campusDetailSteps]) step()
  surround()
  for (const [kind, color, y, points] of loadGroundDeferred()) {
    section('Region · ' + kind)
    flatTris(points, y, color, kind === 'road' ? 'road' : 'solid', 7)
  }
  const parts = []
  const walks = []
  const ground = []
  for (const batch of batches.values()) {
    const id = partId(batch.part)
    if (id === 'district') {
      if (/^Region · (road|water|bank|vegetation|soil|hard)$/.test(batch.part)) ground.push(batch)
      continue
    }
    if (!id || !exterior.has(batch.k)) continue
    if (id === 'walk') {
      walks.push(batch)
      continue
    }
    const { p, i } = batch
    const indices = []
    for (let j = 0; j < i.length; j += 3) {
      const top = Math.max(p[i[j] * 3 + 1], p[i[j + 1] * 3 + 1], p[i[j + 2] * 3 + 1])
      // Exclude below-grade rooms and surrounding landscape planes.
      if (top < 0 || (top === 0 && batch.k !== 'pave')) continue
      indices.push(i[j], i[j + 1], i[j + 2])
    }
    if (!indices.length) continue
    if (id === 'west-recreation') {
      const byZone = new Map([['zone-d', []], ['zone-c', []]])
      for (let j = 0; j < indices.length; j += 3) {
        const cx = (p[indices[j] * 3] + p[indices[j + 1] * 3] + p[indices[j + 2] * 3]) / 3
        byZone.get(cx < -133 ? 'zone-d' : 'zone-c').push(indices[j], indices[j + 1], indices[j + 2])
      }
      for (const [zone, list] of byZone) if (list.length) parts.push(compactBatch(batch, zone, list))
      continue
    }
    if (batch.part === 'Paving' && batch.k === 'pave') {
      // Trim C-zone paving at the east curb of the x=-133 avenue.
      const [, east] = clipBatchPlane(batch, [-125, 0], [1, 0], null, 'zone-c', false, indices)
      if (east) parts.push(east)
      continue
    }
    parts.push(compactBatch(batch, id, indices))
  }
  // Route skywalk spans, spurs, stairs and entrances cleanly by zone, and cut
  // the continuous main deck perpendicular to its centerline between piers.
  for (const batch of walks) {
    const { part, p, i } = batch
    if (part === 'Skywalk · main') {
      parts.push(...clipMainSkywalk(batch))
      continue
    }
    const spur = /^Skywalk · spur (\d+)$/.exec(part)
    if (spur) {
      const data = compactBatch(batch, Number(spur[1]) <= 7 ? 'zone-c' : 'zone-d', i)
      data.skyway = true
      parts.push(data)
      continue
    }
    const byId = new Map()
    for (let j = 0; j < i.length; j += 3) {
      const x = (p[i[j] * 3] + p[i[j + 1] * 3] + p[i[j + 2] * 3]) / 3
      const id = part === 'Skywalk · stairs'
        ? (x < -160 ? 'zone-d' : 'zone-c')
        : (x < -160 ? 'zone-d' : x > 200 ? 'mall' : 'zone-c')
      if (!byId.has(id)) byId.set(id, [])
      byId.get(id).push(i[j], i[j + 1], i[j + 2])
    }
    for (const [id, indices] of byId) {
      const data = compactBatch(batch, id, indices)
      data.skyway = true
      parts.push(data)
    }
  }
  parts.push(
    skywayCap('zone-d', D_CUT.point, D_CUT.tangent, 1),
    skywayCap('zone-c', C_WEST_CUT.point, C_WEST_CUT.tangent, -1),
    skywayCap('zone-c', C_EAST_CUT.point, C_EAST_CUT.tangent, 1),
    skywayCap('mall', [joyPose[0], joyPose[1]], [Math.cos(joyPose[2]), Math.sin(joyPose[2])], -1),
  )

  let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
  const extend = data => {
    for (let j = 0; j < data.position.length; j += 3) {
      left = Math.min(left, data.position[j]); right = Math.max(right, data.position[j])
      near = Math.min(near, data.position[j + 2]); far = Math.max(far, data.position[j + 2])
    }
  }
  for (const data of parts) extend(data)
  detailBuildings((x, z) => x >= left && x <= right && z >= near && z <= far)
  for (const batch of batches.values()) {
    if (batch.part !== 'Detail district' || !exterior.has(batch.k)) continue
    const data = compactBatch(batch, 'outer', batch.i)
    extend(data)
    parts.push(data)
  }
  const limits = [[0, left - 20, 1], [0, right + 20, -1], [1, near - 20, 1], [1, far + 20, -1]]
  for (const batch of ground) {
    const data = terrain(batch, limits)
    if (data) parts.push(data)
  }
  return parts
}

if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = async ({ data }) => {
    try {
      const result = data.type === 'preview' ? campusParts()
        : data.type === 'meeting' ? meetingParts(data.laptops) : await campusSolid(data)
      const buffers = [result].flat().flatMap(part => Object.values(part).filter(ArrayBuffer.isView).map(a => a.buffer))
      self.postMessage(result, buffers)
    } catch (error) {
      self.postMessage({ error: error.message })
    }
  }
}
