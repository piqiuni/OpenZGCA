import { createGame, Direction } from '2048-engine'

const tileColors = ['#294453', '#80e4c4', '#82c7ef', '#ffc96e', '#fa936f', '#ee879c', '#b9acff']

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
    text(value, x, y, size, color = '#fff') {
      ctx.fillStyle = color
      ctx.font = `bold ${size}px "Segoe UI",sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(value), x, y)
    },
  }
}

export function createMerge2048(canvas, onChange = () => {}) {
  if (!canvas.width) canvas.width = 960
  if (!canvas.height) canvas.height = 540
  const { rect, text } = makePainter(canvas)
  let game = createGame()

  function getState() {
    const { score, status } = game.currentState
    return { score, won: status.isWon, over: !status.hasPossibleMoves }
  }

  function paint() {
    const { board, score, status } = game.currentState
    rect(0, 0, 960, 540, 0, '#132f3d')
    text('数字叠叠', 217, 140, 51, '#8de6ca')
    text('得分', 217, 233, 24)
    text(score, 217, 298, 66, '#ffcf85')
    text(status.isWon ? '达成 2048' : status.hasPossibleMoves ? '目标  2048' : '本局结束', 217, 411, 27)
    board.forEach((row, i) => row.forEach((tile, j) => {
      const x = 440 + j * 124
      const y = 26 + i * 124
      rect(x, y, 114, 114, 15, tileColors[tile ? (Math.log2(tile.value) - 1) % 6 + 1 : 0])
      if (tile) text(tile.value, x + 57, y + 55, tile.value > 999 ? 35 : 47, '#102d38')
    }))
    onChange(getState())
  }

  function move(dir) {
    if (!dir || !Direction[dir]) return false
    game.move(Direction[dir])
    paint()
    return true
  }

  function restart() {
    game = createGame()
    paint()
  }

  paint()
  return { paint, move, restart, getState }
}

export function createStarMiner(canvas, onChange = () => {}) {
  if (!canvas.width) canvas.width = 960
  if (!canvas.height) canvas.height = 540
  const { ctx, rect, text } = makePainter(canvas)

  function freshState() {
    return {
      angle: 0,
      time: 0,
      length: 40,
      velocity: 0,
      score: 0,
      tries: 12,
      cargo: null,
      items: Array.from({ length: 15 }, (_, i) => ({
        x: 110 + (i % 5) * 180 + Math.random() * 45,
        y: 200 + Math.floor(i / 5) * 128 + Math.random() * 40,
        r: 20 + Math.random() * 14,
        gem: i % 3 === 0,
      })),
    }
  }

  let mine = freshState()

  function getState() {
    return { score: mine.score, tries: mine.tries, active: mine.tries > 0 }
  }

  function paint(dt = 0) {
    const m = mine
    if (!m.velocity && m.tries) m.angle = Math.sin(m.time += dt * 1.72) * 1.24
    m.length += dt * m.velocity
    const x = 480 + Math.sin(m.angle) * m.length
    const y = 68 + Math.cos(m.angle) * m.length
    if (m.velocity > 0) {
      m.cargo = m.items.find(i => Math.hypot(i.x - x, i.y - y) < i.r + 10)
      if (m.cargo || x < 12 || x > 948 || y > 520) m.velocity = m.cargo ? -390 : -720
    }
    if (m.cargo) Object.assign(m.cargo, { x, y })
    if (m.velocity < 0 && m.length <= 40) {
      if (m.cargo) {
        m.score += m.cargo.gem ? 150 : 60
        m.items.splice(m.items.indexOf(m.cargo), 1)
        m.cargo = null
      }
      m.tries--
      m.velocity = 0
      m.length = 40
    }
    rect(0, 0, 960, 540, 0, '#162638')
    for (let i = 0; i < 5; i++) {
      ctx.beginPath()
      ctx.moveTo(0, 540)
      for (let j = 0; j <= 16; j++) ctx.lineTo(j * 60, 140 + i * 96 + Math.sin(i + j * 3.4) * 38)
      ctx.lineTo(960, 540)
      ctx.fillStyle = ['#284057', '#31465a', '#26384f', '#1f3146', '#192a3c'][i]
      ctx.fill()
    }
    for (const item of m.items) {
      ctx.save()
      ctx.translate(item.x, item.y)
      ctx.rotate(0.55)
      const r = item.r
      rect(-r, -r, r * 2, r * 2, item.gem ? 6 : r * 0.76, item.gem ? '#69f8dc' : '#fabb51')
      rect(-r * 0.64, -r * 0.66, r * 0.75, r * 0.32, 5, '#ffffffaa')
      ctx.restore()
    }
    ctx.strokeStyle = '#e3f7ff'
    ctx.lineWidth = 5
    ctx.beginPath()
    ctx.moveTo(480, 68)
    ctx.lineTo(x, y)
    ctx.stroke()
    rect(x - 16, y - 10, 32, 20, 7, '#ff816f')
    rect(436, 43, 88, 35, 11, '#acc4d5')
    text(`得分  ${m.score}`, 122, 52, 30)
    text(`剩余  ${m.tries}`, 835, 52, 30)
    if (!m.tries) {
      rect(262, 214, 436, 110, 16, '#102634ee')
      text(m.score >= 800 ? '采集成功' : '本局结束', 480, 270, 43)
    }
    onChange(getState())
  }

  function fire() {
    if (mine.tries && !mine.velocity) {
      mine.velocity = 720
      return true
    }
    return false
  }

  function restart() {
    mine = freshState()
    paint(0)
  }

  paint(0)
  return { paint, fire, restart, getState }
}
