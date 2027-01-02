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
const rangeable = new Set(['.mp4', '.webm', '.wav', '.glb'])
const MIN_COMPRESS_BYTES = 1024
const MAX_CACHE_BYTES = 48 * 1024 * 1024
const MAX_HINTS_CACHE = 8
const compressedCache = new Map()
const earlyHintsCache = new Map()
const inflight = new Map()
let cachedBytes = 0

// RFC 9110 §14: a single `bytes=` range. Returns null when the header must be
// ignored (absent, malformed, multi-range), 'unsatisfiable' for 416, or {start,end}.
export function parseByteRange(header, size) {
  if (typeof header !== 'string') return null
  const match = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!match || (match[1] === '' && match[2] === '')) return null
  let start
  let end
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0) return 'unsatisfiable'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    if (match[2] !== '' && Number(match[2]) < start) return null
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  }
  if (start >= size) return 'unsatisfiable'
  return { start, end }
}

function cacheControlFor(name) {
  if (/^\/assets\/[^/]+-[\w-]{8,}\./.test(name)) return 'public, max-age=31536000, immutable'
  if (name === '/mark.svg' || name === '/favicon.ico') return 'public, max-age=86400, stale-while-revalidate=604800'
  if (/^\/surroundings\/[^/]+-s\d+\.glb$/.test(name) || /^\/games-assets\//.test(name)) return 'public, max-age=86400, stale-while-revalidate=604800'
  if (/^\/(?:dorm\/|print\/|desk-assets\/|surroundings\/|tutorial\/|templates\/.*\.(?:glb|zip|json|txt)$)/.test(name)) return 'public, max-age=600, stale-while-revalidate=86400'
  return 'no-cache'
}

function cdnCacheControlFor(name) {
  if (name === '/mark.svg' || name === '/favicon.ico') return 'public, max-age=604800, stale-while-revalidate=2592000'
  if (/^\/surroundings\/[^/]+-s\d+\.glb$/.test(name) || /^\/games-assets\//.test(name)) return 'public, max-age=604800, stale-while-revalidate=2592000'
  if (/^\/(?:dorm\/|print\/|desk-assets\/|surroundings\/|templates\/.*\.(?:glb|zip|json|txt)$)/.test(name)) return 'public, max-age=3600, stale-while-revalidate=86400'
  if (name === '/index.html') return 'public, max-age=300, stale-while-revalidate=3600'
  return null
}

function parseEarlyHints(html) {
  const hints = []
  const seen = new Set()
  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = match[1]
    if (!/\brel\s*=\s*(?:"stylesheet"|'stylesheet'|stylesheet(?=\s|$))/i.test(attrs)) continue
    const href = attrs.match(/\bhref\s*=\s*(?:"(\/assets\/[^"]+)"|'(\/assets\/[^']+)'|(\/assets\/[^\s>]+))/i)
    const url = href?.[1] || href?.[2] || href?.[3]
    if (!url || seen.has(url)) continue
    seen.add(url)
    const crossOrigin = /\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=\s|$)/i.test(attrs)
    hints.push(`<${url}>; rel=preload; as=style${crossOrigin ? '; crossorigin' : ''}`)
  }
  for (const match of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = match[1]
    if (!/\btype\s*=\s*(?:"module"|'module'|module(?=\s|$))/i.test(attrs)) continue
    const src = attrs.match(/\bsrc\s*=\s*(?:"(\/assets\/[^"]+)"|'(\/assets\/[^']+)'|(\/assets\/[^\s>]+))/i)
    const url = src?.[1] || src?.[2] || src?.[3]
    if (!url || seen.has(url)) continue
    seen.add(url)
    const crossOrigin = /\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=\s|$)/i.test(attrs)
    hints.push(`<${url}>; rel=modulepreload${crossOrigin ? '; crossorigin' : ''}`)
  }
  return hints.length ? hints.join(', ') : null
}

async function earlyHintsFor(file, meta) {
  const key = `${file}:${meta.size}:${Math.floor(meta.mtimeMs)}`
  if (earlyHintsCache.has(key)) {
    const val = earlyHintsCache.get(key)
    earlyHintsCache.delete(key)
    earlyHintsCache.set(key, val)
    return val
  }
  const html = await readFile(file, 'utf8')
  const val = parseEarlyHints(html)
  if (earlyHintsCache.size >= MAX_HINTS_CACHE) {
    earlyHintsCache.delete(earlyHintsCache.keys().next().value)
  }
  earlyHintsCache.set(key, val)
  return val
}

async function findPrecompressed(file, meta, encoding) {
  const candidate = `${file}.${encoding === 'br' ? 'br' : 'gz'}`
  try {
    const pre = await stat(candidate)
    if (pre.isFile() && pre.size > 0 && pre.size < meta.size && pre.mtimeMs >= meta.mtimeMs - 1000) {
      return { path: candidate, size: pre.size }
    }
  } catch {
    return null
  }
  return null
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
  const [root, file] = await Promise.all([realpath(dist), realpath(join(dist, name))])
  const rel = relative(root, file)
  if (isAbsolute(rel) || rel.startsWith('..')) return res.writeHead(404).end()
  const meta = await stat(file)
  if (!meta.isFile()) return res.writeHead(404).end()
  const ext = extname(file).toLowerCase()
  const contentType = types[ext] || 'application/octet-stream'
  const cacheControl = cacheControlFor(name)
  const cdnCacheControl = cdnCacheControlFor(name)
  const isHtmlEntry = name === '/index.html'
  const etag = `W/"${meta.size.toString(16)}-${Math.floor(meta.mtimeMs).toString(16)}"`
  const canCompress = compressible.has(ext) && meta.size >= MIN_COMPRESS_BYTES
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'ETag': etag,
  }
  if (cdnCacheControl) headers['CDN-Cache-Control'] = cdnCacheControl
  if (isHtmlEntry && cdnCacheControl) headers['Cloudflare-CDN-Cache-Control'] = cdnCacheControl
  if (canCompress) headers.Vary = 'Accept-Encoding'
  const canRange = rangeable.has(ext)
  if (canRange) headers['Accept-Ranges'] = 'bytes'
  if (etagMatches(req.headers['if-none-match'], etag)) {
    const notModifiedHeaders = {
      'Cache-Control': cacheControl,
      'ETag': etag,
      ...(cdnCacheControl ? { 'CDN-Cache-Control': cdnCacheControl } : {}),
      ...(isHtmlEntry && cdnCacheControl ? { 'Cloudflare-CDN-Cache-Control': cdnCacheControl } : {}),
      ...(canCompress ? { Vary: 'Accept-Encoding' } : {}),
    }
    return res.writeHead(304, notModifiedHeaders).end()
  }
  if (isHtmlEntry) {
    const linkHeader = await earlyHintsFor(file, meta)
    if (linkHeader) headers.Link = linkHeader
  }
  // Range responses are always uncompressed so offsets match the stored bytes.
  // A weak ETag can never satisfy If-Range, so any If-Range falls back to a full 200.
  if (canRange && req.headers.range && !req.headers['if-range']) {
    const range = parseByteRange(req.headers.range, meta.size)
    if (range === 'unsatisfiable') {
      return res.writeHead(416, { ...headers, 'Content-Range': `bytes */${meta.size}`, 'Content-Length': 0 }).end()
    }
    if (range) {
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${range.start}-${range.end}/${meta.size}`,
        'Content-Length': range.end - range.start + 1,
      })
      if (req.method === 'HEAD') return res.end()
      return await pipeline(createReadStream(file, { start: range.start, end: range.end }), res)
    }
  }
  const encoding = canCompress ? negotiateEncoding(req.headers['accept-encoding']) : null
  if (encoding) {
    const pre = await findPrecompressed(file, meta, encoding)
    if (pre) {
      res.writeHead(200, {
        ...headers,
        'Content-Encoding': encoding,
        'Content-Length': pre.size,
      })
      if (req.method === 'HEAD') return res.end()
      return await pipeline(createReadStream(pre.path), res)
    }
  }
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
