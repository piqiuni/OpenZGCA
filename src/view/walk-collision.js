import * as T from 'three'
import { near } from '../maps/zgca/index-rects.js'
import { obstacles } from '../maps/zgca/model/src/geometry.js'
import { c8Center, c8Angle, c8Size } from '../maps/zgca/model/src/c8-plan.js'

const SKIP_NAME = /^(Sky|WalkVehicles|WalkRainParticles|WalkSnowParticles|WalkWaypoint|First person body|Campus pedestrian:|Walk streetscape|C2 moving)/i

function local(o, x, z) {
  const a = x - o.x, b = z - o.z
  return [a * o.c + b * o.s, b * o.c - a * o.s]
}

function polygonHit(points, x, z, pad = 0.36) {
  let inside = false, nearEdge = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[j], [bx, bz] = points[i], dx = bx - ax, dz = bz - az
    if ((az > z) !== (bz > z) && x < (dx * (z - az)) / (dz || 1) + ax) inside = !inside
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    if ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 < pad * pad) nearEdge = true
  }
  return inside || nearEdge
}

// O(1) analytic ceiling lookup for native campus interiors — zero triangle raycasts.
function estimateNativeCeiling(x, feetY, z) {
  // C2 apartments (1F lobby 3.18m, 2F-6F 2.60m)
  if (x >= 80 && x <= 190 && z >= -144 && z <= -80 && feetY >= -0.5 && feetY < 22.5) {
    return feetY < 2.2 ? feetY + 3.18 : feetY + 2.6
  }
  // C8 building (1F exhibition 4.00m, upper storeys ~3.85m)
  if (feetY >= -0.5 && feetY < 18.0) {
    const dx = x - c8Center[0], dz = z - c8Center[1]
    const c = Math.cos(c8Angle), s = Math.sin(c8Angle)
    if (Math.abs(dx * c + dz * s) < c8Size[0] * 0.5 && Math.abs(-dx * s + dz * c) < c8Size[1] * 0.5) {
      return feetY < 2.5 ? 4.0 : feetY + 3.85
    }
  }
  // C7 seminar / assembly
  if (x >= -18 && x <= 42 && z >= -112 && z <= -72 && feetY >= -0.5 && feetY < 18.0) {
    if (feetY < 2.5) return 4.16
    if (feetY >= 8.5 && feetY <= 11.5) return 13.32
  }
  // C5 5301 foyer (3F)
  if (x >= -20 && x <= 45 && z >= -60 && z <= -10 && feetY >= 8.5 && feetY <= 11.5) {
    return 13.32
  }
  // D3 auditorium foyer
  if (x >= -390 && x <= -345 && z >= -90 && z <= -45 && feetY >= -0.5 && feetY < 2.5) {
    return 3.39
  }
  return null
}

const CARDINAL_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]

export function createWalkCollider({ getRoots } = {}) {
  const raycaster = new T.Raycaster()
  const dir = new T.Vector3()
  const originV = new T.Vector3()
  const upDir = new T.Vector3(0, 1, 0)
  const downDir = new T.Vector3(0, -1, 0)
  const rayBox = new T.Box3()
  const tempBox = new T.Box3()
  const sizeV = new T.Vector3()

  let indoorEntries = []
  let communityBoxes = []
  let communityRayEntries = []
  let lastIndoorCount = -1
  let lastCommunityCount = -1
  let dirty = true
  let indoorCeilCache = { x: NaN, y: NaN, z: NaN, val: null }
  const hitPt = new T.Vector3()

  function shouldSkipNode(obj) {
    if (!obj || !obj.visible) return true
    if (obj.name && SKIP_NAME.test(obj.name)) return true
    if (/boom/i.test(obj.name || '')) return true
    if (obj.userData?.pedestrian) return true
    return false
  }

  function collect(root, group, out) {
    if (!root) return
    root.updateMatrixWorld(true)
    const stack = [root]
    while (stack.length) {
      const obj = stack.pop()
      if (shouldSkipNode(obj)) continue
      if (obj.isMesh && !obj.isSprite && !obj.isPoints && !obj.isLine && obj.geometry && obj.layers.mask !== 0) {
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox()
        const bb = obj.geometry.boundingBox
        if (bb && !bb.isEmpty()) {
          obj.updateMatrixWorld()
          tempBox.copy(bb).applyMatrix4(obj.matrixWorld)
          if (group === 'community') {
            tempBox.getSize(sizeV)
            const maxSpan = Math.max(sizeV.x, sizeV.z)
            if (maxSpan <= 7.0 && sizeV.y >= 0.32 && tempBox.min.y < 2.2) {
              out.push({ mesh: obj, box: tempBox.clone(), group })
            } else if (maxSpan > 7.0 && sizeV.y >= 0.38 && sizeV.y < 4.5 && tempBox.min.y < 1.5) {
              out.push({ mesh: obj, box: tempBox.clone(), group: 'communityRay' })
            }
            if (obj.children?.length) for (let i = 0; i < obj.children.length; i++) stack.push(obj.children[i])
            continue
          }
          out.push({ mesh: obj, box: tempBox.clone(), group })
        }
      }
      if (obj.children?.length) {
        for (let i = 0; i < obj.children.length; i++) stack.push(obj.children[i])
      }
    }
  }

  function refresh(force = false) {
    const roots = getRoots?.() || {}
    const indoorLen = roots.indoor?.children?.length || 0
    const commLen = roots.community?.children?.length || 0
    if (!force && !dirty && indoorLen === lastIndoorCount && commLen === lastCommunityCount) return
    dirty = false
    lastIndoorCount = indoorLen
    lastCommunityCount = commLen

    const nextIndoor = []
    if (indoorLen > 0) collect(roots.indoor, 'indoor', nextIndoor)
    indoorEntries = nextIndoor

    const nextComm = []
    if (commLen > 0) collect(roots.community, 'community', nextComm)
    communityBoxes = nextComm.filter(e => e.group === 'community').map(e => e.box)
    communityRayEntries = nextComm.filter(e => e.group === 'communityRay').map(e => ({ mesh: e.mesh, box: e.box }))
    indoorCeilCache.x = NaN
  }

  function invalidate() {
    dirty = true
    refresh(true)
  }

  function castIndoor(orig, direction, maxDist) {
    refresh(false)
    if (!indoorEntries.length || maxDist <= 0.01) return null
    raycaster.set(orig, direction)
    raycaster.near = 0.04
    raycaster.far = maxDist
    const endX = orig.x + direction.x * maxDist
    const endY = orig.y + direction.y * maxDist
    const endZ = orig.z + direction.z * maxDist
    rayBox.min.set(Math.min(orig.x, endX) - 0.05, Math.min(orig.y, endY) - 0.05, Math.min(orig.z, endZ) - 0.05)
    rayBox.max.set(Math.max(orig.x, endX) + 0.05, Math.max(orig.y, endY) + 0.05, Math.max(orig.z, endZ) + 0.05)
    let best = null
    for (let i = 0; i < indoorEntries.length; i++) {
      const e = indoorEntries[i]
      if (!e.box.intersectsBox(rayBox)) continue
      const hits = raycaster.intersectObject(e.mesh, false)
      for (let j = 0; j < hits.length; j++) {
        const h = hits[j]
        if (h.distance < 0.04 || h.distance > maxDist) continue
        if (!best || h.distance < best.distance) best = h
      }
    }
    return best
  }

  function measureCeiling(x, feetY, z, maxH = 7.5) {
    refresh(false)
    if (indoorEntries.length > 0) {
      if (
        Number.isFinite(indoorCeilCache.x) &&
        Math.hypot(x - indoorCeilCache.x, z - indoorCeilCache.z) < 0.45 &&
        Math.abs(feetY - indoorCeilCache.y) < 0.25
      ) {
        return indoorCeilCache.val
      }
      originV.set(x, feetY + 1.15, z)
      const hit = castIndoor(originV, upDir, maxH)
      const val = hit ? hit.point.y : estimateNativeCeiling(x, feetY, z)
      indoorCeilCache = { x, y: feetY, z, val }
      return val
    }
    return estimateNativeCeiling(x, feetY, z)
  }

  function raycastCamera(origin, target, margin = 0.28, extraBoxes = null) {
    refresh(false)
    dir.subVectors(target, origin)
    const fullDist = dir.length()
    if (fullDist < 0.05) return fullDist
    dir.divideScalar(fullDist)
    let bestDist = fullDist
    if (indoorEntries.length) {
      const hit = castIndoor(origin, dir, fullDist)
      if (hit && hit.distance < bestDist) bestDist = hit.distance
    }
    raycaster.set(origin, dir)
    raycaster.near = 0.25
    raycaster.far = bestDist
    for (let i = 0; i < communityBoxes.length; i++) {
      if (raycaster.ray.intersectBox(communityBoxes[i], hitPt)) {
        const d = origin.distanceTo(hitPt)
        if (d > 0.25 && d < bestDist) bestDist = d
      }
    }
    if (extraBoxes?.length) {
      for (let i = 0; i < extraBoxes.length; i++) {
        if (raycaster.ray.intersectBox(extraBoxes[i], hitPt)) {
          const d = origin.distanceTo(hitPt)
          if (d > 0.25 && d < bestDist) bestDist = d
        }
      }
    }
    if (bestDist < fullDist) return Math.max(0.28, bestDist - margin)
    return fullDist
  }

  function hitLowObstacle(x, z, feetY) {
    const low = feetY + 0.34
    const high = feetY + 1.72
    const list = near(obstacles, x, z)
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (b.top <= feetY + 0.28) continue
      if (high < b.base || low > b.top) continue
      if (Math.abs(x - b.x) > b.w + b.d + 1 || Math.abs(z - b.z) > b.w + b.d + 1) continue
      if (b.polygon) {
        if (polygonHit(b.polygon, x, z, 0.36)) return true
        continue
      }
      const [a, c] = local(b, x, z)
      const radius = b.d <= 0.05 && b.base > 0 ? 0.28 : 0.34
      const dx = Math.max(0, Math.abs(a) - b.w)
      const dz = Math.max(0, Math.abs(c) - b.d)
      if (dx * dx + dz * dz < radius * radius) return true
    }
    return false
  }

  function isSolidBlocked(fromX, fromZ, toX, toZ, feetY, radius = 0.34, roots = 'dynamic') {
    refresh(false)
    if (roots === 'community') {
      const yMin = feetY + 0.3
      const yMax = feetY + 1.65
      for (let i = 0; i < communityBoxes.length; i++) {
        const b = communityBoxes[i]
        if (yMax < b.min.y || yMin > b.max.y) continue
        if (toX + radius >= b.min.x && toX - radius <= b.max.x &&
            toZ + radius >= b.min.z && toZ - radius <= b.max.z) {
          return true
        }
      }
      if (communityRayEntries.length) {
        const moveX = toX - fromX, moveZ = toZ - fromZ
        const stepDist = Math.hypot(moveX, moveZ)
        if (stepDist >= 1e-4) {
          dir.set(moveX / stepDist, 0, moveZ / stepDist)
          const maxDist = stepDist + radius
          const endX = fromX + dir.x * maxDist
          const endZ = fromZ + dir.z * maxDist
          for (const hOff of [0.48, 1.05]) {
            const oy = feetY + hOff
            originV.set(fromX, oy, fromZ)
            raycaster.set(originV, dir)
            raycaster.near = 0.02
            raycaster.far = maxDist
            rayBox.min.set(Math.min(fromX, endX) - 0.05, oy - 0.05, Math.min(fromZ, endZ) - 0.05)
            rayBox.max.set(Math.max(fromX, endX) + 0.05, oy + 0.05, Math.max(fromZ, endZ) + 0.05)
            for (let i = 0; i < communityRayEntries.length; i++) {
              const e = communityRayEntries[i]
              if (!e.box.intersectsBox(rayBox)) continue
              const hits = raycaster.intersectObject(e.mesh, false)
              for (let j = 0; j < hits.length; j++) {
                if (hits[j].distance >= 0.02 && hits[j].distance <= maxDist) return true
              }
            }
          }
        }
      }
      return false
    }
    if (!indoorEntries.length) return false
    const moveX = toX - fromX, moveZ = toZ - fromZ
    const stepDist = Math.hypot(moveX, moveZ)
    if (stepDist < 1e-4) return false
    dir.set(moveX / stepDist, 0, moveZ / stepDist)
    const maxDist = stepDist + radius
    originV.set(fromX, feetY + 1.05, fromZ)
    return Boolean(castIndoor(originV, dir, maxDist))
  }

  function sampleIndoorFloor(x, z, baseY, maxUp = 1.1, maxDown = 0.45) {
    refresh(false)
    originV.set(x, baseY + maxUp, z)
    const hit = castIndoor(originV, downDir, maxUp + maxDown)
    if (hit && hit.point.y >= baseY - maxDown && hit.point.y <= baseY + 0.55) {
      return hit.point.y
    }
    return baseY + 0.02
  }

  function findOpenSpot(anchorX, anchorZ, baseY, polygon, pointInPolyFn) {
    refresh(false)
    let bestWide = null
    let bestAny = null
    const step = 2.5
    const range = 10
    for (let dx = -range; dx <= range; dx += step) {
      for (let dz = -range; dz <= range; dz += step) {
        const tx = anchorX + dx
        const tz = anchorZ + dz
        if (polygon?.length && pointInPolyFn && !pointInPolyFn(tx, tz, polygon, 0)) continue
        originV.set(tx, baseY + 1.3, tz)
        const fh = castIndoor(originV, downDir, 1.8)
        if (!fh || fh.point.y < baseY - 0.3 || fh.point.y > baseY + 0.45) continue
        const fy = fh.point.y
        let minClear = 6.0
        let maxClear = -1
        let bestDir = [0, -1]
        for (let k = 0; k < CARDINAL_DIRS.length; k++) {
          const [cx, cz] = CARDINAL_DIRS[k]
          originV.set(tx, fy + 1.1, tz)
          dir.set(cx, 0, cz)
          const wh = castIndoor(originV, dir, 6.0)
          const d = wh ? wh.distance : 6.0
          if (d < minClear) minClear = d
          if (d > maxClear) { maxClear = d; bestDir = [cx, cz] }
        }
        const anchorDist = Math.hypot(dx, dz)
        const cand = {
          x: tx, y: fy, z: tz, minClear,
          bestYaw: Math.atan2(-bestDir[0], -bestDir[1]),
          anchorDist,
        }
        if (minClear >= 1.8 && (!bestWide || anchorDist < bestWide.anchorDist)) bestWide = cand
        if (!bestAny || minClear > bestAny.minClear || (Math.abs(minClear - bestAny.minClear) < 0.05 && anchorDist < bestAny.anchorDist)) {
          bestAny = cand
        }
      }
    }
    const chosen = bestWide || bestAny
    if (chosen) return chosen
    return { x: anchorX, y: sampleIndoorFloor(anchorX, anchorZ, baseY), z: anchorZ, minClear: 0, bestYaw: 0 }
  }

  function getCommunityBoxes() {
    refresh(false)
    return communityBoxes
  }

  function stats() {
    return {
      total: indoorEntries.length + communityBoxes.length + communityRayEntries.length,
      indoor: indoorEntries.length,
      community: communityBoxes.length,
      communityRay: communityRayEntries.length,
    }
  }

  return {
    refresh,
    invalidate,
    hasIndoor: () => indoorEntries.length > 0,
    measureCeiling,
    raycastCamera,
    hitLowObstacle,
    isSolidBlocked,
    sampleIndoorFloor,
    findOpenSpot,
    getCommunityBoxes,
    stats,
  }
}
