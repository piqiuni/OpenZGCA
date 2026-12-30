import { mountGame } from './core/runtime.js'

const VALID_KINDS = new Set(['module', 'html'])
const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/

export function validateGameManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') throw new TypeError('Game manifest must be an object')
  if (!ID_PATTERN.test(manifest.id || '')) throw new TypeError(`Invalid game id: ${manifest.id}`)
  if (typeof manifest.title !== 'string' || !manifest.title.trim()) throw new TypeError(`Game ${manifest.id} missing title`)
  if (typeof manifest.category !== 'string' || !manifest.category.trim()) throw new TypeError(`Game ${manifest.id} missing category`)
  if (typeof manifest.tagline !== 'string' || !manifest.tagline.trim()) throw new TypeError(`Game ${manifest.id} missing tagline`)
  if (typeof manifest.controls !== 'string' || !manifest.controls.trim()) throw new TypeError(`Game ${manifest.id} missing controls`)
  if (!VALID_KINDS.has(manifest.kind)) throw new TypeError(`Game ${manifest.id} has invalid kind: ${manifest.kind}`)
  if (manifest.kind === 'module' && typeof manifest.mount !== 'function') {
    throw new TypeError(`Module game ${manifest.id} must provide a mount(container, ctx) function`)
  }
  if (manifest.kind === 'html' && !(manifest.htmlUrl == null ? ['pairs', 'find'].includes(manifest.mode) :
    manifest.mode == null && /^\/games\/[a-z0-9-]+\.html$/.test(manifest.htmlUrl))) {
    throw new TypeError(`HTML game ${manifest.id} must specify mode ('pairs' | 'find') or htmlUrl`)
  }
  return true
}

function arcade(id) {
  return (container, host) => mountGame(container, {
    id, load: async () => (await import('./builtin/arcade.js')).arcadeGames[id],
  }, host)
}

export const games = [
  {
    id: 'merge-2048',
    title: '数字叠叠',
    category: '益智',
    kind: 'module',
    tagline: '经典 2048 数字合成益智游戏，支持键盘方向键与触控滑动。',
    controls: '方向键 / WASD / 滑动',
    source: '益智小游戏',
    accent: '#0b8a72',
    mount: arcade('merge-2048'),
  },
  {
    id: 'star-miner',
    title: '星岩采集',
    category: '街机',
    kind: 'module',
    tagline: '看准角度释放抓钩，抓取矿岩与晶石挑战更高分数。',
    controls: '空格 / 点击画面释放抓钩',
    source: '街机小游戏',
    accent: '#28648f',
    mount: arcade('star-miner'),
  },
  {
    id: 'campus-pairs',
    title: '校园翻牌',
    category: '校园地标',
    kind: 'html',
    mode: 'pairs',
    tagline: '用真实校园地标卡片进行记忆翻牌配对，可自定义地标与导出离线 HTML。',
    controls: '鼠标 / 触控翻牌配对',
    source: '内置地标模板',
    accent: '#8a5d1c',
  },
  {
    id: 'campus-find',
    title: '限时找图',
    category: '校园地标',
    kind: 'html',
    mode: 'find',
    tagline: '根据地标名称或自定义线索快速寻找对应照片，可导出单文件分享。',
    controls: '按提示限时点击对应地标',
    source: '内置地标模板',
    accent: '#8c3f49',
  },
]

for (const manifest of games) validateGameManifest(manifest)
