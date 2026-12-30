import * as T from 'three'
import { c5RoofOutline } from './c5-plan.js'
import { c8Plan } from './c8-plan.js'
import { c7Plan } from './courtWings.js'
import { northFootprints } from './north.js'
import { ang } from './buildings.js'
import { registered } from './registration.js'
import { spine, deck } from './sky-plan.js'
import { start as teaStart, a as teaAngle } from './teaDeck.js'
import { dOrigin } from './dPlan.js'
import { joyPose } from './joyPlan.js'

function extrudeFootprint(points, height, y0 = 0) {
  const shape = new T.Shape()
  points.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z)
    else shape.lineTo(x, -z)
  })
  shape.closePath()
  const geo = new T.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
  geo.rotateX(-Math.PI / 2)
  if (y0) geo.translate(0, y0, 0)
  return geo
}

function addMass(group, geo, clayMat, edgeMat, x = 0, y = 0, z = 0, rotY = 0, withEdges = true) {
  const mesh = new T.Mesh(geo, clayMat)
  mesh.position.set(x, y, z)
  mesh.rotation.y = rotY
  group.add(mesh)
  if (withEdges) {
    const edges = new T.LineSegments(new T.EdgesGeometry(geo, 24), edgeMat)
    edges.position.copy(mesh.position)
    edges.rotation.copy(mesh.rotation)
    group.add(edges)
  }
}

export function buildWhiteMassing() {
  const group = new T.Group()
  group.name = 'Stage1 White Massing'

  const groundMat = new T.MeshLambertMaterial({ color: 0xe2e7ec })
  const clayMat = new T.MeshLambertMaterial({ color: 0xf1f3f6 })
  const distantMat = new T.MeshLambertMaterial({ color: 0xe9eef2 })
  const edgeMat = new T.LineBasicMaterial({ color: 0x9aaab7, transparent: true, opacity: 0.42 })

  const plinthGeo = new T.PlaneGeometry(1400, 1200)
  plinthGeo.rotateX(-Math.PI / 2)
  const plinth = new T.Mesh(plinthGeo, groundMat)
  plinth.position.set(0, -0.08, -40)
  group.add(plinth)

  // C5: follows registered c5 anchor, -ang rotation, +30 local X offset, c5RoofOutline.
  const [c5x, c5z] = registered('c5', [12, 0])
  const c5Cs = Math.cos(-ang), c5Sn = Math.sin(-ang)
  const c5WorldX = c5x + c5Cs * 30
  const c5WorldZ = c5z + c5Sn * 30
  const c5OutlineLocal = c5RoofOutline.map(([x, z]) => [x - 30, z])
  addMass(group, extrudeFootprint(c5OutlineLocal, 18.4), clayMat, edgeMat, c5WorldX, 0, c5WorldZ, ang)

  // C9: symmetric opposite block (60 x 34 x 18.4 m).
  const [c9x, c9z] = registered('c9', [-12, 0])
  const c9Cs = Math.cos(ang), c9Sn = Math.sin(ang)
  const c9WorldX = c9x + c9Cs * -30 - c9Sn * -17
  const c9WorldZ = c9z + c9Sn * -30 + c9Cs * -17
  addMass(group, new T.BoxGeometry(60, 18.4, 34), clayMat, edgeMat, c9WorldX, 9.2, c9WorldZ, -ang)

  // C5-C9 pergola roof bridge.
  addMass(group, new T.BoxGeometry(24, 0.8, 34), clayMat, edgeMat, 0, 18.2, -17, 0)

  // C7, C8, and C1-C3 apartment blocks.
  addMass(group, extrudeFootprint(c7Plan, 18.6), clayMat, edgeMat)
  addMass(group, extrudeFootprint(c8Plan, 18.6), clayMat, edgeMat)
  for (const ring of northFootprints) {
    addMass(group, extrudeFootprint(ring, 23.4), clayMat, edgeMat)
  }

  // C4 Tea House aligned to teaDeck.start / teaDeck.a.
  const teaGeo = new T.BoxGeometry(26, 8.3, 14)
  const tc = Math.cos(teaAngle), ts = Math.sin(teaAngle)
  const tx = teaStart[0] + tc * 13 - ts * -12
  const tz = teaStart[1] + ts * 13 + tc * -12
  addMass(group, teaGeo, clayMat, edgeMat, tx, 4.15, tz, -teaAngle)

  // Skyway spine ribbon.
  const width = 7.5
  for (let i = 1; i < spine.length; i++) {
    const [ax, az] = spine[i - 1], [bx, bz] = spine[i]
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.1) continue
    const angle = Math.atan2(bz - az, bx - ax)
    const segGeo = new T.BoxGeometry(len, 0.9, width)
    addMass(group, segGeo, clayMat, edgeMat, (ax + bx) * 0.5, deck - 0.45, (az + bz) * 0.5, -angle, false)
  }

  // Distant D-Zone and Joy City horizon volumes for matched silhouettes.
  const dGeo = new T.BoxGeometry(110, 17, 92)
  addMass(group, dGeo, distantMat, edgeMat, dOrigin[0], 8.5, dOrigin[1], -0.4, false)
  const joyGeo = new T.BoxGeometry(140, 26, 85)
  addMass(group, joyGeo, distantMat, edgeMat, joyPose[0] + 100, 13, joyPose[1] - 10, -joyPose[2], false)

  return group
}

export function disposeWhiteMassing(group) {
  if (!group) return
  group.removeFromParent()
  const geometries = new Set()
  const materials = new Set()
  group.traverse(obj => {
    if (obj.geometry) geometries.add(obj.geometry)
    if (obj.material) materials.add(obj.material)
  })
  for (const g of geometries) g.dispose()
  for (const m of materials) m.dispose()
}
