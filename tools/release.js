import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { build } from 'vite'
import { printFiles } from '../server/print-catalog.js'

const root = resolve(import.meta.dirname, '..')
const { name, version, dependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const release = join(root, 'release')
const filename = `OpenZGCA-${version}.zip`
const candidate = join(release, `${randomUUID()}.zip`)
const temp = await mkdtemp(join(tmpdir(), 'openzgca-'))
const stage = join(temp, 'package')

async function copy(source, target = source) {
  const destination = join(stage, target)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(join(root, source), destination)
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
  await copy('src/desk-config.js')
  await copy('src/floor-layout.js')
  for (const name of ['c5-plan','c8-plan','court-levels','joyPlan','region-plan','sky-plan']) {
    await copy(`src/maps/zgca/model/src/${name}.js`)
  }
  for (const file of [
    'server/start.js', 'server/static.js', 'server/guest.js', 'server/model.js', 'server/media.js',
    'server/storage-layout.js', 'server/backup.js', 'server/redact_media.py',
  ]) {
    await access(join(stage, file))
  }
  await includeDirectory('docs', '.md')
  await includeDocument('README.md')
  for (const path of [
    'LICENSE', 'zgca/CREDITS.md', 'zgca/model/CREDITS.md',
    'zgca/model/EZ-TREE-LICENSE.txt', 'zgca/model/THREE-LICENSE.txt',
  ]) await copy(`src/maps/${path}`, `licenses/maps/${path}`)
  for (const pkg of Object.keys(dependencies)) {
    // 2048-engine 0.1.1 ships its author and ISC declaration only in package.json.
    const notice = pkg === '2048-engine' ? 'package.json' : 'LICENSE'
    await copy(`node_modules/${pkg}/${notice}`, `licenses/${pkg}/${notice}`)
  }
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

  // Keep previous builds and unrelated files in public/ out of the distribution.
  await build({
    root, envFile: false,
    define: { 'import.meta.env.OPENZGCA_RENDER_ONLY': JSON.stringify(process.env.OPENZGCA_INCLUDE_INDOOR !== '1') },
    build: { outDir: join(stage, 'dist'), emptyOutDir: false, copyPublicDir: false, sourcemap: false },
  })
  // Include the approved reusable desk templates, but exclude private room models by default.
  const publicAssets = ['mark.svg', 'dorm/render.webp', 'dorm/c3-public.glb', ...printFiles,
    ...['desk-single','desk-row3','meeting-c8'].flatMap(name => ['zip','glb'].map(ext => `templates/${name}.${ext}`)),
    ...['asset-v1','c3-dorm-v1'].flatMap(name => ['zip','json','txt'].map(ext => `templates/${name}.${ext}`))]
  if (process.env.OPENZGCA_INCLUDE_INDOOR === '1') publicAssets.push('dorm/room.glb')
  for (const path of publicAssets) {
    await copy(`public/${path}`, `dist/${path}`)
  }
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
