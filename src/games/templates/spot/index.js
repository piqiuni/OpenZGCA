import config from './config.json' with { type: 'json' }
import { selectCards, shuffle } from '../../gameplay/cards.js'
import { button, countdown, element, photo, stage } from '../../templates/shared/ui.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '找图', tagline: '读线索，在倒计时结束前找到所有地点。',
  controls: config => `点击对应照片，选错扣 ${config.penalty} 秒`,
  setup(ctx, config) {
    const targets = shuffle(selectCards(ctx.landmarks, config.ids))
    const view = stage(ctx, 'spot')
    const board = element('div', 'zg-photos')
    view.body.append(board)
    let score = 0
    function prompt() {
      ctx.status(`找到 ${score} / ${targets.length}`)
      const target = targets[score]
      if (!target) return view.end(`全部找到 · ${targets.length} 处地标`)
      view.heading.textContent = config.hints[target.id] || target.name
    }
    const penalize = countdown(ctx, view, config.seconds, () => view.end(`时间到 · 找到 ${score} 处`))
    for (const card of shuffle(targets)) {
      const tile = button('')
      tile.append(photo(card))
      tile.onclick = () => {
        if (card.id !== targets[score].id) {
          tile.classList.add('zg-miss')
          view.feedback.textContent = `这是${card.name}，扣 ${config.penalty} 秒`
          ctx.after(450, () => tile.classList.remove('zg-miss'))
          penalize(config.penalty)
          return
        }
        tile.classList.remove('zg-miss')
        tile.classList.add('zg-hit')
        tile.disabled = true
        view.feedback.textContent = `找到了：${card.name}`
        score++
        prompt()
      }
      board.append(tile)
    }
    prompt()
  },
})
