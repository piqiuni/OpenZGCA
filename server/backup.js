import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { storageMode } from './storage-layout.js'

const format = 'openzgca-backup/1'
const manifestName = 'manifest.json'
const checksumName = 'manifest.sha256'
const transient = /\.(?:tmp|redacted)$/i

function fail(message) {
  throw Error(message)
}

function inside(parent, target) {
  const path = relative(parent, target)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

async function optionalStat(path) {
  try {
    return await lstat(path)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function digest(path) {
  const hash = createHash('sha256')
  const stream = createReadStream(path)
  let size = 0
  for await (const chunk of stream) {
    hash.update(chunk)
    size += chunk.length
  }
  return { size, sha256: hash.digest('hex') }
}

async function collect(source, stores) {
  const files = []
  async function visit(relativePath) {
    const absolute = join(source, relativePath)
    const meta = await optionalStat(absolute)
    if (!meta) return
    if (meta.isSymbolicLink()) fail(`备份不接受符号链接：${relativePath}`)
    if (meta.isFile()) {
      if (!transient.test(relativePath)) files.push(relativePath.replaceAll('\\', '/'))
      return
    }
    if (!meta.isDirectory()) fail(`不支持的数据类型：${relativePath}`)
    for (const entry of await readdir(absolute)) await visit(join(relativePath, entry))
  }
  for (const store of stores) await visit(store)
  return files.sort()
}

function allowedPath(path, stores) {
  if (typeof path !== 'string' || !path || path.includes('\\') || path.startsWith('/') ||
      path.split('/').some(part => !part || part === '.' || part === '..')) return false
  return stores.some(store => path === store || path.startsWith(`${store}/`))
}

async function manifestDigest(directory) {
  const bytes = await readFile(join(directory, manifestName))
  return createHash('sha256').update(bytes).digest('hex')
}

async function json(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== null) return fallback
    throw error
  }
}

async function references(data) {
  const missing = []
  const tasks = await json(join(data, 'tasks.json'), [])
  if (!Array.isArray(tasks)) fail('tasks.json 顶层必须是数组')
  for (const task of tasks) {
    for (const file of task.files || []) {
      const match = typeof file.url === 'string' && file.url.match(/^\/api\/files\/([\w-]+)\/([\w-]+)$/)
      if (match && !await optionalStat(join(data, 'files', match[1], match[2]))) {
        missing.push(`任务 ${task.id} 的附件 ${match[2]} 不存在`)
      }
    }
  }
  const spaces = await json(join(data, 'spaces.json'), { changes: [], proposals: [] })
  for (const proposal of spaces.proposals || []) {
    for (const file of proposal.files || []) {
      const match = typeof file.url === 'string' && file.url.match(/^\/api\/spaces\/([\w-]+)\/images\/([\w-]+)$/)
      if (match && !await optionalStat(join(data, 'space-images', match[1], match[2]))) {
        missing.push(`空间记录 ${proposal.id} 的图片 ${match[2]} 不存在`)
      }
    }
  }
  const gallery = await json(join(data, 'example-media', 'index.json'), {})
  for (const [id, row] of Object.entries(gallery)) {
    for (const item of row.items || []) {
      if (!await optionalStat(join(data, 'example-media', item.key))) {
        missing.push(`示例素材 ${id} 的文件 ${item.key} 不存在`)
      }
    }
  }
  return missing
}

async function validateJson(data) {
  for (const file of ['tasks.json', 'spaces.json', 'claims.json', 'accounts.json', 'desks.json',
    'example-media/index.json']) {
    try {
      await json(join(data, file), null)
    } catch (error) {
      if (error.code !== 'ENOENT') fail(`${file} 无法解析：${error.message}`)
    }
  }
  const missing = await references(data)
  if (missing.length) fail(`数据引用不完整：\n- ${missing.join('\n- ')}`)
}

export async function createBackup({ source, output, mode, version = '' }) {
  const layout = storageMode(mode)
  const sourcePath = resolve(source)
  const outputPath = resolve(output)
  if (inside(sourcePath, outputPath)) fail('备份目录不能位于数据目录内')
  const sourceMeta = await optionalStat(sourcePath)
  if (!sourceMeta?.isDirectory()) fail('数据目录不存在或不是目录')
  if (await optionalStat(outputPath)) fail('备份输出目录已存在，请使用新的路径')
  const parent = dirname(outputPath)
  await mkdir(parent, { recursive: true })
  const partial = await mkdtemp(join(parent, `.${randomUUID()}.partial-`))
  try {
    const data = join(partial, 'data')
    await mkdir(data)
    const files = []
    let bytes = 0
    for (const path of await collect(sourcePath, layout.stores)) {
      const from = join(sourcePath, ...path.split('/'))
      const to = join(data, ...path.split('/'))
      const before = await digest(from)
      await mkdir(dirname(to), { recursive: true })
      await copyFile(from, to)
      const after = await digest(to)
      if (before.sha256 !== after.sha256 || before.size !== after.size) fail(`复制校验失败：${path}`)
      files.push({ path, ...after })
      bytes += after.size
    }
    await validateJson(data)
    if (await optionalStat(outputPath)) fail('备份输出目录已存在，请使用新的路径')
    const manifest = {
      format,
      mode,
      createdAt: new Date().toISOString(),
      application: { name: 'openzgca', version },
      stores: layout.stores,
      totals: { files: files.length, bytes },
      files,
    }
    const manifestText = JSON.stringify(manifest, null, 2) + '\n'
    await writeFile(join(partial, manifestName), manifestText)
    await writeFile(join(partial, checksumName), createHash('sha256').update(manifestText).digest('hex') + '\n')
    await rename(partial, outputPath)
    return manifest
  } catch (error) {
    await rm(partial, { recursive: true, force: true })
    throw error
  }
}

export async function verifyBackup(directory, { mode } = {}) {
  const root = resolve(directory)
  let manifest
  try {
    manifest = JSON.parse(await readFile(join(root, manifestName), 'utf8'))
  } catch (error) {
    fail(`无法读取备份清单：${error.message}`)
  }
  if (manifest?.format !== format) fail('不支持的备份格式')
  const layout = storageMode(manifest.mode)
  if (mode && manifest.mode !== mode) fail(`备份模式为 ${manifest.mode}，不是 ${mode}`)
  const expected = (await readFile(join(root, checksumName), 'utf8')).trim()
  if (await manifestDigest(root) !== expected) fail('manifest.json 的摘要不匹配')
  if (!Array.isArray(manifest.files)) fail('备份清单缺少文件列表')
  const data = join(root, 'data')
  const seen = new Set()
  for (const entry of manifest.files) {
    if (!entry || !allowedPath(entry.path, layout.stores)) fail(`清单包含越界路径：${entry?.path}`)
    if (seen.has(entry.path)) fail(`清单包含重复路径：${entry.path}`)
    seen.add(entry.path)
    const path = join(data, ...entry.path.split('/'))
    const meta = await optionalStat(path)
    if (!meta || !meta.isFile() || meta.isSymbolicLink()) fail(`备份文件不存在或类型异常：${entry.path}`)
    const actual = await digest(path)
    if (actual.size !== entry.size || actual.sha256 !== entry.sha256) fail(`备份文件摘要不匹配：${entry.path}`)
  }
  const actualFiles = await collect(data, layout.stores)
  if (actualFiles.length !== seen.size || actualFiles.some(path => !seen.has(path))) {
    fail('备份目录包含清单未登记的文件')
  }
  await validateJson(data)
  return manifest
}

export async function restoreBackup({ backup, target }) {
  const source = resolve(backup)
  const output = resolve(target)
  const manifest = await verifyBackup(source)
  if (await optionalStat(output)) fail('恢复目标已存在，请使用新的空路径')
  if (inside(source, output)) fail('恢复目录不能位于备份目录内')
  const parent = dirname(output)
  await mkdir(parent, { recursive: true })
  const partial = await mkdtemp(join(parent, `.${randomUUID()}.partial-`))
  try {
    for (const entry of manifest.files) {
      const from = join(source, 'data', ...entry.path.split('/'))
      const to = join(partial, ...entry.path.split('/'))
      await mkdir(dirname(to), { recursive: true })
      await copyFile(from, to)
      const copied = await digest(to)
      if (copied.sha256 !== entry.sha256 || copied.size !== entry.size) fail(`恢复校验失败：${entry.path}`)
    }
    if (await optionalStat(output)) fail('恢复目标已存在，请使用新的空路径')
    await rename(partial, output)
    return manifest
  } catch (error) {
    await rm(partial, { recursive: true, force: true })
    throw error
  }
}

function args(values) {
  const parsed = { positional: [] }
  for (let index = 0; index < values.length; index++) {
    const value = values[index]
    if (!value.startsWith('--')) parsed.positional.push(value)
    else {
      const [key, inline] = value.slice(2).split('=', 2)
      parsed[key] = inline ?? values[++index]
    }
  }
  return parsed
}

function packageVersion() {
  return readFile(new URL('../package.json', import.meta.url), 'utf8').then(text => JSON.parse(text).version)
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const options = args(rest)
  if (command === 'backup') {
    const mode = options.mode || fail('需要 --mode local|community|public')
    const layout = storageMode(mode)
    const source = options['data-dir'] || join(process.cwd(), ...layout.defaultPath.split('/'))
    const output = options.output || fail('需要 --output <新目录>')
    const manifest = await createBackup({ source, output, mode, version: await packageVersion() })
    console.log(`已备份 ${manifest.totals.files} 个文件，${manifest.totals.bytes} 字节：${resolve(output)}`)
  } else if (command === 'verify') {
    const backup = options.positional[0] || fail('需要备份目录')
    const manifest = await verifyBackup(backup, { mode: options.mode })
    console.log(`校验通过：${manifest.mode}，${manifest.totals.files} 个文件，${manifest.totals.bytes} 字节`)
  } else if (command === 'restore') {
    const backup = options.positional[0] || fail('需要备份目录')
    const target = options.target || fail('需要 --target <新目录>')
    const manifest = await restoreBackup({ backup, target })
    console.log(`已恢复 ${manifest.totals.files} 个文件：${resolve(target)}`)
  } else {
    fail('用法：node server/backup.js backup --mode <模式> --data-dir <目录> --output <新目录>\n' +
      '      node server/backup.js verify <备份目录> [--mode <模式>]\n' +
      '      node server/backup.js restore <备份目录> --target <新目录>')
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
