import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MapPin, Package, Undo2, UserRound, createElement } from 'lucide'
import config from './config.json' with { type: 'json' }
import { createDelivery } from '../../gameplay/grid.js'
import { element, stage } from '../../templates/shared/ui.js'
import { iconButton } from '../../templates/shared/icons.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '棋盘', tagline: '在实验室走廊里把包裹推到指定位置。',
  controls: '方向键或触屏移动，Z 撤回一步',
  setup(ctx, config) {
    const view = stage(ctx, 'grid')
    const state = createDelivery(config.rows)
    const board = element('div', 'zg-board')
    board.style.setProperty('--cols', state.width)
    const row = element('div', 'zg-row')
    view.body.append(board, row)
    view.heading.textContent = '送达地图标记处'
    const tiles = Array.from(state.map, () => element('div'))
    board.append(...tiles)
    const undo = iconButton(Undo2, '撤回一步')
    function update(direction) {
      if (view.ended) return
      if (direction === 'undo') state.undo()
      else if (direction) state.move(direction)
      for (const [i, tile] of tiles.entries()) {
        const [type, icon] = i === state.player ? ['person', UserRound]
          : i === state.crate ? ['box', Package]
          : i === state.target ? ['goal', MapPin] : [state.map[i] === '#' ? 'wall' : 'floor']
        tile.className = `zg-${type}`
        tile.replaceChildren(...(icon ? [createElement(icon)] : []))
      }
      undo.disabled = !state.steps
      view.counter.textContent = `${state.steps} 步`
      if (state.complete) view.end(`快递送达 · 共 ${state.steps} 步`)
    }
    for (const [id, icon, name] of [
      ['left', ArrowLeft, '左移'], ['up', ArrowUp, '上移'],
      ['down', ArrowDown, '下移'], ['right', ArrowRight, '右移'],
    ]) {
      const node = iconButton(icon, name)
      node.onclick = () => update(id)
      row.append(node)
    }
    undo.onclick = () => update('undo')
    row.append(undo)
    ctx.action({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyZ: 'undo' }, update)
    update()
  },
})
