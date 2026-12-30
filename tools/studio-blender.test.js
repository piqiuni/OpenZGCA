import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js'
import { buildBlenderPackageFiles, createBlenderZipBytes } from '../src/studio-blender.js'
import { SEQUENCE_PRESETS } from '../src/studio-camera.js'

test('Blender package contains valid JSON, coordinate conversion, and runnable Python syntax', () => {
  const options = {
    projectName: 'Unit Test Sequence',
    keyframes: SEQUENCE_PRESETS[0].keyframes,
    lighting: { time: 1, season: 1 },
    look: 'warm',
    exposure: 1.15,
    render: { engine: 'CYCLES', width: 1920, height: 1080, fps: 24, samples: 64, format: 'MP4' },
  }
  const files = buildBlenderPackageFiles(options)
  for (const name of ['camera.json', 'lighting.json', 'render.json', 'build_scene.py', 'render.py', 'render.bat', 'render.sh', 'README.md']) {
    assert.ok(files[name] && files[name].length > 0, `missing ${name}`)
  }

  const cam = JSON.parse(files['camera.json'])
  assert.equal(cam.sensor_width_mm, 36)
  assert.equal(cam.sensor_fit, 'AUTO')
  assert.ok(cam.frames.length >= 24)
  // Verify exact (x, y, z)_three -> (x, -z, y)_blender mapping on frame 0
  const [tx, ty, tz] = cam.frames[0].position_three
  const [bx, by, bz] = cam.frames[0].position_blender
  assert.ok(Math.abs(bx - tx) < 1e-3)
  assert.ok(Math.abs(by - (-tz)) < 1e-3)
  assert.ok(Math.abs(bz - ty) < 1e-3)

  const light = JSON.parse(files['lighting.json'])
  assert.equal(light.time, 'dusk')
  assert.equal(light.season, 'autumn')

  const render = JSON.parse(files['render.json'])
  assert.equal(render.engine, 'CYCLES')
  assert.equal(render.samples, 64)

  const zipBytes = createBlenderZipBytes(options)
  const unpacked = unzipSync(zipBytes)
  assert.deepEqual(Object.keys(unpacked).sort(), Object.keys(files).sort())
  assert.equal(strFromU8(unpacked['render.json']), files['render.json'])

  // Validate Python syntax using ast.parse when Python is installed.
  for (const pyName of ['build_scene.py', 'render.py']) {
    const pyCheck = spawnSync('python', [
      '-c',
      'import ast, sys; ast.parse(sys.stdin.read())',
    ], { input: files[pyName], encoding: 'utf8' })
    if (pyCheck.error?.code !== 'ENOENT') {
      assert.equal(pyCheck.status, 0, `${pyName} syntax error: ${pyCheck.stderr}`)
    }
  }
})
