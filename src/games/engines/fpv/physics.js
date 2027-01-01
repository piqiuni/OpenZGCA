// Betaflight Actual Rates 6DoF Quadcopter Physics Engine (240 Hz substeps)
// Ported from AristidesAI/FPV.Sim (MIT) and extended with Angle/Horizon/Acro modes,
// per-motor mixer RPM, prop-wash turbulence, battery sag, Web Gamepad API & trick detector.
import * as T from 'three'

export const FPV_DT = 1 / 240

export const RATE_PRESETS = {
  smooth: { label: '柔和花飞', roll: [140, 480, 0.35], pitch: [140, 480, 0.35], yaw: [120, 380, 0.25] },
  freestyle: { label: '标准穿越', roll: [200, 670, 0.50], pitch: [200, 670, 0.50], yaw: [160, 520, 0.35] },
  race: { label: '竞速狂暴', roll: [240, 820, 0.45], pitch: [240, 820, 0.45], yaw: [200, 640, 0.30] },
}

// Authentic Betaflight Actual Rates formula
export function calculateActualRate(input, centerSens, maxRate, expo) {
  const deflection = Math.abs(input)
  if (deflection < 0.015) return 0
  const curve = Math.pow(deflection, 1 + expo * 3)
  const rateMag = centerSens + (maxRate - centerSens) * curve
  return deflection * rateMag * Math.sign(input)
}

export function pollGamepad() {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return null
  const pads = navigator.getGamepads()
  for (const gp of pads) {
    if (!gp || !gp.connected) continue
    // Mode-2 transmitter / standard Xbox/PS dual-stick mapping
    const dz = v => (Math.abs(v) < 0.06 ? 0 : v)
    return {
      yaw: -dz(gp.axes[0] || 0),
      throttle: -dz(gp.axes[1] || 0),
      roll: dz(gp.axes[2] || 0),
      pitch: -dz(gp.axes[3] || 0),
      id: gp.id,
    }
  }
  return null
}

export class FpvDrone {
  constructor() {
    this.pos = new T.Vector3(10, 12, 26)
    this.vel = new T.Vector3()
    this.quat = new T.Quaternion()
    this.angVel = new T.Vector3() // local deg/s (pitch, yaw, roll)
    this.motors = [0.2, 0.2, 0.2, 0.2] // FL, FR, RL, RR (0..1)
    this.throttle = 0.28
    this.battery = 25.2 // 6S LiPo full charge (4.2V x 6)
    this.mah = 0
    this.gForce = 1
    this.propWash = 0
    this.mode = 'angle' // 'angle' | 'horizon' | 'acro'
    this.rates = RATE_PRESETS.freestyle
    this.maxThrust = 44 // m/s^2 (~4.5:1 thrust-to-weight 5-inch freestyle quad)
    this.gravity = 11.8
    this.drag = 0.42
    // Freestyle trick accumulators
    this.flipAcc = 0
    this.rollAcc = 0
    this.airTricks = []
    this._euler = new T.Euler(0, 0, 0, 'YXZ')
    this._qStep = new T.Quaternion()
    this._up = new T.Vector3()
    this._fwd = new T.Vector3()
    this._right = new T.Vector3()
    this._prevVel = new T.Vector3()
  }

  reset(x, y, z, yawRad = 0) {
    this.pos.set(x, y, z)
    this.vel.set(0, 0, 0)
    this._prevVel.set(0, 0, 0)
    this._euler.set(0, yawRad, 0, 'YXZ')
    this.quat.setFromEuler(this._euler)
    this.angVel.set(0, 0, 0)
    this.throttle = 0.28
    this.propWash = 0
    this.flipAcc = 0
    this.rollAcc = 0
  }

  // input: { roll (-1..1), pitch (-1..1), yaw (-1..1), climb (-1..1), speedScale }
  step(dt, input, floorY, ceilY = 180) {
    const scale = input.speedScale || 1
    const r = this.rates
    this._prevVel.copy(this.vel)

    if (this.mode === 'angle') {
      // Crisp, silky-smooth self-leveling Angle controller with altitude-hold damping
      this._euler.setFromQuaternion(this.quat, 'YXZ')
      const targetPitch = -input.pitch * 0.48
      const targetRoll = -input.roll * 0.52
      this._euler.y += input.yaw * 2.4 * dt
      this._euler.x += (targetPitch - this._euler.x) * Math.min(1, dt * 14)
      this._euler.z += (targetRoll - this._euler.z) * Math.min(1, dt * 14)
      this.quat.setFromEuler(this._euler)

      this._fwd.set(0, 0, -1).applyAxisAngle(new T.Vector3(0, 1, 0), this._euler.y)
      this._right.set(1, 0, 0).applyAxisAngle(new T.Vector3(0, 1, 0), this._euler.y)
      const accel = 52 * scale
      this.vel.addScaledVector(this._fwd, input.pitch * accel * dt)
      this.vel.addScaledVector(this._right, input.roll * accel * 0.88 * dt)
      this.vel.x *= Math.exp(-3.1 * dt)
      this.vel.z *= Math.exp(-3.1 * dt)
      if (Math.abs(input.climb) > 0.02) {
        this.vel.y += input.climb * 30 * scale * dt
        this.vel.y *= Math.exp(-2.8 * dt)
      } else {
        // Rock-solid altitude hold when Space/Shift released (effortless C8 4F window threading!)
        this.vel.y *= Math.exp(-6.5 * dt)
      }
      this.throttle = T.MathUtils.clamp(0.30 + Math.abs(input.pitch) * 0.34 + Math.abs(input.roll) * 0.16 + Math.max(0, input.climb) * 0.36, 0.12, 1)
    } else {
      // True Betaflight Actual Rates 6DoF Acro / Horizon physics
      const rollDeg = calculateActualRate(input.roll, ...r.roll)
      const pitchDeg = calculateActualRate(input.pitch, ...r.pitch)
      const yawDeg = calculateActualRate(input.yaw, ...r.yaw)
      this.angVel.set(pitchDeg, yawDeg, rollDeg)

      this._qStep.setFromEuler(new T.Euler(
        T.MathUtils.degToRad(-pitchDeg * dt),
        T.MathUtils.degToRad(yawDeg * dt),
        T.MathUtils.degToRad(-rollDeg * dt),
        'YXZ'
      ))
      this.quat.multiply(this._qStep).normalize()

      // Horizon mode self-levels gently when sticks are centered
      if (this.mode === 'horizon' && Math.abs(input.roll) < 0.08 && Math.abs(input.pitch) < 0.08) {
        this._euler.setFromQuaternion(this.quat, 'YXZ')
        this._euler.x *= Math.exp(-3.5 * dt)
        this._euler.z *= Math.exp(-3.5 * dt)
        this.quat.setFromEuler(this._euler)
      }

      // Throttle control (in Acro: Space/Shift or stick adjusts throttle smoothly with hover assist)
      if (input.directThrottle != null) {
        this.throttle = T.MathUtils.clamp(input.directThrottle, 0.06, 1)
      } else {
        this.throttle = T.MathUtils.clamp(this.throttle + input.climb * 0.95 * dt, 0.06, 1)
      }

      this._up.set(0, 1, 0).applyQuaternion(this.quat)
      const sag = 0.85 + 0.15 * ((this.battery - 19.8) / 5.4)
      const thrustMag = this.throttle * this.maxThrust * scale * sag
      this.vel.addScaledVector(this._up, thrustMag * dt)
      this.vel.y -= this.gravity * dt
      // Quadratic + linear air drag
      const spd = this.vel.length()
      const drag = Math.exp(-(this.drag + spd * 0.012) * dt)
      this.vel.multiplyScalar(drag)

      // Freestyle flip/roll trick detection
      this.flipAcc += Math.abs(pitchDeg) * dt
      this.rollAcc += Math.abs(rollDeg) * dt
      if (this.flipAcc >= 330) { this.flipAcc = 0; this.airTricks.push('Powerloop / 空翻 360°') }
      if (this.rollAcc >= 330) { this.rollAcc = 0; this.airTricks.push('Barrel Roll 横滚 360°') }
    }

    // Prop-wash turbulence when descending rapidly into own wake
    const desc = Math.max(0, -this.vel.y - 3)
    const horiz = Math.hypot(this.vel.x, this.vel.z)
    this.propWash = T.MathUtils.clamp((desc / 10) * Math.max(0, 1 - horiz / 14), 0, 1)
    if (this.propWash > 0.1) {
      this.vel.x += (Math.random() - 0.5) * this.propWash * 1.4 * dt
      this.vel.z += (Math.random() - 0.5) * this.propWash * 1.4 * dt
    }

    // Position integration & bounds
    this.pos.addScaledVector(this.vel, dt)
    this.pos.x = T.MathUtils.clamp(this.pos.x, -420, 460)
    this.pos.z = T.MathUtils.clamp(this.pos.z, -340, 320)
    if (this.pos.y < floorY) {
      this.pos.y = floorY
      if (this.vel.y < 0) this.vel.y *= -0.18
      this.vel.x *= Math.exp(-6 * dt)
      this.vel.z *= Math.exp(-6 * dt)
    }
    if (this.pos.y > ceilY) {
      this.pos.y = ceilY
      if (this.vel.y > 0) this.vel.y = 0
    }

    // Per-motor mixer RPM for quadcopter 4-channel acoustic synth
    const t0 = this.throttle
    const rM = input.roll * 0.16, pM = input.pitch * 0.16, yM = input.yaw * 0.12
    this.motors[0] = T.MathUtils.clamp(t0 + rM - pM - yM, 0.08, 1)
    this.motors[1] = T.MathUtils.clamp(t0 - rM - pM + yM, 0.08, 1)
    this.motors[2] = T.MathUtils.clamp(t0 + rM + pM + yM, 0.08, 1)
    this.motors[3] = T.MathUtils.clamp(t0 - rM + pM - yM, 0.08, 1)

    // G-force & 6S LiPo battery drain
    const dv = this.vel.clone().sub(this._prevVel).length() / Math.max(1e-4, dt)
    this.gForce = T.MathUtils.lerp(this.gForce, 1 + dv / 9.81, Math.min(1, dt * 8))
    const amps = 8 + this.throttle * this.throttle * 65
    this.mah += (amps * dt) / 3.6
    this.battery = Math.max(19.8, 25.2 - (this.mah / 1300) * 4.4 - this.throttle * 0.55)
  }
}
