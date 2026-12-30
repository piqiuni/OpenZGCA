import { Lightbulb } from 'lucide'
import config from './config.json' with { type: 'json' }
import { toggleLights } from '../../gameplay/grid.js'
import { element, stage } from '../../templates/shared/ui.js'
import { iconButton } from '../../templates/shared/icons.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '解谜', tagline: '熄灭最后一盏灯，结束实验室的一天。',
  controls: '点击切换自身和上下左右的灯，全部熄灭即可过关',
  setup(ctx, config) {
    const view = stage(ctx, 'puzzle')
    const board = element('div', 'zg-board')
    const { width, switches } = config
    board.style.setProperty('--cols', width)
    view.body.append(board)
    const lights = Array(width * width).fill(false)
    for (const i of switches) toggleLights(lights, i, width)
    let moves = 0
    const tiles = lights.map((_, i) => {
      const tile = iconButton(Lightbulb, `第 ${Math.floor(i / width) + 1} 行第 ${i % width + 1} 列`)
      tile.onclick = () => {
        toggleLights(lights, i, width)
        moves++
        update()
      }
      board.append(tile)
      return tile
    })
    function update() {
      tiles.forEach((tile, i) => tile.setAttribute('aria-pressed', String(lights[i])))
      const lit = lights.filter(Boolean).length
      view.heading.textContent = `还亮着 ${lit} 盏灯`
      view.counter.textContent = `切换 ${moves} 次`
      if (!lit) view.end(`全部熄灭 · 用了 ${moves} 次`)
    }
    update()
  },
})
