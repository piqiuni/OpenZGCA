import { A, B, at, wall, box, room, lamp, row, PI, local, world, slab, H, sign } from './build.js'
import { side, windows, letter, windowBay, laundry, divider, lifts, pantry, table } from './fixtures.js'
import { dorms } from './rooms.js'

// Local axes are aligned with the two façades. Dimensions are fitted to the
// photographed plan, then moved inwards to clear the older exterior model.
function bWing() {
  // Short return, marked B. Only the inside wall has apartments on this stretch.
  room(7.76, -22.17, 9.96, -9.55)
  room(7.76, -9.55, 37.91, -7.39)
  dorms(7.76, -7.39, 7.76, -22.17, 5, 6.38, [1, 1, 1, 1, 1.4])
  wall(9.96, -22.17, 9.96, -9.55)
  at(9.96, -20.9, PI / 2, () => windowBay(0, 1.61))
  letter(9.96, -10.04, PI / 2, 'B')
  dorms(37.91, -7.39, 7.76, -7.39, 11, 6.35)
  dorms(9.96, -9.55, 28.23, -9.55, 6, 6.17)
  wall(28.23, -9.55, 35.73, -9.55)
  letter(29.11, -9.55, 0, 'B')
  row(8.87, -22.17, 8.87, -9.8)
  row(7.76, -8.47, 37.91, -8.47)
  at(37.91, -8.47, PI / 2, () => windowBay(0, 1.92))
  // Turn into the long internal wing. The left recess has a slatted partition.
  room(35.73, -42.2, 37.91, -9.55)
  wall(35.73, -9.55, 35.73, -9.82)
  wall(35.73, -13.13, 35.73, -13.41)
  room(28.53, -17.22, 35.73, -13.41)
  wall(35.73, -13.41, 28.53, -13.41)
  windows(28.53, -13.41, 28.53, -17.22, 1)
  wall(28.53, -17.22, 35.73, -17.22)
  laundry()
  row(28.6, -15.14, 35.5, -15.14)
  dorms(35.73, -17.22, 35.73, -34.46, 6, 6.45)
  dorms(37.91, -42.43, 37.91, -7.39, 12, 6.71, [1.6, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.34])
  row(36.82, -41.6, 36.82, -9.45)
}
function elbow() {
  // The reading room occupies the angle between both wings. The cladding
  // returns around the corner, keeping the entry next to the B corridor clear.
  const [x0, z0] = local(A, ...world(B, 28.64, -37.78))
  const [u, v] = local(A, ...world(B, 37.91, -42.43))
  at(...B, () => {
    room(28.64, -41.74, 35.73, -34.46)
    wall(35.73, -34.46, 28.64, -34.46)
    windows(28.64, -34.46, 28.64, -37.78, 1)
    divider(35.73, -36.6, 5.15, -PI / 2)
    table(30.74, -35.04, 1.6, 0.67)
    table(33.6, -39.38, 1.1, 0.72)
    lamp(30.5, -36.7)
    lamp(34.2, -37.68)
    slab(32.18, 0.009, -38.1, 7.1, 7.26, 'c4a180', 'c2plank')
    box(32.22, H - 0.13, -34.74, 7.02, 0.124, 0.324, 'fffbdd', 'c2lit')
    at(32.8, -34.46, PI, () => sign(0, 1.26, 0.071, 4.72, 0.6, 'VIDEO ROOM', '#f3e7d9'))
  })
  at(...A, () => {
    room(0.83, 31.33, 7.45, 35.8)
    slab(4.12, 0.014, 33.62, 6.67, 4.59, 'c8a47e', 'c2plank')
    wall(x0, z0, 0.83, 31.33)
    side(0.83, 31.33, 7.45, 31.33, [], 'b66c44')
    divider(7.45, 35.94, 4.59, -PI / 2)
    lamp(4.52, 33.57)
    box(4.1, H - 0.087, 31.56, 6.52, 0.074, 0.19, 'fff3dd', 'c2lit')
    box(6.93, H - 0.099, 33.53, 0.12, 0.073, 4.31, 'fff3e3', 'c2lit')
    // Small overlap at the mitre keeps the two floor surfaces continuous.
    room(7.45, 31.33, 9.63, 37.39)
    wall(u, v, 9.63, 37.39)
    dorms(9.63, 17.37, 9.63, 37.39, 7, 6.17)
    lamp(8.49, 35.54)
  })
}
function aWing() {
  room(7.45, 9.72, 9.63, 31.33)
  dorms(7.45, 31.33, 7.45, 7.56, 8, 6.63, [1, 1, 1, 1, 1, 1, 1, 1.55])
  wall(9.63, 14.47, 9.63, 13.16)
  wall(9.63, 9.84, 9.63, 9.72)
  row(8.55, 9.69, 8.55, 34.3)
  // Elevator hall
  room(9.63, 14.47, 16.68, 17.37)
  wall(16.68, 17.37, 9.63, 17.37)
  wall(16.68, 14.47, 16.68, 17.37)
  at(16.68, 16.69, PI / 2, () => windowBay(0, 1.02))
  lifts()
  row(9.67, 15.91, 16.45, 15.91, 2.7)
  box(13.13, H - 0.067, 17.29, 6.91, 0.05, 0.07, 'fff3d5', 'c2lit')
  // Long cross-corridor, looking towards the kitchenette
  room(7.45, 7.56, 51.19, 9.72)
  dorms(7.45, 7.56, 49, 7.56, 14, 6.62, [1.42, 1.54])
  side(49, 7.56, 51.19, 7.56, [[1.1, 'panel']])
  dorms(41.76, 9.72, 17.21, 9.72, 8, 6.38)
  side(17.21, 9.72, 9.63, 9.72, [[4.4, 'stair']])
  row(7.64, 8.64, 51.11, 8.64)
  room(41.76, 9.72, 45.34, 16.62)
  wall(41.76, 16.62, 41.76, 9.72)
  wall(45.34, 9.72, 45.34, 16.62)
  windows(45.34, 16.62, 41.76, 16.62, 1)
  pantry()
  row(43.53, 9.75, 43.53, 16.62)
  wall(49, 9.72, 48.81, 9.72)
  wall(45.49, 9.72, 45.34, 9.72)
  // Eastern wing and the windowed last return
  room(49, 9.72, 51.19, 37.23)
  dorms(51.19, 7.56, 51.19, 37.23, 10, 6.58, [1.54, 1, 1, 1, 1, 1, 1, 1, 1, 1.35])
  dorms(49, 35.07, 49, 17.24, 6, 6.46)
  wall(49, 17.24, 49, 9.72)
  row(50.09, 9.8, 50.09, 35.16)
  room(33.06, 35.07, 49, 37.23)
  windows(33.06, 35.07, 45.3, 35.07, 4)
  side(45.3, 35.07, 49, 35.07, [
    [1.38, 'panel'],
    [2.78, 'panel'],
  ])
  dorms(51.19, 37.23, 33.06, 37.23, 6, 5.24, [1.3, 1, 1, 1, 1, 1.25])
  row(33.18, 36.15, 51.16, 36.15)
}
export function apartments() {
  at(...B, bWing)
  elbow()
  at(...A, aWing)
}
