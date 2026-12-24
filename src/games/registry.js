const VALID_KINDS = new Set(['module', 'html'])
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/

export function validateGameManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') throw new TypeError('Game manifest must be an object')
  if (!ID_PATTERN.test(manifest.id || '')) throw new TypeError(`Invalid game id: ${manifest.id}`)
  if (typeof manifest.title !== 'string' || !manifest.title.trim()) throw new TypeError(`Game ${manifest.id} missing title`)
  if (typeof manifest.category !== 'string' || !manifest.category.trim()) throw new TypeError(`Game ${manifest.id} missing category`)
  if (typeof manifest.tagline !== 'string' || !manifest.tagline.trim()) throw new TypeError(`Game ${manifest.id} missing tagline`)
  if (typeof manifest.controls !== 'string' || !manifest.controls.trim()) throw new TypeError(`Game ${manifest.id} missing controls`)
  if (!VALID_KINDS.has(manifest.kind)) throw new TypeError(`Game ${manifest.id} has invalid kind: ${manifest.kind}`)
  if (manifest.kind === 'module' && typeof manifest.mount !== 'function') {
    throw new TypeError(`Module game ${manifest.id} must provide a mount(container, ctx) function`)
  }
  if (manifest.kind === 'html' && !['pairs', 'find'].includes(manifest.mode) && typeof manifest.htmlUrl !== 'string') {
    throw new TypeError(`HTML game ${manifest.id} must specify mode ('pairs' | 'find') or htmlUrl`)
  }
  return true
}

function mountCanvasWrapper(container, canvas, hintBar, controlsEl) {
  container.replaceChildren()
  const stage = document.createElement('div')
  stage.className = 'play-canvas-stage'
  canvas.width = 960
  canvas.height = 540
  canvas.className = 'play-canvas'
  stage.append(canvas)
  if (controlsEl) stage.append(controlsEl)
  if (hintBar) stage.append(hintBar)
  container.append(stage)
}

function mountMerge2048(container, ctx = {}) {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-label', '数字叠叠 2048 游戏画面')
  const pad = document.createElement('div')
  pad.className = 'play-dpad'
  pad.setAttribute('aria-label', '方向控制')
  const dirs = [['UP', '↑', '上'], ['LEFT', '←', '左'], ['DOWN', '↓', '下'], ['RIGHT', '→', '右']]
  let engine = null
  for (const [dir, glyph, label] of dirs) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'secondary'
    b.dataset.dir = dir
    b.textContent = glyph
    b.title = label
    b.setAttribute('aria-label', label)
    b.onclick = () => engine?.move(dir)
    pad.append(b)
  }
  mountCanvasWrapper(container, canvas, null, pad)

  let disposed = false
  let touch = null
  const keyMap = {
    KeyW: 'UP', ArrowUp: 'UP',
    KeyA: 'LEFT', ArrowLeft: 'LEFT',
    KeyS: 'DOWN', ArrowDown: 'DOWN',
    KeyD: 'RIGHT', ArrowRight: 'RIGHT',
  }
  const onKey = e => {
    const dir = keyMap[e.code]
    if (!dir) return
    e.preventDefault()
    if (!e.repeat) engine?.move(dir)
  }
  const onDown = e => {
    if (e.button !== 0) return
    touch = { x: e.clientX, y: e.clientY }
  }
  const onUp = e => {
    if (!touch) return
    const dx = e.clientX - touch.x
    const dy = e.clientY - touch.y
    touch = null
    if (Math.hypot(dx, dy) > 16) {
      engine?.move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'RIGHT' : 'LEFT') : (dy > 0 ? 'DOWN' : 'UP'))
    }
  }
  window.addEventListener('keydown', onKey)
  canvas.addEventListener('pointerdown', onDown)
  window.addEventListener('pointerup', onUp)

  import('./arcade-engines.js').then(({ createMerge2048 }) => {
    if (disposed) return
    engine = createMerge2048(canvas, state => {
      ctx.onStatus?.(`得分 ${state.score}${state.won ? ' · 达成 2048!' : state.over ? ' · 本局结束' : ''}`)
    })
  })

  return {
    restart: () => engine?.restart(),
    destroy() {
      disposed = true
      window.removeEventListener('keydown', onKey)
      canvas.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
    },
  }
}

function mountStarMiner(container, ctx = {}) {
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-label', '星岩采集游戏画面')
  const fireBtn = document.createElement('button')
  fireBtn.type = 'button'
  fireBtn.className = 'primary play-fire-btn'
  fireBtn.textContent = '释放抓钩（空格 / 点击画面）'
  let engine = null
  let raf = null
  let disposed = false
  let last = performance.now()
  fireBtn.onclick = () => engine?.fire()
  mountCanvasWrapper(container, canvas, null, fireBtn)

  const onKey = e => {
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) engine?.fire()
    }
  }
  const onPointer = e => {
    if (e.button !== 0) return
    engine?.fire()
  }
  const loop = now => {
    raf = null
    if (disposed) return
    if (engine) {
      const dt = Math.min(0.035, Math.max(0, (now - last) / 1000))
      engine.paint(dt)
    }
    last = now
    raf = requestAnimationFrame(loop)
  }
  window.addEventListener('keydown', onKey)
  canvas.addEventListener('pointerdown', onPointer)

  import('./arcade-engines.js').then(({ createStarMiner }) => {
    if (disposed) return
    engine = createStarMiner(canvas, state => {
      ctx.onStatus?.(`得分 ${state.score} · 剩余 ${state.tries} 次${state.active ? '' : ' · 本局结束'}`)
    })
    last = performance.now()
    raf = requestAnimationFrame(loop)
  })

  return {
    restart() {
      engine?.restart()
      last = performance.now()
    },
    destroy() {
      disposed = true
      if (raf !== null) cancelAnimationFrame(raf)
      raf = null
      window.removeEventListener('keydown', onKey)
      canvas.removeEventListener('pointerdown', onPointer)
    },
  }
}

export const games = [
  {
    id: 'merge-2048',
    title: '数字叠叠',
    category: '益智',
    kind: 'module',
    tagline: '复用宿舍书桌电脑同款 2048 核心，支持键盘与触控滑动。',
    controls: '方向键 / WASD / 滑动',
    source: '宿舍书桌电脑',
    accent: '#0b8a72',
    mount: mountMerge2048,
  },
  {
    id: 'star-miner',
    title: '星岩采集',
    category: '街机',
    kind: 'module',
    tagline: '复用宿舍书桌电脑同款抓钩采集，看准角度抓取晶石与矿岩。',
    controls: '空格 / 点击画面释放抓钩',
    source: '宿舍书桌电脑',
    accent: '#28648f',
    mount: mountStarMiner,
  },
  {
    id: 'campus-pairs',
    title: '校园翻牌',
    category: '校园地标',
    kind: 'html',
    mode: 'pairs',
    tagline: '用真实校园地标卡片进行记忆翻牌配对，可自定义地标与导出离线 HTML。',
    controls: '鼠标 / 触控翻牌配对',
    source: '内置地标模板',
    accent: '#8a5d1c',
  },
  {
    id: 'campus-find',
    title: '限时找图',
    category: '校园地标',
    kind: 'html',
    mode: 'find',
    tagline: '根据地标名称或自定义线索快速寻找对应照片，可导出单文件分享。',
    controls: '按提示限时点击对应地标',
    source: '内置地标模板',
    accent: '#8c3f49',
  },
]

for (const manifest of games) validateGameManifest(manifest)
