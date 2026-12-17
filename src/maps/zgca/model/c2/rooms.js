import { at, to, wall, room, lamp, box, plane, H, stop, shade } from './build.js'
import { door, windowBay } from './fixtures.js'

// One plan for all five residential levels. The corridor is along +Z.
// The cropped end bays use the available depth inside the imported shell.
export const thresholds = []
export function dorms(x, z, u, v, count, depth, weights = []) {
  const widths = Array.from({ length: count }, (_, i) => weights[i] ?? 1)
  const pitch = Math.hypot(u - x, v - z) / widths.reduce((a, b) => a + b)
  at(x, z, Math.atan2(v - z, u - x), () => {
    let edge = 0
    wall(0, -depth, 0, 0)
    for (const [i, ratio] of widths.entries()) {
      const w = pitch * ratio,
        s = i % 2 ? -1 : 1
      at(edge, 0, 0, () => {
        room(0, -depth, w, 0, 'c2tile', 'd9d4cb')
        wall(w, -depth, w, 0)
        wall(0, -depth, w, -depth)
        at(w / 2, -depth, 0, () => windowBay(0, Math.min(w - 0.4, 1.86)))
        lamp(w / 2, -depth * 0.61, 0.96, 3.7)
        lamp(w / 2 + s * 0.47, -1.18, 0.64, 2.25)
        // Paired return walls at the entry, as outlined on the photographed plan.
        const inset = Math.min(w * 0.39, 1.28),
          p = s === 1 ? inset : w - inset
        wall(p, -0.06, p, -2.12, 'ddd5c8')
        wall(p, -2.12, p - s * 0.26, -2.12, 'ddd5c8')
        const a = w / 2 + s * Math.min(0.59, w * 0.19)
        wall(0, 0, a - 0.57, 0)
        wall(a + 0.57, 0, w, 0)
        at(a, 0, 0, () => {
          box(0, 2.18, 0, 1.16, H - 2.18, 0.108, 'f2f0eb')
          plane(0, 2.18, 0.065, 1.3, H - 2.18, '5995b3')
          for (const j of [-1, 1]) {
            box(j * 0.579, 0, 0.023, 0.15, 2.18, 0.076, '5995b3')
            box(j * 0.521, 0, 0, 0.088, 2.23, 0.205, 'b79677', 'c2oak')
            stop(j * 0.526, 0, 0.078, 0.09)
          }
          box(0, 2.173, 0, 1.118, 0.072, 0.202, 'b69371', 'c2oak')
          shade(0, 0, 0.58, 0.21)
          const [a, b] = to(0, 0),
            [c, d] = to(1, 0)
          thresholds.push({ frame: [a, b, Math.atan2(d - b, c - a)], hinge: s, depth })
        })
      })
      if (i > 0 && i % 2 === 0) door(edge, i % 6 === 0 ? 'cabinet' : 'panel')
      edge += w
    }
  })
}
