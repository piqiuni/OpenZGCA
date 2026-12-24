import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dormTemplate, floorShells, seedSpaces, storeys } from './space-seed.js'
import { deskIndex } from './assets.js'
import { redactMediaFile } from './media.js'
import { renameWithRetry } from './storage-layout.js'

const children = {
  zone: ['building', 'area'], building: ['floor', 'area'], floor: ['room', 'area'],
  room: ['area'], area: ['area'],
}
const bodyLimit = 64 * 1024

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

export async function readSpaceBody(req) {
  if (Number(req.headers['content-length']) > bodyLimit) fail(413, '空间提案不能超过 64 KiB')
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > bodyLimit) fail(413, '空间提案不能超过 64 KiB')
    chunks.push(chunk)
  }
  if (!bytes) return {}
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) fail(415, '请使用 JSON 提交')
  let body
  try { body = JSON.parse(Buffer.concat(chunks).toString()) }
  catch { fail(400, 'JSON 格式不正确') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '请提交空间提案对象')
  return body
}

function text(value = '', max = 2000) {
  if (typeof value !== 'string' || value.length > max) fail(400, `请填写不超过 ${max} 字的文本`)
  return value.trim()
}

function point(value) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(n => Number.isFinite(n) && Math.abs(n) <= 100000)) {
    fail(400, '请使用有效的平面坐标 [x,z]')
  }
  return value
}

function cross([x, z], [a, b], [c, d]) {
  return (a - x) * (d - z) - (b - z) * (c - x)
}

function intersect(a, b, c, d) {
  for (const i of [0, 1]) {
    if (Math.max(a[i], b[i]) < Math.min(c[i], d[i]) || Math.max(c[i], d[i]) < Math.min(a[i], b[i])) return false
  }
  return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0
}

function boundary(value) {
  if (!Array.isArray(value) || value.length < 3 || value.length > 256) fail(400, '边界须有 3 至 256 个顶点')
  const ring = value.map(point)
  if (String(ring.at(-1)) === String(ring[0])) ring.pop()
  if (ring.length < 3 || new Set(ring.map(String)).size !== ring.length) fail(400, '请检查边界的重复顶点')
  let area = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    area += cross(ring[0], a, b)
    for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue
      if (intersect(a, b, ring[j], ring[(j + 1) % ring.length])) fail(400, '边界不可自交')
    }
  }
  if (Math.abs(area) < 0.0001) fail(400, '边界面积过小')
  return ring
}

function visible(spaces, id, user) {
  const space = spaces.get(id)
  if (space?.kind === 'floor' && !user.reviewer) {
    const shell = floorShells.find(item => item.id === id)
    if (shell) return { ...shell, edition:1 }
  }
  if (!space || (space.indoor && !user.reviewer)) fail(404, '空间不存在')
  return space
}

function propose(spaces, body, user, images) {
  const { action } = body
  const report = action === 'correct' || action === 'photo'
  if (!report && !['add', 'edit'].includes(action)) fail(400, '未知的提案类型')
  if (!user.reviewer && !report) fail(403, '空间结构由维护者管理，请提交纠错')
  if (images?.length && !report) fail(400,'仅纠错或补图可附带图片')
  const adding = action === 'add'
  const target = visible(spaces, adding ? body.parentId : body.spaceId, user)
  const now = new Date().toISOString()
  const proposal = {
    id: randomUUID(), action, status: 'pending', creator: user.login, creatorId: user.id,
    createdAt: now, updatedAt: now, description: text(body.description), nickname:text(body.nickname,24),
    spaceId: adding ? randomUUID() : target.id, targetId: target.id,
    parentId: adding ? target.id : target.parentId, kind: adding ? body.kind : target.kind,
    name: target.name, indoor: Boolean(target.indoor), baseEdition: target.edition,
  }
  if (report) {
    if (action==='correct' && !proposal.description) fail(400, '请填写纠错说明')
    if (action==='photo' && (!images?.length || !body.point || target.indoor)) fail(400,'请在室外选点并附上照片')
    proposal.category = action==='photo' ? '现场照片' : text(body.category, 64)
    if (body.point != null) proposal.point = point(body.point)
    return proposal
  }
  if (action === 'edit') {
    // Only reviewers may inspect earlier geometry, including superseded private layouts.
    proposal.previous = {...target}
  }
  if (adding) {
    // A contributor can report a room from the building without enumerating private floors.
    // Resolve the floor only during moderation, never in the response to a submission.
    if (target.kind === 'building' && body.kind === 'room') {
      if (!Number.isInteger(body.floorLevel) || Math.abs(body.floorLevel)>500) fail(400, '请填写有效的目标楼层')
      proposal.floorLevel = body.floorLevel
    } else if (!children[target.kind]?.includes(body.kind)) fail(400, '不支持该层级关系')
    if (body.indoor !== undefined && typeof body.indoor !== 'boolean') fail(400, '室内标记须为布尔值')
    proposal.indoor ||= ['floor', 'room'].includes(body.kind) || body.indoor === true
  } else {
    if ((body.parentId !== undefined && body.parentId !== target.parentId) ||
        (body.kind !== undefined && body.kind !== target.kind) ||
        (body.indoor !== undefined && body.indoor !== proposal.indoor)) fail(400, '不能修改空间层级、类别或可见范围')
    if (body.edition !== undefined && body.edition !== target.edition) fail(409, '空间版本已变化，请刷新后再编辑')
  }
  proposal.name = text(!adding && body.name === undefined ? target.name : body.name, 120)
  if (!proposal.name) fail(400, '请填写空间名称')
  const templateId = !adding && body.templateId === undefined ? target.templateId : body.templateId
  if (templateId != null) {
    const parent = adding ? target : spaces.get(target.parentId)
    const buildingId = parent?.kind === 'floor' ? parent.parentId : parent?.id
    if (proposal.kind !== 'room' || buildingId !== dormTemplate.buildingId || templateId !== dormTemplate.id) {
      fail(400, '户型模板与当前建筑或空间类型不匹配')
    }
    proposal.templateId = templateId
  }
  for (const field of ['level', 'elevation', 'center', 'polygon']) {
    const value = body[field] === undefined && !adding ? target[field] : body[field]
    if (value == null) continue
    if (field === 'level' && (!Number.isInteger(value) || Math.abs(value) > 500)) fail(400, '楼层须为有效整数')
    if (field === 'elevation' && (!Number.isFinite(value) || Math.abs(value) > 10000)) fail(400, '请输入有效的标高')
    proposal[field] = field === 'center' ? point(value) : field === 'polygon' ? boundary(value) : value
  }
  if (proposal.kind === 'floor' && proposal.level === undefined) fail(400, '请填写楼层编号')
  return proposal
}

function accept(spaces, proposal) {
  const { spaceId: id, kind, name, indoor, level, elevation, polygon, center } = proposal
  let parentId = proposal.parentId
  if (proposal.floorLevel !== undefined) {
    const floor = [...spaces.values()].find(s => s.parentId === parentId && s.kind === 'floor' && s.level === proposal.floorLevel)
    if (!floor) fail(409, '目标楼层尚未登记，请先补充并审核楼层')
    parentId = floor.id
  }
  const current = spaces.get(id)
  if (kind === 'floor' && storeys[parentId] && (level < 1 || level > storeys[parentId] || (current && current.level !== level))) {
    fail(409, '楼层超出已登记范围或与固定楼层编号不符')
  }
  if (proposal.action === 'edit' && current?.edition !== proposal.baseEdition) fail(409, '空间版本已变化，请重新提交修改')
  if (proposal.action === 'add' && !children[spaces.get(parentId)?.kind]?.includes(kind)) fail(409, '上级空间已变化')
  for (const other of spaces.values()) {
    if (other.parentId !== parentId || other.id === id) continue
    if (other.name === name || (kind === 'floor' && other.kind === 'floor' && other.level === level)) {
      fail(409, '同级已有同名空间或相同楼层编号')
    }
  }
  // Never publish the submitter, correction notes or feedback with a space.
  return { id, parentId, kind, name, indoor, level, elevation, polygon, center, templateId:proposal.templateId,
    source: 'community', edition: (current?.edition ?? 0) + 1 }
}

function present({ creatorId, previous, ...proposal }, user) {
  if (previous && user.reviewer) proposal.previous = previous
  return { ...proposal, mine: Boolean(user.id && creatorId === user.id) }
}

export function createSpaceStore(root) {
  const index = join(root, 'spaces.json')
  async function load() {
    let data = { changes: [], proposals: [] }
    try { data = JSON.parse(await readFile(index, 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    const spaces = new Map(seedSpaces.map(space => [space.id, { edition: 1, ...space }]))
    for (const space of data.changes) spaces.set(space.id, space)
    for (const [id, count] of Object.entries(storeys)) {
      spaces.get(id).storeys = count
    }
    spaces.get(dormTemplate.buildingId).roomTemplate = dormTemplate
    return { data, spaces }
  }
  return {
    async attachment(id, key, user) {
      const {data} = await load()
      const p = data.proposals.find(item => item.id === id)
      if (!p || !(user.reviewer || (user.id && p.creatorId===user.id))) fail(404,'附件不存在')
      const file = p.files?.find(f => f.url === `/api/spaces/${id}/images/${key}`)
      if (!file) fail(404,'附件不存在')
      return {name:file.name, path:join(root,'space-images',id,key)}
    },
    async lookup(id, user) {
      const { spaces } = await load()
      const space = visible(spaces, id, user)
      const path = []
      for (let item=space; item; item=spaces.get(item.parentId)) path.unshift(item.name)
      return {...space,path:path.join(' / ')}
    },
    async list(user) {
      const { data, spaces } = await load()
      // Publish only aggregate outcomes at already public spaces, never the submitted point or evidence.
      const outcomes = new Map()
      for (const p of data.proposals) {
        const target = spaces.get(p.targetId)
        if (p.status!=='resolved' || !['correct','photo'].includes(p.action) || p.indoor || !target || target.indoor) continue
        const key = `${target.id}/${p.action}`
        if (!outcomes.has(key)) outcomes.set(key,{spaceId:target.id,action:p.action,count:0})
        outcomes.get(key).count++
      }
      return {
        outcomes:[...outcomes.values()],
        ...(user.reviewer && { desks:await deskIndex(root) }),
        spaces: user.reviewer ? [...spaces.values()] : [
          ...[...spaces.values()].filter(space => !space.indoor),
          ...floorShells.map(s => ({...s,edition:1})),
        ],
        proposals: data.proposals.filter(p => user.reviewer || (user.id && p.creatorId === user.id)).map(p => present(p, user)),
      }
    },
    // Called inside the same serialized write queue as task creation.
    async write(id, action, body, user, images = [], staged = null) {
      const { data, spaces } = await load()
      let proposal
      if (!id) {
        proposal = propose(spaces, body, user, images)
        data.proposals.unshift(proposal)
      } else {
        proposal = data.proposals.find(p => p.id === id)
        if (!user.reviewer && (action !== 'reopen' || proposal?.creatorId !== user.id)) fail(403, '需要审核员权限')
        if (!proposal) fail(404, '提案不存在')
        if (action === 'reopen') {
          if (!['returned', 'resolved'].includes(proposal.status)) fail(409, '只有退回或已解决的提案可重开')
          proposal.status = 'pending'
        } else if (action === 'restore') {
          const old = proposal.previous
          const current = visible(spaces, proposal.spaceId, user)
          if (proposal.status !== 'accepted' || !old || proposal.action !== 'edit') fail(409, '没有可恢复的历史版本')
          if (body.edition !== current.edition) fail(409, '空间版本已变化，请刷新后重试')
          proposal = propose(spaces, {action:'edit',spaceId:current.id,edition:current.edition,
            name:old.name,level:old.level??null,elevation:old.elevation??null,polygon:old.polygon??null,templateId:old.templateId??null,
            center:old.center??null,description:`申请恢复 v${old.edition} 的名称、边界和标高`}, user)
          proposal.restoredFrom = old.edition
          data.proposals.unshift(proposal)
        } else {
          if (proposal.status !== 'pending') fail(409, '提案状态已变化')
          const report = ['correct','photo'].includes(proposal.action)
          if (action === 'accept' && !report) {
            const space = accept(spaces, proposal)
            data.changes = data.changes.filter(s => s.id !== space.id)
            data.changes.push(space)
            proposal.status = 'accepted'
          } else if (action === 'resolve' && report) proposal.status = 'resolved'
          else if (action === 'return') proposal.status = 'returned'
          else fail(400, '此操作不适用于该提案')
          proposal.feedback = text(body.feedback)
        }
        proposal.updatedAt = new Date().toISOString()
      }
      await mkdir(root, { recursive: true })
      const temp = join(root, `${randomUUID()}.tmp`)
      const pending = [temp]
      try {
        if (images.length) {
          const dir = join(root,'space-images',proposal.id)
          await mkdir(dir,{recursive:true})
          proposal.files = []
          for (const image of images) {
            const key = randomUUID(), path = join(dir,key)
            pending.push(path)
            const prepared = staged?.get(image)
            let info
            if (prepared) {
              await renameWithRetry(prepared.path,path)
              info = prepared.redaction
            } else {
              await writeFile(path,new Uint8Array(await image.arrayBuffer()),{flag:'wx'})
              info = await redactMediaFile(path,image.name,image.type)
            }
            if (!info?.redacted || !info.exifStripped) fail(400,'照片处理失败，请使用有效的 JPG、PNG 或 WebP 图片')
            proposal.files.push({name:image.name,url:`/api/spaces/${proposal.id}/images/${key}`,
              size:info.size,redacted:true,exifStripped:true,openSource:false})
          }
        }
        await writeFile(temp, JSON.stringify(data, null, 2))
        await renameWithRetry(temp, index)
      } catch (error) {
        await Promise.allSettled(pending.map(path => rm(path, { force: true })))
        throw error
      }
      return present(proposal, user)
    },
  }
}
