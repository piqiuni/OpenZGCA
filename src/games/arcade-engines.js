import { createGame, Direction } from '2048-engine'

const tilePalette = [
  ['#1f3a4a', '#5f8396', ''],
  ['#d8f5ec', '#123a35', '新生'],
  ['#b7ebdc', '#113a36', '迎新'],
  ['#87dcf0', '#0e3244', '工位'],
  ['#64c4f5', '#0b2b44', '连廊'],
  ['#ffd984', '#4d3006', '实验'],
  ['#ffb85c', '#4a2204', '茶舍'],
  ['#ff8f6b', '#47150a', '论文'],
  ['#f47292', '#470b1f', '开源'],
  ['#c98cff', '#2e0d4d', '模型'],
  ['#9b94ff', '#1b144f', '算力'],
  ['#66f0c2', '#073528', '学院星'],
  ['#ffe766', '#422c00', '传奇'],
]

function makeTone() {
  let ctx = null
  const ensure = () => {
    if (typeof window === 'undefined') return null
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    if (!ctx) ctx = new AC()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    return ctx
  }
  return (freq, dur = 0.09, type = 'triangle', gain = 0.08, slideTo = null) => {
    const ac = ensure()
    if (!ac) return
    const now = ac.currentTime
    const osc = ac.createOscillator()
    const g = ac.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, now)
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + dur)
    g.gain.setValueAtTime(gain, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    osc.connect(g).connect(ac.destination)
    osc.start(now)
    osc.stop(now + dur + 0.01)
  }
}

function makePainter(canvas) {
  const ctx = canvas.getContext('2d')
  return {
    ctx,
    rect(x, y, w, h, r, color) {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, r)
      ctx.fill()
    },
    text(value, x, y, size, color = '#fff', align = 'center') {
      ctx.fillStyle = color
      ctx.font = `700 ${size}px "Segoe UI","PingFang SC",sans-serif`
      ctx.textAlign = align
      ctx.textBaseline = 'middle'
      ctx.fillText(String(value), x, y)
    },
  }
}

function readBest(key) {
  try { return Number(localStorage.getItem(key)) || 0 } catch { return 0 }
}
function writeBest(key, value) {
  try { localStorage.setItem(key, String(value)) } catch {}
}

export function createMerge2048(canvas, onChange = () => {}) {
  if (!canvas.width) canvas.width = 960
  if (!canvas.height) canvas.height = 540
  const { ctx, rect, text } = makePainter(canvas)
  const beep = makeTone()
  const BEST_KEY = 'openzgca.best.merge2048'

  let best = readBest(BEST_KEY)
  let grid = Array.from({ length: 4 }, () => [0, 0, 0, 0])
  let score = 0
  let won = false
  let moves = 0
  let streak = 0
  let maxTile = 2
  let undosLeft = 3
  let lastGain = 0
  let lastBoard = null
  let undoSnapshots = []
  let muted = false

  function spawnTile(b) {
    const empty = []
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (!b[r][c]) empty.push([r, c])
    if (!empty.length) return
    const [r, c] = empty[Math.floor(Math.random() * empty.length)]
    b[r][c] = Math.random() < 0.9 ? 2 : 4
  }

  function hasMoves(b) {
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const v = b[r][c]
        if (!v) return true
        if (r < 3 && b[r + 1][c] === v) return true
        if (c < 3 && b[r][c + 1] === v) return true
      }
    }
    return false
  }

  function slideLine(line) {
    const vals = line.filter(Boolean)
    const out = []
    let gain = 0
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === vals[i + 1]) {
        const merged = vals[i] * 2
        out.push(merged)
        gain += merged
        if (merged >= 2048) won = true
        i++
      } else {
        out.push(vals[i])
      }
    }
    while (out.length < 4) out.push(0)
    return { out, gain }
  }

  function initGrid() {
    grid = Array.from({ length: 4 }, () => [0, 0, 0, 0])
    spawnTile(grid)
    spawnTile(grid)
  }

  initGrid()

  function getState() {
    return {
      score, best, moves, streak, maxTile, undosLeft,
      won,
      over: !hasMoves(grid),
    }
  }

  function paint() {
    if (score > best) { best = score; writeBest(BEST_KEY, best) }
    let highest = 2
    for (const row of grid) for (const v of row) if (v > highest) highest = v
    maxTile = highest
    const playable = hasMoves(grid)

    const grad = ctx.createLinearGradient(0, 0, 960, 540)
    grad.addColorStop(0, '#0e2431')
    grad.addColorStop(1, '#183748')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, 960, 540)

    rect(28, 28, 368, 484, 22, '#0d1f2a')
    text('数字叠叠 · ZGCA', 212, 74, 34, '#8de6ca')
    text('合体校园里程碑 · 冲刺 2048', 212, 110, 16, '#84aebf')

    rect(50, 138, 152, 92, 14, '#153243')
    text('当前得分', 126, 164, 16, '#8ab3c4')
    text(score, 126, 200, 34, '#ffcf85')

    rect(218, 138, 156, 92, 14, '#153243')
    text('历史最高', 296, 164, 16, '#8ab3c4')
    text(best, 296, 200, 34, '#7bf0cd')

    const tier = Math.min(tilePalette.length - 1, Math.max(1, Math.round(Math.log2(maxTile))))
    const badge = tilePalette[tier]
    rect(50, 248, 324, 72, 14, '#132c3b')
    text(`最高等级: ${maxTile} · ${badge[2] || '突破'}`, 212, 274, 19, badge[0])
    text(`步数 ${moves}  ·  连合 x${streak}  ·  撤回 ${undosLeft}`, 212, 302, 15, '#9ec3d4')

    if (lastGain > 0) {
      rect(112, 336, 200, 40, 20, '#1e4a47')
      text(`+${lastGain}${streak >= 2 ? `  连击 x${streak}!` : ''}`, 212, 356, 18, '#7af5c6')
    } else {
      text(won ? '🎉 达成 2048！可继续挑战更高分' : playable ? '方向键 / WASD / 滑动合成 · Z 撤回' : '棋盘已满 · 本局结束', 212, 356, 15, won ? '#ffd984' : '#85a9b8')
    }

    text('2 新生 → 16 连廊 → 128 论文 → 2048 学院星', 212, 412, 14, '#6d94a6')
    rect(50, 438, 324, 52, 12, '#112735')
    const progress = Math.min(1, Math.log2(maxTile) / 11)
    rect(56, 444, Math.max(12, Math.round(312 * progress)), 40, 9, '#1f7c6c')
    text(`目标进度 ${Math.round(progress * 100)}%`, 212, 464, 16, '#e9fff8')

    rect(424, 18, 514, 504, 22, '#0d1e29')
    grid.forEach((row, i) => row.forEach((val, j) => {
      const x = 440 + j * 124
      const y = 30 + i * 124
      const idx = val ? Math.min(tilePalette.length - 1, Math.max(1, Math.round(Math.log2(val)))) : 0
      const [bg, fg, label] = tilePalette[idx]
      const grew = val && lastBoard && lastBoard[i]?.[j] !== val && val >= 4
      const pad = grew ? -2 : 0
      rect(x + pad, y + pad, 114 - pad * 2, 114 - pad * 2, 15, bg)
      if (val) {
        text(val, x + 57, y + (label ? 48 : 57), val > 999 ? 34 : 44, fg)
        if (label) text(label, x + 57, y + 88, 15, fg + 'cc')
      }
    }))

    if (!playable) {
      rect(448, 200, 466, 140, 20, '#0a1b26ee')
      text('本局结束', 681, 248, 40, '#ffcf85')
      text(`最终得分 ${score} · 最高方块 ${maxTile}`, 681, 298, 22, '#d8f5ec')
    }
    onChange(getState())
  }

  function move(dir) {
    if (!dir || !Direction[dir]) return false
    const snap = grid.map(r => r.slice())
    const next = grid.map(r => r.slice())
    let gain = 0
    for (let i = 0; i < 4; i++) {
      let line
      if (dir === 'LEFT') line = next[i]
      else if (dir === 'RIGHT') line = next[i].slice().reverse()
      else if (dir === 'UP') line = [next[0][i], next[1][i], next[2][i], next[3][i]]
      else line = [next[3][i], next[2][i], next[1][i], next[0][i]]
      const res = slideLine(line)
      gain += res.gain
      const vals = (dir === 'RIGHT' || dir === 'DOWN') ? res.out.reverse() : res.out
      if (dir === 'LEFT' || dir === 'RIGHT') next[i] = vals
      else for (let r = 0; r < 4; r++) next[r][i] = vals[r]
    }
    const changed = next.some((row, r) => row.some((v, c) => v !== snap[r][c]))
    if (!changed) {
      if (!muted) beep(150, 0.05, 'sine', 0.04)
      return false
    }
    undoSnapshots.push({ grid: snap, score, moves, won })
    if (undoSnapshots.length > 6) undoSnapshots.shift()
    grid = next
    spawnTile(grid)
    lastBoard = snap
    moves++
    score += gain
    lastGain = gain
    if (gain > 0) {
      streak++
      if (!muted) beep(320 + Math.min(700, Math.log2(Math.max(2, gain)) * 85), 0.11, 'triangle', 0.09, 440 + Math.min(800, gain * 2))
    } else {
      streak = 0
      if (!muted) beep(220, 0.04, 'sine', 0.03)
    }
    paint()
    return true
  }

  function undo() {
    if (undosLeft <= 0 || !undoSnapshots.length) return false
    const snap = undoSnapshots.pop()
    undosLeft--
    streak = 0
    lastGain = 0
    grid = snap.grid
    score = snap.score
    moves = snap.moves
    won = snap.won
    lastBoard = null
    if (!muted) beep(280, 0.09, 'sine', 0.06, 200)
    paint()
    return true
  }

  function restart() {
    score = 0
    won = false
    moves = 0
    streak = 0
    lastGain = 0
    lastBoard = null
    undosLeft = 3
    undoSnapshots = []
    initGrid()
    paint()
  }

  function setMuted(v) { muted = !!v }

  paint()
  return { paint, move, undo, restart, getState, setMuted }
}

export function createStarMiner(canvas, onChange = () => {}) {
  if (!canvas.width) canvas.width = 960
  if (!canvas.height) canvas.height = 540
  const { ctx, rect, text } = makePainter(canvas)
  const beep = makeTone()
  const BEST_KEY = 'openzgca.best.starminer'

  let best = readBest(BEST_KEY)
  let muted = false

  function generateItems(level) {
    const items = []
    const count = Math.min(20, 14 + level * 2)
    for (let i = 0; i < count; i++) {
      const col = i % 5
      const row = Math.floor(i / 5)
      const x = 95 + col * 190 + (Math.random() - 0.5) * 75
      const y = 185 + row * 92 + (Math.random() - 0.5) * 34
      const roll = Math.random()
      let kind = 'gold', r = 20 + Math.random() * 10, value = 75, pull = 390
      if (roll < 0.22) { kind = 'gem'; r = 15 + Math.random() * 5; value = 180 + level * 20; pull = 520 }
      else if (roll < 0.34) { kind = 'core'; r = 30 + Math.random() * 6; value = 320 + level * 30; pull = 240 }
      else if (roll < 0.46) { kind = 'mystery'; r = 21; value = 160; pull = 440 }
      else if (roll < 0.62 && level >= 1) { kind = 'hazard'; r = 22 + Math.random() * 6; value = -50; pull = 290 }
      items.push({
        x: Math.max(60, Math.min(900, x)),
        y: Math.max(175, Math.min(495, y)),
        r, kind, value, pull,
        phase: Math.random() * Math.PI * 2,
      })
    }
    return items
  }

  function freshState() {
    return {
      level: 1,
      target: 650,
      angle: 0,
      time: 0,
      length: 42,
      velocity: 0,
      score: 0,
      tries: 12,
      bombs: 2,
      combo: 0,
      boostTimer: 0,
      shake: 0,
      cargo: null,
      popups: [],
      particles: [],
      banner: '第 1 关 · 目标 650 分',
      bannerTimer: 2.2,
      items: generateItems(1),
    }
  }

  let mine = freshState()

  function spawnParticles(x, y, color, n = 12) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const sp = 50 + Math.random() * 170
      mine.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.55 + Math.random() * 0.3, color, size: 3 + Math.random() * 4 })
    }
  }

  function addPopup(x, y, label, color = '#ffe58f') {
    mine.popups.push({ x, y, label, color, life: 1.1 })
  }

  function getState() {
    return {
      score: mine.score,
      best,
      tries: mine.tries,
      level: mine.level,
      target: mine.target,
      bombs: mine.bombs,
      combo: mine.combo,
      active: mine.tries > 0,
    }
  }

  function advanceLevelIfReady() {
    const m = mine
    if (m.score >= m.target && (!m.items.some(i => i.kind !== 'hazard') || m.tries <= 0)) {
      m.level++
      m.target += 550 + m.level * 150
      m.tries = Math.max(m.tries, 10) + 2
      m.bombs = Math.min(4, m.bombs + 1)
      m.items = generateItems(m.level)
      m.banner = `🎉 进入第 ${m.level} 关 · 目标 ${m.target} 分`
      m.bannerTimer = 2.4
      if (!muted) beep(520, 0.25, 'triangle', 0.1, 880)
    }
  }

  function paint(dt = 0) {
    const m = mine
    m.time += dt
    if (m.boostTimer > 0) m.boostTimer = Math.max(0, m.boostTimer - dt)
    if (m.bannerTimer > 0) m.bannerTimer = Math.max(0, m.bannerTimer - dt)
    if (m.shake > 0) m.shake = Math.max(0, m.shake - dt * 2.5)

    const swingSpeed = 1.65 + Math.min(0.85, (m.level - 1) * 0.14)
    if (!m.velocity && m.tries) m.angle = Math.sin(m.time * swingSpeed) * 1.24
    const boostMul = m.boostTimer > 0 ? 1.55 : 1
    m.length += dt * m.velocity * (m.velocity < 0 && m.cargo ? boostMul : 1)
    const x = 480 + Math.sin(m.angle) * m.length
    const y = 74 + Math.cos(m.angle) * m.length

    if (m.velocity > 0) {
      const hitRad = m.boostTimer > 0 ? 18 : 11
      m.cargo = m.items.find(i => Math.hypot(i.x - x, i.y - y) < i.r + hitRad)
      if (m.cargo) {
        m.velocity = -m.cargo.pull
        spawnParticles(x, y, m.cargo.kind === 'gem' ? '#69f8dc' : m.cargo.kind === 'hazard' ? '#ff6454' : '#ffcf6e', 10)
        if (!muted) beep(m.cargo.kind === 'hazard' ? 140 : 420, 0.09, 'triangle', 0.08)
      } else if (x < 14 || x > 946 || y > 522) {
        m.velocity = -780
        m.combo = 0
        if (!muted) beep(190, 0.07, 'sine', 0.05, 130)
      }
    }

    if (m.cargo) Object.assign(m.cargo, { x, y })

    if (m.velocity < 0 && m.length <= 42) {
      if (m.cargo) {
        const c = m.cargo
        const idx = m.items.indexOf(c)
        if (idx >= 0) m.items.splice(idx, 1)
        m.cargo = null
        if (c.kind === 'hazard') {
          m.combo = 0
          m.score = Math.max(0, m.score + c.value)
          m.shake = 0.6
          addPopup(480, 110, `${c.value} 爆裂石!`, '#ff7a6b')
          spawnParticles(480, 82, '#ff6454', 18)
          if (!muted) beep(110, 0.2, 'sawtooth', 0.1, 55)
        } else {
          m.combo++
          const mul = m.combo >= 4 ? 2 : m.combo >= 2 ? 1.5 : 1
          let gain = Math.round(c.value * mul)
          let label = `+${gain}`
          if (c.kind === 'mystery') {
            const prize = Math.random()
            if (prize < 0.35) { m.tries += 3; label = '盲盒: +3 抓钩!' }
            else if (prize < 0.7) { m.boostTimer = 8; label = '盲盒: 磁力加速!' }
            else { gain = Math.round(280 * mul); label = `盲盒大奖 +${gain}!` }
          } else if (m.combo >= 2) {
            label += ` (连击x${mul})`
          }
          m.score += gain
          if (m.score > best) { best = m.score; writeBest(BEST_KEY, best) }
          addPopup(480, 110, label, c.kind === 'gem' ? '#69f8dc' : '#ffe58f')
          spawnParticles(480, 84, '#7af5c6', 14)
          if (!muted) beep(460 + Math.min(400, m.combo * 70), 0.14, 'triangle', 0.09, 680 + m.combo * 60)
        }
      }
      m.tries--
      m.velocity = 0
      m.length = 42
      advanceLevelIfReady()
      if (m.tries <= 0 && m.score >= m.target) advanceLevelIfReady()
    }

    // Update FX
    for (let i = m.particles.length - 1; i >= 0; i--) {
      const p = m.particles[i]
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.life -= dt
      if (p.life <= 0) m.particles.splice(i, 1)
    }
    for (let i = m.popups.length - 1; i >= 0; i--) {
      const p = m.popups[i]
      p.y -= 42 * dt; p.life -= dt
      if (p.life <= 0) m.popups.splice(i, 1)
    }

    // Render scene
    ctx.save()
    if (m.shake > 0) ctx.translate((Math.random() - 0.5) * 14 * m.shake, (Math.random() - 0.5) * 14 * m.shake)
    const sky = ctx.createLinearGradient(0, 0, 0, 540)
    sky.addColorStop(0, '#0f2033')
    sky.addColorStop(0.22, '#1a3249')
    sky.addColorStop(1, '#0d1926')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, 960, 540)

    // Layered star-cave strata
    for (let i = 0; i < 5; i++) {
      ctx.beginPath()
      ctx.moveTo(0, 540)
      for (let j = 0; j <= 16; j++) ctx.lineTo(j * 60, 145 + i * 92 + Math.sin(i * 1.3 + j * 2.8) * 32)
      ctx.lineTo(960, 540)
      ctx.fillStyle = ['#21384f', '#273f54', '#1f3348', '#18293b', '#122030'][i]
      ctx.fill()
    }

    // Subtle aim guide when idle
    if (!m.velocity && m.tries > 0) {
      ctx.save()
      ctx.setLineDash([7, 9])
      ctx.strokeStyle = m.boostTimer > 0 ? '#69f8dc66' : '#ffffff2c'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(480 + Math.sin(m.angle) * 440, 74 + Math.cos(m.angle) * 440)
      ctx.stroke()
      ctx.restore()
    }

    // Items
    for (const item of m.items) {
      ctx.save()
      ctx.translate(item.x, item.y)
      const pulse = 1 + Math.sin(m.time * 3 + item.phase) * 0.04
      ctx.scale(pulse, pulse)
      const r = item.r
      if (item.kind === 'gem') {
        ctx.rotate(Math.PI / 4)
        rect(-r, -r, r * 2, r * 2, 5, '#59f6d8')
        rect(-r * 0.55, -r * 0.55, r * 0.8, r * 0.35, 4, '#ffffffcc')
      } else if (item.kind === 'core') {
        rect(-r, -r, r * 2, r * 2, r * 0.5, '#ff9838')
        rect(-r * 0.65, -r * 0.65, r * 1.3, r * 1.3, r * 0.35, '#ffe07d')
        text('⚡', 0, 1, Math.round(r * 0.9), '#5e2300')
      } else if (item.kind === 'mystery') {
        rect(-r, -r, r * 2, r * 2, 8, '#a06bff')
        rect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6, 5, '#c69eff33')
        text('?', 0, 1, 24, '#ffffff')
      } else if (item.kind === 'hazard') {
        rect(-r, -r, r * 2, r * 2, r * 0.72, '#4e5866')
        rect(-r * 0.5, -r * 0.5, r, r, r * 0.4, '#ff5c4d')
        text('✕', 0, 1, 18, '#fff')
      } else {
        ctx.rotate(0.45)
        rect(-r, -r, r * 2, r * 2, r * 0.76, '#f7b94c')
        rect(-r * 0.6, -r * 0.64, r * 0.72, r * 0.3, 5, '#ffffffaa')
      }
      ctx.restore()
    }

    // Rope & claw
    ctx.strokeStyle = m.boostTimer > 0 ? '#6efce0' : '#e3f7ff'
    ctx.lineWidth = 4.5
    ctx.beginPath()
    ctx.moveTo(480, 74)
    ctx.lineTo(x, y)
    ctx.stroke()

    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-m.angle)
    rect(-17, -10, 34, 20, 7, m.boostTimer > 0 ? '#3ee6c5' : '#ff7b66')
    ctx.restore()

    // Winch rig
    rect(432, 42, 96, 38, 12, '#9bb7cc')
    rect(448, 50, 64, 14, 6, '#1f3649')

    // Particles & floating popups
    for (const p of m.particles) {
      ctx.globalAlpha = Math.max(0, p.life * 1.4)
      rect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size, 2, p.color)
    }
    ctx.globalAlpha = 1
    for (const p of m.popups) {
      ctx.globalAlpha = Math.min(1, p.life * 1.2)
      text(p.label, p.x, p.y, 24, p.color)
    }
    ctx.globalAlpha = 1

    // Top HUD bar
    rect(16, 12, 340, 56, 14, '#0c1c29cc')
    text(`得分 ${m.score} / 目标 ${m.target}`, 186, 32, 20, '#ffdf85')
    text(`第 ${m.level} 关 · 最高 ${best}${m.combo >= 2 ? ` · 连击x${m.combo}` : ''}`, 186, 55, 13, '#8de6ca')

    rect(604, 12, 340, 56, 14, '#0c1c29cc')
    text(`剩余抓钩 ${m.tries} · 炸药 ${m.bombs}`, 774, 32, 20, '#e6f5ff')
    text(m.boostTimer > 0 ? `⚡ 磁力加速 ${m.boostTimer.toFixed(1)}s` : '空格/点击抓钩 · E 炸毁重物/雷石', 774, 55, 13, m.boostTimer > 0 ? '#69f8dc' : '#8cb3c7')

    if (m.bannerTimer > 0) {
      ctx.globalAlpha = Math.min(1, m.bannerTimer)
      rect(270, 96, 420, 44, 22, '#0e2838ee')
      text(m.banner, 480, 118, 20, '#8de6ca')
      ctx.globalAlpha = 1
    }

    if (!m.tries) {
      rect(240, 194, 480, 152, 20, '#0b1e2cee')
      text(m.level > 1 ? `通关至第 ${m.level} 关!` : '采集结束', 480, 244, 38, '#ffcf85')
      text(`最终得分 ${m.score} · 历史最高 ${best}`, 480, 298, 22, '#d6f5ec')
    }
    ctx.restore()
    onChange(getState())
  }

  function fire() {
    if (mine.tries && !mine.velocity) {
      mine.velocity = 760
      if (!muted) beep(310, 0.08, 'sine', 0.06, 520)
      return true
    }
    return false
  }

  function useBomb() {
    const m = mine
    if (m.bombs <= 0 || !m.cargo) return false
    m.bombs--
    const idx = m.items.indexOf(m.cargo)
    if (idx >= 0) m.items.splice(idx, 1)
    spawnParticles(m.cargo.x, m.cargo.y, '#ff8e53', 24)
    addPopup(m.cargo.x, m.cargo.y - 12, '💥 爆破清除!', '#ffb067')
    m.cargo = null
    m.velocity = -860
    m.shake = 0.7
    if (!muted) beep(130, 0.22, 'sawtooth', 0.11, 45)
    return true
  }

  function restart() {
    mine = freshState()
    paint(0)
  }

  function setMuted(v) { muted = !!v }

  paint(0)
  return { paint, fire, useBomb, restart, getState, setMuted }
}
