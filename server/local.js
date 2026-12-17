import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { deskIndex, floorPlacement, newAsset, positionAsset, suggestLocation } from './assets.js'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createReadStream, createWriteStream } from 'node:fs'
import { localUser } from './auth.js'
import { classifyMedia, redactMediaFile } from './media.js'
import { validateGLB } from './model.js'
import { compileFile } from './sculta.js'
import { createSpaceStore, readSpaceBody } from './spaces.js'
import { deskDesigns } from './desk-designs.js'
import { createClaimStore } from './claims.js'
import { exampleMedia } from './example-media.js'
import { createChunkStore, previousSubmission, readChunk, uploadIdentity } from './submission-chunks.js'

const limit = 256 * 1024 * 1024
const templateBases = new Set(['desk-single','desk-row3','c3-dorm-v1'])
const indoorPlaces = new Set(['dorm', 'c2-hall', 'c2-third', 'c2-lounge', 'c2-lift'])
const examples = [
  ['gate', '采集', '补拍学院入口石碑', '记录石碑正面、侧面和底座的材质细节。上传时只对检测到的人脸打码。'],
  ['plaza', '校验', '核对 C5 阶梯', '核对梯级数量、平台宽度以及上下层的衔接。'],
  ['tea', '建模', '完善茶舍玻璃转角', '沿用现有桥面和天井位置，细化转角与窗框。'],
  ['c2', '采集', '补充 C2 外立面照片', '从公共区域拍摄建筑外观，避开人脸和私人空间。上传时只对检测到的人脸打码，并移除定位元数据。'],
]
const actions = {
  claim: ['open', 'claimed'],
  release: ['claimed', 'open'],
  submit: ['claimed', 'review'],
  approve: ['review', 'done'],
  return: ['review', 'claimed'],
  place: ['review', 'review'],
  withdraw: ['done', 'review'],
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

async function readForm(req, maxBytes = limit) {
  const type = req.headers['content-type'] || ''
  if (!/^multipart\/form-data;/i.test(type)) fail(415, '请使用表单提交')
  const tooLarge = `单次提交请控制在 ${maxBytes / 1024 ** 2} MiB 以内`
  if (Number(req.headers['content-length']) > maxBytes) fail(413, tooLarge)
  async function* boundedBody() {
    let size = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > maxBytes) fail(413, tooLarge)
      yield chunk
    }
  }
  try {
    return await new Request('http://localhost/', {
      method: 'POST', headers: { 'content-type': type }, body: boundedBody(), duplex: 'half',
    }).formData()
  } catch (error) {
    if (error.status === 413) throw error
    fail(400, '表单读取失败，请重新提交')
  }
}

function text(form, key, max = 8000) {
  const value = form.get(key) ?? ''
  if (typeof value !== 'string' || value.length > max) fail(400, `${key} 字段格式或长度不符合要求`)
  return value.trim()
}

function parseField(form, key) {
  try {
    return JSON.parse(text(form, key) || 'null')
  } catch {
    fail(400, `${key} 格式不正确`)
  }
}

function getPoint(form, place) {
  const point = parseField(form, 'point')
  if (point === null) return null
  const triple = values => Array.isArray(values) && values.length === 3 && values.every(Number.isFinite)
  if (!triple(point?.target) || !triple(point?.orbit) || point.orbit[2] <= 0 || place === 'dorm') {
    fail(400, '选点格式不正确')
  }
  return { target: point.target, orbit: point.orbit }
}

function getTransform(form) {
  const { yaw, scale, lift } = parseField(form, 'transform') ?? {}
  if (![yaw, scale, lift].every(Number.isFinite) || Math.abs(yaw) > 180 || scale < 0.01 || scale > 100 || Math.abs(lift) > 30) {
    fail(400, '请检查旋转角度、比例和离地高度')
  }
  return { yaw, scale, lift }
}

function getScope(form, place) {
  const scope = text(form, 'scope', 20)
  if (scope && !['exterior', 'interior'].includes(scope)) fail(400, '空间范围格式不正确')
  if (indoorPlaces.has(place) || scope === 'interior') return 'interior'
  return 'exterior'
}

function isIndoorTask(task) {
  return task.scope === 'interior' || indoorPlaces.has(task.place)
}

function isMediaFile(file) {
  return Boolean(file.media || classifyMedia(file.name, file.type))
}

function createTask(form, user, space) {
  const place = text(form, 'place', 128)
  const title = text(form, 'title', 180)
  const kind = text(form, 'kind', 10)
  if (!place || !title || !['采集', '建模', '校验'].includes(kind)) fail(400, '请填写地点、标题和任务类型')
  if (place === 'dorm' && kind === '建模') fail(400, '示例场景不接受建模任务')
  const scope = space?.indoor ? 'interior' : getScope(form, place)
  const point = getPoint(form, place)
  const submitted = text(form, 'submitted') === '1'
  const sourceEdit = text(form, 'sourceEdit', 1) === '1'
  const description = text(form, 'description')
  const privacyConfirmed = text(form, 'privacyConfirmed', 10) === '1'
  const templateBase = text(form,'templateBase',32)
  if (templateBase) {
    if (!templateBases.has(templateBase) || !submitted || kind!=='建模' || place!=='home' ||
      scope!=='exterior' || space || sourceEdit || point || !description || text(form,'reuseConsent')!=='1') {
      fail(400,'请选择基础模板，说明改进并确认可公开复用')
    }
    checkModelFiles(form)
  }
  if (sourceEdit && (!submitted || kind !== '建模' || scope === 'interior' || !space || !point)) {
    fail(400, '源模型修订须关联室外空间、选点并直接提交模型')
  }
  if (submitted && !(kind === '校验' && description) && !hasFile(form)) fail(400, '请补充成果附件或校验说明')
  if (submitted && scope === 'interior' && kind === '建模' && !privacyConfirmed) {
    fail(400, '室内建模须确认已完成隐私脱敏（去除人物、隐私物品并随机重绘物体文字名称）')
  }
  return {
    id: randomUUID(), place, scope, openSource: scope !== 'interior', privacyConfirmed,
    title, kind, point, description, sourceEdit, nickname:text(form,'nickname',24),
    ...(templateBase ? {templateBase} : {}),
    spaceId: space?.id, spacePath: space?.path, spaceEdition: space?.edition,
    status: submitted ? 'review' : 'open', owner: submitted ? user.login : null,
    creator: user.login, creatorId: user.id, ownerId: submitted ? user.id : null, direct: submitted,
    submission: '', files: [], createdAt: new Date().toISOString(),
  }
}

function hasFile(form) {
  return form.getAll('files').some(file => file instanceof File && file.name && file.size)
}

function checkModelFiles(form) {
  const files = form.getAll('files').filter(f=>f instanceof File && f.size)
  if (files.length===1 && /\.sculta$/i.test(files[0].name)) return
  if (files.filter(f=>/\.glb$/i.test(f.name)).length!==1 ||
    files.filter(f=>/\.blend$/i.test(f.name)).length>1 ||
    files.some(f=>isMediaFile(f) || !/\.(glb|blend)$/i.test(f.name))) {
    fail(400,'请提交一个 Sculta 源文件，或完整 GLB 和可选的 Blender 工程')
  }
}

async function kitSubmission(req, generic) {
  const form = await readForm(req, 96 * 1024 ** 2)
  const version = text(form, 'version', 12)
  const files = form.getAll('files')
  const sculta = files.length===1 && files[0]?.name==='model.sculta'
  if ([...form.keys()].length !== (generic ? 5 : 4) || (!sculta && files.length !== 2) || !/^[0-9a-f]{12}$/.test(version) ||
      text(form, 'privacyConfirmed') !== '1') fail(400, '请核对版本码、脱敏确认和投稿文件')
  const blend = files.find(file => file.name === 'model.blend')
  const glb = files.find(file => file.name === 'model.glb')
  if (sculta) {
    if (!/^[0-9a-f]{64}$/.test(text(form,'modelSha256',64))) fail(400,'请核对预览模型摘要')
  } else if (!glb?.size || !blend || blend.size < 12 || blend.size > 64 * 1024 ** 2 ||
      await blend.slice(0, 7).text() !== 'BLENDER') fail(400, '仅接受工具导出的 model.blend 和 model.glb')
  // Never open the uploaded Blender project on the server. Reviewers receive it as an attachment.
  const clean = new FormData()
  for (const [key, value] of Object.entries({ place:'home', scope:'interior', kind:'建模', submitted:'1',
    privacyConfirmed:'1', title:`C3 宿舍共建 · ${version}`,
    description:sculta ? 'C3 宿舍 · Sculta 参数化建模' : '旧版宿舍投稿 · 请优先预览 GLB，禁用工程自动运行脚本。' })) {
    clean.set(key, value)
  }
  if (sculta) clean.set('modelSha256',text(form,'modelSha256',64))
  for (const file of sculta ? files : [blend,glb]) clean.append('files', file.slice(), file.name)
  const meta = generic ? parseField(form,'asset') : {kind:'宿舍',spaceId:'c3'}
  if (!meta || typeof meta.kind!=='string') fail(400,'缺少模型类别')
  return { version, form: clean, meta, sculta }
}

const receiptHash = token => createHash('sha256').update(token).digest('hex')
async function registerAsset(root, spaces, tasks, task, meta, user) {
  const desks = await deskIndex(root)
  if (meta.reference != null && typeof meta.reference!=='string') fail(400,'工位编号无效')
  const reference = meta.reference?.trim().toUpperCase()
  task.asset = newAsset(tasks, meta.kind, reference, desks)
  await positionAsset(task,meta,spaces,user,desks)
}

async function loadTasks(index) {
  try {
    return JSON.parse(await readFile(index, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const now = new Date().toISOString()
    return examples.map(([place, kind, title, description]) => ({
      id: `example-${place}`, place, scope: indoorPlaces.has(place) ? 'interior' : 'exterior',
      openSource: !indoorPlaces.has(place), title, description, kind, point: null,
      status: 'open', owner: null, files: [], submission: '', createdAt: now, updatedAt: now,
    }))
  }
}

async function save(root, index, tasks, task, form, user, logger = console, operation = '') {
  const files = (form?.getAll('files') ?? []).filter(file => file instanceof File && file.name && file.size)
  if (files.length > 50) fail(400, '一次最多提交 50 个附件')
  const role = task.status === 'open' ? 'reference' : 'submission'
  const evolving = operation==='evolve'
  const submitting = evolving || (form && operation!=='media' && task.status === 'review' && task.kind === '建模')
  // Saving the GLB can extend the history before its source attachment is saved.
  const modelVersion = (task.versions?.length || 0)+1
  const indoor = isIndoorTask(task)
  const source = files.find(file=>/\.sculta$/i.test(file.name))
  if (source) {
    if (!submitting || files.length!==1) fail(400,'请单独提交一个 Sculta 模型源文件')
    const {model} = await compileFile(source)
    if (form.has('modelSha256') &&
        createHash('sha256').update(new Uint8Array(await model.arrayBuffer())).digest('hex') !== text(form,'modelSha256',64)) {
      fail(409,'生成结果与预览不符，请更新工具并重新核对模型')
    }
    files.splice(0,1,model,new File([source],'model.sculta',{type:'text/plain'}))
  }
  if (submitting) {
    const models = files.filter(file => /\.glb$/i.test(file.name))
    if (!models.length) fail(400, '建模成果需包含 GLB 文件')
    for (const model of models) {
      try {
        await validateGLB(model)
      } catch (error) {
        fail(400, error.message || 'GLB 文件无效')
      }
    }
    if (!evolving) task.transform = null
  }
  const dir = join(root, 'files', task.id)
  await mkdir(dir, { recursive: true })
  const temp = join(root, `${randomUUID()}.tmp`)
  const pending = [temp]
  try {
    for (const file of files) {
      const key = randomUUID()
      const path = join(dir, key)
      pending.push(path)
      await pipeline(Readable.fromWeb(file.stream()), createWriteStream(path, { flags: 'wx' }))
      const redaction = await redactMediaFile(path, file.name, file.type, logger)
      const media = redaction?.media ?? classifyMedia(file.name, file.type)
      const isModel = submitting && /\.glb$/i.test(file.name)
      const url = `/api/files/${task.id}/${key}`
      const entry = {
        name: file.name,
        type: file.type,
        size: redaction?.size ?? file.size,
        url,
        role,
        uploaderId: user.id,
        openSource: !media && !indoor && isModel,
      }
      if (submitting) entry.modelVersion=modelVersion
      if (source && !isModel) entry.sculta = true
      if (operation==='media') entry.modelVersion=task.pendingVersion ||
        task.versions?.find(v=>v.url===task.modelUrl)?.number || 1
      if (media) {
        entry.media = media
        entry.redacted = Boolean(redaction?.redacted)
        entry.redactedRegions = redaction?.redactedRegions ?? 0
        entry.redactionStatus = redaction?.redactionStatus ?? 'manual-required'
        if (redaction?.exifStripped) entry.exifStripped = true
        if (redaction?.audioStripped) entry.audioStripped = true
        if (redaction?.redactionNote) entry.redactionNote = redaction.redactionNote
      }
      task.files.push(entry)
      if (isModel) {
        if (evolving) {
          const version = {url,changes:text(form,'changes',1000),createdAt:new Date().toISOString(),
            number:modelVersion,status:'review'}
          task.versions.push(version)
          if (task.status==='done') task.pendingVersion=version.number
          else {
            task.versions.find(v=>v.url===task.modelUrl).status='superseded'
            task.modelUrl=url
          }
        } else task.modelUrl = url
      }
    }
    if (submitting && !evolving && task.modelUrl) {
      task.versions ??= []
      task.versions.push({number:modelVersion,url:task.modelUrl,status:'review',createdAt:new Date().toISOString()})
    }
    task.updatedAt = new Date().toISOString()
    await writeFile(temp, JSON.stringify(tasks, null, 2))
    await rename(temp, index)
  } catch (error) {
    await Promise.allSettled(pending.map(path => rm(path, { force: true })))
    throw error
  }
}

function owns(task, user) {
  return Boolean(user.id && (task.ownerId === user.id || (user.local && task.owner === user.login)))
}

function canAccessTask(task, user) {
  if (task.templateBase && task.status!=='done') return user.reviewer || owns(task,user)
  return !isIndoorTask(task) || user.reviewer || owns(task, user) || Boolean(user.id && task.creatorId === user.id)
}

function canRead(task, file, user) {
  if (file.sculta) return Boolean(user.reviewer || (user.id && file.uploaderId===user.id))
  // Uploaded images/videos are never open-sourced: restricted to reviewer or uploader.
  if (isMediaFile(file)) {
    return Boolean(user.reviewer || (user.id && file.uploaderId === user.id))
  }
  // Indoor models/assets are not open-sourced for now: restricted to reviewer, owner, or uploader.
  if (isIndoorTask(task)) {
    return Boolean(user.reviewer || owns(task, user) || (user.id && file.uploaderId === user.id))
  }
  return user.reviewer || (task.status === 'done' && task.modelUrl === file.url) ||
    Boolean(user.id && (file.role === 'reference' || file.uploaderId === user.id))
}

function present(task, user) {
  // Keep old indoor task IDs available without exposing the original location or notes.
  if (!canAccessTask(task, user)) return {
    id: task.id, title: '室内任务', scope: 'interior', openSource: false, mine: false,
    kind: task.kind, status: task.status, description: '', submission: '', files: [], modelUrl: null, point: null,
  }
  const { ownerId, creatorId, direct, receiptHash, uploadHash, ...data } = task
  const indoor = isIndoorTask(task)
  data.scope = indoor ? 'interior' : 'exterior'
  data.openSource = !indoor
  data.mine = owns(task, user)
  data.files = task.files.filter(file => canRead(task, file, user)).map(({ uploaderId, ...file }) => file)
  const showSubmission = data.mine || user.reviewer
  if (task.modelUrl) data.modelVersion = task.versions?.find(v=>v.url===task.modelUrl)?.number || 1
  if (showSubmission && data.versions) data.versions=data.versions.filter(v=>data.files.some(f=>f.url===v.url))
  if (!showSubmission) {
    delete data.versions
    delete data.pendingVersion
    data.submission = ''
    if (direct) data.description = ''
  }
  if ((!showSubmission && (task.status !== 'done' || indoor)) || !task.modelUrl) {
    data.modelUrl = null
    data.transform = null
  }
  return data
}

function transition(task, action, form, user) {
  const [from, to] = actions[action]
  if (['approve', 'return', 'withdraw'].includes(action) && !user.reviewer) fail(403, '需要审核员权限')
  if (['place', 'release'].includes(action) && !owns(task, user) && !user.reviewer) fail(403, '需要认领人或审核员权限')
  if (action === 'submit' && !owns(task, user)) fail(403, '仅认领人可以提交成果')
  if (task.status !== from) fail(409, '任务状态已变化，请刷新后重试')
  if (task.pendingVersion) fail(409,'请先审核或退回待审版本')
  if (task.templateBase && ['place','release'].includes(action)) fail(400,'模板独立审核，无需放置或释放')
  if (task.templateBase && action==='submit') {
    checkModelFiles(form)
    if (text(form,'reuseConsent')!=='1') fail(400,'请确认可公开复用')
  }
  if (action === 'claim') {
    task.nickname = ''
    task.owner = user.login
    task.ownerId = user.id
  } else if (action === 'release') {
    task.nickname = ''
    delete task.claimId
    delete task.claimName
    task.owner = task.ownerId = task.modelUrl = task.transform = null
    task.submission = ''
  } else if (action === 'submit') {
    task.nickname = text(form,'nickname',24)
    task.submission = text(form, 'description') || text(form, 'submission')
    if (!task.submission && !hasFile(form)) fail(400, '请填写提交说明或添加附件')
    if (task.kind === '建模' && task.place === 'dorm') fail(400, '示例场景不接受建模任务')
    const confirmed = text(form, 'privacyConfirmed', 10) === '1'
    if (isIndoorTask(task) && task.kind === '建模' && !confirmed) {
      fail(400, '室内建模须确认已完成隐私脱敏（去除人物、隐私物品并随机重绘物体文字名称）')
    }
    if (confirmed) task.privacyConfirmed = true
  } else if (action === 'place') {
    if (task.kind !== '建模' || !task.modelUrl) fail(400, '请先提交 GLB 模型')
    task.point = getPoint(form, task.place)
    if (!task.point) fail(400, '请选择模型位置')
    task.transform = getTransform(form)
  } else if (action === 'approve' && task.kind === '建模' && !task.templateBase && !isIndoorTask(task) && (!task.modelUrl || !task.point || !task.transform)) {
    fail(400, '请先放置模型并保存位置')
  }
  const version = task.versions?.find(v=>v.url===task.modelUrl)
  if (version && ['approve','return','withdraw'].includes(action)) {
    if ((version.changes || form.has('baseModel')) && text(form,'baseModel')!==task.modelUrl) fail(409,'模型版本已变化，请刷新后重新核对')
    version.status = {approve:'approved',return:'returned',withdraw:'review'}[action]
  }
  task.status = to
}

function modelUpdate(task, action, form, user) {
  if (!task?.modelUrl || task.kind!=='建模' || !(owns(task,user) || user.reviewer)) fail(404,'模型不存在')
  if (action==='media') {
    if (!owns(task,user)) fail(403,'仅投稿人可以补充影像')
    const current=task.versions?.find(v=>v.number===task.pendingVersion)?.url || task.modelUrl
    if (form.has('baseModel') && text(form,'baseModel')!==current) fail(409,'模型版本已变化，请重新选择要补充的版本')
    const files=form.getAll('files')
    if (!files.length || files.some(f=>!(f instanceof File) || !f.size || !/\.(jpe?g|png|webp|mp4|webm|mov)$/i.test(f.name)) ||
      text(form,'mediaConsent')!=='1') fail(400,'请确认授权并选择照片或视频')
    return
  }
  if (!['review','done'].includes(task.status)) fail(409,'请刷新任务状态')
  // Older submissions predate version history. Keep their existing file and identity.
  task.versions ??= [{number:1,url:task.modelUrl,createdAt:task.createdAt,status:task.status==='done'?'approved':'review'}]
  if (action==='evolve') {
    if (!owns(task,user)) fail(403,'仅投稿人可以更新模型')
    if (task.pendingVersion || text(form,'baseModel')!==task.modelUrl) fail(409,'已有更新或待审版本，请刷新后再试')
    if (!text(form,'changes',1000)) fail(400,'请说明本版改动')
    if (isIndoorTask(task) && text(form,'privacyConfirmed')!=='1') fail(400,'请确认室内模型已脱敏')
    if (task.templateBase && text(form,'reuseConsent')!=='1') fail(400,'请确认可公开复用')
    checkModelFiles(form)
    return
  }
  if (!user.reviewer) fail(403,'需要审核员权限')
  const version=task.versions.find(v=>v.number===task.pendingVersion)
  if (!version || task.status!=='done' || text(form,'candidate')!==version.url) fail(409,'待审版本已变化')
  if (action==='accept-version') {
    task.versions.find(v=>v.url===task.modelUrl).status='superseded'
    task.modelUrl=version.url
    delete task.floorPlacement
    version.status='approved'
  } else version.status='returned'
  delete task.pendingVersion
}

export function createApi(root, auth = null, logger = console) {
  const index = join(root, 'tasks.json')
  const spaces = createSpaceStore(root)
  const claims = createClaimStore(root, spaces, () => loadTasks(index))
  const gallery = exampleMedia(root,logger)
  const uploads = createChunkStore()
  async function galleryIds() {
    const tasks = await loadTasks(index)
    const {outcomes} = await spaces.list({})
    return new Set(['desk-single','desk-row3','tea','d3','court',...tasks.filter(t=>t.status==='done' && !isIndoorTask(t)).map(t=>t.id),
      ...outcomes.map(o=>`${o.spaceId}-${o.action}`)])
  }
  let writes = Promise.resolve()
  function serialize(write) {
    const operation = writes.then(write)
    writes = operation.catch(() => {})
    return operation
  }
  return async (req, res, next) => {
    const path = req.url.split('?')[0]
    let decoded
    try {
      decoded = decodeURIComponent(path).replaceAll('\\', '/')
    } catch {
      return json(res, { error: '无效地址' }, 400)
    }
    if (/(^|\/)\.local(\/|$)/i.test(decoded)) return json(res, { error: '文件不存在' }, 404)
    if (!path.startsWith('/api/')) return next()
    res.setHeader('Cache-Control', 'no-store')
    try {
      const { host, origin } = req.headers
      if (!auth && (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
          !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
          (origin && origin !== `http://${host}` && origin !== `https://${host}`))) {
        fail(403, '仅允许本机访问')
      }
      const user = auth ? await auth.identity(req, res) : localUser
      if (path === '/api/desk-designs') {
        if (req.method==='GET') return json(res,await deskDesigns(root,user))
        if (req.method==='POST') {
          const body = await readSpaceBody(req)
          return json(res,await serialize(()=>deskDesigns(root,user,body)))
        }
        fail(405,'无效请求')
      }
      if (req.method === 'GET' && path === '/api/claims') {
        const spaceId = new URL(req.url, 'http://localhost').searchParams.get('spaceId')
        return json(res, {claims:await claims.list(spaceId, user), reviewer:user.reviewer})
      }
      const release = path.match(/^\/api\/claims\/([\w-]+)\/release$/)
      if (req.method === 'POST' && (path === '/api/claims' || release)) {
        if (!user.id) fail(401, '请先获取访客身份')
        const body = await readSpaceBody(req)
        if (release) {
          await serialize(() => claims.release(release[1], user))
          return json(res, {ok:true})
        }
        const claim = await serialize(() => claims.create(body, user))
        return json(res, {claim}, 201)
      }
      const mediaPath = path.match(/^\/api\/example-media\/([\w-]+)\/([\w-]+)$/)
      if (req.method==='POST' && mediaPath) {
        if (!user.reviewer) fail(403,'需要审核员权限')
        const [,id,action] = mediaPath
        if (!['draft','publish','hide','delete'].includes(action)) fail(404,'未知操作')
        const form = await readForm(req,96*1024**2)
        const result = await serialize(async()=>{
          if (!(await galleryIds()).has(id)) fail(404,'示例不存在或已撤回')
          return gallery.update(id,action,form)
        })
        return json(res,{row:result})
      }
      if (req.method === 'GET') {
        if (path==='/api/example-media') return json(res,{reviewer:user.reviewer,rows:await gallery.list(user.reviewer,await galleryIds())})
        if (mediaPath) {
          if (!(await galleryIds()).has(mediaPath[1])) fail(404,'示例不存在')
          return await gallery.stream(mediaPath[1],mediaPath[2],user.reviewer,req,res)
        }
        if (path === '/api/me') return json(res, { login: user.login, local: user.local, reviewer: user.reviewer,
          guest: user.guest, accounts: user.accounts, account: user.account })
        if (path === '/api/spaces') return json(res, await spaces.list(user))
        const image = path.match(/^\/api\/spaces\/([\w-]+)\/images\/([\w-]+)$/)
        if (image) {
          const file = await spaces.attachment(image[1],image[2],user)
          res.setHeader('X-Content-Type-Options','nosniff')
          res.setHeader('Content-Type','application/octet-stream')
          res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
          return pipeline(createReadStream(file.path), res)
        }
        const tasks = await loadTasks(index)
        if (path === '/api/tasks') {
          const rows = tasks.filter(t => (!t.spaceId && !t.templateBase) || canAccessTask(t,user)).map(t => present(t,user))
          if (rows.some(t=>t.asset)) {
            const catalogue = (await spaces.list(user)).spaces
            for (const row of rows) suggestLocation(row,catalogue)
          }
          return json(res,rows)
        }
        const download = path.match(/^\/api\/files\/([\w-]+)\/([\w-]+)$/)
        if (!download) fail(404, '接口不存在')
        const [, id, key] = download
        const task = tasks.find(task => task.id === id)
        const file = task?.files.find(item => item.url === path)
        if (!file || !canRead(task, file, user)) fail(404, '附件不存在')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        if (new URL(req.url,'http://localhost').searchParams.get('export')==='usd') {
          if (!file.sculta || !file.modelVersion) fail(404,'未找到此版本的 Sculta 源文件')
          const version = task.versions?.find(v=>v.number===file.modelVersion)
          const original = task.files.find(f=>f.url===version?.url && f.modelVersion===file.modelVersion)
          if (!original || !canRead(task,original,user)) fail(404,'模型不存在')
          const source = await readFile(join(root,'files',id,key))
          const {model,archive} = await compileFile(new File([source],'model.sculta'),true)
          const saved = await readFile(join(root,'files',id,original.url.split('/').at(-1)))
          if (!saved.equals(Buffer.from(await model.arrayBuffer()))) fail(409,'模型与源码不匹配，无法导出')
          res.setHeader('Content-Type','application/zip')
          res.setHeader('Content-Disposition',`attachment; filename="simulation-v${file.modelVersion}.zip"`)
          return res.end(archive)
        }
        res.setHeader('Content-Type', file.url === task.modelUrl ? 'model/gltf-binary' : 'application/octet-stream')
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
        return await pipeline(createReadStream(join(root, 'files', id, key)), res)
      }
      const review = path.match(/^\/api\/spaces\/([\w-]+)\/(accept|return|resolve|reopen|restore)$/)
      if (req.method === 'POST' && (path === '/api/spaces' || review)) {
        if (!user.id) fail(401, '请先登录 GitHub')
        const form = !review && /^multipart\/form-data;/i.test(req.headers['content-type'] || '') ?
          await readForm(req,48*1024**2) : null
        const body = form ? parseField(form,'report') : await readSpaceBody(req)
        const images = form?.getAll('images') || []
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'请提交有效的空间记录')
        if (images.length>8 || images.some(f=>!(f instanceof File) || !f.size || !/\.(jpe?g|png|webp)$/i.test(f.name))) {
          fail(400,'最多提交 8 张 JPG、PNG 或 WebP 照片')
        }
        const result = await serialize(() => spaces.write(review?.[1], review?.[2], body, user, images))
        return json(res, result, review ? 200 : 201)
      }
      if (req.method === 'POST' && path === '/api/submission-status') {
        if (!user.id) fail(401, '请先获取访客身份')
        const {key,version} = await readSpaceBody(req)
        const identity = uploadIdentity(key,version)
        const result = await serialize(async () =>
          previousSubmission(await loadTasks(index),identity) ?? uploads.progress(identity))
        return json(res,result)
      }
      if (req.method === 'POST' && ['/api/c3-submissions','/api/asset-submissions'].includes(path)) {
        if (!user.id) fail(401, '请先获取访客身份')
        const generic = path === '/api/asset-submissions'
        const chunk = req.headers['x-upload-key'] !== undefined ? await readChunk(req) : null
        const legacy = chunk ? null : await kitSubmission(req,generic)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          let submission = legacy
          if (chunk) {
            const previous = previousSubmission(tasks,chunk.identity)
            if (previous) return previous
            const stream = uploads.append(chunk,generic)
            if (!stream) return uploads.progress(chunk.identity)
            submission = await kitSubmission(stream,generic)
            if (submission.version !== chunk.identity.version) fail(409,'版本与分块不匹配')
          }
          const { version, form, meta, sculta } = submission
          const template = sculta ? 'sculta-v1' : generic ? 'asset-v1' : 'c3-dorm-v1'
          if (tasks.some(t => t.sourceTemplateId === template && t.sourceVersion === version)) {
            fail(409,'该版本已有投稿，请使用原上传记录查询回执或联系审核员')
          }
          const task = createTask(form,user)
          await registerAsset(root, spaces, tasks, task, meta, user)
          if (generic) {
            task.title = `${task.asset.kind} · ${task.asset.id}`
            task.description = sculta ? 'Codex · Sculta 参数化建模' : 'Codex 建模投稿。审核 Blender 工程时请禁用自动运行脚本。'
          }
          task.sourceTemplateId = template
          task.sourceVersion = version
          if (chunk) task.uploadHash = chunk.identity.uploadHash
          const binding = chunk?.identity.binding ?? randomBytes(32).toString('hex')
          task.receiptHash = receiptHash(binding)
          tasks.unshift(task)
          await save(root, index, tasks, task, form, user, logger)
          return { id:task.id, status:task.status, version, assetId:task.asset.id, binding }
        })
        return json(res, result, result.id ? 201 : 202)
      }
      const assetRoute = path.match(/^\/api\/tasks\/([\w-]+)\/(position|bind)$/)
      if (req.method==='POST' && assetRoute) {
        if (!user.id) fail(401,'请先获取访客身份')
        const body = await readSpaceBody(req)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const task = tasks.find(t => t.id===assetRoute[1])
          if (assetRoute[2]==='bind') {
            if (!task?.receiptHash || typeof body.binding!=='string' || task.receiptHash!==receiptHash(body.binding)) {
              fail(404,'回执无效或已经绑定')
            }
            const claim = typeof body.claimId==='string' && await claims.owned(body.claimId,user)
            if (claim) {
              task.claimId = claim.id
              task.claimName = claim.name
              task.nickname = claim.nickname
            }
            delete task.receiptHash
            for (const file of task.files) {
              if (file.sculta && file.uploaderId===task.ownerId) file.uploaderId=user.id
            }
            task.ownerId = task.creatorId = user.id
            task.creator = task.owner = user.login
          } else {
            if (!task?.asset || !(owns(task,user) || user.reviewer)) fail(404,'模型不存在')
            if (task.pendingVersion) fail(409,'请等待新版审核结束再修改位置')
            if (body.revision!==task.asset.revision) fail(409,'位置已更新，请刷新后重试')
            await positionAsset(task,body,spaces,user,await deskIndex(root))
            if (task.status==='done') {
              task.status='review'
              const version=task.versions?.find(v=>v.url===task.modelUrl)
              if (version) version.status='review'
            }
          }
          await save(root,index,tasks,task,null,user,logger)
          return present(task,user)
        })
        return json(res,result)
      }
      const match = path.match(/^\/api\/tasks\/([\w-]+)\/(claim|release|place|submit|approve|return|withdraw|media|evolve|accept-version|return-version|merge-floor)$/)
      if (req.method !== 'POST' || (!match && path !== '/api/tasks')) fail(404, '接口不存在')
      if (!user.id) fail(401, '请先登录 GitHub')
      const [, id, action] = match || []
      const updating = ['media','evolve','accept-version','return-version'].includes(action)
      const form = !action || updating || action==='submit' || action==='place' || req.headers['content-type']?.startsWith('multipart/form-data')
        ? await readForm(req) : new FormData()
      // Serialize the read-modify-write cycle when two browser tabs submit at once.
      const operation = serialize(async () => {
        const tasks = await loadTasks(index)
        const spaceId = !action && text(form, 'spaceId', 128)
        const space = spaceId ? await spaces.lookup(spaceId, user) : null
        const task = action ? tasks.find(item => item.id === id) : createTask(form, user, space)
        if (!task || !canAccessTask(task, user)) fail(404, '任务不存在')
        if (updating) modelUpdate(task,action,form,user)
        else if (action) {
          if (action === 'approve' && task.sourceEdit &&
              tasks.some(item => item.id !== task.id && item.sourceEdit && item.status === 'done' &&
                item.spaceId === task.spaceId)) {
            fail(409, '该空间已有生效的源模型修订，请先恢复原源模型')
          }
          if (action==='merge-floor') {
            transition(task,'approve',form,user)
            task.floorPlacement = await floorPlacement(task,parseField(form,'layout'),spaces,user)
          } else {
            transition(task, action, form, user)
            if (action==='withdraw') delete task.floorPlacement
          }
        }
        else {
          if (isIndoorTask(task) && task.kind==='建模' && task.direct) {
            await registerAsset(root,spaces,tasks,task,{
              kind:text(form,'assetKind',12) || '其他', reference:text(form,'reference',32),
              spaceId, note:text(form,'locationNote',300),
            },user)
          }
          tasks.unshift(task)
        }
        const uploading = !action || ['submit','media','evolve'].includes(action)
        await save(root, index, tasks, task, uploading ? form : null, user, logger, action)
        return present(task, user)
      })
      return json(res, await operation, action ? 200 : 201)
    } catch (error) {
      if (!error.status) logger.error(error.message)
      if (!res.headersSent) json(res, { error: error.status ? error.message : '无法读写本机任务数据' }, error.status || 500)
    }
  }
}

function install(server) {
  server.middlewares.use(createApi(join(server.config.root, '.local'), null, server.config.logger))
}

export default function localApi() {
  return {
    name: 'openzgca-local-tasks',
    config: () => ({ server: { watch: { ignored: ['**/.local/**'] } } }),
    configureServer: install,
    configurePreviewServer: install,
  }
}
