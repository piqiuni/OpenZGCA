import * as g from './src/geometry.js'
import { prepareViewer } from './src/viewerGeometry.js'
import { at, A, B, level, local, height, beginLight, finishLight, materials } from './c2/build.js'
import { apartments } from './c2/upper.js'
import { floorNumber } from './c2/fixtures.js'
import { groundHall, groundLink, gates } from './c2/lobby.js'
import { stairs } from './c2/stairs.js'
import { gateRows } from './c2/layout.js'
import { createDoors } from './c2/doors.js'
import { createLifts } from './c2/elevators.js'

function inC2({ x, z, y }) {
  if (x < 80 || x > 190 || z < -144 || z > -80 || y > 23.2 || y < 0) return false
  const [u, v] = local(A, x, z),
    [p, q] = local(B, x, z)
  return (
    (u > 0.05 &&
      u < 58.65 &&
      v > 0 &&
      v < 43.5 &&
      (v < 17.76 || u < 17.4 || u > 41.7 || (u > 29 && v > 34.28))) ||
    (p > 0 && p < 45.9 && q < 0 && q > -43 && (q > -17.34 || p > 28.37 || (p < 10.28 && q > -26.57)))
  )
}
export function install(terrain) {
  const meshes = []
  let shown = true
  function finish(n) {
    const first = g.model.children.length
    g.finish()
    const slice = g.model.children.slice(first)
    prepareViewer({ children: slice })
    for (const m of slice) {
      m.castShadow = m.receiveShadow = false
      meshes.push([m, n])
    }
    return slice
  }
  // The three-dimensional template, light atlas and textures are shared by
  // floors 2–6, with distinct floor plates, numbers, obstacles and stairs.
  const obStart = g.obstacles.length,
    pathStart = g.paths.length
  beginLight()
  level(3)
  apartments()
  const typical = finishLight()
  materials(typical, 'typical')
  const standard = finish(3)
  const obstacles = g.obstacles.slice(obStart),
    paths = g.paths.slice(pathStart)
  for (const n of [2, 4, 5, 6]) {
    const dy = height(n) - height(3)
    for (const source of standard) {
      const m = source.clone()
      m.name = source.name.replace('interior 3', 'interior ' + n)
      m.position.y = dy
      m.userData.group = 'C2 interior ' + n
      g.model.add(m)
      meshes.push([m, n])
    }
    for (const o of obstacles) g.obstacles.push({ ...o, base: o.base + dy, top: o.top + dy })
    for (const p of paths) g.paths.push({ ...p, y: p.y + dy, end: p.end + dy })
  }
  for (const n of [2, 3, 4, 5, 6]) {
    level(n)
    at(...A, () => {
      floorNumber(n)
      if (n === 6) gates(...gateRows[6])
    })
    stairs(n)
    finish(n)
  }
  beginLight()
  level(1)
  at(...A, () => {
    groundHall()
    groundLink()
    floorNumber(1)
  })
  stairs(1)
  materials(finishLight(), 'lobby')
  finish(1)
  const doors = createDoors()
  const lifts = createLifts()
  const walk = terrain.walk
  terrain.walk = (x, z, feet = 0) => {
    if (x > 78 && x < 194 && z > -145 && z < -79) {
      if (doors.blocked(x, z, feet)) return null
      const h = lifts.walk(...local(A, x, z), feet)
      if (h !== undefined) return h
    }
    return walk(x, z, feet)
  }
  terrain.tick = (dt, control) => {
    const moved = doors.tick(dt, control.pose)
    return lifts.tick(dt, control) || moved
  }
  terrain.interact = lifts.interact
  terrain.action = (p) => {
    if (p.mode !== 'walk') return
    const [x, z] = local(A, p.x, p.z)
    if (x < 11.4 && z > 14.95 && Math.sin(p.yaw - A[2]) < -0.5) {
      const gate = doors.action(p)
      if (gate) return gate
    }
    return lifts.action(p) ?? doors.action(p)
  }
  const update = terrain.update
  terrain.update = (time, camera) => {
    const { x, y, z } = camera.position
    if (x > 61 && x < 210 && z > -168 && z < -64 && y < 30) {
      shown = true
      for (const [m, n] of meshes)
        m.visible = y > height(n) - 2.6 && y < height(n) + 6.58
      doors.show(camera.position)
      lifts.show(camera.position)
    } else if (shown) {
      for (const [m] of meshes) m.visible = false
      doors.show(camera.position)
      lifts.show(camera.position)
      shown = false
    }
    update(time, camera)
  }
  terrain.hidePin = (item, pose) =>
    item.id?.startsWith('c2-') || (item.id === 'c2' && pose.mode === 'walk')
  terrain.indoors = inC2
  terrain.walkIn = (place) => place.id === 'c2' || place.id?.startsWith('c2-')
}
