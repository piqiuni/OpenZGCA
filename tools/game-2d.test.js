import test from 'node:test'
import assert from 'node:assert/strict'
import { createPairs, createQuiz, selectCards } from '../src/games/gameplay/cards.js'
import { createDelivery, cross, toggleLights } from '../src/games/gameplay/grid.js'
import { createDialogue } from '../src/games/gameplay/dialogue.js'
import { createLab } from '../src/games/gameplay/economy.js'
import { createRun, createSpawner, intersects } from '../src/games/gameplay/motion.js'
import { countdown } from '../src/games/templates/shared/ui.js'
import grid from '../src/games/templates/grid/config.json' with { type: 'json' }
import puzzle from '../src/games/templates/puzzle/config.json' with { type: 'json' }
import story from '../src/games/templates/story/config.json' with { type: 'json' }
import simulation from '../src/games/templates/simulation/config.json' with { type: 'json' }
import runner from '../src/games/templates/runner/config.json' with { type: 'json' }

test('all 2D starters import without DOM or Vite and expose a game definition', async () => {
  for (const type of ['quiz', 'memory', 'spot', 'grid', 'arcade', 'runner', 'puzzle', 'story', 'simulation']) {
    const { default: template } = await import(`../src/games/templates/${type}/index.js`)
    assert.equal(typeof template.setup, 'function', type)
    for (const key of ['title', 'category', 'tagline', 'controls']) assert.ok(template[key]?.trim(), type)
  }
})

test('matching ignores repeated, invalid and completed flips and counts only pairs', () => {
  const cards = ['A', 'B'].map(id => ({ id, name: id, src: `${id}.webp` }))
  assert.throws(() => selectCards(cards, ['A', 'missing']))
  assert.throws(() => selectCards(cards, ['A', 'A']))
  const game = createPairs(cards, () => 0.999)
  assert.equal(game.flip(0).type, 'first')
  assert.equal(game.flip(0), null)
  assert.equal(game.flip(1).type, 'miss')
  game.flip(0)
  assert.equal(game.flip(2).done, false)
  assert.equal(game.flip(2), null)
  game.flip(1)
  assert.equal(game.flip(3).done, true)
  assert.equal(game.count, 2)
  assert.equal(game.attempts, 3)
})

test('countdown follows active elapsed time across late callbacks and immediate penalties', () => {
  let time = 100, tick
  const ctx = { time: () => time, every: (_, fn) => { tick = fn } }
  const view = { counter: {}, ended: false }
  const penalize = countdown(ctx, view, 12, () => { view.ended = true })
  assert.equal(view.counter.textContent, '12 秒')
  time += 3700
  tick()
  assert.equal(view.counter.textContent, '9 秒')
  penalize(3)
  assert.equal(view.counter.textContent, '6 秒')
  time += 5300
  tick()
  assert.ok(view.ended)
})

test('quiz rejects an invalid answer key and cannot score twice after completion', () => {
  const question = { question: '2 + 2', options: ['4', '5'], answer: 0 }
  assert.throws(() => createQuiz([{ ...question, answer: 2 }]))
  const quiz = createQuiz([question])
  assert.equal(quiz.answer(-1), undefined)
  assert.equal(quiz.answer(0), true)
  assert.equal(quiz.answer(0), undefined)
  assert.equal(quiz.score, 1)
})

test('delivery has a playable route and undo restores the pushed crate', () => {
  const game = createDelivery(grid.rows)
  const initial = game.crate
  for (const dir of ['up', 'right']) assert.ok(game.move(dir))
  assert.notEqual(game.crate, initial)
  game.undo()
  assert.equal(game.crate, initial)
  for (const dir of ['right', 'down', 'right', 'up', 'up']) assert.ok(game.move(dir))
  assert.ok(game.complete)
  const blocked = createDelivery(['@$#*'])
  assert.equal(blocked.move('right'), false)
  assert.equal(blocked.move('left'), false)
  assert.equal(blocked.steps, 0)
})

test('light switches do not wrap rows and the example starts unsolved but reversible', () => {
  assert.deepEqual(cross(3, 4).sort(), [2, 3, 7])
  const lights = Array(puzzle.width ** 2).fill(false)
  const apply = () => puzzle.switches.forEach(i => toggleLights(lights, i, puzzle.width))
  apply()
  assert.ok(lights.some(Boolean))
  apply()
  assert.ok(!lights.some(Boolean))
})

test('story choices reach two distinct endings; broken scene targets fail early', () => {
  const endings = [[0, 0], [1, 0]].map(path => {
    const dialogue = createDialogue(story)
    path.forEach(index => assert.ok(dialogue.choose(index)))
    assert.ok(dialogue.current.ending)
    assert.equal(dialogue.choose(0), false)
    return dialogue.current.ending
  })
  assert.notEqual(...endings)
  assert.throws(() => createDialogue({ start: 'a', scenes: { a: { choices: [['x', 'z']] } } }))
})

test('lab observes budget, attainable target, day limit and terminal state', () => {
  const lab = createLab(simulation)
  const act = index => lab.apply(simulation.actions[index])
  assert.ok(act(1))
  assert.equal(act(1), false)
  assert.equal(lab.day, 2)
  for (const i of [0, 1, 0, 2, 2, 2]) assert.ok(act(i))
  assert.ok(lab.research >= simulation.goal)
  assert.equal(act(0), false)
  const idle = createLab(simulation)
  for (let day = 0; day < simulation.days; day++) assert.ok(idle.apply(simulation.actions[3]))
  assert.ok(idle.ended && idle.research < simulation.goal)
})

test('spawner catches up across frames and touching rectangle edges are not overlaps', () => {
  let count = 0
  const advance = createSpawner(1, () => count++)
  advance(0.2)
  advance(2.1)
  assert.equal(count, 3)
  const box = { x: 10, y: 10, w: 30, h: 20 }
  assert.equal(intersects(box, { ...box, x: 40 }), false)
  assert.ok(intersects(box, { ...box, x: 39 }))
})

test('default race can be cleared with timed jumps or lost by standing still', () => {
  for (const jump of [true, false]) {
    const run = createRun(runner)
    let result
    for (let i = 0; i < 2000 && !result; i++) {
      if (jump && run.barriers.some(b => b.x > 180 && b.x <= 183)) run.jump()
      result = run.step(1 / 90)
    }
    assert.equal(result, jump ? 'win' : 'hit')
  }
})
