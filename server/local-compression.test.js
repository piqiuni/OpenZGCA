import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { createApi } from './local.js'

async function startApiFixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'openzgca-api-comp-'))
  const api = createApi(dataDir, null, { error() {} }, 'local')
  const server = createServer(async (req, res) => {
    await api(req, res, () => {
      res.writeHead(404).end()
    })
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => {
    await new Promise(done => server.close(done))
    await rm(dataDir, { recursive: true, force: true })
  })
  const port = server.address().port
  function get(path, { method = 'GET', headers = {} } = {}) {
    return new Promise((done, reject) => {
      const req = request({
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: { host: `127.0.0.1:${port}`, ...headers },
      }, async res => {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      })
      req.on('error', reject)
      req.end()
    })
  }
  return { get }
}

test('API compresses large JSON responses with br/gzip and preserves HEAD semantics', async t => {
  const { get } = await startApiFixture(t)

  const raw = await get('/api/spaces')
  assert.equal(raw.status, 200)
  assert.equal(raw.headers['content-encoding'], undefined)
  assert.equal(raw.headers.vary, 'Accept-Encoding')
  const expected = JSON.parse(raw.body.toString('utf8'))
  assert.ok(raw.body.length > 50_000)

  const br = await get('/api/spaces', { headers: { 'accept-encoding': 'gzip, br' } })
  assert.equal(br.status, 200)
  assert.equal(br.headers['content-encoding'], 'br')
  assert.equal(br.headers.vary, 'Accept-Encoding')
  assert.ok(br.body.length < raw.body.length * 0.35)
  assert.deepEqual(JSON.parse(brotliDecompressSync(br.body).toString('utf8')), expected)

  const gz = await get('/api/spaces', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gz.status, 200)
  assert.equal(gz.headers['content-encoding'], 'gzip')
  assert.equal(gz.headers.vary, 'Accept-Encoding')
  assert.ok(gz.body.length < raw.body.length * 0.35)
  assert.deepEqual(JSON.parse(gunzipSync(gz.body).toString('utf8')), expected)

  const head = await get('/api/spaces', { method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.equal(head.status, 200)
  assert.equal(head.headers['content-encoding'], 'br')
  assert.equal(head.headers.vary, 'Accept-Encoding')
  assert.equal(head.body.length, 0)
  assert.ok(Number(head.headers['content-length']) > 0)

  const tiny = await get('/api/me', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(tiny.status, 200)
  assert.equal(tiny.headers['content-encoding'], undefined)
})
