import { FINISH, FINISH_X } from './terrain.js'

export function barrierSide(x, d) {
  const q = d - FINISH
  const a = Math.abs(x - FINISH_X)
  if (q < -18 || q > 32 || a > 28) return 0
  const side = x < FINISH_X ? -1 : 1
  if (a < 12 || a > 24) return 0
  return a < 18 ? -side : side
}

export function checkCorral(s, _input, dt) {
  if (s.d < FINISH - 22 || s.d > FINISH + 32) return 0
  const side = barrierSide(s.x, s.d)
  if (side && s.height <= 2.2) {
    if (s.speed > 4) { s.spray = 1; s.compression = Math.max(0.4, s.compression) }
    const keep = 1 - Math.min(0.7, Math.max(30, 1.8 * s.speed) * dt)
    s.vx *= keep; s.vd *= keep
    if (s.grounded) s.vy *= keep
    s.speed = Math.hypot(s.vx, s.vd, s.vy)
  }
  return side
}

export function brakeSide(s) {
  return barrierSide(s.x, s.d)
}
