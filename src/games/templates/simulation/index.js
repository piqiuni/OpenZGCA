import config from './config.json' with { type: 'json' }
import { createLab } from '../../gameplay/economy.js'
import { button, element, stage } from '../../templates/shared/ui.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '经营', tagline: '安排有限的实验经费和时间，赶在截止日前交付成果。',
  controls: '每天选择一项行动，仪器等级决定研究产出',
  setup(ctx, config) {
    const lab = createLab(config)
    const view = stage(ctx, 'simulation')
    const scores = element('div', 'zg-scores')
    const choices = element('div', 'zg-choices')
    const progress = element('progress')
    progress.max = config.goal
    progress.style.width = '100%'
    progress.setAttribute('aria-label', '研究进度')
    view.body.append(scores, progress, choices)
    view.heading.textContent = `目标：${config.goal} 点成果`
    function draw() {
      view.counter.textContent = `第 ${lab.day} / ${config.days} 天`
      progress.value = lab.research
      scores.replaceChildren()
      for (const [name, value] of [['经费', lab.money], ['仪器等级', lab.level], ['研究成果', lab.research]]) {
        const item = element('div')
        item.append(element('strong', '', value), element('span', '', name))
        scores.append(item)
      }
      choices.replaceChildren()
      for (const action of config.actions) {
        const cost = lab.cost(action)
        const changes = [
          cost ? `经费 ${cost < 0 ? '+' : ''}${-cost}` : '',
          action.upgrade ? '等级 +1' : '',
          action.output ? `成果 +${action.output * lab.level}` : '',
        ].filter(Boolean).join('，')
        const choice = button('')
        choice.append(element('b', '', action.name), element('span', '', changes))
        choice.disabled = cost > lab.money
        choice.onclick = () => {
          if (!lab.apply(action)) return
          view.feedback.textContent = `${action.name}：${changes}`
          draw()
        }
        choices.append(choice)
      }
      if (lab.ended) view.end(`${lab.research >= config.goal ? '研究达标' : '时间用尽'} · ${lab.research} 点成果`)
    }
    draw()
  },
})
