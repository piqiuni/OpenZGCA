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
  setup({ root, on, action, status, finish }) {
    const canvas = stage(root, '数字叠叠 2048 游戏画面')
    const engine = createMerge2048(canvas, ({ score, best, maxTile, streak, won, over }) => {
      if (over) finish(`得分 ${score} · 最高 ${best} · 达到 ${maxTile}`)
      else status(`得分 ${score} · 最高 ${best}${streak >= 2 ? ` · 连合 x${streak}` : ''}${won ? ' · 达成 2048!' : ''}`)
    })
    const pad = document.createElement('div')
    pad.className = 'play-dpad'
    pad.setAttribute('aria-label', '方向控制')
    for (const [dir, glyph, label] of [['UP', '↑', '上'], ['LEFT', '←', '左'], ['DOWN', '↓', '下'], ['RIGHT', '→', '右']]) {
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
    const undoBtn = document.createElement('button')
    undoBtn.type = 'button'
    undoBtn.className = 'secondary'
    undoBtn.textContent = '撤回 (3)'
    on(undoBtn, 'click', () => engine.undo())
    pad.append(undoBtn)
    root.append(pad)
    const origCb = ({ score, best, maxTile, streak, undosLeft, won, over }) => {
      undoBtn.textContent = `撤回 (${undosLeft})`
      undoBtn.disabled = undosLeft <= 0
      if (over) finish(`得分 ${score} · 最高 ${best} · 达到 ${maxTile}`)
      else status(`得分 ${score} · 最高 ${best}${streak >= 2 ? ` · 连合 x${streak}` : ''}${won ? ' · 达成 2048!' : ''}`)
    }
    engine.paint()
    action({
      KeyW: 'UP', KeyS: 'DOWN', KeyA: 'LEFT', KeyD: 'RIGHT',
      ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
      KeyZ: 'UNDO',
    }, dir => {
      if (dir === 'UNDO') engine.undo()
      else engine.move(dir)
      origCb(engine.getState())
    })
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
      if (Math.hypot(dx, dy) > 16) engine.move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'RIGHT' : 'LEFT') : (dy > 0 ? 'DOWN' : 'UP'))
    })
  },
}

const miner = {
  setup({ root, on, action, frame, status, finish }) {
    const canvas = stage(root, '星岩采集游戏画面')
    const bar = document.createElement('div')
    bar.className = 'play-dpad'
    bar.style.display = 'flex'
    bar.style.gap = '8px'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'primary play-fire-btn'
    button.textContent = '释放抓钩 (Space)'
    const bombBtn = document.createElement('button')
    bombBtn.type = 'button'
    bombBtn.className = 'secondary'
    bombBtn.textContent = '炸药清除 (E)'
    bar.append(button, bombBtn)
    root.append(bar)
    let previous
    const engine = createStarMiner(canvas, ({ score, level, target, tries, bombs, combo, active }) => {
      bombBtn.textContent = `炸药清除 (${bombs})`
      bombBtn.disabled = bombs <= 0
      const text = `第${level}关 · 得分 ${score}/${target} · 剩余 ${tries}${combo >= 2 ? ` · 连击x${combo}` : ''}`
      if (!active) finish(`第${level}关结束 · 得分 ${score}`)
      else if (text !== previous) status(text)
      previous = text
    })
    action({ Space: 'fire', KeyE: 'bomb' }, act => {
      if (act === 'fire') engine.fire()
      else engine.useBomb()
    })
    on(button, 'click', () => engine.fire())
    on(bombBtn, 'click', () => engine.useBomb())
    on(canvas, 'pointerdown', e => { if (!e.button) engine.fire() })
    frame(dt => engine.paint(Math.min(.035, dt)))
  },
}

export const arcadeGames = { 'merge-2048': merge, 'star-miner': miner }
