import { defineConfig } from 'vite'
import { groundPacking } from './tools/ground-packing.mjs'
import { existsSync, realpathSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress as brotliCb, constants as zlibConstants, gzip as gzipCb } from 'node:zlib'
import localApi from './server/local.js'
import { guestHandler, guestHost } from './server/guest.js'

const brotliCompress = promisify(brotliCb)
const gzipCompress = promisify(gzipCb)
const precompressExts = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.md', '.glb', '.stl', '.wasm'])
const textExts = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.md'])

function collectCampusCritical(bundle) {
  const files = new Set()
  function collect(chunk) {
    if (chunk?.type !== 'chunk' || files.has(chunk.fileName)) return
    files.add(chunk.fileName)
    for (const css of chunk.viteMetadata?.importedCss || []) files.add(css)
    for (const dependency of chunk.imports || []) collect(bundle[dependency])
  }
  const entry = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.isEntry)
  if (entry) collect(entry)
  for (const name of ['explorer', 'scene']) {
    const root = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.name === name)
    if (root) collect(root)
  }
  files.add('index.html')
  return files
}

const community = process.env.OPENZGCA_GUEST !== '0'
function installGuest(server) {
  const { root, build } = server.config
  const output = resolve(root,build.outDir)
  const dist = existsSync(output) ? realpathSync(output) : output
  server.middlewares.use(guestHandler(root,dist))
}

const local = {
  host: '127.0.0.1',
  port: 4188,
  strictPort: true,
  allowedHosts: community ? [guestHost] : [],
}
export default defineConfig({
  define: { 'import.meta.env.OPENZGCA_COMMUNITY': JSON.stringify(community) },
  plugins: [groundPacking, {
    name: 'openzgca-campus-preload',
    apply: 'build',
    transformIndexHtml(html, { bundle }) {
      // Follow only static dependencies. Other routes must not pay for the campus.
      const files = new Set()
      function collect(chunk) {
        if (chunk?.type !== 'chunk' || chunk.isEntry || files.has(chunk.fileName)) return
        files.add(chunk.fileName)
        for (const dependency of chunk.imports) collect(bundle[dependency])
      }
      for (const name of ['explorer', 'scene']) {
        const root = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.name === name)
        if (!root) throw new Error(`Missing campus preload chunk: ${name}`)
        collect(root)
      }
      // Let surfaces.js request textures after the scene modules have bandwidth.
      // Run after route classification but before a stylesheet can block this script.
      const marker = '<!-- campus-preload -->'
      if (!html.includes(marker)) throw new Error('Missing campus preload marker')
      return html.replace(marker, `<script>if(!document.documentElement.matches('.route-room,.route-non-campus')) {
          for (const file of ${JSON.stringify([...files])}) {
            const link=document.createElement('link')
            link.rel='modulepreload'; link.crossOrigin='anonymous'; link.href='/'+file
            document.head.append(link)
          }
        }</script>`)
    },
  }, {
    name: 'openzgca-precompress',
    apply: 'build',
    async writeBundle(outputOptions, bundle) {
      if (process.env.OPENZGCA_SKIP_PRECOMPRESS === '1') return
      const outDir = outputOptions.dir || resolve(process.cwd(), 'dist')
      const criticalFiles = collectCampusCritical(bundle)
      const nameSet = new Set(Object.keys(bundle).filter(name => precompressExts.has(extname(name).toLowerCase())))
      // Precompress bundle files, ES worker sub-chunks, and copied public assets in dist/
      // so static.js serves prebuilt .br/.gz sidecars with zero runtime CPU/RAM overhead.
      async function scanOutDir(relDir) {
        const abs = join(outDir, relDir)
        let entries
        try { entries = await readdir(abs, { withFileTypes: true }) } catch { return }
        for (const entry of entries) {
          const nextRel = relDir ? `${relDir}/${entry.name}` : entry.name
          if (entry.isDirectory()) {
            await scanOutDir(nextRel)
          } else if (entry.isFile()) {
            const ext = extname(entry.name).toLowerCase()
            if (ext !== '.br' && ext !== '.gz' && precompressExts.has(ext)) nameSet.add(nextRel)
          }
        }
      }
      await scanOutDir('')
      const names = [...nameSet]
      const concurrency = 4
      let next = 0
      async function sidecarFresh(srcPath, sidecarPath, srcMtimeMs) {
        try {
          const s = await stat(sidecarPath)
          return s.isFile() && s.size > 0 && s.mtimeMs >= srcMtimeMs - 1000
        } catch {
          return false
        }
      }
      async function worker() {
        while (next < names.length) {
          const name = names[next++]
          const filePath = join(outDir, name)
          const srcMeta = await stat(filePath)
          if (srcMeta.size < 1024) continue
          const ext = extname(name).toLowerCase()
          const [hasBr, hasGz] = await Promise.all([
            sidecarFresh(filePath, `${filePath}.br`, srcMeta.mtimeMs),
            sidecarFresh(filePath, `${filePath}.gz`, srcMeta.mtimeMs),
          ])
          if (hasBr && hasGz) continue
          const raw = await readFile(filePath)
          const isText = textExts.has(ext)
          const isCritical = criticalFiles.has(name)
          const brQuality = isCritical && raw.length <= 750 * 1024
            ? 11
            : isText && raw.length <= 512 * 1024
              ? 8
              : 6
          const [brBuf, gzBuf] = await Promise.all([
            hasBr ? null : brotliCompress(raw, {
              params: {
                [zlibConstants.BROTLI_PARAM_QUALITY]: brQuality,
                [zlibConstants.BROTLI_PARAM_MODE]: isText
                  ? zlibConstants.BROTLI_MODE_TEXT
                  : zlibConstants.BROTLI_MODE_GENERIC,
                [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length,
              },
            }),
            hasGz ? null : gzipCompress(raw, { level: 9 }),
          ])
          const writes = []
          if (brBuf && brBuf.length < raw.length) writes.push(writeFile(`${filePath}.br`, brBuf))
          if (gzBuf && gzBuf.length < raw.length) writes.push(writeFile(`${filePath}.gz`, gzBuf))
          if (writes.length) await Promise.all(writes)
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker))
    },
  }, community && {
    name:'openzgca-temporary-community',
    configureServer:installGuest,
    configurePreviewServer:installGuest,
  }, localApi()],
  // Node 24.13 on Windows can abort when removing the previous build in a Unicode path.
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll('\\', '/')
          if (normalized.includes('/node_modules/three/')) return 'worker-three'
          if (normalized.endsWith('/ground-deferred.js') || normalized.endsWith('/registered-ground.json')) return 'worker-ground'
        },
      },
    },
  },
  build: {
    emptyOutDir: process.platform !== 'win32',
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep optional loaders, exporters and editing controls in their consuming routes.
          const normalized = id.replaceAll('\\', '/')
          if (normalized.endsWith('/node_modules/three/build/three.core.js')) return 'three-core'
          if (normalized.endsWith('/node_modules/three/build/three.module.js')) return 'three-renderer'
        },
      },
    },
  },
  server: local,
  preview: local,
})
