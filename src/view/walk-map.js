import { createElement, X, Crosshair, Navigation, Zap } from 'lucide'
import { avenues } from '../maps/zgca/model/src/streetGrid.js'
import { roads } from '../maps/zgca/model/src/approach.js'
import { routes as skyRoutes } from '../maps/zgca/model/src/sky-plan.js'
import { footprints } from '../maps/zgca/model/src/geometry.js'
import { regionFeatures, northAzimuth } from '../maps/zgca/model/src/region-plan.js'

const WATER_POLYS = regionFeatures.filter(f => f.water).map(f => f.polygon)
const STREET_LABELS = [
  ['学院北大道', -140, -210],
  ['学院南路', -140, 32],
  ['学院西路', -133, -80],
  ['学院东路', 274, -40],
  ['大悦城路', 350, 145],
  ['北苑快速路', 220, 260],
  ['校内环道', 85, -55],
  ['东门进出通道', 22, 24],
]

// ---- Road-Network Graph & Dijkstra GPS Router ----
let cachedGraph = null
export function buildRoadGraph() {
  if (cachedGraph) return cachedGraph
  const nodes = []
  const adj = []
  const mergeDistSq = 6.0 * 6.0

  function addNode(x, z) {
    for (let i = 0; i < nodes.length; i++) {
      const dx = nodes[i][0] - x, dz = nodes[i][1] - z
      if (dx * dx + dz * dz <= mergeDistSq) return i
    }
    nodes.push([x, z])
    adj.push([])
    return nodes.length - 1
  }

  function addEdge(a, b) {
    if (a === b) return
    const w = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1])
    if (!adj[a].some(e => e.to === b)) adj[a].push({ to: b, w })
    if (!adj[b].some(e => e.to === a)) adj[b].push({ to: a, w })
  }

  function addPolyline(pts) {
    if (!pts || pts.length < 2) return
    let prev = addNode(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) {
      const cur = addNode(pts[i][0], pts[i][1])
      addEdge(prev, cur)
      prev = cur
    }
  }

  for (const run of avenues) addPolyline(run.route)
  for (const r of roads) addPolyline(r)
  // Real paved asphalt campus connectors only (no pedestrian plaza/wall shortcuts).
  addPolyline([[-87, 1.14], [-74, 10.15], [0, 10.15], [27.3, 8.28], [68.84, 2.99]])
  addPolyline([[-132.9, -126.2], [-95, -124], [-40, -124], [20, -124], [72, -124], [123, -131]])
  cachedGraph = { nodes, adj }
  return cachedGraph
}

export function mapWorldToScreen(wx, wz, width, height, cx, cz, zoom) {
  return [width / 2 + (wx - cx) * zoom, height / 2 + (wz - cz) * zoom]
}

export function mapScreenToWorld(cssX, cssY, width, height, cx, cz, zoom) {
  const z = zoom || 1
  return [cx + (cssX - width / 2) / z, cz + (cssY - height / 2) / z]
}

function projectPointOnSegment(px, pz, ax, az, bx, bz) {
  const abx = bx - ax, abz = bz - az
  const lenSq = abx * abx + abz * abz
  const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq)) : 0
  const x = ax + abx * t, z = az + abz * t
  const dSq = (px - x) * (px - x) + (pz - z) * (pz - z)
  return { x, z, t, dSq }
}

export function projectToRoadGraph(x, z) {
  const { nodes, adj } = buildRoadGraph()
  if (!nodes.length) return { x, z, a: 0, b: 0, dSq: 0 }
  let best = { x: nodes[0][0], z: nodes[0][1], a: 0, b: 0, dSq: Infinity }
  for (let i = 0; i < nodes.length; i++) {
    const dx = nodes[i][0] - x, dz = nodes[i][1] - z
    const dSq = dx * dx + dz * dz
    if (dSq < best.dSq) best = { x: nodes[i][0], z: nodes[i][1], a: i, b: i, dSq }
  }
  for (let u = 0; u < adj.length; u++) {
    const na = nodes[u]
    for (const e of adj[u]) {
      if (e.to <= u) continue
      const nb = nodes[e.to]
      const p = projectPointOnSegment(x, z, na[0], na[1], nb[0], nb[1])
      if (p.dSq < best.dSq) best = { x: p.x, z: p.z, a: u, b: e.to, dSq: p.dSq }
    }
  }
  return best
}

export function pickApproachSpawn(pickupX, pickupZ, avoidX, avoidZ, minDist = 26, maxDist = 52) {
  const { nodes, adj } = buildRoadGraph()
  if (!nodes.length) return [pickupX + 32, pickupZ]
  const proj = projectToRoadGraph(pickupX, pickupZ)
  const dist = new Float64Array(nodes.length).fill(Infinity)
  const queue = []
  for (const start of [proj.a, proj.b]) {
    if (start == null || dist[start] < Infinity) continue
    const d0 = Math.hypot(nodes[start][0] - pickupX, nodes[start][1] - pickupZ)
    dist[start] = d0
    queue.push(start)
  }
  let head = 0
  let bestIdeal = null, bestIdealScore = Infinity
  let bestFallback = null, bestFallbackDist = -1
  while (head < queue.length) {
    const u = queue[head++]
    const du = dist[u]
    const nu = nodes[u]
    const avoidD = Math.hypot(nu[0] - avoidX, nu[1] - avoidZ)
    if (du >= minDist && du <= maxDist && avoidD >= 18) {
      const score = Math.abs(du - 36)
      if (score < bestIdealScore) { bestIdealScore = score; bestIdeal = nu }
    } else if (du >= 18 && avoidD >= 14 && du < 95 && du > bestFallbackDist) {
      bestFallbackDist = du; bestFallback = nu
    }
    if (du > maxDist + 30) continue
    for (const e of adj[u] || []) {
      const nd = du + e.w
      if (nd < dist[e.to]) { dist[e.to] = nd; queue.push(e.to) }
    }
  }
  if (bestIdeal) return [bestIdeal[0], bestIdeal[1]]
  if (bestFallback) return [bestFallback[0], bestFallback[1]]
  const na = nodes[proj.a]
  return [na[0], na[1]]
}

export function computeGpsRoute(fromXZ, toXZ) {
  const directDist = Math.hypot(toXZ[0] - fromXZ[0], toXZ[1] - fromXZ[1])
  if (directDist < 28) return { points: [fromXZ, toXZ], distance: directDist }
  const { nodes, adj } = buildRoadGraph()
  if (!nodes.length) return { points: [fromXZ, toXZ], distance: directDist }

  // Project onto the nearest road edge segment so start/end attach seamlessly without backtracking.
  const sp = projectToRoadGraph(fromXZ[0], fromXZ[1])
  const gp = projectToRoadGraph(toXZ[0], toXZ[1])

  // If both endpoints project to the exact same road edge, travel directly along it.
  const sameEdge = (sp.a === gp.a && sp.b === gp.b) || (sp.a === gp.b && sp.b === gp.a)
  if (sameEdge && sp.a !== sp.b) {
    const pts = [fromXZ, [sp.x, sp.z], [gp.x, gp.z], toXZ]
    let d = 0
    for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    return d <= directDist * 1.45 ? { points: pts, distance: d } : { points: [fromXZ, toXZ], distance: directDist }
  }

  // Augment graph with two temporary virtual nodes: start (n) and goal (n + 1).
  const n = nodes.length
  const totalN = n + 2
  const sIdx = n, gIdx = n + 1
  const dist = new Float64Array(totalN).fill(Infinity)
  const prev = new Int32Array(totalN).fill(-1)
  const visited = new Uint8Array(totalN)
  const vCoords = [null, null]
  vCoords[0] = [sp.x, sp.z]
  vCoords[1] = [gp.x, gp.z]

  const extra = new Map()
  const addExtra = (u, to, w) => {
    let list = extra.get(u)
    if (!list) { list = []; extra.set(u, list) }
    list.push({ to, w })
  }
  const connectProj = (vIdx, p) => {
    const da = Math.hypot(p.x - nodes[p.a][0], p.z - nodes[p.a][1])
    addExtra(vIdx, p.a, da)
    addExtra(p.a, vIdx, da)
    if (p.b !== p.a) {
      const db = Math.hypot(p.x - nodes[p.b][0], p.z - nodes[p.b][1])
      addExtra(vIdx, p.b, db)
      addExtra(p.b, vIdx, db)
    }
  }
  connectProj(sIdx, sp)
  connectProj(gIdx, gp)
  dist[sIdx] = 0

  for (let step = 0; step < totalN; step++) {
    let u = -1, best = Infinity
    for (let i = 0; i < totalN; i++) {
      if (!visited[i] && dist[i] < best) { best = dist[i]; u = i }
    }
    if (u === -1 || u === gIdx) break
    visited[u] = 1
    if (u < n) {
      for (const e of adj[u]) {
        const nd = best + e.w
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u }
      }
    }
    const ex = extra.get(u)
    if (ex) {
      for (const e of ex) {
        const nd = best + e.w
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u }
      }
    }
  }

  if (!Number.isFinite(dist[gIdx])) {
    return { points: [fromXZ, toXZ], distance: directDist }
  }

  const mid = []
  let cur = gIdx
  while (cur !== -1) {
    mid.push(cur < n ? nodes[cur] : vCoords[cur - n])
    cur = prev[cur]
  }
  mid.reverse()
  const raw = [fromXZ, ...mid, toXZ]
  const path = [raw[0]]
  for (let i = 1; i < raw.length; i++) {
    const p = path[path.length - 1]
    if (Math.hypot(raw[i][0] - p[0], raw[i][1] - p[1]) > 0.35 || i === raw.length - 1) path.push(raw[i])
  }
  let total = 0
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
  if (total > directDist * 2.8 && directDist < 70) return { points: [fromXZ, toXZ], distance: directDist }
  return { points: path, distance: total }
}

// ---- Shared Dark-Vector Canvas Map Renderer ----
function drawVectorWorld(ctx, cw, ch, cx, cz, zoom, rot, state, filters) {
  ctx.save()
  ctx.fillStyle = '#0d141d'
  ctx.fillRect(0, 0, cw, ch)
  ctx.translate(cw / 2, ch / 2)
  if (rot) ctx.rotate(rot)
  ctx.scale(zoom, zoom)
  ctx.translate(-cx, -cz)

  // Subtle city grid texture
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)'
  ctx.lineWidth = 1.2 / zoom
  const step = 100
  const minX = Math.floor((cx - cw / zoom) / step) * step
  const maxX = Math.ceil((cx + cw / zoom) / step) * step
  const minZ = Math.floor((cz - ch / zoom) / step) * step
  const maxZ = Math.ceil((cz + ch / zoom) / step) * step
  ctx.beginPath()
  for (let x = minX; x <= maxX; x += step) { ctx.moveTo(x, minZ); ctx.lineTo(x, maxZ) }
  for (let z = minZ; z <= maxZ; z += step) { ctx.moveTo(minX, z); ctx.lineTo(maxX, z) }
  ctx.stroke()

  // Green campus parks/lawns
  ctx.fillStyle = '#142a22'
  ctx.fillRect(-130, -170, 320, 220)
  ctx.fillRect(-430, -210, 240, 190)

  // Water bodies
  ctx.fillStyle = '#103452'
  ctx.strokeStyle = '#1d5682'
  ctx.lineWidth = 2 / zoom
  for (const poly of WATER_POLYS) {
    if (!poly?.length) continue
    ctx.beginPath()
    ctx.moveTo(poly[0][0], poly[0][1])
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1])
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }

  // City avenues (casing + asphalt + centerline)
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const run of avenues) {
    if (!run.route?.length) continue
    ctx.strokeStyle = '#1b2633'
    ctx.lineWidth = run.width + 4.5
    ctx.beginPath()
    ctx.moveTo(run.route[0][0], run.route[0][1])
    for (let i = 1; i < run.route.length; i++) ctx.lineTo(run.route[i][0], run.route[i][1])
    ctx.stroke()
    ctx.strokeStyle = '#334459'
    ctx.lineWidth = run.width
    ctx.stroke()
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)'
    ctx.lineWidth = Math.max(0.8, 1.4 / zoom)
    ctx.setLineDash([8, 8])
    ctx.stroke()
    ctx.setLineDash([])
  }

  // Campus internal roads
  ctx.strokeStyle = '#475a70'
  ctx.lineWidth = 7.6
  for (const r of roads) {
    if (r.length < 2) continue
    ctx.beginPath()
    ctx.moveTo(r[0][0], r[0][1])
    for (let i = 1; i < r.length; i++) ctx.lineTo(r[i][0], r[i][1])
    ctx.stroke()
  }
  ctx.strokeStyle = '#556980'
  ctx.lineWidth = 8.4
  ctx.beginPath()
  ctx.moveTo(-74, 10.15); ctx.lineTo(68.84, 2.99)
  ctx.moveTo(-95, -124); ctx.lineTo(72, -124)
  ctx.stroke()

  // Buildings footprints
  ctx.fillStyle = '#1f2d3e'
  ctx.strokeStyle = '#314660'
  ctx.lineWidth = Math.max(0.7, 1.2 / zoom)
  for (const poly of footprints) {
    if (poly.length < 3) continue
    ctx.beginPath()
    ctx.moveTo(poly[0][0], poly[0][1])
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1])
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }

  // Skyway routes
  ctx.strokeStyle = 'rgba(249, 115, 22, 0.78)'
  ctx.lineWidth = Math.max(1.8, 2.8)
  for (const r of skyRoutes) {
    if (!r.points?.length) continue
    ctx.beginPath()
    ctx.moveTo(r.points[0][0], r.points[0][1])
    for (let i = 1; i < r.points.length; i++) ctx.lineTo(r.points[i][0], r.points[i][1])
    ctx.stroke()
  }

  // Glowing yellow GPS route
  if (filters.route && state.route?.points?.length > 1) {
    const pts = state.route.points
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.28)'
    ctx.lineWidth = Math.max(9 / zoom, 10)
    ctx.beginPath()
    ctx.moveTo(pts[0][0], pts[0][1])
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1])
    ctx.stroke()
    ctx.strokeStyle = '#facc15'
    ctx.lineWidth = Math.max(4 / zoom, 4.5)
    ctx.stroke()
  }

  // Vehicles & AI Traffic
  for (const m of state.markers || []) {
    if (m.type === 'ai') {
      if (!filters.traffic) continue
      ctx.fillStyle = '#94a3b8'
      ctx.beginPath()
      ctx.arc(m.x, m.z, 2.8 / Math.max(0.45, Math.min(2.2, zoom)), 0, Math.PI * 2)
      ctx.fill()
    } else if (filters.vehicles) {
      const r = 4.8 / Math.max(0.45, Math.min(2.2, zoom))
      ctx.fillStyle = m.type === 'bike' ? '#10b981' : m.type === 'robotaxi' ? '#22d3ee' : m.type === 'shuttle' ? '#38bdf8' : '#f59e0b'
      ctx.strokeStyle = '#0f172a'
      ctx.lineWidth = 1.6 / Math.max(0.5, zoom)
      ctx.beginPath()
      ctx.arc(m.x, m.z, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  // Missions (! emerald markers)
  if (filters.missions) {
    const r = 7.5 / Math.max(0.45, Math.min(2.2, zoom))
    for (const ms of state.missions || []) {
      if (ms.done) continue
      ctx.fillStyle = '#10b981'
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.8 / Math.max(0.45, zoom)
      ctx.beginPath()
      ctx.arc(ms.target[0], ms.target[2], r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  // Landmarks (purple star circles matching SF Rush)
  if (filters.landmarks) {
    const r = 5.4 / Math.max(0.45, Math.min(2.2, zoom))
    for (const lm of state.landmarks || []) {
      if (!lm.target) continue
      ctx.fillStyle = '#7c3aed'
      ctx.strokeStyle = '#f5f3ff'
      ctx.lineWidth = 1.5 / Math.max(0.45, zoom)
      ctx.beginPath()
      ctx.arc(lm.target[0], lm.target[2], r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }

  // Active waypoint pin
  if (filters.route && state.waypoint) {
    const r = 6.5 / Math.max(0.45, Math.min(2.2, zoom))
    ctx.fillStyle = '#facc15'
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 2 / Math.max(0.45, zoom)
    ctx.beginPath()
    ctx.arc(state.waypoint.x, state.waypoint.z, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }

  ctx.restore()
}

export function renderCircularRadar(ctx, size, state) {
  const half = size / 2
  const zoom = state.vehicle ? 0.92 : 1.55
  const rot = state.yaw
  ctx.save()
  ctx.clearRect(0, 0, size, size)
  ctx.beginPath()
  ctx.arc(half, half, half - 2, 0, Math.PI * 2)
  ctx.clip()
  drawVectorWorld(ctx, size, size, state.player.x, state.player.z, zoom, rot, state, {
    route: true, landmarks: true, missions: true, vehicles: true, traffic: Boolean(state.trafficEnabled),
  })
  // Edge dot for waypoint when outside radar radius
  if (state.waypoint) {
    const dx = state.waypoint.x - state.player.x, dz = state.waypoint.z - state.player.z
    const c = Math.cos(rot), s = Math.sin(rot)
    const rx = dx * c - dz * s
    const ry = dx * s + dz * c
    const dist = Math.hypot(rx, ry)
    const maxR = half - 14
    const rr = Math.min(maxR, dist * zoom)
    const wx = half + (rx / Math.max(1e-4, dist)) * rr
    const wy = half + (ry / Math.max(1e-4, dist)) * rr
    ctx.fillStyle = '#facc15'
    ctx.strokeStyle = '#090f16'
    ctx.lineWidth = 3
    ctx.beginPath(); ctx.arc(wx, wy, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  }
  // North indicator pill rotating around rim
  const nAngle = northAzimuth + rot - Math.PI / 2
  const nx = half + Math.cos(nAngle) * (half - 14)
  const ny = half + Math.sin(nAngle) * (half - 14)
  ctx.fillStyle = '#0f172ae8'
  ctx.strokeStyle = '#ffffff44'
  ctx.lineWidth = 1.5
  ctx.beginPath(); ctx.arc(nx, ny, 9.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
  ctx.fillStyle = '#f8fafc'
  ctx.font = 'bold 10px system-ui, sans-serif'
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  ctx.fillText('N', nx, ny + 0.5)

  // Player crisp white chevron arrow
  ctx.translate(half, half)
  ctx.fillStyle = '#ffffff'
  ctx.strokeStyle = '#090f16'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(0, -10); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

export function createWalkMap({ host, getState, onSetWaypoint, onTeleport, onToggle }) {
  const el = document.createElement('section')
  el.id = 'walkFullMap'
  el.hidden = true
  el.setAttribute('aria-label', '全屏校园地图')
  el.innerHTML = `<div class="wm-head">
      <div class="wm-title"><strong>OPENZGCA</strong><span data-zone>北京中关村学院</span></div>
      <div class="wm-meta"><span data-clock>14:20</span><span class="wm-score" data-score>★ 0</span><button type="button" class="wm-close" aria-label="关闭地图"></button></div>
    </div>
    <canvas></canvas>
    <div class="wm-legend"><div class="wm-legend-head"><strong>图例</strong><small>点击显示或隐藏</small></div><div data-leg></div></div>
    <div class="wm-callout" hidden><h3></h3><p></p><div class="wm-callout-btns"><button type="button" class="alt" data-nav></button><button type="button" data-tp></button></div></div>
    <div class="wm-zoom"><button type="button" data-zin title="放大">+</button><button type="button" data-zout title="缩小">−</button><button type="button" data-ctr title="定位到我 (C)"></button></div>
    <div class="wm-bar"><span><kbd>拖拽</kbd>平移</span><span><kbd>滚轮</kbd>缩放</span><span><kbd>左键</kbd>选点导航/传送</span><span><kbd>双击</kbd>直接传送</span><span><kbd>C</kbd>定位</span><span><kbd>Esc</kbd>关闭</span></div>`
  host.after(el)

  const canvas = el.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  const zoneEl = el.querySelector('[data-zone]')
  const clockEl = el.querySelector('[data-clock]')
  const scoreEl = el.querySelector('[data-score]')
  const legBox = el.querySelector('[data-leg]')
  const callout = el.querySelector('.wm-callout')
  const callTitle = callout.querySelector('h3')
  const callDesc = callout.querySelector('p')
  const navBtn = callout.querySelector('[data-nav]')
  const tpBtn = callout.querySelector('[data-tp]')

  el.querySelector('.wm-close').append(createElement(X))
  el.querySelector('[data-ctr]').append(createElement(Crosshair))
  navBtn.append(createElement(Navigation), document.createTextNode(' GPS 导航'))
  tpBtn.append(createElement(Zap), document.createTextNode(' 一键传送'))

  let open = false
  let cx = 20, cz = -20, zoom = 1.05
  let drag = null
  let selected = null
  const filters = { route: true, missions: true, landmarks: true, vehicles: true, traffic: true }

  function renderLegend(st) {
    const rows = [
      ['route', '导航路径', '#facc15', st.waypoint ? 1 : 0],
      ['missions', '探索任务', '#10b981', (st.missions || []).filter(m => !m.done).length],
      ['landmarks', '校园地标', '#7c3aed', (st.landmarks || []).length],
      ['vehicles', '可驾驶载具', '#22d3ee', (st.markers || []).filter(m => m.type !== 'ai').length],
      ['traffic', 'AI 车流', '#94a3b8', (st.markers || []).filter(m => m.type === 'ai').length],
    ]
    legBox.replaceChildren()
    for (const [key, label, color, cnt] of rows) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `wm-leg-row ${filters[key] ? '' : 'off'}`
      b.innerHTML = `<i class="wm-leg-dot" style="background:${color}"></i><span>${label}</span><b class="wm-leg-cnt">${cnt}</b>`
      b.onclick = () => { filters[key] = !filters[key]; renderLegend(getState()); draw() }
      legBox.append(b)
    }
  }

  function drawCustomReticle(ctx, sx, sy) {
    ctx.save()
    ctx.strokeStyle = '#22d3ee'
    ctx.lineWidth = 2.2
    ctx.beginPath(); ctx.arc(sx, sy, 12, 0, Math.PI * 2); ctx.stroke()
    ctx.beginPath(); ctx.arc(sx, sy, 4, 0, Math.PI * 2); ctx.fillStyle = '#facc15'; ctx.fill()
    ctx.beginPath()
    ctx.moveTo(sx - 18, sy); ctx.lineTo(sx - 8, sy)
    ctx.moveTo(sx + 8, sy); ctx.lineTo(sx + 18, sy)
    ctx.moveTo(sx, sy - 18); ctx.lineTo(sx, sy - 8)
    ctx.moveTo(sx, sy + 8); ctx.lineTo(sx, sy + 18)
    ctx.stroke()
    ctx.restore()
  }

  function draw() {
    if (!open) return
    const rect = el.getBoundingClientRect()
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const cw = Math.max(1, Math.round(rect.width * dpr))
    const ch = Math.max(1, Math.round(rect.height * dpr))
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch }
    const st = getState()
    zoneEl.textContent = st.near || '北京中关村学院'
    clockEl.textContent = st.clock || '14:20'
    scoreEl.textContent = `★ ${st.score || 0}`

    drawVectorWorld(ctx, cw, ch, cx, cz, zoom * dpr, 0, st, filters)

    // Street names & Landmark labels in crisp screen space with AABB collision de-overlap
    ctx.save()
    ctx.scale(dpr, dpr)
    const toCss = (x, z) => mapWorldToScreen(x, z, rect.width, rect.height, cx, cz, zoom)
    const placed = []
    const canPlace = (sx, sy, text, padX = 5, padY = 3, h = 14) => {
      const w = ctx.measureText(text).width + padX * 2
      const x0 = sx - w / 2, y0 = sy - h / 2 - padY, x1 = sx + w / 2, y1 = sy + h / 2 + padY
      if (x0 < 8 || x1 > rect.width - 8 || y0 < 52 || y1 > rect.height - 46) return false
      // Avoid top-right legend card when visible
      if (x1 > rect.width - 248 && y0 < 275) return false
      for (const [a, b, c, d] of placed) {
        if (!(x1 < a || x0 > c || y1 < b || y0 > d)) return false
      }
      placed.push([x0, y0, x1, y1])
      return true
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    // 1) Active GPS waypoint label (highest priority)
    if (filters.route && st.waypoint?.name) {
      ctx.font = '700 11.5px system-ui, "PingFang SC", sans-serif'
      const [wx, wy] = toCss(st.waypoint.x, st.waypoint.z)
      if (canPlace(wx, wy - 16, st.waypoint.name, 7, 4, 15)) {
        const tw = ctx.measureText(st.waypoint.name).width + 14
        ctx.fillStyle = '#facc15'
        ctx.beginPath()
        ctx.roundRect(wx - tw / 2, wy - 25, tw, 18, 9)
        ctx.fill()
        ctx.fillStyle = '#0f172a'
        ctx.fillText(st.waypoint.name, wx, wy - 15.5)
      }
    }

    // 2) Active mission labels
    if (filters.missions) {
      ctx.font = '700 11px system-ui, "PingFang SC", sans-serif'
      for (const ms of st.missions || []) {
        if (ms.done) continue
        const [sx, sy] = toCss(ms.target[0], ms.target[2])
        const ly = sy + 16
        if (!canPlace(sx, ly, ms.title, 4, 2, 13)) continue
        ctx.strokeStyle = 'rgba(9,15,22,0.95)'
        ctx.lineWidth = 3
        ctx.strokeText(ms.title, sx, ly)
        ctx.fillStyle = '#6ee7b7'
        ctx.fillText(ms.title, sx, ly)
      }
    }

    // 3) Landmarks (skip colliding duplicates at wide zoom)
    if (filters.landmarks && zoom >= 0.45) {
      ctx.font = '600 11px system-ui, "PingFang SC", sans-serif'
      for (const lm of st.landmarks || []) {
        const [sx, sy] = toCss(lm.target[0], lm.target[2])
        const ly = sy - 13
        if (!canPlace(sx, ly, lm.name, 4, 2, 13)) continue
        ctx.strokeStyle = 'rgba(9,15,22,0.95)'
        ctx.lineWidth = 3
        ctx.strokeText(lm.name, sx, ly)
        ctx.fillStyle = '#e9d5ff'
        ctx.fillText(lm.name, sx, ly)
      }
    }

    // 4) Street labels (lowest priority, clean de-overlapped)
    ctx.font = '600 10.5px system-ui, "PingFang SC", sans-serif'
    for (const [name, x, z] of STREET_LABELS) {
      const [sx, sy] = toCss(x, z)
      if (!canPlace(sx, sy, name, 4, 2, 12)) continue
      ctx.strokeStyle = 'rgba(9,15,22,0.92)'
      ctx.lineWidth = 3
      ctx.strokeText(name, sx, sy)
      ctx.fillStyle = '#94a3b8'
      ctx.fillText(name, sx, sy)
    }
    // Custom map-click reticle
    if (selected?.custom && selected.target) {
      const [rx, ry] = toCss(selected.target[0], selected.target[2])
      drawCustomReticle(ctx, rx, ry)
    }
    // Player chevron
    const [px, py] = toCss(st.player.x, st.player.z)
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(-st.yaw)
    ctx.fillStyle = 'rgba(250, 204, 21, 0.2)'
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 32, -Math.PI * 0.72, -Math.PI * 0.28); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#090f16'; ctx.lineWidth = 2.5
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(8, 8); ctx.lineTo(0, 4); ctx.lineTo(-8, 8); ctx.closePath()
    ctx.fill(); ctx.stroke()
    ctx.restore()
    ctx.restore()
  }

  function pickTarget(wx, wz) {
    const st = getState()
    const hitR = 16 / Math.max(0.45, zoom)
    for (const ms of st.missions || []) {
      if (!ms.done && Math.hypot(ms.target[0] - wx, ms.target[2] - wz) < hitR * 1.2) {
        return { kind: 'mission', title: ms.title, desc: ms.desc, target: ms.target, place: ms.place }
      }
    }
    for (const lm of st.landmarks || []) {
      if (lm.target && Math.hypot(lm.target[0] - wx, lm.target[2] - wz) < hitR) {
        const d = Math.round(Math.hypot(lm.target[0] - st.player.x, lm.target[2] - st.player.z))
        return { kind: 'landmark', title: lm.name, desc: `直线距离 ${d} m · 点击导航或传送`, target: lm.target, place: lm }
      }
    }
    return null
  }

  function nearestContextLabel(wx, wz, st) {
    let bestName = '', bestD = 90
    for (const lm of st.landmarks || []) {
      if (!lm.target) continue
      const d = Math.hypot(lm.target[0] - wx, lm.target[2] - wz)
      if (d < bestD) { bestD = d; bestName = lm.name }
    }
    for (const [name, x, z] of STREET_LABELS) {
      const d = Math.hypot(x - wx, z - wz)
      if (d < bestD) { bestD = d; bestName = name }
    }
    return bestName ? `地图选点 · 近${bestName}` : '地图选点'
  }

  function selectWorldPoint(wx, wz, autoTeleport = false) {
    const st = getState()
    const hitItem = pickTarget(wx, wz)
    const item = hitItem || (() => {
      const label = nearestContextLabel(wx, wz, st)
      const dist = Math.round(Math.hypot(wx - st.player.x, wz - st.player.z))
      return {
        kind: 'custom',
        custom: true,
        title: label,
        desc: `坐标 (${Math.round(wx)}, ${Math.round(wz)}) · 直线距离 ${dist} m`,
        target: [wx, 0, wz],
        place: { id: 'custom-map', name: label, target: [wx, 0, wz], customMapPoint: true },
      }
    })()
    showCallout(item)
    onSetWaypoint?.({ x: item.target[0], z: item.target[2], name: item.title })
    if (autoTeleport && item.place) {
      onTeleport?.(item.place)
      setOpen(false)
      return item
    }
    renderLegend(getState())
    draw()
    return item
  }

  function showCallout(item) {
    selected = item
    callout.hidden = !item
    if (!item) return
    callTitle.textContent = item.title
    callDesc.textContent = item.desc
    tpBtn.hidden = !item.place
  }

  navBtn.onclick = () => {
    if (!selected) return
    onSetWaypoint?.({ x: selected.target[0], z: selected.target[2], name: selected.title })
    renderLegend(getState())
    draw()
  }
  tpBtn.onclick = () => {
    if (!selected?.place) return
    onTeleport?.(selected.place)
    setOpen(false)
  }

  el.querySelector('.wm-close').onclick = () => setOpen(false)
  el.querySelector('[data-zin]').onclick = () => { zoom = Math.min(4.2, zoom * 1.35); draw() }
  el.querySelector('[data-zout]').onclick = () => { zoom = Math.max(0.24, zoom / 1.35); draw() }
  el.querySelector('[data-ctr]').onclick = () => { const p = getState().player; cx = p.x; cz = p.z; draw() }

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx, cz, moved: false }
  })
  canvas.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (Math.hypot(dx, dy) > 4) drag.moved = true
    cx = drag.cx - dx / zoom
    cz = drag.cz - dy / zoom
    draw()
  })
  canvas.addEventListener('pointerup', e => {
    if (!drag || drag.id !== e.pointerId) return
    const clicked = !drag.moved
    drag = null
    if (!clicked) return
    const rect = canvas.getBoundingClientRect()
    const [wx, wz] = mapScreenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, cx, cz, zoom)
    selectWorldPoint(wx, wz, Boolean(e.shiftKey))
  })
  canvas.addEventListener('dblclick', e => {
    const rect = canvas.getBoundingClientRect()
    const [wx, wz] = mapScreenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, cx, cz, zoom)
    selectWorldPoint(wx, wz, true)
  })
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    zoom = Math.max(0.24, Math.min(4.2, zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18)))
    draw()
  }, { passive: false })

  function setOpen(next) {
    open = Boolean(next)
    el.hidden = !open
    if (open) {
      const st = getState()
      cx = st.player.x; cz = st.player.z
      showCallout(null)
      renderLegend(st)
      requestAnimationFrame(draw)
    }
    onToggle?.(open)
  }

  return {
    get open() { return open },
    setOpen,
    toggle() { setOpen(!open) },
    centerOnPlayer() { const p = getState().player; cx = p.x; cz = p.z; draw() },
    zoomBy(f) { zoom = Math.max(0.24, Math.min(4.2, zoom * f)); draw() },
    selectPoint(wx, wz, autoTeleport = false) { return selectWorldPoint(wx, wz, autoTeleport) },
    getView() { const r = canvas.getBoundingClientRect(); return { cx, cz, zoom, width: r.width, height: r.height } },
    refresh() { if (open) { renderLegend(getState()); draw() } },
    dispose() { el.remove() },
  }
}
