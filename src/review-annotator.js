import { createElement, Download, Trash2, Type, Undo2, X } from 'lucide'

function ensureStyles() {
  if (document.getElementById('ozAnnotatorStyles')) return
  const style = document.createElement('style')
  style.id = 'ozAnnotatorStyles'
  style.textContent = `
    #ozAnnotatorDialog{width:min(960px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;border:1px solid #cad8d5;border-radius:10px;background:#f7faf9;color:#1b2c2a;overflow:hidden}
    #ozAnnotatorDialog::backdrop{background:#0e1c1a99}
    .oz-ann-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid #dce6e3;background:#fff}
    .oz-ann-head h3{margin:0;font-size:15px}
    .oz-ann-tools{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:9px 14px;border-bottom:1px solid #dce6e3;background:#f1f6f4}
    .oz-ann-tools button[aria-pressed="true"]{background:#087b67;border-color:#087b67;color:#fff}
    .oz-ann-stage{position:relative;display:grid;place-items:center;padding:10px;background:#1e2625;max-height:60vh;overflow:auto}
    .oz-ann-stage canvas{max-width:100%;height:auto;cursor:crosshair;border-radius:4px;background:#111}
    .oz-ann-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:#fff;border-top:1px solid #dce6e3}
    .oz-ann-foot small{color:#5a6e6b;line-height:1.45}
  `
  document.head.append(style)
}

export async function openReviewAnnotator({
  imageUrl,
  title = '标注修改位置',
  modelVersion = null,
  viewId = '',
  camera = null,
  onSaveNote = null,
}) {
  ensureStyles()
  const existing = document.getElementById('ozAnnotatorDialog')
  if (existing) existing.remove()

  const dialog = document.createElement('dialog')
  dialog.id = 'ozAnnotatorDialog'
  dialog.innerHTML = `
    <div class="oz-ann-head">
      <h3>${title}</h3>
      <button type="button" class="secondary" data-ann="close" aria-label="关闭标注窗口"></button>
    </div>
    <div class="oz-ann-tools" role="toolbar" aria-label="标注工具">
      <button type="button" class="secondary" data-tool="arrow" aria-pressed="true">箭头</button>
      <button type="button" class="secondary" data-tool="polyline" aria-pressed="false">折线</button>
      <button type="button" class="secondary" data-tool="polygon" aria-pressed="false">多边形</button>
      <button type="button" class="secondary" data-tool="text" aria-pressed="false">文字批注</button>
      <button type="button" class="secondary" data-ann="finish" hidden>结束绘制</button>
      <button type="button" class="secondary" data-ann="undo">撤销</button>
      <button type="button" class="secondary" data-ann="clear">清空</button>
    </div>
    <div class="oz-ann-stage"><canvas id="ozAnnCanvas" width="800" height="450"></canvas></div>
    <div class="oz-ann-foot">
      <small>二维标注仅绑定原图像素坐标与当前版本，三维深度须经多视角复核确认，不直接等同精确 3D 轮廓。</small>
      <div class="row">
        <button type="button" class="secondary" data-ann="download">导出 annotations.json</button>
        ${onSaveNote ? '<button type="button" class="primary" data-ann="apply">写入审核意见</button>' : ''}
      </div>
    </div>`
  dialog.querySelector('[data-ann="close"]').append(createElement(X))
  dialog.querySelector('[data-ann="undo"]').prepend(createElement(Undo2))
  dialog.querySelector('[data-ann="clear"]').prepend(createElement(Trash2))
  dialog.querySelector('[data-tool="text"]').prepend(createElement(Type))
  dialog.querySelector('[data-ann="download"]').prepend(createElement(Download))
  document.body.append(dialog)
  dialog.showModal()

  const canvas = dialog.querySelector('#ozAnnCanvas')
  const ctx = canvas.getContext('2d')
  const finishBtn = dialog.querySelector('[data-ann="finish"]')
  const shapes = []
  let tool = 'arrow'
  let draft = null
  let img = null
  let imgReady = false

  function payload() {
    return {
      schemaVersion: 1,
      imageUrl,
      ...(viewId ? { viewId } : {}),
      ...(modelVersion != null ? { modelVersion } : {}),
      ...(camera ? { camera } : {}),
      depthStatus: 'estimated_2d_only',
      canvasSize: [canvas.width, canvas.height],
      shapes: shapes.map(shape => ({ ...shape })),
      createdAt: new Date().toISOString(),
    }
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (imgReady && img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    else {
      ctx.fillStyle = '#202b2a'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#b9c8c5'
      ctx.font = '14px sans-serif'
      ctx.fillText('正在载入图像…', 20, 32)
    }
    const drawList = draft ? [...shapes, draft] : shapes
    for (const s of drawList) {
      ctx.save()
      ctx.strokeStyle = '#e53935'
      ctx.fillStyle = '#e53935'
      ctx.lineWidth = Math.max(2, Math.round(canvas.width / 320))
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      if (s.type === 'arrow' && s.points.length >= 2) {
        const [a, b] = s.points
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(b[0], b[1])
        ctx.stroke()
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
        const len = Math.max(12, canvas.width / 55)
        ctx.beginPath()
        ctx.moveTo(b[0], b[1])
        ctx.lineTo(b[0] - len * Math.cos(angle - 0.45), b[1] - len * Math.sin(angle - 0.45))
        ctx.lineTo(b[0] - len * Math.cos(angle + 0.45), b[1] - len * Math.sin(angle + 0.45))
        ctx.closePath()
        ctx.fill()
      } else if ((s.type === 'polyline' || s.type === 'polygon') && s.points.length) {
        ctx.beginPath()
        s.points.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y) })
        if (s.type === 'polygon' && s.points.length >= 3) {
          ctx.closePath()
          ctx.fillStyle = 'rgba(229,57,53,0.16)'
          ctx.fill()
        }
        ctx.stroke()
      } else if (s.type === 'text' && s.points.length && s.label) {
        const [x, y] = s.points[0]
        const fontSize = Math.max(14, Math.round(canvas.width / 48))
        ctx.font = `bold ${fontSize}px sans-serif`
        const w = ctx.measureText(s.label).width + 12
        ctx.fillStyle = 'rgba(20,24,24,0.82)'
        ctx.fillRect(x - 4, y - fontSize - 2, w, fontSize + 10)
        ctx.fillStyle = '#fff'
        ctx.fillText(s.label, x + 2, y)
      }
      ctx.restore()
    }
  }

  function pointerPos(event) {
    const rect = canvas.getBoundingClientRect()
    return [
      Math.round((event.clientX - rect.left) * (canvas.width / rect.width)),
      Math.round((event.clientY - rect.top) * (canvas.height / rect.height)),
    ]
  }

  function commitDraft() {
    if (!draft) return
    if ((draft.type === 'polyline' && draft.points.length >= 2) ||
        (draft.type === 'polygon' && draft.points.length >= 3) ||
        (draft.type === 'arrow' && draft.points.length >= 2)) {
      shapes.push(draft)
    }
    draft = null
    finishBtn.hidden = true
    redraw()
  }

  dialog.querySelectorAll('[data-tool]').forEach(btn => {
    btn.onclick = () => {
      commitDraft()
      tool = btn.dataset.tool
      dialog.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)))
    }
  })

  canvas.addEventListener('pointerdown', event => {
    const pos = pointerPos(event)
    if (tool === 'text') {
      const label = prompt('输入文字批注（不含个人隐私）')?.trim()
      if (label) {
        shapes.push({ type: 'text', points: [pos], label: label.slice(0, 120) })
        redraw()
      }
      return
    }
    if (tool === 'arrow') {
      draft = { type: 'arrow', points: [pos, pos] }
      redraw()
      return
    }
    if (!draft || draft.type !== tool) {
      draft = { type: tool, points: [pos] }
      finishBtn.hidden = false
    } else {
      draft.points.push(pos)
    }
    redraw()
  })

  canvas.addEventListener('pointermove', event => {
    if (tool === 'arrow' && draft?.type === 'arrow') {
      draft.points[1] = pointerPos(event)
      redraw()
    }
  })

  canvas.addEventListener('pointerup', event => {
    if (tool === 'arrow' && draft?.type === 'arrow') {
      draft.points[1] = pointerPos(event)
      commitDraft()
    }
  })

  finishBtn.onclick = commitDraft
  dialog.querySelector('[data-ann="undo"]').onclick = () => {
    if (draft) { draft = null; finishBtn.hidden = true }
    else shapes.pop()
    redraw()
  }
  dialog.querySelector('[data-ann="clear"]').onclick = () => {
    draft = null
    finishBtn.hidden = true
    shapes.length = 0
    redraw()
  }
  dialog.querySelector('[data-ann="close"]').onclick = () => dialog.close()
  dialog.querySelector('[data-ann="download"]').onclick = () => {
    commitDraft()
    const blob = new Blob([JSON.stringify(payload(), null, 2)], { type: 'application/json;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'annotations.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 20000)
  }
  const applyBtn = dialog.querySelector('[data-ann="apply"]')
  if (applyBtn) {
    applyBtn.onclick = () => {
      commitDraft()
      const data = payload()
      const labels = data.shapes.filter(s => s.label).map(s => s.label)
      const note = `[图像标注 ${data.shapes.length} 处${viewId ? ` · ${viewId}` : ''}${labels.length ? `：${labels.join('；')}` : ''}（二维像素坐标，深度待复核）]`
      onSaveNote(note, data)
      dialog.close()
    }
  }
  dialog.onclose = () => dialog.remove()

  img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    const scale = Math.min(1, 1280 / Math.max(1, img.naturalWidth))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    imgReady = true
    redraw()
  }
  img.onerror = () => {
    imgReady = false
    redraw()
  }
  img.src = imageUrl
  redraw()
}
