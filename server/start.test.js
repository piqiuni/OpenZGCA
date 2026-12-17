import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publicConfig } from './auth.js'
import { buildServer } from './start.js'

const origin = 'https://campus.test'
const config = publicConfig({
  OPENZGCA_PUBLIC: '1', OPENZGCA_ORIGIN: origin, OPENZGCA_REVIEWERS: 'reviewer',
  GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'fake',
})

function triangle() {
  const json = JSON.stringify({
    asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }],
  })
  const len = Math.ceil(json.length / 4) * 4
  const data = Buffer.alloc(20 + len + 8 + 36)
  data.write('glTF')
  data.writeUInt32LE(2, 4)
  data.writeUInt32LE(data.length, 8)
  data.writeUInt32LE(len, 12)
  data.write('JSON', 16)
  data.write(json.padEnd(len), 20)
  data.writeUInt32LE(36, 20 + len)
  data.write('BIN', 24 + len)
  return new Blob([data])
}

async function setup(t, mode) {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-server-'))
  await mkdir(join(root, 'dist'))
  await writeFile(join(root, 'dist/index.html'), 'test page')
  const users = ['alice', 'bob', 'reviewer']
  async function github(url, options) {
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(options.body.get('code_verifier').length, 64)
      return Response.json({ access_token: options.body.get('code') })
    }
    assert.equal(url, 'https://api.github.com/user')
    const login = options.headers.Authorization.slice(7)
    return Response.json({ login, id: users.indexOf(login) + 1 })
  }
  let server
  async function restart() {
    if (server) await new Promise(done => server.close(done))
    server = await buildServer(root, mode, github)
    await new Promise(done => server.listen(0, '127.0.0.1', done))
  }
  await restart()
  t.after(async () => {
    await new Promise(done => server.close(done))
    await rm(root, { recursive: true, force: true })
  })
  async function call(path, cookie = '', fields, source = origin) {
    const port = server.address().port
    const headers = { host: mode ? 'campus.test' : `127.0.0.1:${port}`, cookie }
    let body
    if (fields) {
      if (mode) headers.origin = source
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) {
        if (k === 'files') for (const [name, blob] of v) form.append(k, blob, name)
        else form.append(k, v)
      }
      const encoded = new Response(form)
      headers['content-type'] = encoded.headers.get('content-type')
      body = Buffer.from(await encoded.arrayBuffer())
    }
    return new Promise((done, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, headers, method: body ? 'POST' : 'GET' }, async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        const text = Buffer.concat(parts).toString()
        done({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) })
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  async function login(name) {
    const begin = await call('/auth/github')
    const state = new URL(begin.headers.location).searchParams.get('state')
    const callback = `/auth/github/callback?code=${name}&state=${state}`
    assert.equal((await call(callback)).status, 400)
    const cookie = begin.headers['set-cookie'][0].split(';')[0]
    const finish = await call(callback, cookie)
    assert.equal(finish.status, 303)
    assert.equal((await call(callback, cookie)).status, 400)
    const session = finish.headers['set-cookie'][1]
    assert.match(session, /HttpOnly; Secure; SameSite=Lax/)
    return session.split(';')[0]
  }
  return { call, login, restart, root }
}

test('example media requires independent review and can be revoked',async t=>{
  const {call,login,restart}=await setup(t,config)
  const reviewer=await login('reviewer'), alice=await login('alice')
  const root='/api/example-media', path=root+'/court/'
  const sample=await readFile(new URL('../src/maps/zgca/gate.webp',import.meta.url))
  const form={files:[['private-name.webp',new Blob([sample])]]}
  assert.equal((await call(path+'draft',alice,form)).status,403)
  assert.equal((await call(root+'/unknown/draft',reviewer,form)).status,404)
  const draft=await call(path+'draft',reviewer,form)
  assert.equal(draft.status,200,draft.text)
  const revision=draft.json().row.items[0].key
  assert.equal((await call(path+revision)).status,404)
  assert.equal((await call(path+revision,reviewer)).status,200)
  assert.deepEqual((await call(root)).json().rows,{})
  assert.equal((await call(path+'publish',reviewer,{revision})).status,400)
  assert.equal((await call(path+'publish',reviewer,{revision:'old',confirmed:1})).status,409)
  assert.equal((await call(path+'publish',reviewer,{revision,confirmed:1})).status,200)
  await restart()
  assert.equal((await call(path+revision)).headers['content-type'],'image/webp')
  assert.ok(!(await call(root)).text.includes('private-name'))
  const admin=await login('reviewer')
  assert.equal((await call(path+'hide',admin,{revision})).status,200)
  assert.equal((await call(path+revision)).status,404)
  assert.equal((await call(path+'delete',admin,{revision})).status,200)
  assert.equal((await call(path+revision,admin)).status,404)
})

test('local defaults, static files and config validation', async t => {
  assert.throws(() => publicConfig({ OPENZGCA_PUBLIC: '1' }))
  const { call } = await setup(t, null)
  assert.equal((await call('/')).text, 'test page')
  assert.equal((await call('/server/start.js')).status, 404)
  assert.deepEqual((await call('/api/me')).json(), { login: '本机用户', reviewer: true, local: true })
  assert.equal((await call('/api/tasks')).json().length, 4)
})

test('public task lifecycle, file visibility and persisted identities', async t => {
  const { call, login, restart } = await setup(t, config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  assert.equal((await call('/api/me')).json().login, null)
  assert.equal((await call('/api/tasks', '', {})).status, 401)
  assert.equal((await call('/api/tasks', alice, {}, 'https://other.test')).status, 403)
  const fields = { title: '入口', kind: '建模', place: 'gate', files: [['notes.txt', new Blob(['notes'])]] }
  assert.equal((await call('/api/tasks', alice, { ...fields, place: 'dorm' })).status, 400)
  assert.equal((await call('/api/tasks', alice, { ...fields, submitted: '1' })).status, 400)
  const task = (await call('/api/tasks', alice, fields)).json()
  assert.equal((await call(task.files[0].url)).status, 404)
  assert.equal((await call(task.files[0].url, bob)).text, 'notes')
  const act = (who, action, form = {}) => call(`/api/tasks/${task.id}/${action}`, who, form)
  assert.equal((await act(bob, 'claim')).status, 200)
  assert.equal((await act(alice, 'claim')).status, 409)
  assert.equal((await act(alice, 'release')).status, 403)
  assert.equal((await act(alice, 'submit', fields)).status, 403)
  assert.equal((await act(bob, 'submit', { files: [['x.glb', new Blob(['bad'])]] })).status, 400)
  const model = (await act(bob, 'submit', { files: [['a.glb', triangle()], ['b.glb', triangle()]] })).json()
  assert.equal(model.modelUrl, model.files.at(-1).url)
  assert.equal((await call(model.modelUrl, alice)).status, 404)
  assert.equal((await call(model.modelUrl, reviewer)).status, 200)
  assert.equal((await act(bob, 'approve')).status, 403)
  assert.equal((await act(reviewer, 'approve')).status, 400)
  const placement = { point: '{"target":[1,2,3],"orbit":[1,1,10]}', transform: '{"yaw":5,"scale":1,"lift":0}' }
  assert.equal((await act(alice, 'place', placement)).status, 403)
  assert.equal((await act(bob, 'place', { ...placement, transform: '{}' })).status, 400)
  assert.equal((await act(bob, 'place', placement)).status, 200)
  assert.equal((await act(reviewer, 'approve')).status, 200)
  await restart()
  assert.equal((await call('/api/me', bob)).json().login, 'bob')
  assert.equal((await call(model.modelUrl)).status, 200)
  assert.equal((await call(model.files[1].url)).status, 404)
  assert.equal((await act(bob, 'withdraw')).status, 403)
  assert.equal((await act(reviewer, 'withdraw')).status, 200)
  assert.equal((await call(model.modelUrl)).status, 404)
  assert.equal((await act(reviewer, 'return')).status, 200)
  assert.equal((await act(bob, 'release')).status, 200)
  assert.equal((await call('/auth/logout', bob, {})).status, 204)
  assert.equal((await call('/api/me', bob)).json().login, null)
})

test('direct submissions stay private until review and replacement requires placement again', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), reviewer = await login('reviewer')
  const model = { title: '周边模型', place: 'gate', kind: '建模', submitted: '1',
    description: '工作说明', files: [['first.glb', triangle()]] }
  const created = (await call('/api/tasks', alice, model)).json()
  assert.equal(created.status, 'review')
  const summary = (await call('/api/tasks')).json()[0]
  assert.equal(summary.description, '')
  assert.equal(summary.modelUrl, null)
  assert.deepEqual(summary.files, [])
  const route = `/api/tasks/${created.id}/`
  const placement = { point: '{"target":[0,0,0],"orbit":[0,1,5]}', transform: '{"yaw":15,"scale":2,"lift":0}' }
  assert.equal((await call(route + 'place', reviewer, placement)).status, 200)
  assert.equal((await call(route + 'return', reviewer, {})).status, 200)
  const replacement = (await call(route + 'submit', alice, { files: [['second.glb', triangle()]] })).json()
  assert.notEqual(replacement.modelUrl, created.modelUrl)
  assert.equal(replacement.transform, null)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 400)
  assert.equal((await call(route + 'place', alice, placement)).status, 200)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 200)
  assert.equal((await call(created.modelUrl)).status, 404)
  assert.equal((await call(replacement.modelUrl)).status, 200)
})

test('template improvements and their revisions require separate review and optional media stays private', async t=>{
  const {call,login,restart}=await setup(t,config)
  const alice=await login('alice'), bob=await login('bob'), reviewer=await login('reviewer')
  const fields={title:'单工位',kind:'建模',place:'home',submitted:1,templateBase:'desk-single',
    description:'调整椅子',files:[['v1.glb',triangle()]]}
  assert.equal((await call('/api/tasks',alice,fields)).status,400)
  const task=(await call('/api/tasks',alice,{...fields,reuseConsent:1})).json()
  const act=(who,action,form={})=>call(`/api/tasks/${task.id}/${action}`,who,form)
  const visible=async who=>(await call('/api/tasks',who)).json().find(row=>row.id===task.id)
  assert.equal(await visible(bob),undefined)
  assert.equal((await act(reviewer,'approve')).status,200)
  const next={baseModel:task.modelUrl,changes:'细化桌腿',files:[['v2.glb',triangle()]],reuseConsent:1}
  assert.equal((await act(bob,'evolve',next)).status,404)
  const pending=(await act(alice,'evolve',next)).json()
  assert.equal(pending.pendingVersion,2)
  const candidate=pending.versions[1].url
  assert.equal((await act(alice,'evolve',next)).status,409)
  assert.equal((await act(alice,'accept-version',{candidate})).status,403)
  assert.equal((await act(reviewer,'accept-version',{candidate:task.modelUrl})).status,409)
  assert.equal((await call(candidate)).status,404)
  assert.equal((await visible(bob)).modelUrl,task.modelUrl)
  assert.equal((await visible(bob)).versions,undefined)
  assert.equal((await act(reviewer,'return-version',{candidate})).status,200)
  const again=(await act(alice,'evolve',next)).json()
  const current=again.versions[2].url
  assert.equal((await act(reviewer,'accept-version',{candidate:current})).status,200)
  assert.equal((await call(task.modelUrl)).status,404)
  assert.equal((await call(current)).status,200)
  assert.equal((await act(alice,'media',{mediaConsent:1,files:fields.files})).status,400)
  const image=await readFile(new URL('../src/maps/zgca/gate.webp',import.meta.url))
  const media={mediaConsent:1,files:[['sample.webp',new Blob([image])]]}
  assert.equal((await act(bob,'media',media)).status,404)
  const result=(await act(alice,'media',media)).json()
  assert.equal(result.modelUrl,current)
  assert.equal(result.status,'done')
  assert.equal(result.modelVersion,3)
  const photo=result.files.at(-1)
  assert.equal(photo.redacted,true)
  assert.equal((await call(photo.url,bob)).status,404)
  assert.equal((await call(photo.url,reviewer)).status,200)
  await restart()
  assert.equal((await visible(alice)).versions.length,3)
  assert.equal((await visible(bob)).files.length,1)
})

test('personal updates keep identity and reject stale approval and missing privacy confirmation',async t=>{
  const {call,login}=await setup(t,config)
  const alice=await login('alice'), reviewer=await login('reviewer')
  const files=[['desk.glb',triangle()]]
  const task=(await call('/api/tasks',alice,{kind:'建模',title:'工位',place:'home',scope:'interior',assetKind:'工位',
    submitted:1,spaceId:'c8-f4',privacyConfirmed:1,files})).json()
  const path=`/api/tasks/${task.id}/`
  const update={baseModel:task.modelUrl,files,changes:'细化桌面'}
  assert.equal((await call(path+'evolve',alice,update)).status,400)
  const next=(await call(path+'evolve',alice,{...update,privacyConfirmed:1})).json()
  assert.equal(next.modelVersion,2)
  assert.deepEqual(next.asset,task.asset)
  assert.equal((await call(path+'approve',reviewer,{baseModel:task.modelUrl})).status,409)
  assert.equal((await call(path+'approve',reviewer,{baseModel:next.modelUrl})).status,200)
  assert.equal((await call(next.modelUrl)).status,404)
})

test('uploaded images/videos and indoor models are never open-sourced and enforce privacy checks', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  const { readFile } = await import('node:fs/promises')
  const webp = await readFile(join(import.meta.dirname, '..', 'public', 'dorm', 'render.webp'))
  const photoTask = (await call('/api/tasks', alice, {
    title: '外立面实景采集', kind: '采集', place: 'gate',
    files: [['facade.webp', new Blob([webp], { type: 'image/webp' })]],
  })).json()
  assert.equal(photoTask.files[0].media, 'image')
  assert.equal(photoTask.files[0].openSource, false)
  assert.equal(photoTask.files[0].redacted, true)
  assert.equal(photoTask.files[0].exifStripped, true)
  // Uploaded image is restricted to uploader and reviewer (hidden from anonymous and other users).
  assert.equal((await call(photoTask.files[0].url)).status, 404)
  assert.equal((await call(photoTask.files[0].url, bob)).status, 404)
  assert.equal((await call(photoTask.files[0].url, alice)).status, 200)
  assert.equal((await call(photoTask.files[0].url, reviewer)).status, 200)

  const indoorBase = {
    title: 'C2 三层工位室内模型', place: 'c2-third', scope: 'interior', kind: '建模', submitted: '1',
    files: [['workstation.glb', triangle()]],
  }
  assert.equal((await call('/api/tasks', alice, indoorBase)).status, 400)
  const indoor = (await call('/api/tasks', alice, { ...indoorBase, privacyConfirmed: '1' })).json()
  assert.equal(indoor.scope, 'interior')
  assert.equal(indoor.openSource, false)
  assert.equal(indoor.files[0].openSource, false)
  assert.equal((await call(`/api/tasks/${indoor.id}/approve`, reviewer, {})).status, 200)
  // Even after approval, indoor model stays private and non-open-source.
  assert.equal((await call(indoor.modelUrl)).status, 404)
  assert.equal((await call(indoor.modelUrl, bob)).status, 404)
  assert.equal((await call(indoor.modelUrl, alice)).status, 200)
  assert.equal((await call(indoor.modelUrl, reviewer)).status, 200)
  const anonIndoor = (await call('/api/tasks')).json().find(item => item.id === indoor.id)
  assert.equal(anonIndoor.scope, 'interior')
  assert.equal(anonIndoor.openSource, false)
  assert.equal(anonIndoor.modelUrl, null)
  assert.deepEqual(anonIndoor.files, [])
})

test('media remains private even on open tasks and approved indoor models stay private', async t => {
  const { call, login, root } = await setup(t, config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  const storage = join(root, '.local', 'public')
  const url = '/api/files/example/record'
  await mkdir(join(storage, 'files/example'), { recursive: true })
  await writeFile(join(storage, 'files/example/record'), 'photo')
  await writeFile(join(storage, 'tasks.json'), JSON.stringify([{
    id: 'example', status: 'open', kind: '采集', place: 'gate',
    files: [{ name: 'ref.jpg', role: 'reference', uploaderId: 1, url }],
  }]))
  assert.equal((await call(url, bob)).status, 404)
  assert.equal((await call(url, alice)).text, 'photo')
  assert.equal((await call(url, reviewer)).text, 'photo')
  const fields = { title: '室内', kind: '建模', place: 'c2-hall', submitted: '1', files: [['interior.glb', triangle()]] }
  assert.equal((await call('/api/tasks', alice, fields)).status, 400)
  const created = (await call('/api/tasks', alice, { ...fields, privacyConfirmed: '1' })).json()
  const route = `/api/tasks/${created.id}/`
  const placement = { point: '{"target":[0,0,0],"orbit":[0,1,5]}', transform: '{"yaw":0,"scale":1,"lift":0}' }
  assert.equal((await call(route + 'place', alice, placement)).status, 200)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 200)
  assert.equal((await call(created.modelUrl)).status, 404)
  assert.equal((await call(created.modelUrl, bob)).status, 404)
  assert.equal((await call(created.modelUrl, alice)).status, 200)
  assert.equal((await call('/api/tasks')).json()[0].modelUrl, null)
})

test('source model revisions stay review-gated and bound to an outdoor space and point', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), reviewer = await login('reviewer')
  const fields = {
    title: 'C 区建筑修订', place: 'zone-c', scope: 'exterior', spaceId: 'zone-c',
    kind: '建模', submitted: '1', sourceEdit: '1',
    point: '{"target":[12,1,-30],"orbit":[0.49,0.83,65]}',
    files: [['source-revision.glb', triangle()]],
  }
  assert.equal((await call('/api/tasks', alice, { ...fields, submitted: '0' })).status, 400)
  assert.equal((await call('/api/tasks', alice, { ...fields, point: undefined })).status, 400)
  assert.equal((await call('/api/tasks', alice, { ...fields, scope: 'interior' })).status, 400)
  const task = (await call('/api/tasks', alice, fields)).json()
  assert.equal(task.sourceEdit, true)
  assert.equal(task.spaceId, 'zone-c')
  assert.equal((await call('/api/tasks', alice)).json()[0].sourceEdit, true)
  const route = `/api/tasks/${task.id}/`
  assert.equal((await call(route + 'approve', reviewer, {})).status, 400)
  const placement = { point: fields.point, transform: '{"yaw":0,"scale":1,"lift":0}' }
  assert.equal((await call(route + 'place', alice, placement)).status, 200)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 200)
  const done = (await call('/api/tasks')).json().find(item => item.id === task.id)
  assert.equal(done.status, 'done')
  assert.equal(done.sourceEdit, true)
  const second = (await call('/api/tasks', alice, { ...fields, title: 'C 区建筑再次修订' })).json()
  const secondRoute = `/api/tasks/${second.id}/`
  assert.equal((await call(secondRoute + 'place', alice, placement)).status, 200)
  assert.equal((await call(secondRoute + 'approve', reviewer, {})).status, 409)
  assert.equal((await call(route + 'withdraw', reviewer, {})).status, 200)
  assert.equal((await call(secondRoute + 'approve', reviewer, {})).status, 200)
})

test('Sculta revisions regenerate a reviewed GLB and keep each source private', async t=>{
  const {call,login,restart} = await setup(t,config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  const source = 'top = box(4,2,0.12,at=(0,0,3.06)) | mat("steel",color=(0.31,0.46,0.55),metallic=0.35)'
  const files = text=>[['model.sculta',new Blob([text])]]
  const fields = {title:'雨棚',place:'zone-c',scope:'exterior',spaceId:'zone-c',kind:'建模',submitted:'1',
    sourceEdit:'1',point:'{"target":[12,1,-30],"orbit":[0.49,0.83,65]}',files:files(source)}
  const create = overrides=>call('/api/tasks',alice,{...fields,...overrides})
  for (const invalid of ['a = load("file.glb")','a = box(1,-1,1,at=(0,0,0))',`${source}\n${source}`,
    'x'.repeat(65537),Array.from({length:129},(_,i)=>`p${i} = sphere(1,at=(0,0,0))`).join('\n')]) {
    assert.equal((await create({files:files(invalid)})).status,400)
  }
  assert.equal((await create({files:[...fields.files,['original.glb',triangle()]]})).status,400)
  assert.equal((await create({modelSha256:'f'.repeat(64)})).status,409)
  assert.equal((await create({sourceEdit:'',scope:'interior'})).status,400)
  const task = (await create({})).json()
  const route = `/api/tasks/${task.id}/`
  const sourceUrl = task.files.find(f=>f.sculta).url
  assert.equal((await call(sourceUrl,alice)).text,source)
  assert.equal((await call(sourceUrl,reviewer)).text,source)
  assert.equal((await call(sourceUrl,bob)).status,404)
  assert.equal((await call(sourceUrl+'?export=usd',bob)).status,404)
  assert.equal((await call(task.modelUrl+'?export=usd',alice)).status,404)
  const simulation = await call(sourceUrl+'?export=usd',alice)
  assert.equal(simulation.status,200)
  assert.match(simulation.headers['content-disposition'],/simulation-v1.zip/)
  assert.equal(simulation.text.slice(0,2),'PK')
  assert.equal((await call(task.modelUrl,bob)).status,404)
  assert.equal((await call(route+'place',alice,{point:fields.point,transform:'{"yaw":0,"scale":1,"lift":0}'})).status,200)
  assert.equal((await call(route+'approve',reviewer,{})).status,200)
  const newer = {files:files('pillar = cyl(0.08,3,at=(0,0,1.5))'),baseModel:task.modelUrl,changes:'补柱'}
  const pending = (await call(route+'evolve',alice,newer)).json()
  assert.equal(pending.pendingVersion,2)
  assert.deepEqual(pending.files.filter(f=>f.sculta).map(f=>f.modelVersion),[1,2])
  const candidate = pending.versions[1].url
  assert.equal((await call(candidate,bob)).status,404)
  assert.equal((await call(task.modelUrl,bob)).text.slice(0,4),'glTF')
  assert.equal((await call(route+'accept-version',reviewer,{candidate})).status,200)
  await restart()
  const updated = (await call('/api/tasks',alice)).json()[0]
  const currentSource = updated.files.find(f=>f.sculta && f.modelVersion===updated.modelVersion)
  assert.equal((await call(currentSource.url,alice)).text,'pillar = cyl(0.08,3,at=(0,0,1.5))')
  assert.match((await call(currentSource.url+'?export=usd',reviewer)).headers['content-disposition'],/simulation-v2.zip/)
  assert.equal((await call(sourceUrl+'?export=usd',alice)).text,simulation.text)
  const published = (await call('/api/tasks',bob)).json()[0]
  assert.deepEqual(published.files.map(f=>f.url),[candidate])
  assert.equal((await call(sourceUrl)).status,404)
  assert.equal((await call(task.modelUrl,bob)).status,404)
  assert.equal((await call(route+'withdraw',reviewer,{baseModel:candidate})).status,200)
  assert.equal((await call(candidate,bob)).status,404)
})
