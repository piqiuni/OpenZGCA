import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  EXPORT_PRESETS,
  LOOK_PRESETS,
  SEQUENCE_PRESETS,
  applyEasing,
  buildTimeline,
  centripetalCatmullRom,
  formatTimecode,
  fovFromLens,
  generatePresetMove,
  lensFromFov,
  parseProject,
  poseFromOrbit,
  sampleCameraAtTime,
  sampleTrajectoryPoints,
  serializeProject,
  threeToBlenderPosition,
} from '../src/studio-camera.js'

test('fovFromLens and lensFromFov round-trip for landscape and portrait aspects', () => {
  for (const aspect of [16 / 9, 1920 / 804, 1, 9 / 16]) {
    for (const lens of [20, 28, 35, 50, 85]) {
      const fov = fovFromLens(lens, aspect)
      const back = lensFromFov(fov, aspect)
      assert.ok(Math.abs(back - lens) < 1e-6, `aspect=${aspect} lens=${lens} got ${back}`)
    }
  }
})

test('applyEasing respects endpoints and monotonicity', () => {
  for (const mode of ['smooth', 'cinematic', 'linear', 'easeIn', 'easeOut']) {
    assert.equal(applyEasing(0, mode), 0)
    assert.equal(applyEasing(1, mode), 1)
    assert.ok(applyEasing(0.25, mode) <= applyEasing(0.75, mode))
  }
})

test('centripetalCatmullRom avoids NaN on coincident control points', () => {
  const p = [10, 5, -20]
  const out = centripetalCatmullRom(p, p, p, p, 0.5)
  assert.ok(out.every(Number.isFinite))
  assert.deepEqual(out, p)
})

test('poseFromOrbit matches Three.js spherical coordinates and threeToBlenderPosition matches USD transform', () => {
  const pose = poseFromOrbit([12, 4, -30], [0, 0, 100])
  assert.ok(Math.abs(pose.position[0] - 12) < 1e-6)
  assert.ok(Math.abs(pose.position[1] - 4) < 1e-6)
  assert.ok(Math.abs(pose.position[2] - 70) < 1e-6)
  assert.deepEqual(threeToBlenderPosition([10, 20, -30]), [10, 30, 20])
})

test('timeline sampling hits keyframes, honours holds, and clamps boundaries', () => {
  const keyframes = [
    { id: 'a', name: 'A', position: [0, 10, 0], target: [0, 0, 0], lens: 24, roll: 0, duration: 4, hold: 0, easing: 'linear' },
    { id: 'b', name: 'B', position: [10, 10, 0], target: [0, 0, 0], lens: 50, roll: 5, duration: 4, hold: 2, easing: 'linear' },
    { id: 'c', name: 'C', position: [20, 10, 0], target: [0, 0, 0], lens: 35, roll: 0, duration: 4, hold: 0, easing: 'linear' },
  ]
  const tl = buildTimeline(keyframes)
  assert.equal(tl.totalDuration, 10)
  const s0 = sampleCameraAtTime(keyframes, -5)
  assert.deepEqual(s0.position, [0, 10, 0])
  assert.equal(s0.lens, 24)
  const holdMid = sampleCameraAtTime(keyframes, 5)
  assert.deepEqual(holdMid.position, [10, 10, 0])
  assert.equal(holdMid.lens, 50)
  const sEnd = sampleCameraAtTime(keyframes, 99)
  assert.deepEqual(sEnd.position, [20, 10, 0])
  const traj = sampleTrajectoryPoints(keyframes, 12)
  assert.equal(traj.length, 25)
  assert.ok(traj.every(p => p.every(Number.isFinite)))
})

test('presets, preset move generators, and project serialization are valid', () => {
  assert.equal(EXPORT_PRESETS.length, 6)
  assert.ok(EXPORT_PRESETS.every(p => p.width % 2 === 0 && p.height % 2 === 0))
  assert.ok(LOOK_PRESETS.length >= 5)
  assert.ok(SEQUENCE_PRESETS.length >= 5)
  for (const kind of ['orbit', 'dive', 'dolly-in', 'dolly-out', 'truck', 'timelapse']) {
    const seq = generatePresetMove(kind, [10, 30, 80], [0, 4, 0], 35)
    assert.ok(seq.length >= 2)
    assert.ok(seq.every(k => k.position.every(Number.isFinite) && k.target.every(Number.isFinite)))
  }
  const project = serializeProject({
    name: 'Test Short',
    lighting: { time: 1, season: 2 },
    look: 'cinema',
    exposure: 1.2,
    presetId: 'scope24',
    keyframes: SEQUENCE_PRESETS[0].keyframes,
  })
  const parsed = parseProject(JSON.stringify(project))
  assert.equal(parsed.name, 'Test Short')
  assert.equal(parsed.lighting.time, 1)
  assert.equal(parsed.lighting.season, 2)
  assert.equal(parsed.keyframes.length, SEQUENCE_PRESETS[0].keyframes.length)
  assert.equal(formatTimecode(65.4), '01:05.4')
})
