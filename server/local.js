import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { brotliCompress as brotliCb, constants as zlibConstants, createGzip, gzip as gzipCb } from 'node:zlib'
import { promisify } from 'node:util'
import { archiveLayout, deskIndex, floorPlacement, newAsset, positionAsset, suggestLocation, updateLayout } from './assets.js'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createReadStream } from 'node:fs'
import { localUser } from './auth.js'
import { classifyMedia } from './media.js'
import { validateGLB } from './model.js'
import { parseByteRange } from './static.js'
import { createSpaceStore, readSpaceBody } from './spaces.js'
import { floorShells } from './space-seed.js'
import { deskDesigns } from './desk-designs.js'
import { printTransfer } from './print-transfer.js'
import { createClaimStore } from './claims.js'
import { createSceneBaseCache } from './scene-base-cache.js'
import { exampleMedia } from './example-media.js'
import { createChunkStore, previousSubmission, readChunk, uploadIdentity } from './submission-chunks.js'
import { renameWithRetry, stageUploadFiles } from './storage-layout.js'
import { COORDINATE_SPACES, normalizeSpatialTransform, parseAssetPlacement, parseAssetPlacementWithReason, parseGroundEvidence, parseSpatialTransform } from '../src/spatial-transform.js'
import {
  parseInteractionSchemaWithReason,
  parseQaReportWithReason,
  parseReviewCamerasWithReason,
  parseScenePatchWithReason,
} from '../src/scene-patch.js'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'

const limit = 256 * 1024 * 1024
const calibrationLifetime = 48 * 60 * 60 * 1000
const templateBases = new Set(['desk-single','desk-row3','c3-dorm-v1','meeting-c8'])
const templateCategories = new Set(['家具','工位','建筑','设施','通用部件','其他'])
const templateBaseCategories = { 'desk-single':'工位', 'desk-row3':'工位', 'c3-dorm-v1':'建筑', 'meeting-c8':'建筑' }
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
  { id:'meeting-c8', title:'C8 四楼会议室', category:'建筑',
    description:'由 C8 四楼会议室拆出的独立会议室模板，含会议长桌、座椅、壁挂屏与四面墙体',
    scope:'exterior', builtin:true, downloadUrl:'/templates/meeting-c8.zip',
    previewUrl:'/templates/meeting-c8.glb', modelUrl:'/templates/meeting-c8.glb', source:'builtin', updatedAt:null },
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

const brotliCompress = promisify(brotliCb)
const gzipAsync = promisify(gzipCb)
const JSON_COMPRESS_MIN_BYTES = 1024

function etagMatches(header, etag) {
  if (typeof header !== 'string' || !header) return false
  const trimmed = header.trim()
  if (trimmed === '*') return true
  const bare = value => value.trim().replace(/^W\//, '')
  return trimmed.split(',').some(part => bare(part) === bare(etag))
}

const GLB_CACHE_MAX_BYTES = 32 * 1024 * 1024
const GLB_COMPRESS_MAX_BYTES = 64 * 1024 * 1024
const glbCompressed = new Map()
const glbInflight = new Map()
let compressionCacheBytes = 0

function glbCacheGet(key) {
  const buf = glbCompressed.get(key)
  if (!buf) return null
  glbCompressed.delete(key)
  glbCompressed.set(key, buf)
  return buf
}

function glbCacheSet(key, buf) {
  if (buf.length > GLB_CACHE_MAX_BYTES) return
  if (glbCompressed.has(key)) {
    compressionCacheBytes -= glbCompressed.get(key).length
    glbCompressed.delete(key)
  }
  while (compressionCacheBytes + buf.length > GLB_CACHE_MAX_BYTES && glbCompressed.size) {
    const oldest = glbCompressed.keys().next().value
    compressionCacheBytes -= glbCompressed.get(oldest).length
    glbCompressed.delete(oldest)
  }
  glbCompressed.set(key, buf)
  compressionCacheBytes += buf.length
}

// Empty buffer = "compression does not help"; remembered so we do not retry per request.
async function compressedGlb(filePath, meta, encoding) {
  const key = `${filePath}:${meta.size}:${Math.floor(meta.mtimeMs)}:${encoding}`
  const hit = glbCacheGet(key)
  if (hit) return hit.length ? hit : null
  if (glbInflight.has(key)) return glbInflight.get(key)
  const task = (async () => {
    const raw = await readFile(filePath)
    const packed = encoding === 'br'
      ? await brotliCompress(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
      : await gzipAsync(raw, { level: 4 })
    if (packed.length < raw.length) {
      glbCacheSet(key, packed)
      return packed
    }
    glbCacheSet(key, Buffer.alloc(0))
    return null
  })().finally(() => glbInflight.delete(key))
  glbInflight.set(key, task)
  return task
}

const weakEtag = meta => `W/"${meta.size.toString(16)}-${Math.floor(meta.mtimeMs).toString(16)}"`

// Shared by community files and extracted scene bases: ETag/304, byte ranges for GLB,
// and br/gzip negotiation through the bounded LRU above.
async function sendBinary(req, res, { filePath, meta, type, disposition, cacheControl, glb = false }) {
  const etag = weakEtag(meta)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', cacheControl)
  res.setHeader('ETag', etag)
  if (glb) {
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Vary', 'Accept-Encoding')
  }
  if (etagMatches(req.headers['if-none-match'], etag)) return res.writeHead(304).end()
  res.setHeader('Content-Type', type)
  res.setHeader('Content-Disposition', disposition)
  const head = req.method === 'HEAD'
  if (glb && req.headers.range && !req.headers['if-range']) {
    const range = parseByteRange(req.headers.range, meta.size)
    if (range === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${meta.size}`)
      res.setHeader('Content-Length', 0)
      return res.writeHead(416).end()
    }
    if (range) {
      res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${meta.size}`)
      res.setHeader('Content-Length', range.end - range.start + 1)
      res.writeHead(206)
      if (head) return res.end()
      return await pipeline(createReadStream(filePath, { start: range.start, end: range.end }), res)
    }
  }
  const encoding = glb && meta.size >= JSON_COMPRESS_MIN_BYTES && meta.size <= GLB_COMPRESS_MAX_BYTES
    ? negotiateJsonEncoding(req.headers['accept-encoding']) : null
  if (encoding) {
    const packed = await compressedGlb(filePath, meta, encoding)
    if (packed) {
      res.setHeader('Content-Encoding', encoding)
      res.setHeader('Content-Length', packed.length)
      res.writeHead(200)
      return res.end(head ? undefined : packed)
    }
  }
  res.setHeader('Content-Length', meta.size)
  res.writeHead(200)
  if (head) return res.end()
  return await pipeline(createReadStream(filePath), res)
}

function negotiateJsonEncoding(acceptEncoding = '') {
  if (/\bbr\b/i.test(acceptEncoding)) return 'br'
  if (/\bgzip\b/i.test(acceptEncoding)) return 'gzip'
  return null
}

function json(res, data, status = 200) {
  const req = res.req
  const isHead = req?.method === 'HEAD'
  const body = Buffer.from(JSON.stringify(data), 'utf8')
  const headers = { 'Content-Type': 'application/json; charset=utf-8' }
  const validatable = (req?.method === 'GET' || isHead) && status === 200 && body.length >= 256 &&
    !/^\/api\/(?:me|account|print-transfer|calibration)(?:\/|$)/.test((req.url || '').split('?')[0])
  if (validatable) {
    // Conditional GET: body-derived weak validator, never reused across different bodies.
    const etag = `W/"${createHash('sha1').update(body).digest('base64url')}"`
    headers.ETag = etag
    if (res.getHeader('Cache-Control') === 'no-store') headers['Cache-Control'] = 'private, no-cache'
    if (etagMatches(req.headers['if-none-match'], etag)) {
      const notModified = { ETag: etag, 'Cache-Control': headers['Cache-Control'] || res.getHeader('Cache-Control') }
      if (body.length >= JSON_COMPRESS_MIN_BYTES) notModified.Vary = 'Accept-Encoding'
      res.writeHead(304, notModified)
      return res.end()
    }
  }
  if (body.length < JSON_COMPRESS_MIN_BYTES) {
    headers['Content-Length'] = body.length
    res.writeHead(status, headers)
    return res.end(isHead ? undefined : body)
  }
  headers.Vary = 'Accept-Encoding'
  const enc = negotiateJsonEncoding(req?.headers?.['accept-encoding'])
  if (!enc) {
    headers['Content-Length'] = body.length
    res.writeHead(status, headers)
    return res.end(isHead ? undefined : body)
  }
  const compress = enc === 'br'
    ? brotliCompress(body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } })
    : gzipAsync(body, { level: 6 })
  return compress.then(packed => {
    if (packed.length < body.length) {
      headers['Content-Encoding'] = enc
      headers['Content-Length'] = packed.length
      res.writeHead(status, headers)
      res.end(isHead ? undefined : packed)
    } else {
      headers['Content-Length'] = body.length
      res.writeHead(status, headers)
      res.end(isHead ? undefined : body)
    }
  }).catch(() => {
    if (res.headersSent) return res.destroy()
    headers['Content-Length'] = body.length
    res.writeHead(status, headers)
    res.end(isHead ? undefined : body)
  })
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
  const transform = parseSpatialTransform(parseField(form, 'transform'))
  if (!transform) fail(400, '请检查三轴平移、三轴旋转和比例')
  return transform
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
    for (const key of ['claimId','claimToken','mediaConsent','originals','patch','cameras','qaReport','interaction','projectState','placement']) allowed.add(key)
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
  const extras = template ? {} : parseWorkflowExtras(form)
  return { version, form: clean, meta, grant, route, template, extras }
}

function parseJsonField(form, key, maxBytes, parser, label) {
  const raw = form.get(key)
  if (raw == null || raw === '') return null
  let textValue
  if (typeof raw === 'string') textValue = raw
  else fail(400, `${label}格式无效`)
  if (Buffer.byteLength(textValue, 'utf8') > maxBytes) fail(413, `${label}过大`)
  let parsed
  try { parsed = JSON.parse(textValue) } catch { fail(400, `${label}不是有效 JSON`) }
  if (!parser) return parsed
  const validated = parser(parsed)
  if (validated && typeof validated === 'object' && 'value' in validated && 'error' in validated) {
    if (!validated.value) {
      fail(400, validated.error ? `${label}字段校验未通过：${validated.error}` : `${label}字段校验未通过`)
    }
    return validated.value
  }
  if (!validated) fail(400, `${label}字段校验未通过`)
  return validated
}

function parseWorkflowExtras(form) {
  const scenePatch = parseJsonField(form, 'patch', 256 * 1024, parseScenePatchWithReason, 'Scene Patch')
  const reviewCameras = parseJsonField(form, 'cameras', 256 * 1024, parseReviewCamerasWithReason, '审核相机配置')
  const qaReport = parseJsonField(form, 'qaReport', 256 * 1024, parseQaReportWithReason, '核验报告')
  const interactionSchema = parseJsonField(form, 'interaction', 128 * 1024, parseInteractionSchemaWithReason, '可动对象描述')
  const projectState = parseJsonField(form, 'projectState', 128 * 1024, value => (
    value && typeof value === 'object' && !Array.isArray(value) ? value : null
  ), '项目状态摘要')
  const placement = parseJsonField(form, 'placement', 64 * 1024, parseAssetPlacementWithReason, '模型坐标与姿态')
  const asset = parseJsonField(form, 'asset', 64 * 1024, value => (
    value && typeof value === 'object' && !Array.isArray(value) ? value : null
  ), '资产元数据')
  return {
    ...(scenePatch ? { scenePatch } : {}),
    ...(reviewCameras ? { reviewCameras } : {}),
    ...(qaReport ? { qaReport } : {}),
    ...(interactionSchema ? { interactionSchema } : {}),
    ...(projectState ? { projectState } : {}),
    ...(placement ? { placement } : {}),
    ...(asset ? { asset } : {}),
  }
}

function applyWorkflowExtras(target, extras) {
  if (!extras) return
  for (const key of ['scenePatch', 'reviewCameras', 'qaReport', 'interactionSchema', 'projectState', 'placement']) {
    if (extras[key] != null) target[key] = structuredClone(extras[key])
  }
}

function resolvePlacement(extras, meta) {
  if (extras?.placement) return extras.placement
  if (meta?.placement != null) {
    const parsed = parseAssetPlacement(meta.placement)
    if (!parsed) fail(400, 'asset.json 中的 placement 字段无效')
    return parsed
  }
  if (meta?.coordinateSpace === 'world') {
    return parseAssetPlacement({
      coordinateSpace: 'world',
      baseVersion: meta.baseVersion,
      translation: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: 1,
      autoGround: false,
    })
  }
  return null
}

function hasDestructivePatch(scenePatch) {
  return Boolean(scenePatch?.ops?.some(op =>
    ['REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY'].includes(op.op)))
}

function boundsCenter(bounds) {
  if (!Array.isArray(bounds) || bounds.length !== 6 || !bounds.every(Number.isFinite)) return null
  return [(bounds[0] + bounds[3]) / 2, Math.max(0, bounds[1]), (bounds[2] + bounds[5]) / 2]
}

function patchTargetKeys(task) {
  const ops = task?.scenePatch?.ops
  if (!Array.isArray(ops) || !ops.length) return null
  const keys = new Set()
  for (const op of ops) {
    if (!['REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY'].includes(op.op)) continue
    const ids = [
      ...(op.targetSemanticId ? [op.targetSemanticId] : []),
      ...(Array.isArray(op.targetSemanticIds) ? op.targetSemanticIds : []),
    ]
    if (!ids.length && !op.targetPart) return null
    for (const id of ids) keys.add(`id:${id}`)
    if (op.targetPart) keys.add(`part:${op.targetPart}`)
  }
  return keys.size ? keys : null
}

function sourceEditsConflict(a, b) {
  const ka = patchTargetKeys(a)
  const kb = patchTargetKeys(b)
  if (ka === null || kb === null) return true
  for (const key of ka) if (kb.has(key)) return true
  return false
}

function matchUpdateToken(task, req) {
  const token = req?.headers?.['x-task-update-token']
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !task?.updateTokenHash) return false
  return task.updateTokenHash === receiptHash(`update:${token}`)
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

function calibrationPose(task, space, version = spatialVersion(task)) {
  const initialPose = version?.initialPose
  const coordSpace = version?.coordinateSpace || initialPose?.coordinateSpace || task.coordinateSpace || 'local'
  const prealigned = Boolean(version?.prealigned || initialPose?.prealigned || task.prealigned)
  const autoGround = version?.autoGround ?? initialPose?.autoGround ?? task.autoGround ?? (coordSpace !== 'world')
  const baseVersion = version?.baseVersion || task.baseVersion || null
  const baseTransform = initialPose?.transform || task.transform || {
    rotation: [0, task.asset?.yaw ?? 0, 0], scale: 1, translation: [0, 0, 0],
  }
  const transform = normalizeSpatialTransform(baseTransform)
  const surface = initialPose ? null : (task.surface || version?.calibration?.pose?.surface || null)
  const extra = {
    coordinateSpace: coordSpace,
    prealigned,
    autoGround,
    ...(baseVersion ? { baseVersion } : {}),
    ...(surface ? { surface } : {}),
  }
  if (initialPose?.point) return { point: initialPose.point, transform, ...extra }
  if (task.point) return { point: task.point, transform, ...extra }
  if (!space?.center) return { point: null, transform, ...extra }
  const [x, z] = task.asset?.point || space.center
  const y = spaceElevation(space)
  return {
    point: { target: [x, y, z], orbit: [.25, 1.15, 18] },
    transform,
    ...extra,
  }
}

function validateCalibrationPose(body, fallbackCoordinateSpace = 'local') {
  const point = body?.point
  const triple = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
  if (!triple(point?.target) || point.target.some(value => Math.abs(value) > 100000) ||
      !triple(point?.orbit) || point.orbit[2] <= 0) {
    fail(400, '请重新选择模型位置')
  }
  const transform = parseSpatialTransform(body?.transform)
  if (!transform) fail(400, '请检查三轴平移、三轴旋转和比例')
  const surface = body?.surface == null ? null : parseGroundEvidence(body.surface)
  if (body?.surface != null && !surface) fail(400, '贴地证据格式无效')
  const coordinateSpace = body?.coordinateSpace ?? fallbackCoordinateSpace ?? 'local'
  if (!COORDINATE_SPACES.includes(coordinateSpace)) fail(400, '坐标系标识无效')
  return {
    point: { target: point.target, orbit: point.orbit },
    transform,
    coordinateSpace,
    ...(surface ? { surface } : {}),
  }
}

function calibrationDetails(task, version, space) {
  const pose = calibrationPose(task, space, version)
  return {
    task: {
      id: task.id,
      title: task.title,
      kind: task.kind,
      scope: isIndoorTask(task) ? 'interior' : 'exterior',
      openSource: false,
      modelVersion: version.number,
      coordinateSpace: pose.coordinateSpace,
      sourceEdit: Boolean(version.sourceEdit ?? task.sourceEdit),
      scenePatch: version.scenePatch || task.scenePatch || null,
      reviewCameras: version.reviewCameras || task.reviewCameras || null,
    },
    placeId: isIndoorTask(task) && task.spaceId ? 'home' : task.place,
    pose,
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
      yaw:pose.transform.rotation[1],
    }, spaces, author, await deskIndex(root))
  } else {
    draft.asset.point = [pose.point.target[0],pose.point.target[2]]
    draft.asset.yaw = pose.transform.rotation[1]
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
    if (!evolving && !task.prealigned) task.transform = null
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
            const prev = task.versions.find(v=>v.url===task.modelUrl)
            if (prev) prev.status='superseded'
            task.modelUrl=url
            if (requiresCalibration) task.status='calibrate'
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
  const { ownerId, creatorId, direct, receiptHash, updateTokenHash, uploadHash, grantHash, archivedLayouts, ...data } = task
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
    task.nickname = text(form,'nickname',24) || task.nickname || ''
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
    if (form.has('surface')) {
      const surface = parseGroundEvidence(parseField(form, 'surface'))
      if (!surface) fail(400, '贴地证据格式无效')
      task.surface = surface
    }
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
  if (!['review','done'].includes(task.status) && !(action==='evolve' && task.status==='calibrate')) fail(409,'请刷新任务状态')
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
      if (pose.coordinateSpace) task.coordinateSpace = pose.coordinateSpace
      applyCalibrationPlacement(task,pose.placement)
    } else if (version.coordinateSpace) {
      task.coordinateSpace = version.coordinateSpace
    }
    if (version.baseVersion) task.baseVersion = version.baseVersion
    if (version.sourceEdit != null) task.sourceEdit = Boolean(version.sourceEdit)
    task.modelUrl=version.url
    for (const key of ['scenePatch', 'reviewCameras', 'qaReport', 'interactionSchema', 'projectState', 'placement']) {
      if (version[key] != null) task[key] = structuredClone(version[key])
    }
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
  const uploads = createChunkStore(root)
  const sceneBaseCache = createSceneBaseCache(root)
  const sceneExtractorScript = fileURLToPath(new URL('../tools/extract_base_scene.mjs', import.meta.url))
  async function sendSceneBase(req, res, user) {
    if ((req.headers.authorization || process.env.OPENZGCA_SCENE_BASE_AUTH === '1') && !user?.id) {
      fail(401, loginMessage)
    }
    const clientKey = user?.id || `ip:${req.socket?.remoteAddress || 'local'}`
    const params = new URL(req.url, 'http://localhost').searchParams
    const x = Number(params.get('x') ?? 0)
    const z = Number(params.get('z') ?? 0)
    const editRadius = Number(params.get('editRadius') ?? 35)
    const contextRadius = Number(params.get('contextRadius') ?? 100)
    const blendMargin = Number(params.get('blendMargin') ?? 12)
    const spaceId = (params.get('spaceId') || '').trim()
    const format = params.get('format') === 'glb' ? 'glb' : 'manifest'
    if (![x, z, editRadius, contextRadius, blendMargin].every(Number.isFinite) ||
        Math.abs(x) > 2400 || Math.abs(z) > 2650 ||
        editRadius < 4 || editRadius > 120 || contextRadius < editRadius || contextRadius > 260 ||
        blendMargin < 0 || blendMargin > 40) {
      fail(400, '底模提取坐标或范围无效（editRadius 4–120m，contextRadius ≤ 260m，blendMargin 0–40m）')
    }
    if (spaceId && !/^[\w-]{1,64}$/.test(spaceId)) fail(400, '空间编号无效')
    const key = createHash('sha256').update(JSON.stringify({ x, z, editRadius, contextRadius, blendMargin, spaceId, v: 3 })).digest('hex').slice(0, 16)
    return sceneBaseCache(key, async outDir => {
      await new Promise((resolve, reject) => {
        const args = [
          sceneExtractorScript,
          '--x', String(x), '--z', String(z),
          '--edit-radius', String(editRadius),
          '--context-radius', String(contextRadius),
          '--blend-margin', String(blendMargin),
          '--out', outDir,
          ...(spaceId ? ['--space-id', spaceId] : []),
        ]
        const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        let timedOut = false
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4096) })
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, 60_000)
        child.once('error', error => { stderr = error.message })
        child.once('close', code => {
          clearTimeout(timer)
          if (timedOut) reject(new Error('底模提取超时'))
          else if (code === 0) resolve()
          else reject(new Error(`底模提取失败: ${stderr.trim() || code}`))
        })
      })
    }, async ({ manifestPath, glbPath }) => {
      if (format === 'glb') {
        const meta = await stat(glbPath)
        return sendBinary(req, res, {
          filePath: glbPath, meta, type: 'model/gltf-binary', glb: true,
          disposition: 'attachment; filename="base-scene.glb"', cacheControl: 'private, no-cache',
        })
      }
      return json(res, JSON.parse(await readFile(manifestPath, 'utf8')))
    }, { clientKey })
  }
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
      if (path.startsWith('/api/print-transfer/') && ['GET','HEAD'].includes(req.method)) {
        return await printTransfer(req,res,path)
      }
      const user = auth ? await auth.identity(req, res) : localUser
      if (path === '/api/print-transfer') {
        if (!user?.id) fail(401,'请先登录')
        return await printTransfer(req,res,path)
      }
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
          const pose = validateCalibrationPose(body, version.coordinateSpace || task.coordinateSpace || 'local')
          const pending = task.status === 'done' && Boolean(task.pendingVersion)
          const calibrated = isIndoorTask(task)
            ? await indoorCalibrationPlacement(root,spaces,task,pose)
            : { placement:null, archivesLayout:false }
          if (!pending) {
            if (calibrated.archivesLayout) archiveLayout(task)
            applyCalibrationPlacement(task,calibrated.placement)
            task.point = pose.point
            task.transform = pose.transform
            task.coordinateSpace = pose.coordinateSpace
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
        if (path === '/api/scene-base') return await sendSceneBase(req, res, user)
        if (path === '/api/health') {
          const health = { ok:true, mode:runtimeMode, version:'0.1.0', uptime:Math.round(process.uptime()) }
          // Extra non-sensitive gauges for deployed modes (or ?detail=1). Plain local mode keeps
          // the original four-field contract.
          if (runtimeMode !== 'local' || new URL(req.url, 'http://localhost').searchParams.get('detail') === '1') {
            const rows = await loadTasks(index)
            const sbStats = sceneBaseCache.stats()
            Object.assign(health, {
              uptimeSec: Math.round(process.uptime()),
              publicModels: rows.filter(task => task.status === 'done' && !isIndoorTask(task) &&
                task.kind === '建模' && task.modelUrl).length,
              openTasks: rows.filter(task => task.status === 'open').length,
              compressionCacheBytes,
              sceneBaseCacheEntries: sbStats.entries,
              sceneBaseCacheBytes: sbStats.bytes,
            })
          }
          return json(res, health)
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
              { id: 'meeting-c8', title: 'C8 四楼会议室', url: '/templates/meeting-c8.zip' },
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
          const allTasks = tasks
          const rawTask = allTasks.find(item => item.id === singleTask[1])
          const tokenAuthorized = matchUpdateToken(rawTask, req)
          const task = tokenAuthorized ? rawTask : visibleTasks(allTasks, user).find(item => item.id === singleTask[1])
          if (!task) fail(404,'任务不存在')
          const effectiveUser = tokenAuthorized ? { ...user, id: task.ownerId || user.id || 'update-token', login: task.owner || user.login } : user
          const [row] = await presentTasks([task], effectiveUser)
          return json(res, row)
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
        const isGlb = /\.glb$/i.test(file.name) || file.url === task.modelUrl
        const isPublicApprovedModel = !isIndoorTask(task) && task.status === 'done' &&
          Boolean(file.openSource) && file.url === task.modelUrl
        const wantsDownload = new URL(req.url, 'http://localhost').searchParams.get('download') === '1'
        const name = encodeURIComponent(file.name)
        return await sendBinary(req, res, {
          filePath, meta, glb: isGlb,
          type: file.url === task.modelUrl ? 'model/gltf-binary' : 'application/octet-stream',
          disposition: `${isPublicApprovedModel && isGlb && !wantsDownload ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
          cacheControl: isPublicApprovedModel ? 'public, max-age=31536000, immutable' : 'private, no-store',
        })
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
          return await resumeSubmission(tasks,identity,user) ?? await uploads.progress(identity)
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
            const stream = await uploads.append(chunk,route)
            return stream ? { stream } : { response:await uploads.progress(chunk.identity) }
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
          const { version, form, meta, grant, template, extras } = submission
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
          let placement = null
          if (generic) {
            task.title = `${task.asset.kind} · ${task.asset.id}`
            task.description = 'Codex 建模投稿。审核 Blender 工程时请禁用自动运行脚本。'
            // Detect exterior scope for outdoor spaces or explicit exterior assets.
            const targetSpace = task.spaceId
              ? await spaces.lookup(task.spaceId, { reviewer: true }).catch(() => null)
              : null
            const explicitIndoorKind = ['工位', '宿舍', '房间'].includes(meta?.kind)
            const wantsExterior = meta?.scope === 'exterior' ||
              (targetSpace && !targetSpace.indoor && !explicitIndoorKind) ||
              (!explicitIndoorKind && ['建筑', '设施', '走廊'].includes(meta?.kind) && meta?.scope !== 'interior')
            if (wantsExterior) {
              task.scope = 'exterior'
              task.openSource = true
            }
            placement = resolvePlacement(extras, meta)
            const patchCenter = boundsCenter(extras?.scenePatch?.editBounds)
            const refPoint = placement?.anchor
              ? placement.anchor
              : Array.isArray(claim?.point)
                ? [claim.point[0], 0, claim.point[1]]
                : (Array.isArray(meta?.point) && meta.point.length === 2 && meta.point.every(Number.isFinite))
                  ? [meta.point[0], 0, meta.point[1]]
                  : patchCenter || (targetSpace?.center ? [targetSpace.center[0], 0, targetSpace.center[1]] : null)
            if (refPoint && !task.point) {
              task.point = { target: refPoint, orbit: placement?.orbit || [0.49, 0.83, 65] }
            }
            if (placement) {
              task.coordinateSpace = placement.coordinateSpace
              task.prealigned = true
              task.autoGround = placement.autoGround
              if (placement.baseVersion) task.baseVersion = placement.baseVersion
              task.transform = normalizeSpatialTransform(placement)
            }
            if ((meta?.sourceEdit === true || meta?.taskMode === 'correction' || claim?.taskMode === 'correction' ||
                 hasDestructivePatch(extras?.scenePatch)) &&
                task.scope === 'exterior' && task.spaceId && task.point) {
              task.sourceEdit = true
            }
          }
          if (extras && Object.keys(extras).length) applyWorkflowExtras(task, extras)
          task.sourceTemplateId = sourceTemplate
          task.sourceVersion = version
          if (chunk) task.uploadHash = chunk.identity.uploadHash
          const binding = chunk?.identity.binding ?? randomBytes(32).toString('hex')
          let updateToken = null
          if (!claim) {
            task.receiptHash = receiptHash(binding)
          } else {
            updateToken = chunk?.identity.updateToken ?? randomBytes(32).toString('hex')
            task.updateTokenHash = receiptHash(`update:${updateToken}`)
          }
          tasks.unshift(task)
          const saved = await save(root, index, tasks, task, form, author, logger, '',
            chunk?.identity.calibrationToken, staged)
          if (task.versions?.length && ((extras && Object.keys(extras).length) || placement)) {
            const ver = task.versions.at(-1)
            applyWorkflowExtras(ver, extras)
            if (placement) {
              ver.coordinateSpace = placement.coordinateSpace
              ver.prealigned = true
              ver.autoGround = placement.autoGround
              if (placement.baseVersion) ver.baseVersion = placement.baseVersion
              ver.initialPose = {
                point: structuredClone(task.point),
                transform: normalizeSpatialTransform(placement),
                coordinateSpace: placement.coordinateSpace,
                prealigned: true,
                autoGround: placement.autoGround,
              }
            }
            if (task.sourceEdit) ver.sourceEdit = true
            await save(root, index, tasks, task, null, author, logger)
          }
          return { id:task.id, status:task.status, version, scope:task.scope,
            ...(task.coordinateSpace ? {coordinateSpace:task.coordinateSpace} : {}),
            ...(task.asset ? {assetId:task.asset.id} : {}),
            ...(template ? {templateCandidate:true} : {}),
            mediaCount:form.getAll('originals').length,
            ...(claim ? {bound:true, updateToken} : {binding}),
            ...(saved?.calibrationToken ? {calibrationPath:`/#calibrate/${saved.calibrationToken}`} : {}) }
          })
        } finally {
          await staged.cleanup()
        }
        return json(res, result, result.id ? 201 : 202)
      }
      const calibrationLink = path.match(/^\/api\/tasks\/([\w-]+)\/calibration-link$/)
      if (req.method === 'POST' && calibrationLink) {
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const task = tasks.find(item => item.id === calibrationLink[1])
          const tokenAuthorized = matchUpdateToken(task, req)
          if (!tokenAuthorized && !user.id) fail(401, loginMessage)
          if (!task || !(tokenAuthorized || owns(task,user) || user.reviewer)) fail(404, '模型不存在')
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
      const submitTokenRoute = path.match(/^\/api\/tasks\/([\w-]+)\/submit-token$/)
      if (req.method === 'POST' && submitTokenRoute) {
        if (!user.id) fail(401, loginMessage)
        const result = await serialize(async () => {
          const tasks = await loadTasks(index)
          const task = tasks.find(item => item.id === submitTokenRoute[1])
          if (!task || !(owns(task, user) || user.reviewer)) fail(404, '任务不存在')
          if (!['claimed', 'calibrate', 'review', 'done'].includes(task.status)) {
            fail(409, '当前任务状态不支持生成提交授权')
          }
          const token = randomBytes(32).toString('hex')
          task.updateTokenHash = receiptHash(`update:${token}`)
          await save(root, index, tasks, task, null, user, logger)
          return { taskId: task.id, token }
        })
        return json(res, result)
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
      const [, id, action] = match || []
      const updating = ['media','evolve','accept-version','return-version'].includes(action)
      const form = await readActionForm(req,action)
      const uploading = !action || ['submit','media','evolve'].includes(action)
      const hasUpdateToken = ['submit','evolve'].includes(action) && typeof req.headers['x-task-update-token'] === 'string'
      if (!user.id && !hasUpdateToken) fail(401, loginMessage)
      const staged = await stageUploadFiles(root,uploading ? formFiles(form) : [],logger)
      try {
        // Serialize only the read-modify-write, final moves and atomic JSON commit.
        const operation = serialize(async () => {
          const tasks = await loadTasks(index)
          const spaceId = !action && text(form, 'spaceId', 128)
          const space = spaceId ? await spaces.lookup(spaceId, user) : null
          const rawTask = action ? tasks.find(item => item.id === id) : createTask(form, user, space)
          const tokenAuthorized = ['submit','evolve'].includes(action) && matchUpdateToken(rawTask, req)
          if (['submit','evolve'].includes(action) && !tokenAuthorized && !user.id) fail(401, loginMessage)
          const effectiveUser = tokenAuthorized
            ? { ...user, id: rawTask.ownerId || user.id || 'update-token', login: rawTask.owner || user.login }
            : user
          const task = rawTask
          if (!task || !(tokenAuthorized || canAccessTask(task, effectiveUser))) fail(404, '任务不存在')
          const extras = ['submit','evolve'].includes(action) ? parseWorkflowExtras(form) : null
          const incomingPlacement = extras ? resolvePlacement(extras, extras.asset) : null
          let incomingInitialPose = null
          let incomingDestructive = false
          if (updating) {
            if (action === 'accept-version') {
              const candidateVersion = task.versions?.find(v => v.number === task.pendingVersion)
              const projected = {
                ...task,
                sourceEdit: Boolean(candidateVersion?.sourceEdit ?? task.sourceEdit),
                scenePatch: candidateVersion?.scenePatch ?? task.scenePatch,
              }
              if (projected.sourceEdit && tasks.some(item =>
                item.id !== task.id && item.sourceEdit && item.status === 'done' &&
                item.spaceId === task.spaceId && sourceEditsConflict(projected, item))) {
                fail(409, '该空间已有冲突的源模型修订，请先核对替换 ID 或恢复原源模型')
              }
            }
            modelUpdate(task,action,form,effectiveUser)
            if (action === 'evolve') {
              const targetSpace = task.spaceId
                ? await spaces.lookup(task.spaceId, { reviewer: true }).catch(() => null)
                : null
              if (task.status !== 'done' && extras?.asset?.scope === 'exterior' &&
                  targetSpace && !targetSpace.indoor && !['工位', '宿舍', '房间'].includes(task.asset?.kind)) {
                task.scope = 'exterior'
                task.openSource = true
              }
              incomingDestructive = hasDestructivePatch(extras?.scenePatch)
              if (incomingPlacement) {
                const anchor = incomingPlacement.anchor || task.point?.target ||
                  boundsCenter(extras?.scenePatch?.editBounds) ||
                  (targetSpace?.center ? [targetSpace.center[0], 0, targetSpace.center[1]] : null)
                incomingInitialPose = {
                  point: anchor ? { target: anchor, orbit: incomingPlacement.orbit || task.point?.orbit || [0.49, 0.83, 65] } : task.point,
                  transform: normalizeSpatialTransform(incomingPlacement),
                  coordinateSpace: incomingPlacement.coordinateSpace,
                  prealigned: true,
                  autoGround: incomingPlacement.autoGround,
                }
                if (task.status !== 'done') {
                  task.coordinateSpace = incomingPlacement.coordinateSpace
                  task.prealigned = true
                  task.autoGround = incomingPlacement.autoGround
                  if (incomingPlacement.baseVersion) task.baseVersion = incomingPlacement.baseVersion
                  if (incomingInitialPose.point) task.point = structuredClone(incomingInitialPose.point)
                  task.transform = structuredClone(incomingInitialPose.transform)
                }
              }
              if (task.status !== 'done' && incomingDestructive && task.scope === 'exterior' && task.spaceId && task.point) {
                task.sourceEdit = true
              }
            }
          }
          else if (action) {
            if (action === 'promote-template') promoteTemplate(task, form, user)
            else if (action === 'approve' && task.sourceEdit &&
                tasks.some(item => item.id !== task.id && item.sourceEdit && item.status === 'done' &&
                  item.spaceId === task.spaceId && sourceEditsConflict(task, item))) {
              fail(409, '该空间已有冲突的源模型修订，请先核对替换 ID 或恢复原源模型')
            } else if (action==='merge-floor') {
              transition(task,'approve',form,user)
              task.floorPlacement = await floorPlacement(task,parseField(form,'layout'),spaces,user)
            } else {
              if (action==='submit' && task.kind==='建模' && isIndoorTask(task) &&
                  !task.direct && !task.asset) {
                await registerAsset(root,spaces,tasks,task,{
                  kind:text(form,'assetKind',12) || '其他', reference:text(form,'reference',32),
                  spaceId:task.spaceId || '', note:text(form,'locationNote',300),
                },effectiveUser)
              }
              if (action === 'submit' && incomingPlacement) {
                const anchor = incomingPlacement.anchor || task.point?.target || boundsCenter(extras?.scenePatch?.editBounds)
                incomingInitialPose = {
                  point: anchor ? { target: anchor, orbit: incomingPlacement.orbit || task.point?.orbit || [0.49, 0.83, 65] } : task.point,
                  transform: normalizeSpatialTransform(incomingPlacement),
                  coordinateSpace: incomingPlacement.coordinateSpace,
                  prealigned: true,
                  autoGround: incomingPlacement.autoGround,
                }
                task.coordinateSpace = incomingPlacement.coordinateSpace
                task.prealigned = true
                task.autoGround = incomingPlacement.autoGround
                if (incomingPlacement.baseVersion) task.baseVersion = incomingPlacement.baseVersion
                if (incomingInitialPose.point) task.point = structuredClone(incomingInitialPose.point)
                task.transform = structuredClone(incomingInitialPose.transform)
              }
              transition(task, action, form, effectiveUser)
              if (action==='submit' && hasDestructivePatch(extras?.scenePatch) &&
                  task.scope === 'exterior' && task.spaceId && task.point) {
                task.sourceEdit = true
                incomingDestructive = true
              }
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
          const saved = await save(root, index, tasks, task, uploading ? form : null, effectiveUser, logger,
            action || '', '', staged)
          if ((extras && Object.keys(extras).length) || incomingPlacement || incomingDestructive) {
            const targetVersion = spatialVersion(task)
            if (targetVersion) {
              applyWorkflowExtras(targetVersion, extras)
              if (incomingPlacement) {
                targetVersion.coordinateSpace = incomingPlacement.coordinateSpace
                targetVersion.prealigned = true
                targetVersion.autoGround = incomingPlacement.autoGround
                if (incomingPlacement.baseVersion) targetVersion.baseVersion = incomingPlacement.baseVersion
                if (incomingInitialPose) targetVersion.initialPose = incomingInitialPose
              }
              if (incomingDestructive && task.scope === 'exterior' && task.spaceId && (incomingInitialPose?.point || task.point)) {
                targetVersion.sourceEdit = true
              }
            }
            if (task.status !== 'done') applyWorkflowExtras(task, extras)
            await save(root, index, tasks, task, null, effectiveUser, logger)
          }
          const result = present(task, effectiveUser)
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
