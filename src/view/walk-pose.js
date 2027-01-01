import * as T from 'three'

const { Quaternion, Vector3, MathUtils } = T

export const OUTFIT_PALETTES = [
  { id: 'orig', label: '原色', rgb: [1.0, 1.0, 1.0], hex: '#9aa0a6' },
  { id: 'urban', label: '城市灰蓝', rgb: [0.56, 0.62, 0.72], hex: '#4a5568' },
  { id: 'stealth', label: '暗夜黑', rgb: [0.42, 0.46, 0.52], hex: '#262d36' },
  { id: 'teal', label: '学院青', rgb: [0.68, 0.96, 0.92], hex: '#1e8e7e' },
  { id: 'navy', label: '藏蓝', rgb: [0.68, 0.78, 1.05], hex: '#2c4c86' },
  { id: 'warm', label: '暖咖', rgb: [1.08, 0.88, 0.72], hex: '#8e6244' },
  { id: 'oat', label: '燕麦白', rgb: [1.14, 1.11, 1.05], hex: '#d8d2c5' },
  { id: 'forest', label: '墨绿', rgb: [0.72, 0.92, 0.76], hex: '#2f5d42' },
]

// Supports Grab3D (Spine02 -> Spine01 -> Spine -> neck -> Head), Mixamo/RPM, and legacy tevy.dev rigs.
export function findRigBones(avatar) {
  const byAny = (...names) => {
    for (const n of names) {
      const obj = avatar.getObjectByName(n)
      if (obj) return obj
    }
    return null
  }
  const hasGrab3DSpine = Boolean(avatar.getObjectByName('Spine02'))
  const map = {
    hips: byAny('hips', 'Hips'),
    spine: hasGrab3DSpine ? byAny('Spine02') : byAny('spine', 'Spine'),
    spine1: hasGrab3DSpine ? byAny('Spine01') : byAny('spine1', 'Spine1'),
    chest: hasGrab3DSpine ? byAny('Spine') : byAny('chest', 'Spine2'),
    neck: byAny('neck', 'Neck'),
    head: byAny('head', 'Head'),
    eye_L: byAny('eye_L', 'LeftEye'),
    eye_R: byAny('eye_R', 'RightEye'),
    jaw: byAny('jaw', 'Jaw'),
    shoulder_L: byAny('shoulder_L', 'LeftShoulder'),
    upperarm_L: byAny('upperarm_L', 'LeftArm'),
    forearm_L: byAny('forearm_L', 'LeftForeArm'),
    hand_L: byAny('hand_L', 'LeftHand'),
    shoulder_R: byAny('shoulder_R', 'RightShoulder'),
    upperarm_R: byAny('upperarm_R', 'RightArm'),
    forearm_R: byAny('forearm_R', 'RightForeArm'),
    hand_R: byAny('hand_R', 'RightHand'),
    thigh_L: byAny('thigh_L', 'LeftUpLeg'),
    calf_L: byAny('calf_L', 'LeftLeg'),
    foot_L: byAny('foot_L', 'LeftFoot'),
    thigh_R: byAny('thigh_R', 'RightUpLeg'),
    calf_R: byAny('calf_R', 'RightLeg'),
    foot_R: byAny('foot_R', 'RightFoot'),
  }
  const out = {}
  for (const [k, v] of Object.entries(map)) {
    if (v) out[k] = v
  }
  return out
}

// Compute per-bone pitch/roll sign corrections from avatar-space bone axes.
// For a downward-pointing limb bone (local +Y down):
//   rotateX(+θ) moves tip toward local +Z  -> pitch = (local +Z · avatar +Z >= 0) ? 1 : -1
//   rotateZ(+θ) moves tip toward local -X  -> roll  = (local +X · avatar +X <= 0) ? 1 : -1
// Identity mocks in unit tests (local +Y up) fall back to { pitch: 1, roll: 1 }.
function createAxisCalibrator(avatar, bones) {
  const signs = {}
  const invAvatarQ = new Quaternion()
  const boneQ = new Quaternion()
  const relQ = new Quaternion()
  const ax = new Vector3(), ay = new Vector3(), az = new Vector3()
  const limbKeys = [
    'upperarm_L', 'forearm_L', 'hand_L',
    'upperarm_R', 'forearm_R', 'hand_R',
    'thigh_L', 'calf_L', 'foot_L',
    'thigh_R', 'calf_R', 'foot_R',
  ]
  const tmpScale = new Vector3()
  let hipsPosScale = 1
  let handRScale = 1
  let calibratedAny = false

  function calibrate() {
    avatar.updateMatrixWorld(true)
    avatar.getWorldQuaternion(invAvatarQ).invert()
    for (const k of limbKeys) {
      if (signs[k]) continue
      const b = bones[k]
      if (!b) continue
      b.getWorldQuaternion(boneQ)
      relQ.copy(invAvatarQ).multiply(boneQ)
      ax.set(1, 0, 0).applyQuaternion(relQ)
      ay.set(0, 1, 0).applyQuaternion(relQ)
      az.set(0, 0, 1).applyQuaternion(relQ)
      if (k.startsWith('foot_')) {
        // Feet align forward; use thigh/calf pitch sign fallback when foot tilts diagonally.
        signs[k] = {
          pitch: ax.x <= 0 ? 1 : -1,
          roll: ax.x <= 0 ? 1 : -1,
        }
        continue
      }
      if (ay.y < -0.45) {
        signs[k] = {
          pitch: az.z >= 0 ? 1 : -1,
          roll: ax.x <= 0 ? 1 : -1,
        }
        calibratedAny = true
      }
    }
    if (bones.hips?.parent) {
      bones.hips.parent.getWorldScale(tmpScale)
      if (tmpScale.y > 1e-4) hipsPosScale = 1 / tmpScale.y
    }
    if (bones.hand_R) {
      bones.hand_R.getWorldScale(tmpScale)
      if (tmpScale.y > 1e-4) handRScale = 1 / tmpScale.y
    }
  }

  return {
    calibrate,
    get calibrated() { return calibratedAny },
    pitch(k) { return signs[k]?.pitch ?? 1 },
    roll(k) { return signs[k]?.roll ?? 1 },
    get hipsPosScale() { return hipsPosScale },
    get handRScale() { return handRScale },
  }
}

// These rigs point local +Y down each limb. The source clips extend the
// fingers away from the palm, and hold the elbow in front even at rest.
// Grab3D mocap tracks use Mixamo/camelCase names and are left untouched.
export function refineClips(clips) {
  const q = new Quaternion(), offset = new Quaternion()
  const x = new Vector3(1, 0, 0), y = new Vector3(0, 1, 0), z = new Vector3(0, 0, 1)
  const curl = {
    index: [.32, .41, .32], middle: [.45, .66, .45],
    ring: [.61, .81, .52], pinky: [.72, .96, .61], thumb: [.12, .18, .25],
  }
  for (const clip of clips) {
    const walking = clip.name === 'walk'
    for (const track of clip.tracks) {
      const match = /^(\w+?)(?:_0([1-3]))?_([LR])\.quaternion$/.exec(track.name)
      if (!match) continue
      const [, joint, digit, side] = match
      if (!curl[joint] && !['forearm', 'upperarm', 'hand'].includes(joint)) continue
      const sign = side === 'L' ? 1 : -1
      for (let i = 0; i < track.times.length; ++i) {
        const swing = -sign * Math.cos(track.times[i] * Math.PI * 2 / clip.duration)
        q.fromArray(track.values, 4 * i)
        if (curl[joint]) {
          q.multiply(offset.setFromAxisAngle(x, -curl[joint][digit - 1]))
        } else if (joint === 'upperarm') {
          q.multiply(offset.setFromAxisAngle(x, walking ? -.08 + swing * .05 : -.03))
        } else if (joint === 'forearm') {
          q.multiply(offset.setFromAxisAngle(x, walking ? -.14 + swing * .065 : -.09))
          q.multiply(offset.setFromAxisAngle(y, sign * .12))
        } else {
          q.multiply(offset.setFromAxisAngle(z, -sign * .09))
          q.multiply(offset.setFromAxisAngle(x, walking ? -.1 + swing * .08 : -.085))
        }
        q.normalize().toArray(track.values, 4 * i)
      }
    }
  }
}

export function makeGaze(scene, name) {
  const bones = findRigBones(scene)
  const { head, neck, eye_L: eyeL, eye_R: eyeR, spine1, chest, jaw, forearm_R: forearmR, upperarm_R: upperarmR } = bones
  const axes = createAxisCalibrator(scene, bones)

  const headPose = head?.quaternion.clone()
  const neckPose = neck?.quaternion.clone()
  const eyeLPose = eyeL?.quaternion.clone()
  const eyeRPose = eyeR?.quaternion.clone()
  const spine1Pose = spine1?.quaternion.clone()
  const chestPose = chest?.quaternion.clone()
  const jawPose = jaw?.quaternion.clone()
  const forearmRPose = forearmR?.quaternion.clone()
  const upperarmRPose = upperarmR?.quaternion.clone()

  let elapsed = name === 'walker' ? .2 : name === 'hiker' ? 2.8 : 5.1
  let yaw = 0, pitch = 0, attention = 0, nearby = false, umbrellaBlend = 0
  return {
    restore() {
      if (head && headPose) head.quaternion.copy(headPose)
      if (neck && neckPose) neck.quaternion.copy(neckPose)
      if (eyeL && eyeLPose) eyeL.quaternion.copy(eyeLPose)
      if (eyeR && eyeRPose) eyeR.quaternion.copy(eyeRPose)
      if (spine1 && spine1Pose) spine1.quaternion.copy(spine1Pose)
      if (chest && chestPose) chest.quaternion.copy(chestPose)
      if (jaw && jawPose) jaw.quaternion.copy(jawPose)
      if (forearmR && forearmRPose) forearmR.quaternion.copy(forearmRPose)
      if (upperarmR && upperarmRPose) upperarmR.quaternion.copy(upperarmRPose)
    },
    look(dt, dx, dz, heading, turn, eyeHeight, holdingUmbrella = false) {
      if (!axes.calibrated) axes.calibrate()
      if (head && headPose) headPose.copy(head.quaternion)
      if (neck && neckPose) neckPose.copy(neck.quaternion)
      if (eyeL && eyeLPose) eyeLPose.copy(eyeL.quaternion)
      if (eyeR && eyeRPose) eyeRPose.copy(eyeR.quaternion)
      if (spine1 && spine1Pose) spine1Pose.copy(spine1.quaternion)
      if (chest && chestPose) chestPose.copy(chest.quaternion)
      if (jaw && jawPose) jawPose.copy(jaw.quaternion)
      if (forearmR && forearmRPose) forearmRPose.copy(forearmR.quaternion)
      if (upperarmR && upperarmRPose) upperarmRPose.copy(upperarmR.quaternion)

      elapsed += dt
      const distance = Math.hypot(dx, dz)
      const angle = Math.atan2(dx * Math.cos(heading) - dz * Math.sin(heading),
        dx * Math.sin(heading) + dz * Math.cos(heading))
      if (!nearby && distance < 5.4 && Math.abs(angle) < 1.48 && Math.abs(eyeHeight - 1.6) < 1.1) {
        nearby = true
        attention = 1.4
      }
      if (distance > 6.6) nearby = false
      attention = Math.max(0, attention - dt)
      const glance = MathUtils.smoothstep(attention, 0, .55) * (1 - MathUtils.smoothstep(Math.abs(angle), 1.2, 1.85))
      const scan = .11 * Math.sin(elapsed * .92) + .055 * Math.sin(elapsed * 2.06)
      const target = MathUtils.lerp(scan, MathUtils.clamp(angle, -.78, .78), glance)
      yaw = MathUtils.damp(yaw, target + .43 * Math.sin(turn * Math.PI), 6.5, dt)
      pitch = MathUtils.damp(pitch, .095 + .031 * Math.sin(elapsed * 1.7) - glance * .086, 5, dt)
      neck?.rotateY(yaw * .32)
      head?.rotateY(yaw * .68)
      head?.rotateX(pitch)

      // Verified eye_L/R bone axes: local +Y points forward (+Z), +Z points up (+Y), +X points right (-X).
      // Horizontal eye saccade uses rotateZ; vertical uses rotateX. Keep jaw neutral to avoid teeth clipping.
      const eyeSaccadeX = MathUtils.clamp(yaw * .24 + Math.sin(elapsed * 3.1) * .022, -.22, .22)
      const eyeSaccadeY = MathUtils.clamp(pitch * .18 + Math.cos(elapsed * 2.3) * .014, -.16, .16)
      eyeL?.rotateZ(eyeSaccadeX); eyeL?.rotateX(-eyeSaccadeY)
      eyeR?.rotateZ(eyeSaccadeX); eyeR?.rotateX(-eyeSaccadeY)
      const breath = Math.sin(elapsed * 1.65)
      spine1?.rotateX(breath * .016)
      chest?.rotateX(breath * .012)
      jaw?.rotateX(-Math.max(0, breath) * .006)

      umbrellaBlend = MathUtils.damp(umbrellaBlend, holdingUmbrella ? 1 : 0, 7, dt)
      if (umbrellaBlend > 0.01) {
        upperarmR?.rotateX(axes.pitch('upperarm_R') * 0.48 * umbrellaBlend)
        forearmR?.rotateX(axes.pitch('forearm_R') * 0.92 * umbrellaBlend)
      }
    },
  }
}

export function buildPhoneProp() {
  const group = new T.Group()
  group.name = 'PlayerSmartphone'
  const body = new T.Mesh(
    new T.BoxGeometry(0.074, 0.152, 0.01),
    new T.MeshStandardMaterial({ color: 0x181e27, roughness: 0.22, metalness: 0.84 }),
  )
  const screen = new T.Mesh(
    new T.PlaneGeometry(0.066, 0.142),
    new T.MeshStandardMaterial({ color: 0x0b1620, emissive: 0x2dd4bf, emissiveIntensity: 0.92, roughness: 0.1 }),
  )
  screen.position.z = 0.0056
  // Sleek titanium rear camera island + lenses on -Z so front 3P view reads unmistakably as a phone back
  const camIsland = new T.Mesh(
    new T.BoxGeometry(0.028, 0.032, 0.003),
    new T.MeshStandardMaterial({ color: 0x262e3a, roughness: 0.28, metalness: 0.78 }),
  )
  camIsland.position.set(0.016, 0.052, -0.0062)
  const lensMat = new T.MeshStandardMaterial({ color: 0x070b11, roughness: 0.08, metalness: 0.92 })
  for (const [lx, ly] of [[0.01, 0.058], [0.022, 0.046], [0.01, 0.046]]) {
    const lens = new T.Mesh(new T.CylinderGeometry(0.0042, 0.0042, 0.0024, 8).rotateX(Math.PI / 2), lensMat)
    lens.position.set(lx, ly, -0.0076)
    group.add(lens)
  }
  group.add(body, screen, camIsland)
  group.position.set(0, 0.075, 0.025)
  group.visible = false
  return group
}

export function buildUmbrellaProp() {
  const group = new T.Group()
  group.name = 'NpcUmbrella'
  const shaft = new T.Mesh(
    new T.CylinderGeometry(0.008, 0.008, 0.78, 6),
    new T.MeshStandardMaterial({ color: 0x2a2e33, metalness: 0.65, roughness: 0.38 }),
  )
  shaft.position.y = 1.69
  const canopyMat = new T.MeshStandardMaterial({
    color: [0x1f4e5f, 0x2c3e50, 0x7a3e48, 0x3b5249][Math.floor(Math.random() * 4)],
    roughness: 0.62, side: T.DoubleSide,
  })
  const canopy = new T.Mesh(
    new T.ConeGeometry(0.58, 0.22, 12, 1, true),
    canopyMat,
  )
  canopy.position.y = 2.08
  const tip = new T.Mesh(
    new T.CylinderGeometry(0.012, 0.016, 0.07, 6),
    new T.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.5 }),
  )
  tip.position.y = 2.2
  group.add(shaft, canopy, tip)
  // Upright directly above the pedestrian's shoulder/head, never inverted by limb bone rotation.
  group.position.set(0.08, 0, 0.05)
  group.visible = false
  return group
}

// Analytical 2-bone IK for bicycle pedaling in avatar space (+Z forward, +Y up, +X char left).
// Bike origin mapped to avatar: saddle hip at (±0.09, 0.91, 0), bottom bracket at (0, 0.33, 0.14).
export function solveBikeLegIK(pedalPhase, sideSign = 1, cfg = {}) {
  const L1 = cfg.L1 ?? 0.39
  const L2 = cfg.L2 ?? 0.42
  const crankR = cfg.crankR ?? 0.165
  const bbY = cfg.bbY ?? 0.33
  const bbZ = cfg.bbZ ?? 0.14
  const hipY = cfg.hipY ?? 0.91
  const hipZ = cfg.hipZ ?? 0.0
  // Left and right cranks are 180 degrees apart
  const phi = pedalPhase + (sideSign > 0 ? 0 : Math.PI)
  const pedY = bbY + crankR * Math.sin(phi)
  const pedZ = bbZ + crankR * Math.cos(phi)
  const dy = hipY - pedY // downward distance from hip to pedal (positive)
  const dz = pedZ - hipZ // forward distance from hip to pedal (+Z forward)
  const rawD = Math.hypot(dy, dz)
  const d = Math.max(0.18, Math.min(L1 + L2 - 0.015, rawD))
  const cosKnee = MathUtils.clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1)
  const interiorKnee = Math.acos(cosKnee)
  const kneeBend = Math.PI - interiorKnee // positive flexion angle (>= 0)
  const cosAlpha = MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1)
  const alpha = Math.acos(cosAlpha)
  const targetAngle = Math.atan2(dz, dy) // angle forward from straight down
  const thighPitch = targetAngle + alpha // +θ swings thigh forward (+Z)
  const shinAngle = thighPitch - kneeBend
  const anklePitch = MathUtils.clamp(-shinAngle * 0.6 + 0.12 * Math.cos(phi), -0.45, 0.45)
  return { thighPitch, kneeBend, anklePitch, pedY, pedZ, reach: d }
}

const RIGHT_FINGERS = [
  'RightHandThumb1', 'RightHandThumb2', 'RightHandThumb3',
  'RightHandIndex1', 'RightHandIndex2', 'RightHandIndex3',
  'RightHandMiddle1', 'RightHandMiddle2', 'RightHandMiddle3',
  'RightHandRing1', 'RightHandRing2', 'RightHandRing3',
  'RightHandPinky1', 'RightHandPinky2', 'RightHandPinky3',
]

// Secondary bone rig for player character: breathing, eye gaze, sprint lean,
// turn banking, smartphone hold, analytical bike IK, door/button/wave actions, and driving pose.
export function createPlayerPoseRig(avatar) {
  const bones = findRigBones(avatar)
  const axes = createAxisCalibrator(avatar, bones)
  const basePos = {}
  const savedQuat = {}
  for (const [n, b] of Object.entries(bones)) {
    basePos[n] = b.position.clone()
    savedQuat[n] = b.quaternion.clone()
  }
  const rightFingers = {}
  const savedFingerQuat = {}
  for (const name of RIGHT_FINGERS) {
    const f = avatar.getObjectByName(name)
    if (f) {
      rightFingers[name] = f
      savedFingerQuat[name] = f.quaternion.clone()
    }
  }
  const hasRightFingers = Object.keys(rightFingers).length > 0
  const phoneProp = buildPhoneProp()
  if (bones.hand_R) bones.hand_R.add(phoneProp)
  let phoneScaled = false
  let phoneBlend = 0, seatBlend = 0, sprintBlend = 0, bankSmoothed = 0, airBlend = 0
  let smoothLookYaw = 0, smoothLookPitch = 0, landBlend = 0, elapsed = 0, idleTime = 0

  const syncPhoneScale = () => {
    if (phoneScaled || !bones.hand_R) return
    const s = axes.handRScale
    phoneProp.scale.setScalar(s)
    phoneProp.position.set(0, 0.08 * s, 0.032 * s * axes.pitch('hand_R'))
    phoneScaled = true
  }

  return {
    phoneProp,
    reset() {
      phoneBlend = seatBlend = sprintBlend = bankSmoothed = airBlend = 0
      smoothLookYaw = smoothLookPitch = landBlend = idleTime = 0
      phoneProp.visible = false
    },
    restore() {
      for (const [n, b] of Object.entries(bones)) {
        b.quaternion.copy(savedQuat[n])
        b.position.copy(basePos[n])
      }
      for (const [n, f] of Object.entries(rightFingers)) {
        f.quaternion.copy(savedFingerQuat[n])
      }
    },
    save() {
      for (const [n, b] of Object.entries(bones)) {
        savedQuat[n].copy(b.quaternion)
        basePos[n].copy(b.position)
      }
      for (const [n, f] of Object.entries(rightFingers)) {
        savedFingerQuat[n].copy(f.quaternion)
      }
    },
    apply({ dt = 0, thirdPerson = false, speed = 0, stride = 0, phase = 0, running = false, turnRate = 0, phoneOpen = false, vehicle = null, steerAngle = 0, pedalPhase = 0, lookPitch = 0, lookYaw = 0, grounded = true, justLanded = false, actionState = null, vehTransition = null, hasRunClip = false }) {
      if (!axes.calibrated) {
        axes.calibrate()
        syncPhoneScale()
      }
      const p = k => axes.pitch(k)
      const r = k => axes.roll(k)

      const safeDt = Math.max(0, dt)
      elapsed += safeDt
      if (speed < 0.08 && !vehicle && !actionState && !phoneOpen && grounded) idleTime += safeDt
      else idleTime = 0
      if (justLanded) landBlend = 1
      else if (safeDt > 0) landBlend = MathUtils.damp(landBlend, 0, 10, safeDt)

      const onBike = vehicle?.type === 'bike'
      const inCar = vehicle && vehicle.type !== 'bike'
      const wantSprint = !vehicle && !vehTransition && grounded && (running || speed > 2.25) ? Math.min(1, Math.max(running ? 1 : 0, (speed - 2.25) / 1.4)) : 0
      if (safeDt > 0) {
        sprintBlend = MathUtils.damp(sprintBlend, wantSprint, 9, safeDt)
        phoneBlend = MathUtils.damp(phoneBlend, phoneOpen && !vehicle ? 1 : 0, 5.5, safeDt)
        seatBlend = MathUtils.damp(seatBlend, vehicle && !vehTransition ? 1 : 0, 12, safeDt)
        airBlend = MathUtils.damp(airBlend, !vehicle && !grounded ? 1 : 0, 14, safeDt)
        bankSmoothed = MathUtils.damp(bankSmoothed, MathUtils.clamp(turnRate * 0.09, -0.14, 0.14), 8, safeDt)
      } else {
        if (!vehicle && !vehTransition) seatBlend = 0
      }

      // Smooth anatomical head-turn target that returns cleanly to neutral when orbiting behind/in front.
      const absLook = Math.abs(lookYaw)
      const faceWeight = 1 - MathUtils.smoothstep(absLook, 1.35, 2.25)
      const rawLookYaw = thirdPerson && !vehicle && phoneBlend < 0.5 && !actionState
        ? MathUtils.clamp(lookYaw, -0.95, 0.95) * faceWeight
        : 0
      const rawLookPitch = thirdPerson && !vehicle && phoneBlend < 0.5 && !actionState
        ? MathUtils.clamp(-lookPitch * 0.55, -0.42, 0.36) * faceWeight
        : 0
      if (safeDt > 0) {
        smoothLookYaw = MathUtils.damp(smoothLookYaw, rawLookYaw, 8.5, safeDt)
        smoothLookPitch = MathUtils.damp(smoothLookPitch, rawLookPitch, 8.5, safeDt)
      } else if (!thirdPerson) {
        smoothLookYaw = smoothLookPitch = 0
      }

      phoneProp.visible = thirdPerson && phoneBlend > 0.26

      // Gentle shoulder relaxation without pinching the collar/neck seam
      bones.shoulder_L?.rotateZ(-0.015)
      bones.shoulder_R?.rotateZ(0.015)
      bones.spine1?.rotateX(-0.02)

      // Living breathing + idle subtle fidget + correct-axis eye saccades
      const breath = Math.sin(elapsed * 1.55)
      bones.spine1?.rotateX(breath * 0.015)
      bones.chest?.rotateX(breath * 0.012)
      bones.shoulder_L?.rotateZ(-breath * 0.008)
      bones.shoulder_R?.rotateZ(breath * 0.008)
      if (idleTime > 4.0) {
        const fid = MathUtils.smoothstep(idleTime, 4.0, 5.2)
        const shift = Math.sin((idleTime - 4.0) * 0.72)
        bones.hips?.rotateZ(shift * 0.032 * fid)
        bones.spine?.rotateZ(-shift * 0.02 * fid)
        bones.head?.rotateY(Math.sin((idleTime - 4.0) * 0.55) * 0.14 * fid)
      }
      const eyeX = MathUtils.clamp(smoothLookYaw * 0.24 + Math.sin(elapsed * 2.4) * 0.018, -0.22, 0.22)
      const eyeY = MathUtils.clamp(smoothLookPitch * 0.18 + Math.cos(elapsed * 1.9) * 0.012, -0.16, 0.16)
      bones.eye_L?.rotateZ(eyeX); bones.eye_L?.rotateX(-eyeY)
      bones.eye_R?.rotateZ(eyeX); bones.eye_R?.rotateX(-eyeY)
      bones.jaw?.rotateX(-Math.max(0, breath) * 0.005)

      if (sprintBlend > 0.01) {
        const s = sprintBlend
        if (hasRunClip) {
          // Real mocap run clip handles leg/arm cycles; add only subtle forward torso lean & head level.
          bones.spine?.rotateX(0.08 * s)
          bones.spine1?.rotateX(0.05 * s)
          bones.neck?.rotateX(-0.06 * s)
          bones.head?.rotateX(-0.05 * s)
        } else {
          const sp = Math.sin(phase)
          bones.spine?.rotateX(0.18 * s)
          bones.spine1?.rotateX(0.12 * s)
          bones.spine?.rotateY(sp * 0.14 * s)
          bones.hips?.rotateY(-sp * 0.09 * s)
          bones.neck?.rotateX(-0.11 * s)
          bones.head?.rotateX(-0.11 * s)
          bones.upperarm_L?.rotateX(p('upperarm_L') * (0.26 + sp * 0.66) * s)
          bones.upperarm_L?.rotateZ(r('upperarm_L') * 0.08 * s)
          bones.forearm_L?.rotateX(p('forearm_L') * (1.12 + Math.max(0, sp) * 0.24) * s)
          bones.upperarm_R?.rotateX(p('upperarm_R') * (0.26 - sp * 0.66) * s)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * -0.08 * s)
          bones.forearm_R?.rotateX(p('forearm_R') * (1.12 + Math.max(0, -sp) * 0.24) * s)
          bones.thigh_L?.rotateX(p('thigh_L') * (0.22 + sp * 0.62) * s)
          bones.calf_L?.rotateX(p('calf_L') * (-0.44 - Math.max(0, -sp) * 0.78) * s)
          bones.thigh_R?.rotateX(p('thigh_R') * (0.22 - sp * 0.62) * s)
          bones.calf_R?.rotateX(p('calf_R') * (-0.44 - Math.max(0, sp) * 0.78) * s)
        }
      }
      if (!vehicle && !vehTransition && Math.abs(bankSmoothed) > 0.002 && stride > 0.1) {
        bones.spine?.rotateZ(-bankSmoothed * stride)
      }

      // Airborne jump tuck pose
      if (airBlend > 0.02) {
        bones.thigh_L?.rotateX(p('thigh_L') * 0.52 * airBlend)
        bones.calf_L?.rotateX(p('calf_L') * -0.72 * airBlend)
        bones.thigh_R?.rotateX(p('thigh_R') * 0.26 * airBlend)
        bones.calf_R?.rotateX(p('calf_R') * -0.42 * airBlend)
        bones.upperarm_L?.rotateZ(r('upperarm_L') * 0.22 * airBlend)
        bones.upperarm_R?.rotateZ(r('upperarm_R') * -0.22 * airBlend)
      }

      // Landing crouch absorption scaled to armature units (1.0 m vs 0.01 cm rigs)
      if (landBlend > 0.02 && !vehicle) {
        const l = Math.sin(landBlend * Math.PI)
        if (bones.hips) bones.hips.position.y -= 0.14 * l * axes.hipsPosScale
        bones.spine?.rotateX(0.18 * l)
        bones.thigh_L?.rotateX(p('thigh_L') * 0.38 * l)
        bones.calf_L?.rotateX(p('calf_L') * -0.62 * l)
        bones.thigh_R?.rotateX(p('thigh_R') * 0.38 * l)
        bones.calf_R?.rotateX(p('calf_R') * -0.62 * l)
        bones.upperarm_L?.rotateZ(r('upperarm_L') * 0.16 * l)
        bones.upperarm_R?.rotateZ(r('upperarm_R') * -0.16 * l)
      }

      // Palm-flush two-stage pocket reach -> phone reading lift tailored to 54-joint vs 24-joint rigs.
      if (phoneBlend > 0.01) {
        const pocket = Math.sin(Math.min(1, phoneBlend / 0.36) * Math.PI)
        const lift = MathUtils.smoothstep(phoneBlend, 0.24, 1.0)
        const s = axes.handRScale
        if (hasRightFingers) {
          // 54-joint rig (walker.glb): palm normal is local -Z, rotateZ(+θ) curls fingers toward palm.
          bones.upperarm_R?.rotateX(p('upperarm_R') * ((-0.18 * pocket) + (0.48 * lift)))
          bones.upperarm_R?.rotateY(-0.32 * lift)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * ((-0.14 * pocket) + (0.05 * lift)))
          bones.forearm_R?.rotateX(p('forearm_R') * ((0.40 * pocket) + (1.58 * lift)))
          bones.forearm_R?.rotateY(0.32 * lift)
          bones.hand_R?.rotateX(p('hand_R') * (0.24 * lift))
          bones.hand_R?.rotateY(0.12 * lift)
          for (const digit of ['Index', 'Middle', 'Ring', 'Pinky']) {
            rightFingers[`RightHand${digit}1`]?.rotateZ(0.18 * lift)
            rightFingers[`RightHand${digit}2`]?.rotateZ(0.28 * lift)
            rightFingers[`RightHand${digit}3`]?.rotateZ(0.18 * lift)
          }
          phoneProp.position.set(0.012 * s, 0.112 * s, -0.050 * s)
          phoneProp.rotation.set(-0.08, Math.PI, 0.06)
        } else if (axes.calibrated) {
          // 24-joint rigs (hiker.glb / older.glb): palm normal is local -X; positive +Y supinates palm to face eyes.
          bones.upperarm_R?.rotateX(p('upperarm_R') * ((-0.18 * pocket) + (0.48 * lift)))
          bones.upperarm_R?.rotateY(-0.26 * lift)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * ((-0.14 * pocket) + (0.04 * lift)))
          bones.forearm_R?.rotateX(p('forearm_R') * ((0.40 * pocket) + (1.52 * lift)))
          bones.forearm_R?.rotateY(1.08 * lift)
          bones.hand_R?.rotateX(p('hand_R') * (0.14 * lift))
          bones.hand_R?.rotateY(0.28 * lift)
          phoneProp.position.set(-0.052 * s, 0.122 * s, -0.028 * s)
          phoneProp.rotation.set(0, -Math.PI / 2, 0.06)
        } else {
          bones.upperarm_R?.rotateX(p('upperarm_R') * ((-0.20 * pocket) + (0.62 * lift)))
          bones.upperarm_R?.rotateY(-0.34 * lift)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * ((-0.16 * pocket) + (0.02 * lift)))
          bones.forearm_R?.rotateX(p('forearm_R') * ((0.42 * pocket) + (1.24 * lift)))
          bones.forearm_R?.rotateY(0.32 * lift)
          bones.hand_R?.rotateX(p('hand_R') * -0.10 * lift)
        }
        bones.neck?.rotateX(0.14 * lift)
        bones.head?.rotateX(0.24 * lift)
        bones.head?.rotateY(-0.08 * lift)
      }

      // Distributed anatomical head/neck/chest look-turn (never snaps across ±π)
      if (Math.abs(smoothLookYaw) > 0.001 || Math.abs(smoothLookPitch) > 0.001) {
        bones.chest?.rotateY(smoothLookYaw * 0.14)
        bones.neck?.rotateY(smoothLookYaw * 0.36)
        bones.head?.rotateY(smoothLookYaw * 0.50)
        bones.neck?.rotateX(smoothLookPitch * 0.35)
        bones.head?.rotateX(smoothLookPitch * 0.65)
      }

      // Contextual gesture actions: door-open, elevator button-press, wave emote, steering horn tap
      if (actionState) {
        const u = MathUtils.clamp(actionState.t / Math.max(0.01, actionState.duration), 0, 1)
        const env = Math.sin(u * Math.PI)
        if (actionState.type === 'door-open') {
          bones.spine?.rotateX(0.1 * env)
          bones.chest?.rotateY(0.14 * env)
          bones.upperarm_R?.rotateX(p('upperarm_R') * 0.95 * env)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * -0.12 * env)
          bones.forearm_R?.rotateX(p('forearm_R') * 0.55 * env)
          bones.hand_R?.rotateZ(r('hand_R') * 0.28 * Math.sin(u * Math.PI * 2) * env)
        } else if (actionState.type === 'button-press') {
          bones.upperarm_R?.rotateX(p('upperarm_R') * 1.22 * env)
          bones.forearm_R?.rotateX(p('forearm_R') * 0.28 * env)
          bones.head?.rotateX(-0.08 * env)
        } else if (actionState.type === 'wave') {
          const raise = MathUtils.smoothstep(u, 0, 0.22) * (1 - MathUtils.smoothstep(u, 0.78, 1.0))
          const swing = Math.sin(u * Math.PI * 7) * 0.26
          bones.upperarm_R?.rotateX(p('upperarm_R') * 1.55 * raise)
          bones.upperarm_R?.rotateZ(r('upperarm_R') * (-0.82 + swing * 0.3) * raise)
          bones.forearm_R?.rotateX(p('forearm_R') * 0.95 * raise)
          bones.forearm_R?.rotateZ(r('forearm_R') * swing * raise)
          bones.head?.rotateZ(-0.08 * raise)
        } else if (actionState.type === 'horn') {
          bones.upperarm_R?.rotateX(p('upperarm_R') * 0.25 * env)
          bones.forearm_R?.rotateX(p('forearm_R') * 0.32 * env)
        }
      }

      // Vehicle boarding / exiting transition poses
      if (vehTransition) {
        const u = MathUtils.clamp(vehTransition.t / Math.max(0.01, vehTransition.duration), 0, 1)
        const prog = vehTransition.kind === 'enter' ? u : 1 - u
        if (vehTransition.vehicle?.type === 'bike') {
          const swing = Math.sin(prog * Math.PI)
          bones.spine?.rotateX(0.22 * prog)
          bones.thigh_R?.rotateZ(r('thigh_R') * -0.92 * swing)
          bones.thigh_R?.rotateX(p('thigh_R') * (0.52 * swing + 0.6 * prog))
          bones.calf_R?.rotateX(p('calf_R') * (-0.68 * swing - 0.55 * prog))
          bones.thigh_L?.rotateX(p('thigh_L') * 0.35 * prog)
          bones.calf_L?.rotateX(p('calf_L') * -0.42 * prog)
          bones.upperarm_L?.rotateX(p('upperarm_L') * 0.85 * prog)
          bones.upperarm_R?.rotateX(p('upperarm_R') * 0.85 * prog)
        } else {
          const reach = Math.sin(MathUtils.clamp(prog / 0.38, 0, 1) * Math.PI)
          const sit = MathUtils.smoothstep(prog, 0.32, 0.88)
          bones.upperarm_R?.rotateX(p('upperarm_R') * (0.95 * reach + 0.68 * sit))
          bones.forearm_R?.rotateX(p('forearm_R') * (0.45 * reach + 0.38 * sit))
          bones.upperarm_L?.rotateX(p('upperarm_L') * 0.68 * sit)
          bones.forearm_L?.rotateX(p('forearm_L') * 0.38 * sit)
          bones.spine?.rotateX(0.22 * Math.sin(sit * Math.PI))
          bones.head?.rotateX(0.16 * Math.sin(sit * Math.PI))
          bones.thigh_L?.rotateX(p('thigh_L') * 1.32 * sit)
          bones.calf_L?.rotateX(p('calf_L') * -1.26 * sit)
          bones.thigh_R?.rotateX(p('thigh_R') * 1.32 * sit)
          bones.calf_R?.rotateX(p('calf_R') * -1.26 * sit)
        }
      }

      // Vehicle riding/driving postures with auto-calibrated bone signs & analytical bike IK
      if (onBike && seatBlend > 0.02) {
        const s = seatBlend
        bones.hips?.rotateZ(Math.sin(pedalPhase) * 0.028 * s)
        bones.spine?.rotateX(0.34 * s)
        bones.spine1?.rotateX(0.16 * s)
        bones.neck?.rotateX(-0.22 * s)
        bones.head?.rotateX(-0.14 * s)
        // Reach directly onto handlebar grips (±0.25 wide, forward of shoulders)
        bones.upperarm_L?.rotateX(p('upperarm_L') * (1.14 + steerAngle * 0.24) * s)
        bones.upperarm_L?.rotateZ(r('upperarm_L') * 0.09 * s)
        bones.upperarm_R?.rotateX(p('upperarm_R') * (1.14 - steerAngle * 0.24) * s)
        bones.upperarm_R?.rotateZ(r('upperarm_R') * -0.09 * s)
        bones.forearm_L?.rotateX(p('forearm_L') * 0.14 * s)
        bones.forearm_R?.rotateX(p('forearm_R') * 0.14 * s)
        const ikL = solveBikeLegIK(pedalPhase, 1, { hipY: 0.91, bbY: 0.31 })
        const ikR = solveBikeLegIK(pedalPhase, -1, { hipY: 0.91, bbY: 0.31 })
        bones.thigh_L?.rotateX(p('thigh_L') * ikL.thighPitch * s)
        bones.thigh_L?.rotateZ(r('thigh_L') * 0.09 * s)
        bones.calf_L?.rotateX(p('calf_L') * -ikL.kneeBend * s)
        bones.foot_L?.rotateX(p('foot_L') * ikL.anklePitch * s)
        bones.thigh_R?.rotateX(p('thigh_R') * ikR.thighPitch * s)
        bones.thigh_R?.rotateZ(r('thigh_R') * -0.09 * s)
        bones.calf_R?.rotateX(p('calf_R') * -ikR.kneeBend * s)
        bones.foot_R?.rotateX(p('foot_R') * ikR.anklePitch * s)
      } else if (inCar && seatBlend > 0.02) {
        const s = seatBlend
        bones.hips?.rotateX(-0.08 * s)
        bones.thigh_L?.rotateX(p('thigh_L') * 1.32 * s)
        bones.thigh_R?.rotateX(p('thigh_R') * 1.32 * s)
        bones.calf_L?.rotateX(p('calf_L') * -1.26 * s)
        bones.calf_R?.rotateX(p('calf_R') * -1.26 * s)
        bones.foot_L?.rotateX(p('foot_L') * 0.18 * s)
        bones.foot_R?.rotateX(p('foot_R') * 0.18 * s)
        bones.upperarm_L?.rotateX(p('upperarm_L') * (0.68 - steerAngle * 0.28) * s)
        bones.upperarm_R?.rotateX(p('upperarm_R') * (0.68 + steerAngle * 0.28) * s)
        bones.forearm_L?.rotateX(p('forearm_L') * 0.42 * s)
        bones.forearm_R?.rotateX(p('forearm_R') * 0.42 * s)
      }
    },
    dispose() {
      phoneProp.removeFromParent()
      phoneProp.traverse(n => {
        n.geometry?.dispose?.()
        n.material?.dispose?.()
      })
    },
  }
}

const SLEEVE_COLORS = {
  walker: { sleeve: 0x5b6538, cuff: 0x3b4225 },
  hiker: { sleeve: 0xc82a26, cuff: 0x7f1d1d },
  older: { sleeve: 0x2a2e36, cuff: 0x1a1d24 },
}

// First-person articulated right forearm + sculpted gripping hand + phone pull-up viewmodel.
// Dynamically targets the exact screen-space position of #walkPhone so zero hand blob pokes left.
export function createFirstPersonPhoneArm(camera, scene = null) {
  const attachedCam = Boolean(scene && !camera.parent)
  if (attachedCam) scene.add(camera)
  const root = new T.Group()
  root.name = 'FirstPersonPhoneArm'
  root.visible = false
  const sleeveMat = new T.MeshStandardMaterial({ color: SLEEVE_COLORS.walker.sleeve, roughness: 0.78, metalness: 0.06 })
  const cuffMat = new T.MeshStandardMaterial({ color: SLEEVE_COLORS.walker.cuff, roughness: 0.86 })
  const skinMat = new T.MeshStandardMaterial({ color: 0xdcb092, roughness: 0.62 })
  const phoneMat = new T.MeshStandardMaterial({ color: 0x161b22, roughness: 0.22, metalness: 0.86 })
  const screenMat = new T.MeshStandardMaterial({ color: 0x0b1620, emissive: 0x1e3a5f, emissiveIntensity: 0.5, roughness: 0.12, metalness: 0.45 })

  const sleeve = new T.Mesh(new T.CylinderGeometry(0.036, 0.044, 0.28, 12).rotateX(Math.PI / 2), sleeveMat)
  sleeve.position.set(0.042, -0.056, 0.175)
  sleeve.rotation.set(0.18, -0.22, 0)
  const cuff = new T.Mesh(new T.CylinderGeometry(0.034, 0.037, 0.028, 12).rotateX(Math.PI / 2), cuffMat)
  cuff.position.set(0.015, -0.031, 0.038)
  const wrist = new T.Mesh(new T.CapsuleGeometry(0.022, 0.034, 4, 10).rotateX(Math.PI / 2), skinMat)
  wrist.position.set(0.008, -0.022, 0.018)

  // Sculpted palm & gripping fingers wrapping around the lower-right phone bezel
  const palm = new T.Mesh(new T.BoxGeometry(0.056, 0.064, 0.022), skinMat)
  palm.position.set(0.012, -0.006, -0.006)
  palm.rotation.set(-0.08, -0.22, 0.08)
  const thumb = new T.Mesh(new T.CapsuleGeometry(0.0085, 0.032, 4, 8), skinMat)
  thumb.position.set(-0.022, 0.012, -0.022)
  thumb.rotation.set(0.24, 0.08, -0.52)
  for (let i = 0; i < 4; i++) {
    const fg = new T.Mesh(new T.CapsuleGeometry(0.0072, 0.024, 4, 8), skinMat)
    fg.position.set(0.036, 0.02 - i * 0.0145, -0.024)
    fg.rotation.set(0.12, 0.1, 1.38)
    root.add(fg)
  }

  const phone = new T.Mesh(new T.BoxGeometry(0.084, 0.168, 0.011), phoneMat)
  phone.position.set(-0.008, 0.044, -0.022)
  phone.rotation.set(-0.12, -0.18, 0.02)
  const screen = new T.Mesh(new T.PlaneGeometry(0.075, 0.156), screenMat)
  screen.position.set(0, 0, 0.006)
  const camBump = new T.Mesh(new T.BoxGeometry(0.026, 0.03, 0.003), new T.MeshStandardMaterial({ color: 0x262e3a, roughness: 0.25, metalness: 0.8 }))
  camBump.position.set(0.018, 0.056, -0.0065)
  phone.add(screen, camBump)
  root.add(sleeve, cuff, wrist, palm, thumb, phone)
  root.traverse(o => { o.frustumCulled = false })
  camera.add(root)

  let progress = 0
  return {
    get progress() { return progress },
    setSleeveModel(modelId) {
      const col = SLEEVE_COLORS[modelId] || SLEEVE_COLORS.walker
      sleeveMat.color.setHex(col.sleeve)
      cuffMat.color.setHex(col.cuff)
    },
    update(dt, active) {
      const target = active ? 1 : 0
      progress = MathUtils.damp(progress, target, active ? 7.5 : 9.5, Math.max(dt, 0.016))
      if (Math.abs(progress - target) < 0.004) progress = target
      root.visible = progress > 0.01 && progress < 0.95
      if (!root.visible) return Math.abs(progress - target) > 0.004

      const zDist = 0.46
      const hh = zDist * Math.tan(MathUtils.degToRad((camera.fov || 64) * 0.5))
      const hw = hh * (camera.aspect || 16 / 9)
      const isDesktop = (camera.aspect || 1.6) >= 0.9
      const settledX = isDesktop ? hw * 0.74 : 0.04
      const settledY = -hh * 0.52

      // Hand off 3D mini-phone behind #walkPhone once pull-up reaches 74%, then drop arm completely offscreen.
      phone.visible = progress <= 0.74
      if (progress < 0.74) {
        const t = progress / 0.74
        const e = t * t * (3 - 2 * t)
        root.position.set(
          MathUtils.lerp(settledX + 0.16, settledX, e),
          MathUtils.lerp(-hh - 0.22, settledY, e),
          MathUtils.lerp(-0.26, -zDist, e),
        )
        root.rotation.set(
          MathUtils.lerp(-0.68, -0.06, e),
          MathUtils.lerp(-0.42, -0.10, e),
          MathUtils.lerp(0.28, 0.03, e),
        )
      } else {
        const t = MathUtils.clamp((progress - 0.74) / 0.21, 0, 1)
        const e = t * t * (3 - 2 * t)
        root.position.set(
          MathUtils.lerp(settledX, settledX + 0.055, e),
          MathUtils.lerp(settledY, -hh * 1.48, e),
          -zDist,
        )
        root.rotation.set(
          MathUtils.lerp(-0.06, -0.02, e),
          MathUtils.lerp(-0.10, -0.04, e),
          MathUtils.lerp(0.03, 0.0, e),
        )
      }
      return Math.abs(progress - target) > 0.004
    },
    dispose() {
      root.removeFromParent()
      root.traverse(o => {
        o.geometry?.dispose?.()
        if (o.material && !Array.isArray(o.material)) o.material.dispose?.()
      })
      if (attachedCam && camera.parent === scene) scene.remove(camera)
    },
  }
}

// Keep detail in UV space so the fabric grain follows the body rather than
// shimmering in screen space, and fade it before it becomes subpixel.
// Preserves crisp high-res PBR faces with gentle skin warmth and rim lift.
export function refineSurface(shader, tintUniform = null) {
  if (tintUniform) shader.uniforms.uClothTint = tintUniform
  shader.fragmentShader = (tintUniform ? 'uniform vec3 uClothTint;\n' : '') +
    shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      vec3 albedo = diffuseColor.rgb;
      float skin = smoothstep(.05, .15, albedo.r - albedo.g) *
                   smoothstep(.08, .25, albedo.g) * smoothstep(.035, .105, albedo.b);
      float lum = dot(albedo, vec3(.299, .587, .114));
      float darkTrim = 1. - smoothstep(.045, .14, lum);
      vec2 weaveUV = vMapUv * 1280.;
      float detail = 1. - smoothstep(.28, 1., max(fwidth(weaveUV.x), fwidth(weaveUV.y)));
      float weave = sin(weaveUV.x * 3.14159) * cos(weaveUV.y * 3.14159);
      vec3 clothBase = ${tintUniform ? 'albedo * mix(uClothTint, vec3(1.), darkTrim * .72)' : 'albedo'};
      vec3 cloth = clothBase * (1. + .032 * detail * weave * (1. - darkTrim * .5));
      vec3 complexion = albedo * vec3(1.03, .985, .98) + vec3(.006, .001, .001);
      diffuseColor.rgb = mix(cloth, complexion, skin);
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      float skinMask = smoothstep(.05, .15, diffuseColor.r - diffuseColor.g) *
                       smoothstep(.08, .25, diffuseColor.g) * smoothstep(.035, .105, diffuseColor.b);
      float darkMask = 1. - smoothstep(.045, .14, dot(diffuseColor.rgb, vec3(.299, .587, .114)));
      roughnessFactor = mix(roughnessFactor, .56, skinMask * .38);
      roughnessFactor = mix(roughnessFactor, .38, darkMask * .25);
    `).replace('#include <opaque_fragment>', `
      float sMask = smoothstep(.05, .15, diffuseColor.r - diffuseColor.g) *
                    smoothstep(.08, .25, diffuseColor.g) * smoothstep(.035, .105, diffuseColor.b);
      vec3 viewN = normalize(normal);
      vec3 viewDir = normalize(vViewPosition);
      float fres = pow(1. - clamp(dot(viewN, viewDir), 0., 1.), 3.);
      outgoingLight += diffuseColor.rgb * vec3(.26, .12, .10) * (sMask * (.06 + .14 * fres));
      outgoingLight += vec3(.05, .055, .065) * fres * (1. - sMask) * .45;
      #include <opaque_fragment>
    `)
}
