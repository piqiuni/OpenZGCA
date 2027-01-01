const eyeHeight = 1.68
const maxStep = .10
const GRAVITY = 17.5
const JUMP_VELOCITY = 6.0

const CODE_MAP = {
  KeyW: 'KeyW', KeyA: 'KeyA', KeyS: 'KeyS', KeyD: 'KeyD',
  ArrowUp: 'KeyW', ArrowDown: 'KeyS', ArrowLeft: 'KeyA', ArrowRight: 'KeyD',
  ShiftLeft: 'ShiftLeft', ShiftRight: 'ShiftLeft', Space: 'Space',
  KeyV: 'KeyV', KeyM: 'KeyM', KeyT: 'KeyT', KeyP: 'KeyP',
  KeyF: 'KeyF', KeyH: 'KeyH', KeyE: 'KeyE', KeyC: 'KeyC', KeyQ: 'KeyQ', KeyG: 'KeyG',
  Digit1: 'Digit1', Digit2: 'Digit2', Digit3: 'Digit3', Digit4: 'Digit4', Digit5: 'Digit5', Digit6: 'Digit6',
  Escape: 'Escape',
}
const KEY_MAP = {
  w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD',
  arrowup: 'KeyW', arrowdown: 'KeyS', arrowleft: 'KeyA', arrowright: 'KeyD',
  shift: 'ShiftLeft', ' ': 'Space', spacebar: 'Space',
  v: 'KeyV', m: 'KeyM', t: 'KeyT', p: 'KeyP',
  f: 'KeyF', h: 'KeyH', e: 'KeyE', c: 'KeyC', q: 'KeyQ', g: 'KeyG',
  1: 'Digit1', 2: 'Digit2', 3: 'Digit3', 4: 'Digit4', 5: 'Digit5', 6: 'Digit6',
  escape: 'Escape',
}
const KEYCODE_MAP = {
  87: 'KeyW', 65: 'KeyA', 83: 'KeyS', 68: 'KeyD',
  38: 'KeyW', 40: 'KeyS', 37: 'KeyA', 39: 'KeyD',
  16: 'ShiftLeft', 32: 'Space',
  86: 'KeyV', 77: 'KeyM', 84: 'KeyT', 80: 'KeyP',
  70: 'KeyF', 72: 'KeyH', 69: 'KeyE', 67: 'KeyC', 81: 'KeyQ', 71: 'KeyG',
  49: 'Digit1', 50: 'Digit2', 51: 'Digit3', 52: 'Digit4', 53: 'Digit5', 54: 'Digit6',
  27: 'Escape',
}

// Guard against OS/Edge pointer-lock acquisition spikes, multi-monitor jumps, and NaN deltas.
export function sanitizeLookDelta(dx, dy, maxStep = 65, spikeCutoff = 220) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return [0, 0]
  if (Math.hypot(dx, dy) > spikeCutoff) return [0, 0]
  return [
    Math.max(-maxStep, Math.min(maxStep, dx)),
    Math.max(-maxStep, Math.min(maxStep, dy)),
  ]
}

// Resilient key resolver covering Windows Edge + Chinese IME (key='Process', keyCode=229)
// as well as drivers/virtual keyboards where event.code is empty or 'Unidentified'.
export function resolveWalkKey(event) {
  if (!event) return ''
  if (event.code && event.code !== 'Unidentified' && CODE_MAP[event.code]) return CODE_MAP[event.code]
  const k = typeof event.key === 'string' ? event.key.toLowerCase() : ''
  if (k && KEY_MAP[k]) return KEY_MAP[k]
  const kc = event.keyCode || event.which
  if (kc && KEYCODE_MAP[kc]) return KEYCODE_MAP[kc]
  return ''
}

export function createFirstPersonMotion(reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')) {
  let vx, vz, phase, stride, speed, eyeFloor, settling
  let jumpHeight, vy, grounded, stamina, justLanded, stepPulse, lastStepHalf, exhausted, isRunning
  function reset(ground = 0) {
    vx = vz = phase = stride = speed = 0
    eyeFloor = ground
    settling = false
    jumpHeight = 0
    vy = 0
    grounded = true
    stamina = 1
    justLanded = false
    stepPulse = false
    lastStepHalf = 0
    exhausted = false
    isRunning = false
  }
  reset()

  function triggerJump() {
    if (!grounded && jumpHeight > 0.02) return false
    vy = JUMP_VELOCITY
    grounded = false
    justLanded = false
    return true
  }

  function step(dt, keys, yaw, player, ground, surfaceAt) {
    justLanded = false
    stepPulse = false
    if (dt <= 0) return ground
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'))
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'))
    const wantsRun = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && Boolean(forward || side)
    if (exhausted && stamina > 0.25) exhausted = false
    const running = wantsRun && !exhausted && stamina > 0.06
    isRunning = running && grounded
    if (running) {
      stamina = Math.max(0, stamina - 0.22 * dt)
      if (stamina <= 0.02) exhausted = true
    } else {
      stamina = Math.min(1, stamina + (forward || side ? 0.14 : 0.24) * dt)
    }

    const pace = (running ? 3.75 : 1.62) / Math.max(1, Math.hypot(forward, side))
    const sin = Math.sin(yaw), cos = Math.cos(yaw)
    const targetX = (side * cos - forward * sin) * pace
    const targetZ = (-side * sin - forward * cos) * pace
    // Integrate the exponential velocity curve over the entire frame, including on slow devices.
    const rate = forward || side ? 9 : 16
    const blend = 1 - Math.exp(-rate * dt)
    const dx = targetX * dt + (vx - targetX) * blend / rate
    const dz = targetZ * dt + (vz - targetZ) * blend / rate
    vx += (targetX - vx) * blend
    vz += (targetZ - vz) * blend
    if (Math.abs(vx) < .001) vx = 0
    if (Math.abs(vz) < .001) vz = 0

    const startX = player.x, startZ = player.z
    const steps = Math.ceil(Math.hypot(dx, dz) / maxStep)
    // The map resolves overlapping floors from the actual feet, never the damped camera.
    function move(x, z) {
      const height = surfaceAt(x, z, ground)
      if (!Number.isFinite(height) || Math.abs(height - ground) > .6) return false
      player.x = x
      player.z = z
      ground = height
      return true
    }
    for (let i = 0; i < steps; i++) {
      const x = player.x + dx / steps, z = player.z + dz / steps
      if (move(x, z)) continue
      if (!dz || !move(x, player.z)) vx = 0
      if (!dx || !move(player.x, z)) vz = 0
    }

    // Jump integration
    if (!grounded || vy !== 0 || jumpHeight > 0) {
      jumpHeight += vy * dt
      vy -= GRAVITY * dt
      if (jumpHeight <= 0) {
        jumpHeight = 0
        vy = 0
        grounded = true
        justLanded = true
      }
    }

    const distance = Math.hypot(player.x - startX, player.z - startZ)
    speed = distance / dt
    const stepLength = .74 + Math.max(0, speed - 1.62) * .21
    const prevPhase = phase
    phase = (phase + distance * Math.PI / stepLength) % (2 * Math.PI)
    const halfIdx = Math.floor(phase / Math.PI)
    if (grounded && distance > 0.005 && (halfIdx !== lastStepHalf || phase < prevPhase)) {
      stepPulse = true
      lastStepHalf = halfIdx
    }
    const targetStride = grounded ? Math.min(1, speed / 1.62) : 0
    stride += (targetStride - stride) * (1 - Math.exp(-14 * dt))
    if (stride < .001) stride = 0
    eyeFloor += (ground - eyeFloor) * (1 - Math.exp(-15 * dt))
    settling = Math.abs(ground - eyeFloor) > .0005
    if (!settling) eyeFloor = ground
    return ground
  }

  function applyCamera(camera, player, yaw, pitch) {
    const amount = reduced?.matches ? 0 : stride
    const runMul = isRunning ? 1.55 : 1
    const sway = Math.sin(phase) * amount
    const bob = Math.cos(phase * 2) * amount
    camera.position.set(
      player.x + Math.cos(yaw) * sway * .022 * runMul,
      eyeFloor + eyeHeight + jumpHeight - bob * .02 * runMul,
      player.z - Math.sin(yaw) * sway * .022 * runMul,
    )
    camera.rotation.set(pitch + bob * .0024 * runMul, yaw, sway * .0048 * runMul, 'YXZ')
  }

  return {
    reset, step, applyCamera, triggerJump,
    get moving() { return Boolean(vx || vz || stride || settling || !grounded) },
    get running() { return isRunning },
    get phase() { return phase },
    get stride() { return stride },
    get speed() { return speed },
    get jumpHeight() { return jumpHeight },
    get vy() { return vy },
    get grounded() { return grounded },
    get stamina() { return stamina },
    get justLanded() { return justLanded },
    get stepPulse() { return stepPulse },
  }
}
