export function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function button(label, className = '') {
  const node = element('button', className, label)
  node.type = 'button'
  return node
}

export function photo(card) {
  const image = element('img')
  image.alt = card.name
  image.src = card.src
  image.draggable = false
  return image
}

export function stage(ctx, type) {
  import('./stage.css')
  const shell = element('div', `zg-game zg-${type}`)
  const head = element('div', 'zg-head')
  const heading = element('strong')
  const counter = element('span')
  const body = element('div', 'zg-body')
  const feedback = element('output', 'zg-feedback')
  head.append(heading, counter)
  shell.append(head, body, feedback)
  ctx.root.replaceChildren(shell)
  let ended = false
  return {
    shell, heading, counter, body, feedback,
    get ended() { return ended },
    end(message) {
      if (ended) return
      ended = true
      for (const control of shell.querySelectorAll('button')) control.disabled = true
      feedback.textContent = message
      shell.classList.add('zg-ended')
      ctx.finish(message)
    },
  }
}

export function countdown(ctx, view, seconds, onTimeout) {
  if (!Number.isInteger(seconds) || seconds < 1) throw new Error('计时秒数必须是正整数')
  let deadline = ctx.time() + seconds * 1000
  function tick(penalty = 0) {
    if (view.ended) return
    deadline -= penalty * 1000
    const left = Math.max(0, Math.ceil((deadline - ctx.time()) / 1000))
    view.counter.textContent = `${left} 秒`
    if (!left) onTimeout()
  }
  tick()
  ctx.every(1000, tick)
  return tick
}
