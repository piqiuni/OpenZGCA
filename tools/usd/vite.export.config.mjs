import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'

function exportIngestPlugin() {
  return {
    name: 'openzgca-usd-export-ingest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/__export/')) return next()
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end('Method Not Allowed')
          return
        }
        const stageDir = process.env.OPENZGCA_EXPORT_STAGE
        if (!stageDir) {
          res.statusCode = 500
          res.end('Missing OPENZGCA_EXPORT_STAGE')
          return
        }
        const parsed = new URL(req.url, 'http://127.0.0.1')
        const chunks = []
        req.on('data', c => chunks.push(c))
        req.on('end', () => {
          try {
            const buf = Buffer.concat(chunks)
            if (parsed.pathname === '/__export/texture') {
              const name = path.basename(parsed.searchParams.get('name') || 'tex.png')
              const dir = path.join(stageDir, 'textures')
              fs.mkdirSync(dir, { recursive: true })
              fs.writeFileSync(path.join(dir, name), buf)
            } else if (parsed.pathname === '/__export/batch') {
              const id = path.basename(parsed.searchParams.get('id') || 'b_0000')
              const dir = path.join(stageDir, 'batches')
              fs.mkdirSync(dir, { recursive: true })
              fs.writeFileSync(path.join(dir, `${id}.bin`), buf)
            } else if (parsed.pathname === '/__export/meta') {
              fs.writeFileSync(path.join(stageDir, 'meta.json'), buf)
            } else if (parsed.pathname === '/__export/done') {
              fs.writeFileSync(path.join(stageDir, 'done.json'), buf)
            } else {
              res.statusCode = 404
              res.end('Not Found')
              return
            }
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end('{"ok":true}')
          } catch (err) {
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
          }
        })
        req.on('error', err => {
          res.statusCode = 500
          res.end(String(err?.message || err))
        })
      })
    },
  }
}

export default defineConfig({
  root: process.cwd(),
  appType: 'mpa',
  plugins: [exportIngestPlugin()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.OPENZGCA_EXPORT_PORT || 4199),
    strictPort: false,
  },
  logLevel: 'warn',
})
