const AXES = [
  { key: 'x', label: 'X', vec: [1, 0, 0], u: [0, 1, 0], w: [0, 0, 1], color: '#ef4444', ringColor: '#f87171', dim: '#ef444444' },
  { key: 'y', label: 'Y', vec: [0, 1, 0], u: [1, 0, 0], w: [0, 0, 1], color: '#22c55e', ringColor: '#4ade80', dim: '#22c55e44' },
  { key: 'z', label: 'Z', vec: [0, 0, 1], u: [1, 0, 0], w: [0, 1, 0], color: '#3b82f6', ringColor: '#60a5fa', dim: '#3b82f644' },
]

function rotateVecByQuat(v, q) {
  if (!q) return v
  const [vx, vy, vz] = v
  const { x: qx, y: qy, z: qz, w: qw } = q
  const ix = qw * vx + qy * vz - qz * vy
  const iy = qw * vy + qz * vx - qx * vz
  const iz = qw * vz + qx * vy - qy * vx
  const iw = -qx * vx - qy * vy - qz * vz
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ]
}

function invertQuat(q) {
  return q ? { x: -q.x, y: -q.y, z: -q.z, w: q.w } : { x: 0, y: 0, z: 0, w: 1 }
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1)
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq))
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
}

export function mountCalibrationGizmoHud({
  container = document.querySelector('main') || document.body,
  getMode,
  getSpace,
  getCompareMode = () => 'improved',
  onModeChange,
  onCompareModeChange = null,
  onDragStart,
  onDelta,
  onDragEnd,
}) {
  document.getElementById('calibrationGizmoHud')?.remove()
  const root = document.createElement('aside')
  root.id = 'calibrationGizmoHud'
  root.className = 'calibration-gizmo-hud'
  root.setAttribute('aria-label', '三轴移动与旋转控制球')
  root.innerHTML = `
    <div class="cgh-head">
      <strong>三轴移动 / 旋转</strong>
      <span class="cgh-readout" data-readout>拖轴移动 · 拖环旋转</span>
    </div>
    <div class="cgh-compare" role="group" aria-label="原始与改进对比">
      <button type="button" data-hud-compare="improved" aria-pressed="true">改进</button>
      <button type="button" data-hud-compare="original" aria-pressed="false">原始</button>
      <button type="button" data-hud-compare="overlay" aria-pressed="false">叠加</button>
    </div>
    <canvas class="cgh-canvas" width="176" height="176" aria-label="交互式三轴平移与旋转控制器"></canvas>
    <div class="cgh-modes" role="group" aria-label="三轴显示模式">
      <button type="button" data-hud-mode="both" aria-pressed="true">移动+旋转</button>
      <button type="button" data-hud-mode="translate" aria-pressed="false">仅平移</button>
      <button type="button" data-hud-mode="rotate" aria-pressed="false">仅旋转</button>
    </div>
    <small class="cgh-tip">按住 Shift 精调 · 与模型三轴同步</small>
  `
  container.appendChild(root)

  const canvas = root.querySelector('.cgh-canvas')
  const readout = root.querySelector('[data-readout]')
  const modeButtons = [...root.querySelectorAll('[data-hud-mode]')]
  const compareButtons = [...root.querySelectorAll('[data-hud-compare]')]
  const ctx = canvas.getContext('2d')
  const cssSize = 176
  const cx = cssSize / 2
  const cy = cssSize / 2
  const axisLen = 52
  const ringRadius = 60

  let cameraQuat = { x: 0, y: 0, z: 0, w: 1 }
  let previewQuat = null
  let cameraDistance = 30
  let hovered = null // { kind: 'translate' | 'rotate', axis: 'x'|'y'|'z' }
  let activeDrag = null // { kind, axis, lastX, lastY, total, axisView }
  let lastRenderKey = ''
  let hitGeometry = { arrows: [], rings: [] }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const target = Math.round(cssSize * dpr)
    if (canvas.width !== target || canvas.height !== target) {
      canvas.width = target
      canvas.height = target
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  function worldToView(vec) {
    const localVec = getSpace() === 'local' && previewQuat ? rotateVecByQuat(vec, previewQuat) : vec
    return rotateVecByQuat(localVec, invertQuat(cameraQuat))
  }

  function syncModeButtons() {
    const current = getMode()
    modeButtons.forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.hudMode === current))
    })
  }

  function syncCompareButtons() {
    const current = getCompareMode()
    compareButtons.forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.hudCompare === current))
    })
    root.classList.toggle('is-original', current === 'original')
  }

  function draw(force = false) {
    const mode = getMode()
    const space = getSpace()
    const renderKey = [
      cameraQuat.x.toFixed(4), cameraQuat.y.toFixed(4), cameraQuat.z.toFixed(4), cameraQuat.w.toFixed(4),
      previewQuat ? `${previewQuat.x.toFixed(4)},${previewQuat.y.toFixed(4)},${previewQuat.z.toFixed(4)},${previewQuat.w.toFixed(4)}` : '',
      mode || '', space,
      hovered ? `${hovered.kind}:${hovered.axis}` : '',
      activeDrag ? `${activeDrag.kind}:${activeDrag.axis}` : '',
    ].join('|')
    if (!force && renderKey === lastRenderKey) return
    lastRenderKey = renderKey

    resizeCanvas()
    ctx.clearRect(0, 0, cssSize, cssSize)

    // Subtle spherical backdrop
    const grad = ctx.createRadialGradient(cx - 16, cy - 18, 12, cx, cy, 78)
    grad.addColorStop(0, 'rgba(38, 72, 78, 0.42)')
    grad.addColorStop(1, 'rgba(10, 24, 27, 0.72)')
    ctx.beginPath()
    ctx.arc(cx, cy, 78, 0, Math.PI * 2)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = 1
    ctx.stroke()

    const showTranslate = mode === 'both' || mode === 'translate' || !mode
    const showRotate = mode === 'both' || mode === 'rotate' || !mode
    const ringAlphaScale = mode === 'translate' ? 0.25 : 1
    const arrowAlphaScale = mode === 'rotate' ? 0.35 : 1

    const arrows = []
    const rings = []

    for (const def of AXES) {
      const av = worldToView(def.vec)
      const uv = worldToView(def.u)
      const wv = worldToView(def.w)
      const ex = cx + av[0] * axisLen
      const ey = cy - av[1] * axisLen
      const nx = cx - av[0] * 14
      const ny = cy + av[1] * 14
      arrows.push({ def, av, ex, ey, nx, ny })

      const pts = []
      const segs = 40
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const vx = ca * uv[0] + sa * wv[0]
        const vy = ca * uv[1] + sa * wv[1]
        const vz = ca * uv[2] + sa * wv[2]
        pts.push({ x: cx + vx * ringRadius, y: cy - vy * ringRadius, z: vz })
      }
      rings.push({ def, av, pts })
    }
    hitGeometry = { arrows, rings }

    // 1. Back halves of rotation rings (z < 0)
    for (const { def, pts } of rings) {
      const active = (activeDrag?.kind === 'rotate' && activeDrag.axis === def.key) ||
        (!activeDrag && hovered?.kind === 'rotate' && hovered.axis === def.key)
      ctx.save()
      ctx.globalAlpha = (active ? 0.55 : 0.26) * ringAlphaScale
      ctx.strokeStyle = def.ringColor
      ctx.lineWidth = active ? 3 : 1.75
      ctx.beginPath()
      let drawing = false
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        if (p.z < 0) {
          if (!drawing) { ctx.moveTo(p.x, p.y); drawing = true }
          else ctx.lineTo(p.x, p.y)
        } else {
          drawing = false
        }
      }
      ctx.stroke()
      ctx.restore()
    }

    // 2. Depth-sorted translation arrows (back to front)
    const sortedArrows = arrows.slice().sort((a, b) => a.av[2] - b.av[2])
    for (const { def, av, ex, ey, nx, ny } of sortedArrows) {
      const active = (activeDrag?.kind === 'translate' && activeDrag.axis === def.key) ||
        (!activeDrag && hovered?.kind === 'translate' && hovered.axis === def.key)
      ctx.save()
      ctx.globalAlpha = (active ? 1 : 0.92) * arrowAlphaScale
      // Negative stub
      ctx.strokeStyle = def.dim
      ctx.lineWidth = 1.6
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(nx, ny)
      ctx.stroke()
      ctx.setLineDash([])

      // Positive shaft
      ctx.strokeStyle = active ? '#ffffff' : def.color
      ctx.lineWidth = active ? 4.4 : 3.2
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(ex, ey)
      ctx.stroke()

      // Arrowhead triangle if arrow has visible 2D projection
      const dx = ex - cx
      const dy = ey - cy
      const len = Math.hypot(dx, dy)
      if (len > 10) {
        const ux = dx / len
        const uy = dy / len
        const head = active ? 10 : 8
        const wing = active ? 5.2 : 4.2
        ctx.fillStyle = active ? '#ffffff' : def.color
        ctx.beginPath()
        ctx.moveTo(ex + ux * 3, ey + uy * 3)
        ctx.lineTo(ex - ux * head - uy * wing, ey - uy * head + ux * wing)
        ctx.lineTo(ex - ux * head + uy * wing, ey - uy * head - ux * wing)
        ctx.closePath()
        ctx.fill()
      }

      // Axis badge
      const bx = cx + av[0] * (axisLen + 14)
      const by = cy - av[1] * (axisLen + 14)
      ctx.beginPath()
      ctx.arc(bx, by, active ? 10.5 : 9, 0, Math.PI * 2)
      ctx.fillStyle = def.color
      ctx.fill()
      if (active) {
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 1.8
        ctx.stroke()
      }
      ctx.fillStyle = '#ffffff'
      ctx.font = '700 10px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(def.label, bx, by + 0.5)
      ctx.restore()
    }

    // 3. Front halves of rotation rings (z >= 0) + grab bead
    for (const { def, pts } of rings) {
      const active = (activeDrag?.kind === 'rotate' && activeDrag.axis === def.key) ||
        (!activeDrag && hovered?.kind === 'rotate' && hovered.axis === def.key)
      ctx.save()
      ctx.globalAlpha = (active ? 1 : 0.9) * ringAlphaScale
      ctx.strokeStyle = active ? '#ffffff' : def.ringColor
      ctx.lineWidth = active ? 4 : 2.5
      ctx.lineCap = 'round'
      ctx.beginPath()
      let drawing = false
      let frontMost = null
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]
        if (p.z >= -0.02) {
          if (!frontMost || p.z > frontMost.z) frontMost = p
          if (!drawing) { ctx.moveTo(p.x, p.y); drawing = true }
          else ctx.lineTo(p.x, p.y)
        } else {
          drawing = false
        }
      }
      ctx.stroke()
      if (frontMost && showRotate) {
        ctx.beginPath()
        ctx.arc(frontMost.x, frontMost.y, active ? 5.2 : 3.8, 0, Math.PI * 2)
        ctx.fillStyle = active ? '#ffffff' : def.color
        ctx.fill()
        ctx.strokeStyle = '#0f1f22'
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
      ctx.restore()
    }

    // Center dot
    ctx.beginPath()
    ctx.arc(cx, cy, 4, 0, Math.PI * 2)
    ctx.fillStyle = '#f8fafc'
    ctx.fill()

    // Ensure variables aren't flagged unused
    void showTranslate
  }

  function hitTest(x, y) {
    const mode = getMode()
    const allowTranslate = mode !== 'rotate'
    const allowRotate = mode !== 'translate'

    // Prefer translation arrows / axis badges first when enabled
    let bestArrow = null
    if (allowTranslate) {
      for (const item of hitGeometry.arrows) {
        const bx = cx + item.av[0] * (axisLen + 14)
        const by = cy - item.av[1] * (axisLen + 14)
        const dBadge = Math.hypot(x - bx, y - by)
        const dSeg = distToSegment(x, y, cx, cy, item.ex, item.ey)
        const d = Math.min(dBadge - 2, dSeg)
        if (d <= 11 && (!bestArrow || d < bestArrow.d || (Math.abs(d - bestArrow.d) < 2 && item.av[2] > bestArrow.item.av[2]))) {
          bestArrow = { d, item }
        }
      }
    }
    if (bestArrow) {
      return { kind: 'translate', axis: bestArrow.item.def.key, axisView: bestArrow.item.av }
    }

    // Check rotation rings
    let bestRing = null
    if (allowRotate) {
      for (const item of hitGeometry.rings) {
        for (let i = 1; i < item.pts.length; i++) {
          const a = item.pts[i - 1]
          const b = item.pts[i]
          if (a.z < -0.25 && b.z < -0.25) continue
          const d = distToSegment(x, y, a.x, a.y, b.x, b.y)
          if (d <= 9.5 && (!bestRing || d < bestRing.d)) {
            bestRing = { d, item }
          }
        }
      }
    }
    if (bestRing) {
      return { kind: 'rotate', axis: bestRing.item.def.key, axisView: bestRing.item.av }
    }
    return null
  }

  function canvasCoords(event) {
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * cssSize,
      y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * cssSize,
    }
  }

  function updateIdleReadout() {
    if (activeDrag) return
    if (getCompareMode() === 'original') {
      readout.textContent = '原始场景 · 切回「改进」可调整'
      canvas.style.cursor = 'not-allowed'
      return
    }
    if (!hovered) {
      readout.textContent = '拖轴移动 · 拖环旋转'
      canvas.style.cursor = 'default'
      return
    }
    const label = hovered.axis.toUpperCase()
    readout.textContent = hovered.kind === 'translate' ? `拖动沿 ${label} 轴移动` : `拖动绕 ${label} 轴旋转`
    canvas.style.cursor = 'grab'
  }

  canvas.addEventListener('pointermove', event => {
    if (getCompareMode() === 'original' && !activeDrag) return
    const pt = canvasCoords(event)
    if (activeDrag) {
      const dx = pt.x - activeDrag.lastX
      const dy = pt.y - activeDrag.lastY
      activeDrag.lastX = pt.x
      activeDrag.lastY = pt.y
      const fine = event.shiftKey ? 0.2 : 1
      let delta = 0
      if (activeDrag.kind === 'translate') {
        let ax = activeDrag.axisView[0]
        let ay = -activeDrag.axisView[1]
        const len = Math.hypot(ax, ay)
        if (len < 0.14) {
          ax = activeDrag.axis === 'y' ? 0 : 1
          ay = activeDrag.axis === 'y' ? -1 : 0
        } else {
          ax /= len
          ay /= len
        }
        const projected = dx * ax + dy * ay
        const speed = Math.max(0.015, Math.min(0.45, cameraDistance * 0.0028))
        delta = projected * speed * fine
      } else {
        const av = activeDrag.axisView
        if (Math.abs(av[2]) >= 0.2) {
          const rx = pt.x - cx
          const ry = pt.y - cy
          const r2 = Math.max(220, rx * rx + ry * ry)
          const rad = (rx * dy - ry * dx) / r2
          const sign = av[2] >= 0 ? -1 : 1
          delta = (rad * 180 / Math.PI) * 0.72 * sign * fine
        } else {
          // Edge-on ring: project drag perpendicular to axis screen direction
          let tx = av[1]
          let ty = av[0]
          const len = Math.hypot(tx, ty)
          if (len > 0.05) { tx /= len; ty /= len }
          else { tx = 1; ty = 0 }
          delta = (dx * tx + dy * ty) * 0.38 * fine
        }
      }
      if (Math.abs(delta) > 1e-6) {
        activeDrag.total += delta
        const label = activeDrag.axis.toUpperCase()
        readout.textContent = activeDrag.kind === 'translate'
          ? `${label} 轴 ${activeDrag.total >= 0 ? '+' : ''}${activeDrag.total.toFixed(2)} m`
          : `绕 ${label} 轴 ${activeDrag.total >= 0 ? '+' : ''}${activeDrag.total.toFixed(1)}°`
        onDelta?.({ kind: activeDrag.kind, axis: activeDrag.axis, delta, space: getSpace() })
      }
      return
    }
    const hit = hitTest(pt.x, pt.y)
    const changed = hit?.kind !== hovered?.kind || hit?.axis !== hovered?.axis
    hovered = hit
    updateIdleReadout()
    if (changed) draw(true)
  })

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || getCompareMode() === 'original') return
    const pt = canvasCoords(event)
    const hit = hitTest(pt.x, pt.y)
    if (!hit) return
    event.preventDefault()
    event.stopPropagation()
    canvas.setPointerCapture(event.pointerId)
    activeDrag = {
      kind: hit.kind,
      axis: hit.axis,
      axisView: hit.axisView,
      lastX: pt.x,
      lastY: pt.y,
      total: 0,
    }
    canvas.style.cursor = 'grabbing'
    onDragStart?.(hit.kind, hit.axis)
    draw(true)
  })

  function endDrag(event) {
    if (!activeDrag) return
    const ended = activeDrag
    activeDrag = null
    if (event?.pointerId != null && canvas.hasPointerCapture?.(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
    onDragEnd?.(ended.kind, ended.axis)
    updateIdleReadout()
    draw(true)
  }

  canvas.addEventListener('pointerup', endDrag)
  canvas.addEventListener('pointercancel', endDrag)
  canvas.addEventListener('pointerleave', () => {
    if (!activeDrag && hovered) {
      hovered = null
      updateIdleReadout()
      draw(true)
    }
  })

  modeButtons.forEach(btn => {
    btn.onclick = () => {
      onModeChange?.(btn.dataset.hudMode)
      syncModeButtons()
      draw(true)
    }
  })

  compareButtons.forEach(btn => {
    btn.onclick = () => {
      onCompareModeChange?.(btn.dataset.hudCompare)
      syncCompareButtons()
      updateIdleReadout()
      draw(true)
    }
  })

  syncModeButtons()
  syncCompareButtons()
  updateIdleReadout()
  draw(true)

  return {
    el: root,
    updateCamera({ cameraQuaternion, previewQuaternion, cameraDistance: dist }) {
      if (cameraQuaternion) cameraQuat = { x: cameraQuaternion.x, y: cameraQuaternion.y, z: cameraQuaternion.z, w: cameraQuaternion.w }
      previewQuat = previewQuaternion ? { x: previewQuaternion.x, y: previewQuaternion.y, z: previewQuaternion.z, w: previewQuaternion.w } : null
      if (Number.isFinite(dist) && dist > 0) cameraDistance = dist
      syncModeButtons()
      syncCompareButtons()
      draw(false)
    },
    sync() {
      syncModeButtons()
      syncCompareButtons()
      updateIdleReadout()
      draw(true)
    },
    destroy() {
      if (activeDrag) endDrag()
      root.remove()
    },
  }
}
