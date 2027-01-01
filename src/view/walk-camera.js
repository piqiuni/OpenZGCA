import * as T from 'three'
import { hit } from '../maps/zgca/model/src/walking.js'

export const CAMERA_MODES = ['first', 'third-near', 'third-far', 'cinematic']
export const CAMERA_LABELS = {
  first: '第一视角',
  'third-near': '第三视角·近',
  'third-far': '第三视角·远',
  cinematic: '电影模式',
}
const CINEMATIC_SHOTS = ['roadside-track', 'low-hero', 'aerial-follow', 'side-dolly', 'wheel-low']
const clamp = T.MathUtils.clamp
const damp = T.MathUtils.damp

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

export function createWalkCamera({
  camera,
  getTerrain,
  getCollider,
  reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'),
}) {
  let mode = 'first'
  let rearView = false
  let selfie = false
  let armLength = 2.5
  let shotIdx = 0
  let shotTimer = 0
  let shotAnchor = new T.Vector3()
  let shotAnchorValid = false
  let currentFov = 64
  const pivot = new T.Vector3()
  const desired = new T.Vector3()
  const lookAt = new T.Vector3()
  const camPos = new T.Vector3()
  const sample = new T.Vector3()

  function springClip(origin, target, terrain, indoors, minClear = 0.34) {
    const dx = target.x - origin.x
    const dy = target.y - origin.y
    const dz = target.z - origin.z
    const fullDist = Math.hypot(dx, dy, dz)
    if (fullDist < 0.05) return { dist: 0, blocked: false }
    const steps = 18
    let safeT = 1
    let blocked = false
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const px = origin.x + dx * t
      const py = origin.y + dy * t
      const pz = origin.z + dz * t
      const floor = terrain?.groundAt ? terrain.groundAt(px, pz, origin.y - 1.5) : 0
      if (py < floor + minClear) {
        safeT = Math.max(0.18, (i - 1.1) / steps)
        blocked = true
        break
      }
      if (indoors && py > floor + 2.25) {
        safeT = Math.max(0.18, (i - 1.1) / steps)
        blocked = true
        break
      }
      if (hit(px, pz, py)) {
        safeT = Math.max(0.18, (i - 1.2) / steps)
        blocked = true
        break
      }
    }
    return { dist: fullDist * safeT, blocked }
  }

  function pickRoadsideAnchor(targetPos, headingYaw, speed, terrain, indoors) {
    // Test multiple roadside/elevated candidates and require both empty camera spot and clear LOS.
    const side = shotIdx % 2 === 0 ? 1 : -1
    const aheadBase = clamp(9 + Math.abs(speed) * 1.1, 9, 22)
    const fx = -Math.sin(headingYaw)
    const fz = -Math.cos(headingYaw)
    const rx = Math.cos(headingYaw) * side
    const rz = -Math.sin(headingYaw) * side
    const candidates = [
      [aheadBase, 5.8, 1.15],
      [aheadBase, -5.8, 1.15],
      [aheadBase * 0.65, 4.2, 1.4],
      [aheadBase * 0.65, -4.2, 1.4],
      [-7.5, 4.8, 2.2],
      [-7.5, -4.8, 2.2],
      [-8.5, 0, 3.6],
    ]
    for (const [ahead, lat, hOff] of candidates) {
      const cx = targetPos.x + fx * ahead + rx * lat
      const cz = targetPos.z + fz * ahead + rz * lat
      const floor = terrain?.groundAt ? terrain.groundAt(cx, cz, targetPos.y - 1.5) : targetPos.y - 1.5
      const cy = Math.max(floor + 1.35, targetPos.y + (indoors ? 0.2 : hOff))
      if (hit(cx, cz, cy)) continue
      sample.set(cx, cy, cz)
      const clip = springClip(targetPos, sample, terrain, indoors, 0.35)
      if (!clip.blocked) {
        shotAnchor.set(cx, cy, cz)
        shotAnchorValid = true
        return
      }
    }
    // Guaranteed unobstructed chase fallback behind and above subject.
    const fb = desired.set(targetPos.x - fx * 6.5, targetPos.y + (indoors ? 0.65 : 2.8), targetPos.z - fz * 6.5)
    const clip = springClip(targetPos, fb, terrain, indoors, 0.35)
    const t = clip.dist / Math.max(0.05, fb.distanceTo(targetPos))
    shotAnchor.set(
      targetPos.x + (fb.x - targetPos.x) * t,
      targetPos.y + (fb.y - targetPos.y) * t,
      targetPos.z + (fb.z - targetPos.z) * t,
    )
    shotAnchorValid = true
  }

  function baseFov() {
    return camera.aspect < 1 ? 78 : 64
  }

  function setMode(next) {
    if (!CAMERA_MODES.includes(next)) return mode
    mode = next
    rearView = false
    shotTimer = 0
    shotAnchorValid = false
    return mode
  }

  function cycleMode() {
    const idx = CAMERA_MODES.indexOf(mode)
    return setMode(CAMERA_MODES[(idx + 1) % CAMERA_MODES.length])
  }

  function nextCinematicShot(vehicle = null) {
    const count = vehicle ? CINEMATIC_SHOTS.length : CINEMATIC_SHOTS.length - 1
    shotIdx = (shotIdx + 1) % count
    shotTimer = 0
    shotAnchorValid = false
    return CINEMATIC_SHOTS[shotIdx]
  }

  function reset(player, ground, yaw) {
    armLength = mode === 'third-far' ? 4.4 : 2.5
    shotTimer = 0
    shotAnchorValid = false
    currentFov = baseFov()
    camPos.set(player.x + Math.sin(yaw) * 2.5, ground + 1.8, player.z + Math.cos(yaw) * 2.5)
  }

  function apply({ dt, player, ground, yaw, pitch, bodyYaw, motion, vehicle, indoors, eyeState, extraCamBoxes = null }) {
    const terrain = getTerrain()
    const portrait = camera.aspect < 1
    const speed = vehicle ? Math.abs(vehicle.speed) : motion.speed
    const headingYaw = vehicle ? vehicle.yaw : bodyYaw

    // Selfie mode (Snapmatic camera app) overrides framing cleanly.
    if (selfie) {
      const fx = -Math.sin(bodyYaw)
      const fz = -Math.cos(bodyYaw)
      const eyeY = ground + (vehicle ? (vehicle.type === 'bike' ? 1.48 : 1.24) : 1.56)
      pivot.set(player.x, eyeY, player.z)
      desired.set(player.x + fx * 1.55 + Math.cos(bodyYaw) * 0.25, eyeY + 0.08, player.z + fz * 1.55 - Math.sin(bodyYaw) * 0.25)
      const clip = springClip(pivot, desired, terrain, indoors, 0.25)
      const d = Math.max(0.75, clip.dist)
      const dirX = (desired.x - pivot.x) / Math.max(1e-4, desired.distanceTo(pivot))
      const dirY = (desired.y - pivot.y) / Math.max(1e-4, desired.distanceTo(pivot))
      const dirZ = (desired.z - pivot.z) / Math.max(1e-4, desired.distanceTo(pivot))
      camera.position.set(pivot.x + dirX * d, pivot.y + dirY * d, pivot.z + dirZ * d)
      camera.lookAt(player.x, eyeY - 0.06, player.z)
      const targetFov = portrait ? 62 : 48
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov
        camera.updateProjectionMatrix()
      }
      return { thirdPerson: true, cinematic: false, shot: 'selfie', busy: false }
    }

    // 1) First-person mode (default)
    if (mode === 'first') {
      const sprintBoost = !vehicle && motion.running ? 7.0 : (!vehicle ? clamp((speed - 1.5) * 1.8, 0, 4.0) : clamp(speed * 0.65, 0, 10))
      const targetFov = baseFov() + sprintBoost
      currentFov = damp(currentFov, targetFov, 8, Math.max(dt, 0.016))
      if (Math.abs(camera.fov - currentFov) > 0.08) {
        camera.fov = currentFov
        camera.updateProjectionMatrix()
      }
      if (vehicle && vehicle.getDriverEyePose) {
        const eye = vehicle.getDriverEyePose()
        camera.position.set(eye.x, eye.y, eye.z)
        const enclosed = vehicle.type === 'car' || vehicle.type === 'robotaxi'
        const relYaw = wrapAngle(yaw - vehicle.yaw)
        const lookYaw = vehicle.yaw + clamp(relYaw, enclosed ? -2.25 : -2.35, enclosed ? 2.25 : 2.35)
        camera.rotation.set(clamp(pitch, enclosed ? -0.62 : -1.0, enclosed ? 0.48 : 0.75), lookYaw, (vehicle.roll || 0) * (vehicle.type === 'bike' ? 0.45 : 0.25), 'YXZ')
        return { thirdPerson: false, cinematic: false, shot: 'first-vehicle', busy: false, closeFallback: false }
      }
      motion.applyCamera(camera, player, yaw, pitch)
      const raw = camera.position.y
      if (eyeState.y === null || Math.abs(raw - eyeState.y) >= 0.28) eyeState.y = raw
      else eyeState.y += (raw - eyeState.y) * (1 - Math.exp(-clamp(dt, 0, 0.1) * 12))
      if (Math.abs(raw - eyeState.y) < 0.0005) eyeState.y = raw
      camera.position.y = eyeState.y
      return { thirdPerson: false, cinematic: false, shot: 'first', busy: eyeState.y !== raw || Math.abs(currentFov - targetFov) > 0.15, closeFallback: false }
    }

    const collider = getCollider?.()
    const ceilY = collider?.measureCeiling?.(player.x, ground, player.z, 7.2) ?? null
    const underCeiling = indoors || ceilY != null
    const headroom = ceilY != null ? ceilY - ground : (indoors ? 2.95 : 10)

    // 2) Cinematic GTA movie mode
    if (mode === 'cinematic') {
      const shotCount = vehicle ? CINEMATIC_SHOTS.length : CINEMATIC_SHOTS.length - 1
      if (shotIdx >= shotCount) shotIdx = 0
      shotTimer += dt
      const subjectY = ground + (vehicle ? (vehicle.type === 'bike' ? 1.15 : 1.05) : 1.32)
      const subject = sample.set(player.x, subjectY, player.z)
      if (shotTimer > 7.5) {
        shotIdx = (shotIdx + 1) % shotCount
        shotTimer = 0
        shotAnchorValid = false
      }
      const shot = CINEMATIC_SHOTS[shotIdx]
      if (shot === 'roadside-track') {
        if (!shotAnchorValid || shotAnchor.distanceTo(subject) > 34) {
          pickRoadsideAnchor(subject, headingYaw, speed, terrain, underCeiling)
        }
        const los = springClip(subject, shotAnchor, terrain, underCeiling, 0.35)
        const meshDist = collider?.raycastCamera?.(subject, shotAnchor, 0.28, extraCamBoxes) ?? Infinity
        if (los.blocked || meshDist < shotAnchor.distanceTo(subject) - 0.15) {
          pickRoadsideAnchor(subject, headingYaw, speed, terrain, underCeiling)
          const recheck = springClip(subject, shotAnchor, terrain, underCeiling, 0.35)
          const rd = Math.min(recheck.dist, collider?.raycastCamera?.(subject, shotAnchor, 0.28, extraCamBoxes) ?? Infinity)
          const t = rd / Math.max(0.05, shotAnchor.distanceTo(subject))
          camPos.set(
            subject.x + (shotAnchor.x - subject.x) * t,
            subject.y + (shotAnchor.y - subject.y) * t,
            subject.z + (shotAnchor.z - subject.z) * t,
          )
        } else {
          camPos.copy(shotAnchor)
        }
        lookAt.copy(subject)
      } else if (shot === 'low-hero') {
        const back = vehicle ? (vehicle.type === 'bike' ? 3.5 : 5.6) : 2.9
        const side = 1.45
        desired.set(
          player.x + Math.sin(headingYaw) * back + Math.cos(headingYaw) * side,
          ground + (vehicle ? 0.85 : 0.72),
          player.z + Math.cos(headingYaw) * back - Math.sin(headingYaw) * side,
        )
        const clip = springClip(subject, desired, terrain, underCeiling, 0.28)
        const safeDist = Math.min(clip.dist, collider?.raycastCamera?.(subject, desired, 0.28, extraCamBoxes) ?? Infinity)
        const t = safeDist / Math.max(0.05, desired.distanceTo(subject))
        camPos.set(
          subject.x + (desired.x - subject.x) * t,
          Math.max(ground + 0.48, subject.y + (desired.y - subject.y) * t),
          subject.z + (desired.z - subject.z) * t,
        )
        lookAt.set(player.x, ground + (vehicle ? 1.05 : 1.42), player.z)
      } else if (shot === 'aerial-follow') {
        const orbitYaw = headingYaw + 0.42 + Math.sin(shotTimer * 0.28) * 0.3
        const back = vehicle ? 13.5 : (underCeiling ? 2.4 : 8.2)
        const height = underCeiling ? Math.min(2.1, headroom - 0.35) : (vehicle ? 6.8 : 4.8)
        desired.set(
          player.x + Math.sin(orbitYaw) * back,
          ground + height,
          player.z + Math.cos(orbitYaw) * back,
        )
        const clip = springClip(subject, desired, terrain, underCeiling, 0.4)
        const safeDist = Math.min(clip.dist, collider?.raycastCamera?.(subject, desired, 0.28, extraCamBoxes) ?? Infinity)
        const t = safeDist / Math.max(0.05, desired.distanceTo(subject))
        camPos.set(subject.x + (desired.x - subject.x) * t, subject.y + (desired.y - subject.y) * t, subject.z + (desired.z - subject.z) * t)
        lookAt.set(player.x - Math.sin(headingYaw) * 1.4, subjectY, player.z - Math.cos(headingYaw) * 1.4)
      } else if (shot === 'side-dolly') {
        const lat = vehicle ? 5.6 : (underCeiling ? 2.1 : 3.4)
        const drift = Math.sin(shotTimer * 0.45) * 1.8
        desired.set(
          player.x + Math.cos(headingYaw) * lat + Math.sin(headingYaw) * drift,
          ground + (underCeiling ? Math.min(1.55, headroom - 0.35) : 1.5),
          player.z - Math.sin(headingYaw) * lat + Math.cos(headingYaw) * drift,
        )
        const clip = springClip(subject, desired, terrain, underCeiling, 0.32)
        const safeDist = Math.min(clip.dist, collider?.raycastCamera?.(subject, desired, 0.28, extraCamBoxes) ?? Infinity)
        const t = safeDist / Math.max(0.05, desired.distanceTo(subject))
        camPos.set(subject.x + (desired.x - subject.x) * t, subject.y + (desired.y - subject.y) * t, subject.z + (desired.z - subject.z) * t)
        lookAt.set(player.x - Math.sin(headingYaw) * 0.8, subjectY, player.z - Math.cos(headingYaw) * 0.8)
      } else {
        // wheel-low (vehicle close-up)
        const side = 1.85
        desired.set(
          player.x + Math.sin(headingYaw) * 2.1 + Math.cos(headingYaw) * side,
          ground + 0.56,
          player.z + Math.cos(headingYaw) * 2.1 - Math.sin(headingYaw) * side,
        )
        const clip = springClip(subject, desired, terrain, underCeiling, 0.25)
        const safeDist = Math.min(clip.dist, collider?.raycastCamera?.(subject, desired, 0.28, extraCamBoxes) ?? Infinity)
        const t = safeDist / Math.max(0.05, desired.distanceTo(subject))
        camPos.set(subject.x + (desired.x - subject.x) * t, Math.max(ground + 0.38, subject.y + (desired.y - subject.y) * t), subject.z + (desired.z - subject.z) * t)
        lookAt.set(player.x - Math.sin(headingYaw) * 2.4, ground + 0.68, player.z - Math.cos(headingYaw) * 2.4)
      }
      if (ceilY != null) camPos.y = Math.min(camPos.y, ceilY - 0.3)
      camera.position.copy(camPos)
      camera.lookAt(lookAt)
      const targetFov = portrait ? 52 : (shot === 'roadside-track' ? 38 : shot === 'aerial-follow' ? 44 : 41)
      currentFov = damp(currentFov, targetFov, 10, Math.max(dt, 0.016))
      if (Math.abs(camera.fov - currentFov) > 0.08) {
        camera.fov = currentFov
        camera.updateProjectionMatrix()
      }
      return { thirdPerson: true, cinematic: true, shot, busy: true, closeFallback: camPos.distanceTo(subject) < 0.68 }
    }

    // 3) Third-person near / far
    const isFar = mode === 'third-far'
    let targetDist, pivotY, shoulder
    if (vehicle) {
      shoulder = 0
      if (vehicle.type === 'bike') {
        targetDist = isFar ? 4.8 : 3.2
        pivotY = ground + 1.38
      } else if (vehicle.type === 'shuttle') {
        targetDist = isFar ? 7.2 : 4.8
        pivotY = ground + 1.82
      } else {
        targetDist = isFar ? 8.2 : 5.6
        pivotY = ground + 1.56
      }
    } else {
      shoulder = isFar ? 0.16 : 0.42
      targetDist = (isFar ? 4.4 : 2.5) + (motion.speed > 2.2 ? 0.42 : 0)
      pivotY = ground + (isFar ? 1.66 : 1.54)
    }
    if (underCeiling) {
      targetDist = Math.min(targetDist, headroom < 3.0 ? 1.55 : 2.25)
      if (ceilY != null) pivotY = Math.min(pivotY, ceilY - 0.38)
    }
    const camYaw = rearView ? yaw + Math.PI : yaw
    const camPitch = rearView ? clamp(-pitch, -0.35, 0.25) : clamp(pitch, -0.78, 0.65)
    const sinY = Math.sin(camYaw), cosY = Math.cos(camYaw)
    const cosP = Math.cos(camPitch), sinP = Math.sin(camPitch)
    const rightX = cosY, rightZ = -sinY
    pivot.set(player.x + rightX * shoulder, pivotY, player.z + rightZ * shoulder)
    desired.set(
      pivot.x + sinY * cosP * targetDist,
      pivot.y - sinP * targetDist + (vehicle ? 0.55 : 0.18),
      pivot.z + cosY * cosP * targetDist,
    )
    if (ceilY != null) desired.y = Math.min(desired.y, ceilY - 0.34)
    const clip = springClip(pivot, desired, terrain, underCeiling, 0.32)
    const meshDist = collider?.raycastCamera?.(pivot, desired, 0.28, extraCamBoxes) ?? Infinity
    const safeDist = Math.min(clip.dist, meshDist)
    const blocked = clip.blocked || meshDist < desired.distanceTo(pivot) - 0.05
    const rate = blocked ? 22 : 6
    armLength = dt > 0 ? damp(armLength, safeDist, rate, dt) : safeDist
    if (armLength > safeDist) armLength = safeDist
    const rawLen = Math.max(0.05, desired.distanceTo(pivot))
    const factor = armLength / rawLen
    camera.position.set(
      pivot.x + (desired.x - pivot.x) * factor,
      pivot.y + (desired.y - pivot.y) * factor,
      pivot.z + (desired.z - pivot.z) * factor,
    )
    if (ceilY != null) camera.position.y = Math.min(camera.position.y, ceilY - 0.3)
    // Gentle sway reduction when camera reduced-motion is enabled.
    const sway = (!vehicle && !reduced?.matches) ? Math.sin(motion.phase) * motion.stride * 0.012 : 0
    lookAt.set(
      pivot.x - sinY * 12,
      pivot.y + Math.sin(camPitch) * 12 + sway - (vehicle ? 0.2 : 0.08),
      pivot.z - cosY * 12,
    )
    camera.lookAt(lookAt)
    const targetFov = (isFar ? (portrait ? 76 : 62) : (portrait ? 74 : 60)) + (vehicle ? clamp(speed * 0.45, 0, 9.5) : 0)
    currentFov = dt > 0 ? damp(currentFov, targetFov, 7, dt) : targetFov
    if (Math.abs(camera.fov - targetFov) > 0.08) {
      camera.fov = currentFov
      camera.updateProjectionMatrix()
    }
    return {
      thirdPerson: true,
      cinematic: false,
      shot: mode,
      busy: Math.abs(armLength - safeDist) > 0.02 || Math.abs(camera.fov - targetFov) > 0.1,
      closeFallback: armLength < 0.68,
    }
  }

  return {
    get mode() { return mode },
    get label() { return CAMERA_LABELS[mode] },
    get isThirdPerson() { return mode !== 'first' || selfie },
    get isCinematic() { return mode === 'cinematic' && !selfie },
    get rearView() { return rearView },
    get selfie() { return selfie },
    setMode,
    cycleMode,
    nextCinematicShot,
    setRearView(on) { rearView = Boolean(on) },
    setSelfie(on) { selfie = Boolean(on) },
    reset,
    apply,
  }
}
