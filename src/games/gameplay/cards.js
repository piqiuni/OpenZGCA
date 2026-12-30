export function shuffle(items, random = Math.random) {
  const deck = [...items]
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

export function selectCards(landmarks, ids) {
  const library = new Map(landmarks.map(card => [card.id, card]))
  const cards = [...new Set(ids)].map(id => library.get(id))
  if (cards.length < 2 || cards.some(card => !card?.src || !card.name)) {
    throw new Error('请在配置中选择至少两张有效的地标照片')
  }
  return cards
}

export function createPairs(cards, random = Math.random) {
  const deck = shuffle([...cards, ...cards], random)
  const matched = new Set()
  let first = null
  let attempts = 0
  return {
    deck,
    get attempts() { return attempts },
    get count() { return matched.size / 2 },
    flip(index) {
      if (!deck[index] || index === first || matched.has(index)) return null
      if (first === null) {
        first = index
        return { type: 'first' }
      }
      const previous = first
      first = null
      attempts++
      if (deck[index].id !== deck[previous].id) return { type: 'miss', previous }
      matched.add(previous).add(index)
      return { type: 'match', previous, done: matched.size === deck.length }
    },
  }
}

export function createQuiz(questions, random = Math.random, { shuffle: randomOrder = true } = {}) {
  if (!questions.length || questions.some(({ question, options, answer }) =>
    !question || !Array.isArray(options) || options.length < 2 || !Number.isInteger(answer) || !options[answer])) {
    throw new Error('题目需要至少两个选项和有效的答案序号')
  }
  const deck = randomOrder ? shuffle(questions, random) : [...questions]
  let position = 0
  let score = 0
  return {
    get current() { return deck[position] },
    get score() { return score },
    get position() { return position },
    answer(index) {
      if (!Number.isInteger(index) || !deck[position]?.options[index]) return
      const correct = deck[position++].answer === index
      if (correct) score++
      return correct
    },
  }
}
