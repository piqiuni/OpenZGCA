import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative } from 'node:path'
import { pipeline } from 'node:stream/promises'

const types = {
  '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.stl': 'model/stl',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webm': 'video/webm', '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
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
  res.writeHead(200, {
    'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': meta.size,
    'Cache-Control': /^\/assets\/[^/]+-[\w-]{8,}\./.test(name) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  await pipeline(createReadStream(file), res)
}
