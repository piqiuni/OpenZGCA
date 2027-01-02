import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { buildCommunityServer, guestHost } from './guest.js'
import { createApi } from './local.js'
import { serve } from './static.js'

const here = dirname(fileURLToPath(import.meta.url))
const realGlb = join(here, '..', 'public', 'dorm', 'c3-public.glb')

function http(port, path, { method = 'GET', headers = {}, host = `127.0.0.1:${port}` } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers: { host, ...headers } }, async res => {
      const chunks = []
      for await (const chunk of res) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body.toString('utf8')) })
    })
    req.on('error', reject)
    req.end()
  })
}

async function glbFixture(path) {
  try {
    await copyFile(realGlb, path)
  } catch {
    const body = Buffer.alloc(300_000)
    for (let i = 0; i < body.length; i += 1) body[i] = (i * 31 + (i >> 7)) & 0x3f
    body.write('glTF')
    await writeFile(path, body)
  }
  return readFile(path)
}

async function startCommunity(t) {
  const root = await mkdtemp(join(tmpdir(), 'oz-delivery-'))
  const dist = join(root, 'dist')
  const data = join(root, '.local', 'community')
  await mkdir(join(dist, 'tutorial'), { recursive: true })
  await mkdir(join(data, 'files', 'pub1'), { recursive: true })
  await mkdir(join(data, 'files', 'priv1'), { recursive: true })
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>x</title>')
  const video = Buffer.alloc(5000)
  for (let i = 0; i < video.length; i += 1) video[i] = i % 251
  await writeFile(join(dist, 'tutorial', 'co-building-tutorial.mp4'), video)
  await writeFile(join(dist, 'tutorial', 'clip.webm'), video)
  const raw = await glbFixture(join(data, 'files', 'pub1', 'key1'))
  await copyFile(join(data, 'files', 'pub1', 'key1'), join(data, 'files', 'priv1', 'key2'))
  const now = new Date().toISOString()
  const base = { place: 'gate', scope: 'exterior', openSource: true, kind: '建模', createdAt: now, updatedAt: now, submission: '', point: null }
  await writeFile(join(data, 'tasks.json'), JSON.stringify([
    {
      ...base, id: 'pub1', title: '公开模型', description: '已通过审核的公开模型，用于验证交付头部。', status: 'done',
      owner: 'tester', ownerId: 'u1', modelUrl: '/api/files/pub1/key1',
      files: [{ name: '模型 v1.glb', type: 'model/gltf-binary', size: raw.length, url: '/api/files/pub1/key1', role: 'submission', uploaderId: 'u1', openSource: true }],
    },
    {
      ...base, id: 'priv1', title: '待审模型', description: '尚未通过审核，文件只允许审核员读取。', status: 'review',
      owner: 'tester', ownerId: 'u1', modelUrl: '/api/files/priv1/key2',
      files: [{ name: 'draft.glb', type: 'model/gltf-binary', size: raw.length, url: '/api/files/priv1/key2', role: 'submission', uploaderId: 'u1', openSource: false }],
    },
    { ...base, id: 'open1', title: '补拍入口', description: '开放任务用于验证健康指标。', kind: '采集', status: 'open', owner: null, files: [] },
  ]))
  const server = await buildCommunityServer(root)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const port = server.address().port
  return { root, data, raw, video, port, get: (path, options) => http(port, path, options) }
}

test('loopback direct visit serves the public API but never grants admin', async t => {
  const { get, data, port } = await startCommunity(t)
  const me = await get('/api/me')
  assert.equal(me.status, 200)
  assert.equal(me.json().reviewer, false)
  assert.match(me.headers['cache-control'], /no-store/)
  assert.equal(me.headers.etag, undefined)
  const cookie = me.headers['set-cookie']?.[0].split(';')[0]
  assert.match(cookie, /^openzgca-lan-guest=/)
  assert.equal((await get('/api/tasks')).status, 200)
  assert.equal((await get('/api/spaces')).status, 200)
  assert.equal((await get('/api/tasks', { method: 'HEAD' })).status, 200)
  assert.equal((await get('/api/files/pub1/key1')).status, 200)
  assert.equal((await get('/api/files/priv1/key2')).status, 404, 'draft files stay hidden from non-reviewers')
  assert.equal((await get('/api/nope')).status, 404)

  const origin = `http://127.0.0.1:${port}`
  for (const path of ['/api/tasks/priv1/approve', '/api/tasks/open1/claim']) {
    const res = await new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method: 'POST',
        headers: { host: `127.0.0.1:${port}`, origin, 'content-length': 0 } }, async r => {
        for await (const chunk of r) void chunk
        resolve(r.statusCode)
      })
      req.on('error', reject)
      req.end()
    })
    assert.ok(res >= 400, `${path} must not execute without /api/community/, got ${res}`)
  }
  const tasks = JSON.parse(await readFile(join(data, 'tasks.json'), 'utf8'))
  assert.equal(tasks.find(task => task.id === 'priv1').status, 'review')
  // The reviewer entry point is unchanged: /api/community/* on loopback.
  assert.equal((await get('/api/community/me')).json().reviewer, true)
  assert.equal((await get('/api/community/files/priv1/key2')).status, 200)
})

test('public approved GLB gets ETag/304, immutable caching, br/gzip savings and byte ranges', async t => {
  const { get, raw } = await startCommunity(t)
  const url = '/api/files/pub1/key1'
  const plain = await get(url)
  assert.equal(plain.status, 200)
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(plain.headers['accept-ranges'], 'bytes')
  assert.equal(plain.headers.vary, 'Accept-Encoding')
  assert.equal(plain.headers['content-type'], 'model/gltf-binary')
  assert.match(plain.headers['content-disposition'], /^inline; filename\*=UTF-8''/)
  assert.match(plain.headers.etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/)
  assert.deepEqual(plain.body, raw)

  const download = await get(`${url}?download=1`, { method: 'HEAD' })
  assert.match(download.headers['content-disposition'], /^attachment; filename\*=UTF-8''/)

  const cached = await get(url, { headers: { 'if-none-match': plain.headers.etag } })
  assert.equal(cached.status, 304)
  assert.equal(cached.body.length, 0)
  assert.equal(cached.headers.etag, plain.headers.etag)
  assert.equal(cached.headers['cache-control'], 'public, max-age=31536000, immutable')

  const br = await get(url, { headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(br.status, 200)
  assert.equal(br.headers['content-encoding'], 'br')
  assert.equal(Number(br.headers['content-length']), br.body.length)
  assert.deepEqual(brotliDecompressSync(br.body), raw)
  const gz = await get(url, { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gz.headers['content-encoding'], 'gzip')
  assert.deepEqual(gunzipSync(gz.body), raw)
  assert.ok(br.body.length < raw.length && gz.body.length < raw.length)
  const head = await get(url, { method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.equal(head.headers['content-encoding'], 'br')
  assert.equal(Number(head.headers['content-length']), br.body.length)
  assert.equal(head.body.length, 0)
  t.diagnostic(`GLB raw=${raw.length} br=${br.body.length} (${(br.body.length / raw.length * 100).toFixed(1)}%) gzip=${gz.body.length} (${(gz.body.length / raw.length * 100).toFixed(1)}%)`)

  const part = await get(url, { headers: { range: 'bytes=0-63', 'accept-encoding': 'br' } })
  assert.equal(part.status, 206)
  assert.equal(part.headers['content-encoding'], undefined)
  assert.equal(part.headers['content-range'], `bytes 0-63/${raw.length}`)
  assert.equal(part.body.length, 64)
  assert.deepEqual(part.body, raw.subarray(0, 64))
  const tail = await get(url, { headers: { range: 'bytes=-16' } })
  assert.equal(tail.status, 206)
  assert.deepEqual(tail.body, raw.subarray(raw.length - 16))
  const beyond = await get(url, { headers: { range: `bytes=${raw.length}-` } })
  assert.equal(beyond.status, 416)
  assert.equal(beyond.headers['content-range'], `bytes */${raw.length}`)

  const health = (await get('/api/health')).json()
  assert.ok(health.compressionCacheBytes > 0 && health.compressionCacheBytes <= 32 * 1024 * 1024)
})

test('unapproved and private files keep private, no-store', async t => {
  const { get, raw } = await startCommunity(t)
  const res = await get('/api/community/files/priv1/key2', { headers: { 'accept-encoding': 'br' } })
  assert.equal(res.status, 200)
  assert.equal(res.headers['cache-control'], 'private, no-store')
  assert.match(res.headers['content-disposition'], /^attachment;/)
  assert.deepEqual(brotliDecompressSync(res.body), raw)
  const revalidated = await get('/api/community/files/priv1/key2', { headers: { 'if-none-match': res.headers.etag } })
  assert.equal(revalidated.status, 304)
  assert.equal(revalidated.headers['cache-control'], 'private, no-store')
})

test('JSON read APIs use ETag/304 and /api/health reports delivery gauges', async t => {
  const { get } = await startCommunity(t)
  for (const path of ['/api/tasks', '/api/spaces']) {
    const first = await get(path)
    assert.equal(first.status, 200)
    assert.match(first.headers.etag, /^W\/"[\w-]+"$/)
    assert.equal(first.headers['cache-control'], 'private, no-cache')
    const again = await get(path, { headers: { 'if-none-match': first.headers.etag, 'accept-encoding': 'br' } })
    assert.equal(again.status, 304, path)
    assert.equal(again.body.length, 0)
    assert.equal(again.headers.etag, first.headers.etag)
    const stale = await get(path, { headers: { 'if-none-match': 'W/"stale"' } })
    assert.equal(stale.status, 200)
    assert.deepEqual(stale.body, first.body)
  }
  const health = (await get('/api/health')).json()
  assert.equal(health.ok, true)
  assert.equal(health.mode, 'community')
  assert.equal(typeof health.uptime, 'number')
  assert.equal(typeof health.uptimeSec, 'number')
  assert.equal(health.publicModels, 1)
  assert.equal(health.openTasks, 1)
  assert.equal(typeof health.compressionCacheBytes, 'number')
  assert.equal(health.token, undefined)
})

test('plain local /api/health keeps its four-field contract unless ?detail=1', async t => {
  const root = await mkdtemp(join(tmpdir(), 'oz-health-'))
  const api = createApi(root, null, { error() {} }, 'local')
  const server = createServer((req, res) => api(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const port = server.address().port
  const basic = (await http(port, '/api/health')).json()
  assert.deepEqual(Object.keys(basic).sort(), ['mode', 'ok', 'uptime', 'version'])
  const detail = (await http(port, '/api/health?detail=1')).json()
  for (const key of ['uptimeSec', 'publicModels', 'openTasks', 'compressionCacheBytes']) assert.ok(key in detail, key)
  assert.equal(detail.openTasks, 4)
})

test('static server supports single byte ranges on media and GLB files', async t => {
  const dist = await realpath(await mkdtemp(join(tmpdir(), 'oz-range-')))
  const body = Buffer.alloc(8192)
  for (let i = 0; i < body.length; i += 1) body[i] = i % 253
  for (const name of ['clip.mp4', 'model.glb']) await writeFile(join(dist, name), body)
  const server = createServer(async (req, res) => {
    try { await serve(dist, req.url.split('?')[0], req, res) }
    catch { if (!res.headersSent) res.writeHead(404).end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(dist, { recursive: true, force: true })
  })
  const { port } = server.address()
  for (const name of ['/clip.mp4', '/model.glb']) {
    const full = await http(port, name, { headers: { 'accept-encoding': 'br' } })
    assert.equal(full.headers['accept-ranges'], 'bytes')
    const part = await http(port, name, { headers: { range: 'bytes=100-199', 'accept-encoding': 'br' } })
    assert.equal(part.status, 206, name)
    assert.equal(part.headers['content-range'], 'bytes 100-199/8192')
    assert.equal(part.headers['content-length'], '100')
    assert.equal(part.headers['content-encoding'], undefined)
    assert.deepEqual(part.body, body.subarray(100, 200))
    const open = await http(port, name, { headers: { range: 'bytes=8000-' } })
    assert.equal(open.status, 206)
    assert.deepEqual(open.body, body.subarray(8000))
    const clamped = await http(port, name, { headers: { range: 'bytes=8000-99999' } })
    assert.equal(clamped.headers['content-range'], 'bytes 8000-8191/8192')
    const unsat = await http(port, name, { headers: { range: 'bytes=9000-9100' } })
    assert.equal(unsat.status, 416)
    assert.equal(unsat.headers['content-range'], 'bytes */8192')
    const headRange = await http(port, name, { method: 'HEAD', headers: { range: 'bytes=0-9' } })
    assert.equal(headRange.status, 206)
    assert.equal(headRange.body.length, 0)
    const multi = await http(port, name, { headers: { range: 'bytes=0-1,5-6' } })
    assert.equal(multi.status, 200, 'multi-range is ignored per RFC 9110')
    const junk = await http(port, name, { headers: { range: 'items=0-1' } })
    assert.equal(junk.status, 200)
  }
})

test('tutorial media is on the public allowlist, with ranges', async t => {
  const { get, video } = await startCommunity(t)
  const host = guestHost
  const res = await get('/tutorial/co-building-tutorial.mp4', { host })
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'video/mp4')
  assert.equal(res.headers['accept-ranges'], 'bytes')
  assert.deepEqual(res.body, video)
  const part = await get('/tutorial/co-building-tutorial.mp4', { host, headers: { range: 'bytes=10-19' } })
  assert.equal(part.status, 206)
  assert.deepEqual(part.body, video.subarray(10, 20))
  assert.equal((await get('/tutorial/clip.webm', { host })).status, 200)
  assert.equal((await get('/tutorial/secret.exe', { host })).status, 404)
  assert.equal((await get('/tutorial/sub/clip.webm', { host })).status, 404)
})
