import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { games, validateGameManifest } from '../src/games/registry.js'
import { templates, reserved } from '../src/games/catalog.js'

export async function createGame({ template, name, title }, base = resolve(import.meta.dirname, '../src/games')) {
  if (!Object.hasOwn(templates, template)) throw Error(`可选模板：${Object.keys(templates).join('、')}`)
  if (!name || reserved.includes(name) || games.some(g => g.id === name) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(name)) throw Error('名称为空、保留或已被使用')
  const info = { title: title || name, category: templates[template], tagline: `基于${templates[template]}模板`, controls: '见游戏内操作' }
  validateGameManifest({ ...info, id: name, kind: 'module', mount() {} })
  const target = join(base, 'community', name)
  await mkdir(join(base, 'community'), { recursive: true })
  await mkdir(target)
  const templateDir = resolve(import.meta.dirname, '../src/games/templates', template)
  try {
    // Copy individual entries after exclusive mkdir(target) so Node 24.24+ does not throw ERR_FS_CP_EEXIST.
    for (const entry of await readdir(templateDir)) {
      await cp(join(templateDir, entry), join(target, entry), { recursive: true, force: false, errorOnExist: true })
    }
    await writeFile(join(target, 'game.json'), JSON.stringify(info, null, 2) + '\n', { flag: 'wx' })
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return target
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { template: {type:'string'}, name: {type:'string'}, title: {type:'string'} } })
    console.log(`已创建 ${await createGame(values)}\n运行 npm run dev，打开 #play/${values.name}`)
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '目录已存在，未覆盖原文件。' : error.message)
    process.exitCode = 1
  }
}
