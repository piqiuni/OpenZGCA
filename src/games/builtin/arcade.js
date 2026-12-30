import { createMerge2048, createStarMiner } from '../arcade-engines.js'

function stage(root, label) {
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  canvas.className = 'play-canvas'
  canvas.setAttribute('aria-label', label)
  root.classList.add('play-canvas-stage')
  root.append(canvas)
  return canvas
}

const merge = {
  setup({root, on, action, status, finish}) {
    const canvas = stage(root, '数字叠叠 2048 游戏画面')
    const engine = createMerge2048(canvas, ({score, won, over}) => {
      if (over) finish(`得分 ${score} · 本局结束`)
      else status(`得分 ${score}${won ? ' · 达成 2048!' : ''}`)
    })
    const pad = document.createElement('div')
    pad.className = 'play-dpad'
    pad.setAttribute('aria-label', '方向控制')
    for (const [dir, glyph, label] of [['UP','↑','上'],['LEFT','←','左'],['DOWN','↓','下'],['RIGHT','→','右']]) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'secondary'
      b.dataset.dir = dir
      b.textContent = glyph
      b.title = label
      b.setAttribute('aria-label', label)
      on(b, 'click', () => engine.move(dir))
      pad.append(b)
    }
    root.append(pad)
    action({KeyW:'UP', KeyS:'DOWN', KeyA:'LEFT', KeyD:'RIGHT', ArrowUp:'UP', ArrowDown:'DOWN',
      ArrowLeft:'LEFT', ArrowRight:'RIGHT'}, dir => engine.move(dir))
    let touch
    on(canvas, 'pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return
      canvas.setPointerCapture(e.pointerId)
      touch = e
    })
    on(canvas, 'lostpointercapture', () => { touch = null })
    on(canvas, 'pointerup', e => {
      if (e.pointerId !== touch?.pointerId || root.inert) return
      const dx = e.clientX - touch.clientX, dy = e.clientY - touch.clientY
      touch = null
      if (Math.hypot(dx,dy) > 16) engine.move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'RIGHT' : 'LEFT') : (dy > 0 ? 'DOWN' : 'UP'))
    })
  },
}

const miner = {
  setup({root, on, action, frame, status, finish}) {
    const canvas = stage(root, '星岩采集游戏画面')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'primary play-fire-btn'
    button.textContent = '释放抓钩'
    root.append(button)
    let previous
    const engine = createStarMiner(canvas, ({score, tries, active}) => {
      const text = `得分 ${score} · 剩余 ${tries} 次`
      if (!active) finish(`${text} · 本局结束`)
      else if (text !== previous) status(text)
      previous = text
    })
    action({Space:'fire'}, () => engine.fire())
    on(button, 'click', () => engine.fire())
    on(canvas, 'pointerdown', e => { if (!e.button) engine.fire() })
    frame(dt => engine.paint(Math.min(.035, dt)))
  },
}

export const arcadeGames = { 'merge-2048': merge, 'star-miner': miner }
