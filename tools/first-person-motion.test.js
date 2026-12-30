import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { createFirstPersonMotion } from '../src/view/first-person-motion.js'

function walk(keys, { fps = 60, terrain = () => 0, yaw = 0, reduce = false } = {}) {
  const motion = createFirstPersonMotion({ matches:reduce })
  const player = new Vector3(), camera = new PerspectiveCamera()
  const held = new Set(keys)
  let ground = 0
  motion.reset(ground)
  function advance(frames) {
    for (let i=0; i<frames; i++) {
      ground = motion.step(1/fps,held,yaw,player,ground,terrain)
      motion.applyCamera(camera,player,yaw,-.4)
    }
  }
  return { motion, player, camera, held, advance }
}

test('walking ramps up, maintains a frame-independent pace, then settles completely', () => {
  const w = walk(['KeyW'])
  w.advance(1)
  assert.ok(w.motion.speed > 0 && w.motion.speed < .6)
  w.advance(59)
  const slowFrames = walk(['KeyW'], { fps:10 })
  slowFrames.advance(10)
  assert.ok(w.player.z < -1.2 && w.player.z > -1.8)
  assert.ok(w.player.distanceTo(slowFrames.player) < .001)
  const stop = w.player.clone()
  w.held.clear()
  w.advance(60)
  assert.ok(w.player.z < stop.z && w.player.distanceTo(stop) < .2)
  assert.equal(w.motion.moving,false)
  assert.equal(w.camera.position.y,1.68)
})

test('strafe is relative to the camera, with no speed gain diagonally', () => {
  const left = walk(['KeyW'], { yaw:Math.PI/2 })
  const diagonal = walk(['KeyW','KeyD'])
  const running = walk(['KeyW','ShiftRight'])
  for (const w of [left,diagonal,running]) w.advance(60)
  assert.ok(left.player.x < -1 && Math.abs(left.player.z) < 1e-8)
  assert.ok(Math.abs(diagonal.player.length() - left.player.length()) < .001)
  assert.ok(running.player.length() > 2 * left.player.length())
})

test('substeps catch narrow obstacles and slide along them without a stationary gait', () => {
  const w = walk(['KeyW','KeyD','ShiftLeft'], {
    fps:10, terrain:(x,z) => z < -.6 && z > -.75 ? null : 0,
  })
  w.advance(10)
  assert.ok(w.player.z >= -.6 && w.player.z < -.48 && w.player.x > 1)
  w.held.delete('KeyD')
  w.advance(10)
  const phase = w.motion.phase
  w.advance(10)
  assert.equal(w.motion.phase,phase)
  assert.equal(w.motion.stride,0)
})

test('stairs smooth the eye line; cliffs are not traversable', () => {
  const w = walk(['KeyW'], { terrain:(x,z) => z < -1 ? -5 : z < -.4 ? .2 : 0, reduce:true })
  for (let i=0; i<60 && w.player.z >= -.4; i++) w.advance(1)
  assert.ok(w.camera.position.y > 1.68 && w.camera.position.y < 1.88)
  w.advance(90)
  assert.ok(w.player.z >= -1 && w.player.z < -.95)
  assert.ok(Math.abs(w.camera.position.y - 1.88) < .001)
})

test('reduced motion retains travel without head bob and reset clears momentum', () => {
  const w = walk(['ArrowUp'], { reduce:true })
  w.advance(30)
  assert.ok(w.player.z < 0 && w.motion.stride > 0)
  assert.equal(w.camera.position.y,1.68)
  assert.equal(w.camera.rotation.z,0)
  assert.equal(w.camera.rotation.x,-.4)
  w.motion.reset(4)
  w.motion.applyCamera(w.camera,w.player,0,0)
  assert.equal(w.camera.position.y,5.68)
  assert.equal(w.motion.moving,false)
  assert.equal(w.motion.stride,0)
})
import { near } from '../src/maps/zgca/index-rects.js'

test('paths added by deferred interiors become walkable after the first outdoor query', () => {
  const paths = [{x:0,z:0,w:1,d:1}]
  assert.equal(near(paths,120,-100).length,0)
  const landing = {x:120,z:-100,w:1,d:1}
  paths.push(landing)
  assert.deepEqual(near(paths,120,-100),[landing])
})
