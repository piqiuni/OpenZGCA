import test from 'node:test'
import assert from 'node:assert/strict'
import { games, validateGameManifest } from '../src/games/registry.js'

test('Play registry ships exactly the 4 existing builtin games', () => {
  assert.deepEqual(
    games.map(g => g.id),
    ['merge-2048', 'star-miner', 'campus-pairs', 'campus-find'],
  )
  assert.equal(new Set(games.map(g => g.id)).size, games.length)
  for (const manifest of games) {
    assert.equal(validateGameManifest(manifest), true)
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
