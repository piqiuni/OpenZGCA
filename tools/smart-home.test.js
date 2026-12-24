import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { initialState, applyAction } from '../src/view/smart-state.js'
import { createSmartScene } from '../src/view/smart-scene.js'

const run = (...actions) => actions.reduce(applyAction, initialState())

test('entering from the landing also runs arrival when lit, unless automation is off', () => {
  const entry = applyAction(run('main'),'door',true)
  for (const id of ['door','main','hall','purifier','speaker']) assert.equal(entry[id],true)
  assert.equal(applyAction(run('autoHome'),'door',true).speaker,false)
  assert.equal(applyAction(run('door','away'),'door',true).speaker,false)
})

test('opening the door triggers arrival only when both wall lights are off', () => {
  const arrival = run('door')
  for (const id of ['door','main','hall','purifier','speaker']) assert.equal(arrival[id], true)
  for (const id of ['main','hall','autoHome']) assert.equal(run(id,'door').speaker, false)
  assert.equal(run('door','away','door').speaker, false)
  assert.equal(run('door','away','door','door').speaker, true)
})

test('the sensor button runs departure without moving the door or curtain', () => {
  const before = run('door','ac','heater','desk','curtain')
  const after = applyAction(before, 'press')
  for (const id of ['main','hall','desk','ac','heater','speaker','purifier']) {
    assert.equal(before[id], true)
    assert.equal(after[id], false)
  }
  assert.equal(after.door, true)
  assert.equal(after.curtain, false)
  assert.equal(run('home','autoAway','press').main, true)
  assert.equal(run('home','autoAway','away').main, false)
})

test('sleep, wake and reset restore known device states', () => {
  const sleep = run('home','desk','sleep')
  for (const id of ['main','hall','desk','speaker','curtain']) assert.equal(sleep[id], false)
  const wake = applyAction(sleep,'wake')
  for (const id of ['main','hall','curtain']) assert.equal(wake[id], true)
  assert.deepEqual(applyAction(wake,'reset'), initialState())
})

test('door sensor mesh and smart-home anchor follow the door hinge', t => {
  const previous = {
    document: globalThis.document,
    matchMedia: globalThis.matchMedia,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  }
  globalThis.document = {
    hidden: false,
    body: { classList: { contains: () => true } },
    addEventListener() {},
  }
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {} })
  globalThis.requestAnimationFrame = () => 0
  globalThis.cancelAnimationFrame = () => {}
  t.after(() => {
    if (previous.document === undefined) delete globalThis.document
    else globalThis.document = previous.document
    if (previous.matchMedia === undefined) delete globalThis.matchMedia
    else globalThis.matchMedia = previous.matchMedia
    if (previous.requestAnimationFrame === undefined) delete globalThis.requestAnimationFrame
    else globalThis.requestAnimationFrame = previous.requestAnimationFrame
    if (previous.cancelAnimationFrame === undefined) delete globalThis.cancelAnimationFrame
    else globalThis.cancelAnimationFrame = previous.cancelAnimationFrame
  })
  const scene = new THREE.Scene()
  const model = createSmartScene(scene, () => {})
  const sensor = scene.getObjectByName('DoorSensor')
  const led = scene.getObjectByName('DoorSensorLed')
  assert.ok(sensor)
  assert.ok(led)
  assert.equal(sensor.parent,scene.getObjectByName('DoorLeafPivot'))
  const position = () => {
    scene.updateMatrixWorld(true)
    return sensor.getWorldPosition(new THREE.Vector3())
  }
  const ledPosition = () => {
    scene.updateMatrixWorld(true)
    return led.getWorldPosition(new THREE.Vector3())
  }
  model.update({ ...initialState(), door: false, plug: false, walking: false })
  const closed = position()
  const closedGap = ledPosition().distanceTo(closed)
  model.update({ ...initialState(), door: true, main: true, plug: false, walking: false })
  const opened = position()
  assert.ok(opened.distanceTo(closed) > .5)
  assert.ok(Math.abs(ledPosition().distanceTo(opened)-closedGap) < 1e-6)
  assert.ok(model.anchors.door.distanceTo(opened) < 1e-6)
})
