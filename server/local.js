import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createGzip } from 'node:zlib'
import { archiveLayout, deskIndex, floorPlacement, newAsset, positionAsset, suggestLocation, updateLayout } from './assets.js'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createReadStream } from 'node:fs'
import { localUser } from './auth.js'
import { classifyMedia } from './media.js'
import { validateGLB } from './model.js'
import { createSpaceStore, readSpaceBody } from './spaces.js'
import { floorShells } from './space-seed.js'
import { deskDesigns } from './desk-designs.js'
import { createClaimStore } from './claims.js'
import { exampleMedia } from './example-media.js'
import { createChunkStore, previousSubmission, readChunk, uploadIdentity } from './submission-chunks.js'
import { renameWithRetry, stageUploadFiles } from './storage-layout.js'

const limit = 256 * 1024 * 1024
const calibrationLifetime = 48 * 60 * 60 * 1000
const templateBases = new Set(['desk-single','desk-row3','c3-dorm-v1'])
const templateCategories = new Set(['家具','工位','建筑','设施','通用部件','其他'])
const templateBaseCategories = { 'desk-single':'工位', 'desk-row3':'工位', 'c3-dorm-v1':'建筑' }
const indoorPlaces = new Set(['dorm', 'c2-hall', 'c2-third', 'c2-lounge', 'c2-lift'])
const builtinTemplates = [
  { id:'desk-single', title:'单工位', category:'工位', description:'单人办公桌与椅子基础模板',
    scope:'exterior', builtin:true, downloadUrl:'/templates/desk-single.zip',
    previewUrl:'/templates/desk-single.glb', modelUrl:'/templates/desk-single.glb', source:'builtin', updatedAt:null },
  { id:'desk-row3', title:'三联排工位', category:'工位', description:'三联排办公桌基础模板',
    scope:'exterior', builtin:true, downloadUrl:'/templates/desk-row3.zip',
    previewUrl:'/templates/desk-row3.glb', modelUrl:'/templates/desk-row3.glb', source:'builtin', updatedAt:null },
  { id:'c3-dorm-v1', title:'C3 脱敏参考户型', category:'建筑', description:'C3 宿舍脱敏公共参考户型',
    scope:'exterior', builtin:true, downloadUrl:'/templates/c3-dorm-v1.zip',
    previewUrl:'/dorm/render.webp', modelUrl:'/dorm/c3-public.glb', source:'builtin', updatedAt:null },
  { id:'asset-v1', title:'通用 Blender 工具包', category:'其他', description:'通用资产建模与导出工具包',
    scope:'exterior', builtin:true, downloadUrl:'/templates/asset-v1.zip',
    previewUrl:null, modelUrl:null, source:'builtin', updatedAt:null },
]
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
  calibrate: ['calibrate', 'review'],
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

function reviewReason(form) {
  const raw = form.get('reason')
  if (raw == null) return ''
  if (typeof raw !== 'string') fail(400, '审核说明格式不正确')
  const reason = raw.trim()
  if (reason.length > 500) fail(400, '审核说明不能超过 500 个字符')
  return reason
}

function formFiles(form) {
  return [...form.values()].filter(value => value instanceof File && value.name && value.size)
}

async function readActionForm(req, action) {
  const type = req.headers['content-type'] || ''
  const multipart = /^multipart\/form-data;/i.test(type)
  if ((action === 'return' || action === 'return-version') && !multipart) {
    const body = await readSpaceBody(req)
    const form = new FormData()
    const fields = action === 'return-version' ? ['candidate','reason'] : ['reason']
    for (const key of fields) {
      if (body[key] === undefined) continue
      if (typeof body[key] !== 'string') fail(400, `${key} 字段格式不正确`)
      form.set(key,body[key])
    }
    return form
  }
  const updating = ['media','evolve','accept-version','return-version'].includes(action)
  if (!action || updating || action === 'submit' || action === 'place' || multipart) return readForm(req)
  return new FormData()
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
  const templateCandidate = text(form,'templateCandidate',1) === '1'
  const templateCategory = text(form,'templateCategory',32)
  if (templateBase && templateCandidate) fail(400, '请选择模板改进或新模板上传其中一种方式')
  if (templateBase) {
    if (!templateBases.has(templateBase) || !submitted || kind!=='建模' || place!=='home' ||
      scope!=='exterior' || space || sourceEdit || point || !description || text(form,'reuseConsent')!=='1') {
      fail(400,'请选择基础模板，说明改进并确认可公开复用')
    }
    checkModelFiles(form)
  }
  if (templateCandidate) {
    if (kind !== '建模' || !submitted || place !== 'home' || scope !== 'exterior' || space ||
        sourceEdit || point || !description || text(form,'reuseConsent') !== '1' ||
        !templateCategories.has(templateCategory) ||
        form.getAll('originals').some(file => file instanceof File && file.size)) {
      fail(400, '新模板须填写类别和用途，确认可公开复用，并只提交不含隐私内容的模型文件')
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
  const createdAt = new Date().toISOString()
  return {
    id: randomUUID(), place, scope, openSource: scope !== 'interior', privacyConfirmed,
    title, kind, point, description, sourceEdit, nickname:text(form,'nickname',24),
    ...(templateBase ? {templateBase, templateReuseConsent:true} : {}),
    ...(templateCandidate ? {templateCandidate:true, templateCategory, templateReuseConsent:true} : {}),
    spaceId: space?.id, spacePath: space?.path, spaceEdition: space?.edition,
    status: submitted ? (kind === '建模' && !templateBase && !templateCandidate ? 'calibrate' : 'review') : 'open',
    owner: submitted ? user.login : null,
    creator: user.login, creatorId: user.id, ownerId: submitted ? user.id : null, direct: submitted,
    submission: '', files: [], createdAt,
  }
}

function hasFile(form) {
  return form.getAll('files').some(file => file instanceof File && file.name && file.size)
}

function checkModelFiles(form) {
  const files = form.getAll('files').filter(f=>f instanceof File && f.size)
  if (files.filter(f=>/\.glb$/i.test(f.name)).length!==1 ||
    files.filter(f=>/\.blend$/i.test(f.name)).length>1 ||
    files.some(f=>isMediaFile(f) || !/\.(glb|blend)$/i.test(f.name))) {
    fail(400,'请提交一个完整 GLB，可附一个 Blender 工程')
  }
}

function originals(form) {
  const media = form.getAll('originals').filter(f=>!(f instanceof File && !f.name && !f.size))
  if (media.length && (text(form,'mediaConsent',1)!=='1' || media.some(f=>
    !(f instanceof File) || !f.size || !/\.(jpe?g|png|webp|mp4|webm|mov)$/i.test(f.name)))) {
    fail(400,'请确认现场影像授权，并选择 JPG、PNG、WebP、MP4、MOV 或 WebM')
  }
  return media
}

async function kitSubmission(req, route) {
  const form = await readForm(req)
  const version = text(form, 'version', 12)
  const files = form.getAll('files')
  const generic = route === 'asset'
  const template = route === 'template'
  const keys = new Set(form.keys())
  const allowed = new Set(['version','privacyConfirmed','files'])
  if (template) {
    for (const key of ['templateCandidate','title','templateCategory','description','reuseConsent']) allowed.add(key)
  } else {
    if (generic) allowed.add('asset')
    for (const key of ['claimId','claimToken','mediaConsent','originals']) allowed.add(key)
  }
  const required = template
    ? ['version','privacyConfirmed','files','templateCandidate','title','templateCategory','description','reuseConsent']
    : ['version','privacyConfirmed','files',...(generic ? ['asset'] : [])]
  if ([...keys].some(key => !allowed.has(key)) || required.some(key => !keys.has(key)) ||
      keys.has('claimId') !== keys.has('claimToken') || files.length !== 2 ||
      !/^[0-9a-f]{12}$/.test(version) || text(form, 'privacyConfirmed') !== '1') {
    fail(400, '请核对版本码、模板类型、授予范围、脱敏确认和投稿文件')
  }
  if (template && keys.has('originals')) fail(400, '模板候选只接受模型文件，不接受现场原片')
  const media = template ? [] : originals(form)
  if (keys.has('mediaConsent') !== Boolean(media.length)) fail(400, '请核对现场影像与授权声明')
  const grant = !template && keys.has('claimId')
    ? {id:text(form,'claimId',36),token:text(form,'claimToken',64)} : null
  const blend = files.find(file => file.name === 'model.blend')
  const glb = files.find(file => file.name === 'model.glb')
  if (!glb?.size || !blend || blend.size < 12 || blend.size > 64 * 1024 ** 2 ||
      await blend.slice(0, 7).text() !== 'BLENDER') fail(400, '仅接受工具导出的 model.blend 和 model.glb')
  // Never open the uploaded Blender project on the server. Reviewers receive it as an attachment.
  const clean = new FormData()
  const base = template ? {
    place:'home', scope:'exterior', kind:'建模', submitted:'1', privacyConfirmed:'1',
    title:text(form,'title',180), description:text(form,'description',4000),
    templateCandidate:'1', templateCategory:text(form,'templateCategory',32), reuseConsent:'1',
  } : {
    place:'home', scope:'interior', kind:'建模', submitted:'1', privacyConfirmed:'1',
    title:`C3 宿舍共建 · ${version}`,
    description:'C3 宿舍模板 v1 · 请优先预览 GLB，禁用 Blender 工程自动运行脚本。',
  }
  for (const [key, value] of Object.entries(base)) {
    clean.set(key, value)
  }
  if (media.length) clean.set('mediaConsent','1')
  for (const file of media) clean.append('originals',file)
  for (const file of [blend,glb]) clean.append('files', file.slice(), file.name)
  const meta = template ? null : generic ? parseField(form,'asset') : {kind:'宿舍',spaceId:'c3'}
  if (!template && (!meta || typeof meta.kind!=='string')) fail(400,'缺少模型类别')
  if (template && (text(form,'templateCandidate') !== '1' || text(form,'reuseConsent') !== '1' ||
      !templateCategories.has(text(form,'templateCategory',32)))) {
    fail(400, '新模板须填写类别和用途，并确认可公开复用')
  }
  return { version, form: clean, meta, grant, route, template }
}

const receiptHash = token => createHash('sha256').update(token).digest('hex')
const calibrationHash = token => receiptHash(`calibration:${token}`)

function spatialVersion(task) {
  if (task.pendingVersion) return task.versions?.find(version => version.number === task.pendingVersion)
  return task.versions?.find(version => version.url === task.modelUrl) || task.versions?.at(-1)
}

function issueCalibration(task, version = spatialVersion(task), preferredToken = '') {
  if (!task || !version) fail(409, '没有可校准的模型版本')
  const token = preferredToken || randomBytes(32).toString('hex')
  if (!/^[a-f0-9]{64}$/.test(token)) fail(400, '校准凭据无效')
  const now = Date.now()
  version.calibration = {
    status: 'pending',
    tokenHash: calibrationHash(token),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + calibrationLifetime).toISOString(),
  }
  return token
}

function findCalibration(tasks, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) fail(404, '校准链接无效')
  const hash = calibrationHash(token)
  for (const task of tasks) {
    for (const version of task.versions || []) {
      const calibration = version.calibration
      if (!calibration?.tokenHash || calibration.tokenHash !== hash) continue
      if (calibration.status !== 'pending') fail(409, '本次模型已经校准')
      if (!calibration.expiresAt || Date.parse(calibration.expiresAt) <= Date.now()) {
        fail(410, '校准链接已过期，请由投稿人或审核员重新生成')
      }
      return { task, version }
    }
  }
  fail(404, '校准链接无效或已经失效')
}

function publicCalibration(calibration) {
  if (!calibration) return null
  const { tokenHash, ...safe } = calibration
  return safe
}

const courtLevels = [0, 4.65, 9.32, 13.92, 18.52]
function spaceElevation(space) {
  if (Number.isFinite(space?.elevation)) return space.elevation
  const level = (space?.level ?? 1) - 1
  return (space?.parentId === 'c7' || space?.parentId === 'c8' ? courtLevels[level] : undefined) ?? level * 3.5
}

function calibrationPose(task, space) {
  const transform = task.transform || {
    yaw: task.asset?.yaw ?? 0,
    scale: 1,
    lift: 0,
  }
  if (task.point) return { point: task.point, transform }
  if (!space?.center) return { point: null, transform }
  const [x, z] = task.asset?.point || space.center
  const y = spaceElevation(space)
  return {
    point: { target: [x, y, z], orbit: [.25, 1.15, 18] },
    transform,
  }
}

function validateCalibrationPose(body) {
  const point = body?.point
  const transform = body?.transform
  const triple = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
  if (!triple(point?.target) || point.target.some(value => Math.abs(value) > 100000) ||
      !triple(point?.orbit) || point.orbit[2] <= 0) {
    fail(400, '请重新选择模型位置')
  }
  const { yaw, scale, lift } = transform || {}
  if (![yaw, scale, lift].every(Number.isFinite) || Math.abs(yaw) > 180 ||
      scale < .01 || scale > 100 || Math.abs(lift) > 30) {
    fail(400, '请检查朝向、比例和高度')
  }
  return { point: { target: point.target, orbit: point.orbit }, transform: { yaw, scale, lift } }
}

function calibrationDetails(task, version, space) {
  return {
    task: {
      id: task.id,
      title: task.title,
      kind: task.kind,
      scope: isIndoorTask(task) ? 'interior' : 'exterior',
      openSource: false,
      modelVersion: version.number,
    },
    placeId: isIndoorTask(task) && task.spaceId ? 'home' : task.place,
    pose: calibrationPose(task, space),
    space: space ? {
      id: space.id,
      kind: space.kind,
      indoor: Boolean(space.indoor),
      polygon: space.polygon || null,
      center: space.center || null,
      elevation: spaceElevation(space),
    } : null,
    expiresAt: version.calibration.expiresAt,
  }
}

async function indoorCalibrationPlacement(root, spaces, task, pose) {
  if (!task.asset) fail(409, '室内模型缺少资产信息，请由审核员处理')
  const draft = structuredClone(task)
  const author = { id:null, login:'calibration-link', reviewer:true }
  const space = task.spaceId ? await spaces.lookup(task.spaceId, author) : null
  const pinnedPlacement = task.status === 'done' && task.pendingVersion && task.floorPlacement
  const updateSpace = space?.kind === 'floor' && !pinnedPlacement
  if (updateSpace) {
    await positionAsset(draft, {
      spaceId:task.spaceId,
      note:task.asset.note || '',
      point:[pose.point.target[0],pose.point.target[2]],
      yaw:pose.transform.yaw,
    }, spaces, author, await deskIndex(root))
  } else {
    draft.asset.point = [pose.point.target[0],pose.point.target[2]]
    draft.asset.yaw = pose.transform.yaw
    draft.asset.revision = (draft.asset.revision || 0) + 1
    draft.asset.state = '已标点'
  }
  return {
    placement: {
      spaceId:draft.spaceId ?? null,
      spacePath:draft.spacePath ?? null,
      spaceEdition:draft.spaceEdition ?? null,
      asset:structuredClone(draft.asset),
    },
    archivesLayout:updateSpace,
  }
}

function applyCalibrationPlacement(task, placement) {
  if (!placement) return
  task.asset = structuredClone(placement.asset)
  if (placement.spaceId == null) delete task.spaceId
  else task.spaceId = placement.spaceId
  if (placement.spacePath == null) delete task.spacePath
  else task.spacePath = placement.spacePath
  if (placement.spaceEdition == null) delete task.spaceEdition
  else task.spaceEdition = placement.spaceEdition
}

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

async function save(root, index, tasks, task, form, user, logger = console, operation = '',
  preferredCalibrationToken = '', staged = null) {
  const files = (form?.getAll('files') ?? []).filter(file => file instanceof File && file.name && file.size)
  if (files.length > 50) fail(400, '一次最多提交 50 个附件')
  const role = task.status === 'open' ? 'reference' : 'submission'
  const evolving = operation==='evolve'
  const submitting = evolving || (form && operation!=='media' && ['review','calibrate'].includes(task.status) && task.kind === '建模')
  const requiresCalibration = submitting && task.kind === '建模' && !task.templateBase && !task.templateCandidate
  // Saving the GLB can extend the history before its source attachment is saved.
  const modelVersion = (task.versions?.length || 0)+1
  let activeModel = null
  if (submitting) {
    const media = originals(form)
    if (media.length>50) fail(400,'一次最多提交 50 份现场影像')
    files.push(...media)
    const models = files.filter(file => /\.glb$/i.test(file.name))
    if (task.kind === '建模' && !models.length) fail(400, '建模成果需且仅能包含一个 GLB 文件')
    activeModel = models.at(-1)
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
  let calibrationToken
  try {
    for (const file of files) {
      const key = randomUUID()
      const path = join(dir, key)
      pending.push(path)
      const prepared = staged?.get(file)
      if (!prepared) fail(400, '上传内容已失效，请重新提交')
      await renameWithRetry(prepared.path, path)
      const redaction = prepared.redaction
      const media = redaction?.media ?? classifyMedia(file.name, file.type)
      const isModel = submitting && /\.glb$/i.test(file.name)
      const isActiveModel = isModel && file === activeModel
      const url = `/api/files/${task.id}/${key}`
      const entry = {
        name: file.name,
        type: file.type,
        size: redaction?.size ?? file.size,
        url,
        role,
        uploaderId: user.id,
        openSource: !media && isActiveModel && task.scope !== 'interior' && !task.templateCandidate,
      }
      if (submitting && (!isModel || isActiveModel)) entry.modelVersion=modelVersion
      if (operation==='media') entry.modelVersion=task.pendingVersion ||
        task.versions?.find(v=>v.url===task.modelUrl)?.number || 1
      if (media) {
        entry.media = media
        if (text(form,'mediaConsent',1)==='1') entry.refinementConsent = true
        entry.redacted = Boolean(redaction?.redacted)
        entry.redactedRegions = redaction?.redactedRegions ?? 0
        entry.redactionStatus = redaction?.redactionStatus ?? 'manual-required'
        if (redaction?.exifStripped) entry.exifStripped = true
        if (redaction?.audioStripped) entry.audioStripped = true
        if (redaction?.redactionNote) entry.redactionNote = redaction.redactionNote
      }
      task.files.push(entry)
      if (isActiveModel) {
        if (evolving) {
          const version = {url,changes:text(form,'changes',1000),createdAt:new Date().toISOString(),
            number:modelVersion,status:requiresCalibration?'calibrating':'review'}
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
      task.versions.push({number:modelVersion,url:task.modelUrl,status:requiresCalibration?'calibrating':'review',
        createdAt:new Date().toISOString()})
    }
    if (requiresCalibration) {
      calibrationToken = issueCalibration(task, spatialVersion(task), preferredCalibrationToken)
    }
    task.updatedAt = new Date().toISOString()
    await writeFile(temp, JSON.stringify(tasks, null, 2))
    await renameWithRetry(temp, index)
  } catch (error) {
    await Promise.allSettled(pending.map(path => rm(path, { force: true })))
    throw error
  }
  return { calibrationToken }
}

function owns(task, user) {
  return Boolean(user.id && (task.ownerId === user.id || (user.local && task.owner === user.login)))
}

function canAccessTask(task, user) {
  if ((task.templateBase || task.templateCandidate) && task.status!=='done') return user.reviewer || owns(task,user)
  return !isIndoorTask(task) || user.reviewer || owns(task, user) || Boolean(user.id && task.creatorId === user.id)
}

// Only a separately prepared, version-specific viewing copy may appear on the public map.
async function floorPreviews(root,tasks) {
  const files=new Set(await readdir(join(root,'floor-previews')).catch(error=>{
    if (error.code!=='ENOENT') throw error
    return []
  }))
  const previews=[]
  for (const t of tasks) {
    if (!t.floorPlacement || t.scope!=='interior' || t.status!=='done' || !t.privacyConfirmed ||
        !t.asset || !t.modelUrl || !floorShells.some(floor=>floor.id===t.spaceId)) continue
    const id=createHash('sha256').update(`${t.spaceId}:${t.asset.revision}:${t.modelUrl}`).digest('hex')
    if (!files.has(`${id}.glb`)) continue
    const {name,point,yaw,polygon,height,scale,version}=t.floorPlacement
    previews.push({task:t,view:{id,spaceId:t.spaceId,name,point,yaw,polygon,height,scale,version,
      modelUrl:`/api/floor-previews/${id}`}})
  }
  return previews
}

function canRead(task, file, user) {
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
    id: task.id, title: task.templateCandidate ? '待审核模板' : '室内任务',
    scope: task.templateCandidate ? 'exterior' : 'interior', openSource: false, mine: false,
    kind: task.kind, status: task.status, description: '', submission: '', files: [], modelUrl: null, point: null,
  }
  const { ownerId, creatorId, direct, receiptHash, uploadHash, grantHash, archivedLayouts, ...data } = task
  if (!user.reviewer) {
    delete data.floorHistory
    delete data.templateRelease
  }
  const indoor = isIndoorTask(task)
  data.scope = indoor ? 'interior' : 'exterior'
  data.openSource = !indoor
  data.mine = owns(task, user)
  data.files = task.files.filter(file => canRead(task, file, user)).map(({ uploaderId, ...file }) => file)
  const showSubmission = data.mine || user.reviewer
  if (task.modelUrl) data.modelVersion = task.versions?.find(v=>v.url===task.modelUrl)?.number || 1
  if (showSubmission && data.versions) {
    data.versions=data.versions.filter(v=>data.files.some(f=>f.url===v.url)).map(version=>({
      ...version,
      ...(version.calibration ? { calibration: publicCalibration(version.calibration) } : {}),
    }))
    const calibration=publicCalibration(spatialVersion(task)?.calibration)
    if (calibration) data.calibration = calibration
    else delete data.calibration
  }
  if (!showSubmission) {
    delete data.versions
    delete data.pendingVersion
    delete data.reviewNote
    data.submission = ''
    if (direct) data.description = ''
  }
  if ((!showSubmission && (task.status !== 'done' || indoor)) || !task.modelUrl) {
    data.modelUrl = null
    data.transform = null
  }
  return data
}

// A reviewer can release an already-submitted model as a reusable template.
// The public copy keeps the model and its versions only; the original indoor
// location and submission stay in templateRelease for reviewers.
function promoteTemplate(task, form, user) {
  if (!user.reviewer) fail(403, '需要审核员权限')
  if (task.kind !== '建模' || !task.modelUrl) fail(400, '只有已提交模型的建模任务可以转为模板')
  if (task.files.some(file => isMediaFile(file) || file.role === 'reference')) {
    fail(400, '含现场影像或参考附件的任务不能直接转为模板，请单独上传模板模型')
  }
  if (isIndoorTask(task) && !task.privacyConfirmed) fail(400, '室内来源任务须先确认隐私脱敏')
  if (text(form, 'reuseConsent') !== '1') fail(400, '请确认该模板可公开复用')
  const templateBase = text(form, 'templateBase', 32)
  const templateCategory = text(form, 'templateCategory', 32)
  if (templateBase) {
    if (!templateBases.has(templateBase)) fail(400, '基础模板无效')
  } else if (!templateCategories.has(templateCategory)) {
    fail(400, '请选择模板类别')
  }
  if (task.pendingVersion) {
    const pending = task.versions?.find(version => version.number === task.pendingVersion)
    if (!pending) fail(409, '待处理版本不存在，请刷新后重试')
    task.modelUrl = pending.url
    delete task.pendingVersion
  }
  const model = task.files.find(file => file.url === task.modelUrl && /\.glb$/i.test(file.name))
  if (!model) fail(400, '当前版本缺少可公开的 GLB 模型')
  task.versions ??= [{ number: 1, url: task.modelUrl, createdAt: task.createdAt, status: 'approved' }]
  for (const version of task.versions) {
    version.status = version.url === task.modelUrl ? 'approved' : 'superseded'
    delete version.calibration
  }
  const title = text(form, 'title', 180) || task.title
  const description = text(form, 'description', 4000) || task.description || ''
  if (!title) fail(400, '请填写模板名称')
  if (!description) fail(400, '请填写模板用途与来源')
  task.templateRelease = {
    scope: task.scope, place: task.place, spaceId: task.spaceId ?? null, spacePath: task.spacePath ?? null,
    spaceEdition: task.spaceEdition ?? null, assetId: task.asset?.id ?? null,
    point: task.point ?? null, transform: task.transform ?? null,
    description: task.description ?? '', submission: task.submission ?? '',
    promotedAt: new Date().toISOString(), promotedBy: user.login || null, reuseConsent: true,
  }
  for (const key of ['spaceId', 'spacePath', 'spaceEdition', 'point', 'transform', 'asset', 'floorPlacement',
    'floorHistory', 'archivedLayouts', 'sourceEdit', 'claimId', 'claimName', 'submission', 'receiptHash',
    'grantHash', 'uploadHash']) delete task[key]
  Object.assign(task, {
    title, description, scope: 'exterior', place: 'home', status: 'done',
    privacyConfirmed: true, openSource: true, templateReuseConsent: true,
    updatedAt: new Date().toISOString(),
  })
  if (templateBase) {
    task.templateBase = templateBase
    delete task.templateCandidate
    delete task.templateCategory
  } else {
    task.templateCandidate = true
    task.templateCategory = templateCategory
    delete task.templateBase
  }
  model.openSource = true
}

function transition(task, action, form, user) {
  const [from, defaultTo] = actions[action]
  const to = action === 'submit' && task.kind === '建模' && !task.templateBase && !task.templateCandidate
    ? 'calibrate' : defaultTo
  if (['approve', 'return', 'withdraw'].includes(action) && !user.reviewer) fail(403, '需要审核员权限')
  if (['place', 'release'].includes(action) && !owns(task, user) && !user.reviewer) fail(403, '需要认领人或审核员权限')
  if (action === 'submit' && !owns(task, user)) fail(403, '仅认领人可以提交成果')
  const allowedStatus = task.status === from ||
    (action === 'release' && task.status === 'calibrate') ||
    (action === 'return' && task.status === 'calibrate')
  if (!allowedStatus) fail(409, '任务状态已变化，请刷新后重试')
  if (task.pendingVersion) fail(409,'请先审核或退回待审版本')
  if (action === 'approve' && task.templateCandidate && task.templateReuseConsent !== true) {
    fail(409, '模板候选缺少投稿时的公开复用授权')
  }
  if ((task.templateBase || task.templateCandidate) && ['place','release'].includes(action)) {
    fail(400,'模板独立审核，无需放置或释放')
  }
  if ((task.templateBase || task.templateCandidate) && action==='submit') {
    checkModelFiles(form)
    if (text(form,'reuseConsent')!=='1') fail(400,'请确认可公开复用')
    if (task.templateCandidate && form.getAll('originals').some(file => file instanceof File && file.size)) {
      fail(400, '模板不能附带现场原片')
    }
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
  } else if (action === 'approve' && task.kind === '建模' && !task.templateBase && !task.templateCandidate &&
      !isIndoorTask(task) && (!task.modelUrl || !task.point || !task.transform)) {
    fail(400, '请先放置模型并保存位置')
  }
  if (action === 'approve' && task.kind === '建模' && !task.templateBase && !task.templateCandidate) {
    const calibration = spatialVersion(task)?.calibration
    if (calibration && calibration.status !== 'confirmed') fail(409, '模型尚未完成校准，不能通过审核')
  }
  const version = task.versions?.find(v=>v.url===task.modelUrl)
  if (version && ['approve','return','withdraw'].includes(action)) {
    if ((version.changes || form.has('baseModel')) && text(form,'baseModel')!==task.modelUrl) fail(409,'模型版本已变化，请刷新后重新核对')
    version.status = {approve:'approved',return:'returned',withdraw:'review'}[action]
  }
  if (action === 'return') {
    const reason = reviewReason(form)
    if (reason) task.reviewNote = reason
    else delete task.reviewNote
  } else if (action === 'submit' || action === 'approve') {
    delete task.reviewNote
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
    if ((task.templateBase || task.templateCandidate) && text(form,'reuseConsent')!=='1') {
      fail(400,'请确认可公开复用')
    }
    if (task.templateCandidate &&
        form.getAll('originals').some(file => file instanceof File && file.size)) {
      fail(400, '模板不能附带现场原片')
    }
    checkModelFiles(form)
    return
  }
  if (!user.reviewer) fail(403,'需要审核员权限')
  const version=task.versions.find(v=>v.number===task.pendingVersion)
  if (!version || task.status!=='done' || text(form,'candidate')!==version.url) fail(409,'待审版本已变化')
  if (version.calibration && version.calibration.status !== 'confirmed') fail(409,'新版模型尚未完成校准')
  if (action==='accept-version') {
    task.versions.find(v=>v.url===task.modelUrl).status='superseded'
    const pose = version.calibration?.pose
    if (pose) {
      task.point = structuredClone(pose.point)
      task.transform = structuredClone(pose.transform)
      applyCalibrationPlacement(task,pose.placement)
    }
    task.modelUrl=version.url
    version.status='approved'
    delete version.reviewNote
  } else {
    version.status='returned'
    const reason = reviewReason(form)
    if (reason) version.reviewNote = reason
    else delete version.reviewNote
  }
  delete task.pendingVersion
}

export function createApi(root, auth = null, logger = console, mode = 'local') {
  const runtimeMode = ['community','public'].includes(mode) ? mode : 'local'
  const loginMessage = runtimeMode === 'public' ? '请先登录 GitHub' : '请先登录'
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
  async function resumeSubmission(tasks, identity, user) {
    const previous = previousSubmission(tasks,identity)
    if (!previous) return null
    const task = tasks.find(item => item.uploadHash === identity.uploadHash)
    const currentVersion = task && spatialVersion(task)
    if (currentVersion?.status === 'calibrating' && currentVersion.calibration?.status !== 'confirmed') {
      const token = issueCalibration(task,currentVersion,identity.calibrationToken)
      await save(root,index,tasks,task,null,user,logger)
      return {...previous,calibrationPath:`/#calibrate/${token}`}
    }
    return previous
  }
  let writes = Promise.resolve()
  function serialize(write) {
    const operation = writes.then(write)
    writes = operation.catch(() => {})
    return operation
  }
  function visibleTasks(tasks, user) {
    return tasks.filter(task =>
      (!task.spaceId && !task.templateBase && !task.templateCandidate) || canAccessTask(task,user))
  }
  async function presentTasks(tasks, user) {
    const rows = visibleTasks(tasks,user).map(task => present(task,user))
    if (rows.some(task => task.asset)) {
      const catalogue = (await spaces.list(user)).spaces
      for (const row of rows) suggestLocation(row,catalogue)
    }
    return rows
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
      if (req.method === 'POST' && path === '/api/calibration/open') {
        const { token } = await readSpaceBody(req)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const { task, version } = findCalibration(tasks, token)
          let space = null
          if (task.spaceId) {
            space = await spaces.lookup(task.spaceId, { reviewer: true }).catch(error => {
              if (error.status === 404) return null
              throw error
            })
          }
          return calibrationDetails(task, version, space)
        })
        return json(res, result)
      }
      if (req.method === 'POST' && path === '/api/calibration/model') {
        const { token } = await readSpaceBody(req)
        const file = await serialize(async () => {
          const tasks = await loadTasks(index)
          const { task, version } = findCalibration(tasks, token)
          const entry = task.files.find(item => item.url === version.url)
          if (!entry) fail(404, '校准模型不存在')
          return join(root, 'files', task.id, entry.url.split('/').at(-1))
        })
        let meta
        try { meta = await stat(file) }
        catch (error) { if (error.code === 'ENOENT') fail(404,'校准模型不存在'); throw error }
        if (!meta.isFile()) fail(404,'校准模型不存在')
        res.setHeader('Content-Type', 'model/gltf-binary')
        res.setHeader('Content-Length',meta.size)
        res.setHeader('Content-Disposition', 'inline; filename="calibration.glb"')
        return await pipeline(createReadStream(file), res)
      }
      if (req.method === 'POST' && path === '/api/calibration/confirm') {
        const body = await readSpaceBody(req)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const { task, version } = findCalibration(tasks, body.token)
          const pose = validateCalibrationPose(body)
          const pending = task.status === 'done' && Boolean(task.pendingVersion)
          const calibrated = isIndoorTask(task)
            ? await indoorCalibrationPlacement(root,spaces,task,pose)
            : { placement:null, archivesLayout:false }
          if (!pending) {
            if (calibrated.archivesLayout) archiveLayout(task)
            applyCalibrationPlacement(task,calibrated.placement)
            task.point = pose.point
            task.transform = pose.transform
          }
          version.calibration = {
            status: 'confirmed',
            pose:{ ...pose, placement:calibrated.placement },
            confirmedAt: new Date().toISOString(),
            confirmedBy: user.id || 'capability',
          }
          if (version.status === 'calibrating') version.status = 'review'
          if (task.status === 'calibrate') task.status = 'review'
          await save(root, index, tasks, task, null, user, logger)
          return { id: task.id, status: task.status, version: version.number, modelVersion: version.number }
        })
        return json(res, result)
      }
      const layout=path.match(/^\/api\/floor-layout\/([\w-]+)$/)
      const publicLayout=path.match(/^\/api\/floor-layout\/([\w-]+)\/public$/)
      if (publicLayout && req.method==='POST') {
        if (!user.account) fail(403,'请登录后保存布局')
        const body=await readSpaceBody(req)
        const result=await serialize(async()=>{
          const floor=await spaces.lookup(publicLayout[1],user)
          const tasks=await loadTasks(index)
          const published=(await floorPreviews(root,tasks)).filter(p=>p.view.spaceId===floor.id)
          if (!published.length || !Array.isArray(body?.models)) fail(409,'公开布局已变化，请刷新')
          const models=body.models.map(m=>{
            const row=published.find(p=>p.view.id===m?.id)
            if (!row || (row.view.version ?? null)!==m.version) fail(409,'模型或位置已变化，请刷新')
            return {id:row.task.id,modelUrl:row.task.modelUrl,revision:row.task.asset.revision,
              version:m.version,point:m.point,yaw:m.yaw,scale:m.scale,height:m.height}
          })
          const rows=updateLayout(published.map(p=>p.task),floor,{edition:body.edition,models},randomUUID(),user.login)
          await save(root,index,tasks,rows[0],null,user,logger)
          return {ok:true,placements:published.map(({task,view})=>({id:view.id,...task.floorPlacement}))}
        })
        return json(res,result)
      }
      if (layout && req.method==='POST') {
        if (!user.reviewer) fail(403,'仅审核员可保存楼层布局')
        const body=await readSpaceBody(req)
        const result=await serialize(async()=>{
          const floor=await spaces.lookup(layout[1],user)
          const tasks=await loadTasks(index)
          const rows=updateLayout(tasks,floor,body,randomUUID(),user.login)
          // All fragments share the existing atomic task index write.
          await save(root,index,tasks,rows[0],null,user,logger)
          return rows.map(t=>present(t,user))
        })
        return json(res,result)
      }
      if (path === '/api/desk-designs') {
        if (req.method==='GET') return json(res,await deskDesigns(root,user))
        if (req.method==='POST') {
          const body = await readSpaceBody(req)
          return json(res,await serialize(()=>deskDesigns(root,user,body)))
        }
        fail(405,'无效请求')
      }
      if (req.method === 'GET' && path === '/api/claims') {
        const query = new URL(req.url, 'http://localhost').searchParams
        const all = query.get('all') === '1' && user.reviewer
        const spaceId = all ? null : (query.has('spaceId') ? query.get('spaceId') : null)
        const rows = await claims.list(spaceId,user,all)
        const linked = new Map()
        for (const task of await loadTasks(index)) {
          if (task.claimId && !linked.has(task.claimId)) linked.set(task.claimId,task)
        }
        const enriched = rows.map(claim => {
          const task = linked.get(claim.id)
          return {
            ...claim,
            taskId:task?.id == null ? null : String(task.id),
            taskStatus:typeof task?.status === 'string' ? task.status : null,
          }
        })
        return json(res, {claims:enriched, reviewer:user.reviewer})
      }
      const authorize = path.match(/^\/api\/claims\/([\w-]+)\/authorize$/)
      if (req.method==='POST' && authorize) {
        if (!user.id) fail(401,loginMessage)
        res.setHeader('Cache-Control','no-store')
        return json(res,{token:await serialize(()=>claims.authorize(authorize[1],user))})
      }
      const release = path.match(/^\/api\/claims\/([\w-]+)\/release$/)
      if (req.method === 'POST' && (path === '/api/claims' || release)) {
        if (!user.id) fail(401, loginMessage)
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
        const staged = await stageUploadFiles(root,action==='draft' ? formFiles(form) : [],logger,{web:true})
        try {
          const result = await serialize(async()=>{
            if (!(await galleryIds()).has(id)) fail(404,'示例不存在或已撤回')
            return gallery.update(id,action,form,staged)
          })
          return json(res,{row:result})
        } finally {
          await staged.cleanup()
        }
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (path === '/api/health') {
          return json(res, { ok:true, mode:runtimeMode, version:'0.1.0', uptime:Math.round(process.uptime()) })
        }
        if (path==='/api/example-media') return json(res,{reviewer:user.reviewer,rows:await gallery.list(user.reviewer,await galleryIds())})
        if (mediaPath) {
          if (!(await galleryIds()).has(mediaPath[1])) fail(404,'示例不存在')
          return await gallery.stream(mediaPath[1],mediaPath[2],user.reviewer,req,res)
        }
        if (path === '/api/me') return json(res, { login: user.login, local: user.local, reviewer: user.reviewer,
          guest: user.guest, accounts: user.accounts, account: user.account })
        if (path === '/api/templates') {
          const rows = await loadTasks(index)
          const community = rows.filter(task => task.status === 'done' && !isIndoorTask(task) &&
            task.kind === '建模' && (task.templateCandidate || task.templateBase) && task.modelUrl &&
            task.files.some(file => file.url === task.modelUrl)).map(task => ({
              id:task.id,
              title:task.title,
              category:task.templateCategory || templateBaseCategories[task.templateBase] || '其他',
              description:task.description || task.submission || '',
              scope:'exterior',
              builtin:false,
              downloadUrl:task.modelUrl,
              previewUrl:task.modelUrl,
              modelUrl:task.modelUrl,
              source:'community',
              updatedAt:task.updatedAt || task.createdAt || null,
            }))
          return json(res,{ templates:[...builtinTemplates.map(template => ({...template})),...community] })
        }
        if (path === '/api/template-context') {
          const requested = new URL(req.url, 'http://localhost').searchParams.get('spaceId') || ''
          const catalogue = await spaces.list({})
          const byId = new Map(catalogue.spaces.map(space => [space.id, space]))
          const target = requested ? byId.get(requested) : null
          if (requested && !target) fail(404, '空间不存在')
          const lineage = new Set()
          for (let space = target; space; space = byId.get(space.parentId)) lineage.add(space.id)
          const spacePath = []
          for (let space = target; space; space = byId.get(space.parentId)) spacePath.unshift(space.name)
          const rows = await loadTasks(index)
          const publicModel = task => task.status === 'done' && !isIndoorTask(task) &&
            task.kind === '建模' && task.modelUrl && task.files.some(file => file.url === task.modelUrl)
          const shape = task => ({
            id: task.id,
            title: task.title,
            scope: 'exterior',
            spaceId: task.spaceId || null,
            modelUrl: task.modelUrl,
            modelVersion: task.modelVersion ||
              task.versions?.find(version => version.url === task.modelUrl)?.number || 1,
            nickname: task.nickname || null,
            templateBase: task.templateBase || null,
            templateCandidate: Boolean(task.templateCandidate),
            templateCategory: task.templateCategory || null,
          })
          return json(res, {
            space: target ? { id: target.id, name: target.name, kind: target.kind,
              path: spacePath.join(' / ') } : null,
            builtins: [
              { id: 'asset-v1', title: '通用 Blender 工具包', url: '/templates/asset-v1.zip' },
              { id: 'desk-single', title: '单工位', url: '/templates/desk-single.zip' },
              { id: 'desk-row3', title: '三联排工位', url: '/templates/desk-row3.zip' },
              { id: 'c3-dorm-v1', title: 'C3 脱敏参考户型', url: '/templates/c3-dorm-v1.zip' },
            ],
            templates: rows.filter(task => (task.templateBase || task.templateCandidate) && publicModel(task)).map(shape),
            assets: rows.filter(task => !task.templateBase && !task.templateCandidate &&
              publicModel(task) && lineage.has(task.spaceId)).map(shape),
          })
        }
        if (path === '/api/spaces') {
          const catalogue=await spaces.list(user)
          const previews=await floorPreviews(root,await loadTasks(index))
          if (previews.length) {
            const versions = await Promise.all(previews.map(async ({view})=>{
              try {
                const file=await stat(join(root,'floor-previews',`${view.id}.glb`))
                return [view.modelUrl,`${Math.round(file.mtimeMs)}-${file.size}`]
              } catch (error) {
                if (error.code === 'ENOENT') return null
                throw error
              }
            }))
            catalogue.previewVersions=Object.fromEntries(versions.filter(Boolean))
          }
          if (user.reviewer) {
            catalogue.layoutCopies=Object.fromEntries(previews
              .map(({task,view})=>[task.modelUrl,view.modelUrl]))
          } else {
            // Guest contributors already have their own task rows. Render the reviewed
            // geometry for those rows without adding a second public pin.
            if (!user.account) {
              const copies=previews.filter(({task})=>canAccessTask(task,user))
              if (copies.length) catalogue.layoutCopies=Object.fromEntries(
                copies.map(({task,view})=>[task.modelUrl,view.modelUrl]))
            }
            catalogue.previews=previews.filter(({task})=>user.account || !canAccessTask(task,user)).map(({view,task})=>
              user.account && canAccessTask(task,user) ? {...view,ownTask:task.id} : view)
          }
          return json(res,catalogue)
        }
        const image = path.match(/^\/api\/spaces\/([\w-]+)\/images\/([\w-]+)$/)
        if (image) {
          const file = await spaces.attachment(image[1],image[2],user)
          let meta
          try { meta = await stat(file.path) }
          catch (error) { if (error.code === 'ENOENT') fail(404,'附件不存在'); throw error }
          if (!meta.isFile()) fail(404,'附件不存在')
          res.setHeader('X-Content-Type-Options','nosniff')
          res.setHeader('Content-Type','application/octet-stream')
          res.setHeader('Content-Length',meta.size)
          res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
          if (req.method === 'HEAD') return res.end()
          return pipeline(createReadStream(file.path), res)
        }
        const tasks = await loadTasks(index)
        const preview=path.match(/^\/api\/floor-previews\/([a-f0-9]{64})$/)
        if (preview) {
          const available=await floorPreviews(root,tasks)
          if (!available.some(({view})=>view.id===preview[1])) fail(404,'预览不存在')
          const file=join(root,'floor-previews',`${preview[1]}.glb`)
          let meta
          try { meta = await stat(file) }
          catch (error) { if (error.code === 'ENOENT') fail(404,'预览不存在'); throw error }
          if (!meta.isFile()) fail(404,'预览不存在')
          const compressed=/(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding'] || '')
          res.setHeader('Content-Type','model/gltf-binary')
          res.setHeader('X-Content-Type-Options','nosniff')
          res.setHeader('Cache-Control','public, max-age=31536000, immutable')
          res.setHeader('Vary','Accept-Encoding')
          if (compressed) {
            res.setHeader('Content-Encoding','gzip')
          } else {
            res.setHeader('Content-Length',meta.size)
          }
          if (req.method === 'HEAD') return res.end()
          const stream=createReadStream(file)
          if (compressed) return await pipeline(stream,createGzip({level:3}),res)
          return await pipeline(stream,res)
        }
        if (path === '/api/tasks') {
          return json(res,await presentTasks(tasks,user))
        }
        const singleTask = path.match(/^\/api\/tasks\/([\w-]+)$/)
        if (singleTask) {
          const task = visibleTasks(tasks,user).find(item => item.id === singleTask[1])
          if (!task) fail(404,'任务不存在')
          const [row] = await presentTasks([task],user)
          return json(res,row)
        }
        const download = path.match(/^\/api\/files\/([\w-]+)\/([\w-]+)$/)
        if (!download) fail(404, '接口不存在')
        const [, id, key] = download
        const task = tasks.find(task => task.id === id)
        const file = task?.files.find(item => item.url === path)
        if (!file || !canRead(task, file, user)) fail(404, '附件不存在')
        const filePath = join(root, 'files', id, key)
        let meta
        try { meta = await stat(filePath) }
        catch (error) { if (error.code === 'ENOENT') fail(404,'附件不存在'); throw error }
        if (!meta.isFile()) fail(404,'附件不存在')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Content-Type', file.url === task.modelUrl ? 'model/gltf-binary' : 'application/octet-stream')
        res.setHeader('Content-Length', meta.size)
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
        if (req.method === 'HEAD') return res.end()
        return await pipeline(createReadStream(filePath), res)
      }
      const review = path.match(/^\/api\/spaces\/([\w-]+)\/(accept|return|resolve|reopen|restore)$/)
      if (req.method === 'POST' && (path === '/api/spaces' || review)) {
        if (!user.id) fail(401, loginMessage)
        const form = !review && /^multipart\/form-data;/i.test(req.headers['content-type'] || '') ?
          await readForm(req,48*1024**2) : null
        const body = form ? parseField(form,'report') : await readSpaceBody(req)
        const images = form?.getAll('images') || []
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400,'请提交有效的空间记录')
        if (images.length>8 || images.some(f=>!(f instanceof File) || !f.size || !/\.(jpe?g|png|webp)$/i.test(f.name))) {
          fail(400,'最多提交 8 张 JPG、PNG 或 WebP 照片')
        }
        const staged = await stageUploadFiles(root,images,logger)
        try {
          const result = await serialize(() => spaces.write(review?.[1], review?.[2], body, user, images, staged))
          return json(res, result, review ? 200 : 201)
        } finally {
          await staged.cleanup()
        }
      }
      if (req.method === 'POST' && path === '/api/submission-status') {
        if (!user.id) fail(401, loginMessage)
        const {key,version} = await readSpaceBody(req)
        const identity = uploadIdentity(key,version)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          return await resumeSubmission(tasks,identity,user) ?? uploads.progress(identity)
        })
        return json(res,result)
      }
      if (req.method === 'POST' &&
          ['/api/c3-submissions','/api/asset-submissions','/api/template-candidates'].includes(path)) {
        if (!user.id) fail(401, loginMessage)
        const route = path === '/api/template-candidates' ? 'template'
          : path === '/api/asset-submissions' ? 'asset' : 'c3'
        const generic = route === 'asset'
        const chunk = req.headers['x-upload-key'] !== undefined ? await readChunk(req) : null
        let submission
        if (chunk) {
          const upload = await serialize(async () => {
            const tasks = await loadTasks(index)
            const previous = await resumeSubmission(tasks,chunk.identity,user)
            if (previous) return { response:previous }
            const stream = uploads.append(chunk,route)
            return stream ? { stream } : { response:uploads.progress(chunk.identity) }
          })
          if (upload.response) return json(res,upload.response,upload.response.id ? 201 : 202)
          submission = await kitSubmission(upload.stream,route)
          if (submission.version !== chunk.identity.version) fail(409,'版本与分块不匹配')
        } else {
          submission = await kitSubmission(req,route)
        }
        const staged = await stageUploadFiles(root,formFiles(submission.form),logger)
        let result
        try {
          result = await serialize(async () => {
            const tasks = await loadTasks(index)
            if (chunk) {
              const previous = await resumeSubmission(tasks,chunk.identity,user)
              if (previous) return previous
            }
          const { version, form, meta, grant, template } = submission
          const sourceTemplate = template ? 'template-candidate-v1' : generic ? 'asset-v1' : 'c3-dorm-v1'
          if (tasks.some(t => t.sourceTemplateId === sourceTemplate && t.sourceVersion === version)) {
            fail(409,'该版本已有投稿，请使用原上传记录查询回执或联系审核员')
          }
          const claim = grant && await claims.redeem(grant.id,grant.token,tasks)
          const author = claim ? {id:claim.ownerId,login:claim.nickname} : user
          const task = createTask(form,author)
          if (!template) await registerAsset(root, spaces, tasks, task, meta, user)
          if (claim) {
            task.claimId = claim.id
            task.claimName = claim.name
            task.nickname = claim.nickname
            task.grantHash = claim.grantHash
          }
          if (generic) {
            task.title = `${task.asset.kind} · ${task.asset.id}`
            task.description = 'Codex 建模投稿。审核 Blender 工程时请禁用自动运行脚本。'
          }
          task.sourceTemplateId = sourceTemplate
          task.sourceVersion = version
          if (chunk) task.uploadHash = chunk.identity.uploadHash
          const binding = chunk?.identity.binding ?? randomBytes(32).toString('hex')
          if (!claim) task.receiptHash = receiptHash(binding)
          tasks.unshift(task)
          const saved = await save(root, index, tasks, task, form, author, logger, '',
            chunk?.identity.calibrationToken, staged)
          return { id:task.id, status:task.status, version, ...(task.asset ? {assetId:task.asset.id} : {}),
            ...(template ? {templateCandidate:true} : {}),
            mediaCount:form.getAll('originals').length, ...(claim ? {bound:true} : {binding}),
            ...(saved?.calibrationToken ? {calibrationPath:`/#calibrate/${saved.calibrationToken}`} : {}) }
          })
        } finally {
          await staged.cleanup()
        }
        return json(res, result, result.id ? 201 : 202)
      }
      const calibrationLink = path.match(/^\/api\/tasks\/([\w-]+)\/calibration-link$/)
      if (req.method === 'POST' && calibrationLink) {
        if (!user.id) fail(401, loginMessage)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const task = tasks.find(item => item.id === calibrationLink[1])
          if (!task || !(owns(task,user) || user.reviewer)) fail(404, '模型不存在')
          const version = spatialVersion(task)
          if (!version || version.calibration?.status === 'confirmed' ||
              !['calibrate','calibrating'].includes(version.status)) {
            fail(409, '当前模型不需要校准')
          }
          const token = issueCalibration(task,version)
          await save(root,index,tasks,task,null,user,logger)
          return { calibrationPath:`/#calibrate/${token}` }
        })
        return json(res,result)
      }
      const assetRoute = path.match(/^\/api\/tasks\/([\w-]+)\/(position|bind)$/)
      if (req.method==='POST' && assetRoute) {
        if (!user.id) fail(401,loginMessage)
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
            for (const file of task.files) file.uploaderId = user.id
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
      const match = path.match(/^\/api\/tasks\/([\w-]+)\/(claim|release|place|submit|approve|return|withdraw|media|evolve|accept-version|return-version|merge-floor|promote-template)$/)
      if (req.method !== 'POST' || (!match && path !== '/api/tasks')) fail(404, '接口不存在')
      if (!user.id) fail(401, loginMessage)
      const [, id, action] = match || []
      const updating = ['media','evolve','accept-version','return-version'].includes(action)
      const form = await readActionForm(req,action)
      const uploading = !action || ['submit','media','evolve'].includes(action)
      const staged = await stageUploadFiles(root,uploading ? formFiles(form) : [],logger)
      try {
        // Serialize only the read-modify-write, final moves and atomic JSON commit.
        const operation = serialize(async () => {
          const tasks = await loadTasks(index)
          const spaceId = !action && text(form, 'spaceId', 128)
          const space = spaceId ? await spaces.lookup(spaceId, user) : null
          const task = action ? tasks.find(item => item.id === id) : createTask(form, user, space)
          if (!task || !canAccessTask(task, user)) fail(404, '任务不存在')
          if (updating) modelUpdate(task,action,form,user)
          else if (action) {
            if (action === 'promote-template') promoteTemplate(task, form, user)
            else if (action === 'approve' && task.sourceEdit &&
                tasks.some(item => item.id !== task.id && item.sourceEdit && item.status === 'done' &&
                  item.spaceId === task.spaceId)) {
              fail(409, '该空间已有生效的源模型修订，请先恢复原源模型')
            } else if (action==='merge-floor') {
              transition(task,'approve',form,user)
              task.floorPlacement = await floorPlacement(task,parseField(form,'layout'),spaces,user)
            } else {
              if (action==='submit' && task.kind==='建模' && isIndoorTask(task) &&
                  !task.direct && !task.asset) {
                await registerAsset(root,spaces,tasks,task,{
                  kind:text(form,'assetKind',12) || '其他', reference:text(form,'reference',32),
                  spaceId:task.spaceId || '', note:text(form,'locationNote',300),
                },user)
              }
              transition(task, action, form, user)
              if (action==='withdraw') archiveLayout(task)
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
          const saved = await save(root, index, tasks, task, uploading ? form : null, user, logger,
            action || '', '', staged)
          const result = present(task, user)
          if (saved?.calibrationToken) result.calibrationPath = `/#calibrate/${saved.calibrationToken}`
          return result
        })
        return json(res, await operation, action ? 200 : 201)
      } finally {
        await staged.cleanup()
      }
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
