import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createAuth, publicConfig } from './auth.js'
import { createApi } from './local.js'

const types = {
  '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8', '.stl': 'model/stl',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webm': 'video/webm', '.mp4': 'video/mp4',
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

export async function buildServer(root, config, request = fetch) {
  const dist = await realpath(join(root, 'dist'))
  const data = config ? join(root, '.local', 'public') : join(root, '.local')
  const auth = config ? createAuth(data, config, request) : null
  const api = createApi(data, auth)
  const host = config && new URL(config.origin).host
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (config && (req.headers.host !== host ||
        (!['GET', 'HEAD'].includes(req.method) && req.headers.origin !== config.origin))) {
        return res.writeHead(403).end()
      }
      const path = req.url.split('?')[0]
      if (path.startsWith('/auth/')) {
        if (!auth) return res.writeHead(404).end()
        return await auth.route(req, res, path)
      }
      await api(req, res, () => serve(dist, path, req, res))
    } catch (error) {
      if (res.headersSent) return res.destroy()
      res.writeHead(['ENOENT', 'ENOTDIR'].includes(error.code) ? 404 : 500).end()
    }
  })
}

if (import.meta.main) {
  const config = publicConfig(process.env)
  const port = Number(process.env.PORT || 4173)
  const host = config && process.env.HOST || '127.0.0.1'
  const server = await buildServer(resolve(import.meta.dirname, '..'), config)
  server.listen(port, host, () => {
    console.log(`OpenZGCA ${config ? config.origin : 'local'} listening at http://${host}:${server.address().port}`)
  })
}
