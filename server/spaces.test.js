import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { guestHandler, guestHost } from './guest.js'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'openzgca-spaces-'))
  let handler = guestHandler(root, join(root, 'dist'))
  const server = createServer((req, res) => handler(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  const port = server.address().port
  function client(admin, cookie = '') {
    const host = admin ? `127.0.0.1:${port}` : guestHost
    return async (route = 'spaces', body) => {
      const path = `/api/${admin ? 'community/' : ''}${route}`
      const headers = { host, cookie, origin: `${admin ? 'http' : 'https'}://${host}` }
      let payload
      if (body !== undefined) {
        if (route.startsWith('tasks') || body instanceof FormData) {
          const form = body instanceof FormData ? body : new FormData()
          if (body !== form) for (const [k, v] of Object.entries(body)) form.set(k, v)
          const response = new Response(form)
          headers['content-type'] = response.headers.get('content-type')
          payload = Buffer.from(await response.arrayBuffer())
        } else {
          headers['content-type'] = 'application/json'
          payload = JSON.stringify(body)
        }
      }
      return new Promise((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port, path, headers, method: payload ? 'POST' : 'GET' }, async res => {
          const chunks = []
          for await (const chunk of res) chunks.push(chunk)
          resolve({ status: res.statusCode,
            data: res.headers['content-type'] === 'application/octet-stream' ? Buffer.concat(chunks) : JSON.parse(Buffer.concat(chunks)),
            cookie: res.headers['set-cookie']?.[0].split(';')[0] })
        })
        req.on('error', reject)
        req.end(payload)
      })
    }
  }
  const anon = client(false)
  const alice = client(false, (await anon('me')).cookie)
  const bob = client(false, (await anon('me')).cookie)
  return { anon, alice, bob, admin: client(true), restart() { handler = guestHandler(root, join(root, 'dist')) } }
}

test('indoor floor merges validate the current model, preserve private scope and can be withdrawn', async t => {
  const {alice,bob,admin,restart}=await setup(t)
  const form=new FormData()
  for (const [k,v] of Object.entries({kind:'建模',title:'走廊',place:'home',scope:'interior',
    spaceId:'c8-f4',privacyConfirmed:'1',submitted:'1',assetKind:'走廊'})) form.set(k,v)
  form.append('files',new Blob([await readFile(new URL('../public/templates/desk-single.glb',import.meta.url))]),'floor.glb')
  const created=await alice('tasks',form)
  assert.equal(created.status,201,JSON.stringify(created.data))
  const {id,asset,spaceId,modelUrl}=created.data
  const route=`tasks/${id}/merge-floor`
  const layout={spaceId,modelUrl,revision:asset.revision,point:[-57,-80],yaw:90,name:'走廊',footprint:[[0,0],[1,0],[1,2],[0,2]]}
  const body=changes=>({baseModel:modelUrl,layout:JSON.stringify({...layout,...changes})})
  assert.equal((await alice(route,body())).status,403)
  assert.equal((await admin(route,body({revision:0}))).status,409)
  assert.equal((await admin(route,body({modelUrl:'stale'}))).status,409)
  assert.equal((await admin(route,body({point:[0,0]}))).status,400)
  assert.equal((await admin(route,body({footprint:[[0,0],[1,0],[1,200]]}))).status,400)
  const merged=await admin(route,body())
  assert.equal(merged.data.status,'done',JSON.stringify(merged.data))
  assert.equal(merged.data.asset.point,null)
  assert.deepEqual(merged.data.floorPlacement.polygon,[[-57,-80],[-57,-81],[-55,-81],[-55,-80]])
  restart()
  assert.equal((await alice('tasks')).data.find(t=>t.id===id).floorPlacement.estimated,true)
  assert.equal((await bob('tasks')).data.some(t=>t.id===id),false)
  assert.equal((await bob(modelUrl.slice(5))).status,404)
  assert.equal((await admin(route,body())).status,409)
  assert.equal((await admin(`tasks/${id}/withdraw`,{})).data.floorPlacement,undefined)
})

test('outdoor reports persist with private photos across submission, review and reopening', async t => {
  const { alice, bob, admin, restart } = await setup(t)
  const sample = await readFile(new URL('../src/maps/zgca/gate.webp',import.meta.url))
  const form = new FormData()
  const report = {action:'photo',spaceId:'zone-c',point:[-21.34,15.67]}
  assert.equal((await alice('spaces',report)).status,400)
  form.set('report',JSON.stringify(report))
  form.append('images',new Blob([sample],{type:'image/webp'}),'现场.webp')
  const result = await alice('spaces',form)
  assert.equal(result.status,201,JSON.stringify(result.data))
  const {id,files} = result.data
  const route = files[0].url.slice('/api/'.length)
  assert.ok(files[0].redacted && files[0].exifStripped && !files[0].openSource)
  restart()
  assert.deepEqual((await alice()).data.proposals[0].point,report.point)
  assert.equal((await bob()).data.proposals.length,0)
  assert.equal((await bob(route)).status,404)
  assert.equal((await admin(route)).data.length,files[0].size)
  assert.equal((await admin(`spaces/${id}/accept`,{})).status,400)
  assert.equal((await admin(`spaces/${id}/resolve`,{})).data.status,'resolved')
  assert.deepEqual((await bob()).data.outcomes,[{spaceId:'zone-c',action:'photo',count:1}])
  assert.equal((await bob(route)).status,404)
  assert.equal((await alice(route)).data.length,files[0].size)
  assert.equal((await alice(`spaces/${id}/reopen`,{})).data.status,'pending')
  assert.deepEqual((await bob()).data.outcomes,[])
  form.set('report',JSON.stringify({...report,action:'correct',description:'检查立面',spaceId:'c8'}))
  assert.equal((await alice('spaces',form)).data.files.length,1)
  form.set('images',new Blob(['bad']),'invalid.txt')
  assert.equal((await alice('spaces',form)).status,400)
  assert.equal((await admin()).data.proposals.length,2)
})

test('space proposals require review, persist and reject stale edits atomically', async t => {
  const { anon, alice, bob, admin, restart } = await setup(t)
  const add = { action: 'add', parentId: 'zone-c', kind: 'building', name: '测试楼', description: '不公开的备注',
    polygon: [[0, 0], [1, 0], [0, 1], [0, 0]], center: [0.2, 0.3] }
  assert.equal((await anon('spaces', add)).status, 401)
  assert.equal((await alice('spaces', add)).status,403)
  const { status, data: draft } = await admin('spaces', add)
  assert.equal(status, 201)
  assert.equal(draft.mine, true)
  assert.equal(draft.creatorId, undefined)
  assert.equal(draft.polygon.length, 3)
  assert.equal((await admin()).data.proposals.length, 1)
  assert.equal((await bob()).data.proposals.length, 0)
  assert.equal((await bob()).data.spaces.some(s => s.id === draft.spaceId), false)
  const accept = `spaces/${draft.id}/accept`
  assert.equal((await alice(accept, {})).status, 403)
  assert.equal((await admin(accept, {})).data.status, 'accepted')
  assert.equal((await admin(accept, {})).status, 409)
  restart()
  const lookup = async () => (await anon()).data.spaces.find(s => s.id === draft.spaceId)
  const space = await lookup()
  assert.equal(space.name, add.name)
  assert.equal(space.edition, 1)
  assert.equal(space.description, undefined)
  assert.equal(space.creator, undefined)
  const edit = { action: 'edit', spaceId: draft.spaceId, edition: 1, name: '更新楼名' }
  const updates = await Promise.all([admin('spaces', edit), admin('spaces', { ...edit, name: '另一楼名' })])
  const results = await Promise.all(updates.map(({ data }) => admin(`spaces/${data.id}/accept`, {})))
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
  assert.equal((await lookup()).edition, 2)
  assert.deepEqual((await lookup()).center, add.center)
  assert.equal((await admin('spaces', edit)).status, 409)
  const accepted = results.find(r=>r.status===200).data
  const restore = `spaces/${accepted.id}/restore`
  assert.equal((await alice(restore,{edition:2})).status,403)
  assert.equal((await admin(restore,{edition:1})).status,409)
  const restored = (await admin(restore,{edition:2})).data
  assert.equal(restored.status,'pending')
  assert.equal((await lookup()).edition,2)
  assert.equal((await admin(`spaces/${restored.id}/accept`, {})).status,200)
  assert.equal((await lookup()).name, add.name)
  assert.equal((await lookup()).edition,3)
  assert.equal((await alice()).data.proposals.some(p=>p.previous),false)
})

test('public floor shells never include private rooms, proposals or tasks', async t => {
  const { alice, bob, admin } = await setup(t)
  const indoor = 'c2-f3'
  const catalogue = (await alice()).data
  assert.equal(catalogue.desks,undefined)
  assert.equal(catalogue.spaces.filter(s=>s.shell).length,34)
  assert.equal(catalogue.spaces.some(s=>s.indoor && !s.shell),false)
  for (const [id,n] of Object.entries({c1:6,c2:6,c3:6,c5:4,c7:4,c8:4,c9:4})) {
    assert.equal(catalogue.spaces.filter(s=>s.shell && s.parentId===id).length,n)
  }
  assert.equal((await admin()).data.spaces.find(s => s.id === indoor).indoor, true)
  const room = { action: 'add', parentId: indoor, kind: 'room', name: '测试房间', indoor: false }
  assert.equal((await alice('spaces', room)).status, 403)
  const draft = (await admin('spaces', room)).data
  assert.equal(draft.indoor, true)
  assert.equal((await admin(`spaces/${draft.id}/accept`, {})).status, 200)
  assert.equal((await alice('spaces', { action: 'edit', spaceId: draft.spaceId, name: '改名' })).status, 403)
  const floor = { action: 'add', parentId: 'c2', kind: 'floor', level: 3, name: '重复楼层' }
  const duplicate = await admin('spaces', floor)
  assert.equal(duplicate.status, 201)
  assert.equal(duplicate.data.indoor, true)
  assert.equal((await admin(`spaces/${duplicate.data.id}/accept`, {})).status, 409)
  assert.equal((await bob()).data.proposals.length, 0)
  const task = { place: 'gate', scope: 'exterior', spaceId: draft.spaceId, kind: '采集', title: '内部任务' }
  assert.equal((await alice('tasks', task)).status, 404)
  assert.equal((await alice('tasks', { ...task, spaceId: 'missing' })).status, 404)
  const bound = (await admin('tasks', task)).data
  assert.equal(bound.spaceId, draft.spaceId)
  assert.match(bound.spacePath, /C2 学生公寓 \/ 3 层 \/ 测试房间$/)
  assert.equal(bound.spaceEdition, 1)
  assert.equal(bound.scope, 'interior')
  assert.equal(bound.openSource, false)
  assert.equal((await bob('tasks')).data.some(s => s.id === bound.id), false)
  assert.equal((await bob(`tasks/${bound.id}/claim`, {})).status, 404)
  assert.equal((await alice('tasks', { ...task, spaceId: 'c2' })).data.spaceId, 'c2')
  const legacy = (await alice('tasks', { ...task, spaceId: '', scope: 'interior', description: '私密备注' })).data
  const shell = (await bob('tasks')).data.find(s => s.id === legacy.id)
  assert.equal(shell.description, '')
  assert.equal(shell.place, undefined)
  assert.equal((await bob(`tasks/${legacy.id}/claim`, {})).status, 404)
})

test('corrections can be resolved, returned and reopened; invalid geometry and hierarchy are rejected', async t => {
  const { alice, bob, admin } = await setup(t)
  const body = { action: 'correct', spaceId: 'gate', description: '位置偏移', category: '位置', point: [1, 2] }
  const { data } = await alice('spaces', body)
  const route = `spaces/${data.id}/`
  assert.equal((await admin(route + 'accept', {})).status, 400)
  assert.equal((await alice(route + 'resolve', {})).status, 403)
  assert.equal((await admin(route + 'resolve', { feedback: '已核对' })).data.status, 'resolved')
  assert.equal((await alice()).data.proposals[0].feedback, '已核对')
  assert.equal((await bob(route + 'reopen', {})).status, 403)
  assert.equal((await alice(route + 'reopen', {})).data.status, 'pending')
  assert.equal((await admin(route + 'return', {})).data.status, 'returned')
  assert.equal((await admin(route + 'reopen', {})).data.status, 'pending')
  const add = { action: 'add', parentId: 'c2', kind: 'area', name: '测试区域' }
  for (const invalid of [
    { ...add, kind: 'room' }, { ...add, kind: 'floor' }, { ...add, kind: 'floor', level: 1.5 },
    { ...add, center: ['1', 2] }, { ...add, polygon: [[0, 0], [1, 1], [2, 2]] },
    { ...add, polygon: [[0, 0], [2, 2], [1, 0], [0, 2]] }, { ...body, description: '' },
    { action: 'edit', spaceId: 'c2', indoor: true }, { action: 'edit', spaceId: 'gate', parentId: 'c2' },
  ]) assert.equal((await admin('spaces', invalid)).status, 400)
  assert.equal((await alice('spaces', { ...body, description: 'a'.repeat(65536) })).status, 413)
})

test('maintainers can attach room reports to existing floors', async t => {
  const { alice, bob, admin } = await setup(t)
  for (const floorLevel of [3, 91]) {
    const {status, data:p} = await admin('spaces', {action:'add', parentId:'c2', kind:'room', floorLevel, name:'匿名补充'})
    assert.equal(status,201)
    assert.equal(p.parentId,'c2')
    assert.equal(p.indoor,true)
    const result = await admin(`spaces/${p.id}/accept`, {})
    assert.equal(result.status, floorLevel === 3 ? 200 : 409)
    if (floorLevel === 3) assert.equal((await admin()).data.spaces.find(s=>s.id===p.spaceId).parentId, 'c2-f3')
    assert.equal((await alice()).data.spaces.some(s=>s.id===p.spaceId), false)
    assert.equal((await bob()).data.proposals.length,0)
  }
})

test('C3 template is public, room instances remain private and scoped to C3', async t => {
  const { alice, bob, admin } = await setup(t)
  const catalogue = (await alice()).data.spaces
  const c3 = catalogue.find(s=>s.id==='c3')
  assert.equal(c3.roomTemplate.preview, '/dorm/render.webp')
  assert.equal(catalogue.filter(s=>s.roomTemplate).length, 1)
  const room = {action:'add',kind:'room',name:'样板单元',floorLevel:3,templateId:c3.roomTemplate.id}
  assert.equal((await admin('spaces',{...room,parentId:'c2'})).status,400)
  const report = (await admin('spaces',{...room,parentId:'c3'})).data
  assert.equal((await admin(`spaces/${report.id}/accept`,{})).status,200)
  const stored = (await admin()).data.spaces.find(s=>s.id===report.spaceId)
  assert.equal(stored.templateId,room.templateId)
  assert.equal(stored.parentId,'c3-f3')
  assert.equal(stored.indoor,true)
  assert.equal((await bob()).data.spaces.some(s=>s.id===stored.id),false)
})
