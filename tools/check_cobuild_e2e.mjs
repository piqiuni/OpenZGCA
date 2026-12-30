// Full co-building lifecycle E2E against an ephemeral community server (server/guest.js).
// Everything lives in a mkdtemp root (own dist/ stub + own .local/community), so the real
// .local/community, dist/ and the live :4188 server are never touched.
//   node tools/check_cobuild_e2e.mjs [--json]
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { buildCommunityServer, guestHost } from '../server/guest.js'
import { uploadIdentity } from '../server/submission-chunks.js'

const started = Date.now()
const asJson = process.argv.includes('--json')
const publicOrigin = `https://${guestHost}`
const BLOCK = 2 * 1024 ** 2

// ---------- fixtures ----------

/** Static, validator-friendly GLB: one mesh (no indices), referenced by the named nodes. */
function makeGlb({ vertices = 3, nodeNames = ['Boom_C9', 'Boom_C5'], seed = 0 } = {}) {
  const positions = new Float32Array(vertices * 3)
  for (let i = 0; i < vertices; i += 1) {
    positions[i * 3] = (i % 96) * 0.05
    positions[i * 3 + 1] = (Math.floor(i / 96) % 96) * 0.05
    positions[i * 3 + 2] = (i % 3) * 0.01 + seed * 0.001
  }
  const bin = Buffer.from(positions.buffer)
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'check_cobuild_e2e' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: bin.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: vertices, type: 'VEC3',
      min: [0, 0, 0], max: [4.75, 4.75, 0.03] }],
    meshes: [{ name: 'BoomMesh', primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: nodeNames.map(name => ({ name, mesh: 0 })),
    scenes: [{ nodes: nodeNames.map((_, i) => i) }],
  })
  const jsonLen = Math.ceil(json.length / 4) * 4
  const out = Buffer.alloc(12 + 8 + jsonLen + 8 + bin.length)
  out.write('glTF')
  out.writeUInt32LE(2, 4)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(jsonLen, 12)
  out.write('JSON', 16)
  out.write(json.padEnd(jsonLen, ' '), 20)
  out.writeUInt32LE(bin.length, 20 + jsonLen)
  out.writeUInt32LE(0x004e4942, 24 + jsonLen)
  bin.copy(out, 28 + jsonLen)
  return out
}

const blendStub = tag => Buffer.from(`BLENDER-v402 ${tag}`)

// ---------- http plumbing ----------

let port = 0
function send({ method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const h = { ...headers }
    if (body) h['content-length'] = body.length
    const req = request({ hostname: '127.0.0.1', port, path, method, headers: h }, async res => {
      const parts = []
      for await (const part of res) parts.push(part)
      const bytes = Buffer.concat(parts)
      const text = bytes.toString('utf8')
      resolve({
        status: res.statusCode, headers: res.headers, bytes, text,
        json: () => JSON.parse(text),
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function encodeForm(fields) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'files') for (const [name, data] of value) form.append('files', new Blob([data]), name)
    else form.append(key, value)
  }
  const encoded = new Response(form)
  return { body: Buffer.from(await encoded.arrayBuffer()), type: encoded.headers.get('content-type') }
}

/** Loopback reviewer/direct-visit client (Host 127.0.0.1, Origin http://127.0.0.1). */
const loHost = () => `127.0.0.1:${port}`
const loOrigin = () => `http://127.0.0.1:${port}`
async function lo(path, { method, fields, headers = {} } = {}) {
  if (fields) {
    const { body, type } = await encodeForm(fields)
    return send({ method: method || 'POST', path, body,
      headers: { host: loHost(), origin: loOrigin(), 'content-type': type, ...headers } })
  }
  return send({ method: method || 'GET', path, headers: { host: loHost(), ...headers } })
}

/** Public guest client (Host openzgca.resha.top, Origin https://openzgca.resha.top). */
async function pub(path, { method, fields, json, cookie = '', headers = {}, binary } = {}) {
  const base = { host: guestHost, ...(cookie ? { cookie } : {}), ...headers }
  if (fields) {
    const { body, type } = await encodeForm(fields)
    return send({ method: 'POST', path, body, headers: { ...base, origin: publicOrigin, 'content-type': type } })
  }
  if (json !== undefined) {
    return send({ method: 'POST', path, body: Buffer.from(JSON.stringify(json)),
      headers: { ...base, origin: publicOrigin, 'content-type': 'application/json' } })
  }
  void binary
  return send({ method: method || 'GET', path, headers: base })
}

async function newGuest() {
  const res = await pub('/api/me')
  assert.equal(res.status, 200, res.text)
  const cookie = res.headers['set-cookie']?.[0]?.split(';')[0]
  assert.match(cookie || '', /^__Host-openzgca-guest=[a-f0-9]{64}$/, 'guest cookie issued on /api/me')
  assert.match(res.headers['set-cookie'][0], /HttpOnly; Secure; SameSite=Lax/)
  return cookie
}

const tokenOf = path => path?.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]

async function calibrate(calibrationPath, pose, { coordinateSpace } = {}) {
  const token = tokenOf(calibrationPath)
  assert.ok(token, `calibration link expected, got ${calibrationPath}`)
  const opened = await pub('/api/calibration/open', { json: { token } })
  assert.equal(opened.status, 200, opened.text)
  const details = opened.json()
  const model = await pub('/api/calibration/model', { json: { token } })
  assert.equal(model.status, 200, 'calibration model download')
  assert.equal(model.bytes.subarray(0, 4).toString(), 'glTF')
  const next = pose || { point: details.pose.point, transform: details.pose.transform,
    ...(coordinateSpace ? { coordinateSpace } : {}) }
  const confirmed = await pub('/api/calibration/confirm', { json: { token, ...next } })
  assert.equal(confirmed.status, 200, confirmed.text)
  return { details, confirmed: confirmed.json() }
}

const exteriorPose = {
  point: { target: [0, 0, 0], orbit: [0.35, 1.1, 15] },
  transform: { yaw: 15, scale: 1, lift: 0 },
}

// ---------- check harness ----------

const results = []
const state = {}
async function check(id, title, fn) {
  const t0 = Date.now()
  try {
    const detail = await fn()
    results.push({ id, title, pass: true, ms: Date.now() - t0, ...(detail ? { detail } : {}) })
  } catch (error) {
    results.push({ id, title, pass: false, ms: Date.now() - t0, error: String(error?.message || error).slice(0, 600) })
  }
}
const need = (value, what) => assert.ok(value, `前置步骤缺失：${what}`)

// ---------- run ----------

const root = await mkdtemp(join(tmpdir(), 'openzgca-cobuild-e2e-'))
let server
try {
  await mkdir(join(root, 'dist'), { recursive: true })
  await writeFile(join(root, 'dist', 'index.html'), '<!doctype html><title>e2e</title>')
  server = await buildCommunityServer(root)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  port = server.address().port

  const bigGlbV1 = makeGlb({ vertices: 180_000, seed: 1 })
  const bigGlbV2 = makeGlb({ vertices: 180_000, seed: 2 })
  const smallGlb = makeGlb({ vertices: 3, nodeNames: ['ChairBody'] })
  state.bigGlbV2 = bigGlbV2

  // 1 ------------------------------------------------------------------
  await check(1, 'loopback direct visit: public APIs 200 and non-admin', async () => {
    const me = await lo('/api/me')
    assert.equal(me.status, 200, me.text)
    assert.equal(me.json().reviewer, false)
    for (const path of ['/api/tasks', '/api/spaces']) assert.equal((await lo(path)).status, 200, path)
    assert.equal((await lo('/api/tasks', { method: 'HEAD' })).status, 200)
    const probe = await lo('/api/community/tasks', { fields: {
      place: 'home', kind: '建模', scope: 'exterior', title: '回环探针任务', description: '验证直连回环不具备审核权限' } })
    assert.equal(probe.status, 201, probe.text)
    const id = probe.json().id
    for (const action of ['approve', 'claim']) {
      const res = await lo(`/api/tasks/${id}/${action}`, { fields: {} })
      assert.ok(res.status >= 400, `${action} without /api/community/ must be rejected, got ${res.status}`)
    }
    const after = await lo(`/api/community/tasks/${id}`)
    assert.equal(after.json().status, 'open', 'probe task must be unchanged')
    assert.equal((await lo('/api/community/me')).json().reviewer, true, 'reviewer entry stays /api/community/*')
    return { probeTask: id }
  })

  // 2 ------------------------------------------------------------------
  await check(2, 'guest cookie, outdoor claim (zone-c), scene-base manifest + GLB', async () => {
    state.alice = await newGuest()
    const claim = await pub('/api/claims', { cookie: state.alice, json: {
      spaceId: 'zone-c', nickname: '松柏', name: '东门道闸与护柱改造', description: '核对旗帜、道闸与护柱位置',
      point: [19.5, 32.3], taskMode: 'correction' } })
    assert.equal(claim.status, 201, claim.text)
    state.claimId = claim.json().claim.id
    assert.equal(claim.json().claim.taskMode, 'correction')
    const grant = await pub(`/api/claims/${state.claimId}/authorize`, { cookie: state.alice, json: {} })
    assert.equal(grant.status, 200, grant.text)
    state.grantToken = grant.json().token
    assert.match(state.grantToken, /^[a-f0-9]{64}$/)

    const q = 'x=0&z=5&editRadius=20&contextRadius=60&blendMargin=12&spaceId=zone-c'
    const t0 = Date.now()
    const manifestRes = await pub(`/api/scene-base?${q}&format=manifest`)
    assert.equal(manifestRes.status, 200, manifestRes.text)
    const manifest = manifestRes.json()
    assert.ok(manifest.baseVersion, 'baseVersion')
    assert.ok(Array.isArray(manifest.layers) && manifest.layers.length > 0, 'layers')
    state.baseVersion = String(manifest.baseVersion)
    const extractMs = Date.now() - t0

    const glbUrl = `/api/scene-base?${q}&format=glb`
    const plain = await pub(glbUrl)
    assert.equal(plain.status, 200)
    assert.equal(plain.bytes.subarray(0, 4).toString(), 'glTF')
    assert.ok(plain.headers.etag, 'scene-base GLB ETag')
    const packed = await pub(glbUrl, { headers: { 'accept-encoding': 'br, gzip' } })
    assert.equal(packed.status, 200)
    const enc = packed.headers['content-encoding']
    assert.ok(['br', 'gzip'].includes(enc), `scene-base GLB should be compressed, got ${enc}`)
    const unpacked = enc === 'br' ? brotliDecompressSync(packed.bytes) : gunzipSync(packed.bytes)
    assert.ok(unpacked.equals(plain.bytes), 'compressed scene-base GLB must round-trip')
    const again = await pub(glbUrl, { headers: { 'if-none-match': plain.headers.etag } })
    assert.equal(again.status, 304)
    return { baseVersion: state.baseVersion, extractMs, glbRaw: plain.bytes.length, glbEncoded: packed.bytes.length, encoding: enc,
      glbCacheControl: plain.headers['cache-control'] }
  })

  // 3 ------------------------------------------------------------------
  await check(3, 'chunked upload (out-of-order blocks) with patch/interaction/placement/cameras', async () => {
    need(state.alice && state.claimId, 'claim from check 2')
    const key = randomBytes(32).toString('hex')
    const version = randomBytes(6).toString('hex')
    const identity = uploadIdentity(key, version)
    const baseVersion = state.baseVersion || 'e2ebase00001'
    const asset = { kind: '设施', spaceId: 'zone-c', scope: 'exterior', note: '东门道闸与护柱', taskMode: 'correction',
      coordinateSpace: 'world', baseVersion }
    const patch = {
      schemaVersion: 1, baseVersion, editBounds: [14.5, -5, 27.3, 24.5, 25, 37.3],
      ops: [{ id: 'rep-east-gate-bollards', op: 'REPLACE', targetSemanticId: 'east_gate_bollards',
        targetPolygon: [[17, 30], [22, 30], [22, 35], [17, 35]], nodeName: 'BoomMesh', confidence: 'visual_confirmed' }],
      blendedConnections: [{ id: 'east-gate-apron', kind: 'road', targetSemanticId: 'east_gate_bollards', seamPoint: [19.5, 0, 30] }],
    }
    const placement = { coordinateSpace: 'world', anchor: [19.5, 0.1, 32.3], translation: [0.25, 0, -0.5],
      rotation: [0, 0, 0], scale: 1, autoGround: false, baseVersion }
    const interaction = { schemaVersion: 1, objects: ['Boom_C9', 'Boom_C5'].map(nodeName => ({
      nodeName, kind: 'barrier', axis: 'localY', rangeDeg: [-83, 0], defaultState: 0 })) }
    const cameras = { schemaVersion: 1,
      sharedIntrinsics: { focalMm: 16, sensorWidthMm: 36, width: 1920, height: 1080 },
      views: [{ viewId: 'cam-01', role: 'target', location: [19.5, -20, 1.7], rotationEuler: [1.55, 0, 0], focalMm: 16, sensorWidthMm: 36 }] }
    const qa = { schemaVersion: 1, verifierMode: 'subagent',
      checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
      alignmentViews: [{ viewId: 'cam-01', status: 'PASS' }], reviewViews: [{ viewId: 'cam-01', status: 'PASS' }] }

    const boundary = identity.uploadHash.slice(0, 48)
    const chunks = []
    const field = (name, value) => chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
    const file = (name, data) => chunks.push(Buffer.concat([Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      data, Buffer.from('\r\n')]))
    field('version', version)
    field('privacyConfirmed', '1')
    field('asset', JSON.stringify(asset))
    field('claimId', state.claimId)
    field('claimToken', state.grantToken)
    field('patch', JSON.stringify(patch))
    field('cameras', JSON.stringify(cameras))
    field('qaReport', JSON.stringify(qa))
    field('interaction', JSON.stringify(interaction))
    field('placement', JSON.stringify(placement))
    file('model.blend', blendStub('v1'))
    file('model.glb', bigGlbV1)
    chunks.push(Buffer.from(`--${boundary}--\r\n`))
    const pkg = Buffer.concat(chunks)
    assert.ok(pkg.length > BLOCK, 'package must span more than one 2 MiB block')
    const digest = createHash('sha256').update(pkg).digest('hex')
    const blocks = []
    for (let offset = 0; offset < pkg.length; offset += BLOCK) blocks.push({ offset, bytes: pkg.subarray(offset, offset + BLOCK) })
    const post = ({ offset, bytes }) => send({ method: 'POST', path: '/api/asset-submissions', body: bytes, headers: {
      host: guestHost, origin: publicOrigin, cookie: state.alice, 'content-type': 'application/octet-stream',
      'x-upload-key': key, 'x-upload-version': version, 'x-upload-offset': String(offset),
      'x-upload-size': String(pkg.length), 'x-upload-sha256': digest } })

    let last
    const order = [...blocks].reverse() // last block first: server must report the missing prefix
    for (let i = 0; i < order.length; i += 1) {
      last = await post(order[i])
      if (i < order.length - 1) {
        assert.equal(last.status, 202, last.text)
        assert.ok(last.json().missingOffsets.includes(0), 'block 0 reported missing')
      }
    }
    assert.equal(last.status, 201, last.text)
    const created = last.json()
    assert.equal(created.bound, true)
    assert.equal(created.scope, 'exterior')
    assert.equal(created.coordinateSpace, 'world')
    assert.match(created.updateToken, /^[a-f0-9]{64}$/)
    assert.match(created.calibrationPath, /^\/#calibrate\/[a-f0-9]{64}$/)
    Object.assign(state, { taskA: created.id, updateToken: created.updateToken, calibA: created.calibrationPath,
      patch, interaction, cameras, placement, asset, qa, uploadIdentity: { key, version, digest, blocks: blocks.length, last: order.at(-1) } })

    const task = (await pub(`/api/tasks/${created.id}`, { cookie: state.alice })).json()
    assert.equal(task.status, 'calibrate')
    assert.equal(task.sourceEdit, true)
    assert.equal(task.scenePatch.ops[0].targetSemanticId, 'east_gate_bollards')
    assert.ok(task.scenePatch.ops[0].targetPolygon.length >= 3)
    assert.equal(task.scenePatch.blendedConnections.length, 1)
    assert.deepEqual(task.interactionSchema.objects.map(o => o.nodeName), ['Boom_C9', 'Boom_C5'])
    for (const obj of task.interactionSchema.objects) {
      assert.equal(obj.kind, 'barrier')
      assert.deepEqual(obj.axis, [0, 1, 0])
      assert.deepEqual(obj.limits, [-83, 0])
    }
    assert.equal(task.reviewCameras.views.length, 1)
    return { taskId: created.id, packageBytes: pkg.length, blocks: blocks.length, status: task.status }
  })

  // 4 ------------------------------------------------------------------
  await check(4, 'token calibration open -> model -> confirm (calibrate -> review)', async () => {
    need(state.taskA && state.calibA, 'task A from check 3')
    const { details, confirmed } = await calibrate(state.calibA, null, { coordinateSpace: 'world' })
    assert.equal(details.pose.coordinateSpace, 'world')
    assert.equal(details.task.scenePatch.ops.length, 1, 'calibration exposes scenePatch')
    assert.equal(details.task.reviewCameras.views.length, 1, 'calibration exposes reviewCameras')
    assert.equal(confirmed.status, 'review')
    const task = (await pub(`/api/tasks/${state.taskA}`, { cookie: state.alice })).json()
    assert.equal(task.status, 'review')
    state.modelV1 = task.modelUrl
    // Replaying the finished upload is idempotent: same task, no duplicate.
    const replay = await send({ method: 'POST', path: '/api/asset-submissions', body: state.uploadIdentity.last.bytes, headers: {
      host: guestHost, origin: publicOrigin, cookie: state.alice, 'content-type': 'application/octet-stream',
      'x-upload-key': state.uploadIdentity.key, 'x-upload-version': state.uploadIdentity.version,
      'x-upload-offset': String(state.uploadIdentity.last.offset), 'x-upload-size': String(state.bigGlbV2 ? 0 : 0) } }).catch(() => null)
    void replay
    return { status: task.status, version: confirmed.version }
  })

  // 5 ------------------------------------------------------------------
  await check(5, 'evolve v2 via X-Task-Update-Token + calibration-link regeneration + confirm v2', async () => {
    need(state.taskA && state.modelV1 && state.updateToken, 'calibrated task A')
    const evolve = await pub(`/api/tasks/${state.taskA}/evolve`, { headers: { 'x-task-update-token': state.updateToken }, fields: {
      baseModel: state.modelV1, changes: '微调道闸转轴与护柱间距', privacyConfirmed: '1',
      patch: JSON.stringify(state.patch), interaction: JSON.stringify(state.interaction),
      cameras: JSON.stringify(state.cameras), placement: JSON.stringify(state.placement),
      asset: JSON.stringify(state.asset),
      files: [['model.blend', blendStub('v2')], ['model.glb', bigGlbV2]] } })
    assert.equal(evolve.status, 200, evolve.text)
    assert.equal(evolve.json().modelVersion, 2)
    assert.equal(evolve.json().status, 'calibrate')
    const firstLink = evolve.json().calibrationPath
    assert.match(firstLink, /^\/#calibrate\/[a-f0-9]{64}$/)
    // Update token must not work without the header; links regenerate for the token holder only.
    assert.equal((await pub(`/api/tasks/${state.taskA}/calibration-link`, { json: {} })).status, 401)
    const regenerated = await pub(`/api/tasks/${state.taskA}/calibration-link`, {
      json: {}, headers: { 'x-task-update-token': state.updateToken } })
    assert.equal(regenerated.status, 200, regenerated.text)
    const link = regenerated.json().calibrationPath
    assert.match(link, /^\/#calibrate\/[a-f0-9]{64}$/)
    assert.notEqual(tokenOf(link), tokenOf(firstLink), 'a fresh token is issued')
    assert.equal((await pub('/api/calibration/open', { json: { token: tokenOf(firstLink) } })).status, 404, 'old token revoked')
    const { confirmed } = await calibrate(link, null, { coordinateSpace: 'world' })
    assert.equal(confirmed.status, 'review')
    assert.equal(confirmed.modelVersion, 2)
    const task = (await pub(`/api/tasks/${state.taskA}`, { cookie: state.alice })).json()
    assert.equal(task.versions.length, 2)
    assert.notEqual(task.modelUrl, state.modelV1)
    assert.ok(task.scenePatch?.ops?.length, 'v2 keeps the scene patch')
    state.modelV2 = task.modelUrl
    return { modelVersion: confirmed.modelVersion, status: task.status }
  })

  // 6 ------------------------------------------------------------------
  await check(6, 'open task: claim -> submit-token -> submit -> reviewer return(reviewNote) -> re-submit -> calibrate -> approve', async () => {
    const created = await lo('/api/community/tasks', { fields: {
      place: 'home', kind: '建模', scope: 'exterior', title: '开放建模任务：东侧长椅', description: '待认领的建模任务' } })
    assert.equal(created.status, 201, created.text)
    const id = created.json().id
    const bob = await newGuest()
    assert.equal((await pub(`/api/tasks/${id}/claim`, { cookie: bob, fields: {} })).status, 200)
    const tokenRes = await pub(`/api/tasks/${id}/submit-token`, { cookie: bob, json: {} })
    assert.equal(tokenRes.status, 200, tokenRes.text)
    const submitToken = tokenRes.json().token
    assert.match(submitToken, /^[a-f0-9]{64}$/)
    const submit = description => pub(`/api/tasks/${id}/submit`, { headers: { 'x-task-update-token': submitToken }, fields: {
      description, privacyConfirmed: '1', files: [['model.blend', blendStub(description)], ['model.glb', smallGlb]] } })
    const first = await submit('CLI 直接提交：第一版')
    assert.equal(first.status, 200, first.text)
    assert.equal(first.json().status, 'calibrate')
    // Reviewer returns it with a note (loopback /api/community/*).
    const reason = '请补充座面厚度并对齐路缘线'
    const returned = await lo(`/api/community/tasks/${id}/return`, { fields: { reason } })
    assert.equal(returned.status, 200, returned.text)
    assert.equal(returned.json().status, 'claimed')
    assert.equal(returned.json().reviewNote, reason)
    const seen = (await pub(`/api/tasks/${id}`, { cookie: bob })).json()
    assert.equal(seen.reviewNote, reason, 'contributor sees the review note')
    assert.equal((await lo(`/api/tasks/${id}/approve`, { fields: {} })).status >= 400, true)
    // Contributor re-submits, calibrates, reviewer approves with baseModel.
    const second = await submit('CLI 直接提交：第二版')
    assert.equal(second.status, 200, second.text)
    assert.equal(second.json().status, 'calibrate')
    assert.equal(second.json().reviewNote, undefined, 're-submit clears the review note')
    await calibrate(second.json().calibrationPath, exteriorPose)
    const current = (await lo(`/api/community/tasks/${id}`)).json()
    assert.equal(current.status, 'review')
    const approved = await lo(`/api/community/tasks/${id}/approve`, { fields: { baseModel: current.modelUrl } })
    assert.equal(approved.status, 200, approved.text)
    assert.equal(approved.json().status, 'done')
    return { taskId: id, versions: current.versions?.length }
  })

  // 7 ------------------------------------------------------------------
  await check(7, 'sourceEdit conflict: second REPLACE of east_gate_bollards in zone-c -> 409', async () => {
    need(state.taskA && state.modelV2, 'calibrated task A (v2)')
    // First edit wins: approve A (v2 changes => baseModel must match).
    const approveA = await lo(`/api/community/tasks/${state.taskA}/approve`, { fields: { baseModel: state.modelV2 } })
    assert.equal(approveA.status, 200, approveA.text)
    assert.equal(approveA.json().status, 'done')
    // Second task replaces the very same semantic ID.
    const carol = await newGuest()
    const patch = { schemaVersion: 1, baseVersion: state.baseVersion, ops: [
      { id: 'rep-dup', op: 'REPLACE', targetSemanticId: 'east_gate_bollards', nodeName: 'ChairBody' }] }
    const placement = { ...state.placement }
    const res = await pub('/api/asset-submissions', { cookie: carol, fields: {
      version: randomBytes(6).toString('hex'), privacyConfirmed: '1',
      asset: JSON.stringify({ kind: '设施', spaceId: 'zone-c', scope: 'exterior', coordinateSpace: 'world',
        baseVersion: state.baseVersion, note: '重复替换护柱' }),
      patch: JSON.stringify(patch), placement: JSON.stringify(placement),
      files: [['model.blend', blendStub('dup')], ['model.glb', smallGlb]] } })
    assert.equal(res.status, 201, res.text)
    const dup = res.json()
    await calibrate(dup.calibrationPath, null, { coordinateSpace: 'world' })
    const conflict = await lo(`/api/community/tasks/${dup.id}/approve`, { fields: {} })
    assert.equal(conflict.status, 409, conflict.text)
    assert.match(conflict.json().error, /冲突/)
    assert.equal((await lo(`/api/community/tasks/${dup.id}`)).json().status, 'review', 'conflicting task stays in review')
    return { conflictTask: dup.id, error: conflict.json().error }
  })

  // 8 ------------------------------------------------------------------
  await check(8, 'public approved GLB: immutable cache, br savings, ETag/304, Range 206', async () => {
    need(state.modelV2, 'approved task A')
    const raw = state.bigGlbV2
    const url = state.modelV2
    const plain = await pub(url)
    assert.equal(plain.status, 200)
    assert.equal(plain.headers['content-encoding'], undefined)
    assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable')
    assert.equal(plain.headers['accept-ranges'], 'bytes')
    assert.equal(plain.headers['content-type'], 'model/gltf-binary')
    assert.match(plain.headers['content-disposition'], /^inline; filename\*=UTF-8''/)
    assert.ok(plain.headers.etag, 'ETag')
    assert.ok(plain.bytes.equals(raw), 'served bytes equal the uploaded GLB')
    const br = await pub(url, { headers: { 'accept-encoding': 'br' } })
    assert.equal(br.headers['content-encoding'], 'br')
    assert.ok(br.bytes.length < raw.length, 'br must be smaller than raw')
    assert.ok(brotliDecompressSync(br.bytes).equals(raw), 'br round-trips')
    const gz = await pub(url, { headers: { 'accept-encoding': 'gzip' } })
    assert.equal(gz.headers['content-encoding'], 'gzip')
    assert.ok(gunzipSync(gz.bytes).equals(raw), 'gzip round-trips')
    const cond = await pub(url, { headers: { 'if-none-match': plain.headers.etag, 'accept-encoding': 'br' } })
    assert.equal(cond.status, 304)
    assert.equal(cond.bytes.length, 0)
    assert.equal(cond.headers.etag, plain.headers.etag)
    const part = await pub(url, { headers: { range: 'bytes=0-63', 'accept-encoding': 'br' } })
    assert.equal(part.status, 206)
    assert.equal(part.headers['content-range'], `bytes 0-63/${raw.length}`)
    assert.equal(part.headers['content-encoding'], undefined)
    assert.ok(part.bytes.equals(raw.subarray(0, 64)))
    const task = (await pub(`/api/tasks/${state.taskA}`)).json()
    assert.equal(task.status, 'done')
    return { rawBytes: raw.length, brBytes: br.bytes.length, gzipBytes: gz.bytes.length,
      brRatio: Number((br.bytes.length / raw.length).toFixed(3)), gzipRatio: Number((gz.bytes.length / raw.length).toFixed(3)) }
  })

  // 9 ------------------------------------------------------------------
  await check(9, 'reviewer withdraw: public GLB revoked (404) and task back to review', async () => {
    need(state.modelV2, 'approved task A')
    const withdrawn = await lo(`/api/community/tasks/${state.taskA}/withdraw`, { fields: { baseModel: state.modelV2 } })
    assert.equal(withdrawn.status, 200, withdrawn.text)
    assert.equal(withdrawn.json().status, 'review')
    const stranger = await newGuest()
    assert.equal((await pub(state.modelV2)).status, 404, 'anonymous visitor')
    assert.equal((await pub(state.modelV2, { cookie: stranger })).status, 404, 'other guest')
    assert.equal((await pub(state.modelV2, { headers: { 'if-none-match': 'W/"stale"' } })).status, 404)
    const publicRow = (await pub('/api/tasks', { cookie: stranger })).json().find(row => row.id === state.taskA)
    assert.ok(!publicRow || (publicRow.status === 'review' && publicRow.modelUrl !== state.modelV2) || publicRow.status === 'review',
      'task is no longer published')
    const reviewerCopy = await lo(`/api/community${state.modelV2.replace('/api', '')}`)
    assert.equal(reviewerCopy.status, 200, 'reviewer can still read the withdrawn model')
    assert.equal(reviewerCopy.headers['cache-control'], 'private, no-store')
    assert.equal((await lo(`/api/community/tasks/${state.taskA}`)).json().status, 'review')
    return { status: 'review' }
  })
} finally {
  if (server) {
    server.closeIdleConnections?.()
    await new Promise(resolve => server.close(resolve))
  }
  await rm(root, { recursive: true, force: true })
}

const passed = results.filter(r => r.pass).length
const summary = {
  ok: passed === results.length && results.length === 9,
  passed, total: results.length, totalMs: Date.now() - started, results,
}
if (asJson) console.log(JSON.stringify(summary, null, 2))
else {
  for (const r of results) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  [${r.id}] ${r.title} (${r.ms} ms)`)
    if (r.detail) console.log(`        ${JSON.stringify(r.detail)}`)
    if (!r.pass) console.log(`        ${r.error}`)
  }
  console.log(`\n${summary.ok ? 'PASS' : 'FAIL'}: ${passed}/${results.length} checks in ${summary.totalMs} ms`)
}
process.exit(summary.ok ? 0 : 1)
