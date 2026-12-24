import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCommunityServer, guestHost } from './guest.js'
import { runtimeMode } from './start.js'

test('runtime mode keeps existing public configuration and rejects ambiguous modes', () => {
  assert.equal(runtimeMode([], {}), 'local')
  assert.equal(runtimeMode([], { OPENZGCA_PUBLIC: '1' }), 'public')
  assert.equal(runtimeMode(['--mode=community'], {}), 'community')
  assert.equal(runtimeMode([], { OPENZGCA_MODE: 'public' }), 'public')
  assert.throws(() => runtimeMode(['--mode=community'], { OPENZGCA_MODE: 'local' }), /disagree/)
  assert.throws(() => runtimeMode(['--mode=community'], { OPENZGCA_PUBLIC: '1' }), /conflicts/)
  assert.throws(() => runtimeMode(['--mode=remote'], {}), /local, community or public/)
})

test('standalone community server serves build output and keeps guest and local identities separate', async t => {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-community-'))
  await mkdir(join(root, 'dist'))
  await writeFile(join(root, 'dist', 'index.html'), '<main>community page</main>')
  const server = await buildCommunityServer(root)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const port = server.address().port
  function get(path, host, cookie = '') {
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, headers: { host, cookie } }, async res => {
        const parts = []
        for await (const part of res) parts.push(part)
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() })
      })
      req.on('error', reject)
      req.end()
    })
  }
  const local = `127.0.0.1:${port}`
  const page = await get('/', local)
  assert.equal(page.status, 200)
  assert.match(page.body, /community page/)
  const admin = await get('/api/community/me', local)
  assert.equal(admin.status, 200)
  assert.equal(JSON.parse(admin.body).reviewer, true)
  assert.equal(JSON.parse(admin.body).local, true)
  const guest = await get('/api/me', guestHost)
  assert.equal(guest.status, 200)
  assert.equal(JSON.parse(guest.body).guest, true)
  assert.match(guest.headers['set-cookie'][0], /__Host-openzgca-guest=/)
  assert.equal((await get('/private-data.json', guestHost)).status, 404)
})
