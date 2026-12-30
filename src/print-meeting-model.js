import * as T from 'three'

// GLTFLoader strips dots from node names (e.g. "Recess.001" -> "Recess001"),
// so match both raw Blender names and sanitized Three.js names.
const ceilingPart = /^(?:Ceiling|Recess|Panel)(?:\.?\d+)?$/
// +Z front wall (Return), its left/right skirting (excluding Skirt.001 on the
// offset Pier), and the two wall sockets mounted on Return.
const frontPart = /^(?:Return|Skirt(?:\.?002)?|Socket(?:\.?\d+)?|Contact(?:\.?\d+)?)$/

// Keep the cached GLB geometries/materials untouched by flagging printShared.
export function prepareMeetingC8(source, { cutaway = false } = {}) {
  const room = source.clone(true)
  room.userData.printShared = true
  const remove = []
  room.traverse(node => {
    if (node === room) return
    if (ceilingPart.test(node.name)) {
      remove.push(node)
      return
    }
    if (cutaway && frontPart.test(node.name)) {
      node.visible = false
      node.userData.printAlways = true
    }
  })
  for (const node of remove) node.removeFromParent()
  return room
}
