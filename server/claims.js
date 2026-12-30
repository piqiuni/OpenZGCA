import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renameWithRetry } from './storage-layout.js'

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function key(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu, '')
}

function field(value, label, max) {
  const text = typeof value === 'string' ? value.trim() : ''
  const normalized = key(text)
  if (!normalized || text.length > max) fail(400, `请填写 1 到 ${max} 字的${label}`)
  // The C8 and C5 workbook formats are defined in tools/import_desks.py.
  if (/(?:[a-f]8[24]\d{3}|[24][ew]\d{4}|ws\d{8}|c\d+f\d+r\d+|1[3-9]\d{9})/.test(normalized) ||
      /[\w.+-]+@[\w.-]+\.\w+/.test(text.normalize('NFKC'))) {
    fail(400, '公开认领信息请勿填写工位编号、内部空间编号或联系方式')
  }
  return text
}

function location(space, byId) {
  const names = []
  let building, zone, center
  for (let item = space; item; item = byId.get(item.parentId)) {
    if (item.kind === 'zone') zone = item.id
    else names.unshift(item.name)
    if (item.kind === 'building') building = item.id
    center ??= item.center
  }
  return { id:space.id, spaceName:names.join(' / ') || space.name, building, zone, center }
}

function relation(a, b) {
  if (!a || a.id === b.id) return 'same'
  if (a.building && a.building === b.building) return 'building'
  if (a.id === b.zone || b.id === a.zone) return 'nearby'
  if (a.center && b.center && Math.hypot(a.center[0]-b.center[0], a.center[1]-b.center[1]) <= 120) return 'nearby'
}

function present(row, place, user, proximity, done) {
  const { id, spaceId, nickname, name, description, createdAt, point, taskMode } = row
  return { id, spaceId, spaceName:place.spaceName, nickname, name, description, createdAt,
    ...(Array.isArray(point) ? { point } : {}),
    ...(taskMode ? { taskMode } : {}),
    mine:row.ownerId === user.id, relation:proximity, status:done ? 'done' : 'claimed' }
}

export function createClaimStore(root, spaces, loadTasks) {
  const digest = token => createHash('sha256').update(token).digest('hex')
  const file = join(root, 'claims.json')
  async function load() {
    try { return JSON.parse(await readFile(file, 'utf8')) }
    catch (error) {
      if (error.code !== 'ENOENT') throw error
      return []
    }
  }
  async function save(rows) {
    await mkdir(root, {recursive:true})
    const temp = join(root, `${randomUUID()}.tmp`)
    try {
      await writeFile(temp, JSON.stringify(rows, null, 2))
      await renameWithRetry(temp, file)
    } catch (error) {
      await rm(temp, {force:true})
      throw error
    }
  }
  async function catalogue() {
    // Even reviewers may only publish claims against public places and floor shells.
    const { spaces:rows } = await spaces.list({})
    const byId = new Map(rows.map(s => [s.id, s]))
    return new Map(rows.map(s => [s.id, location(s, byId)]))
  }
  async function completed() {
    return new Set((await loadTasks()).filter(t => t.claimId && t.status === 'done').map(t => t.claimId))
  }
  return {
    async authorize(id, user) {
      const rows = await load()
      const row = rows.find(r => r.id === id && r.ownerId === user.id)
      const tasks = await loadTasks()
      const linked = tasks.find(task => task.claimId === id)
      const receiptUpdate = Boolean(linked?.receiptHash)
      if (!row || ((await completed()).has(id) && !receiptUpdate) ||
          (linked && ['review','done'].includes(linked.status) && !receiptUpdate)) {
        fail(409,'认领已失效、审核中或已完成')
      }
      const token = randomBytes(32).toString('hex')
      row.grantHash = digest(token)
      row.grantExpires = Date.now() + 30 * 86400000
      await save(rows)
      return token
    },
    async redeem(id, token, tasks) {
      const row = (await load()).find(r => r.id === id)
      if (!row || !/^[a-f0-9]{64}$/.test(token) || row.grantHash !== digest(token) ||
          !(row.grantExpires > Date.now()) || tasks.some(t => t.grantHash === row.grantHash ||
            (t.claimId === id && t.status === 'done'))) {
        fail(409,'投稿授权已失效，请核对任务或从原认领处重新复制提示词')
      }
      return row
    },
    async activeIds() {
      return new Set((await load()).map(row => row.id))
    },
    async owned(id, user) {
      if (!user.id || !id) return null
      const row = (await load()).find(r => r.id === id && r.ownerId === user.id)
      if (!row || (await completed()).has(id)) return null
      const place = (await catalogue()).get(row.spaceId)
      return place ? present(row, place, user, 'same', false) : null
    },
    async list(spaceId, user, all = false) {
      const places = await catalogue()
      const origin = places.get(spaceId)
      if (spaceId !== null && !origin) fail(404, '请选择公开区域或楼层')
      const done = await completed()
      const result = []
      for (const row of await load()) {
        if (!origin && !(all && user.reviewer) && row.ownerId !== user.id) continue
        const place = places.get(row.spaceId)
        if (!place) continue
        const proximity = origin ? relation(origin, place) : 'same'
        if (proximity) result.push(present(row, place, user, proximity, done.has(row.id)))
      }
      const rank = { same:0, building:1, nearby:2 }
      return result.sort((a,b) => rank[a.relation] - rank[b.relation])
    },
    // Mutations run inside the task API's shared read-modify-write queue.
    async create(body, user) {
      if (Object.keys(body).some(k => !['spaceId','nickname','name','description','point','taskMode'].includes(k))) {
        fail(400, '请只提交公开区域、昵称、地点名称和描述')
      }
      const { spaceId } = body
      const place = (await catalogue()).get(spaceId)
      if (!place) fail(404, '请选择公开区域或楼层')
      let point = null
      if (body.point != null) {
        if (!Array.isArray(body.point) || body.point.length !== 2 ||
            body.point.some(v => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 100000)) {
          fail(400, '选点坐标无效')
        }
        point = body.point.map(v => Math.round(v * 1000) / 1000)
      }
      let taskMode = null
      if (body.taskMode != null && body.taskMode !== '') {
        if (!['new', 'revision', 'correction'].includes(body.taskMode)) fail(400, '任务类型无效')
        taskMode = body.taskMode
      }
      const nickname = field(body.nickname, '昵称', 24)
      const name = field(body.name, '地点名称', 60)
      const description = field(body.description, '描述', 300)
      const rows = await load()
      if (rows.some(r => r.spaceId === spaceId && key(r.name) === key(name))) {
        fail(409, '该地点已被认领，请刷新查看或选择其他地点')
      }
      const row = { id:randomUUID(), ownerId:user.id, spaceId, nickname, name, description,
        ...(point ? { point } : {}),
        ...(taskMode ? { taskMode } : {}),
        createdAt:new Date().toISOString() }
      rows.unshift(row)
      await save(rows)
      return present(row, place, user, 'same', false)
    },
    async release(id, user) {
      const rows = await load()
      const row = rows.find(r => r.id === id)
      if (!row) fail(404, '认领不存在或已释放')
      if (!user.reviewer && row.ownerId !== user.id) fail(403, '只能释放自己的认领')
      if (!user.reviewer && (await completed()).has(id)) fail(409, '已完成的地点请联系审核员处理')
      await save(rows.filter(r => r !== row))
    },
  }
}
