import config from './config.json' with { type: 'json' }
import { createQuiz } from '../../gameplay/cards.js'
import { button, countdown, element, photo, stage } from '../../templates/shared/ui.js'
import { defineTemplate } from '../../templates/shared/define.js'

export default defineTemplate(config, {
  title: config.title, category: '问答', tagline: '从校园照片和共建常识里找出正确答案。',
  controls: '点击选项作答',
  setup(ctx, config) {
    const view = stage(ctx, 'quiz')
    const quiz = createQuiz(config.questions, Math.random, { shuffle: config.shuffle })
    const total = config.questions.length
    const result = () => `答对 ${quiz.score} / ${total} 题`
    function draw() {
      if (view.ended) return
      const question = quiz.current
      if (!question) return view.end(result())
      ctx.status(`第 ${quiz.position + 1} / ${total} 题`)
      view.heading.textContent = question.question
      view.feedback.textContent = ''
      view.body.replaceChildren()
      const card = ctx.landmarks.find(item => item.id === question.picture)
      if (card) {
        const image = photo(card)
        image.className = 'zg-banner'
        image.alt = '本题地标照片'
        view.body.append(image)
      }
      const choices = element('div', 'zg-choices')
      question.options.forEach((option, i) => {
        const control = button('')
        control.append(element('b', '', String.fromCharCode(65 + i)), element('span', '', option))
        choices.append(control)
        control.onclick = () => {
          const correct = quiz.answer(i)
          for (const node of choices.children) node.disabled = true
          choices.children[question.answer].classList.add('zg-hit')
          if (!correct) control.classList.add('zg-miss')
          view.feedback.textContent = correct ? '答对了！' : `正确答案：${question.options[question.answer]}`
          ctx.after(1000, draw)
        }
      })
      view.body.append(choices)
    }
    draw()
    countdown(ctx, view, config.seconds, () => view.end(`时间到 · ${result()}`))
  },
})
