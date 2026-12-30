import test from 'node:test'
import assert from 'node:assert/strict'
import { createFlight, createTriggers, distance, locate } from '../src/games/campus/index.js'
import { config as race } from '../src/games/templates/race/index.js'
import { config as treasure } from '../src/games/templates/treasure-hunt/index.js'
import { config as sandbox } from '../src/games/templates/sandbox-3d/index.js'

test('campus coordinates are independent and flight speed is normalized', () => {
  const flight = createFlight(sandbox)
  const origin = locate(sandbox.spawn)
  flight.step(.5, 1, 1)
  assert.ok(Math.abs(distance(origin, flight.player) - sandbox.speed / 2) < 1e-8)
  assert.deepEqual(locate(sandbox.spawn), origin)
  assert.equal(flight.result, null)
  assert.throws(() => createFlight({ targets: ['missing-id'] }), /地标/)
})

test('treasure picks the nearest target, starts on movement and stops on timeout', () => {
  const flight = createFlight(treasure)
  flight.step(200)
  assert.equal(flight.elapsed, 0)
  flight.teleport(treasure.targets.at(-1))
  flight.step(.05, 1, 0)
  assert.equal(flight.collected, 1)
  flight.step(treasure.seconds)
  assert.equal(flight.result, 'timeout')
  flight.teleport(treasure.targets[0])
  flight.step(.05)
  assert.equal(flight.collected, 1)
})

test('race ignores skips and accepts a return to the starting gate', () => {
  const flight = createFlight(race)
  flight.teleport(race.targets[1])
  flight.step(.01, 0, 1)
  assert.equal(flight.collected, 0)
  for (const id of race.targets) {
    assert.equal(flight.next().id, id)
    flight.teleport(id)
    flight.step(.01)
  }
  assert.equal(flight.result, 'complete')
  assert.equal(flight.collected, race.targets.length)
})

test('zones support only-once, re-entry and cancellation', () => {
  const triggers = createTriggers(), visits = []
  triggers.add('gate', 3, () => visits.push('once'))
  const off = triggers.add('gate', 3, () => visits.push('repeat'), { once: false })
  for (const place of ['gate', 'gate', 'plaza', 'gate']) triggers.update(locate(place))
  off()
  triggers.update(locate('plaza'))
  triggers.update(locate('gate'))
  assert.deepEqual(visits, ['once', 'repeat', 'repeat'])
})
