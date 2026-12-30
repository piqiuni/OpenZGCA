import config from './config.json' with { type: 'json' }
import { createRun } from '../../gameplay/motion.js'
import { canvasGame, skyline } from '../../templates/shared/canvas.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '跑酷', tagline: '在操场上掌握起跳时机，连续越过所有栏架。',
  controls: '点击画面或按空格起跳',
  setup(ctx, config) {
    const race = createRun(config)
    function render(draw, view) {
      const { player, barriers, traveled } = race
      skyline(draw, traveled * 0.18)
      view.counter.textContent = `${Math.min(100, Math.floor(100 * traveled / config.distance))}%`
      draw.fillStyle = '#fff9d7'
      for (let x = -(traveled % 72); x < 720; x += 72) draw.fillRect(x, 286, 30, 5)
      for (const barrier of barriers) {
        const { x, y, w, h } = barrier
        draw.fillStyle = '#91402c'
        draw.fillRect(x + 3, y, 6, h)
        draw.fillRect(x + w - 9, y, 6, h)
        draw.fillStyle = '#ffe391'
        draw.fillRect(x, y, w, 10)
        draw.fillStyle = '#bd3424'
        draw.fillRect(x + 10, y, 10, 10)
      }
      const { x, y } = player
      const stride = player.y < 220 ? 10 : Math.sin(traveled / 13) * 10
      draw.lineWidth = 7
      draw.lineCap = 'round'
      draw.strokeStyle = '#1b3542'
      draw.beginPath()
      draw.moveTo(x + 11 - stride, y + 48)
      draw.lineTo(x + 15, y + 31)
      draw.lineTo(x + 20 + stride, y + 48)
      draw.stroke()
      draw.fillStyle = '#126959'
      draw.fillRect(x + 6, y + 13, 21, 22)
      draw.fillStyle = '#8d462e'
      draw.beginPath()
      draw.arc(x + 18, y + 7, 9, 0, Math.PI * 2)
      draw.fill()
      draw.fillStyle = '#f7bc40'
      draw.fillRect(x + 8, y - 2, 24, 6)
    }
    canvasGame(ctx, `全程 ${config.obstacles.length} 道栏`, {
      label: '起跳', trigger: () => race.jump(),
    }, render, dt => {
      const result = race.step(dt)
      if (result === 'win') return '顺利冲线！'
      if (result === 'hit') return `碰到栏架 · 完成 ${Math.floor(100 * race.traveled / config.distance)}%`
    })
  },
})
