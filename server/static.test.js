import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdir, mkdtemp, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { serve } from './static.js'

async function startFixture(t) {
  const dist = await realpath(await mkdtemp(join(tmpdir(), 'openzgca-static-')))
  await mkdir(join(dist, 'assets'), { recursive: true })
  await mkdir(join(dist, 'dorm'), { recursive: true })
  await mkdir(join(dist, 'templates'), { recursive: true })
  const jsBody = 'export const msg = "' + 'OpenZGCA campus '.repeat(250) + '";\n'
  const smallBody = 'export const ok = true;\n'
  const webpBody = Buffer.from('RIFF' + 'x'.repeat(2048))
  const zipBody = Buffer.from('PK\x03\x04' + 'z'.repeat(2048))
  const glbBody = Buffer.from('glTF' + 'A'.repeat(4096))
  await writeFile(
    join(dist, 'index.html'),
    '<!doctype html><head>' +
      '<script type="module" crossorigin src="/assets/app-12345678.js"></script>' +
      '<link rel="stylesheet" crossorigin href="/assets/app-12345678.css">' +
      '</head>' +
      '<p>hello</p>'.repeat(180),
  )
  await writeFile(join(dist, 'assets/app-12345678.js'), jsBody)
  await writeFile(join(dist, 'assets/app-12345678.css'), 'body{margin:0}\n'.repeat(80))
  await writeFile(join(dist, 'assets/tiny-12345678.js'), smallBody)
  await writeFile(join(dist, 'assets/pic-12345678.webp'), webpBody)
  await writeFile(join(dist, 'assets/arc-12345678.zip'), zipBody)
  await writeFile(join(dist, 'dorm/room.glb'), glbBody)
  await writeFile(join(dist, 'templates/asset-v1.json'), JSON.stringify({ ok: true }))
  await writeFile(join(dist, 'templates/asset-v1.txt'), 'template notes\n')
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

test('serve handles ETag 304, HEAD, Tier 0 CDN cache, and Early Hints Link headers', async t => {
  const { get } = await startFixture(t)

  const html = await get('/index.html', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(html.status, 200)
  assert.equal(html.headers['cache-control'], 'no-cache')
  assert.equal(html.headers['cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(html.headers['cloudflare-cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(
    html.headers.link,
    '</assets/app-12345678.css>; rel=preload; as=style; crossorigin, </assets/app-12345678.js>; rel=modulepreload; crossorigin',
  )
  assert.match(html.headers.etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/)

  const rootHead = await get('/', { method: 'HEAD', headers: { 'accept-encoding': 'gzip' } })
  assert.equal(rootHead.status, 200)
  assert.equal(rootHead.headers['cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(rootHead.headers['cloudflare-cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(rootHead.headers.link, html.headers.link)

  const cached = await get('/index.html', { headers: { 'if-none-match': html.headers.etag, 'accept-encoding': 'gzip' } })
  assert.equal(cached.status, 304)
  assert.equal(cached.body.length, 0)
  assert.equal(cached.headers.etag, html.headers.etag)
  assert.equal(cached.headers['cache-control'], 'no-cache')
  assert.equal(cached.headers['cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(cached.headers['cloudflare-cdn-cache-control'], 'public, max-age=300, stale-while-revalidate=3600')
  assert.equal(cached.headers.vary, 'Accept-Encoding')

  const asset = await get('/assets/app-12345678.js', { method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.equal(asset.status, 200)
  assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(asset.headers['cdn-cache-control'], undefined)
  assert.equal(asset.body.length, 0)

  const glbHead = await get('/dorm/room.glb', { method: 'HEAD' })
  assert.equal(glbHead.status, 200)
  assert.equal(glbHead.headers['cache-control'], 'public, max-age=600, stale-while-revalidate=86400')
  assert.equal(glbHead.headers['cdn-cache-control'], 'public, max-age=3600, stale-while-revalidate=86400')
  assert.equal(glbHead.body.length, 0)

  const tplJson = await get('/templates/asset-v1.json', { method: 'HEAD' })
  assert.equal(tplJson.status, 200)
  assert.equal(tplJson.headers['cache-control'], 'public, max-age=600, stale-while-revalidate=86400')
  assert.equal(tplJson.headers['cdn-cache-control'], 'public, max-age=3600, stale-while-revalidate=86400')

  const tplTxt = await get('/templates/asset-v1.txt', { method: 'HEAD' })
  assert.equal(tplTxt.status, 200)
  assert.equal(tplTxt.headers['cache-control'], 'public, max-age=600, stale-while-revalidate=86400')
  assert.equal(tplTxt.headers['cdn-cache-control'], 'public, max-age=3600, stale-while-revalidate=86400')
})

test('serve prefers fresh precompressed sidecars, ignores stale ones, and caches mark.svg', async t => {
  const { get } = await startFixture(t)
  const { brotliCompressSync, gzipSync } = await import('node:zlib')

  const dist = await realpath(await mkdtemp(join(tmpdir(), 'openzgca-static-pre-')))
  await mkdir(join(dist, 'assets'), { recursive: true })
  const srcText = 'export const payload = "' + 'OpenZGCA precompress '.repeat(120) + '";\n'
  const staleText = 'export const payload = "' + 'STALE CONTENT '.repeat(120) + '";\n'
  const assetPath = join(dist, 'assets/pre-12345678.js')
  const staleAssetPath = join(dist, 'assets/stale-12345678.js')
  const brBuf = brotliCompressSync(Buffer.from(srcText))
  const gzBuf = gzipSync(Buffer.from(srcText))
  const staleBrBuf = brotliCompressSync(Buffer.from(staleText))

  await writeFile(assetPath, srcText)
  await writeFile(`${assetPath}.br`, brBuf)
  await writeFile(`${assetPath}.gz`, gzBuf)
  await writeFile(staleAssetPath, srcText)
  await writeFile(`${staleAssetPath}.br`, staleBrBuf)
  const past = new Date(Date.now() - 10_000)
  await utimes(`${staleAssetPath}.br`, past, past)
  await writeFile(join(dist, 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>')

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
  function fetchLocal(path, { method = 'GET', headers = {} } = {}) {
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

  const brGet = await fetchLocal('/assets/pre-12345678.js', { headers: { 'accept-encoding': 'br, gzip' } })
  assert.equal(brGet.status, 200)
  assert.equal(brGet.headers['content-encoding'], 'br')
  assert.equal(Number(brGet.headers['content-length']), brBuf.length)
  assert.deepEqual(brGet.body, brBuf)
  assert.equal(brotliDecompressSync(brGet.body).toString('utf8'), srcText)

  const brHead = await fetchLocal('/assets/pre-12345678.js', { method: 'HEAD', headers: { 'accept-encoding': 'br' } })
  assert.equal(brHead.status, 200)
  assert.equal(brHead.headers['content-encoding'], 'br')
  assert.equal(Number(brHead.headers['content-length']), brBuf.length)
  assert.equal(brHead.body.length, 0)

  const gzGet = await fetchLocal('/assets/pre-12345678.js', { headers: { 'accept-encoding': 'gzip' } })
  assert.equal(gzGet.status, 200)
  assert.equal(gzGet.headers['content-encoding'], 'gzip')
  assert.equal(Number(gzGet.headers['content-length']), gzBuf.length)
  assert.deepEqual(gzGet.body, gzBuf)

  const staleGet = await fetchLocal('/assets/stale-12345678.js', { headers: { 'accept-encoding': 'br' } })
  assert.equal(staleGet.status, 200)
  assert.equal(staleGet.headers['content-encoding'], 'br')
  assert.equal(brotliDecompressSync(staleGet.body).toString('utf8'), srcText)

  const mark = await fetchLocal('/mark.svg')
  assert.equal(mark.status, 200)
  assert.equal(mark.headers['cache-control'], 'public, max-age=86400, stale-while-revalidate=604800')
  assert.equal(mark.headers['cdn-cache-control'], 'public, max-age=604800, stale-while-revalidate=2592000')
  void get
})

test('serve handles un-realpathed/8.3 short paths while blocking path traversal', async t => {
  const base = await mkdtemp(join(tmpdir(), 'openzgca-static-shortpath-'))
  const dist = join(base, 'dist')
  await mkdir(dist, { recursive: true })
  const html = '<!doctype html><title>ok</title>'
  const media = Buffer.alloc(1024, 7)
  await writeFile(join(dist, 'index.html'), html)
  await writeFile(join(dist, 'clip.mp4'), media)
  await writeFile(join(base, 'secret.txt'), 'nope')

  let servedDist = dist
  if (process.platform === 'win32') {
    const { execFileSync } = await import('node:child_process')
    try {
      const shortOut = execFileSync('pwsh', [
        '-NoProfile', '-Command',
        `(New-Object -ComObject Scripting.FileSystemObject).GetFolder(${JSON.stringify(dist)}).ShortPath`,
      ], { encoding: 'utf8' }).trim()
      if (shortOut) servedDist = shortOut
    } catch { /* fall back to dist if 8.3 short names are disabled */ }
  }

  const server = createServer(async (req, res) => {
    try {
      await serve(servedDist, req.url.split('?')[0], req, res)
    } catch (err) {
      if (!res.headersSent) res.writeHead(err.code === 'ENOENT' ? 404 : 500).end()
    }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => {
    await new Promise(done => server.close(done))
    await rm(base, { recursive: true, force: true })
  })
  const port = server.address().port
  function get(path, headers = {}) {
    return new Promise((done, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, headers }, async res => {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) })
      })
      req.on('error', reject)
      req.end()
    })
  }
  const ok = await get('/index.html')
  assert.equal(ok.status, 200)
  assert.equal(ok.body.toString('utf8'), html)
  const part = await get('/clip.mp4', { range: 'bytes=0-15' })
  assert.equal(part.status, 206)
  assert.equal(part.body.length, 16)
  assert.equal((await get('/../secret.txt')).status, 404)
  assert.equal((await get('/%2e%2e/secret.txt')).status, 404)
})
