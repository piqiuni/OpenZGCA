import { ArrowLeft, ArrowRight } from 'lucide'
import config from './config.json' with { type: 'json' }
import { createSpawner, intersects } from '../../gameplay/motion.js'
import { canvasGame, skyline } from '../../templates/shared/canvas.js'
import { iconButton } from '../../templates/shared/icons.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '街机', tagline: '移动收件箱，接住从校园上空落下的灵感信封。',
  controls: '左右键、拖动或点击收件位置，空格开始',
  setup(ctx, config) {
    const box = { x: 309, y: 290, w: 102, h: 34 }
    let score = 0
    let lives = config.lives
    const letters = []
    const spawn = createSpawner(config.interval, () => {
      letters.push({ x: 12 + Math.random() * 652, y: -30, w: 42, h: 30 })
    })
    const pointer = x => { box.x = Math.max(0, Math.min(720 - box.w, x - box.w / 2)) }
    const move = direction => pointer(box.x + box.w / 2 + (direction === 'left' ? -60 : 60))
    function update(dt) {
      spawn(dt)
      for (let i = letters.length - 1; i >= 0; i--) {
        const letter = letters[i]
        letter.y += dt * config.speed
        if (intersects(letter, box)) score++
        else if (letter.y > box.y + box.h) lives--
        else continue
        letters.splice(i, 1)
        if (!lives) return `错过太多信件 · 接到 ${score} 封`
        if (score >= config.goal) return `灵感满格 · 接到 ${score} 封`
      }
    }
    function render(draw, view) {
      skyline(draw, 0)
      view.counter.textContent = `${score} / ${config.goal} 封 · 余 ${lives} 次`
      for (const { x, y, w, h } of letters) {
        draw.fillStyle = '#fff6cf'
        draw.fillRect(x, y, w, h)
        draw.strokeStyle = '#713c26'
        draw.lineWidth = 3
        draw.strokeRect(x, y, w, h)
        draw.beginPath()
        draw.moveTo(x, y)
        draw.lineTo(x + w / 2, y + h * 0.6)
        draw.lineTo(x + w, y)
        draw.stroke()
      }
      draw.fillStyle = '#103e48'
      draw.fillRect(box.x, box.y, box.w, box.h)
      draw.fillStyle = '#f3bd42'
      draw.fillRect(box.x - 4, box.y, box.w + 8, 8)
      draw.fillRect(box.x + 38, box.y + 15, 26, 5)
    }
    const row = canvasGame(ctx, '收集灵感信封', {
      label: '回到中央', keys: { ArrowLeft: 'left', ArrowRight: 'right' }, pointer, move,
    }, render, update)
    const start = row.firstElementChild
    start.addEventListener('click', () => pointer(360))
    for (const [dir, icon, label] of [['left', ArrowLeft, '左移'], ['right', ArrowRight, '右移']]) {
      const control = iconButton(icon, label)
      control.onclick = () => move(dir)
      if (dir === 'left') row.prepend(control)
      else row.append(control)
    }
  },
})
