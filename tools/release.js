import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { build as esbuild } from 'esbuild'
import { build } from 'vite'
import { printFiles } from '../server/print-catalog.js'

const root = resolve(import.meta.dirname, '..')
const { name, version, dependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const release = join(root, 'release')
const filename = `OpenZGCA-${version}.zip`
const candidate = join(release, `${randomUUID()}.zip`)
const temp = await mkdtemp(join(tmpdir(), 'openzgca-'))
const stage = join(temp, 'package')

const SERVER_SRC_MODULES = [
  'src/desk-config.js',
  'src/floor-layout.js',
  'src/spatial-transform.js',
  'src/scene-patch.js',
  ...['c5-plan', 'c8-plan', 'court-levels', 'joyPlan', 'region-plan', 'sky-plan', 'registration']
    .map(mod => `src/maps/zgca/model/src/${mod}.js`),
]
const EXTRACTOR_TEX_ASSETS = [
  'road.webp', 'lawn.webp', 'region-color.webp',
  'mark-plaque.webp', 'mark-academy.webp', 'mark-a.webp', 'mark-i.webp',
].map(file => `src/maps/zgca/model/src/${file}`)
const GAME_ENGINES = ['drive', 'fpv', 'rimefall', 'survival']
const DESK_ASSETS = [
  'alarm_clock_01.glb', 'binder_notebook.glb', 'book_encyclopedia_set_01.glb', 'Camera_01.glb',
  'gamepad.glb', 'potted_plant_01.glb', 'potted_plant_04.glb', 'standing_picture_frame_01.glb',
  'stationery_supplies.glb', 'tea_set_01.glb', 'README.md', 'sources.json',
].map(file => `desk-assets/${file}`)
const WALK_PEOPLE = ['walker.glb', 'hiker.glb', 'older.glb', 'CREDITS.md'].map(file => `walk-people/${file}`)
const DRIVE_ASSETS = [
  'draco/draco_decoder.js', 'draco/draco_decoder.wasm', 'draco/draco_wasm_wrapper.js',
  'models/ferrari.glb', 'models/911.glb',
].map(file => `games-assets/drive/${file}`)

async function copy(source, target = source) {
  const destination = join(stage, target)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(join(root, source), destination)
}

async function copyPackageLicense(pkg) {
  const candidates = pkg === '2048-engine'
    ? ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'package.json']
    : ['LICENSE', 'LICENSE.md', 'LICENSE.txt']
  for (const notice of candidates) {
    const srcPath = join(root, 'node_modules', pkg, notice)
    try {
      await access(srcPath)
      await copy(`node_modules/${pkg}/${notice}`, `licenses/${pkg}/${notice}`)
      return notice
    } catch { /* try next candidate */ }
  }
  throw new Error(`Missing license notice for npm package ${pkg}`)
}

async function includeDirectory(dir, extension) {
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || /^(?:tests?|__tests__)$/.test(entry.name)) continue
    const file = join(dir, entry.name)
    if (entry.isDirectory()) await includeDirectory(file, extension)
    if (!entry.isFile() || !file.endsWith(extension) || /\.(?:spec|test)\.js$/.test(file)) continue
    if (extension === '.md') await includeDocument(file)
    else await copy(file)
  }
}

async function includeDocument(file) {
  const text = (await readFile(join(root, file), 'utf8'))
    .replace(/!\[([^\]]*)\]\((src\/[^)]+\.webp)\)/g, '![$1](https://raw.githubusercontent.com/piqiuni/OpenZGCA/main/$2)')
    .replaceAll('](public/templates/', '](dist/templates/')
    .replaceAll('](src/maps/', '](licenses/maps/')
    .replaceAll('](../src/maps/', '](../licenses/maps/')
    .replace(/'[^'\r\n]*[\\/]blender\.exe'/gi, 'blender')
    .replace(/'[a-z]:[\\/][^'\r\n]*\.blend'/gi, '$env:OPENZGCA_DORM_SOURCE')
  if (/\b[a-z]:[\\/]|\/(?:Users|home)\/[^/]+\//i.test(text)) {
    throw new Error(`Remove local source paths from ${file} before packaging`)
  }
  await mkdir(dirname(join(stage, file)), { recursive: true })
  await writeFile(join(stage, file), text)
}

try {
  await mkdir(stage)
  await includeDirectory('server', '.js')
  await includeDirectory('server', '.py')
  for (const file of SERVER_SRC_MODULES) await copy(file)
  for (const file of EXTRACTOR_TEX_ASSETS) await copy(file)
  await mkdir(join(stage, 'tools'), { recursive: true })
  await esbuild({
    entryPoints: [join(root, 'tools/extract_base_scene.mjs')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    outfile: join(stage, 'tools/extract_base_scene.mjs'),
  })
  for (const file of [
    'server/start.js', 'server/static.js', 'server/guest.js', 'server/model.js', 'server/media.js',
    'server/storage-layout.js', 'server/backup.js', 'server/redact_media.py',
    'tools/extract_base_scene.mjs',
  ]) {
    await access(join(stage, file))
  }
  await includeDirectory('docs', '.md')
  await includeDocument('README.md')
  await copy('LICENSE')
  for (const path of [
    'LICENSE', 'zgca/CREDITS.md', 'zgca/model/CREDITS.md',
    'zgca/model/EZ-TREE-LICENSE.txt', 'zgca/model/THREE-LICENSE.txt',
  ]) await copy(`src/maps/${path}`, `licenses/maps/${path}`)

  const bundledNotices = new Map()
  for (const pkg of [...Object.keys(dependencies), '@gltf-transform/core', 'property-graph']) {
    bundledNotices.set(pkg, await copyPackageLicense(pkg))
  }
  for (const engine of GAME_ENGINES) {
    await copy(`src/games/engines/${engine}/LICENSE`, `licenses/games-engines/${engine}/LICENSE`)
  }
  await copy('public/walk-people/CREDITS.md', 'licenses/assets/walk-people-CREDITS.md')
  await copy('public/desk-assets/README.md', 'licenses/assets/desk-assets-README.md')
  await copy('public/desk-assets/sources.json', 'licenses/assets/desk-assets-sources.json')
  const dracoReadme = await readFile(join(root, 'node_modules/three/examples/jsm/libs/draco/README.md'), 'utf8').catch(() => '')
  await mkdir(join(stage, 'licenses/draco'), { recursive: true })
  await writeFile(join(stage, 'licenses/draco/LICENSE'), [
    'Google Draco 3D Data Compression (dist/games-assets/drive/draco/*)',
    'Copyright 2016 The Draco Authors.',
    'Licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0).',
    'Source: https://github.com/google/draco (bundled via Three.js examples/jsm/libs/draco/gltf/).',
    '',
    dracoReadme.trim(),
    '',
  ].join('\n'))
  await writeFile(join(stage, 'licenses/THIRD_PARTY_NOTICES.md'), [
    '# Third-Party Notices',
    '',
    'OpenZGCA source code is licensed under the MIT License (see `LICENSE`).',
    'Distributed third-party libraries, engines, decoders, and 3D assets remain under their own licenses:',
    '',
    '## npm Dependencies & Bundled Extractor Libraries',
    ...[...bundledNotices.entries()].map(([pkg, notice]) => `- \`${pkg}\`: \`licenses/${pkg}/${notice}\``),
    '',
    '## Campus Maps & Procedural Textures',
    '- See `licenses/maps/LICENSE`, `licenses/maps/zgca/CREDITS.md`, `licenses/maps/zgca/model/CREDITS.md`, `licenses/maps/zgca/model/EZ-TREE-LICENSE.txt`, and `licenses/maps/zgca/model/THREE-LICENSE.txt`.',
    '',
    '## Game Engines (`src/games/engines/`)',
    ...GAME_ENGINES.map(engine => `- \`${engine}\`: \`licenses/games-engines/${engine}/LICENSE\``),
    '',
    '## Decoders & Public 3D Assets (`dist/`)',
    '- Google Draco decoder (`dist/games-assets/drive/draco/*`): Apache-2.0 — see `licenses/draco/LICENSE`.',
    '- `dist/games-assets/drive/models/ferrari.glb`: Ferrari 458 Italia by vicent091036 (via Three.js examples), **CC BY 4.0** (PBR tuned; wheels & steering bound to physics). See `licenses/games-engines/drive/LICENSE`.',
    '- `dist/games-assets/drive/models/911.glb`: Porsche 911 Carrera 4S by Karol Miklas (Sketchfab), **CC BY-SA 4.0** (recoloured; axle split into left/right wheels; ShareAlike applies to the adapted `911.glb` model file). See `licenses/games-engines/drive/LICENSE`.',
    '- `elantra_n.glb` (CC BY-NC 4.0) is intentionally excluded from OpenZGCA distributions.',
    '- `dist/walk-people/*.glb`: Grab3D characters (**CC0 1.0**) — see `licenses/assets/walk-people-CREDITS.md`.',
    '- `dist/desk-assets/*.glb`: Poly Haven props (**CC0 1.0**) — see `licenses/assets/desk-assets-README.md` and `licenses/assets/desk-assets-sources.json`.',
    '',
  ].join('\n'))

  const manifest = {
    name, version, private: true, type: 'module',
    engines: { node: '>=24' }, scripts: {
      start: 'node server/start.js',
      'start:community': 'node server/start.js --mode=community',
      'data:backup': 'node server/backup.js backup',
      'data:restore': 'node server/backup.js restore',
    },
  }
  await writeFile(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')

  // Copy approved public assets before vite build so openzgca-precompress generates .br/.gz sidecars for them.
  // Keep previous builds and unrelated/private files in public/ out of the distribution.
  const publicAssets = [
    'mark.svg',
    'dorm/render.webp',
    'dorm/c3-public.glb',
    'tutorial/co-building-tutorial.mp4',
    'surroundings/zgca-exterior-s224.glb',
    ...printFiles,
    ...WALK_PEOPLE,
    ...DESK_ASSETS,
    ...DRIVE_ASSETS,
    ...['desk-single','desk-row3','meeting-c8'].flatMap(name => ['zip','glb'].map(ext => `templates/${name}.${ext}`)),
    ...['asset-v1','c3-dorm-v1'].flatMap(name => ['zip','json','txt'].map(ext => `templates/${name}.${ext}`)),
  ]
  if (process.env.OPENZGCA_INCLUDE_INDOOR === '1') publicAssets.push('dorm/room.glb')
  for (const path of publicAssets) {
    await copy(`public/${path}`, `dist/${path}`)
  }

  await build({
    root, envFile: false,
    define: { 'import.meta.env.OPENZGCA_RENDER_ONLY': JSON.stringify(process.env.OPENZGCA_INCLUDE_INDOOR !== '1') },
    build: { outDir: join(stage, 'dist'), emptyOutDir: false, copyPublicDir: false, sourcemap: false },
  })
  await access(join(stage, 'dist/index.html'))

  const tar = process.platform === 'win32' ? 'tar.exe' : 'bsdtar'
  const archive = join(temp, filename)
  execFileSync(tar, ['-acf', `../${filename}`, ...await readdir(stage)], { cwd: stage })
  execFileSync(tar, ['-tf', filename], { cwd: temp })
  const hash = createHash('sha256').update(await readFile(archive)).digest('hex')
  // The temporary build may live on another volume. Replace only after a full copy.
  await mkdir(release, { recursive: true })
  await copyFile(archive, candidate)
  await rename(candidate, join(release, filename))
  console.log(`release/${filename}\nSHA256 ${hash}`)
} finally {
  await rm(candidate, { force: true })
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
