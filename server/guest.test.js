import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { guestHandler, guestHost } from './guest.js'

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
})
