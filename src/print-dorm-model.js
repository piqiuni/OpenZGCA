import * as T from 'three'

const shellPart = /^(?:Wall_|Skirt_|DoorMain_|DoorBath_|Partition_|Win_|Beam_|Floor$)/
const frontPart = /^(?:CutawayFront$|Wall_South|Skirt_South|BathTile_S_)/

// The walkthrough GLB is grouped by room, the editable public GLB by object.
// Prune the clone, never the source shared with other presets.
export function prepareDorm(source, { shell, cutaway }) {
  const room = source.clone(true)
  const remove = []
  room.traverse(node => {
    if (node === room) return
    const name = node.name
    if (name === 'CutawayRoof' || name === 'Ceiling') remove.push(node)
    if (shell) {
      if (['Bedroom', 'Kitchen', 'Bathroom'].includes(name)) remove.push(node)
      if (node.isMesh) {
        const group = node.parent.name
        // The window frames were batched into Furnishings in the walkthrough.
        const frame = /^(Detail_frame|Detail_skirt|Cutaway_Wall)$/.test(node.material?.name)
        const structural = group === 'Structure' || name === 'Structure' ||
          (['CutawayFront', 'CutawayInner', 'Furnishings'].includes(group) && frame)
        if (!structural && !shellPart.test(name)) remove.push(node)
      }
    }
    if (cutaway && frontPart.test(name)) {
      node.visible = false
      node.userData.printAlways = true
    }
  })
  for (const node of remove) node.removeFromParent()
  return room
}

// A single closed height field, including sides and underside. Unlike overlapping
// glyph boxes this supports counters, Chinese glyphs and recessed artwork alike.
export function makeDormPlate(mask, width, height, { engraved, scale, offset }) {
  const positions = [], colors = [], indices = []
  const brass = new T.Color(0xe4b65f), ink = new T.Color(0x392d21)
  const w = 1.1 * scale, d = w * (height - 1) / (width - 1)
  const base = -.012
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const i = z * width + x
      const v = mask[i] / 255
      const y = engraved ? .078 - .043 * v : .046 + .043 * v
      positions.push((x / (width - 1) - .5) * w, y, (z / (height - 1) - .5) * d)
      colors.push(brass.r + (ink.r - brass.r) * v, brass.g + (ink.g - brass.g) * v, brass.b + (ink.b - brass.b) * v)
      if (x && z) indices.push(i - width - 1, i - 1, i, i - width - 1, i, i - width)
    }
  }
  const rim = []
  for (let i = 0; i < width; i++) rim.push(i)
  for (let i = 1; i < height; i++) rim.push(i * width + width - 1)
  for (let i = width - 2; i >= 0; i--) rim.push((height - 1) * width + i)
  for (let i = height - 2; i > 0; i--) rim.push(i * width)
  const bottom = positions.length / 3
  for (const i of rim) {
    positions.push(positions[3 * i], base, positions[3 * i + 2])
    colors.push(brass.r, brass.g, brass.b)
  }
  const center = positions.length / 3
  positions.push(0, base, 0)
  colors.push(brass.r, brass.g, brass.b)
  rim.forEach((top, i) => {
    const j = (i + 1) % rim.length
    indices.push(top, rim[j], bottom + j, top, bottom + j, bottom + i, center, bottom + i, bottom + j)
  })
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const plate = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: .66 }))
  plate.name = 'EntrancePlate'
  plate.userData.printOwned = true
  // Empty bay on the existing floor: x 6.19–7.44, z 1.44–2.815 (metres).
  plate.position.set(6.815, 0, 2.1275 + offset * (.63 - d / 2))
  return plate
}
