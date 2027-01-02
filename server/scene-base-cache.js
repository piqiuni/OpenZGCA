import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

const lifetime = 24 * 60 * 60 * 1000
const maxEntries = 32
const maxBytes = 512 * 1024 ** 2

function busy() {
  throw Object.assign(new Error('底模提取请求较多，请稍后再试'), { status: 429 })
}

export function createSceneBaseCache(root, options = {}) {
  const {
    lifetime = 24 * 60 * 60 * 1000,
    maxEntries = 32,
    maxBytes = 512 * 1024 ** 2,
    maxStartsPerMinute = 12,
    maxClientStartsPerMinute = 4,
    maxActive = 16,
  } = options
  const directory = join(root, '.scene-base-cache')
  const entries = new Map()
  const jobs = new Map()
  const starts = []
  const clientStarts = new Map()
  let initialized
  let extracting = false
  let active = 0

  async function inspect(key) {
    const dir = join(directory, key)
    const manifestPath = join(dir, 'base-manifest.json')
    const glbPath = join(dir, 'base-scene.glb')
    const [manifest, glb] = await Promise.all([stat(manifestPath), stat(glbPath)])
    if (!manifest.isFile() || !glb.isFile() || !manifest.size || !glb.size) return null
    return { key, manifestPath, glbPath, size: manifest.size + glb.size, created: manifest.mtimeMs }
  }

  async function discard(key) {
    entries.delete(key)
    await rm(join(directory, key), { recursive: true, force: true })
  }

  async function trim(incoming = 0) {
    const available = incoming ? maxEntries - 1 : maxEntries
    if (incoming > maxBytes) busy()
    let bytes = incoming
    for (const entry of entries.values()) bytes += entry.size
    const now = Date.now()
    const ordered = [...entries.values()].sort((a, b) => a.created - b.created)
    for (const entry of ordered) {
      const expired = entry.created + lifetime <= now
      if (!expired && entries.size <= available && bytes <= maxBytes) continue
      if (jobs.has(entry.key)) continue
      await discard(entry.key)
      bytes -= entry.size
    }
    if (entries.size > available || bytes > maxBytes) busy()
  }

  function pruneWindow(bucket, now) {
    while (bucket.length && bucket[0] <= now - 60_000) bucket.shift()
  }

  async function initialize() {
    await mkdir(directory, { recursive: true })
    const found = []
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (!item.isDirectory() || !/^[a-f0-9]{16}$/.test(item.name)) continue
      let entry
      try { entry = await inspect(item.name) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      if (entry) found.push(entry)
      else await discard(item.name)
    }
    for (const entry of found.sort((a, b) => a.created - b.created)) entries.set(entry.key, entry)
    await trim()
  }

  async function prepare(key, extract, clientKey) {
    const cached = entries.get(key)
    if (cached && cached.created + lifetime > Date.now()) return cached
    const now = Date.now()
    pruneWindow(starts, now)
    for (const [id, bucket] of clientStarts) {
      pruneWindow(bucket, now)
      if (!bucket.length) clientStarts.delete(id)
    }
    let clientBucket
    if (clientKey) {
      clientBucket = clientStarts.get(clientKey) || []
      if (clientBucket.length >= maxClientStartsPerMinute) busy()
    }
    if (extracting || starts.length >= maxStartsPerMinute) busy()
    extracting = true
    starts.push(now)
    if (clientKey) {
      clientBucket.push(now)
      clientStarts.set(clientKey, clientBucket)
    }
    try {
      if (cached) await discard(key)
      const dir = join(directory, key)
      await mkdir(dir)
      await extract(dir)
      const entry = await inspect(key)
      if (!entry) throw new Error('底模提取结果不完整')
      await trim(entry.size)
      entries.set(key, entry)
      return entry
    } catch (error) {
      await discard(key)
      throw error
    } finally {
      extracting = false
    }
  }

  async function run(key, extract, send, meta = {}) {
    if (!/^[a-f0-9]{16}$/.test(key)) throw new Error('无效底模缓存编号')
    if (active >= maxActive) busy()
    active++
    try {
      await (initialized ??= initialize().catch(error => {
        initialized = null
        entries.clear()
        throw error
      }))
      // Keep files pinned until the last response (including streamed GLBs) completes.
      let job = jobs.get(key)
      if (!job) {
        job = { ready: prepare(key, extract, meta.clientKey), readers: 0 }
        jobs.set(key, job)
      }
      job.readers++
      try { return await send(await job.ready) }
      finally { if (--job.readers === 0) jobs.delete(key) }
    } finally {
      active--
    }
  }

  run.stats = () => ({
    entries: entries.size,
    bytes: [...entries.values()].reduce((sum, entry) => sum + entry.size, 0),
    maxEntries,
    maxBytes,
    active,
    extracting,
  })

  return run
}
