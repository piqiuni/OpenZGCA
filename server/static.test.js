import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { serve } from './static.js'

async function startFixture(t) {
  const dist = await mkdtemp(join(tmpdir(), 'openzgca-static-'))
  await mkdir(join(dist, 'assets'), { recursive: true })
  await mkdir(join(dist, 'dorm'), { recursive: true })
  const jsBody = 'export const msg = "' + 'OpenZGCA campus '.repeat(250) + '";\n'
  const smallBody = 'export const ok = true;\n'
  const webpBody = Buffer.from('RIFF' + 'x'.repeat(2048))
  const zipBody = Buffer.from('PK\x03\x04' + 'z'.repeat(2048))
  const glbBody = Buffer.from('glTF' + 'A'.repeat(4096))
  await writeFile(join(dist, 'index.html'), '<!doctype html>' + '<p>hello</p>'.repeat(180))
  await writeFile(join(dist, 'assets/app-12345678.js'), jsBody)
  await writeFile(join(dist, 'assets/tiny-12345678.js'), smallBody)
  await writeFile(join(dist, 'assets/pic-12345678.webp'), webpBody)
  await writeFile(join(dist, 'assets/arc-12345678.zip'), zipBody)
  await writeFile(join(dist, 'dorm/room.glb'), glbBody)
  const server = createServer(async (req, res) => {
    try {
      await serve(dist, req.url.split('?')[0], req, res)
    } catch (err) {
      if (!res.headersSent) res.writeHead(err.code === 'ENOENT' ? 404 : 500).end()
    }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => {
    await new Promise(done => server.close(done))
    await rm(dist, { recursive: true, force: true })
  })
  const port = server.address().port
  function get(path, { method = 'GET', headers = {} } = {}) {
    return new Promise((done, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method, headers }, async res => {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      })
      req.on('error', reject)
      req.end()
    })
  }
  return { get, jsBody, smallBody, webpBody, zipBody, glbBody }
}

test('serve negotiates br and gzip with Vary and exact round-trip decompression', async t => {
  const { get, jsBody, glbBody } = await startFixture(t)

  const br = await get('/assets/app-12345678.js', { headers: { 'accept-encoding': 'gzip, deflate, br' } })
  assert.equal(br.status, 200)
  assert.equal(br.headers['content-encoding'], 'br')
  assert.equal(br.headers.vary, 'Accept-Encoding')
  assert.ok(br.body.length < Buffer.byteLength(jsBody))
  assert.equal(brotliDecompressSync(br.body).toString('utf8'), jsBody)

  const gz = await get('/assets/app-12345678.js', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gz.status, 200)
  assert.equal(gz.headers['content-encoding'], 'gzip')
  assert.equal(gz.headers.vary, 'Accept-Encoding')
  assert.equal(gunzipSync(gz.body).toString('utf8'), jsBody)

  const raw = await get('/assets/app-12345678.js')
  assert.equal(raw.status, 200)
  assert.equal(raw.headers['content-encoding'], undefined)
  assert.equal(raw.headers.vary, 'Accept-Encoding')
  assert.equal(raw.body.toString('utf8'), jsBody)

  const glb = await get('/dorm/room.glb', { headers: { 'accept-encoding': 'br' } })
  assert.equal(glb.status, 200)
  assert.equal(glb.headers['content-encoding'], 'br')
  assert.deepEqual(brotliDecompressSync(glb.body), glbBody)
})

test('serve leaves already-compressed and tiny files raw', async t => {
  const { get, smallBody, webpBody, zipBody } = await startFixture(t)

  const tiny = await get('/assets/tiny-12345678.js', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(tiny.status, 200)
  assert.equal(tiny.headers['content-encoding'], undefined)
  assert.equal(tiny.body.toString('utf8'), smallBody)

  const webp = await get('/assets/pic-12345678.webp', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(webp.status, 200)
  assert.equal(webp.headers['content-encoding'], undefined)
  assert.deepEqual(webp.body, webpBody)

  const zip = await get('/assets/arc-12345678.zip', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(zip.status, 200)
  assert.equal(zip.headers['content-encoding'], undefined)
  assert.deepEqual(zip.body, zipBody)
})

test('serve handles ETag 304, HEAD, and Cache-Control headers', async t => {
  const { get } = await startFixture(t)

  const html = await get('/index.html', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(html.status, 200)
  assert.equal(html.headers['cache-control'], 'no-cache')
  assert.match(html.headers.etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/)

  const cached = await get('/index.html', { headers: { 'if-none-match': html.headers.etag, 'accept-encoding': 'gzip' } })
  assert.equal(cached.status, 304)
  assert.equal(cached.body.length, 0)
  assert.equal(cached.headers.etag, html.headers.etag)
  assert.equal(cached.headers.vary, 'Accept-Encoding')

  const asset = await get('/assets/app-12345678.js', { method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.equal(asset.status, 200)
  assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(asset.body.length, 0)

  const glbHead = await get('/dorm/room.glb', { method: 'HEAD' })
  assert.equal(glbHead.status, 200)
  assert.equal(glbHead.headers['cache-control'], 'public, max-age=600')
  assert.equal(glbHead.body.length, 0)
})
