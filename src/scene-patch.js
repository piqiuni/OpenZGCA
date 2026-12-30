export const PATCH_OPS = Object.freeze([
  'ADD', 'REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY',
])

export const CONFIDENCE_LEVELS = Object.freeze([
  'measured', 'user_confirmed', 'visual_confirmed', 'estimated', 'unknown',
])

export const JOINT_TYPES = Object.freeze(['hinge', 'slider', 'escalator', 'revolving'])

export const VIEW_ROLES = Object.freeze(['calibration', 'target', 'context', 'holdout', 'auxiliary', 'seam'])

export const PATCH_ZONE_ROLES = Object.freeze(['primary', 'transition', 'connection'])

export const CONNECTION_KINDS = Object.freeze([
  'sidewalk', 'road', 'curb', 'stair', 'roof', 'facade', 'landscape', 'other',
])

const isNum = value => typeof value === 'number' && Number.isFinite(value)
const isStr = (value, max = 500) => typeof value === 'string' && value.length <= max
const isTriple = value => Array.isArray(value) && value.length === 3 && value.every(isNum)
const isBounds = value => Array.isArray(value) && value.length === 6 && value.every(isNum) &&
  value[0] <= value[3] && value[1] <= value[4] && value[2] <= value[5]
const round = (value, digits = 4) => {
  const factor = 10 ** digits
  const out = Math.round(value * factor) / factor
  return out === 0 ? 0 : out
}
const fail = error => ({ value: null, error })
const ok = value => ({ value, error: null })

const CONNECTION_KIND_ALIASES = Object.freeze({
  sidewalk: 'sidewalk',
  'sidewalk-curb': 'sidewalk',
  footway: 'sidewalk',
  walkway: 'sidewalk',
  pave: 'sidewalk',
  paving: 'sidewalk',
  plaza: 'sidewalk',
  pedestrian: 'sidewalk',
  curb: 'curb',
  kerb: 'curb',
  'curb-ramp': 'curb',
  'kerb-extension': 'curb',
  ramp: 'curb',
  'apron-ramp': 'curb',
  road: 'road',
  street: 'road',
  asphalt: 'road',
  crossing: 'road',
  zebra: 'road',
  driveway: 'road',
  'traffic-circle': 'road',
  circle: 'road',
  lane: 'road',
  carriageway: 'road',
  stair: 'stair',
  'stair-apron': 'stair',
  apron: 'stair',
  landing: 'stair',
  steps: 'stair',
  skywalk: 'stair',
  escalator: 'stair',
  roof: 'roof',
  'roof-structure': 'roof',
  pergola: 'roof',
  beam: 'roof',
  beams: 'roof',
  canopy: 'roof',
  parapet: 'roof',
  coping: 'roof',
  facade: 'facade',
  wall: 'facade',
  gate: 'facade',
  'gate-entrance': 'facade',
  pillar: 'facade',
  pillars: 'facade',
  bollard: 'facade',
  bollards: 'facade',
  structure: 'facade',
  building: 'facade',
  entrance: 'facade',
  landscape: 'landscape',
  lawn: 'landscape',
  planter: 'landscape',
  garden: 'landscape',
  bed: 'landscape',
  hedge: 'landscape',
  tree: 'landscape',
  vegetation: 'landscape',
  green: 'landscape',
  other: 'other',
  seam: 'other',
  transition: 'other',
  connection: 'other',
  elevation: 'other',
  material: 'other',
  geometry: 'other',
  blend: 'other',
})

const OP_ALIASES = Object.freeze({
  ADD: 'ADD',
  CREATE: 'ADD',
  INSERT: 'ADD',
  REMOVE: 'REMOVE',
  HIDE: 'REMOVE',
  DELETE: 'REMOVE',
  REPLACE: 'REPLACE',
  TRANSFORM: 'TRANSFORM',
  UPDATE_MATERIAL: 'UPDATE_MATERIAL',
  UPDATE_GEOMETRY: 'UPDATE_GEOMETRY',
  CUTOUT: 'UPDATE_GEOMETRY',
  CLIP: 'UPDATE_GEOMETRY',
  MODIFY: 'UPDATE_GEOMETRY',
})

const CONFIDENCE_ALIASES = Object.freeze({
  measured: 'measured',
  user_confirmed: 'user_confirmed',
  visual_confirmed: 'visual_confirmed',
  confirmed: 'visual_confirmed',
  photo_confirmed: 'visual_confirmed',
  video_confirmed: 'visual_confirmed',
  high: 'visual_confirmed',
  estimated: 'estimated',
  medium: 'estimated',
  low: 'estimated',
  unknown: 'unknown',
})

const ZONE_ROLE_ALIASES = Object.freeze({
  primary: 'primary',
  core: 'primary',
  main: 'primary',
  transition: 'transition',
  blend: 'transition',
  seam: 'transition',
  adjacent: 'transition',
  connection: 'connection',
})

const VIEW_ROLE_ALIASES = Object.freeze({
  calibration: 'calibration',
  align: 'calibration',
  target: 'target',
  detail: 'target',
  primary: 'target',
  review: 'target',
  context: 'context',
  overview: 'context',
  background: 'context',
  holdout: 'holdout',
  auxiliary: 'auxiliary',
  seam: 'seam',
  transition: 'seam',
  connection: 'seam',
})

const JOINT_TYPE_ALIASES = Object.freeze({
  hinge: 'hinge',
  revolute: 'hinge',
  rotate: 'hinge',
  rotation: 'hinge',
  boom: 'hinge',
  swing: 'hinge',
  barrier: 'hinge',
  slider: 'slider',
  prismatic: 'slider',
  translate: 'slider',
  translation: 'slider',
  linear: 'slider',
  slide: 'slider',
  escalator: 'escalator',
  revolving: 'revolving',
})

const VERIFIER_MODE_ALIASES = Object.freeze({
  subagent: 'subagent',
  readonly_subagent: 'subagent',
  independent: 'subagent',
  self: 'self',
  blind_self: 'self',
  local: 'self',
  auto: 'self',
})

function normalizeBounds(val) {
  if (val == null) return null
  if (isBounds(val)) return val.map(v => round(v))
  if (typeof val === 'object' && !Array.isArray(val) && isTriple(val.min) && isTriple(val.max)) {
    const out = [...val.min, ...val.max]
    if (isBounds(out)) return out.map(v => round(v))
  }
  return undefined
}

function normalizeSeamPoint(val) {
  if (val == null) return null
  if (isTriple(val)) return val.map(v => round(v))
  if (Array.isArray(val) && val.length === 2 && val.every(isNum)) return [round(val[0]), 0, round(val[1])]
  if (typeof val === 'object' && !Array.isArray(val) && isNum(val.x) && isNum(val.z)) {
    const y = val.y == null ? 0 : val.y
    if (isNum(y)) return [round(val.x), round(y), round(val.z)]
  }
  return undefined
}

function normalizePolygonPoint(pt) {
  if (Array.isArray(pt)) {
    if (pt.length === 2 && isNum(pt[0]) && isNum(pt[1])) return [round(pt[0]), round(pt[1])]
    if (pt.length === 3 && isNum(pt[0]) && isNum(pt[1]) && isNum(pt[2])) return [round(pt[0]), round(pt[2])]
    return null
  }
  if (pt && typeof pt === 'object' && isNum(pt.x) && isNum(pt.z)) {
    return [round(pt.x), round(pt.z)]
  }
  return null
}

function inferConnectionKind(fallbackText = '') {
  if (/curb|kerb|ramp/i.test(fallbackText)) return 'curb'
  if (/sidewalk|footway|walkway|pave|plaza/i.test(fallbackText)) return 'sidewalk'
  if (/road|street|crossing|circle|asphalt|driveway|lane/i.test(fallbackText)) return 'road'
  if (/stair|apron|landing|skywalk|step/i.test(fallbackText)) return 'stair'
  if (/roof|pergola|beam|parapet|canopy/i.test(fallbackText)) return 'roof'
  if (/gate|pillar|bollard|facade|wall|building|structure/i.test(fallbackText)) return 'facade'
  if (/landscape|lawn|garden|bed|planter|hedge|tree/i.test(fallbackText)) return 'landscape'
  return 'other'
}

function normalizeConnectionKind(rawKind, fallbackText = '') {
  if (rawKind == null || rawKind === '') return inferConnectionKind(fallbackText)
  if (typeof rawKind !== 'string') return null
  const key = rawKind.trim().toLowerCase()
  if (!key) return inferConnectionKind(fallbackText)
  return Object.hasOwn(CONNECTION_KIND_ALIASES, key) ? CONNECTION_KIND_ALIASES[key] : null
}

function parseSimpleTransform(input) {
  if (!input || typeof input !== 'object') return null
  if (!isTriple(input.translation) || !isTriple(input.rotation) || !isNum(input.scale)) return null
  if (input.scale < 0.01 || input.scale > 100) return null
  if (input.translation.some(v => Math.abs(v) > 1000) || input.rotation.some(v => Math.abs(v) > 180)) return null
  return {
    translation: input.translation.map(v => round(v)),
    rotation: input.rotation.map(v => round(v)),
    scale: round(input.scale),
  }
}

export function parseScenePatchWithReason(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('根节点必须是 JSON 对象')
  }
  if (input.schemaVersion != null && input.schemaVersion !== 1) {
    return fail(`schemaVersion 必须为 1（收到 ${JSON.stringify(input.schemaVersion)}）`)
  }
  if (!Array.isArray(input.ops)) {
    return fail('ops 必须是数组')
  }
  if (input.ops.length > 500) {
    return fail(`ops 数量超过上限 500（收到 ${input.ops.length}）`)
  }
  if (input.baseVersion != null && !isStr(input.baseVersion, 128)) {
    return fail('baseVersion 必须是长度不超过 128 的字符串')
  }
  const editBounds = normalizeBounds(input.editBounds)
  if (editBounds === undefined) return fail('editBounds 必须是 [minX,minY,minZ,maxX,maxY,maxZ] 或 {min,max} 且 min<=max')
  const contextBounds = normalizeBounds(input.contextBounds)
  if (contextBounds === undefined) return fail('contextBounds 必须是有效的 6 维包围盒且 min<=max')
  const blendBounds = normalizeBounds(input.blendBounds)
  if (blendBounds === undefined) return fail('blendBounds 必须是有效的 6 维包围盒且 min<=max')

  let blendedConnections
  if (input.blendedConnections != null) {
    let rawConns
    if (Array.isArray(input.blendedConnections)) {
      rawConns = input.blendedConnections
    } else if (typeof input.blendedConnections === 'object') {
      rawConns = Object.entries(input.blendedConnections).map(([k, v]) => (
        v && typeof v === 'object' && !Array.isArray(v) ? { id: k, ...v } : String(v || k)
      ))
    } else {
      return fail('blendedConnections 必须是数组或对象映射')
    }
    if (rawConns.length > 256) {
      return fail(`blendedConnections 数量超过上限 256（收到 ${rawConns.length}）`)
    }
    blendedConnections = []
    for (let idx = 0; idx < rawConns.length; idx++) {
      const conn = rawConns[idx]
      if (typeof conn === 'string') {
        const sid = conn.trim()
        if (!sid || sid.length > 200) return fail(`blendedConnections[${idx}] 字符串无效`)
        blendedConnections.push({ id: sid, kind: inferConnectionKind(sid), targetSemanticId: sid })
        continue
      }
      if (!conn || typeof conn !== 'object' || Array.isArray(conn)) {
        return fail(`blendedConnections[${idx}] 必须是对象或字符串`)
      }
      const rawId = conn.id ?? conn.semanticId ?? conn.targetSemanticId ?? conn.connectionId ?? conn.zoneId ?? conn.name ?? `conn-${idx + 1}`
      if (!isStr(rawId, 160) || !rawId.trim()) {
        return fail(`blendedConnections[${idx}].id 无效`)
      }
      const id = rawId.trim()
      const rawTargetSingle = conn.targetSemanticId ?? conn.semanticId
      const rawTargetList = conn.targetSemanticIds
      const fallbackText = `${typeof rawTargetSingle === 'string' ? rawTargetSingle : ''} ${Array.isArray(rawTargetList) ? rawTargetList.join(' ') : ''} ${id}`
      const rawKind = conn.kind ?? conn.role ?? conn.type
      const kind = normalizeConnectionKind(rawKind, fallbackText)
      if (!kind) {
        return fail(`blendedConnections[${idx}].kind "${String(rawKind)}" 不受支持`)
      }
      const entry = { id, kind }
      if (rawTargetList != null) {
        if (!Array.isArray(rawTargetList) || rawTargetList.some(s => !isStr(s, 200) || !s.trim())) {
          return fail(`blendedConnections[${idx}].targetSemanticIds 必须是有效字符串数组`)
        }
        if (rawTargetList.length) entry.targetSemanticIds = rawTargetList.map(s => s.trim())
      }
      if (rawTargetSingle != null) {
        if (!isStr(rawTargetSingle, 200)) return fail(`blendedConnections[${idx}].targetSemanticId 必须是长度不超过 200 的字符串`)
        if (rawTargetSingle.trim()) entry.targetSemanticId = rawTargetSingle.trim()
      } else if (entry.targetSemanticIds?.length) {
        entry.targetSemanticId = entry.targetSemanticIds[0]
      }
      const rawSeam = conn.seamPoint ?? (Array.isArray(conn.seamSamples) && conn.seamSamples.length ? conn.seamSamples[0] : null)
      const seamPoint = normalizeSeamPoint(rawSeam)
      if (seamPoint === undefined) {
        return fail(`blendedConnections[${idx}].seamPoint 必须是 [x,y,z]、[x,z] 或 {x,y?,z}`)
      }
      if (seamPoint) entry.seamPoint = seamPoint
      if (conn.heightDeltaM != null) {
        if (!isNum(conn.heightDeltaM) || Math.abs(conn.heightDeltaM) > 50) {
          return fail(`blendedConnections[${idx}].heightDeltaM 必须是绝对值 ≤ 50 的有限数字`)
        }
        entry.heightDeltaM = round(conn.heightDeltaM)
      }
      if (conn.gapM != null) {
        if (!isNum(conn.gapM) || Math.abs(conn.gapM) > 50) {
          return fail(`blendedConnections[${idx}].gapM 必须是绝对值 ≤ 50 的有限数字`)
        }
        entry.gapM = round(conn.gapM)
      }
      const rawNote = conn.note ?? conn.description ?? conn.reason ?? conn.method
      if (rawNote != null) {
        if (!isStr(rawNote, 1000)) return fail(`blendedConnections[${idx}].note 必须是长度不超过 1000 的字符串`)
        entry.note = rawNote.trim()
      }
      blendedConnections.push(entry)
    }
  }

  const ops = []
  for (let idx = 0; idx < input.ops.length; idx++) {
    const raw = input.ops[idx]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return fail(`ops[${idx}] 必须是对象`)
    }
    const rawSemanticSingle = raw.targetSemanticId ?? raw.semanticId ?? raw.targetId
    const rawSemanticList = raw.targetSemanticIds ?? raw.semanticIds ?? raw.targetIds
    const rawPart = raw.targetPart ?? raw.part
    const rawBounds = raw.targetBounds ?? raw.bounds
    const rawPolygon = raw.targetPolygon ?? raw.polygon ?? raw.cutoutPolygon
    const hasAnyTarget = Boolean(rawSemanticSingle || (Array.isArray(rawSemanticList) && rawSemanticList.length) || rawPart || rawBounds || rawPolygon)

    const opKey = typeof raw.op === 'string' ? raw.op.trim().toUpperCase() : ''
    let op = opKey === 'BLEND' ? (hasAnyTarget ? 'UPDATE_GEOMETRY' : 'ADD') : (Object.hasOwn(OP_ALIASES, opKey) ? OP_ALIASES[opKey] : null)
    if (!op || !PATCH_OPS.includes(op)) {
      return fail(`ops[${idx}].op "${String(raw.op ?? '')}" 不受支持（支持 ${PATCH_OPS.join('/')}）`)
    }
    const rawId = raw.id != null ? raw.id : `op-${idx + 1}`
    if (!isStr(rawId, 160) || !rawId.trim()) {
      return fail(`ops[${idx}].id 无效`)
    }
    const rawConfidence = raw.confidence ?? 'visual_confirmed'
    const confKey = typeof rawConfidence === 'string' ? rawConfidence.trim().toLowerCase() : ''
    const confidence = Object.hasOwn(CONFIDENCE_ALIASES, confKey) ? CONFIDENCE_ALIASES[confKey] : null
    if (!confidence || !CONFIDENCE_LEVELS.includes(confidence)) {
      return fail(`ops[${idx}].confidence "${String(rawConfidence)}" 不受支持`)
    }
    const item = {
      id: rawId.trim(),
      op,
      confidence,
    }
    if (Array.isArray(rawSemanticSingle)) {
      if (!rawSemanticSingle.length || rawSemanticSingle.length > 256 || rawSemanticSingle.some(id => !isStr(id, 200) || !id.trim())) {
        return fail(`ops[${idx}].targetSemanticId 数组无效`)
      }
      item.targetSemanticIds = rawSemanticSingle.map(id => id.trim())
    } else if (rawSemanticSingle != null) {
      if (!isStr(rawSemanticSingle, 200)) return fail(`ops[${idx}].targetSemanticId 必须是长度不超过 200 的字符串`)
      if (rawSemanticSingle.trim()) item.targetSemanticId = rawSemanticSingle.trim()
    }
    if (rawSemanticList != null) {
      if (!Array.isArray(rawSemanticList) || !rawSemanticList.length || rawSemanticList.length > 256 ||
          rawSemanticList.some(id => !isStr(id, 200) || !id.trim())) {
        return fail(`ops[${idx}].targetSemanticIds 必须是 1–256 个有效字符串组成的数组`)
      }
      item.targetSemanticIds = rawSemanticList.map(id => id.trim())
    }
    if (rawPart != null) {
      if (!isStr(rawPart, 200)) return fail(`ops[${idx}].targetPart 必须是长度不超过 200 的字符串`)
      if (rawPart.trim()) item.targetPart = rawPart.trim()
    }
    const targetBounds = normalizeBounds(rawBounds)
    if (targetBounds === undefined) {
      return fail(`ops[${idx}].targetBounds 必须是有效的 6 维包围盒且 min<=max`)
    }
    if (targetBounds) item.targetBounds = targetBounds
    if (rawPolygon != null) {
      if (!Array.isArray(rawPolygon) || rawPolygon.length < 3 || rawPolygon.length > 1024) {
        return fail(`ops[${idx}].targetPolygon 必须是 3–1024 个顶点组成的数组`)
      }
      const poly = []
      for (let pi = 0; pi < rawPolygon.length; pi++) {
        const pt = normalizePolygonPoint(rawPolygon[pi])
        if (!pt) return fail(`ops[${idx}].targetPolygon[${pi}] 必须是 [x,z]、[x,y,z] 或 {x,z}`)
        poly.push(pt)
      }
      item.targetPolygon = poly
    }
    if (raw.zoneRole != null) {
      const zrKey = typeof raw.zoneRole === 'string' ? raw.zoneRole.trim().toLowerCase() : ''
      const zr = Object.hasOwn(ZONE_ROLE_ALIASES, zrKey) ? ZONE_ROLE_ALIASES[zrKey] : null
      if (!zr || !PATCH_ZONE_ROLES.includes(zr)) {
        return fail(`ops[${idx}].zoneRole "${String(raw.zoneRole)}" 不受支持`)
      }
      item.zoneRole = zr
    }
    if (Array.isArray(raw.nodeNames)) {
      if (raw.nodeNames.length > 256 || raw.nodeNames.some(n => !isStr(n, 160))) {
        return fail(`ops[${idx}].nodeNames 必须是长度不超过 256 的字符串数组`)
      }
      const list = raw.nodeNames.map(n => n.trim()).filter(Boolean)
      if (list.length) {
        item.nodeNames = list
        item.nodeName = list[0]
      }
    }
    if (Array.isArray(raw.nodeName)) {
      if (raw.nodeName.length > 256 || raw.nodeName.some(n => !isStr(n, 160))) {
        return fail(`ops[${idx}].nodeName 数组无效（上限 256）`)
      }
      const list = raw.nodeName.map(n => n.trim()).filter(Boolean)
      if (list.length) {
        item.nodeNames = list
        item.nodeName = list[0]
      }
    } else if (raw.nodeName != null) {
      if (!isStr(raw.nodeName, 500)) return fail(`ops[${idx}].nodeName 必须是长度不超过 500 的字符串`)
      item.nodeName = raw.nodeName.trim()
    }
    if (raw.transform != null) {
      const transform = parseSimpleTransform(raw.transform)
      if (!transform) return fail(`ops[${idx}].transform 无效（需要 translation/rotation 3 元数组和 0.01–100 间的 scale）`)
      item.transform = transform
    }
    if (raw.material != null) {
      if (typeof raw.material !== 'object' || Array.isArray(raw.material)) {
        return fail(`ops[${idx}].material 必须是对象`)
      }
      const mat = {}
      if (raw.material.color != null) {
        if (typeof raw.material.color !== 'string' || !/^#?[0-9a-f]{6}$/i.test(raw.material.color)) {
          return fail(`ops[${idx}].material.color 必须是 6 位十六进制颜色`)
        }
        mat.color = raw.material.color.startsWith('#') ? raw.material.color.toLowerCase() : `#${raw.material.color.toLowerCase()}`
      }
      for (const key of ['roughness', 'metalness', 'opacity']) {
        if (raw.material[key] != null) {
          if (!isNum(raw.material[key]) || raw.material[key] < 0 || raw.material[key] > 1) {
            return fail(`ops[${idx}].material.${key} 必须是 0–1 之间的数字`)
          }
          mat[key] = round(raw.material[key])
        }
      }
      item.material = mat
    }
    const rawReason = raw.reason ?? raw.note ?? raw.description
    if (rawReason != null) {
      if (!isStr(rawReason, 2000)) return fail(`ops[${idx}].reason 必须是长度不超过 2000 的字符串`)
      item.reason = rawReason.trim()
    }
    if (raw.evidenceFrames != null) {
      const list = typeof raw.evidenceFrames === 'string' ? [raw.evidenceFrames] : raw.evidenceFrames
      if (!Array.isArray(list) || list.length > 128 || list.some(frame => !isStr(frame, 260))) {
        return fail(`ops[${idx}].evidenceFrames 必须是字符串或不超过 128 项的字符串数组`)
      }
      item.evidenceFrames = list.map(frame => frame.trim()).filter(Boolean)
    }
    if (op === 'TRANSFORM' && !item.transform) {
      return fail(`ops[${idx}] (TRANSFORM) 缺少 transform 字段`)
    }
    if (['REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY'].includes(op) &&
        !item.targetSemanticId && !item.targetSemanticIds?.length &&
        !item.targetPart && !item.targetBounds && !item.targetPolygon) {
      return fail(`ops[${idx}] (${op}) 缺少目标字段（targetSemanticId/targetSemanticIds/targetPart/targetBounds/targetPolygon）`)
    }
    ops.push(item)
  }
  return ok({
    schemaVersion: 1,
    ...(input.baseVersion ? { baseVersion: input.baseVersion } : {}),
    ...(editBounds ? { editBounds } : {}),
    ...(contextBounds ? { contextBounds } : {}),
    ...(blendBounds ? { blendBounds } : {}),
    ...(blendedConnections ? { blendedConnections } : {}),
    ops,
  })
}

export function parseScenePatch(input) {
  return parseScenePatchWithReason(input).value
}

export function parseReviewCamerasWithReason(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('根节点必须是 JSON 对象')
  }
  if (input.schemaVersion != null && input.schemaVersion !== 1) {
    return fail(`schemaVersion 必须为 1（收到 ${JSON.stringify(input.schemaVersion)}）`)
  }
  if (!Array.isArray(input.views) || input.views.length > 100) {
    return fail('views 必须是不超过 100 项的数组')
  }
  const views = []
  for (let idx = 0; idx < input.views.length; idx++) {
    const raw = input.views[idx]
    if (!raw || typeof raw !== 'object' || !isStr(raw.viewId, 120) || !raw.viewId.trim()) {
      return fail(`views[${idx}].viewId 无效`)
    }
    if (!isTriple(raw.location) || !isTriple(raw.rotationEuler)) {
      return fail(`views[${idx}] 需要 3 元数组 location 和 rotationEuler`)
    }
    const rawRole = raw.role ?? 'target'
    const roleKey = typeof rawRole === 'string' ? rawRole.trim().toLowerCase() : ''
    const role = Object.hasOwn(VIEW_ROLE_ALIASES, roleKey) ? VIEW_ROLE_ALIASES[roleKey] : null
    if (!role || !VIEW_ROLES.includes(role)) {
      return fail(`views[${idx}].role "${String(rawRole)}" 不受支持`)
    }
    const focalMm = raw.focalMm == null ? 26 : raw.focalMm
    const sensorWidthMm = raw.sensorWidthMm == null ? 36 : raw.sensorWidthMm
    if (!isNum(focalMm) || focalMm < 6 || focalMm > 400) return fail(`views[${idx}].focalMm 必须在 6–400 之间`)
    if (!isNum(sensorWidthMm) || sensorWidthMm < 4 || sensorWidthMm > 100) return fail(`views[${idx}].sensorWidthMm 必须在 4–100 之间`)
    if (raw.reprojectionErrorPx != null && (!isNum(raw.reprojectionErrorPx) || raw.reprojectionErrorPx < 0)) {
      return fail(`views[${idx}].reprojectionErrorPx 必须是非负数字`)
    }
    const view = {
      viewId: raw.viewId.trim(),
      role,
      location: raw.location.map(v => round(v)),
      rotationEuler: raw.rotationEuler.map(v => round(v, 6)),
      focalMm: round(focalMm, 3),
      sensorWidthMm: round(sensorWidthMm, 3),
    }
    for (const key of ['framePath', 'cameraName']) {
      if (raw[key] != null) {
        if (!isStr(raw[key], 260)) return fail(`views[${idx}].${key} 字符串无效`)
        view[key] = raw[key]
      }
    }
    if (raw.frameIndex != null) {
      if (!Number.isInteger(raw.frameIndex) || raw.frameIndex < 0) return fail(`views[${idx}].frameIndex 必须是非负整数`)
      view.frameIndex = raw.frameIndex
    }
    if (raw.timestampSec != null) {
      if (!isNum(raw.timestampSec) || raw.timestampSec < 0) return fail(`views[${idx}].timestampSec 必须是非负数字`)
      view.timestampSec = round(raw.timestampSec, 4)
    }
    if (raw.reprojectionErrorPx != null) view.reprojectionErrorPx = round(raw.reprojectionErrorPx, 3)
    if (raw.targetIds != null) {
      if (!Array.isArray(raw.targetIds) || raw.targetIds.length > 256 || raw.targetIds.some(t => !isStr(t, 160))) {
        return fail(`views[${idx}].targetIds 必须是不超过 256 项的字符串数组`)
      }
      view.targetIds = raw.targetIds
    }
    if (raw.annotations != null) {
      if (!Array.isArray(raw.annotations) || raw.annotations.length > 64) {
        return fail(`views[${idx}].annotations 必须是不超过 64 项的数组`)
      }
      view.annotations = raw.annotations
    }
    views.push(view)
  }
  const shared = input.sharedIntrinsics && typeof input.sharedIntrinsics === 'object'
    ? input.sharedIntrinsics
    : null
  return ok({
    schemaVersion: 1,
    ...(typeof input.videoSha256 === 'string' && /^[a-f0-9]{64}$/i.test(input.videoSha256)
      ? { videoSha256: input.videoSha256.toLowerCase() } : {}),
    ...(shared ? {
      sharedIntrinsics: {
        ...(isNum(shared.focalMm) ? { focalMm: round(shared.focalMm, 3) } : {}),
        ...(isNum(shared.sensorWidthMm) ? { sensorWidthMm: round(shared.sensorWidthMm, 3) } : {}),
        ...(Number.isInteger(shared.width) && shared.width > 0 ? { width: shared.width } : {}),
        ...(Number.isInteger(shared.height) && shared.height > 0 ? { height: shared.height } : {}),
        ...(isStr(shared.lensNote, 200) ? { lensNote: shared.lensNote } : {}),
      },
    } : {}),
    views,
  })
}

export function parseReviewCameras(input) {
  return parseReviewCamerasWithReason(input).value
}

const PIVOT_STRINGS = new Set(['origin', 'local', 'localorigin', 'objectorigin', 'pivot', 'self'])
const ZERO_STATE_STRINGS = new Set(['closed', 'down', 'lowered', 'idle'])
const ONE_STATE_STRINGS = new Set(['open', 'up', 'raised'])

function inferJointType(hint, raw) {
  const s = typeof hint === 'string' ? hint.trim().toLowerCase() : ''
  if (s && Object.hasOwn(JOINT_TYPE_ALIASES, s)) return JOINT_TYPE_ALIASES[s]
  if (/escalator|travelator/i.test(s)) return 'escalator'
  if (/revolving|turnstile/i.test(s)) return 'revolving'
  if (/slider|slide|drawer|lift|elevator|prismatic|linear|bollard/i.test(s)) return 'slider'
  if (/barrier|boom|gate|door|window|hinge|flap|arm/i.test(s)) return 'hinge'
  if (raw?.rangeM != null || raw?.strokeM != null) return 'slider'
  return 'hinge'
}

function normalizePivot(val) {
  if (val == null) return [0, 0, 0]
  if (typeof val === 'string') {
    if (PIVOT_STRINGS.has(val.trim().toLowerCase())) return [0, 0, 0]
    return null
  }
  if (isTriple(val)) return val.map(v => round(v))
  if (Array.isArray(val) && val.length === 2 && val.every(isNum)) return [round(val[0]), 0, round(val[1])]
  if (typeof val === 'object' && !Array.isArray(val) && isNum(val.x) && isNum(val.z)) {
    const y = val.y == null ? 0 : val.y
    if (isNum(y)) return [round(val.x), round(y), round(val.z)]
  }
  return null
}

function normalizeAxis(val) {
  if (val == null) return [0, 0, 1]
  if (isTriple(val)) return val.map(v => round(v))
  if (typeof val === 'object' && !Array.isArray(val) && isNum(val.x) && isNum(val.y) && isNum(val.z)) {
    return [round(val.x), round(val.y), round(val.z)]
  }
  if (typeof val === 'string') {
    const m = val.trim().match(/^([+-])?(?:local|world)?[_-]?([xyz])$/i)
    if (m) {
      const sign = m[1] === '-' ? -1 : 1
      const axis = m[2].toLowerCase()
      return axis === 'x' ? [sign, 0, 0] : axis === 'y' ? [0, sign, 0] : [0, 0, sign]
    }
  }
  return null
}

export function parseInteractionSchemaWithReason(input) {
  let rawObjects
  if (Array.isArray(input)) {
    rawObjects = input
  } else if (input && typeof input === 'object') {
    if (input.schemaVersion != null && input.schemaVersion !== 1) {
      return fail(`schemaVersion 必须为 1（收到 ${JSON.stringify(input.schemaVersion)}）`)
    }
    rawObjects = input.objects ?? input.items ?? input.interactables ?? input.joints
  } else {
    return fail('根节点必须是 JSON 对象或数组')
  }
  if (!Array.isArray(rawObjects) || rawObjects.length > 200) {
    return fail('objects 必须是不超过 200 项的数组')
  }
  const objects = []
  for (let idx = 0; idx < rawObjects.length; idx++) {
    const raw = rawObjects[idx]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(`objects[${idx}] 必须是对象`)
    const rawNodeName = raw.nodeName ?? raw.name ?? raw.object ?? raw.objectName ?? raw.meshName ?? raw.id
    if (!isStr(rawNodeName, 160) || !rawNodeName.trim()) return fail(`objects[${idx}].nodeName 无效`)
    const rawKind = raw.kind == null || raw.kind === '' ? 'movable' : raw.kind
    if (!isStr(rawKind, 80) || !rawKind.trim()) return fail(`objects[${idx}].kind 无效`)
    let jointType
    if (raw.jointType != null && String(raw.jointType).trim() !== '') {
      const jtKey = typeof raw.jointType === 'string' ? raw.jointType.trim().toLowerCase() : ''
      jointType = Object.hasOwn(JOINT_TYPE_ALIASES, jtKey) ? JOINT_TYPE_ALIASES[jtKey] : null
      if (!jointType || !JOINT_TYPES.includes(jointType)) {
        return fail(`objects[${idx}].jointType "${String(raw.jointType)}" 不受支持`)
      }
    } else {
      jointType = inferJointType(raw.type ?? raw.motion ?? rawKind, raw)
    }
    const pivot = normalizePivot(raw.pivot ?? raw.origin ?? raw.hingePoint ?? raw.anchor)
    if (!pivot) return fail(`objects[${idx}].pivot 无效（需要 3 元数组或 localOrigin/origin）`)
    const axis = normalizeAxis(raw.axis ?? raw.hingeAxis ?? raw.rotationAxis)
    if (!axis) return fail(`objects[${idx}].axis 无效（需要 3 元数组或 localX/localY/localZ）`)
    let defaultState = raw.defaultState ?? raw.defaultDeg ?? raw.restDeg ?? raw.initialState ?? raw.state ?? 0
    if (typeof defaultState === 'boolean') defaultState = defaultState ? 1 : 0
    else if (typeof defaultState === 'string') {
      const ds = defaultState.trim().toLowerCase()
      if (ZERO_STATE_STRINGS.has(ds)) defaultState = 0
      else if (ONE_STATE_STRINGS.has(ds)) defaultState = 1
    }
    if (!isNum(defaultState)) return fail(`objects[${idx}].defaultState 必须是数字`)
    let limits = raw.limits ?? raw.rangeDeg ?? raw.range ?? raw.rangeM ?? raw.angleRange ?? raw.strokeRange
    if (limits == null && Array.isArray(raw.rangeRad) && raw.rangeRad.length === 2 && raw.rangeRad.every(isNum)) {
      limits = raw.rangeRad.map(v => (v * 180) / Math.PI)
    } else if (limits == null && isNum(raw.minDeg) && isNum(raw.maxDeg)) {
      limits = [raw.minDeg, raw.maxDeg]
    } else if (limits == null) {
      limits = [0, 90]
    }
    if (!Array.isArray(limits) && limits && typeof limits === 'object' && isNum(limits.min) && isNum(limits.max)) {
      limits = [limits.min, limits.max]
    }
    if (!Array.isArray(limits) || limits.length !== 2 || !limits.every(isNum) || limits[0] > limits[1]) {
      return fail(`objects[${idx}].limits 必须是 [min,max] 且 min<=max`)
    }
    const clearanceBox = normalizeBounds(raw.clearanceBox)
    if (clearanceBox === undefined) return fail(`objects[${idx}].clearanceBox 必须是有效的 6 维包围盒且 min<=max`)
    objects.push({
      nodeName: rawNodeName.trim(),
      kind: rawKind.trim(),
      jointType,
      pivot,
      axis,
      defaultState: round(defaultState),
      limits: limits.map(v => round(v)),
      ...(clearanceBox ? { clearanceBox } : {}),
    })
  }
  return ok({ schemaVersion: 1, objects })
}

export function parseInteractionSchema(input) {
  return parseInteractionSchemaWithReason(input).value
}

const CHECK_STATES = new Set(['pass', 'fail', 'warn', 'pending', 'pending_visual_review', 'skipped'])

export function parseQaReportWithReason(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('根节点必须是 JSON 对象')
  }
  if (input.schemaVersion != null && input.schemaVersion !== 1) {
    return fail(`schemaVersion 必须为 1（收到 ${JSON.stringify(input.schemaVersion)}）`)
  }
  const vmKey = typeof input.verifierMode === 'string' ? input.verifierMode.trim().toLowerCase() : ''
  const verifierMode = Object.hasOwn(VERIFIER_MODE_ALIASES, vmKey) ? VERIFIER_MODE_ALIASES[vmKey] : null
  if (!verifierMode) return fail(`verifierMode "${String(input.verifierMode ?? '')}" 不受支持（支持 subagent/self）`)
  if (!input.checks || typeof input.checks !== 'object') return fail('checks 必须是对象')
  const checks = {}
  for (const key of ['geometry', 'file', 'visual', 'human']) {
    const state = input.checks[key]
    if (!CHECK_STATES.has(state)) return fail(`checks.${key} "${String(state ?? '')}" 不受支持`)
    checks[key] = state
  }
  const alignmentViews = Array.isArray(input.alignmentViews) ? input.alignmentViews.slice(0, 100) : []
  const reviewViews = Array.isArray(input.reviewViews) ? input.reviewViews.slice(0, 100) : []
  const blockers = Array.isArray(input.blockers) ? input.blockers.filter(b => isStr(b, 400)).slice(0, 100) : []
  const warnings = Array.isArray(input.warnings) ? input.warnings.filter(w => isStr(w, 400)).slice(0, 100) : []
  const visualPassed = checks.visual === 'pass'
  const technicalPassed = checks.geometry === 'pass' && checks.file === 'pass'
  const hasFailures = blockers.length > 0 ||
    alignmentViews.some(v => v?.status === 'FAIL') ||
    reviewViews.some(v => v?.status === 'FAIL')
  const overallPass = visualPassed && technicalPassed && !hasFailures && checks.human !== 'fail'
  return ok({
    schemaVersion: 1,
    verifierMode,
    checks,
    alignmentViews,
    reviewViews,
    blockers,
    warnings,
    overallPass,
    ...(isStr(input.summary, 2000) ? { summary: input.summary } : {}),
  })
}

export function parseQaReport(input) {
  return parseQaReportWithReason(input).value
}

// Convert a Blender Z-up camera pose (location + XYZ Euler radians) into Three.js Y-up pose.
// Mapping: Blender (x, y, z) -> Three.js (x, z, -y)
function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a)
  return [[1, 0, 0], [0, c, -s], [0, s, c]]
}
function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a)
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]]
}
function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a)
  return [[c, -s, 0], [s, c, 0], [0, 0, 1]]
}
function mulMat(A, B) {
  return A.map((row, i) => B[0].map((_, j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]))
}
function mulVec(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2],
  ]
}

export function blenderCameraToThree({
  location = [0, 0, 0],
  rotationEuler = [Math.PI / 2, 0, 0],
  focalMm = 26,
  sensorWidthMm = 36,
  aspect = 16 / 9,
} = {}) {
  const [bx, by, bz] = location
  const [rx, ry, rz] = rotationEuler
  const R = mulMat(rotZ(rz), mulMat(rotY(ry), rotX(rx)))
  const forwardB = mulVec(R, [0, 0, -1])
  const upB = mulVec(R, [0, 1, 0])
  const toThree = ([x, y, z]) => [round(x), round(z), round(-y)]
  const sensorHeightMm = sensorWidthMm / Math.max(0.1, aspect)
  const fovDeg = round((2 * Math.atan(sensorHeightMm / (2 * Math.max(1, focalMm))) * 180) / Math.PI, 3)
  const position = toThree([bx, by, bz])
  const forward = toThree(forwardB)
  const up = toThree(upB)
  return {
    position,
    forward,
    up,
    target: [
      round(position[0] + forward[0] * 20),
      round(position[1] + forward[1] * 20),
      round(position[2] + forward[2] * 20),
    ],
    fovDeg,
  }
}
