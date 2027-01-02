import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
  async function call(path, cookie = '', fields, source = origin, extraHeaders = {}) {
    const port = server.address().port
    const headers = { host: mode ? 'campus.test' : `127.0.0.1:${port}`, cookie, ...extraHeaders }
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
        const bytes = Buffer.concat(parts)
        const text = bytes.toString()
        done({ status: res.statusCode, headers: res.headers, bytes, text, json: () => JSON.parse(text) })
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
  assert.deepEqual(templates.map(row => row.id), ['desk-single', 'desk-row3', 'c3-dorm-v1', 'meeting-c8', 'asset-v1'])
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

test('calibration persists the full six-axis pose and terrain evidence', async t => {
  const { call, callJson, login } = await setup(t, config)
  const alice = await login('alice')
  const pose = {
    point: { target: [12, 0.2, -30], orbit: [0.4, 1.1, 18] },
    transform: { translation: [0.75, 0.3, -0.4], rotation: [3, 27, -2], scale: 1.25 },
    surface: { source: 'campus-terrain', minY: -0.02, maxY: 0.06, spread: 0.08, samples: 25, stable: false },
  }
  const created = (await call('/api/tasks', alice, {
    kind: '建模', title: 'C 区入口六轴校准', place: 'gate', submitted: '1',
    files: [['entrance.glb', triangle()]],
  })).json()
  await calibrate(callJson, created.calibrationPath, pose)
  const task = (await call(`/api/tasks/${created.id}`, alice)).json()
  assert.deepEqual(task.transform, pose.transform)
  const calibration = task.versions.at(-1).calibration
  assert.deepEqual(calibration.pose.transform, pose.transform)
  assert.deepEqual(calibration.pose.surface, { ...pose.surface, stable: true })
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
    transform:{translation:[0,0,0],rotation:[0,40,0],scale:1},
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

test('persisted chunk store resumes missing offsets across store restarts', async t => {
  const { createChunkStore, uploadIdentity } = await import('./submission-chunks.js')
  const { createHash } = await import('node:crypto')
  const root = await mkdtemp(join(tmpdir(), 'oz-chunks-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const block = 2 * 1024 * 1024
  const part0 = Buffer.alloc(block, 0x41)
  const part1 = Buffer.alloc(block, 0x42)
  const part2 = Buffer.alloc(1024, 0x43)
  const full = Buffer.concat([part0, part1, part2])
  const digest = createHash('sha256').update(full).digest('hex')
  const identity = uploadIdentity('a'.repeat(64), 'deadbeef0123')

  const store1 = createChunkStore(root)
  assert.equal(await store1.append({ identity, offset: 0, total: full.length, block, digest, bytes: part0 }, 'asset'), null)
  // Simulate HTTP 502 / server restart with a brand new store instance reading the same root.
  const store2 = createChunkStore(root)
  const prog1 = await store2.progress(identity)
  assert.equal(prog1.offset, block)
  assert.deepEqual(prog1.receivedOffsets, [0])
  assert.deepEqual(prog1.missingOffsets, [block, block * 2])

  // Idempotent replay of already-acknowledged block succeeds.
  assert.equal(await store2.append({ identity, offset: 0, total: full.length, block, digest, bytes: part0 }, 'asset'), null)
  // Out-of-order upload of block 2 works, leaving block 1 as missing.
  assert.equal(await store2.append({ identity, offset: block * 2, total: full.length, block, digest, bytes: part2 }, 'asset'), null)
  const prog2 = await store2.progress(identity)
  assert.deepEqual(prog2.missingOffsets, [block])
  // Supplying the final missing block completes assembly.
  const stream = await store2.append({ identity, offset: block, total: full.length, block, digest, bytes: part1 }, 'asset')
  assert.ok(stream)
  const chunks = []
  for await (const c of stream) chunks.push(c)
  assert.equal(Buffer.concat(chunks).equals(full), true)
  const progAfter = await store2.progress(identity)
  assert.equal(progAfter.offset, 0)
})

test('outdoor claim persists point/taskMode and auto-linked asset submission updates via updateToken without re-binding', async t => {
  const { call, callJson, login } = await setup(t, config)
  const alice = await login('alice')
  const claimRes = await callJson('/api/claims', {
    spaceId: 'zone-c', nickname: '松柏', name: 'C区入口改造测试', description: '核对旗帜与道闸',
    point: [2.5, 6.25], taskMode: 'revision',
  }, alice)
  assert.equal(claimRes.status, 201, claimRes.text)
  assert.deepEqual(claimRes.json().claim.point, [2.5, 6.25])
  assert.equal(claimRes.json().claim.taskMode, 'revision')
  const claimId = claimRes.json().claim.id
  const grantToken = (await callJson(`/api/claims/${claimId}/authorize`, {}, alice)).json().token

  const blend = new Blob([Buffer.from('BLENDER-v402dummy')], { type: 'application/octet-stream' })
  const patchJson = JSON.stringify({
    schemaVersion: 1, baseVersion: 'testbase', ops: [
      { id: 'rm-col', op: 'REMOVE', targetSemanticId: 'c5_columns', confidence: 'user_confirmed' },
    ],
  })
  const camerasJson = JSON.stringify({
    schemaVersion: 1,
    sharedIntrinsics: { focalMm: 16, sensorWidthMm: 36, width: 1920, height: 1080 },
    views: [{
      viewId: 'cam-01', role: 'target', location: [0, -20, 1.7], rotationEuler: [1.55, 0, 0],
      focalMm: 16, sensorWidthMm: 36,
    }],
  })
  const qaJson = JSON.stringify({
    schemaVersion: 1, verifierMode: 'subagent',
    checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
    alignmentViews: [{ viewId: 'cam-01', status: 'PASS' }],
    reviewViews: [{ viewId: 'cam-01', status: 'PASS' }],
  })
  const version = '0123456789ab'
  const createdRes = await call('/api/asset-submissions', alice, {
    version, privacyConfirmed: '1',
    asset: JSON.stringify({ kind: '设施', spaceId: 'zone-c', note: 'C区入口', scope: 'exterior', taskMode: 'revision' }),
    claimId, claimToken: grantToken,
    patch: patchJson, cameras: camerasJson, qaReport: qaJson,
    files: [['model.blend', blend], ['model.glb', triangle()]],
  })
  assert.equal(createdRes.status, 201, createdRes.text)
  const created = createdRes.json()
  assert.equal(created.scope, 'exterior')
  assert.equal(created.bound, true)
  assert.match(created.updateToken, /^[a-f0-9]{64}$/)

  // Opening calibration exposes scenePatch & reviewCameras.
  const calToken = created.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const calOpen = await callJson('/api/calibration/open', { token: calToken })
  assert.equal(calOpen.status, 200)
  assert.equal(calOpen.json().task.scenePatch.ops.length, 1)
  assert.equal(calOpen.json().task.reviewCameras.views.length, 1)

  // Confirm calibration so the task enters review (evolve requires review/done).
  await calibrate(callJson, created.calibrationPath, exteriorPose)

  // Another session with NO cookie uses X-Task-Update-Token directly to evolve without calling /bind.
  const modelUrl = (await call(`/api/tasks/${created.id}`, alice)).json().modelUrl
  const evolveRes = await call(`/api/tasks/${created.id}/evolve`, '', {
    baseModel: modelUrl,
    changes: '优化道闸角度',
    privacyConfirmed: '1',
    files: [['model.blend', new Blob([Buffer.from('BLENDER-v402dummy2')])], ['model.glb', triangle()]],
  }, origin, { 'x-task-update-token': created.updateToken })
  assert.equal(evolveRes.status, 200, evolveRes.text)
  assert.equal(evolveRes.json().modelVersion, 2)
  const calLinkRes = await callJson(`/api/tasks/${created.id}/calibration-link`, {}, '', origin)
  assert.equal(calLinkRes.status, 401)
})

test('GET /api/scene-base returns extracted manifest and textured GLB', async t => {
  const { call } = await setup(t, config)
  const manifestRes = await call('/api/scene-base?x=0&z=5&editRadius=35&contextRadius=100&spaceId=zone-c&format=manifest')
  assert.equal(manifestRes.status, 200, manifestRes.text)
  const manifest = manifestRes.json()
  assert.ok(manifest.baseVersion)
  assert.ok(manifest.layers.includes('Flags'))
  assert.ok(manifest.layers.includes('Streets'))
  assert.ok(manifest.layers.includes('Ground'))
  assert.ok(manifest.texturedCount > 15, `expected >15 textured objects, got ${manifest.texturedCount}`)
  for (const kind of ['leaf', 'pave', 'road', 'lawn', 'shade', 'flag']) {
    assert.ok(manifest.objects.some(o => o.kind === kind && o.textured === true), `missing textured kind ${kind}`)
  }

  const glbRes = await call('/api/scene-base?x=0&z=5&editRadius=35&contextRadius=100&spaceId=zone-c&format=glb')
  assert.equal(glbRes.status, 200)
  assert.ok(glbRes.bytes.length > 100000)
  assert.equal(glbRes.bytes.subarray(0, 4).toString(), 'glTF')
  const jsonLen = glbRes.bytes.readUInt32LE(12)
  const doc = JSON.parse(glbRes.bytes.subarray(20, 20 + jsonLen).toString('utf8'))
  const leafMat = (doc.materials || []).find(m => m.name === 'Mat_leaf')
  assert.ok(leafMat, 'missing Mat_leaf in GLB')
  assert.equal(leafMat.alphaMode, 'MASK')
  assert.equal(leafMat.alphaCutoff, 0.22)
  assert.equal(leafMat.doubleSided, true)
  assert.ok(leafMat.pbrMetallicRoughness?.baseColorTexture, 'Mat_leaf missing baseColorTexture')
  assert.deepEqual(leafMat.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1], [1, 1, 1, 1])
  const shadeMat = (doc.materials || []).find(m => m.name === 'Mat_shade')
  assert.ok(shadeMat, 'missing Mat_shade in GLB')
  assert.equal(shadeMat.alphaMode, 'BLEND')
  const texNames = new Set([
    ...(doc.textures || []).map(x => x.name),
    ...(doc.images || []).map(x => x.name),
  ])
  for (const name of ['OZ_PUBLIC_BASE_leaf', 'OZ_PUBLIC_BASE_pave', 'OZ_PUBLIC_BASE_road', 'OZ_PUBLIC_BASE_lawn']) {
    assert.ok(texNames.has(name), `missing embedded texture ${name}`)
  }
})

test('evolve works while calibrate, claimed tasks submit via submit-token without cookie, and resume keeps updateToken', async t => {
  const { call, callJson, login } = await setup(t, config)
  const { uploadIdentity, previousSubmission } = await import('./submission-chunks.js')
  const alice = await login('alice')

  // 1) evolve while status === 'calibrate' via X-Task-Update-Token
  const claimRes = await callJson('/api/claims', {
    spaceId: 'zone-c', nickname: '松柏', name: '待校准迭代测试', description: '待校准状态下直接迭代',
    point: [1.5, 4.5], taskMode: 'revision',
  }, alice)
  assert.equal(claimRes.status, 201, claimRes.text)
  const claimId = claimRes.json().claim.id
  const grantToken = (await callJson(`/api/claims/${claimId}/authorize`, {}, alice)).json().token
  const blend = new Blob([Buffer.from('BLENDER-v402dummy')], { type: 'application/octet-stream' })
  const createdRes = await call('/api/asset-submissions', alice, {
    version: 'abcdef012345', privacyConfirmed: '1',
    asset: JSON.stringify({ kind: '设施', spaceId: 'zone-c', note: '待校准迭代', scope: 'exterior', taskMode: 'revision' }),
    claimId, claimToken: grantToken,
    files: [['model.blend', blend], ['model.glb', triangle()]],
  })
  assert.equal(createdRes.status, 201, createdRes.text)
  const created = createdRes.json()
  assert.equal(created.status, 'calibrate')
  assert.match(created.updateToken, /^[a-f0-9]{64}$/)

  const v1Url = (await call(`/api/tasks/${created.id}`, alice)).json().modelUrl
  const evolveRes = await call(`/api/tasks/${created.id}/evolve`, '', {
    baseModel: v1Url,
    changes: '待校准时补充栏杆细节',
    privacyConfirmed: '1',
    files: [['model.blend', new Blob([Buffer.from('BLENDER-v402dummy2')])], ['model.glb', triangle()]],
  }, origin, { 'x-task-update-token': created.updateToken })
  assert.equal(evolveRes.status, 200, evolveRes.text)
  assert.equal(evolveRes.json().status, 'calibrate')
  assert.equal(evolveRes.json().modelVersion, 2)
  assert.match(evolveRes.json().calibrationPath, /^\/#calibrate\/[a-f0-9]{64}$/)

  // 2) claim open modeling task -> submit-token -> submit GLB with NO cookie
  const openRes = await call('/api/tasks', alice, {
    place: 'home', kind: '建模', scope: 'exterior',
    title: '任务大厅认领后免绑定提交', description: '待认领建模任务',
  })
  assert.equal(openRes.status, 201, openRes.text)
  const openId = openRes.json().id
  assert.equal((await call(`/api/tasks/${openId}/claim`, alice, {})).status, 200)
  const tokenRes = await callJson(`/api/tasks/${openId}/submit-token`, {}, alice)
  assert.equal(tokenRes.status, 200, tokenRes.text)
  const { token: submitToken } = tokenRes.json()
  assert.match(submitToken, /^[a-f0-9]{64}$/)

  const submitRes = await call(`/api/tasks/${openId}/submit`, '', {
    privacyConfirmed: '1',
    description: 'CLI 直接提交到已认领任务',
    files: [['model.blend', blend], ['model.glb', triangle()]],
  }, origin, { 'x-task-update-token': submitToken })
  assert.equal(submitRes.status, 200, submitRes.text)
  assert.equal(submitRes.json().status, 'calibrate')
  assert.match(submitRes.json().calibrationPath, /^\/#calibrate\/[a-f0-9]{64}$/)

  // 3) previousSubmission preserves deterministic updateToken on auto-bound resume
  const key = 'a'.repeat(64)
  const identity = uploadIdentity(key, 'fedcba987654')
  const fakeTask = {
    id: 'task-resume-1',
    uploadHash: identity.uploadHash,
    sourceVersion: identity.version,
    status: 'calibrate',
    files: [],
    updateTokenHash: createHash('sha256').update(`update:${identity.updateToken}`).digest('hex'),
  }
  const resumed = previousSubmission([fakeTask], identity)
  assert.equal(resumed.bound, true)
  assert.equal(resumed.updateToken, identity.updateToken)
})

test('scene-base exposes semanticGroups, connectionZones and coordinateSystem for zone-c entrance', async t => {
  const { call } = await setup(t, config)
  const manifestRes = await call('/api/scene-base?x=20&z=10&editRadius=55&contextRadius=120&blendMargin=12&spaceId=zone-c&format=manifest')
  assert.equal(manifestRes.status, 200, manifestRes.text)
  const manifest = manifestRes.json()
  assert.equal(manifest.coordinateSystem.recommendedUploadCoordinateSpace, 'world')
  assert.ok(Array.isArray(manifest.blendBounds) && manifest.blendBounds.length === 6)
  assert.ok(Array.isArray(manifest.connectionZones) && manifest.connectionZones.length > 0)
  const groupIds = new Set((manifest.semanticGroups || []).map(g => g.semanticId))
  for (const requiredId of ['c5_roof', 'c5_c9_pergola_beams', 'c5_c9_pergola_side_beams', 'east_gate_bollards', 'east_gate_pillars']) {
    assert.ok(groupIds.has(requiredId), `missing semanticGroup ${requiredId}`)
  }
})

test('world-coordinate upload preserves transform across calibration and allows disjoint sourceEdit patches', async t => {
  const { call, callJson, login } = await setup(t, config)
  const alice = await login('alice')
  const reviewer = await login('reviewer')
  const blend = new Blob([Buffer.from('BLENDER-v402world')], { type: 'application/octet-stream' })

  async function submitPatchTask(version, targetSemanticId, anchor) {
    const patchJson = JSON.stringify({
      schemaVersion: 1,
      baseVersion: 'v2base123456',
      editBounds: [anchor[0] - 5, -5, anchor[2] - 5, anchor[0] + 5, 25, anchor[2] + 5],
      ops: [{ id: `rep-${targetSemanticId}`, op: 'REPLACE', targetSemanticId, nodeName: 'ReplacedMesh' }],
    })
    const placementJson = JSON.stringify({
      coordinateSpace: 'world',
      anchor,
      translation: [0.25, 0, -0.5],
      rotation: [0, 0, 0],
      scale: 1,
      autoGround: false,
      baseVersion: 'v2base123456',
    })
    const res = await call('/api/asset-submissions', alice, {
      version, privacyConfirmed: '1',
      asset: JSON.stringify({
        kind: '设施', spaceId: 'zone-c', scope: 'exterior',
        coordinateSpace: 'world', baseVersion: 'v2base123456', note: `replace ${targetSemanticId}`,
      }),
      patch: patchJson,
      placement: placementJson,
      files: [['model.blend', blend], ['model.glb', triangle()]],
    })
    assert.equal(res.status, 201, res.text)
    return res.json()
  }

  const t1 = await submitPatchTask('112233445566', 'c5_c9_pergola_beams', [1, 18.6, -15])
  assert.equal(t1.scope, 'exterior')
  assert.equal(t1.coordinateSpace, 'world')
  const calToken1 = t1.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const open1 = (await callJson('/api/calibration/open', { token: calToken1 })).json()
  assert.equal(open1.pose.coordinateSpace, 'world')
  assert.equal(open1.pose.autoGround, false)
  assert.equal(open1.pose.prealigned, true)
  assert.deepEqual(open1.pose.transform.translation, [0.25, 0, -0.5])
  assert.equal(open1.task.sourceEdit, true)

  const confirm1 = await callJson('/api/calibration/confirm', {
    token: calToken1, point: open1.pose.point, transform: open1.pose.transform, coordinateSpace: 'world',
  })
  assert.equal(confirm1.status, 200, confirm1.text)
  const approve1 = await call(`/api/tasks/${t1.id}/approve`, reviewer, {})
  assert.equal(approve1.status, 200, approve1.text)

  // Disjoint semantic ID in the same zone-c can be approved concurrently.
  const t2 = await submitPatchTask('223344556677', 'east_gate_bollards', [19.5, 0.1, 32.3])
  const calToken2 = t2.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const open2 = (await callJson('/api/calibration/open', { token: calToken2 })).json()
  await callJson('/api/calibration/confirm', {
    token: calToken2, point: open2.pose.point, transform: open2.pose.transform, coordinateSpace: 'world',
  })
  const approve2 = await call(`/api/tasks/${t2.id}/approve`, reviewer, {})
  assert.equal(approve2.status, 200, approve2.text)

  // Conflicting semantic ID in zone-c must return 409.
  const t3 = await submitPatchTask('334455667788', 'east_gate_bollards', [19.5, 0.1, 32.3])
  const calToken3 = t3.calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const open3 = (await callJson('/api/calibration/open', { token: calToken3 })).json()
  await callJson('/api/calibration/confirm', {
    token: calToken3, point: open3.pose.point, transform: open3.pose.transform, coordinateSpace: 'world',
  })
  const approve3 = await call(`/api/tasks/${t3.id}/approve`, reviewer, {})
  assert.equal(approve3.status, 409, approve3.text)

  // Evolve approved world task with new placement and verify v2 initialPose carries it.
  const v2Res = await call(`/api/tasks/${t2.id}/evolve`, alice, {
    baseModel: approve2.json().modelUrl,
    changes: '微调护柱间距',
    privacyConfirmed: '1',
    placement: JSON.stringify({
      coordinateSpace: 'world', anchor: [19.5, 0.1, 32.3],
      translation: [0.5, 0, -0.2], rotation: [0, 2, 0], scale: 1, autoGround: false, baseVersion: 'v2base123456',
    }),
    files: [['model.blend', blend], ['model.glb', triangle()]],
  })
  assert.equal(v2Res.status, 200, v2Res.text)
  const v2CalToken = v2Res.json().calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const v2Open = (await callJson('/api/calibration/open', { token: v2CalToken })).json()
  assert.equal(v2Open.pose.coordinateSpace, 'world')
  assert.deepEqual(v2Open.pose.transform.translation, [0.5, 0, -0.2])

  // Invalid Scene Patch returns HTTP 400 with exact failing field path.
  const badPatchRes = await call('/api/asset-submissions', alice, {
    version: '445566778899', privacyConfirmed: '1',
    asset: JSON.stringify({ kind: '设施', spaceId: 'zone-c', scope: 'exterior' }),
    patch: JSON.stringify({ schemaVersion: 1, ops: [], blendedConnections: [{ id: 'c0', kind: 'bogus_kind' }] }),
    files: [['model.blend', blend], ['model.glb', triangle()]],
  })
  assert.equal(badPatchRes.status, 400, badPatchRes.text)
  assert.match(badPatchRes.json().error, /Scene Patch字段校验未通过：.*blendedConnections\[0\]\.kind/)

  // accept-version must also reject evolved Scene Patches that conflict with another done task.
  const conflictV2 = await call(`/api/tasks/${t1.id}/evolve`, alice, {
    baseModel: approve1.json().modelUrl,
    changes: '尝试替换已被 t2 修订的东门护柱',
    privacyConfirmed: '1',
    patch: JSON.stringify({
      schemaVersion: 1,
      baseVersion: 'v2base123456',
      ops: [{ id: 'op-conflict', op: 'REPLACE', targetSemanticId: 'east_gate_bollards', nodeName: 'Geom' }],
    }),
    files: [['model.blend', blend], ['model.glb', triangle()]],
  })
  assert.equal(conflictV2.status, 200, conflictV2.text)
  const c1Token = conflictV2.json().calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
  const c1Open = (await callJson('/api/calibration/open', { token: c1Token })).json()
  await callJson('/api/calibration/confirm', {
    token: c1Token, point: c1Open.pose.point, transform: c1Open.pose.transform, coordinateSpace: 'world',
  })
  const candidateUrl = (await call(`/api/tasks/${t1.id}`, reviewer)).json().versions.at(-1).url
  const acceptConflict = await call(`/api/tasks/${t1.id}/accept-version`, reviewer, {
    candidate: candidateUrl,
  })
  assert.equal(acceptConflict.status, 409, acceptConflict.text)
})
