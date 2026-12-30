export const TRANSFORM_LIMITS = Object.freeze({
  translation: 1000,
  rotation: 180,
  scale: [0.01, 100],
})

export const COORDINATE_SPACES = Object.freeze(['local', 'world'])

const isFinite = value => typeof value === 'number' && Number.isFinite(value)
const isTriple = value => Array.isArray(value) && value.length === 3 && value.every(isFinite)
const round = (value, digits = 4) => {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function wrapDegrees(value) {
  let next = ((value + 180) % 360 + 360) % 360 - 180
  if (Object.is(next, -0) || next === -180) next = 180
  return round(next)
}

export function parseSpatialTransform(input) {
  if (!input || typeof input !== 'object') return null
  const legacy = !Array.isArray(input.translation) && !Array.isArray(input.rotation)
  const scale = input.scale
  let translation
  let rotation
  if (legacy) {
    if (![input.yaw, scale, input.lift].every(isFinite)) return null
    if (Math.abs(input.yaw) > TRANSFORM_LIMITS.rotation || Math.abs(input.lift) > TRANSFORM_LIMITS.translation) return null
    translation = [0, round(input.lift), 0]
    rotation = [0, wrapDegrees(input.yaw), 0]
  } else {
    if (!isTriple(input.translation) || !isTriple(input.rotation) || !isFinite(scale)) return null
    translation = input.translation.map(value => round(value))
    rotation = input.rotation.map(value => Math.abs(value) === TRANSFORM_LIMITS.rotation ? wrapDegrees(value) : round(value))
  }
  const [minScale, maxScale] = TRANSFORM_LIMITS.scale
  if (scale < minScale || scale > maxScale ||
      translation.some(value => Math.abs(value) > TRANSFORM_LIMITS.translation) ||
      rotation.some(value => Math.abs(value) > TRANSFORM_LIMITS.rotation)) return null
  return { translation, rotation, scale: round(scale) }
}

export function normalizeSpatialTransform(input) {
  const parsed = parseSpatialTransform(input)
  if (parsed) return parsed
  const yaw = isFinite(input?.yaw) ? wrapDegrees(input.yaw) : 0
  const lift = isFinite(input?.lift) ? round(input.lift) : 0
  const scale = isFinite(input?.scale) && input.scale > 0 ? round(input.scale) : 1
  return { translation: [0, lift, 0], rotation: [0, yaw, 0], scale }
}

export function parseAssetPlacementWithReason(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { value: null, error: '根节点必须是 JSON 对象' }
  }
  const coordinateSpace = input.coordinateSpace ?? 'local'
  if (!COORDINATE_SPACES.includes(coordinateSpace)) {
    return { value: null, error: `coordinateSpace "${String(coordinateSpace)}" 不受支持（支持 local/world）` }
  }
  const transform = parseSpatialTransform({
    translation: input.translation ?? [0, 0, 0],
    rotation: input.rotation ?? [0, 0, 0],
    scale: input.scale ?? 1,
  })
  if (!transform) {
    return { value: null, error: 'translation/rotation/scale 无效（平移 ≤1000m，旋转 ≤180°，缩放 0.01–100）' }
  }
  let anchor
  if (input.anchor != null) {
    if (Array.isArray(input.anchor) && input.anchor.length === 2 && input.anchor.every(isFinite) &&
        input.anchor.every(v => Math.abs(v) <= 100000)) {
      anchor = [round(input.anchor[0]), 0, round(input.anchor[1])]
    } else if (isTriple(input.anchor) && input.anchor.every(v => Math.abs(v) <= 100000)) {
      anchor = input.anchor.map(v => round(v))
    } else {
      return { value: null, error: 'anchor 必须是 [x,z] 或 [x,y,z] 有限数字数组' }
    }
  }
  let orbit
  if (input.orbit != null) {
    if (!isTriple(input.orbit) || input.orbit[2] <= 0 || input.orbit[2] > 5000) {
      return { value: null, error: 'orbit 必须是 [yaw,pitch,dist] 且 0 < dist ≤ 5000' }
    }
    orbit = input.orbit.map(v => round(v))
  }
  let baseVersion
  if (input.baseVersion != null) {
    if (typeof input.baseVersion !== 'string' || input.baseVersion.length > 128) {
      return { value: null, error: 'baseVersion 必须是长度不超过 128 的字符串' }
    }
    baseVersion = input.baseVersion.trim()
  }
  if (input.autoGround != null && typeof input.autoGround !== 'boolean') {
    return { value: null, error: 'autoGround 必须是布尔值' }
  }
  const autoGround = input.autoGround ?? (coordinateSpace !== 'world')
  return {
    value: {
      coordinateSpace,
      translation: transform.translation,
      rotation: transform.rotation,
      scale: transform.scale,
      autoGround,
      ...(anchor ? { anchor } : {}),
      ...(orbit ? { orbit } : {}),
      ...(baseVersion ? { baseVersion } : {}),
    },
    error: null,
  }
}

export function parseAssetPlacement(input) {
  return parseAssetPlacementWithReason(input).value
}

export function parseGroundEvidence(input) {
  if (!input || input.source !== 'campus-terrain' || !isFinite(input.minY) ||
      !isFinite(input.maxY) || !isFinite(input.spread) || input.minY > input.maxY ||
      !Number.isInteger(input.samples) ||
      input.samples < 1 || input.samples > 100) return null
  const spread = round(input.maxY - input.minY)
  if (Math.abs(spread - input.spread) > 0.002) return null
  const method = input.method
  if (method != null && !['mesh-raycast', 'terrain-height', 'hybrid'].includes(method)) return null
  const clearanceMin = input.clearanceMin
  const clearanceMax = input.clearanceMax
  if ((clearanceMin != null && !isFinite(clearanceMin)) || (clearanceMax != null && !isFinite(clearanceMax))) return null
  return {
    source: 'campus-terrain',
    minY: round(input.minY),
    maxY: round(input.maxY),
    spread,
    samples: input.samples,
    stable: spread <= 0.12,
    ...(method ? { method } : {}),
    ...(clearanceMin != null ? { clearanceMin: round(clearanceMin) } : {}),
    ...(clearanceMax != null ? { clearanceMax: round(clearanceMax) } : {}),
  }
}
