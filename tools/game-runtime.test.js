import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createClock, gameStore, mountGame } from '../src/games/index.js'
import { createGame } from './create-game.js'

test('paused wall time does not count; stopping inside a callback cancels subsequent updates', () => {
  let now = 0, next, hits = 0, updates = 0
  const clock = createClock(() => now, fn => { next = fn; return 1 }, () => { next = undefined })
  clock.frame(dt => { assert.ok(dt <= .05); updates++ })
  clock.every(500, () => hits++)
  clock.after(1500, clock.stop)
  now = 400
  next()
  clock.pause()
  assert.equal(next, undefined)
  now += 8000
  clock.resume()
  assert.equal(clock.time(), 400)
  now += 750
  next()
  assert.equal(hits, 1)
  now += 350
  next()
  assert.equal(updates, 2)
  assert.equal(hits, 2)
})

test('storage namespaces games and tolerates an unavailable browser store', () => {
  const map = new Map()
  const storage = () => ({ getItem: k => map.get(k), setItem: (k,v) => map.set(k,v), removeItem: k => map.delete(k) })
  const a = gameStore('one', storage), b = gameStore('two', storage)
  a.set('score', 12)
  assert.equal(a.get('score'), 12)
  assert.equal(b.get('score', 0), 0)
  a.remove('score')
  assert.equal(a.get('score'), null)
  assert.equal(gameStore('none', () => { throw Error() }).set('score', 1), false)
})

test('restart drops a stale loader, old listeners and late cleanup work', async t => {
  const document = Object.assign(new EventTarget(), { createElement: () => ({ dataset: {}, remove() {} }) })
  Object.assign(globalThis, { document, requestAnimationFrame: () => 1, cancelAnimationFrame() {} })
  t.after(() => { for (const k of ['document','requestAnimationFrame','cancelAnimationFrame']) delete globalThis[k] })
  let calls = 0, cleaned = 0, starts = 0
  const loads = [], target = new EventTarget(), done = Promise.withResolvers()
  const handle = mountGame({ replaceChildren() {} }, { id: 'test', load: () => new Promise(resolve => loads.push(resolve)) })
  const game = { async setup(ctx) {
    starts++
    ctx.on(target, 'click', () => calls++)
    await done.promise
    return () => cleaned++
  } }
  handle.restart()
  for (const resolve of loads) resolve(game)
  await Promise.resolve()
  assert.equal(starts, 1)
  const click = () => target.dispatchEvent(new Event('click'))
  click()
  handle.pause()
  click()
  handle.resume()
  click()
  handle.destroy()
  handle.destroy()
  click()
  done.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 2)
  assert.equal(cleaned, 1)
})

test('scaffolding validates names and refuses overwrites', async t => {
  const base = await mkdtemp(join(tmpdir(), 'openzgca-game-'))
  t.after(() => rm(base, {recursive:true, force:true}))
  for (const name of ['../bad', 'quiz', 'pr', 'merge-2048', 'con']) {
    await assert.rejects(createGame({template: 'quiz', name}, base))
  }
  const args = { template: 'quiz', name: 'demo-class', title: '课程问答' }
  const path = await createGame(args, base)
  const gameJson = await readFile(join(path, 'game.json'), 'utf8')
  assert.equal(JSON.parse(gameJson).title, args.title)
  assert.deepEqual(await readFile(join(path, 'index.js')), await readFile(resolve(import.meta.dirname, '../src/games/templates/quiz/index.js')))
  const { writeFile } = await import('node:fs/promises')
  await writeFile(join(path, 'custom.txt'), 'keep me', 'utf8')
  await assert.rejects(createGame(args, base), { code: 'EEXIST' })
  assert.equal(await readFile(join(path, 'custom.txt'), 'utf8'), 'keep me')
  assert.equal(await readFile(join(path, 'game.json'), 'utf8'), gameJson)
})
