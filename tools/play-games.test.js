import test from 'node:test'
import assert from 'node:assert/strict'
import { games, validateGameManifest } from '../src/games/registry.js'
import { templates } from '../src/games/catalog.js'

test('Play registry ships flagship 3D campus games and upgraded classics', () => {
  assert.deepEqual(
    games.map(g => g.id),
    [
      'campus-ski', 'campus-survival', 'campus-drive', 'campus-fpv',
      'merge-2048', 'star-miner', 'campus-pairs', 'campus-find',
    ],
  )
  assert.equal(new Set(games.map(g => g.id)).size, games.length)
  for (const manifest of games) {
    assert.equal(validateGameManifest(manifest), true)
  }
  for (const id of ['ski', 'survival', 'drive', 'fpv']) {
    assert.ok(Object.hasOwn(templates, id), `Missing 3D template ${id}`)
  }
})

test('validateGameManifest rejects invalid entries', () => {
  assert.throws(() => validateGameManifest(null))
  assert.throws(() => validateGameManifest({ id: 'Bad ID', title: 'X', category: 'C', tagline: 'T', controls: 'K', kind: 'module', mount() {} }))
  assert.throws(() => validateGameManifest({ id: 'no-mount', title: 'X', category: 'C', tagline: 'T', controls: 'K', kind: 'module' }))
  assert.throws(() => validateGameManifest({ id: 'no-html', title: 'X', category: 'C', tagline: 'T', controls: 'K', kind: 'html' }))
  assert.equal(
    validateGameManifest({ id: 'sample-html', title: 'Demo', category: '益智', tagline: 'T', controls: '点击', kind: 'html', htmlUrl: '/games/demo.html' }),
    true,
  )
})
