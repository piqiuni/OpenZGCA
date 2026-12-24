import { A, local, world, height, PI } from './build.js'
import { entryAngle, entryOffset, gateRows } from './layout.js'
import { assembly, mount, ease } from './moving.js'
import { thresholds } from './rooms.js'

const facade = [A[0], A[1], entryAngle]
export const entrance = [...world(facade, entryOffset, 0), entryAngle]
const swing = PI / 2
function wood(box) {
  box(0.47, 0.012, 0, 0.94, 2.166, 0.057, '9e816a')
  for (const s of [-1, 1]) {
    box(0.47, 0.024, 0.03 * s, 0.92, 2.138, 0.008, 'e0bb98')
    box(0.82, 0.891, 0.042 * s, 0.073, 0.32, 0.047, '302e2f')
    box(0.755, 1.015, 0.085 * s, 0.19, 0.031, 0.043, '272629')
  }
  box(0.47, 1.74, 0.037, 0.228, 0.074, 0.009, 'fff8ef')
}
function glass(box) {
  box(0.636, 0.085, 0, 1.26, 2.53, 0.035, '91c4d3', true)
  for (const x of [0.035, 1.238]) box(x, 0.016, 0, 0.066, 2.61, 0.092, '514e4d')
  for (const y of [0.016, 2.56]) box(0.636, y, 0, 1.26, 0.08, 0.098, '555251')
  for (const y of [0.81, 1.93]) box(1.119, y, 0, 0.035, 0.041, 0.256, 'd6d3c7')
  for (const s of [-1, 1]) box(1.119, 0.76, 0.128 * s, 0.038, 1.25, 0.042, 'f3eee2')
}
function flap(box) {
  box(0.27, 0.11, 0, 0.538, 0.78, 0.034, 'a6dbe5', true)
  box(0.27, 0.875, 0, 0.54, 0.025, 0.039, '86afb6')
  box(0.528, 0.11, 0, 0.021, 0.771, 0.039, '86afb6')
  box(0.029, 0.083, 0, 0.066, 0.84, 0.09, 'bbbcb9')
  for (const y of [0.55, 0.63]) box(0.27, y, 0, 0.39, 0.019, 0.038, 'e2f3f2')
}
export function createDoors() {
  const forms = {
    room: assembly(wood, 'wood'),
    glass: assembly(glass, 'metal'),
    gate: assembly(flap, 'metal'),
  }
  const names = { room: '宿舍门', glass: '玻璃正门', gate: '闸机门' }
  const doors = [],
    active = new Set(),
    byFloor = new Map()
  let lastNear = true
  function add(frame, n, type, half, hinge) {
    const y = height(n),
      root = mount(frame, y)
    const leaves = (hinge ? [hinge] : [-1, 1]).map((side) => {
      const leaf = forms[type].clone()
      leaf.position.x = side * half
      leaf.scale.x = -side
      root.add(leaf)
      return { side, leaf }
    })
    const door = {
      frame,
      n,
      y,
      type,
      root,
      leaves,
      half,
      length: hinge ? half * 2 : half,
      angle: 0,
      time: 0,
      goal: 0,
      dir: 1,
    }
    doors.push(door)
    let floor = byFloor.get(n)
    if (!floor) byFloor.set(n, (floor = []))
    floor.push(door)
  }
  add(entrance, 1, 'glass', 1.274)
  for (const [n, [x, z, w]] of Object.entries(gateRows)) {
    for (const s of [-1, 1])
      add([...world(A, x, z + (s * w) / 2), A[2] + PI / 2], Number(n), 'gate', w / 2 - 0.077)
  }
  for (let n = 2; n <= 6; n++)
    for (const { frame, hinge } of thresholds) add(frame, n, 'room', 0.47, hinge)
  function contact(d, x, z, angle) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    return d.leaves.some(({ side }) => {
      const u = d.half - side * x
      const t = Math.min(d.length, Math.max(0, cos * u - sin * z))
      return (u - t * cos) ** 2 + (z + t * sin) ** 2 < 0.235 ** 2
    })
  }
  function closeTo(d, x, z, feet, r) {
    return Math.abs(feet - d.y) < 0.63 && Math.abs(x - d.frame[0]) < r && Math.abs(z - d.frame[1]) < r
  }
  function action(p) {
    let best,
      score = Infinity
    for (const d of doors) {
      if (!closeTo(d, p.x, p.z, p.y - 1.68, 3)) continue
      const [x, z] = local(d.frame, p.x, p.z)
      if (Math.abs(x) > d.half + 0.52 || Math.abs(z) > (d.type === 'glass' ? 2.7 : 1.78)) continue
      const facing = Math.cos(p.yaw - d.frame[2]) * Math.sign(z)
      const cost = Math.abs(z) + 1.45 * Math.abs(x) - 0.56 * facing
      if (cost >= score) continue
      score = cost
      if (active.has(d)) {
        best = { label: (d.goal ? '正在打开' : '正在关闭') + names[d.type] }
        continue
      }
      const goal = 1 - d.goal
      // Residential leaves normally swing into the room. If the player is
      // right behind the closed door, swing away to keep the entry clear.
      const towardHall = z < 0 && (d.type !== 'room' || z > -1.2)
      const dir = goal ? (towardHall ? -1 : 1) : d.dir
      // When closing, test the entire sweep so a player standing in the doorway
      // retains the ability to step clear from either side.
      let clear = true
      for (let i = 0; i <= 10; i++)
        if (contact(d, x, z, (dir * swing * i) / 10)) {
          clear = false
          break
        }
      best = clear
        ? {
            label: (goal ? '打开' : '关闭') + names[d.type],
            run() {
              d.goal = goal
              d.dir = dir
              active.add(d)
            },
          }
        : { label: '请先离开门扇范围' }
    }
    return best
  }
  return {
    action,
    blocked(x, z, feet) {
      for (const [n, floor] of byFloor) {
        if (!(Math.abs(feet - height(n)) < 0.63)) continue
        for (const d of floor) {
          if (!closeTo(d, x, z, feet, 1.92)) continue
          if (contact(d, ...local(d.frame, x, z), d.angle)) return true
        }
      }
      return false
    },
    tick(dt, p) {
      if (!active.size) return false
      for (const d of active) {
        const delta = dt / (d.type === 'gate' ? 0.42 : 0.68)
        const t = d.goal ? Math.min(1, d.time + delta) : Math.max(0, d.time - delta)
        const angle = d.dir * swing * ease(t)
        if (
          p.mode === 'walk' &&
          closeTo(d, p.x, p.z, p.y - 1.68, 2) &&
          contact(d, ...local(d.frame, p.x, p.z), angle)
        ) {
          d.goal = 1 - d.goal
          continue
        }
        d.time = t
        d.angle = angle
        for (const { leaf, side } of d.leaves) leaf.rotation.y = -side * angle
        if (t === d.goal) active.delete(d)
      }
      return true
    },
    show(p) {
      if (p.x <= 61 || p.x >= 210 || p.z <= -168 || p.z >= -64 || p.y > 30) {
        if (!lastNear) return
        for (const d of doors) if (d.type !== 'glass') d.root.visible = false
        lastNear = false
        return
      }
      lastNear = true
      for (const d of doors)
        d.root.visible =
          d.type === 'glass' ||
          (Math.abs(p.y - d.y - 1.68) < 3.6 &&
            Math.abs(p.x - d.frame[0]) < 75 &&
            Math.abs(p.z - d.frame[1]) < 75)
    },
  }
}
