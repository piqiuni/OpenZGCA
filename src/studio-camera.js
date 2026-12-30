export const SENSOR_WIDTH_MM = 36

export const STUDIO_PROJECT_SCHEMA = 'openzgca.studio.project/v1'

export const EASING_MODES = [
  { id: 'smooth', label: '平滑缓动' },
  { id: 'cinematic', label: '电影缓入缓出' },
  { id: 'linear', label: '匀速' },
  { id: 'easeIn', label: '渐加速' },
  { id: 'easeOut', label: '渐减速' },
]

export const EXPORT_PRESETS = [
  { id: '720p24', label: '快速预览', desc: '720p · 24 fps · 16:9', width: 1280, height: 720, fps: 24, bitrate: 5_000_000 },
  { id: '1080p30', label: '标准视频', desc: '1080p · 30 fps · 16:9', width: 1920, height: 1080, fps: 30, bitrate: 10_000_000 },
  { id: '1080p60', label: '流畅宣传', desc: '1080p · 60 fps · 16:9', width: 1920, height: 1080, fps: 60, bitrate: 16_000_000 },
  { id: 'scope24', label: '电影宽幅', desc: '1920×804 · 24 fps · 2.39:1', width: 1920, height: 804, fps: 24, bitrate: 10_000_000 },
  { id: 'vertical30', label: '竖屏短片', desc: '1080×1920 · 30 fps · 9:16', width: 1080, height: 1920, fps: 30, bitrate: 10_000_000 },
  { id: '4k24', label: '超清展示', desc: '4K · 24 fps · 16:9', width: 3840, height: 2160, fps: 24, bitrate: 24_000_000 },
]

export const LOOK_PRESETS = [
  { id: 'natural', label: '自然', filter: 'none', toneMapping: 'neutral', exposure: 1.0 },
  { id: 'cinema', label: '电影胶片', filter: 'contrast(1.09) saturate(1.06) brightness(0.98)', toneMapping: 'aces', exposure: 1.04 },
  { id: 'warm', label: '暖金暮光', filter: 'contrast(1.06) saturate(1.16) sepia(0.14)', toneMapping: 'aces', exposure: 1.08 },
  { id: 'cool', label: '冷调建筑', filter: 'contrast(1.08) saturate(0.88) hue-rotate(-8deg)', toneMapping: 'neutral', exposure: 0.98 },
  { id: 'bw', label: '黑白影像', filter: 'grayscale(1) contrast(1.18) brightness(1.02)', toneMapping: 'aces', exposure: 1.05 },
]

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function fovFromLens(lensMm = 35, aspect = 16 / 9) {
  const lens = clamp(Number(lensMm) || 35, 10, 250)
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9
  // Matches Blender camera sensor_fit='AUTO' with sensor_width=36 mm.
  const effectiveSensor = safeAspect >= 1 ? SENSOR_WIDTH_MM / safeAspect : SENSOR_WIDTH_MM
  return (2 * Math.atan(effectiveSensor / (2 * lens)) * 180) / Math.PI
}

export function lensFromFov(fovDeg = 51, aspect = 16 / 9) {
  const fov = clamp(Number(fovDeg) || 51, 5, 140)
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9
  const effectiveSensor = safeAspect >= 1 ? SENSOR_WIDTH_MM / safeAspect : SENSOR_WIDTH_MM
  return effectiveSensor / (2 * Math.tan(((fov * Math.PI) / 180) / 2))
}

export function applyEasing(t, easing = 'smooth') {
  const u = clamp(Number(t) || 0, 0, 1)
  switch (easing) {
    case 'linear':
      return u
    case 'easeIn':
      return u * u * u
    case 'easeOut':
      return 1 - Math.pow(1 - u, 3)
    case 'cinematic':
      return u * u * u * (u * (u * 6 - 15) + 10)
    case 'smooth':
    default:
      return u * u * (3 - 2 * u)
  }
}

export function threeToBlenderPosition([x = 0, y = 0, z = 0]) {
  return [x, -z, y]
}

export function poseFromOrbit(target, [azimuth = 0, elevation = 0.5, radius = 100]) {
  const [tx, ty, tz] = target
  const phi = Math.PI / 2 - elevation
  const sinPhiRadius = Math.sin(phi) * radius
  return {
    position: [
      tx + sinPhiRadius * Math.sin(azimuth),
      ty + radius * Math.cos(phi),
      tz + sinPhiRadius * Math.cos(azimuth),
    ],
    target: [tx, ty, tz],
  }
}

function dist3(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
}

function lerpVec3(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
}

function safeVec3(v, fallback = [0, 0, 0]) {
  if (!Array.isArray(v) || v.length < 3) return [...fallback]
  return [0, 1, 2].map(i => (Number.isFinite(Number(v[i])) ? Number(v[i]) : fallback[i]))
}

export function centripetalCatmullRom(p0, p1, p2, p3, u) {
  const alpha = 0.5
  const t0 = 0
  const t1 = t0 + Math.pow(Math.max(dist3(p0, p1), 1e-4), alpha)
  const t2 = t1 + Math.pow(Math.max(dist3(p1, p2), 1e-4), alpha)
  const t3 = t2 + Math.pow(Math.max(dist3(p2, p3), 1e-4), alpha)
  const t = t1 + clamp(u, 0, 1) * (t2 - t1)

  const a1 = lerpVec3(p0, p1, (t - t0) / (t1 - t0))
  const a2 = lerpVec3(p1, p2, (t - t1) / (t2 - t1))
  const a3 = lerpVec3(p2, p3, (t - t2) / (t3 - t2))

  const b1 = lerpVec3(a1, a2, (t - t0) / (t2 - t0))
  const b2 = lerpVec3(a2, a3, (t - t1) / (t3 - t1))

  return lerpVec3(b1, b2, (t - t1) / (t2 - t1))
}

function virtualPrev(a, b) {
  return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]]
}

export function normalizeKeyframe(raw, index = 0) {
  return {
    id: String(raw?.id || `kf-${index + 1}`),
    name: String(raw?.name || `镜头 ${index + 1}`).slice(0, 60),
    position: safeVec3(raw?.position, [0, 20, 40]),
    target: safeVec3(raw?.target, [0, 4, 0]),
    lens: clamp(Number(raw?.lens) || 35, 16, 120),
    roll: clamp(Number(raw?.roll) || 0, -30, 30),
    duration: clamp(Number(raw?.duration) || 4, 0.5, 60),
    hold: clamp(Number(raw?.hold) || 0, 0, 30),
    easing: EASING_MODES.some(m => m.id === raw?.easing) ? raw.easing : 'smooth',
  }
}

export function buildTimeline(keyframes) {
  const list = Array.isArray(keyframes) ? keyframes : []
  const entries = []
  let cursor = 0
  for (let i = 0; i < list.length; i++) {
    const kf = list[i]
    const hold = i === 0 ? 0 : Math.max(0, Number(kf.hold) || 0)
    const moveDuration = i === 0 ? Math.max(0, Number(kf.hold) || 0) : Math.max(0.2, Number(kf.duration) || 4)
    const moveStart = cursor
    const moveEnd = moveStart + moveDuration
    const holdStart = moveEnd
    const holdEnd = i === 0 ? moveEnd : holdStart + hold
    entries.push({
      index: i,
      id: kf.id,
      name: kf.name,
      time: moveEnd,
      moveStart,
      moveEnd,
      holdStart,
      holdEnd,
      duration: i === 0 ? moveDuration : moveDuration + hold,
      easing: kf.easing || 'smooth',
    })
    cursor = holdEnd
  }
  return { entries, totalDuration: cursor }
}

export function sampleCameraAtTime(keyframes, timeSec = 0) {
  const list = Array.isArray(keyframes) ? keyframes : []
  if (!list.length) {
    return {
      position: [12, 40, 120],
      target: [12, 4, -30],
      lens: 35,
      roll: 0,
      time: 0,
      segmentIndex: 0,
      totalDuration: 0,
    }
  }
  const { entries, totalDuration } = buildTimeline(list)
  if (list.length === 1 || totalDuration <= 0) {
    const k = list[0]
    return {
      position: [...k.position],
      target: [...k.target],
      lens: k.lens,
      roll: k.roll,
      time: 0,
      segmentIndex: 0,
      totalDuration,
    }
  }
  const t = clamp(Number(timeSec) || 0, 0, totalDuration)
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    const kf = list[i]
    if (i === 0) {
      if (t <= e.holdEnd) {
        return {
          position: [...kf.position],
          target: [...kf.target],
          lens: kf.lens,
          roll: kf.roll,
          time: t,
          segmentIndex: 0,
          totalDuration,
        }
      }
      continue
    }
    if (t <= e.moveEnd) {
      const span = Math.max(1e-6, e.moveEnd - e.moveStart)
      const u = applyEasing((t - e.moveStart) / span, kf.easing)
      const prev = list[i - 1]
      const p0 = i >= 2 ? list[i - 2].position : virtualPrev(prev.position, kf.position)
      const p1 = prev.position
      const p2 = kf.position
      const p3 = i + 1 < list.length ? list[i + 1].position : virtualPrev(kf.position, prev.position)

      const t0 = i >= 2 ? list[i - 2].target : virtualPrev(prev.target, kf.target)
      const t1 = prev.target
      const t2 = kf.target
      const t3 = i + 1 < list.length ? list[i + 1].target : virtualPrev(kf.target, prev.target)

      return {
        position: centripetalCatmullRom(p0, p1, p2, p3, u),
        target: centripetalCatmullRom(t0, t1, t2, t3, u),
        lens: prev.lens + (kf.lens - prev.lens) * u,
        roll: prev.roll + (kf.roll - prev.roll) * u,
        time: t,
        segmentIndex: i - 1,
        totalDuration,
      }
    }
    if (t <= e.holdEnd) {
      return {
        position: [...kf.position],
        target: [...kf.target],
        lens: kf.lens,
        roll: kf.roll,
        time: t,
        segmentIndex: i,
        totalDuration,
      }
    }
  }
  const last = list[list.length - 1]
  return {
    position: [...last.position],
    target: [...last.target],
    lens: last.lens,
    roll: last.roll,
    time: totalDuration,
    segmentIndex: list.length - 1,
    totalDuration,
  }
}

export function sampleTrajectoryPoints(keyframes, samplesPerSegment = 24) {
  const list = Array.isArray(keyframes) ? keyframes : []
  if (list.length < 2) return list.map(k => [...k.position])
  const count = Math.max(4, Math.floor(samplesPerSegment) || 24)
  const points = []
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1]
    const curr = list[i]
    const p0 = i >= 2 ? list[i - 2].position : virtualPrev(prev.position, curr.position)
    const p1 = prev.position
    const p2 = curr.position
    const p3 = i + 1 < list.length ? list[i + 1].position : virtualPrev(curr.position, prev.position)
    const start = i === 1 ? 0 : 1
    for (let s = start; s <= count; s++) {
      points.push(centripetalCatmullRom(p0, p1, p2, p3, s / count))
    }
  }
  return points
}

export function generatePresetMove(kind, currentPos, currentTarget, baseLens = 35) {
  const pos = safeVec3(currentPos, [12, 40, 120])
  const target = safeVec3(currentTarget, [12, 4, -30])
  const dx = pos[0] - target[0]
  const dy = pos[1] - target[1]
  const dz = pos[2] - target[2]
  const horizDist = Math.max(8, Math.hypot(dx, dz))
  const totalDist = Math.max(8, Math.hypot(dx, dy, dz))
  const baseAngle = Math.atan2(dx, dz)
  const stamp = Date.now().toString(36)
  const lens = clamp(Number(baseLens) || 35, 16, 120)

  const makeKf = (i, name, position, tgt, opts = {}) => normalizeKeyframe({
    id: `kf-${kind}-${stamp}-${i}`,
    name,
    position,
    target: tgt,
    lens: opts.lens ?? lens,
    roll: opts.roll ?? 0,
    duration: opts.duration ?? 4,
    hold: opts.hold ?? 0,
    easing: opts.easing ?? 'smooth',
  })

  if (kind === 'orbit') {
    const offsets = [0, Math.PI / 2, Math.PI, Math.PI * 1.5]
    return offsets.map((off, i) => {
      const a = baseAngle + off
      return makeKf(i, `环绕 ${i * 90}°`, [
        target[0] + Math.sin(a) * horizDist,
        pos[1],
        target[2] + Math.cos(a) * horizDist,
      ], target, { duration: 4, easing: 'linear' })
    })
  }
  if (kind === 'dive') {
    const highAngle = baseAngle + 0.3
    const lowAngle = baseAngle - 0.15
    const highR = horizDist * 1.85
    const lowR = Math.max(12, horizDist * 0.45)
    return [
      makeKf(0, '高空俯瞰', [
        target[0] + Math.sin(highAngle) * highR,
        Math.max(pos[1] + 55, target[1] + 90),
        target[2] + Math.cos(highAngle) * highR,
      ], target, { lens: 24, duration: 4, easing: 'cinematic' }),
      makeKf(1, '俯冲贴近', [
        target[0] + Math.sin(lowAngle) * lowR,
        Math.max(target[1] + 8, 8),
        target[2] + Math.cos(lowAngle) * lowR,
      ], target, { lens: 35, duration: 5, easing: 'cinematic' }),
    ]
  }
  if (kind === 'dolly-in') {
    const dir = [(target[0] - pos[0]) / totalDist, (target[1] - pos[1]) / totalDist, (target[2] - pos[2]) / totalDist]
    const step = totalDist * 0.55
    return [
      makeKf(0, '推近起点', pos, target, { duration: 3, easing: 'cinematic' }),
      makeKf(1, '推近终点', [
        pos[0] + dir[0] * step,
        Math.max(target[1] + 2, pos[1] + dir[1] * step),
        pos[2] + dir[2] * step,
      ], target, { lens: clamp(lens + 8, 16, 120), duration: 4, easing: 'cinematic' }),
    ]
  }
  if (kind === 'dolly-out') {
    const dir = [(pos[0] - target[0]) / totalDist, (pos[1] - target[1]) / totalDist, (pos[2] - target[2]) / totalDist]
    const step = totalDist * 0.8
    return [
      makeKf(0, '拉远起点', pos, target, { duration: 3, easing: 'cinematic' }),
      makeKf(1, '拉远全景', [
        pos[0] + dir[0] * step,
        pos[1] + Math.max(12, dir[1] * step),
        pos[2] + dir[2] * step,
      ], target, { lens: clamp(lens - 6, 16, 120), duration: 5, easing: 'cinematic' }),
    ]
  }
  if (kind === 'truck') {
    const rightX = Math.cos(baseAngle)
    const rightZ = -Math.sin(baseAngle)
    const span = Math.max(18, horizDist * 0.48)
    return [
      makeKf(0, '横移左侧', [pos[0] - rightX * span, pos[1], pos[2] - rightZ * span], [target[0] - rightX * span * 0.45, target[1], target[2] - rightZ * span * 0.45], { duration: 4, easing: 'smooth' }),
      makeKf(1, '横移右侧', [pos[0] + rightX * span, pos[1], pos[2] + rightZ * span], [target[0] + rightX * span * 0.45, target[1], target[2] + rightZ * span * 0.45], { duration: 5, easing: 'smooth' }),
    ]
  }
  // timelapse
  const driftA = baseAngle + 0.14
  return [
    makeKf(0, '延时起点', pos, target, { hold: 2, duration: 4, easing: 'linear' }),
    makeKf(1, '延时微移', [
      target[0] + Math.sin(driftA) * horizDist * 1.04,
      pos[1] + 2,
      target[2] + Math.cos(driftA) * horizDist * 1.04,
    ], target, { hold: 2, duration: 8, easing: 'linear' }),
  ]
}

const orbitPose = (id, name, target, orbit, extra = {}) => {
  const pose = poseFromOrbit(target, orbit)
  return normalizeKeyframe({ id, name, position: pose.position, target: pose.target, ...extra })
}

export const SEQUENCE_PRESETS = [
  {
    id: 'campus-teaser',
    title: '学院宣传片 · 三段巡礼',
    desc: '学院入口拉起 → 下沉广场 → 空中连廊 → 公寓北庭',
    tag: '推荐 · 16s',
    lighting: { time: 0, season: 0 },
    look: 'cinema',
    keyframes: [
      orbitPose('ct-1', '正门建立镜头', [2, 7, -8], [0.31, 0.18, 54], { lens: 28, duration: 3, easing: 'cinematic' }),
      orbitPose('ct-2', '掠过下沉广场', [-8, -1, -52], [0.86, 0.72, 62], { lens: 30, duration: 5, easing: 'cinematic' }),
      orbitPose('ct-3', '穿向空中连廊', [78, 9, -38], [0.8, 0.42, 86], { lens: 35, duration: 5, easing: 'smooth' }),
      orbitPose('ct-4', '远眺公寓北庭', [119, 6, -93], [0.36, 0.56, 118], { lens: 40, duration: 6, hold: 1, easing: 'easeOut' }),
    ],
  },
  {
    id: 'plaza-orbit',
    title: 'C5 广场 · 360° 建筑环绕',
    desc: '围绕 C5 下沉广场平滑旋转一周，适合建筑形态展示',
    tag: '环绕 · 16s',
    lighting: { time: 0, season: 1 },
    look: 'natural',
    keyframes: [
      orbitPose('po-1', '西南角', [-8, 1, -52], [0.6, 0.55, 68], { lens: 35, duration: 4, easing: 'linear' }),
      orbitPose('po-2', '东南角', [-8, 1, -52], [2.17, 0.55, 68], { lens: 35, duration: 4, easing: 'linear' }),
      orbitPose('po-3', '东北角', [-8, 1, -52], [3.74, 0.55, 68], { lens: 35, duration: 4, easing: 'linear' }),
      orbitPose('po-4', '西北角', [-8, 1, -52], [5.31, 0.55, 68], { lens: 35, duration: 4, easing: 'linear' }),
      orbitPose('po-5', '闭合回位', [-8, 1, -52], [6.88, 0.55, 68], { lens: 35, duration: 4, easing: 'easeOut' }),
    ],
  },
  {
    id: 'skyway-flythrough',
    title: '空中连廊 · 跨区航拍',
    desc: '从 C 区桥下茶舍起飞，横跨连廊望向 D5 玻璃中庭',
    tag: '航拍 · 15s',
    lighting: { time: 0, season: 0 },
    look: 'cool',
    keyframes: [
      orbitPose('sf-1', '茶舍起飞', [84, 4, 12], [0.77, 0.34, 46], { lens: 28, duration: 3, easing: 'easeIn' }),
      orbitPose('sf-2', 'C 区连廊', [78, 10, -38], [0.95, 0.38, 76], { lens: 32, duration: 4, easing: 'smooth' }),
      orbitPose('sf-3', 'D 区连廊', [-247, 10, -166], [0.64, 0.44, 96], { lens: 35, duration: 6, easing: 'smooth' }),
      orbitPose('sf-4', 'D5 玻璃中庭', [-317, 6, -99], [-1.01, 0.58, 138], { lens: 38, duration: 5, hold: 1, easing: 'easeOut' }),
    ],
  },
  {
    id: 'dusk-reveal',
    title: '黄昏光影 · 校园余晖',
    desc: '低角度暖金光线切入入口广场与连廊剪影',
    tag: '氛围 · 14s',
    lighting: { time: 1, season: 1 },
    look: 'warm',
    keyframes: [
      orbitPose('dr-1', '入口低机位', [2, 6, -8], [0.18, 0.16, 48], { lens: 32, duration: 3, easing: 'cinematic' }),
      orbitPose('dr-2', '侧逆光拉升', [12, 8, -30], [0.58, 0.36, 120], { lens: 35, duration: 6, easing: 'cinematic' }),
      orbitPose('dr-3', '全景定格', [12, 4, -30], [0.95, 0.52, 165], { lens: 42, duration: 7, hold: 1, easing: 'easeOut' }),
    ],
  },
  {
    id: 'aerial-dive',
    title: '无人机俯冲 · 全景落点',
    desc: '从百米高空急速俯冲至下沉广场上方后稳住',
    tag: '冲击 · 10s',
    lighting: { time: 0, season: 0 },
    look: 'cinema',
    keyframes: [
      orbitPose('ad-1', '高空远景', [12, 6, -30], [0.49, 1.05, 290], { lens: 24, duration: 3, easing: 'cinematic' }),
      orbitPose('ad-2', '中空加速', [-4, 4, -44], [0.68, 0.68, 128], { lens: 30, duration: 4, easing: 'cinematic' }),
      orbitPose('ad-3', '低空悬停', [-8, 2, -52], [0.92, 0.36, 46], { lens: 36, duration: 5, hold: 1, easing: 'easeOut' }),
    ],
  },
]

export function serializeProject(state = {}) {
  const keyframes = (Array.isArray(state.keyframes) ? state.keyframes : []).map((kf, i) => normalizeKeyframe(kf, i))
  return {
    schema: STUDIO_PROJECT_SCHEMA,
    name: String(state.name || '未命名校园短片').slice(0, 80),
    lighting: {
      time: clamp(Math.floor(Number(state.lighting?.time) || 0), 0, 2),
      season: clamp(Math.floor(Number(state.lighting?.season) || 0), 0, 2),
    },
    look: LOOK_PRESETS.some(l => l.id === state.look) ? state.look : 'natural',
    exposure: clamp(Number(state.exposure) || 1.0, 0.4, 2.2),
    presetId: String(state.presetId || '720p24'),
    keyframes,
    updatedAt: new Date().toISOString(),
  }
}

export function parseProject(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!data || typeof data !== 'object') throw new Error('工程文件格式无效。')
  if (!Array.isArray(data.keyframes) || !data.keyframes.length) {
    throw new Error('工程文件缺少可用的镜头关键帧。')
  }
  return serializeProject(data)
}

export function formatTimecode(seconds = 0) {
  const s = Math.max(0, Number(seconds) || 0)
  const mins = Math.floor(s / 60)
  const secs = Math.floor(s % 60)
  const tenths = Math.floor((s % 1) * 10)
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`
}
