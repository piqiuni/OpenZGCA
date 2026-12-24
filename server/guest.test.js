import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { guestHandler, guestHost } from './guest.js'

function triangle() {
  const json = JSON.stringify({
    asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  })
  const length = Math.ceil(json.length / 4) * 4
  const data = Buffer.alloc(20 + length + 8 + 36)
  data.write('glTF')
  data.writeUInt32LE(2, 4)
  data.writeUInt32LE(data.length, 8)
  data.writeUInt32LE(length, 12)
  data.write('JSON', 16)
  data.write(json.padEnd(length), 20)
  data.writeUInt32LE(36, 20 + length)
  data.write('BIN', 24 + length)
  return new Blob([data])
}

test('guest contribution, independent identities and local moderation', async t => {
  const root = await mkdtemp(join(tmpdir(),'oz-guest-'))
  const handle = guestHandler(root,join(root,'dist'))
  const server = createServer((req,res) => handle(req,res,() => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root,{recursive:true,force:true})
  })
  const port = server.address().port
  const local = `127.0.0.1:${port}`
  async function call(path, cookie = '', fields, host = guestHost, origin = `https://${host}`) {
    const headers = { host,cookie }
    let body
    if (fields) {
      const form = fields instanceof FormData ? fields : new FormData()
      if (fields !== form) for (const [k,v] of Object.entries(fields)) form.set(k,v)
      const encoded = new Response(form)
      headers.origin = origin
      headers['content-type'] = encoded.headers.get('content-type')
      body = Buffer.from(await encoded.arrayBuffer())
    }
    return new Promise((resolve,reject) => {
      const req = request({hostname:'127.0.0.1',port,path,headers,method:body?'POST':'GET'}, async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        resolve({status:res.statusCode, data:JSON.parse(Buffer.concat(parts)),cookie:res.headers['set-cookie']?.[0].split(';')[0]})
      })
      req.on('error',reject)
      req.end(body)
    })
  }
  async function callJson(path, cookie, data) {
    const headers = { host: guestHost, origin: `https://${guestHost}`, cookie, 'content-type': 'application/json' }
    const body = Buffer.from(JSON.stringify(data))
    headers['content-length'] = body.length
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, headers, method: 'POST' }, async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        const bytes = Buffer.concat(parts)
        resolve({ status: res.statusCode, bytes, text: bytes.toString(), json: () => JSON.parse(bytes) })
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  const first = await call('/api/me'), second = await call('/api/me')
  assert.equal(first.data.reviewer,false)
  assert.notEqual(first.data.login,second.data.login)
  assert.equal((await call('/api/me',first.cookie)).data.login,first.data.login)
  assert.equal((await call('/api/tasks')).data.length,4)
  assert.equal((await call('/api/tasks','','','other.test')).status,403)
  assert.equal((await call('/api/community/tasks',first.cookie)).status,404)
  assert.equal((await call('/dorm/room.glb')).status,404)
  assert.equal((await call('/templates/template.blend')).status,404)
  const kit = new FormData()
  kit.set('version','123456789abc')
  kit.set('privacyConfirmed','1')
  kit.append('files',new Blob(['BLENDER17-01v0502']),'model.blend')
  kit.append('files',new Blob(['invalid']),'model.glb')
  const submitKit = () => call('/api/c3-submissions',first.cookie,kit)
  assert.equal((await call('/api/c3-submissions','',kit)).status,401)
  assert.match((await submitKit()).data.error,/GLB/)
  kit.set('scope','exterior')
  assert.equal((await submitKit()).status,400)
  kit.delete('scope')
  kit.set('privacyConfirmed','0')
  assert.equal((await submitKit()).status,400)
  kit.set('privacyConfirmed','1')
  kit.set('version','wrong')
  assert.equal((await submitKit()).status,400)
  kit.set('version','123456789abc')
  kit.append('files',new Blob(['photo']),'photo.jpg')
  assert.equal((await submitKit()).status,400)
  assert.equal((await call('/api/tasks',first.cookie)).data.length,4)
  const input = {kind:'校验',title:'入口校验',place:'gate'}
  assert.equal((await call('/api/tasks','',input)).status,401)
  assert.equal((await call('/api/tasks',first.cookie,input,guestHost,'https://other.test')).status,403)
  const created = await call('/api/tasks',first.cookie,input)
  assert.equal(created.status,201)
  const route = `/api/tasks/${created.data.id}/`
  assert.equal((await call(route+'claim',first.cookie,{})).data.mine,true)
  assert.equal((await call(route+'release',second.cookie,{})).status,403)
  assert.equal((await call(route+'submit',first.cookie,{description:'已核对'})).data.status,'review')
  assert.equal((await call(route+'approve',first.cookie,{})).status,403)
  const review = '/api/community/tasks/'+created.data.id+'/approve'
  assert.equal((await call(review,'',{},local,`http://${local}`)).data.status,'done')
  assert.equal((await call('/api/tasks',second.cookie)).data[0].status,'done')

  const upload = new FormData()
  for (const [key, value] of Object.entries({
    title: '校准测试模型', place: 'gate', kind: '建模', submitted: '1', description: '校准流程',
  })) upload.set(key, value)
  upload.set('files', triangle(), 'calibration.glb')
  const model = await call('/api/tasks', first.cookie, upload)
  assert.equal(model.status, 201)
  assert.equal(model.data.status, 'calibrate')
  const token = model.data.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  assert.ok(token)
  const opened = await callJson('/api/calibration/open', '', { token })
  assert.equal(opened.status, 200)
  assert.equal(opened.json().task.id, model.data.id)
  const glb = await callJson('/api/calibration/model', '', { token })
  assert.equal(glb.status, 200)
  assert.equal(glb.text.slice(0, 4), 'glTF')
  const confirmed = await callJson('/api/calibration/confirm', '', {
    token, point: { target: [0, 0, 0], orbit: [0.35, 1.1, 15] },
    transform: { yaw: 0, scale: 1, lift: 0 },
  })
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.json().status, 'review')
})

test('LAN opt-in allows private IPv4 HTTP access while keeping admin routes loopback-only', async t => {
  const root = await mkdtemp(join(tmpdir(), 'oz-guest-lan-'))
  const handle = guestHandler(root, join(root, 'dist'), { allowLan: true })
  const server = createServer((req, res) => handle(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const port = server.address().port
  const lanHost = '10.100.65.196:4188'

  function send(path, { host = lanHost, cookie = '', headers: extra = {}, fields } = {}) {
    return new Promise((resolve, reject) => {
      const headers = { host, cookie, ...extra }
      let body
      if (fields) {
        const form = new FormData()
        for (const [k, v] of Object.entries(fields)) form.set(k, v)
        const encoded = new Response(form)
        headers['content-type'] = encoded.headers.get('content-type')
        encoded.arrayBuffer().then(buf => {
          body = Buffer.from(buf)
          const req = request({ hostname: '127.0.0.1', port, path, headers, method: 'POST' }, async res => {
            const parts = []
            for await (const chunk of res) parts.push(chunk)
            resolve({
              status: res.statusCode,
              setCookie: res.headers['set-cookie']?.[0] || '',
              data: JSON.parse(Buffer.concat(parts)),
            })
          })
          req.on('error', reject)
          req.end(body)
        }, reject)
        return
      }
      const req = request({ hostname: '127.0.0.1', port, path, headers, method: 'GET' }, async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        resolve({
          status: res.statusCode,
          setCookie: res.headers['set-cookie']?.[0] || '',
          data: JSON.parse(Buffer.concat(parts)),
        })
      })
      req.on('error', reject)
      req.end()
    })
  }

  const me = await send('/api/me')
  assert.equal(me.status, 200)
  assert.equal(me.data.guest, true)
  assert.match(me.setCookie, /^openzgca-lan-guest=/)
  assert.doesNotMatch(me.setCookie, /;\s*Secure\b/i)

  const lanCookie = me.setCookie.split(';')[0]
  const created = await send('/api/tasks', {
    cookie: lanCookie,
    headers: { origin: `http://${lanHost}` },
    fields: { kind: '校验', title: '局域网校验', place: 'gate' },
  })
  assert.equal(created.status, 201)

  const proxied = await send('/api/me', { headers: { 'x-forwarded-for': '1.2.3.4' } })
  assert.equal(proxied.status, 403)

  const admin = await send('/api/community/me')
  assert.equal(admin.status, 404)

  const badHost = await send('/api/tasks', { host: 'other.test' })
  assert.equal(badHost.status, 403)
})
