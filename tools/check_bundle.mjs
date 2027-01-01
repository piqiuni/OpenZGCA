import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'

const root = resolve(import.meta.dirname, '..')
const output = await mkdtemp(join(tmpdir(), 'openzgca-bundle-'))
const kb = bytes => Math.round(bytes / 1024 * 10) / 10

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
  const explorer = manifest['src/view/explorer.js'] || Object.values(manifest).find(item => item.name === 'explorer' && item.isDynamicEntry)
  assert(entry, '构建清单缺少 index.html')
  assert(scene, '构建清单缺少校园场景入口')
  const entryJs = await size(join(output, entry.file))
  assert(explorer, '构建清单缺少校园浏览器入口')
  const html = await readFile(join(output, 'index.html'), 'utf8')
  const route = html.indexOf("classList.add('route-non-campus')")
  const preload = html.indexOf("link.rel='modulepreload'")
  assert(route >= 0 && preload > route &&
    preload < html.indexOf('rel="stylesheet"'), '校园预加载应在路由判断后、首个样式表前执行')
  assert(!explorer.css?.length, '校园浏览器不应等待额外的动态样式表')
  const css = []
  for (const path of entry.css || []) css.push(await size(join(output, path)))
  const entryCss = css.reduce((sum, item) => sum + item.gzip, 0)
  // The campus loads two dynamic roots at startup. Count their shared imports once.
  const scripts = new Set()
  function visit(chunk) {
    if (scripts.has(chunk.file)) return
    scripts.add(chunk.file)
    for (const key of chunk.imports || []) visit(manifest[key])
  }
  for (const chunk of [entry, explorer, scene]) visit(chunk)
  for (const [sourcePath, label] of [
    ['src/task-panels.js', '任务面板'],
    ['src/view/campus-walk.js', '第一人称步行'],
    ['src/maps/zgca/model/src/seminar.js', 'C7 研讨区'],
    ['node_modules/three/examples/jsm/controls/TransformControls.js', '预览变换控件'],
  ]) {
    const chunk = manifest[sourcePath]
    assert(chunk?.isDynamicEntry && !scripts.has(chunk.file) && !html.includes(chunk.file),
      `${label}应按需加载，不能合并到首屏或提前请求`)
  }
  let criticalJs = 0
  let criticalBr = 0
  for (const file of scripts) {
    const full = join(output, file)
    const info = await size(full)
    criticalJs += info.gzip
    if (info.bytes >= 1024) {
      await access(`${full}.br`)
      await access(`${full}.gz`)
      criticalBr += (await readFile(`${full}.br`)).length
    } else {
      criticalBr += info.bytes
    }
  }
  const assets = await readdir(join(output, 'assets'))
  let wasm = 0
  for (const name of assets.filter(name => name.endsWith('.wasm'))) {
    wasm = Math.max(wasm, (await size(join(output, 'assets', name))).gzip)
  }
  const chunks = []
  for (const name of assets.filter(name => name.endsWith('.js'))) {
    const full = join(output, 'assets', name)
    const info = await size(full)
    const worker = /\.worker-[\w-]+\.js$/.test(name)
    const br = info.bytes >= 1024 ? (await readFile(`${full}.br`)).length : info.bytes
    chunks.push({ name, worker, ...info, br })
  }
  chunks.sort((a, b) => b.bytes - a.bytes)
  const largeChunks = chunks.filter(chunk => chunk.bytes > 300 * 1024)
  if (largeChunks.length) {
    console.log('chunk report (raw / gzip / brotli):')
    for (const chunk of largeChunks) {
      console.log(`  ${chunk.name}${chunk.worker ? ' [worker]' : ''}: ` +
        `${kb(chunk.bytes)} / ${kb(chunk.gzip)} / ${kb(chunk.br)} KiB`)
    }
  }
  for (const chunk of chunks) {
    // The standalone print worker embeds the campus model; it never runs on the main thread.
    const limit = /^print-campus\.worker-[\w-]+\.js$/.test(chunk.name) ? 1_020_000 : 500_000
    assert(chunk.bytes <= limit, `${chunk.name}: ${chunk.bytes} bytes exceeds ${limit} byte budget`)
  }
  assert(entryJs.gzip <= 30 * 1024, `入口 JS gzip ${kb(entryJs.gzip)} KiB 超过 30 KiB`)
  assert(entryCss <= 30 * 1024, `入口 CSS gzip ${kb(entryCss)} KiB 超过 30 KiB`)
  assert(criticalJs <= 365 * 1024, `校园首屏 JS gzip ${kb(criticalJs)} KiB 超过 365 KiB`)
  assert(criticalBr <= 310 * 1024, `校园首屏 JS brotli ${kb(criticalBr)} KiB 超过 310 KiB`)
  assert(wasm === 0 || wasm <= 750 * 1024, `WASM gzip ${kb(wasm)} KiB 超过 750 KiB`)
  console.log(`bundle budget OK: entry ${kb(entryJs.gzip)} KiB gzip, CSS ${kb(entryCss)} KiB gzip, ` +
    `campus ${kb(criticalJs)} KiB gzip / ${kb(criticalBr)} KiB br (${scripts.size} scripts), WASM ${kb(wasm)} KiB gzip`)
} finally {
  await rm(output, { recursive: true, force: true })
}
