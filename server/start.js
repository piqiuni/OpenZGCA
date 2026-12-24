import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { createAuth, publicConfig } from './auth.js'
import { buildCommunityServer } from './guest.js'
import { createApi } from './local.js'
import { serve } from './static.js'

export { serve }

const modes = new Set(['local', 'community', 'public'])

export function runtimeMode(argv = process.argv.slice(2), env = process.env) {
  const cli = argv.find(value => value.startsWith('--mode='))?.slice('--mode='.length).trim().toLowerCase()
  const configured = env.OPENZGCA_MODE?.trim().toLowerCase()
  if (cli && configured && cli !== configured) throw new Error('--mode and OPENZGCA_MODE disagree')
  const selected = configured || cli
  if (selected && !modes.has(selected)) throw new Error('OPENZGCA_MODE must be local, community or public')
  if (selected && selected !== 'public' && env.OPENZGCA_PUBLIC === '1') {
    throw new Error('OPENZGCA_PUBLIC=1 conflicts with the selected runtime mode')
  }
  return selected || (env.OPENZGCA_PUBLIC === '1' ? 'public' : 'local')
}

export async function buildServer(root, config, request = fetch) {
  const dist = await realpath(join(root, 'dist'))
  const data = config ? join(root, '.local', 'public') : join(root, '.local')
  const auth = config ? createAuth(data, config, request) : null
  const api = createApi(data, auth, console, config ? 'public' : 'local')
  const host = config && new URL(config.origin).host
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'SAMEORIGIN')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=()')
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
  server.headersTimeout = 15_000
  server.requestTimeout = 300_000
  return server
}

if (import.meta.main) {
  const mode = runtimeMode()
  const config = mode === 'public' ? publicConfig({ ...process.env, OPENZGCA_PUBLIC: '1' }) : null
  const port = Number(process.env.PORT || 4173)
  const host = (config || mode === 'community') && process.env.HOST || '127.0.0.1'
  const root = resolve(import.meta.dirname, '..')
  const server = mode === 'community' ? await buildCommunityServer(root) : await buildServer(root, config)
  server.headersTimeout = 15_000
  server.requestTimeout = 300_000
  const label = mode === 'community' ? 'community' : config ? config.origin : 'local'
  server.listen(port, host, () => {
    console.log(`OpenZGCA ${label} listening at http://${host}:${server.address().port}`)
  })
  let closing = false
  function shutdown(signal) {
    if (closing) return
    closing = true
    console.log(`OpenZGCA ${label} shutting down (${signal})`)
    const timer = setTimeout(() => {
      server.closeAllConnections?.()
      process.exitCode = 1
    }, 10_000)
    timer.unref()
    server.close(error => {
      clearTimeout(timer)
      process.exitCode = error ? 1 : 0
    })
    server.closeIdleConnections?.()
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'))
  process.once('SIGINT', () => shutdown('SIGINT'))
}
