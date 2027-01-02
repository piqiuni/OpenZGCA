import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js'
import {
  LAB_TEMPLATES,
  USD_PIPELINE_COMMANDS,
  buildExampleResultTemplate,
  buildExperimentConfig,
  buildLabExperimentFiles,
  buildLabExperimentZipBytes,
  parseLabRunResults,
  runsToMarkdownReport,
} from '../src/lab-bundle.js'

test('Lab templates and USD commands point to real repository pipeline', () => {
  assert.ok(LAB_TEMPLATES.length >= 5)
  assert.ok(USD_PIPELINE_COMMANDS.some(c => c.command.includes('tools/usd/optimize_usd.py')))
  assert.ok(USD_PIPELINE_COMMANDS.some(c => c.command.includes('tools/usd/validate_usd.py')))
  assert.ok(USD_PIPELINE_COMMANDS.some(c => c.command.includes('tools/usd/sync_usd_ssh.py')))
})

test('Lab experiment ZIP contains valid config, schema, and Python runner syntax', () => {
  const cfg = buildExperimentConfig({
    name: 'Campus Nav Test',
    templateId: 'zgca-campus-usd',
    seed: 123,
    episodes: 50,
    dt: 0.01,
    metrics: ['success_rate', 'spl'],
  })
  const files = buildLabExperimentFiles(cfg)
  for (const name of ['experiment.json', 'run_experiment_template.py', 'result_schema.json', 'README.md']) {
    assert.ok(files[name] && files[name].length > 0, `missing ${name}`)
  }
  const unpacked = unzipSync(buildLabExperimentZipBytes(cfg))
  assert.deepEqual(Object.keys(unpacked).sort(), Object.keys(files).sort())
  const parsedCfg = JSON.parse(strFromU8(unpacked['experiment.json']))
  assert.equal(parsedCfg.seed, 123)
  assert.equal(parsedCfg.physics.upAxis, 'Z')

  const pyCheck = spawnSync('python', [
    '-c',
    'import ast, sys; ast.parse(sys.stdin.buffer.read().decode("utf-8"))',
  ], { input: files['run_experiment_template.py'], encoding: 'utf8' })
  if (pyCheck.error?.code !== 'ENOENT') {
    assert.equal(pyCheck.status, 0, `run_experiment_template.py syntax error: ${pyCheck.stderr}`)
  }
})

test('Lab result parser accepts template output and generates Markdown report without mock defaults', () => {
  const sample = buildExampleResultTemplate()
  assert.equal(sample.metrics.success_rate, null)

  const imported = parseLabRunResults(JSON.stringify({
    id: 'real-run-1',
    name: 'Nav Baseline',
    template: 'zgca-campus-usd',
    seed: 42,
    metrics: { success_rate: 0.78, spl: 0.64 },
  }))
  assert.equal(imported.length, 1)
  assert.equal(imported[0].metrics.success_rate, 0.78)

  const md = runsToMarkdownReport(imported)
  assert.ok(md.includes('Nav Baseline'))
  assert.ok(md.includes('0.78'))
  assert.ok(runsToMarkdownReport([]).includes('暂无已导入'))
})

test('Lab run details never interpolate imported fields into HTML', () => {
  const workbench = readFileSync(new URL('../src/lab-workbench.js', import.meta.url), 'utf8')
  const payload = {
    id: '<mark>id</mark>',
    name: '<mark>name</mark>',
    status: '<mark>status</mark>',
    metrics: { '<mark>key</mark>': '<mark>value</mark>' },
    failures: ['<svg onload=alert(1)>'],
  }
  const [imported] = parseLabRunResults(JSON.stringify(payload))
  for (const [key, value] of Object.entries(payload)) assert.deepEqual(imported[key], value)
  for (const field of ['id', 'name', 'status']) {
    assert.match(workbench, new RegExp(`textContent\\s*=\\s*run\\.${field}\\b`))
  }
  assert.match(workbench, /run\.failures/)
  assert.match(workbench, /li\.textContent\s*=/)
  assert.doesNotMatch(workbench, /innerHTML\s*=\s*`[^`]*\$\{[^}]*(?:\brun\.|\berr\b)/)
})
