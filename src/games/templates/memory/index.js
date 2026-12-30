import config from './config.json' with { type: 'json' }
import { createPairs, selectCards } from '../../gameplay/cards.js'
import { button, countdown, element, photo, stage } from '../../templates/shared/ui.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '记忆', tagline: '找出镜头下成对的校园地标。',
  controls: '每次翻开两张照片，配对所有地标',
  setup(ctx, config) {
    const pairs = createPairs(selectCards(ctx.landmarks, config.ids))
    const view = stage(ctx, 'memory')
    const board = element('div', 'zg-photos')
    view.body.append(board)
    let locked = false
    function update() {
      view.heading.textContent = `已配对 ${pairs.count} / ${pairs.deck.length / 2}`
      ctx.status(`尝试 ${pairs.attempts} 次`)
    }
    const controls = pairs.deck.map((card, index) => {
      const tile = button('')
      const hide = () => {
        tile.textContent = String(index + 1).padStart(2, '0')
        tile.setAttribute('aria-label', `第 ${index + 1} 张，未翻开`)
      }
      hide()
      tile.onclick = () => {
        if (locked) return
        const turn = pairs.flip(index)
        if (!turn) return
        tile.replaceChildren(photo(card))
        tile.setAttribute('aria-label', card.name)
        view.feedback.textContent = card.name
        if (turn.type === 'first') return
        update()
        const previous = controls[turn.previous]
        if (turn.type === 'match') {
          for (const node of [tile, previous.tile]) {
            node.disabled = true
            node.classList.add('zg-hit')
          }
          if (turn.done) view.end(`用了 ${pairs.attempts} 次，全部配对！`)
        } else {
          locked = true
          ctx.after(config.revealMs, () => {
            if (view.ended) return
            previous.hide()
            hide()
            locked = false
            view.feedback.textContent = ''
          })
        }
      }
      board.append(tile)
      return { tile, hide }
    })
    update()
    countdown(ctx, view, config.seconds, () => view.end(`时间到 · 找到 ${pairs.count} 对`))
  },
})
