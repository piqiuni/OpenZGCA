import { games, validateGameManifest } from '../registry.js'
import { mountGame } from '../core/runtime.js'
import { templates, reserved } from '../catalog.js'
import { readDraft } from './tuning.js'

const examples = import.meta.glob('../templates/*/index.js', { import: 'default' })
const entries = import.meta.glob('../community/*/index.js', { import: 'default' })
const metadata = import.meta.glob('../community/*/game.json', { import: 'default', eager: true })

function moduleGame(id, details, load) {
  if (!load) throw Error(`Missing index.js for ${id}`)
  const manifest = { ...details, id, kind: 'module', mount: (root, ctx) => mountGame(root, { id, load }, ctx) }
  validateGameManifest(manifest)
  return manifest
}

export const library = [...games]
for (const [file, info] of Object.entries(metadata)) {
  const id = file.split('/').at(-2)
  if (reserved.includes(id) || library.some(game => game.id === id)) throw Error(`Duplicate game: ${id}`)
  library.push(moduleGame(id, { ...info, source: '社区作品', accent: '#226d85' }, entries[`../community/${id}/index.js`]))
}

export function example(id, config) {
  if (!Object.hasOwn(templates, id)) throw Error('Unknown template')
  const getTemplate = examples[`../templates/${id}/index.js`]
  // The title, download and every restart must use the same snapshot, even across tabs.
  const load = () => getTemplate().then(game => {
    config ??= readDraft(id, game.config)
    return game.configure(config)
  })
  return moduleGame(id, { title: templates[id], category: '游戏模板', tagline: templates[id], controls: '加载中…',
    async details() { return load() } }, load)
}
