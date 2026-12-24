import * as T from 'three'
import { createElement, RotateCcw, X } from 'lucide'
import { createMerge2048, createStarMiner } from '../games/arcade-engines.js'

const directions = {
  KeyW: 'UP', KeyA: 'LEFT', KeyS: 'DOWN', KeyD: 'RIGHT',
  ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
}
const OVERLAY_SELECTOR = '#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],#printDialog[open]'
const occluded = () => typeof document === 'undefined' || document.hidden ||
  !!document.querySelector?.(OVERLAY_SELECTOR)

function renderIcons(root, icons) {
  for (const placeholder of root.querySelectorAll('i[data-lucide]')) {
    const name = placeholder.dataset.lucide.replace(/(^|-)([a-z])/g, (_, __, letter) => letter.toUpperCase())
    const icon = icons[name]
    if (icon) placeholder.replaceWith(createElement(icon))
  }
}

export function deskGames(scene, redraw, host, onChange) {
  const toolbar = document.createElement('div')
  toolbar.id = 'deskGames'
  toolbar.hidden = true
  toolbar.setAttribute('aria-label', '书桌电脑')
  toolbar.innerHTML = `<button data-game="merge">数字叠叠</button><button data-game="mine">星岩采集</button>
    <button title="重新开始" aria-label="重新开始" data-restart><i data-lucide="rotate-ccw"></i></button>
    <button title="退出电脑" aria-label="退出电脑" data-exit><i data-lucide="x"></i></button>`
  host.after(toolbar)
  renderIcons(toolbar, { RotateCcw, X })

  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 540
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  const screen = new T.Mesh(new T.PlaneGeometry(0.51, 0.282), new T.MeshBasicMaterial({ map: texture }))
  screen.position.set(2.36, 1.065, 0.178)
  screen.userData.action = 'computer'
  scene.add(screen)

  let mode = 'merge'
  let mergeEngine = null
  let mineEngine = null
  let frame = null
  let last = 0
  let touch = null

  function flush() {
    texture.needsUpdate = true
    redraw()
  }

  function paint(dt = 0) {
    if (mode === 'merge') mergeEngine?.paint()
    else mineEngine?.paint(dt)
    flush()
  }

  function cancelMine() {
    cancelAnimationFrame(frame)
    frame = null
  }

  function loop(now) {
    frame = null
    if (toolbar.hidden || mode !== 'mine' || occluded()) return
    paint(Math.min(0.035, (now - last) / 1000))
    last = now
    if (mineEngine?.getState().active) scheduleMine()
  }

  function scheduleMine() {
    if (frame || toolbar.hidden || mode !== 'mine' || occluded() || !mineEngine?.getState().active) return
    last = performance.now()
    frame = requestAnimationFrame(loop)
  }

  function select(id, restart = false) {
    cancelMine()
    mode = id
    for (const b of toolbar.querySelectorAll('[data-game]')) {
      b.setAttribute('aria-pressed', b.dataset.game === mode)
    }
    if (mode === 'merge') {
      if (!mergeEngine) mergeEngine = createMerge2048(canvas)
      else if (restart) mergeEngine.restart()
      else mergeEngine.paint()
    } else {
      if (!mineEngine) mineEngine = createStarMiner(canvas)
      else if (restart) mineEngine.restart()
      else mineEngine.paint(0)
    }
    flush()
    if (mode === 'mine') scheduleMine()
  }

  function play(dir) {
    if (mode === 'merge' && dir) {
      mergeEngine?.move(dir)
      flush()
    }
    if (mode === 'mine') mineEngine?.fire()
  }

  function keydown(e, key) {
    if (key === 'Escape' || key === 'KeyG' || key === 'KeyE') {
      e.stopPropagation()
      if (!e.repeat) close()
    } else if (directions[key] || key === 'Space') {
      e.preventDefault()
      if (!e.repeat) play(directions[key])
    }
  }

  function cancelTouch() {
    if (!touch) return
    if (host.hasPointerCapture?.(touch.id)) host.releasePointerCapture(touch.id)
    touch = null
  }

  host.addEventListener('pointerdown', e => {
    if (toolbar.hidden || e.button !== 0) return
    cancelTouch()
    touch = { x: e.clientX, y: e.clientY, id: e.pointerId }
    host.setPointerCapture(e.pointerId)
  })
  host.addEventListener('pointerup', e => {
    if (!touch || toolbar.hidden || e.pointerId !== touch.id) return
    const dx = e.clientX - touch.x
    const dy = e.clientY - touch.y
    if (host.hasPointerCapture?.(e.pointerId)) host.releasePointerCapture(e.pointerId)
    touch = null
    if (mode === 'mine') play()
    else if (Math.hypot(dx, dy) > 12) play(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'RIGHT' : 'LEFT') : (dy > 0 ? 'DOWN' : 'UP'))
  })
  host.addEventListener('pointercancel', e => {
    if (touch?.id === e.pointerId) cancelTouch()
  })

  function close() {
    if (toolbar.hidden) return
    cancelMine()
    toolbar.hidden = true
    cancelTouch()
    onChange()
  }

  for (const b of toolbar.querySelectorAll('[data-game]')) b.onclick = () => select(b.dataset.game)
  toolbar.querySelector('[data-restart]').onclick = () => select(mode, true)
  toolbar.querySelector('[data-exit]').onclick = close

  function syncMine() {
    if (occluded()) cancelMine()
    else if (!toolbar.hidden && mode === 'mine') scheduleMine()
  }

  document.addEventListener('visibilitychange', syncMine)
  document.addEventListener('openzgca-visibility', syncMine)

  return {
    screen,
    keydown,
    close,
    get active() { return !toolbar.hidden },
    open() { toolbar.hidden = false; select(mode); onChange() },
  }
}
