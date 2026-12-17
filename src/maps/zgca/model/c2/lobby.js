import { entryOffset, gateRows } from './layout.js'
import { at, room, wall, stop, slab, H, PI, box, lamp, row, plane, sign, shade } from './build.js'
import { side, lifts, windowBay, windows } from './fixtures.js'

function reception() {
  wall(0.92, 17.55, 6.98, 17.55, 'bca792')
  box(3.95, 3.004, 17.72, 5.94, 0.041, 0.08, 'fff0cd', 'c2lit')
  sign(3.92, 1.907, 17.617, 2.86, 0.434, '北京中关村学院', '#fcf6f0', '', 600)
  sign(3.92, 1.694, 17.617, 2.78, 0.167, 'ZHONGGUANCUN   ACADEMY', '#f6eee4')
  box(3.86, 0.045, 19.45, 4.94, 0.993, 0.75, '292925')
  for (let i = 0; i < 77; i++) box(1.45 + i * 0.063, 0.056, 19.843, 0.035, 0.934, 0.094, '444441')
  box(3.86, 1.032, 19.45, 5.04, 0.092, 0.844, '454745', 'c2steel')
  sign(3.87, 0.213, 19.912, 2.3, 0.638, '学生公寓', '#f6f6ee', '', 800)
  stop(3.86, 19.46, 5.02, 0.81)
  box(3.93, 0.04, 19.019, 4.67, 0.731, 0.25, '857465', 'c2oak')
  for (let i = 0; i < 8; i++) shade(1.58 + i * 0.65, 19.98, 0.93, 0.38)
  // The shelving forms the short return alongside the front desk.
  box(6.81, 0, 18.69, 0.42, 3.08, 2.26, '8c857c')
  for (let j = 0; j < 6; j++) box(6.58, 0.11 + j * 0.563, 18.69, 0.17, 0.042, 2.26, 'ceccc8')
  for (let j = 0; j < 4; j++) box(6.56, 0, 17.58 + j * 0.734, 0.181, 3.07, 0.042, 'bcc1bd')
  stop(6.77, 18.69, 0.56, 2.26)
}
function parcel() {
  // From the gate line the parcel counter is ahead, with its door
  // around the corner on the left as one faces the entrance.
  room(0.36, 14.07, 4.35, 18.48)
  wall(0.36, 14.07, 0.36, 18.48)
  wall(0.36, 18.48, 4.35, 18.48)
  wall(4.35, 14.07, 4.35, 18.48, 'cec5b8')
  wall(0.36, 14.07, 1.22, 14.07)
  wall(2.93, 14.07, 4.35, 14.07)
  row(2.15, 14.3, 2.15, 18.38)
  at(2.075, 14.07, PI, () => {
    for (const s of [-1, 1]) box(0.842 * s, 0, 0, 0.084, 2.44, 0.31, '45413d')
    box(0, 2.44, 0, 1.772, H - 2.43, 0.26, '514e4c')
    sign(-1.35, 1.31, 0.058, 0.76, 0.278, '快递驿站', '#285582', '#eeefed', 700)
  })
  for (const x of [0.83, 3.88]) {
    for (let j = 0; j < 6; j++) box(x, 0.12 + j * 0.395, 16.27, 0.696, 0.044, 3.32, 'e3e3dd')
    for (const d of [-1, 1])
      for (let j = 0; j < 3; j++) box(x + d * 0.323, 0, 14.65 + 1.62 * j, 0.046, 2.26, 0.05, 'bdbdb8')
    stop(x, 16.27, 0.69, 3.32)
  }
}
export function gates(x, z, width) {
  for (const side of [-1, 0, 1]) {
    const u = z + width * side
    box(x, 0, u, 1.22, 0.97, 0.142, 'adaaa1', 'c2steel')
    box(x, 0.958, u, 1.26, 0.055, 0.162, '625e59', 'c2steel')
    box(x - 0.42, 1.016, u, 0.048, 0.222, 0.052, '444440')
    box(x - 0.42, 1.161, u, 0.083, 0.245, 0.156, '353639')
    stop(x, u, 1.22, 0.097)
  }
}
export function groundHall() {
  const z = entryOffset
  room(-0.31, z - 1.56, 0.92, z + 1.56, 'c2tile', 'e1dfd9')
  room(0.92, 8.05, 7.45, 14.07, 'c2tile', 'f0eee8')
  room(4.35, 14.07, 7.45, 17.55, 'c2tile', 'f0eee8')
  room(7.45, 14.47, 9.63, 17.55, 'c2tile', 'f0eee8')
  wall(0.92, 8.05, 0.92, z - 1.56)
  wall(0.92, z + 1.56, 0.92, 14.07)
  wall(-0.24, z - 1.56, 0.92, z - 1.56, '595956')
  wall(-0.31, z + 1.56, 0.92, z + 1.56, '595956')
  box(0.92, 2.735, z, 0.22, 0.45, 3.23, '484741')
  slab(1.76, 0.009, z, 4.18, 2.74, '746f69')
  for (let i = 0; i < 48; i++) slab(-0.24 + i * 0.085, 0.012, z, 0.013, 2.69, '65645f')
  for (const v of [9.35, 11.86, 13.38]) row(1.12, v, 7.35, v)
  box(3.4, H - 0.053, z, 5.7, 0.042, 0.049, 'fffaeb', 'c2lit')
  at(0, -9.5, 0, reception)
  wall(6.98, 8.05, 7.45, 8.05)
  parcel()
  wall(4.35, 17.55, 9.58, 17.55, 'c5bdb0')
  row(4.62, 15.93, 7.12, 15.93)
  room(9.58, 14.47, 16.68, 17.39, 'c2tile', 'f0eee8')
  wall(9.58, 17.39, 16.68, 17.39, 'beb7ae')
  wall(16.68, 14.47, 16.68, 17.39, 'a89b91')
  at(16.68, 16.13, PI / 2, () => windowBay(0, 1.63))
  lifts(true)
  gates(...gateRows[1])
  row(7.29, 15.96, 16.66, 15.96, 2.2)
  box(13.64, 0, 17.079, 5.38, 0.461, 0.505, 'bdaa91', 'c2oak')
  box(13.64, 1.12, 17.292, 5.38, 1.81, 0.071, 'a3a198', 'c2steel')
  box(13.64, 2.877, 17.13, 5.43, 0.033, 0.293, 'fff4dc', 'c2lit')
  box(13.64, 0.46, 17.13, 5.4, 0.034, 0.42, 'e0dad3')
  for (const x of [11.02, 11.83, 12.64, 16.24]) box(x, 0.484, 17.12, 0.049, 2.4, 0.421, 'cbc7c0')
  for (let i = 0; i < 4; i++) box(11.83, 0.86 + i * 0.526, 17.13, 1.602, 0.036, 0.41, 'd7d4cd')
  stop(13.64, 17.14, 5.37, 0.192)
  for (let i = 0; i < 74; i++) box(7.02 + i * 0.13, H - 0.11, 15.93, 0.048, 0.105, 2.86, 'd1cfc9')
}
// The unfilmed circulation from the main hall to the stairs is approximate.
// Keep it distinct from the typical floors, with no fictitious bedrooms.
export function groundLink() {
  room(7.45, 9.72, 9.63, 14.47)
  wall(7.45, 7.56, 7.45, 8.05)
  wall(9.63, 9.72, 9.63, 9.84)
  wall(9.63, 13.16, 9.63, 14.47)
  row(8.54, 9.78, 8.54, 14.52)
  room(7.45, 7.56, 51.19, 9.72)
  side(
    7.45,
    7.56,
    51.19,
    7.56,
    [
      [4, 'panel'],
      [15, 'panel'],
      [32, 'panel'],
      [38, 'panel'],
    ],
    'dbcfc1',
  )
  wall(49, 9.72, 48.81, 9.72)
  side(45.49, 9.72, 9.63, 9.72, [
    [17, 'panel'],
    [31, 'stair'],
  ])
  row(7.7, 8.65, 51.19, 8.65)
  room(49, 9.72, 51.19, 37.23)
  side(
    51.19,
    7.56,
    51.19,
    37.23,
    [
      [6, 'panel'],
      [14, 'panel'],
      [24, 'panel'],
    ],
    'dbcfc1',
  )
  side(49, 35.07, 49, 9.72, [
    [5, 'panel'],
    [20, 'stair'],
  ])
  row(50.1, 9.72, 50.1, 35.07)
  room(33.06, 35.07, 49, 37.23)
  windows(33.06, 35.07, 49, 35.07, 5)
  wall(51.19, 37.23, 33.06, 37.23)
  row(33.12, 36.15, 51, 36.15)
}
