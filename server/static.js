import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { brotliCompress as brotliCb, constants as zlibConstants, gzip as gzipCb } from 'node:zlib'

const brotliCompress = promisify(brotliCb)
const gzip = promisify(gzipCb)

const types = {
  '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.stl': 'model/stl',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
}

const compressible = new Set([
  '.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.glb', '.stl', '.wasm',
])
const MIN_COMPRESS_BYTES = 1024
const MAX_CACHE_BYTES = 48 * 1024 * 1024
const compressedCache = new Map()
const inflight = new Map()
let cachedBytes = 0

function cacheControlFor(name) {
  if (/^\/assets\/[^/]+-[\w-]{8,}\./.test(name)) return 'public, max-age=31536000, immutable'
  if (/^\/(?:dorm\/|print\/|desk-assets\/|templates\/.*\.(?:glb|zip)$)/.test(name)) return 'public, max-age=600'
  return 'no-cache'
}

function negotiateEncoding(acceptEncoding = '') {
  if (/\bbr\b/i.test(acceptEncoding)) return 'br'
  if (/\bgzip\b/i.test(acceptEncoding)) return 'gzip'
  return null
}

function etagMatches(header, etag) {
  if (!header) return false
  const trimmed = header.trim()
  if (trimmed === '*') return true
  return trimmed.split(',').some(part => part.trim() === etag)
}

function cacheGet(key) {
  const buf = compressedCache.get(key)
  if (!buf) return null
  compressedCache.delete(key)
  compressedCache.set(key, buf)
  return buf
}

function cacheSet(key, buf) {
  if (buf.length > MAX_CACHE_BYTES) return
  if (compressedCache.has(key)) {
    cachedBytes -= compressedCache.get(key).length
    compressedCache.delete(key)
  }
  while (cachedBytes + buf.length > MAX_CACHE_BYTES && compressedCache.size > 0) {
    const oldestKey = compressedCache.keys().next().value
    cachedBytes -= compressedCache.get(oldestKey).length
    compressedCache.delete(oldestKey)
  }
  compressedCache.set(key, buf)
  cachedBytes += buf.length
}

async function getCompressed(file, size, mtimeMs, encoding) {
  const key = `${file}:${size}:${Math.floor(mtimeMs)}:${encoding}`
  const hit = cacheGet(key)
  if (hit) return hit
  if (inflight.has(key)) return inflight.get(key)
  const task = (async () => {
    const raw = await readFile(file)
    const buf = encoding === 'br'
      ? await brotliCompress(raw, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: size > 262144 ? 4 : 5 },
      })
      : await gzip(raw, { level: 6 })
    if (buf.length < raw.length) {
      cacheSet(key, buf)
      return buf
    }
    return null
  })().finally(() => inflight.delete(key))
  inflight.set(key, task)
  return task
}

export async function serve(dist, path, req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
  let name
  try {
    name = decodeURIComponent(path === '/' ? '/index.html' : path)
  } catch {
    return res.writeHead(400).end()
  }
  if (!name.startsWith('/') || /[\\:\0]|\/\./.test(name)) return res.writeHead(404).end()
  const file = await realpath(join(dist, name))
  const rel = relative(dist, file)
  if (isAbsolute(rel) || rel.startsWith('..')) return res.writeHead(404).end()
  const meta = await stat(file)
  if (!meta.isFile()) return res.writeHead(404).end()
  const ext = extname(file).toLowerCase()
  const contentType = types[ext] || 'application/octet-stream'
  const cacheControl = cacheControlFor(name)
  const etag = `W/"${meta.size.toString(16)}-${Math.floor(meta.mtimeMs).toString(16)}"`
  const canCompress = compressible.has(ext) && meta.size >= MIN_COMPRESS_BYTES
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'ETag': etag,
  }
  if (canCompress) headers.Vary = 'Accept-Encoding'
  if (etagMatches(req.headers['if-none-match'], etag)) {
    return res.writeHead(304, {
      'Cache-Control': cacheControl,
      'ETag': etag,
      ...(canCompress ? { Vary: 'Accept-Encoding' } : {}),
    }).end()
  }
  const encoding = canCompress ? negotiateEncoding(req.headers['accept-encoding']) : null
  if (req.method === 'HEAD') {
    if (encoding) {
      const key = `${file}:${meta.size}:${Math.floor(meta.mtimeMs)}:${encoding}`
      const hit = cacheGet(key)
      if (hit) {
        return res.writeHead(200, {
          ...headers,
          'Content-Encoding': encoding,
          'Content-Length': hit.length,
        }).end()
      }
    }
    return res.writeHead(200, { ...headers, 'Content-Length': meta.size }).end()
  }
  if (encoding) {
    const compressed = await getCompressed(file, meta.size, meta.mtimeMs, encoding)
    if (compressed) {
      res.writeHead(200, {
        ...headers,
        'Content-Encoding': encoding,
        'Content-Length': compressed.length,
      })
      return res.end(compressed)
    }
  }
  res.writeHead(200, { ...headers, 'Content-Length': meta.size })
  await pipeline(createReadStream(file), res)
}
