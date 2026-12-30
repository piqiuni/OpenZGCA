import config from './config.json' with { type: 'json' }
import { createDialogue } from '../../gameplay/dialogue.js'
import { button, element, photo, stage } from '../../templates/shared/ui.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '剧情', tagline: '追踪校园里一封来自明年的信，解锁不同结局。',
  controls: '选择下一步行动，改变故事走向',
  setup(ctx, config) {
    const view = stage(ctx, 'story')
    const story = createDialogue(config)
    function draw() {
      const scene = story.current
      const card = ctx.landmarks.find(item => item.id === scene.picture)
      view.body.replaceChildren()
      view.heading.textContent = card?.name || config.title
      view.counter.textContent = scene.time
      if (card) {
        const image = photo(card)
        image.className = 'zg-banner'
        view.body.append(image)
      }
      view.body.append(element('p', 'zg-copy', scene.text))
      if (scene.ending) return view.end(scene.ending)
      const choices = element('div', 'zg-choices')
      scene.choices.forEach(([text], index) => {
        const choice = button(text)
        choice.onclick = () => {
          story.choose(index)
          draw()
        }
        choices.append(choice)
      })
      view.body.append(choices)
    }
    draw()
  },
})
