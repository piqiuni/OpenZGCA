import * as T from 'three'

// Each worker has its own instance of the walker's mutable geometry builders.
// Only compact vertex/index arrays survive after a build.
function runWorker(job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./print-campus.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      worker.terminate()
      if (data.error) reject(new Error(data.error))
      else resolve(data)
    }
    worker.onerror = event => {
      worker.terminate()
      reject(new Error(event.message || '校园模型生成失败'))
    }
    worker.postMessage(job)
  })
}

function meshFromArrays({ kind, position, normal, color, index, skyway }) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(position, 3))
  geometry.setAttribute('color', new T.BufferAttribute(color, 3, true))
  geometry.setIndex(new T.BufferAttribute(index, 1))
  if (normal) geometry.setAttribute('normal', new T.BufferAttribute(normal, 3, true))
  else geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  const glass = kind === 'glass' || kind === 'rail'
  const material = new T.MeshStandardMaterial({
    side: T.DoubleSide, vertexColors: true, roughness: glass ? 0.26 : 0.84, metalness: glass ? 0.14 : 0.02,
  })
  material.name = kind
  const mesh = new T.Mesh(geometry, material)
  mesh.name = kind
  mesh.userData.skyway = !!skyway
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

function prepareParts(arrays) {
  const components = new Map()
  const ground = []
  for (const data of arrays) {
    if (data.id === 'region-ground') {
      ground.push(data)
      continue
    }
    if (!components.has(data.id)) {
      const group = new T.Group()
      group.name = data.id
      components.set(data.id, group)
    }
    const mesh = meshFromArrays(data)
    mesh.geometry.userData.shared = mesh.material.userData.shared = true
    components.get(data.id).add(mesh)
  }
  for (const [id, building] of components) {
    if (/^[cd]\d+$/.test(id)) components.get(`zone-${id[0]}`).add(building.clone())
  }
  return { components, ground }
}

function clipGround(ground, [minX, maxX, minZ, maxZ]) {
  const group = new T.Group()
  group.name = 'ground'
  const limits = [[0, minX, 1], [0, maxX, -1], [1, minZ, 1], [1, maxZ, -1]]
  const buckets = new Map()
  for (const { kind, position: p, color: c, index } of ground) {
    let bucket = buckets.get(kind)
    if (!bucket) {
      bucket = { pos: [], col: [], idx: [] }
      buckets.set(kind, bucket)
    }
    const y = kind === 'road' ? 0.07 : kind === 'lawn' ? 0.058 : 0.012
    for (let t = 0; t < index.length; t += 3) {
      let polygon = []
      for (let j = 0; j < 3; j++) {
        const a = index[t + j] * 3
        polygon.push([p[a], p[a + 2]])
      }
      for (const [axis, edge, sign] of limits) {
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
      const start = bucket.pos.length / 3
      const a = index[t] * 3
      const r = c[a], g = c[a + 1], b = c[a + 2]
      for (const [x, z] of polygon) {
        bucket.pos.push(x, y, z)
        bucket.col.push(r, g, b)
      }
      for (let j = 2; j < polygon.length; j++) bucket.idx.push(start, start + j - 1, start + j)
    }
  }
  for (const [kind, bucket] of buckets) {
    if (!bucket.idx.length) continue
    const mesh = meshFromArrays({
      kind,
      position: new Float32Array(bucket.pos),
      color: new Uint8Array(bucket.col),
      index: new Uint32Array(bucket.idx),
    })
    mesh.geometry.userData.shared = mesh.material.userData.shared = false
    group.add(mesh)
  }
  return group
}

function groundBoundsFor(box, singleBuilding) {
  const pad = singleBuilding ? Math.max(5, Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.08) : 0
  return [box.min.x - pad, box.max.x + pad, box.min.z - pad, box.max.z + pad]
}

const rooms = new Map()
export async function createMeetingModel(laptops, cutaway = false) {
  if (!rooms.has(laptops)) {
    rooms.set(laptops, runWorker({ type: 'meeting', laptops }).then(prepareParts).catch(error => {
      rooms.delete(laptops)
      throw error
    }))
  }
  const { components } = await rooms.get(laptops)
  const root = new T.Group()
  root.name = 'C7Meeting'
  root.add(components.get('meeting').clone())
  const front = components.get('meeting-front').clone()
  if (cutaway) {
    front.visible = false
    front.userData.printAlways = true
  }
  root.add(front)
  return root
}

let source
export async function createCampusModel({ parts, layout = 'relative', basePlate = true }) {
  source ??= runWorker({ type: 'preview' }).then(prepareParts).catch(error => {
    source = null
    throw error
  })
  const { components, ground } = await source
  const uniqueParts = [...new Set(parts)]
  const root = new T.Group()
  root.name = 'Campus'
  const compact = layout === 'compact'
  let cursor = 0
  for (const id of uniqueParts) {
    const group = components.get(id)?.clone()
    if (!group) throw new Error(`校园场景中未找到 ${id}`)
    if (compact) {
      const bounds = new T.Box3().setFromObject(group)
      if (basePlate) {
        group.add(clipGround(ground, groundBoundsFor(bounds, /^[cd]\d+$/.test(id))))
      }
      const shifted = new T.Box3().setFromObject(group)
      group.position.set(cursor - shifted.min.x, 0, -shifted.min.z)
      cursor += shifted.max.x - shifted.min.x + 5
    }
    root.add(group)
  }
  if (!compact && uniqueParts.includes('zone-c')) {
    if (uniqueParts.includes('zone-d')) root.add(components.get('link-cd').clone())
    if (uniqueParts.includes('mall')) root.add(components.get('link-mall').clone())
  }
  if (!compact && basePlate && root.children.length) {
    const bounds = new T.Box3().setFromObject(root)
    const singleBuilding = uniqueParts.length === 1 && /^[cd]\d+$/.test(uniqueParts[0])
    root.add(clipGround(ground, groundBoundsFor(bounds, singleBuilding)))
  }
  if (!basePlate) root.traverse(node => {
    if (['road', 'lawn', 'line', 'surface'].includes(node.name)) node.visible = false
  })
  if (basePlate && root.children.length) {
    const box = new T.Box3().setFromObject(root)
    const size = box.getSize(new T.Vector3())
    const unit = Math.max(size.x, size.z) / 180
    const plate = new T.Mesh(
      new T.BoxGeometry(size.x + unit * 5, unit * 1.6, size.z + unit * 5),
      new T.MeshStandardMaterial({ color: 0xcdd3c9, roughness: 0.85 }),
    )
    plate.name = 'base'
    box.getCenter(plate.position)
    plate.position.y = -unit * 0.8
    plate.receiveShadow = true
    root.add(plate)
  }
  return root
}

export async function prepareCampusPrint(root, targetMm) {
  // Ignore the preview's normalisation transform and its scene parent.
  const local = new T.Group()
  for (const child of root.children) local.add(child.clone())
  const surfaces = []
  for (const group of local.children) {
    if (group.name === 'base') continue
    group.traverseVisible(mesh => {
      if (!mesh.isMesh) return
      const { attributes, index } = mesh.geometry
      surfaces.push({
        kind: mesh.name, skyway: mesh.userData.skyway, offset: group.position.toArray(),
        position: attributes.position.array, color: attributes.color.array, index: index.array,
      })
    })
  }
  const box = new T.Box3().setFromObject(local)
  const data = await runWorker({ type: 'solid', surfaces, min: box.min.toArray(), max: box.max.toArray(), targetMm })
  const result = new T.Group()
  result.name = root.name
  result.add(meshFromArrays(data))
  return result
}
