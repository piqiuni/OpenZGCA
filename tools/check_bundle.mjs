import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '..')
const output = await mkdtemp(join(tmpdir(), 'openzgca-bundle-'))
const kb = bytes => Math.round(bytes / 1024 * 10) / 10
const mb = bytes => Math.round(bytes / 1024) / 1000

async function size(path) {
  const bytes = await readFile(path)
  return { bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length }
}

try {
  await build({
    root,
    envFile: false,
    logLevel: 'warn',
    build: { outDir: output, emptyOutDir: true, copyPublicDir: false, manifest: true },
  })
  const manifest = JSON.parse(await readFile(join(output, '.vite', 'manifest.json'), 'utf8'))
  const entry = manifest['index.html']
  const scene = manifest['src/maps/zgca/scene.js'] || Object.values(manifest).find(item => item.name === 'scene' && item.isDynamicEntry)
  assert(entry, '构建清单缺少 index.html')
  assert(scene, '构建清单缺少校园场景入口')
  const entryJs = await size(join(output, entry.file))
  const sceneJs = await size(join(output, scene.file))
  const css = []
  for (const path of entry.css || []) css.push(await size(join(output, path)))
  const entryCss = css.reduce((sum, item) => sum + item.gzip, 0)
  const criticalJs = entryJs.gzip + sceneJs.gzip
  const assets = await readdir(join(output, 'assets'))
  let wasm = 0
  for (const name of assets.filter(name => name.endsWith('.wasm'))) {
    wasm = Math.max(wasm, (await size(join(output, 'assets', name))).gzip)
  }
  assert(entryJs.gzip <= 400 * 1024, `入口 JS gzip ${kb(entryJs.gzip)} KiB 超过 400 KiB`)
  assert(entryCss <= 30 * 1024, `入口 CSS gzip ${kb(entryCss)} KiB 超过 30 KiB`)
  assert(criticalJs <= 1.25 * 1024 * 1024, `入口与校园场景 JS gzip ${mb(criticalJs)} MB 超过 1.25 MB`)
  assert(wasm === 0 || wasm <= 750 * 1024, `WASM gzip ${kb(wasm)} KiB 超过 750 KiB`)
  console.log(`bundle budget OK: entry ${kb(entryJs.gzip)} KiB gzip, CSS ${kb(entryCss)} KiB gzip, ` +
    `campus ${mb(criticalJs)} MB gzip, WASM ${kb(wasm)} KiB gzip`)
} finally {
  await rm(output, { recursive: true, force: true })
}
