import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { renameWithRetry } from './storage-layout.js'

const maxBytes = 256 * 1024 ** 2
const chunkTtlMs = 24 * 60 * 60 * 1000
const maxActiveUploads = 16
const hash = value => createHash('sha256').update(value).digest('hex')

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

export function uploadIdentity(key, version) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) ||
      typeof version !== 'string' || !/^[a-f0-9]{12}$/.test(version)) fail(400, '上传凭据或版本码无效')
  return {
    uploadHash: hash(`upload:${key}`),
    binding: hash(`bind:${key}`),
    calibrationToken: hash(`calibrate:${key}`),
    updateToken: hash(`update:${key}`),
    version,
  }
}

export function previousSubmission(tasks, identity) {
  const task = tasks.find(t => t.uploadHash === identity.uploadHash)
  if (!task) return null
  if (task.sourceVersion !== identity.version) fail(409, '上传凭据与版本不匹配')
  const result = {
    id: task.id,
    assetId: task.asset?.id ?? null,
    status: task.status,
    version: task.sourceVersion,
    templateCandidate: Boolean(task.templateCandidate),
    mediaCount: task.files.filter(f => f.media && f.modelVersion === 1).length,
  }
  if (!task.receiptHash) {
    return {
      ...result,
      bound: true,
      ...(task.updateTokenHash === hash(`update:${identity.updateToken}`)
        ? { updateToken: identity.updateToken }
        : {}),
    }
  }
  if (task.receiptHash !== hash(identity.binding)) fail(409, '回执已变更')
  return { ...result, binding: identity.binding }
}

export async function readChunk(req) {
  const h = req.headers
  const identity = uploadIdentity(h['x-upload-key'], h['x-upload-version'])
  const rawOffset = h['x-upload-offset']
  if (rawOffset === '' || !/^\d+$/.test(rawOffset ?? '')) fail(400, '分块参数无效')
  const offset = Number(rawOffset), total = Number(h['x-upload-size'])
  const digest = h['x-upload-sha256']
  if (!Number.isSafeInteger(total) || total < 1 || total > maxBytes) fail(413, '投稿上限为 256 MiB')
  // Keep old upload offsets valid and large videos within the guest request budget.
  const block = (total > 96 * 1024 ** 2 ? 8 : 2) * 1024 ** 2
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total || offset % block ||
      !/^[a-f0-9]{64}$/.test(digest)) fail(400, '分块参数无效')
  const expected = Math.min(block, total - offset)
  const parts = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    size += part.length
    if (size > expected) fail(413, '分块超过预期大小')
    parts.push(part)
  }
  if (size !== expected) fail(400, '分块不完整')
  return { identity, offset, total, block, digest, bytes: Buffer.concat(parts) }
}

function summarize(entry) {
  const block = entry.block || ((entry.total > 96 * 1024 ** 2 ? 8 : 2) * 1024 ** 2)
  const receivedOffsets = []
  const missingOffsets = []
  let prefixOffset = 0
  let prefixBroken = false
  for (let offset = 0; offset < entry.total; offset += block) {
    const key = String(offset)
    const info = entry.chunks?.[key]
    const expectedSize = Math.min(block, entry.total - offset)
    if (info && info.size === expectedSize) {
      receivedOffsets.push(offset)
      if (!prefixBroken) prefixOffset += expectedSize
    } else {
      missingOffsets.push(offset)
      prefixBroken = true
    }
  }
  return {
    offset: prefixOffset,
    digest: entry.digest,
    total: entry.total,
    block,
    receivedOffsets,
    missingOffsets,
    expiresAt: entry.expiresAt || new Date((entry.updatedAt || Date.now()) + chunkTtlMs).toISOString(),
  }
}

async function fileDigest(path) {
  const sum = createHash('sha256')
  for await (const chunk of createReadStream(path)) sum.update(chunk)
  return sum.digest('hex')
}

// Persist acknowledged blocks on disk so HTTP 502s or server restarts never reset upload progress.
export function createChunkStore(root = null) {
  const baseDir = root ? join(root, '.uploads') : null
  const memory = new Map()

  const dirFor = uploadHash => join(baseDir, uploadHash)
  const metaFor = uploadHash => join(dirFor(uploadHash), 'meta.json')
  const partFor = (uploadHash, offset) => join(dirFor(uploadHash), `part-${offset}.bin`)

  async function saveMeta(uploadHash, entry) {
    const dir = dirFor(uploadHash)
    await mkdir(dir, { recursive: true })
    const temp = join(dir, 'meta.json.tmp')
    await writeFile(temp, JSON.stringify(entry, null, 2))
    await renameWithRetry(temp, metaFor(uploadHash))
  }

  async function loadDisk(uploadHash) {
    if (!baseDir) return null
    let raw
    try {
      raw = await readFile(metaFor(uploadHash), 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
    let entry
    try {
      entry = JSON.parse(raw)
    } catch {
      await rm(dirFor(uploadHash), { recursive: true, force: true })
      return null
    }
    const updatedAt = Number(entry?.updatedAt || 0)
    if (!entry || Date.now() - updatedAt > chunkTtlMs) {
      await rm(dirFor(uploadHash), { recursive: true, force: true })
      return null
    }
    // Reconcile metadata against files actually present on disk.
    const verified = {}
    for (const [key, info] of Object.entries(entry.chunks || {})) {
      try {
        const meta = await stat(partFor(uploadHash, Number(key)))
        if (meta.isFile() && meta.size === info.size) verified[key] = info
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    entry.chunks = verified
    return entry
  }

  async function pruneExpired() {
    if (!baseDir) {
      for (const [key, entry] of memory) {
        if (Date.now() - entry.updatedAt > chunkTtlMs) memory.delete(key)
      }
      return memory.size
    }
    let names = []
    try { names = await readdir(baseDir) }
    catch (error) {
      if (error.code === 'ENOENT') return 0
      throw error
    }
    let active = 0
    for (const name of names) {
      if (!/^[a-f0-9]{64}$/.test(name)) continue
      const entry = await loadDisk(name)
      if (entry) active++
    }
    return active
  }

  return {
    async progress({ uploadHash, version }) {
      const entry = baseDir ? await loadDisk(uploadHash) : memory.get(uploadHash)
      if (!entry) return { offset: 0 }
      if (entry.version !== version) fail(409, '版本不匹配')
      return summarize(entry)
    },
    async append({ identity, offset, total, block: givenBlock, digest, bytes }, route) {
      const { uploadHash, version } = identity
      const block = givenBlock || ((total > 96 * 1024 ** 2 ? 8 : 2) * 1024 ** 2)
      const chunkHash = hash(bytes)
      let entry = baseDir ? await loadDisk(uploadHash) : memory.get(uploadHash)
      if (!entry) {
        const active = await pruneExpired()
        if (active >= maxActiveUploads) fail(429, '上传队列已满，请稍后再试')
        entry = {
          version,
          total,
          block,
          digest,
          route,
          chunks: {},
          updatedAt: Date.now(),
          expiresAt: new Date(Date.now() + chunkTtlMs).toISOString(),
        }
        if (!baseDir) memory.set(uploadHash, entry)
      }
      if (entry.version !== version || entry.total !== total || entry.digest !== digest ||
          entry.route !== route || (entry.block && entry.block !== block)) {
        fail(409, '上传内容或进度不匹配')
      }
      const key = String(offset)
      const existing = entry.chunks[key]
      if (existing) {
        if (existing.size !== bytes.length || existing.sha256 !== chunkHash) {
          fail(409, '已确认分块校验值不一致')
        }
      } else {
        if (baseDir) {
          await mkdir(dirFor(uploadHash), { recursive: true })
          const temp = `${partFor(uploadHash, offset)}.tmp`
          await writeFile(temp, bytes)
          await renameWithRetry(temp, partFor(uploadHash, offset))
          entry.chunks[key] = { size: bytes.length, sha256: chunkHash }
        } else {
          entry.chunks[key] = { size: bytes.length, sha256: chunkHash, bytes }
        }
      }
      entry.updatedAt = Date.now()
      entry.expiresAt = new Date(entry.updatedAt + chunkTtlMs).toISOString()
      if (baseDir) await saveMeta(uploadHash, entry)

      const state = summarize(entry)
      if (state.missingOffsets.length > 0) return null

      // Assemble in offset order and verify full-package digest.
      const offsets = state.receivedOffsets.slice().sort((a, b) => a - b)
      const sum = createHash('sha256')
      const parts = []
      try {
        for (const start of offsets) {
          if (baseDir) {
            const p = partFor(uploadHash, start)
            const actualHash = await fileDigest(p)
            if (actualHash !== entry.chunks[String(start)].sha256) fail(409, '已存储分块损坏，请重新查询缺失块')
            parts.push(await readFile(p))
          } else {
            parts.push(entry.chunks[String(start)].bytes)
          }
        }
        for (const part of parts) sum.update(part)
        if (sum.digest('hex') !== digest) fail(400, '合并后的文件校验失败')
      } finally {
        if (baseDir) await rm(dirFor(uploadHash), { recursive: true, force: true })
        else memory.delete(uploadHash)
      }
      const stream = Readable.from(parts)
      stream.headers = { 'content-type': `multipart/form-data; boundary=${uploadHash.slice(0, 48)}` }
      return stream
    },
  }
}
