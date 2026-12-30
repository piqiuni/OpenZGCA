import { MeshoptSimplifier } from 'meshoptimizer/simplifier'

// The walker's opaque walls, glazing and soffits are render surfaces; they
// have no common inside/outside winding. Sample each along its dominant axis.
function rasterize({ position, color, index, offset, kind, skyway }, grid) {
  const { voxels, strides, origin, pitch } = grid
  for (let i = 0; i < position.length; i++) {
    const axis = i % 3
    position[i] = (position[i] + offset[axis] - origin[axis]) / pitch + 1
  }
  const p = position
  for (let j = 0; j < index.length; j += 3) {
    const a = 3 * index[j], b = 3 * index[j + 1], c = 3 * index[j + 2]
    const dx = p[b] - p[a], dy = p[b+1] - p[a+1], dz = p[b+2] - p[a+2]
    const ex = p[c] - p[a], ey = p[c+1] - p[a+1], ez = p[c+2] - p[a+2]
    const nx = Math.abs(dy*ez - dz*ey), ny = Math.abs(dz*ex - dx*ez), nz = Math.abs(dx*ey - dy*ex)
    const w = nx > ny && nx > nz ? 0 : ny > nz ? 1 : 2
    const u = (w + 1) % 3, v = (w + 2) % 3
    const us = strides[u], vs = strides[v], ws = strides[w]
    const au = p[a+u], av = p[a+v], aw = p[a+w]
    const bu = p[b+u] - au, bv = p[b+v] - av, bw = p[b+w] - aw
    const cu = p[c+u] - au, cv = p[c+v] - av, cw = p[c+w] - aw
    const det = bu*cv - bv*cu
    if (Math.abs(det) < 0.002) continue
    const packed = (1 << 24) | color[a] | (color[a+1] << 8) | (color[a+2] << 16)
    const x0 = Math.ceil(Math.min(au, p[b+u], p[c+u])), x1 = Math.floor(Math.max(au, p[b+u], p[c+u]))
    const y0 = Math.ceil(Math.min(av, p[b+v], p[c+v])), y1 = Math.floor(Math.max(av, p[b+v], p[c+v]))
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const s = ((x-au)*cv - (y-av)*cu) / det
        const t = ((y-av)*bu - (x-au)*bv) / det
        if (s < -1e-5 || t < -1e-5 || s+t > 1.00001) continue
        const h = Math.round(aw + s*bw + t*cw)
        const k = x*us + y*vs + h*ws
        if (!grid.indoor && w===1 && h===grid.deck && grid.deck>1 && (kind==='road' || kind==='lawn')) {
          // A one-layer relief keeps the street plan readable in a white STL.
          voxels[k+ws] ||= packed
        }
        if (kind==='surface') voxels[k] ||= packed
        else voxels[k] = packed
        if (skyway && w===1 && h>grid.deck && (kind==='rubber'||kind==='planks'||kind==='pave')) {
          // At model scale a deck can be narrower than two samples. Widen
          // its underside, and anchor it periodically along both directions.
          for (const delta of [-us,us,-vs,vs]) {
            if (x>1 && y>1 && x<grid.dims[u]-2 && y<grid.dims[v]-2) voxels[k+delta] ||= packed
          }
          if ((x+y)%grid.supportSpacing===0 || (x-y)%grid.supportSpacing===0) {
            for(let l=k-ws;l>k-(h-grid.deck)*ws;l-=ws) voxels[l] ||= packed
          }
        }
        if (kind === 'roof' && w === 1) {
          for (let l = k-ws; l >= k - (h-1)*ws; l -= ws) voxels[l] ||= packed
        } else if (h > 1) {
          voxels[k-ws] ||= packed
        }
      }
    }
  }
}

// Flood from the build surface. Unattached decals, hanging cables and details
// below the sampling pitch must not become loose parts in the slicer.
function ground(grid) {
  const { voxels, strides: [sx, sy, sz], dims: [dx, , dz], origin, pitch } = grid
  const deck = 1 + Math.round(Math.max(0, -origin[1]) / pitch)
  let frontier = [], next = []
  const visit = i => {
    if (!voxels[i] || (voxels[i] & 0x80000000)) return
    voxels[i] |= 0x80000000
    next.push(i)
  }
  for (let z = 1; z < dz - 1; z++) {
    for (let x = 1; x < dx - 1; x++) {
      const bottom = x + z*sz + sy
      if (deck > 1) {
        for (let k = 0; k < deck; k++) voxels[bottom + k*sy] ||= 0x0196a599
      }
      visit(bottom)
    }
  }
  while (next.length) {
    ;[frontier, next] = [next, frontier]
    next.length = 0
    for (const i of frontier) {
      visit(i-sx); visit(i+sx)
      visit(i-sy); visit(i+sy)
      visit(i-sz); visit(i+sz)
    }
  }
  for (let i = 0; i < voxels.length; i++) if (!(voxels[i] & 0x80000000)) voxels[i] = 0
}

// Slice a cube into consistently oriented tetrahedra. A fixed diagonal on
// each shared face keeps even single-cell mullions closed at a corner.
const tetra = [[0,1,3,7], [0,3,2,7], [0,2,6,7], [0,6,4,7], [0,4,5,7], [0,5,1,7]]
function triangles(mask) {
  const out = []
  for (const corners of tetra) {
    const inside = [], outside = []
    for (const i of corners) (mask & (1 << i) ? inside : outside).push(i)
    if (!inside.length || !outside.length) continue
    const [a,b,c] = inside, [d,e,f] = outside
    // Each endpoint is identified by its pair of cube corners.
    const add = (i,j,k) => {
      const xyz = ([p,q]) => [1,2,4].map(t => Number(!!(p&t)) + Number(!!(q&t)))
      const p = xyz(i), q = xyz(j), r = xyz(k)
      const u = q.map((v,l) => v - p[l]), v = r.map((v,l) => v - p[l])
      const dir = [1,2,4].map(t => Number(!!(i[1]&t)) - Number(!!(i[0]&t)))
      const sign = dir[0]*(u[1]*v[2] - u[2]*v[1]) + dir[1]*(u[2]*v[0] - u[0]*v[2]) + dir[2]*(u[0]*v[1] - u[1]*v[0])
      out.push(i, ...(sign > 0 ? [j,k] : [k,j]))
    }
    if (inside.length === 1) add([a,d], [a,e], [a,f])
    else if (outside.length === 1) add([a,d], [b,d], [c,d])
    else {
      add([a,d], [a,e], [b,e])
      add([a,d], [b,e], [b,d])
    }
  }
  return out
}

function contour(grid) {
  const { voxels, dims: [dx, dy, dz], strides: [, sy, sz], origin, pitch } = grid
  const corners = [0, 1, sy, sy+1, sz, sz+1, sz+sy, sz+sy+1]
  const table = Array.from({length: 256}, (_, mask) => triangles(mask))
  const edgeCount = sz * 7
  const edges = new Uint32Array(2 * edgeCount)
  const masks = new Uint8Array(voxels.length)
  let indexCount = 0, vertexCount = 0
  for (let z = 0; z < dz-1; z++) for (let y = 0; y < dy-1; y++) for (let x = 0; x < dx-1; x++) {
    const base = z*sz + y*sy + x
    let mask = 0
    for (let i = 0; i < 8; i++) if (voxels[base + corners[i]]) mask |= 1 << i
    if (!mask || mask === 255) continue
    masks[base] = mask
    indexCount += table[mask].length
    // Every tetrahedron edge is directed along a positive grid diagonal.
    for (let i = 1; i < 8; i++) if (((mask >> i) ^ mask) & 1) vertexCount++
  }
  if (!indexCount) throw new Error('未找到与打印平台相连的建筑')
  const points = new Float32Array(vertexCount * 3), colors = new Uint8Array(vertexCount * 3)
  const indices = new Uint32Array(indexCount)
  let vi = 0, ii = 0
  for (let z = 0; z < dz-1; z++) {
    const old = ((z + 1) % 2) * edgeCount
    edges.fill(0, old, old + edgeCount)
    for (let y = 0; y < dy-1; y++) for (let x = 0; x < dx-1; x++) {
      const base = z*sz + y*sy + x
      const mask = masks[base]
      if (!mask) continue
      for (const [a,b] of table[mask]) {
        const key = ((base + corners[a & b]) % (2*sz)) * 7 + (a ^ b) - 1
        if (!edges[key]) {
          const v = vi * 3
          points[v] = origin[0] + pitch * (x - 1 + ((a&1) + (b&1)) / 2)
          points[v+1] = origin[1] + pitch * (y - 1 + ((a&2) + (b&2)) / 4)
          points[v+2] = origin[2] + pitch * (z - 1 + ((a&4) + (b&4)) / 8)
          const packed = voxels[base + corners[a]]
          colors[v] = packed
          colors[v+1] = packed >>> 8
          colors[v+2] = packed >>> 16
          edges[key] = ++vi
        }
        indices[ii++] = edges[key] - 1
      }
    }
  }
  if (vi !== vertexCount) throw new Error('校园网格的边界异常')
  const index = simplifyClosed(indices, points, pitch)
  const [remap, count] = MeshoptSimplifier.compactMesh(index)
  const position = new Float32Array(count * 3), color = new Uint8Array(count * 3)
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] >= count) continue
    for (let a = 0; a < 3; a++) {
      position[3*remap[i]+a] = points[3*i+a]
      color[3*remap[i]+a] = colors[3*i+a]
    }
  }
  return { kind: 'campus', position, color, index }
}

// An edge collapse across a narrow gap may make two formerly separate walls
// share an edge. Preserve its entire local neighbourhood on a second pass.
function simplifyClosed(indices, points, pitch) {
  const count = points.length / 3
  const flags = ['ErrorAbsolute', 'PreserveFolds']
  const [reduced] = MeshoptSimplifier.simplify(indices, points, 3, 0, pitch * 0.10, flags)
  const conflicts = index => {
    const seen = new Set(), bad = new Set()
    for (let j = 0; j < index.length; j++) {
      const a = index[j], b = index[j % 3 === 2 ? j - 2 : j + 1]
      const key = a * count + b
      if (seen.has(key)) {
        bad.add(a)
        bad.add(b)
      }
      seen.add(key)
    }
    return bad
  }
  let bad = conflicts(reduced)
  if (!bad.size) return reduced
  const locked = new Uint8Array(count)
  for (let pass = 0; pass < 4; pass++) {
    for (let j = 0; j < indices.length; j += 3) {
      const a = indices[j], b = indices[j+1], c = indices[j+2]
      if (bad.has(a) || bad.has(b) || bad.has(c)) locked[a] = locked[b] = locked[c] = 1
    }
    const [retry] = MeshoptSimplifier.simplifyWithAttributes(
      indices, points, 3, points, 3, [0, 0, 0], locked, 0, pitch * 0.10, flags,
    )
    bad = conflicts(retry)
    if (!bad.size) return retry
  }
  return indices
}

export async function campusSolid({ surfaces, min, max, targetMm, indoor=false }) {
  await MeshoptSimplifier.ready
  const size = max.map((v,i) => v - min[i])
  const extent = Math.max(...size)
  const resolution = Math.max(100, Math.min(560, Math.round(targetMm / 0.35)))
  // Cap memory for tall individual buildings and wide, mixed-zone selections.
  const cells = indoor ? 2e6 : 5e6
  const pitch = Math.max(extent / resolution, Math.cbrt(size[0] * size[1] * size[2] / cells))
  const dims = size.map(v => Math.round(v / pitch) + 3)
  const strides = [1, dims[0], dims[0] * dims[1]]
  const grid = { dims, strides, pitch, origin: min, indoor,
    deck:1+Math.round(Math.max(0,-min[1])/pitch),supportSpacing:Math.max(6,Math.round(28/pitch)),
    voxels: new Uint32Array(strides[2] * dims[2]) }
  for (const surface of surfaces) rasterize(surface, grid)
  // Furniture may be supported by the slicer rather than by the floor.
  // Never generate a connecting deck under the original indoor model.
  if (!indoor) ground(grid)
  const output = contour(grid)
  // Grid sampling adds up to half a cell at each edge. Keep the exported
  // dimensions identical to the ones measured on the full-resolution scene.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  const p = output.position
  for (let j = 0; j < p.length; j++) {
    lo[j%3] = Math.min(lo[j%3], p[j])
    hi[j%3] = Math.max(hi[j%3], p[j])
  }
  for (let j = 0; j < p.length; j++) {
    const axis = j % 3
    p[j] = min[axis] + (p[j] - lo[axis]) * size[axis] / (hi[axis] - lo[axis])
  }
  return output
}
