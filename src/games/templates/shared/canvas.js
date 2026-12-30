import { button, element, stage } from './ui.js'

export function canvasGame(ctx, label, play, render, update) {
  const view = stage(ctx, 'canvas')
  const canvas = element('canvas')
  canvas.width = 720
  canvas.height = 360
  canvas.setAttribute('aria-label', label)
  const draw = canvas.getContext('2d')
  const controls = element('div', 'zg-row')
  const start = button('开始', 'zg-start')
  controls.append(start)
  view.body.append(canvas, controls)
  view.heading.textContent = label
  let running = false
  function activate() {
    if (view.ended) return
    if (!running) {
      running = true
      start.textContent = play.label
    }
    play.trigger?.()
  }
  start.onclick = activate
  ctx.action({ Space: 'activate', ...play.keys }, id => {
    if (id === 'activate') activate()
    else if (!view.ended) play.move(id)
  })
  ctx.on(canvas, 'pointerdown', event => {
    if (event.button !== 0) return
    canvas.setPointerCapture(event.pointerId)
    play.pointer?.(pointerX(event))
    activate()
  })
  function pointerX(event) {
    const bounds = canvas.getBoundingClientRect()
    return (event.clientX - bounds.left) * canvas.width / bounds.width
  }
  if (play.pointer) {
    ctx.on(canvas, 'pointermove', event => {
      if (running && !view.ended && (event.pointerType === 'mouse' || event.buttons)) play.pointer(pointerX(event))
    })
  }
  render(draw, view)
  ctx.frame(dt => {
    if (!running || view.ended) return
    // Short substeps keep fast objects from crossing a hitbox between frames.
    let remaining = Math.min(dt, 0.1)
    let message = null
    while (remaining > 0 && !message) {
      const step = Math.min(remaining, 1 / 90)
      message = update(step)
      remaining -= step
    }
    render(draw, view)
    if (message) view.end(message)
  })
  return controls
}

export function skyline(draw, offset) {
  draw.fillStyle = '#d1eff0'
  draw.fillRect(0, 0, 720, 360)
  draw.fillStyle = '#ffcf67'
  draw.beginPath()
  draw.arc(585, 62, 28, 0, Math.PI * 2)
  draw.fill()
  const heights = [125, 96, 156, 72, 132, 116, 101, 155]
  for (let i = 0; i <= 8; i++) {
    const x = i * 104 - (offset % 104)
    const index = (Math.floor(offset / 104) + i) % heights.length
    const top = 250 - heights[index]
    draw.fillStyle = index % 2 ? '#92c4c1' : '#a8ccc2'
    draw.fillRect(x, top, 100, 250 - top)
    draw.fillStyle = '#edf6ea'
    for (let y = top + 9; y < 230; y += 18) {
      for (let j = 0; j < 5; j++) draw.fillRect(x + 8 + j * 18, y, 10, 9)
    }
  }
  draw.fillStyle = '#528870'
  draw.fillRect(0, 245, 720, 27)
  draw.fillStyle = '#d7795c'
  draw.fillRect(0, 272, 720, 88)
  draw.fillStyle = '#ffe8ce'
  for (const y of [272, 308, 348]) draw.fillRect(0, y, 720, 3)
}
