import { face } from '../src/geometry.js'
import { base, at, box, plane, stop, wall, sign, H, shade, PI, beam, slab } from './build.js'
import { liftCenters } from './layout.js'
const blue = '5995b3',
  charcoal = '37383a',
  oak = 'c6a486'
export function door(x, type) {
  if (type === 'cabinet') {
    box(x, 0.37, 0.067, 0.82, 1.78, 0.046, 'b5b1a8', 'c2steel')
    for (const y of [0.402, 1.0]) plane(x, y, 0.092, 0.758, y > 0.8 ? 1.121 : 0.563, 'ba2531')
    for (let j = -2; j <= 2; j++) plane(x + j * 0.06, 1.47, 0.095, 0.043, 0.44, 'f0eeee')
    sign(x, 1.105, 0.097, 0.53, 0.176, '消火栓', '#fff')
  } else if (type === 'window') {
    windowBay(x, 1.57)
  } else {
    const w = type === 'panel' ? 0.87 : 1.39
    box(x, 0, 0.069, w, 2.25, 0.04, '393738')
    for (const s of [-1, 1]) plane(x + s * w * 0.24, 0.022, 0.092, w * 0.473, 2.2, '656263', 'c2steel')
    if (type === 'stair') {
      plane(x + 0.21, 0.94, 0.095, 0.245, 1.11, '272a2a')
      box(x - 0.04, 0.915, 0.145, 0.218, 0.033, 0.042, 'a29786')
    }
  }
}
// The wall front faces local +Z. Fixture offsets follow the ordered endpoints.
export function side(x, z, u, v, items = [], c) {
  wall(x, z, u, v, c)
  at(x, z, Math.atan2(v - z, u - x), () => {
    for (const [s, t] of items) door(s, t)
  })
}
export function windows(x, z, u, v, n) {
  const w = Math.hypot(u - x, v - z) / n
  wall(x, z, u, v)
  at(x, z, Math.atan2(v - z, u - x), () => {
    for (let i = 0; i < n; i++) windowBay((i + 0.5) * w, Math.min(1.76, w - 0.32))
  })
}
export function windowBay(x, w) {
  box(x, 0.67, 0.089, w, 1.68, 0.09, '342f2e')
  for (const s of [-1, 1]) {
    plane(x + s * w * 0.239, 0.74, 0.138, w * 0.442, 1.544, '283238', 'c2steel')
    plane(x + s * w * 0.239, 2.176, 0.14, w * 0.442, 0.027, '424944')
  }
  box(x, 0.637, 0.132, w + 0.078, 0.053, 0.205, '837e75')
  box(x, 0.115, 0.175, w * 0.82, 0.46, 0.107, 'a4a39f')
  for (let j = -Math.floor(w * 6); j <= Math.floor(w * 6); j++)
    box(x + j * 0.064, 0.097, 0.216, 0.048, 0.495, 0.069, 'e8e6df')
}
export function letter(x, z, a, str) {
  at(x, z, a, () => {
    plane(0, 0, 0.06, 0.94, H, blue)
    sign(0, 0.86, 0.065, 0.78, 1.1, str, '#f6f3e8')
  })
}
export function divider(x, z, length, angle, vertical = false) {
  at(x, z, angle, () => {
    if (vertical) {
      for (let i = 0; i < length; i += 0.109) box(i, 0.02, 0, 0.046, H - 0.04, 0.084, 'bd9979', 'c2oak')
    } else {
      box(length / 2, 0, 0, length, 0.905, 0.18, 'cfb798', 'c2oak')
      box(length / 2, 0.905, 0, length, 0.029, 0.2, '7a6658')
      for (let i = 0; i < length; i += 0.86) box(i + 0.1, 0.935, 0, 0.025, H - 0.935, 0.025, '494341')
      for (let i = 0; i < 10; i++)
        box(length / 2, 1 + 0.16 * i, 0, length, 0.038, 0.158, 'dfc6a8', 'c2oak')
    }
    stop(length / 2, 0, length, 0.09)
  })
}
export function table(x, z, w, d) {
  box(x, 0.734, z, w, 0.055, d, 'ebe7de')
  for (const s of [-1, 1])
    for (const t of [-1, 1])
      beam(
        [x + s * (w / 2 - 0.04), 0.01, z + t * (d / 2 - 0.05)],
        [x + s * (w / 2 - 0.13), 0.74, z + t * (d / 2 - 0.09)],
        0.036,
        'a7a4a0',
      )
  shade(x, z, 1.2)
  stop(x, z, w, d, 1)
}
export function laundry() {
  // Looking towards the windows, the machines and water unit are on the right.
  at(30.86, -17.22, 0, () => {
    for (const x of [0, 0.82]) {
      box(x, 0, 0.41, 0.746, 1.027, 0.709, 'f3f2ed')
      plane(x, 0.84, 0.77, 0.7, 0.129, 'a9a7a5')
      plane(x, 0.857, 0.775, 0.59, 0.103, '202429')
      for (const [r, d, c] of [
        [0.318, 0.78, 'd5d2cb'],
        [0.271, 0.784, '7b8081'],
        [0.242, 0.788, '24282c'],
        [0.187, 0.792, '333d46'],
      ]) {
        const pts = 24
        for (let i = 0; i < pts; i++) {
          const a = (2 * PI * i) / pts,
            b = (2 * PI * (i + 1)) / pts
          diskFace(x, 0.469, d, r, a, b, c)
        }
      }
      shade(x, 0.52, 1)
      stop(x, 0.41, 0.75, 0.71, 1.04)
    }
    box(2.32, 0, 0.39, 0.61, 1.802, 0.586, '898881', 'c2steel')
    plane(2.32, 0.135, 0.687, 0.52, 1.565, charcoal)
    box(2.32, 0.86, 0.705, 0.531, 0.035, 0.12, 'cac6c0')
    plane(2.32, 1.309, 0.708, 0.542, 0.171, 'b2aca7')
    stop(2.32, 0.39, 0.6, 0.57)
  })
  divider(34.08, -17.21, 1.44, PI / 2, true)
  table(34.92, -16.72, 1.2, 0.72)
}
function diskFace(x, y, z, r, a, b, c) {
  face(
    [
      [x, base + y, z],
      [x + r * Math.cos(a), base + y + r * Math.sin(a), z],
      [x + r * Math.cos(b), base + y + r * Math.sin(b), z],
    ],
    c,
    'c2steel',
  )
}
export function pantry() {
  at(45.34, 12.45, PI / 2, () => {
    box(0, 0, 0.33, 3.71, 0.912, 0.633, oak, 'c2oak')
    box(0, 0.9, 0.37, 3.8, 0.055, 0.736, 'f6f3ec')
    box(0, 1.645, 0.264, 3.71, 0.86, 0.45, 'c9a989', 'c2oak')
    for (let i = -2; i <= 2; i++) {
      box(0.618 * i, 0, 0.65, 0.01, 0.9, 0.014, '8d7864')
      box(0.618 * i, 1.65, 0.493, 0.01, 0.85, 0.011, '8d7864')
    }
    stop(0, 0.34, 3.73, 0.643, 1.23)
  })
  table(43.3, 15.88, 1.26, 0.84)
}
export function lifts(lobby = false) {
  // Three recessed stainless-steel portals facing +z.
  box(9.69, 0, 14.59, 0.22, H, 0.12, 'b9a693')
  box(16.47, 0, 14.59, 0.43, H, 0.12, 'b9a693')
  for (const x of liftCenters) {
    const finish = lobby ? 'b9a693' : 'c9b59e'
    box(x, 2.26, 14.594, 2.17, H - 2.26, 0.112, finish, 'c2oak')
    for (const s of [-1, 1]) {
      box(x + s * 0.846, 0, 14.594, 0.478, 2.26, 0.112, finish, 'c2oak')
      box(x + s * 0.643, 0, 14.57, 0.065, 2.32, 0.34, '504844', 'c2steel')
    }
    box(x, 2.303, 14.719, 1.359, 0.095, 0.114, '564c48', 'c2steel')
    box(x - 0.843, 0.945, 14.672, 0.131, 0.36, 0.043, '978d80', 'c2steel')
    plane(x - 0.843, 1.155, 14.695, 0.092, 0.115, '212322')
    slab(x, 0.004, 14.766, 1.37, 0.245, '9d998f', 'c2steel')
    shade(x, 14.8, 0.9, 0.3)
    if (lobby) sign(x, 2.434, 14.673, 0.36, 0.3, 'ABC'[liftCenters.indexOf(x)], '#fffdf5', '', 700)
  }
  box(13.02, H - 0.08, 14.761, 7.08, 0.046, 0.092, 'fff2d1', 'c2lit')
}
export function floorNumber(n) {
  for (const x of [11.91, 14.11]) sign(x, 2.067, 14.686, 0.355, 0.285, n + 'F', '#684431', '', 700)
  if (n !== 1)
    at(10.62, 17.37, PI, () => {
      plane(0, 0, 0.059, 1.12, H, '68a1bc')
      sign(0, 0.14, 0.071, 1.134, 2.455, String(n), '#50453e')
      sign(-1.27, 1.534, 0.067, 1.01, 0.361, 'floor', '#63574c')
    })
}
