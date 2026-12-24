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
        if (k === 'files' || k === 'originals') for (const [name, blob] of v) form.append(k, blob, name)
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
  async function callJson(path, data, cookie = '', source = origin, binary = false) {
    const port = server.address().port
    const body = Buffer.from(JSON.stringify(data))
    const headers = { host: mode ? 'campus.test' : `127.0.0.1:${port}`, cookie,
      'content-type': 'application/json', 'content-length': body.length }
    if (mode) headers.origin = source
    return new Promise((done, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, headers, method: 'POST' }, async res => {
        const parts = []
        for await (const chunk of res) parts.push(chunk)
        const bytes = Buffer.concat(parts)
        done({ status: res.statusCode, headers: res.headers, bytes, text: bytes.toString(), json: () => JSON.parse(bytes) })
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
  return { call, callJson, login, restart, root }
}

async function calibrate(callJson, calibrationPath, pose) {
  const token = calibrationPath?.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  assert.ok(token, '投稿应返回校准链接')
  const opened = await callJson('/api/calibration/open', { token })
  assert.equal(opened.status, 200)
  const details = opened.json()
  assert.equal(details.pose.point !== null || pose?.point !== undefined, true)
  const model = await callJson('/api/calibration/model', { token }, '', origin, true)
  assert.equal(model.status, 200)
  assert.equal(model.text.slice(0, 4), 'glTF')
  const next = pose || details.pose
  const confirmed = await callJson('/api/calibration/confirm', { token, ...next })
  assert.equal(confirmed.status, 200)
  return confirmed.json()
}

const exteriorPose = {
  point: { target: [0, 0, 0], orbit: [0.35, 1.1, 15] },
  transform: { yaw: 15, scale: 1, lift: 0 },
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

test('health and builtin templates expose the backend contract', async t => {
  const { call } = await setup(t, null)
  const health = (await call('/api/health')).json()
  assert.deepEqual(Object.keys(health).sort(), ['mode', 'ok', 'uptime', 'version'])
  assert.equal(health.ok, true)
  assert.equal(health.mode, 'local')
  assert.equal(typeof health.version, 'string')
  assert.equal(typeof health.uptime, 'number')
  const templates = (await call('/api/templates')).json().templates.filter(row => row.builtin)
  assert.deepEqual(templates.map(row => row.id), ['desk-single', 'desk-row3', 'c3-dorm-v1', 'asset-v1'])
})

test('public task lifecycle, file visibility and persisted identities', async t => {
  const { call, callJson, login, restart } = await setup(t, config)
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
  const uploadedModels = model.files.filter(file => /\.glb$/i.test(file.name))
  assert.equal(uploadedModels.length, 2)
  assert.equal(model.modelUrl, model.files.at(-1).url)
  assert.equal(uploadedModels[0].openSource, false)
  assert.equal(uploadedModels[0].modelVersion, undefined)
  assert.equal(uploadedModels[1].openSource, true)
  assert.equal(uploadedModels[1].modelVersion, 1)
  assert.equal((await call(model.modelUrl, alice)).status, 404)
  assert.equal((await call(model.modelUrl, reviewer)).status, 200)
  assert.equal((await act(bob, 'approve')).status, 403)
  assert.equal((await act(reviewer, 'approve')).status, 409)
  await calibrate(callJson, model.calibrationPath, exteriorPose)
  const placement = { point: '{"target":[1,2,3],"orbit":[1,1,10]}', transform: '{"yaw":5,"scale":1,"lift":0}' }
  assert.equal((await act(alice, 'place', placement)).status, 403)
  assert.equal((await act(bob, 'place', { ...placement, transform: '{}' })).status, 400)
  assert.equal((await act(bob, 'place', placement)).status, 200)
  assert.equal((await act(reviewer, 'approve')).status, 200)
  await restart()
  assert.equal((await call('/api/me', bob)).json().login, 'bob')
  assert.equal((await call(model.modelUrl)).status, 200)
  assert.equal((await call(uploadedModels[0].url)).status, 404)
  assert.equal((await act(bob, 'withdraw')).status, 403)
  assert.equal((await act(reviewer, 'withdraw')).status, 200)
  assert.equal((await call(model.modelUrl)).status, 404)
  assert.equal((await act(reviewer, 'return')).status, 200)
  assert.equal((await act(bob, 'release')).status, 200)
  assert.equal((await call('/auth/logout', bob, {})).status, 204)
  assert.equal((await call('/api/me', bob)).json().login, null)
})

test('direct submissions stay private until review and replacement requires placement again', async t => {
  const { call, callJson, login } = await setup(t, config)
  const alice = await login('alice'), reviewer = await login('reviewer')
  const model = { title: '周边模型', place: 'gate', kind: '建模', submitted: '1',
    description: '工作说明', files: [['first.glb', triangle()]] }
  const created = (await call('/api/tasks', alice, model)).json()
  assert.equal(created.status, 'calibrate')
  assert.equal(created.calibration.status, 'pending')
  assert.equal(created.calibration.tokenHash, undefined)
  const summary = (await call('/api/tasks')).json()[0]
  assert.equal(summary.description, '')
  assert.equal(summary.modelUrl, null)
  assert.deepEqual(summary.files, [])
  const route = `/api/tasks/${created.id}/`
  const placement = { point: '{"target":[0,0,0],"orbit":[0,1,5]}', transform: '{"yaw":15,"scale":2,"lift":0}' }
  const issued = (await call(route + 'calibration-link', alice, {})).json()
  const oldToken = created.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  assert.equal((await callJson('/api/calibration/open', { token: oldToken })).status, 404)
  await calibrate(callJson, issued.calibrationPath, exteriorPose)
  assert.equal((await call(route + 'place', reviewer, placement)).status, 200)
  assert.equal((await call(route + 'return', reviewer, {})).status, 200)
  const replacement = (await call(route + 'submit', alice, { files: [['second.glb', triangle()]] })).json()
  assert.notEqual(replacement.modelUrl, created.modelUrl)
  assert.equal(replacement.transform, null)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 409)
  await calibrate(callJson, replacement.calibrationPath, exteriorPose)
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
  assert.equal((await call('/api/template-context')).json().templates.some(row=>row.id===task.id),true)
  const next={baseModel:task.modelUrl,changes:'细化桌腿',files:[['v2.glb',triangle()],['v2.blend',new Blob(['BLENDER-project'])]],reuseConsent:1}
  assert.equal((await act(bob,'evolve',next)).status,404)
  const pending=(await act(alice,'evolve',next)).json()
  assert.equal(pending.pendingVersion,2)
  const candidate=pending.versions[1].url
  const project=pending.files.find(f=>f.name==='v2.blend')
  assert.equal(project.modelVersion,pending.pendingVersion)
  assert.equal((await call(project.url,bob)).status,404)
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
  assert.equal((await call('/api/template-context')).json().templates.some(row=>row.id===task.id),true)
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

test('standalone template candidates stay private until reviewer approval', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  const fields = {
    title: '可移动阅读灯', kind: '建模', place: 'home', scope: 'exterior', submitted: '1',
    templateCandidate: '1', templateCategory: '家具', description: '桌面支架与灯头可独立调整',
    files: [['reading-lamp.glb', triangle()]],
  }
  assert.equal((await call('/api/tasks', alice, fields)).status, 400)
  assert.equal((await call('/api/tasks', alice, {
    ...fields, reuseConsent: '1', templateCategory: '未知',
  })).status, 400)
  const created = (await call('/api/tasks', alice, { ...fields, reuseConsent: '1' })).json()
  assert.equal(created.status, 'review')
  assert.equal(created.templateCandidate, true)
  assert.equal((await call('/api/tasks', bob)).json().some(task => task.id === created.id), false)
  assert.equal((await call('/api/template-context')).json().templates.some(row => row.id === created.id), false)
  assert.equal((await call(`/api/tasks/${created.id}/approve`, reviewer, {})).status, 200)
  const context = (await call('/api/template-context')).json().templates.find(row => row.id === created.id)
  assert.equal(context.templateCandidate, true)
  assert.equal(context.templateCategory, '家具')
  assert.equal((await call(created.modelUrl, bob)).status, 200)
})

test('template candidate upload rejects ordinary asset forms and requires explicit reuse consent', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), bob = await login('bob'), reviewer = await login('reviewer')
  const files = [['model.glb', triangle()], ['model.blend', new Blob(['BLENDER-project'])]]
  const fields = {
    version: 'b'.repeat(12), privacyConfirmed: '1', templateCandidate: '1',
    title: '可调阅读灯', templateCategory: '家具', description: '桌面支架与灯头可独立调整，供稿方允许审核通过后公开复用。',
    reuseConsent: '1', files,
  }
  assert.equal((await call('/api/asset-submissions', alice, {
    ...fields, asset: JSON.stringify({ kind: '家具' }),
  })).status, 400)
  assert.equal((await call('/api/template-candidates', alice, { ...fields, reuseConsent: '0' })).status, 400)
  assert.equal((await call('/api/template-candidates', alice, { ...fields, templateCategory: '未知' })).status, 400)

  const created = (await call('/api/template-candidates', alice, fields)).json()
  assert.equal(created.status, 'review')
  assert.equal(created.templateCandidate, true)
  assert.equal(created.assetId, undefined)
  const ownerTask = (await call('/api/tasks', alice)).json().find(task => task.id === created.id)
  assert.equal(ownerTask.templateReuseConsent, true)
  assert.equal((await call('/api/tasks', bob)).json().some(task => task.id === created.id), false)
  assert.equal((await call('/api/template-context')).json().templates.some(row => row.id === created.id), false)
  assert.equal((await call(`/api/tasks/${created.id}/approve`, reviewer, {})).status, 200)
  const template = (await call('/api/template-context')).json().templates.find(row => row.id === created.id)
  assert.equal(template.templateCandidate, true)
  assert.equal(template.templateCategory, '家具')
})

test('personal model revisions preserve calibrated floor placement through approval',async t=>{
  const {call,callJson,login}=await setup(t,config)
  const alice=await login('alice'), reviewer=await login('reviewer')
  const files=[['desk.glb',triangle()]]
  const task=(await call('/api/tasks',alice,{kind:'建模',title:'C8 四层电梯东侧',place:'home',scope:'interior',assetKind:'工位',
    submitted:1,spaceId:'c8-f4',privacyConfirmed:1,files})).json()
  await calibrate(callJson,task.calibrationPath)
  const calibratedTask=(await call('/api/tasks',alice)).json().find(item=>item.id===task.id)
  const path=`/api/tasks/${task.id}/`
  const layout={spaceId:'c8-f4',revision:calibratedTask.asset.revision,modelUrl:task.modelUrl,
    point:[-57,-80],yaw:27,name:'电梯东侧',footprint:[[-.5,-.4],[.5,-.4],[.5,.4],[-.5,.4]]}
  const placed=(await call(path+'merge-floor',reviewer,{layout:JSON.stringify(layout)})).json()
  assert.equal(placed.status,'done')
  const calibrated=placed.floorPlacement
  assert.deepEqual(calibrated.point,layout.point)
  assert.equal(calibrated.yaw,layout.yaw)

  const update={baseModel:task.modelUrl,files,changes:'细化桌面'}
  assert.equal((await call(path+'evolve',alice,update)).status,400)
  const next=(await call(path+'evolve',alice,{...update,privacyConfirmed:1})).json()
  assert.equal(next.modelVersion,1)
  assert.deepEqual(next.asset,calibratedTask.asset)
  assert.deepEqual(next.floorPlacement,calibrated)
  assert.equal(next.pendingVersion,2)
  assert.equal((await call(path+'approve',reviewer,{baseModel:task.modelUrl})).status,409)
  const candidate=next.versions.at(-1).url
  assert.equal((await call(path+'accept-version',reviewer,{candidate})).status,409)
  assert.equal((await call(task.modelUrl,reviewer)).status,200)
  const pendingPose={
    point:{ target:[-58,next.point.target[1],-81], orbit:[.3,1.2,20] },
    transform:{yaw:40,scale:1,lift:0},
  }
  await calibrate(callJson,next.calibrationPath,pendingPose)
  const pendingTask=(await call(`/api/tasks/${task.id}`,reviewer)).json()
  assert.deepEqual(pendingTask.point,placed.point)
  assert.deepEqual(pendingTask.transform,placed.transform)
  const approved=(await call(path+'accept-version',reviewer,{candidate})).json()
  assert.equal(approved.status,'done')
  assert.equal(approved.modelUrl,candidate)
  assert.deepEqual(approved.point,pendingPose.point)
  assert.deepEqual(approved.transform,pendingPose.transform)
  assert.deepEqual(approved.floorPlacement,calibrated)
  assert.equal((await call(task.modelUrl,reviewer)).status,200)
  assert.equal((await call(candidate,reviewer)).status,200)
})

test('non-direct indoor submissions calibrate with an asset and allow release or reasoned return', async t => {
  const { call, login } = await setup(t, config)
  const alice = await login('alice'), reviewer = await login('reviewer')
  const create = async title => (await call('/api/tasks', alice, {
    title, kind:'建模', place:'home', scope:'interior', spaceId:'c8-f4',
  })).json()
  const claimAndSubmit = async (task, who) => {
    assert.equal((await call(`/api/tasks/${task.id}/claim`, who, {})).status, 200)
    return call(`/api/tasks/${task.id}/submit`, who, {
      description:'室内工位模型', privacyConfirmed:'1', assetKind:'工位',
      files:[['desk.glb', triangle()]],
    })
  }

  const releasable = await create('室内工位释放')
  const submitted = await claimAndSubmit(releasable, alice)
  assert.equal(submitted.status, 200)
  assert.equal(submitted.json().status, 'calibrate')
  assert.equal(submitted.json().asset.kind, '工位')
  const released = await call(`/api/tasks/${releasable.id}/release`, alice, {})
  assert.equal(released.status, 200)
  assert.equal(released.json().status, 'open')

  const returnable = await create('室内工位退回')
  const second = await claimAndSubmit(returnable, alice)
  assert.equal(second.status, 200)
  assert.equal(second.json().status, 'calibrate')
  const returned = await call(`/api/tasks/${returnable.id}/return`, reviewer, {reason:'请重新校准'})
  assert.equal(returned.status, 200)
  assert.equal(returned.json().status, 'claimed')
  assert.equal(returned.json().reviewNote, '请重新校准')
})

test('uploaded images/videos and indoor models are never open-sourced and enforce privacy checks', async t => {
  const { call, callJson, login } = await setup(t, config)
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
  await calibrate(callJson, indoor.calibrationPath, exteriorPose)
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
  const context = (await call('/api/template-context')).json()
  assert.equal(context.templates.some(row => row.id === indoor.id), false)
  assert.equal(context.assets.some(row => row.id === indoor.id), false)
})

test('media remains private even on open tasks and approved indoor models stay private', async t => {
  const { call, callJson, login, root } = await setup(t, config)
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
  await calibrate(callJson, created.calibrationPath, exteriorPose)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 200)
  assert.equal((await call(created.modelUrl)).status, 404)
  assert.equal((await call(created.modelUrl, bob)).status, 404)
  assert.equal((await call(created.modelUrl, alice)).status, 200)
  assert.equal((await call('/api/tasks')).json()[0].modelUrl, null)
})

test('source model revisions stay review-gated and bound to an outdoor space and point', async t => {
  const { call, callJson, login } = await setup(t, config)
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
  assert.equal((await call(route + 'approve', reviewer, {})).status, 409)
  const placement = { point: fields.point, transform: '{"yaw":0,"scale":1,"lift":0}' }
  await calibrate(callJson, task.calibrationPath, {
    point: JSON.parse(fields.point),
    transform: { yaw: 0, scale: 1, lift: 0 },
  })
  assert.equal((await call(route + 'place', alice, placement)).status, 200)
  assert.equal((await call(route + 'approve', reviewer, {})).status, 200)
  const done = (await call('/api/tasks')).json().find(item => item.id === task.id)
  assert.equal(done.status, 'done')
  assert.equal(done.sourceEdit, true)
  const second = (await call('/api/tasks', alice, { ...fields, title: 'C 区建筑再次修订' })).json()
  const secondRoute = `/api/tasks/${second.id}/`
  await calibrate(callJson, second.calibrationPath, {
    point: JSON.parse(fields.point),
    transform: { yaw: 0, scale: 1, lift: 0 },
  })
  assert.equal((await call(secondRoute + 'place', alice, placement)).status, 200)
  assert.equal((await call(secondRoute + 'approve', reviewer, {})).status, 409)
  assert.equal((await call(route + 'withdraw', reviewer, {})).status, 200)
  assert.equal((await call(secondRoute + 'approve', reviewer, {})).status, 200)
})


test('reviewer promotes an indoor submission into a public reusable template', async t=>{
  const {call,login}=await setup(t,config)
  const alice=await login('alice'), bob=await login('bob'), reviewer=await login('reviewer')
  const created=(await call('/api/tasks',alice,{
    title:'C2 网面办公椅',kind:'建模',place:'c2-third',submitted:'1',privacyConfirmed:'1',assetKind:'家具',
    files:[['chair.glb',triangle()],['chair.blend',new Blob(['blend-source'])]],
  })).json()
  const route=`/api/tasks/${created.id}/promote-template`
  const fields={title:'网面办公椅',templateCategory:'家具',description:'网面办公椅，头枕、扶手和椅背可调。',reuseConsent:'1'}
  assert.equal((await call(created.modelUrl,bob)).status,404)
  assert.equal((await call(route,alice,fields)).status,403)
  assert.equal((await call(route,reviewer,{...fields,reuseConsent:''})).status,400)
  assert.equal((await call(route,reviewer,{...fields,templateCategory:'未知'})).status,400)
  const promoted=await call(route,reviewer,fields)
  assert.equal(promoted.status,200,promoted.text)
  const task=promoted.json()
  assert.equal(task.status,'done')
  assert.equal(task.templateCandidate,true)
  assert.equal(task.templateCategory,'家具')
  assert.equal(task.title,'网面办公椅')
  assert.equal(task.scope,'exterior')
  assert.equal(task.spaceId,undefined)
  assert.equal(task.asset,undefined)
  assert.equal(task.templateRelease.reuseConsent,true)
  const context=(await call('/api/template-context')).json()
  const row=context.templates.find(item=>item.id===created.id)
  assert.equal(row.title,'网面办公椅')
  assert.equal(row.templateCandidate,true)
  assert.equal(row.templateCategory,'家具')
  assert.equal((await call(created.modelUrl,bob)).status,200)
  const blend=task.files.find(file=>file.name==='chair.blend')
  assert.equal((await call(blend.url,bob)).status,404)
  const publicRow=(await call('/api/tasks',bob)).json().find(item=>item.id===created.id)
  assert.equal(publicRow.modelUrl,created.modelUrl)
  assert.equal(publicRow.spaceId,undefined)
  assert.equal(publicRow.templateRelease,undefined)
  assert.equal(typeof (await call('/api/tasks',reviewer)).json().find(item=>item.id===created.id).templateRelease.assetId,'string')
})

test('template promotion refuses media attachments and publishes the pending revision', async t=>{
  const {call,callJson,login}=await setup(t,config)
  const alice=await login('alice'), reviewer=await login('reviewer')
  const media=await readFile(new URL('../src/maps/zgca/gate.webp',import.meta.url))
  const photo=(await call('/api/tasks',alice,{
    title:'带原片的室内模型',kind:'建模',place:'c2-third',submitted:'1',privacyConfirmed:'1',assetKind:'家具',
    mediaConsent:'1',originals:[['evidence.webp',new Blob([media])]],files:[['chair.glb',triangle()]],
  })).json()
  const photoRoute=`/api/tasks/${photo.id}/promote-template`
  const refused=await call(photoRoute,reviewer,{
    title:'带原片模板',templateCategory:'家具',description:'不应转为模板',reuseConsent:'1',
  })
  assert.equal(refused.status,400)
  assert.match(refused.json().error,/现场影像/)

  const created=(await call('/api/tasks',alice,{
    title:'C2 工位',kind:'建模',place:'c2-third',submitted:'1',privacyConfirmed:'1',assetKind:'工位',
    files:[['desk.glb',triangle()]],
  })).json()
  await calibrate(callJson,created.calibrationPath,exteriorPose)
  const route=`/api/tasks/${created.id}/`
  assert.equal((await call(route+'approve',reviewer,{})).status,200)
  const next=(await call(route+'evolve',alice,{
    baseModel:created.modelUrl,privacyConfirmed:'1',changes:'更新椅子和双屏',
    files:[['desk.glb',triangle()]],
  })).json()
  assert.equal(next.pendingVersion,2)
  const candidate=next.versions.find(version=>version.number===2).url
  const promoted=await call(route+'promote-template',reviewer,{
    title:'单工位（双屏升降）',templateCategory:'工位',description:'可调椅与双屏',reuseConsent:'1',
  })
  assert.equal(promoted.status,200,promoted.text)
  const task=promoted.json()
  assert.equal(task.modelUrl,candidate)
  assert.equal(task.modelVersion,2)
  assert.equal(task.pendingVersion,undefined)
  assert.equal(task.status,'done')
  assert.deepEqual(task.versions.map(version=>version.status),['superseded','approved'])
  assert.equal(task.versions.some(version=>version.calibration),false)
  assert.equal((await call(created.modelUrl)).status,404)
  assert.equal((await call(candidate)).status,200)
  const context=(await call('/api/template-context')).json()
  assert.equal(context.templates.find(row=>row.id===created.id).modelVersion,2)
})
