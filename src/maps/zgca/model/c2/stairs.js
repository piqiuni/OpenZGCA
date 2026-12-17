import { box, at, stop, slab, sign, beam, PI, height, base, A, B } from './build.js'
import * as g from '../src/geometry.js'
// Two opposing flights around the centre rail. A continuous ramp drives walking,
// independent of the small risers in the visible mesh.
export function stairs(n) {
  // One return at the end of the windowed corridor, two cores either side
  // of the north courtyard and two in the angled B wing. Only connect to
  // the lobby where there is a ground-level circulation model.
  at(...A, () => {
    core(n)
    at(9.63, 11.5, -PI / 2, () => at(-31.4, -35.07, 0, () => core(n, true)))
    at(47.15, 9.72, 0, () => at(-31.4, -35.07, 0, () => core(n, true)))
  })
  if (n === 1) return
  at(...B, () => {
    at(35.73, -11.47, PI / 2, () => at(-31.4, -35.07, 0, () => core(n, true, 2)))
    at(8.86, -22.17, PI / 2, () => at(-33.06, -36.15, 0, () => core(n, false, 2)))
  })
}
function core(n, front = false, lowest = 1) {
  const left = 29.74,
    right = 33.06,
    x = 31.4,
    a = 37.23,
    b = 40.86,
    back = 42.35
  const rise = n === 6 ? 3.45 : height(n + 1) - base
  const side = (u, v, w, d) => {
    box(u, 0, v, w, rise, d, 'dad8d3')
    stop(u, v, w, d, rise)
  }
  side(left, 38.71, 0.09, 7.32)
  if (front) {
    side(right, 38.71, 0.09, 7.32)
    for (const s of [-1, 1]) side(x + 1.295 * s, 35.07, 0.73, 0.09)
  } else {
    side(right, (a + back) / 2, 0.09, back - a)
    side(x, 35.07, 3.36, 0.09)
  }
  side(x, back, 3.36, 0.09)
  box(x, -0.13, 36.15, 3.32, 0.13, 2.16, 'acaba7')
  g.path(x, 36.15, 3.32, 2.16, base)
  if (front) at(29.74, 36.16, -PI / 2, () => sign(0, 0.46, 0.051, 1.22, 1.72, String(n), '#565554'))
  else at(30.79, 35.07, 0, () => sign(0, 0.46, 0.051, 1.22, 1.72, String(n), '#565554'))
  at(front ? 31.4 : 33.06, front ? 35.07 : 36.15, front ? 0 : PI / 2, () => {
    box(0, 2.34, 0, 2.18, rise - 2.34, 0.16, '48494a')
    for (const dir of [-1, 1]) box(0.92 * dir, 0, 0, 0.16, 2.4, 0.095, '474748')
    box(0.89, 0, 0.12, 0.069, 2.34, 0.23, '555251')
  })
  box(31.35, rise - 0.16, 36.15, 0.45, 0.036, 0.19, 'fff9e1', 'c2lit')
  if (n === 6) {
    slab(x, rise, 38.7, 3.36, 7.34, 'cac9c6')
    side(30.55, a, 1.63, 0.09)
    return
  }
  if (n === lowest) side(32.23, a, 1.65, 0.09)
  const half = rise / 2
  box(x, half - 0.17, (back + b) / 2, 3.31, 0.17, back - b, 'aaa9a5')
  g.path(x, (back + b) / 2, 3.31, back - b, base + half)
  const count = n === 1 ? 13 : 11
  for (let j = 0; j < 2; j++) {
    const u = j ? 32.23 : 30.57,
      z = j ? b : a,
      run = (j ? -1 : 1) * (b - a)
    at(u, (a + b) / 2, j ? -PI / 2 : PI / 2, () =>
      g.path(0, 0, b - a, 1.55, base + j * half, base + (j + 1) * half),
    )
    for (let i = 0; i < count; i++) {
      const v = z + (run * (i + 0.5)) / count,
        y = j * half + (half * (i + 1)) / count
      box(u, y - 0.218, v, 1.605, 0.218, Math.abs(run) / count + 0.005, 'b1afaa')
      box(u, y - 0.002, v - (run * 0.437) / count, 1.59, 0.006, 0.028, '6e7071')
    }
    const rail = j ? 31.51 : 31.29
    for (const dy of [0.17, 0.98])
      beam([rail, j * half + dy, z], [rail, (j + 1) * half + dy, z + run], 0.04, '8a8883')
    for (let i = 0; i <= 17; i++)
      beam(
        [rail, j * half + (half * i) / 17, z + (run * i) / 17],
        [rail, j * half + (half * i) / 17 + 0.98, z + (run * i) / 17],
        0.017,
        '92918f',
      )
  }
  stop(x, (a + b) / 2, 0.083, b - a, rise)
}
