// ZGCA Campus Multi-Story Blizzard Snowdrift Terrain Adapter for Rimefall.
// Preserves Rimefall's exact lattice geometry (W=1153, H=1633, X0=576, D0=192) so
// snowfield.js, tracks.js, snowfx.js, and snowlight.js GPU shaders operate natively.
import { noise } from './noise.js'
import { lineX } from './course.js'

export const HALF_WIDTH = 120
export const FINISH = 320
export const START_X = 54
export const FINISH_X = -44

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export function smooth(a, b, v) {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function bell(v) {
  const f = Math.max(0, 1 - v * v)
  return f * f
}

// Sculpted elevation profile: drops from 27.5 m (towering beside C5/C9 5-story 18.4 m roofs)
// down across Skywalk (y~12.5m), C5 Plaza (y~7m), C8 flank (y~3.5m) to West Football Field (y~0.35m).
export function base(d) {
  if (d <= 0) return 27.5 - d * 0.08
  const u = clamp(d / FINISH)
  // Smooth steep-to-shallow alpine ski profile with natural speed transition
  const drop = 27.15 * Math.pow(1 - u, 1.48) + 0.35
  return drop
}

const KICKERS = [
  { d: 52, len: 16, h: 2.8, xOff: -4, w: 14 },
  { d: 112, len: 19, h: 3.6, xOff: 0, w: 16 },
  { d: 174, len: 18, h: 3.0, xOff: 3, w: 15 },
  { d: 232, len: 20, h: 3.5, xOff: -2, w: 16 },
]

const W = 1153, H = 1633, X0 = 576, D0 = 192
const heights = new Float32Array(W * H)
const loaded = new Uint8Array(H)
// surface pack: R rock, G wind crust, B ice, A tracked
const snow = new Uint8Array(W * H * 4)
const kinds = ['powder', 'crust', 'ice', 'tracked', 'rock']

function halfCorridor(d) {
  return 28 + 14 * smooth(20, 220, d)
}

function makeRow(j) {
  if (loaded[j]) return
  loaded[j] = 1
  const d = j - D0
  const start = j * W

  // Outside the ZGCA campus snowdrift longitudinal span -> tuck beneath ground (discarded by shader)
  if (d < -26 || d > FINISH + 56) {
    heights.fill(-4.0, start, start + W)
    return
  }

  const cx = lineX(0, clamp(d, 0, FINISH))
  const hw = halfCorridor(d)
  const floor = base(d)
  const startApron = smooth(-24, -4, d)
  const endApron = 1 - smooth(FINISH + 16, FINISH + 52, d)
  const longMask = startApron * endApron

  // Fast fill outside horizontal bounds of the drift
  const minI = Math.max(0, Math.floor(cx - hw - 24 + X0))
  const maxI = Math.min(W - 1, Math.ceil(cx + hw + 24 + X0))
  heights.fill(-4.0, start, start + minI)
  heights.fill(-4.0, start + maxI + 1, start + W)

  for (let i = minI; i <= maxI; i++) {
    const x = i - X0
    const lat = x - cx
    const absLat = Math.abs(lat)
    const edge = absLat / hw

    if (edge >= 1.55) {
      heights[start + i] = -4.0
      continue
    }

    // Natural gentle half-pipe banking keeps rider flowing smoothly down the campus snowdrift
    const bank = edge < 1 ? edge * edge * 2.2 : 2.2
    const roll = 0.55 * noise(x * 0.055, d * 0.055) + 0.22 * noise(x * 0.14, d * 0.14)
    const sastrugi = 0.14 * noise(x * 0.34, d * 0.18)

    let kicker = 0
    for (const k of KICKERS) {
      const t = (d - (k.d - k.len)) / k.len
      if (t > 0 && t < 1.35) {
        const wMask = bell((lat - k.xOff) / k.w)
        if (wMask > 0.001) {
          const prof = t < 0.85 ? Math.pow(t / 0.85, 1.75) : Math.max(0, 1 - (t - 0.85) / 0.24)
          kicker += k.h * wMask * prof
        }
      }
    }

    // Flat start platform at d ~ 0 and clean finish runout
    const plat = 1 - smooth(1, 14, Math.abs(d))
    let y = floor + (bank + roll + sastrugi + kicker) * (1 - plat * 0.85)

    // Smoothly taper outer drift walls down into campus ground so the snowbank anchors naturally
    const sideMask = 1 - smooth(0.92, 1.48, edge)
    const mask = longMask * sideMask
    if (mask < 1) {
      y = -3.8 + (y + 3.8) * mask
    }

    heights[start + i] = y

    const p = (start + i) * 4
    const packed = smooth(0.85, 0.25, edge) * (0.45 + 0.35 * smooth(0, 260, d))
    const crust = smooth(0.55, 1.05, edge) * 0.45
    snow[p] = 0 // no dark alpine rock patch over campus snow
    snow[p + 1] = Math.round(clamp(crust) * 255)
    snow[p + 2] = Math.round(clamp(kicker > 0.5 ? 0.2 : 0.04) * 255)
    snow[p + 3] = Math.round(clamp(packed) * 255)
  }
}

export function terrainData() {
  for (let j = 0; j < H; j++) makeRow(j)
  return { heights, snow, W, H, X0, D0 }
}

function lattice(x, d, out) {
  const ix = clamp(x + X0, 0, W - 1.00001)
  const iz = clamp(d + D0, 0, H - 1.00001)
  const i = ix | 0, j = iz | 0, u = ix - i, v = iz - j, p = j * W + i
  if (!loaded[j]) makeRow(j)
  if (!loaded[j + 1]) makeRow(j + 1)
  const a = heights[p], b = heights[p + 1], c = heights[p + W], e = heights[p + W + 1]
  const h = Math.max(0.05, (a + (b - a) * u) * (1 - v) + (c + (e - c) * u) * v)
  if (!out) return h
  out.y = h
  out.dx = (height(x + 0.75, d) - height(x - 0.75, d)) / 1.5
  out.dd = (height(x, d + 0.75) - height(x, d - 0.75)) / 1.5
  const k = (p + (u > 0.5 ? 1 : 0) + (v > 0.5 ? W : 0)) * 4
  const code = snow[k + 3] > 140 ? 3 : snow[k + 2] > 127 ? 2 : snow[k + 1] > 127 ? 1 : 0
  out.surface = kinds[code]
  out.depth = code === 0 ? 0.55 : code === 1 ? 0.22 : 0.16
  return out
}

export function height(x, d) { return lattice(x, d, null) }
export function sample(x, d, out = {}) { return lattice(x, d, out) }
