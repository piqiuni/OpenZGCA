import * as T from 'three'
import { canvas, text } from '../src/geometry.js'
import { A, local, height, PI } from './build.js'
import { liftCenters } from './layout.js'
import { mount, assembly, ease } from './moving.js'

const floors = [1, 2, 3, 4, 5, 6]
const atFloor = (y) => floors.find((n) => Math.abs(y - height(n)) < 0.61)
const nearestFloor = (y) =>
  floors.reduce((a, b) => (Math.abs(height(a) - y) < Math.abs(height(b) - y) ? a : b))
const inside = (dx, z) => Math.abs(dx) <= 0.72 && z >= 13.44 && z <= 14.25
const panelZ = 14.614
const keyX = (n) => 0.34 + 0.134 * ((n - 1) % 2)
const keyY = (n) => 1.288 + 0.14 * Math.floor((n - 1) / 2)
function cabin(box) {
  // Coordinates follow the lift hall. Leave room between the rear wall and stairs.
  box(0, -0.095, 13.98, 1.95, 0.095, 1.53, '645e57')
  box(0, 0.001, 13.95, 1.8, 0.008, 1.36, 'b39860')
  box(0, 0.009, 13.95, 1.74, 0.004, 1.3, 'e1dcd5')
  box(0, 2.36, 13.94, 1.95, 0.08, 1.49, 'd9d4c7')
  box(0, 2.352, 13.94, 1.61, 0.012, 1.2, 'fffff6')
  for (const s of [-1, 1]) {
    box(0.94 * s, 0, 13.93, 0.063, 2.36, 1.44, 'bbb9b5')
    box(0.894 * s, 0.08, 13.91, 0.023, 2.19, 1.23, 'e1ddd6')
    box(0.86 * s, 0.91, 13.93, 0.042, 0.045, 1.06, '66665e')
    box(0.86 * s, 0.946, 13.93, 0.045, 0.012, 1.05, 'f6f4ea')
    box(0.764 * s, 0, 14.486, 0.294, 2.32, 0.074, '8f8880')
    for (const z of [13.5, 14.33]) box(0.884 * s, 0.902, z, 0.06, 0.056, 0.048, '757571')
  }
  box(0, 2.255, 14.514, 1.83, 0.101, 0.174, '736f68')
  box(0, 0, 13.24, 1.94, 2.36, 0.067, '98968f')
  for (const x of [-0.62, 0, 0.62]) box(x, 0.055, 13.278, 0.61, 2.24, 0.018, 'cfcdc8')
  box(-0.31, 0.91, 13.349, 1.006, 0.05, 0.052, '76746d')
  box(-0.31, 0.952, 13.349, 1.006, 0.014, 0.055, 'f4f4ee')
  for (const x of [-0.7, 0.128]) box(x, 0.914, 13.312, 0.055, 0.049, 0.073, '7c7b76')
  box(0.407, 0.71, 13.303, 0.33, 1.27, 0.031, '5b5852')
  box(0.407, 0.729, 13.321, 0.303, 1.23, 0.015, '262526')
  for (const n of floors) box(keyX(n), keyY(n) - 0.05, 13.335, 0.1, 0.101, 0.025, '66635e')
  for (const x of [-0.76, 0.76]) box(x, 2.33, 13.942, 0.081, 0.025, 1.32, 'ffffef')
  for (const y of [0.052, 2.211]) box(0, y, 13.304, 1.78, 0.027, 0.017, '7a7772')
}
function doorPanel(box) {
  box(0, 0.001, 0, 0.608, 2.262, 0.041, '908984')
  for (const s of [-1, 1]) {
    box(0, 0.05, 0.022 * s, 0.593, 2.18, 0.005, 'aba49f')
    box(0.296 * s, 0.01, 0, 0.009, 2.24, 0.051, '716c6a')
  }
}
function displayTexture(n, buttons = false, lit = false) {
  const map = canvas(128, 128, (ctx, w, h) => {
    ctx.fillStyle = lit ? '#cd532c' : buttons ? '#45433f' : '#16191b'
    ctx.fillRect(0, 0, w, h)
    text(ctx, String(n), 64, 69, buttons ? 85 : 97, buttons ? '#fffbf1' : '#ff6346', 'Arial', 600, 111)
  })
  return new T.MeshBasicMaterial({ map, toneMapped: false })
}
function createCar(index, bank, panels, body, digits, labels) {
  const x = liftCenters[index],
    car = body.clone()
  const state = { n: 1, y: height(1), target: 1, phase: 'idle', time: 0, open: 0, hold: 0 }
  car.position.set(x, state.y, 0)
  bank.add(car)
  const screens = [],
    keys = [],
    calls = []
  function screen(parent, x, y, z, w, h, back = false, key = 0) {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), key ? labels[key] : digits[1])
    mesh.position.set(x, y, z)
    if (back) mesh.rotation.y = PI
    parent.add(mesh)
    if (!key) screens.push(mesh)
    return mesh
  }
  screen(car, 0.407, 1.77, 13.334, 0.226, 0.233)
  screen(car, 0, 2.304, 14.421, 0.23, 0.099, true)
  for (const n of floors) {
    const key = screen(car, keyX(n), keyY(n), 13.35, 0.094, 0.096, false, n)
    key.userData.floor = n
    keys.push(key)
  }
  function doors(parent, z) {
    const pair = [panels.clone(), panels.clone()]
    parent.add(...pair)
    return (f) => pair.forEach((p, i) => p.position.set((2 * i - 1) * (0.306 + 0.615 * ease(f)), 0, z))
  }
  const doorsInCar = doors(car, 14.555)
  const landing = {}
  for (const n of floors) {
    const frame = new T.Group()
    frame.position.set(x, height(n), 0)
    bank.add(frame)
    screen(frame, -0.843, 1.214, 14.698, 0.087, 0.107)
    const call = screen(frame, -0.843, 1.052, 14.704, 0.094, 0.098, false, 'call')
    call.userData.floor = n
    calls.push(call)
    landing[n] = doors(frame, panelZ)
    landing[n](0)
  }
  doorsInCar(0)
  function occupied(p) {
    if (p.mode !== 'walk' || Math.abs(p.y - 1.68 - state.y) > 0.61) return false
    const [u, v] = local(A, p.x, p.z)
    return inside(u - x, v)
  }
  function phase(next) {
    if (next === 'opening') {
      for (const key of keys) key.material = labels[key.userData.floor]
      for (const call of calls) call.material = labels.call
    }
    state.phase = next
    state.time = 0
    state.hold = 0
  }
  function request(n, riding = false) {
    if (riding) keys[n - 1].material = labels.active[n]
    else calls[n - 1].material = labels.called
    state.target = n
    if (state.open > 0 && state.n !== n) phase('closing')
    else if (state.n !== n) phase('moving')
    else phase('opening')
  }
  function tick(dt, control) {
    const { pose: p } = control
    if (state.phase === 'idle') {
      if (!state.open) return false
      // Hold for a passenger in the cabin or at the sill. An empty lift
      // closes after a short wait and can be called again from either side.
      const [u, v] = local(A, p.x, p.z)
      if (
        p.mode === 'walk' &&
        Math.abs(p.y - 1.68 - state.y) < 0.61 &&
        Math.abs(u - x) < 0.94 &&
        v >= 13.38 &&
        v <= 15.12
      ) {
        state.hold = 0
        return false
      }
      state.hold += dt
      if (state.hold >= 8) phase('closing')
      else return false
    }
    state.time += dt
    if (state.phase === 'moving') {
      const start = height(state.n),
        end = height(state.target)
      const t = Math.min(1, state.time / (1.04 + Math.abs(end - start) / 3.8))
      const y = t === 1 ? end : start + (end - start) * ease(t)
      if (occupied(p)) control.carry(y - state.y)
      state.y = y
      car.position.y = y
      for (const screen of screens) screen.material = digits[nearestFloor(y)]
      if (t === 1) {
        state.n = state.target
        phase('opening')
      }
    } else {
      const opening = state.phase === 'opening'
      const t = Math.min(1, state.time / 0.88)
      state.open = opening ? t : 1 - t
      landing[state.n](state.open)
      doorsInCar(state.open)
      if (t === 1) phase(!opening && state.target !== state.n ? 'moving' : 'idle')
    }
    return true
  }
  function action(p, dx, z) {
    const n = atFloor(p.y - 1.68),
      label = 'ABC'[index] + ' 梯'
    const rider = occupied(p)
    if (!rider && (!n || Math.abs(dx) > 1.09 || z < 14.24 || z > 17.35)) return
    if (state.phase === 'moving') {
      const direction = state.target > state.n ? '上行' : '下行'
      return {
        label: label + ' · ' + direction + ' ' + nearestFloor(state.y) + ' 层 → ' + state.target + ' 层',
      }
    }
    if (state.phase !== 'idle')
      return { label: label + (state.phase === 'opening' ? ' · 正在开门' : ' · 正在关门') }
    if (rider) {
      const choices = floors
        .filter((f) => f !== state.n)
        .map((f) => ({
          name: f + ' 层',
          run() {
            if (occupied(p) && state.phase === 'idle') request(f, true)
          },
        }))
      choices.push({
        name: state.open ? '关门' : '开门',
        run() {
          if (occupied(p) && state.phase === 'idle') phase(state.open ? 'closing' : 'opening')
        },
      })
      return { label: label + ' · 当前 ' + state.n + ' 层 · 选层', choices }
    }
    if (state.n === n && state.open === 1) return { label: label + ' · 请走进轿厢' }
    return { label: '呼叫 ' + label + ' · ' + n + ' 层', run: () => request(n) }
  }
  function walk(dx, z, feet) {
    if (Math.abs(feet - state.y) > 0.61) return null
    if (inside(dx, z)) return state.y
    if (z <= 14.25 || state.phase !== 'idle' || state.open !== 1 || Math.abs(dx) > 0.38) return null
    return state.y
  }
  function press(p, ray) {
    if (state.phase !== 'idle') return false
    const rider = occupied(p)
    const hit = ray.intersectObjects(rider ? keys : calls, false)[0]
    if (!hit || hit.distance > 3.1) return false
    const floor = hit.object.userData.floor
    if (rider) {
      if (floor === state.n && state.open) return false
    } else {
      const [u, z] = local(A, p.x, p.z)
      if (z < 14.94 || z > 17.35 || u < 10.26 || Math.abs(u - x) > 1.6 || atFloor(p.y - 1.68) !== floor)
        return false
      if (state.open && state.n === floor) return false
    }
    request(floor, rider)
    return true
  }
  return { walk, action, tick, press }
}
export function createLifts() {
  const bank = mount(A)
  const panels = assembly(doorPanel, 'metal'),
    body = assembly(cabin, 'metal')
  const digits = [null, ...floors.map((n) => displayTexture(n))]
  const labels = [null, ...floors.map((n) => displayTexture(n, true))]
  labels.active = [null, ...floors.map((n) => displayTexture(n, true, true))]
  labels.call = displayTexture('↕', true)
  labels.called = displayTexture('↕', true, true)
  const ray = new T.Raycaster()
  const cars = liftCenters.map((_, i) => createCar(i, bank, panels, body, digits, labels))
  const closest = (x) =>
    liftCenters.reduce((a, b, i) => (Math.abs(x - b) < Math.abs(x - liftCenters[a]) ? i : a), 0)
  return {
    interact(p, camera, x, y) {
      if (p.mode !== 'walk' || !bank.visible) return false
      ray.setFromCamera({ x: 2 * x - 1, y: 1 - 2 * y }, camera)
      return cars.some((car) => car.press(p, ray))
    },
    tick(dt, control) {
      let changed = false
      for (const car of cars) if (car.tick(dt, control)) changed = true
      return changed
    },
    action(p) {
      const [x, z] = local(A, p.x, p.z)
      if (x < 10.12 || (x < 10.32 && z > 14.25) || x > 16.45 || z < 13.4 || z > 17.35) return
      const i = closest(x)
      return cars[i].action(p, x - liftCenters[i], z)
    },
    walk(x, z, feet) {
      if (x < 9.68 || x > 16.68 || z < 13.18 || z > 14.94) return undefined
      const i = closest(x)
      return cars[i].walk(x - liftCenters[i], z, feet)
    },
    show(p) {
      bank.visible = p.x > 85 && p.x < 194 && p.z > -170 && p.z < -69 && p.y < 30
    },
  }
}
