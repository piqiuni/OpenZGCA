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

test('scene-base enforces per-client rate limit without starving another client', async t => {
  const { cache } = await fixture(t)
  for (let i = 0; i < 4; i++) {
    await cache(key(i), extract, send, { clientKey: 'ip:10.0.0.1' })
  }
  await assert.rejects(cache(key(4), extract, send, { clientKey: 'ip:10.0.0.1' }), { status: 429 })
  assert.equal(await cache(key(0), assert.fail, send, { clientKey: 'ip:10.0.0.1' }), 'glTF')
  assert.equal(await cache(key(4), extract, send, { clientKey: 'ip:10.0.0.2' }), 'glTF')
})

test('scene-base evicts by maxBytes and reports observable stats', async t => {
  const root = await mkdtemp(join(tmpdir(), 'oz-scene-base-bytes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cache = createSceneBaseCache(root, { maxBytes: 120, maxEntries: 32, maxStartsPerMinute: 20, maxClientStartsPerMinute: 20 })
  const bigExtract = async dir => {
    await writeFile(join(dir, 'base-manifest.json'), JSON.stringify({ pad: 'a'.repeat(40) }))
    await writeFile(join(dir, 'base-scene.glb'), 'g'.repeat(50))
  }
  await cache(key(1), bigExtract, send, { clientKey: 'u1' })
  const s1 = cache.stats()
  assert.equal(s1.entries, 1)
  assert.equal(s1.maxBytes, 120)
  assert.ok(s1.bytes > 90 && s1.bytes <= 120)
  await cache(key(2), bigExtract, send, { clientKey: 'u1' })
  const s2 = cache.stats()
  assert.equal(s2.entries, 1)
  assert.ok(s2.bytes <= 120)
  const remaining = await readdir(join(root, '.scene-base-cache'))
  assert.deepEqual(remaining, [key(2)])
})

test('scene-base returns 401 when auth is requested or required without login', async t => {
  const { createServer, request } = await import('node:http')
  const { createApi } = await import('./local.js')
  const root = await mkdtemp(join(tmpdir(), 'oz-scene-base-auth-'))
  const api = createApi(root, { identity: async () => ({ id: null, login: null, local: false, reviewer: false }) }, { error() {} }, 'public')
  const server = createServer((req, res) => api(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const prev = process.env.OPENZGCA_SCENE_BASE_AUTH
  t.after(async () => {
    if (prev === undefined) delete process.env.OPENZGCA_SCENE_BASE_AUTH
    else process.env.OPENZGCA_SCENE_BASE_AUTH = prev
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const get = headers => new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: server.address().port, path: '/api/scene-base', headers }, async res => {
      const chunks = []
      for await (const chunk of res) chunks.push(chunk)
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(await get({ authorization: 'Bearer invalid' }), 401)
  process.env.OPENZGCA_SCENE_BASE_AUTH = '1'
  assert.equal(await get({}), 401)
})
