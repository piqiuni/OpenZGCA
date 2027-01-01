import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  buildLabExperimentFiles,
  parseLabRunResults,
} from '../src/lab-bundle.js'

// Run the exported CLI in an isolated Python interpreter. The clock deliberately
// differs from the requested dt, as it can on a quantized physics timeline.
const runtime = `
import runpy, sys
from types import SimpleNamespace
from pathlib import Path
mode = sys.argv.pop(1)
class SimulationApp:
    def __init__(self, options):
        assert options["headless"]
    def is_running(self):
        return True
    def close(self):
        print("closed")

class World:
    def __init__(self, **kwargs):
        assert kwargs["physics_dt"] == 0.02
    def reset(self):
        self.current_time_step_index = 1
        self.current_time = 0.025
    def step(self, render):
        assert not render
        if mode != "stalled":
            self.current_time_step_index += 1
            self.current_time += 0.025

def open_stage(path):
    assert Path(path).resolve() == Path("campus.usda").resolve()
    return mode != "rejected"

if mode != "no-sdk":
    sys.modules["isaacsim"] = SimpleNamespace(SimulationApp=SimulationApp)
    sys.modules["isaacsim.core.api"] = SimpleNamespace(World=World)
    sys.modules["isaacsim.core.utils.stage"] = SimpleNamespace(open_stage=open_stage, is_stage_loading=lambda: False)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")
`

function run(t, mode) {
  const dir = mkdtempSync(join(tmpdir(), 'openzgca-lab-runner-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = buildLabExperimentFiles({
    sceneUsdPath: 'campus.usda', seed: 0, episodes: 2, dt: 0.02, metrics: ['success_rate', 'spl'],
  })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  if (mode !== 'missing') writeFileSync(join(dir, 'campus.usda'), '#usda 1.0\n')
  const cli = spawnSync('python', [
    '-I', '-S', '-c', runtime, mode, 'run_experiment_template.py', '--headless', '--steps-per-episode', '3',
  ], { cwd: dir, encoding: 'utf8', timeout: 15000 })
  if (cli.error?.code === 'ENOENT') return t.skip('Python is not installed')
  assert.ifError(cli.error)
  assert.equal(cli.status, mode === 'ok' ? 0 : 1, cli.stderr || cli.stdout)
  if (!['missing', 'no-sdk'].includes(mode)) assert.match(cli.stdout, /closed/)
  return JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
}

test('Lab runner measures the physics clock across resets without inventing task scores', t => {
  const result = run(t, 'ok')
  if (!result) return
  const [imported] = parseLabRunResults(result)
  assert.equal(imported.status, 'completed')
  assert.equal(imported.metrics.episodes_completed, 2)
  assert.equal(imported.metrics.steps, 6)
  assert.equal(imported.metrics.sim_time_sec, 0.15)
  assert.equal(imported.metrics.success_rate, null)
  assert.equal(imported.metrics.spl, null)
  assert.equal(imported.seed, 0)
  assert.equal(result.config.sceneUsdPath, 'campus.usda')
  assert.equal(result.steps_per_episode, 3)
  assert.equal(result.config.physics.dt, 0.02)
  assert.deepEqual(imported.failures, [])
})

for (const [mode, error] of [
  ['missing', /sceneUsdPath/],
  ['no-sdk', /Isaac Sim/],
  ['rejected', /campus\.usda/],
  ['stalled', /physics/i],
]) {
  test(`Lab runner exits nonzero and records the cause: ${mode}`, t => {
    const result = run(t, mode)
    if (!result) return
    assert.equal(result.status, 'failed')
    assert.match(result.failures.join(' '), error)
    assert.equal(result.metrics.episodes_completed, 0)
    assert.equal(result.metrics.success_rate, null)
  })
}
