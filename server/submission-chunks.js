import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'

const maxBytes = 256 * 1024 ** 2
const hash = value => createHash('sha256').update(value).digest('hex')

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

export function uploadIdentity(key, version) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) ||
      typeof version !== 'string' || !/^[a-f0-9]{12}$/.test(version)) fail(400, '上传凭据或版本码无效')
  return {
    uploadHash:hash(`upload:${key}`),
    binding:hash(`bind:${key}`),
    calibrationToken:hash(`calibrate:${key}`),
    version,
  }
}

export function previousSubmission(tasks, identity) {
  const task = tasks.find(t => t.uploadHash === identity.uploadHash)
  if (!task) return null
  if (task.sourceVersion !== identity.version) fail(409, '上传凭据与版本不匹配')
  const result = { id:task.id, assetId:task.asset?.id ?? null, status:task.status, version:task.sourceVersion,
    templateCandidate:Boolean(task.templateCandidate),
    mediaCount:task.files.filter(f=>f.media && f.modelVersion===1).length }
  if (!task.receiptHash) return { ...result, bound:true }
  if (task.receiptHash !== hash(identity.binding)) fail(409, '回执已变更')
  return { ...result, binding:identity.binding }
}

export async function readChunk(req) {
  const h = req.headers
  const identity = uploadIdentity(h['x-upload-key'],h['x-upload-version'])
  const rawOffset = h['x-upload-offset']
  if (rawOffset === '' || !/^\d+$/.test(rawOffset ?? '')) fail(400, '分块参数无效')
  const offset = Number(rawOffset), total = Number(h['x-upload-size'])
  const digest = h['x-upload-sha256']
  if (!Number.isSafeInteger(total) || total < 1 || total > maxBytes) fail(413, '投稿上限为 256 MiB')
  // Keep old upload offsets valid and large videos within the guest request budget.
  const block = (total > 96 * 1024 ** 2 ? 8 : 2) * 1024 ** 2
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total || offset % block ||
      !/^[a-f0-9]{64}$/.test(digest)) fail(400, '分块参数无效')
  const expected = Math.min(block,total-offset)
  const parts = []
  let size = 0
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size += part.length
    if (size > expected) fail(413, '分块超过预期大小')
    parts.push(part)
  }
  if (size !== expected) fail(400, '分块不完整')
  return { identity, offset, total, digest, bytes:Buffer.concat(parts) }
}

// Only acknowledged blocks are retained. A restart drops partial uploads, never committed receipts.
export function createChunkStore() {
  const uploads = new Map()
  return {
    progress({uploadHash,version}) {
      const entry = uploads.get(uploadHash)
      if (entry && entry.version !== version) fail(409, '版本不匹配')
      return { offset:entry?.offset ?? 0, digest:entry?.digest }
    },
    append({identity,offset,total,digest,bytes},route) {
      const {uploadHash,version} = identity
      let entry = uploads.get(uploadHash)
      if (!entry) {
        if (offset) fail(409, '分块已过期，请重新查询进度')
        if (uploads.size >= 4) fail(429, '上传队列已满，请稍后再试')
        entry = {version,total,digest,route,offset:0,parts:[]}
        uploads.set(uploadHash,entry)
      }
      if (entry.version !== version || entry.total !== total || entry.digest !== digest ||
          entry.route !== route || entry.offset !== offset) fail(409, '上传内容或进度不匹配')
      entry.parts.push(bytes)
      entry.offset += bytes.length
      clearTimeout(entry.timer)
      if (entry.offset < total) {
        entry.timer = setTimeout(() => uploads.delete(uploadHash),15 * 60_000).unref()
        return null
      }
      uploads.delete(uploadHash)
      const sum = createHash('sha256')
      for (const part of entry.parts) sum.update(part)
      if (sum.digest('hex') !== digest) fail(400, '合并后的文件校验失败')
      const stream = Readable.from(entry.parts)
      stream.headers = { 'content-type':`multipart/form-data; boundary=${uploadHash.slice(0,48)}` }
      return stream
    },
  }
}
