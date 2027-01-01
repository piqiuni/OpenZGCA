import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSceneBaseCache } from './scene-base-cache.js'

const key = n => n.toString(16).padStart(16, '0')
const send = entry => readFile(entry.glbPath, 'utf8')

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'oz-scene-base-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { cache: createSceneBaseCache(root), directory: join(root, '.scene-base-cache') }
}

async function extract(dir) {
  await writeFile(join(dir, 'base-manifest.json'), '{}')
  await writeFile(join(dir, 'base-scene.glb'), 'glTF')
}

test('scene-base coalesces formats, bounds waiters and declines distinct concurrent misses', async t => {
  const { cache } = await fixture(t)
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let calls = 0
  const first = cache(key(1), async dir => {
    calls++
    started.resolve()
    await release.promise
    await extract(dir)
  }, send)
  await started.promise
  await assert.rejects(cache(key(2), extract, send), { status: 429 })
  const readers = Array.from({ length: 15 }, () => cache(key(1), assert.fail,
    entry => readFile(entry.manifestPath, 'utf8')))
  await assert.rejects(cache(key(1), extract, send), { status: 429 })
  release.resolve()
  assert.equal(await first, 'glTF')
  assert.deepEqual(await Promise.all(readers), Array(15).fill('{}'))
  assert.equal(calls, 1)
  assert.equal(await cache(key(2), extract, send), 'glTF')
})

test('scene-base removes failed output, permits retry and only charges extraction starts', async t => {
  const { cache, directory } = await fixture(t)
  await assert.rejects(cache(key(0), async dir => {
    await writeFile(join(dir, 'base-scene.glb'), 'incomplete')
    throw new Error('extractor failed')
  }, send), /extractor failed/)
  assert.deepEqual(await readdir(directory), [])
  for (let i = 0; i < 11; i++) await cache(key(i), extract, send)
  await assert.rejects(cache(key(11), extract, send), { status: 429 })
  assert.equal(await cache(key(0), assert.fail, send), 'glTF')
})

test('scene-base evicts the oldest unpinned entry when reserving space', async t => {
  const { cache, directory } = await fixture(t)
  const start = Math.floor(Date.now() / 1000) - 100
  for (let i = 0; i < 32; i++) {
    const dir = join(directory, key(i))
    await mkdir(dir, { recursive: true })
    await extract(dir)
    await utimes(join(dir, 'base-manifest.json'), start + i, start + i)
  }
  assert.equal(await cache(key(0), assert.fail, async entry => {
    await cache(key(32), extract, send)
    return send(entry)
  }), 'glTF')
  const remaining = await readdir(directory)
  assert.equal(remaining.length, 32)
  assert.ok(!remaining.includes(key(1)))
  assert.ok(remaining.includes(key(32)))
})
