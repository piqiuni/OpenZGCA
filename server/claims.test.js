import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createClaimStore } from './claims.js'
import { createApi } from './local.js'
import { createSpaceStore } from './spaces.js'

const sample = {spaceId:'c3-f2', nickname:'小星', name:'靠窗 A 桌', description:'东侧窗边第一排'}

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'oz-claims-'))
  const api = createApi(root, {
    identity(req) {
      const id = req.headers['x-user'] || null
      return {id, login:'private-login', reviewer:id === 'admin'}
    },
  })
  const server = createServer((req, res) => api(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(root, {recursive:true, force:true})
  })
  const url = `http://127.0.0.1:${server.address().port}/api/claims`
  async function call(user, path = '', body) {
    const response = await fetch(url + path, {
      headers:{'x-user':user, 'Content-Type':'application/json'},
      method:body === undefined ? 'GET' : 'POST',
      body:JSON.stringify(body),
    })
    return {status:response.status, ...await response.json()}
  }
  return {root, call}
}

test('the same normalized place has one slot, scoped to the public floor', async t => {
  const {call} = await setup(t)
  const results = await Promise.all([
    call('first', '', sample),
    call('second', '', {...sample, name:' 靠窗-ａ桌。 '}),
  ])
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409])
  assert.equal((await call('first', '', {...sample, name:'靠窗 B 桌'})).status, 201)
  assert.equal((await call('second', '', {...sample, spaceId:'c3-f3'})).status, 201)
  assert.equal((await call('second', '', {...sample, spaceId:'c2'})).status, 201)
  assert.equal((await call('second', '', {...sample, spaceId:'mall'})).status, 201)
  const {claims} = await call('other', '?spaceId=c3-f2')
  assert.deepEqual(claims.map(c => c.relation), ['same','same','building','nearby'])
  assert.equal(claims[0].spaceName, 'C3 / 2 层')
  assert.ok(claims.every(c => !c.mine && c.status === 'claimed'))
  assert.doesNotMatch(JSON.stringify(claims), /ownerId|private-login|first|second/)
  assert.equal((await call('other', '?spaceId=zone-c')).claims.length, 4)
  assert.equal((await call('other')).claims.length, 0)
  assert.equal((await call('first')).claims.length + (await call('second')).claims.length, 5)
})

test('public fields are validated even for reviewers and private locations stay hidden', async t => {
  const {call} = await setup(t)
  assert.equal((await call('', '', sample)).status, 401)
  for (const spaceId of ['c2-f3-r001', 'unknown', 'c8-f5', '']) {
    assert.equal((await call('admin', '', {...sample, spaceId})).status, 404)
    assert.equal((await call('admin', '?spaceId=' + spaceId)).status, 404)
  }
  for (const input of [{nickname:' '}, {nickname:'a'.repeat(25)}, {name:'——'}, {name:'a'.repeat(61)},
    {description:[]}, {description:'a'.repeat(301)}, {ownerId:'other'}, {deskId:'A82001'},
    {name:'A82001'}, {description:'4W0001'}, {nickname:'ＷＳ－１２３４５６７８'}, {description:'c2-f3-r001'},
    {nickname:'private@example.com'}, {description:'138 1234 5678'}]) {
    assert.equal((await call('admin', '', {...sample, ...input})).status, 400)
  }
  assert.equal((await call('admin')).claims.length, 0)
})

test('claims without a space filter list caller claims with linked task state', async t => {
  const {root, call} = await setup(t)
  const {claim} = await call('first', '', sample)
  await writeFile(join(root, 'tasks.json'), JSON.stringify([
    {id:'linked-task', claimId:claim.id, status:'review'},
  ]))
  const result = await call('first')
  assert.equal(result.status, 200)
  assert.equal(result.claims.length, 1)
  assert.equal(result.claims[0].id, claim.id)
  assert.equal(result.claims[0].taskId, 'linked-task')
  assert.equal(result.claims[0].taskStatus, 'review')
})

test('only owner or reviewer can release a persisted place and make it available again', async t => {
  const {root, call} = await setup(t)
  const {claim} = await call('first', '', {...sample, nickname:' 小星 '})
  assert.equal(claim.nickname, sample.nickname)
  assert.ok(claim.mine)
  const reopened = createClaimStore(root, createSpaceStore(root), async () => [])
  assert.deepEqual(await reopened.activeIds(), new Set([claim.id]))
  const path = `/${claim.id}/release`
  assert.equal((await call('second', path, {})).status, 403)
  assert.equal((await call('first', path, {})).ok, true)
  assert.equal((await call('first', path, {})).status, 404)
  assert.equal(await reopened.owned(claim.id, {id:'first'}), null)
  const next = await call('second', '', sample)
  assert.equal(next.status, 201)
  assert.equal((await call('admin', `/${next.claim.id}/release`, {})).ok, true)
  assert.equal((await reopened.activeIds()).size, 0)
})

test('claim follows task approval and withdrawal without exposing task contents', async t => {
  const {root, call} = await setup(t)
  const {claim} = await call('first', '', sample)
  const owner = {id:'first'}
  const task = {claimId:claim.id, status:'review', title:'private-title'}
  const store = createClaimStore(root, createSpaceStore(root), async () => [task])
  assert.equal(await store.owned(claim.id, {id:'second'}), null)
  assert.deepEqual(await store.owned(claim.id, owner), claim)
  task.status = 'done'
  assert.equal(await store.owned(claim.id, owner), null)
  assert.deepEqual(await store.list(null, owner), [{...claim, status:'done'}])
  await assert.rejects(store.release(claim.id, owner), {status:409})
  task.status = 'review'
  assert.deepEqual(await store.owned(claim.id, owner), claim)
  task.status = 'done'
  await store.release(claim.id, {id:'admin', reviewer:true})
  assert.equal((await store.activeIds()).size, 0)
})
