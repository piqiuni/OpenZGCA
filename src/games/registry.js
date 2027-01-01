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

function campus3d(id, loader) {
  return (container, host) => mountGame(container, {
    id, load: async () => (await loader()).default,
  }, host)
}

export const games = [
  {
    id: 'campus-ski',
    title: '暴雪中关村 · C区雪坡',
    category: '三维校园',
    kind: 'module',
    tagline: '在真实中关村学院 C5/C9/C8 楼群与下沉地下广场 B1 之间架设风积雪坡，俯冲 17 米落差、飞跃中桥，移植 MIT Rimefall 骨骼滑手与雪声音频。',
    controls: 'W 加速 · A/D 刻滑转体 · S 甩雪刹车 · Space 蓄力起跳 · Shift/E 7种抓板 · C 切视角',
    source: '真实3D校园',
    accent: '#0284c7',
    mount: campus3d('campus-ski', () => import('./templates/ski/index.js')),
  },
  {
    id: 'campus-survival',
    title: '封锁线 · 末日搜刮囤货',
    category: '三维校园',
    kind: 'module',
    tagline: '写实过肩视角纯搜刮囤货生存！真人徒步角色探索学院 8 大物资点、黄昏薄雾与真实庇护所堆叠囤货、信号诱饵与沙袋铁丝网防线。',
    controls: 'WASD 移动 · 鼠标拖拽/Q/E 视角 · E 翻找 · Shift 冲刺 · C 潜行 · G 信号诱饵 · 1-5 建防线扩容',
    source: '真实3D校园',
    accent: '#b45309',
    mount: campus3d('campus-survival', () => import('./templates/survival/index.js')),
  },
  {
    id: 'campus-drive',
    title: '极速中关村 · 环校飙车 GP',
    category: '三维校园',
    kind: 'module',
    tagline: '搭载开源实车 Ferrari 458 / Elantra N / 911 GT3 RS 高精 GLB 车模与真实 3D 座舱内饰（联动旋转方向盘+实时后视镜）、MIT drive-game 240Hz 悬架物理与波导声浪。',
    controls: 'W/S 油门刹车倒车 · A/D 速度感应转向 · Space 漂移 · Q/E 换挡 · C 切驾驶舱/追尾 · R 复位',
    source: '真实3D校园',
    accent: '#dc2626',
    mount: campus3d('campus-drive', () => import('./templates/drive/index.js')),
  },
  {
    id: 'campus-fpv',
    title: '校园穿越机 · C8 四楼穿窗',
    category: '三维校园',
    kind: 'module',
    tagline: '移植 Betaflight Actual Rates 240Hz 飞控、5 寸碳纤机模、四电机独立声浪与专业 OSD，自稳定高流畅操控，室外直接穿窗飞入 C8 四楼。',
    controls: 'W/S 俯仰前进 · A/D 滚转横移 · 鼠标拖拽/Q/E 偏航 · Space/Shift 升降 · T 瞬移 C8 开窗 · C 追尾',
    source: '真实3D校园',
    accent: '#7c3aed',
    mount: campus3d('campus-fpv', () => import('./templates/fpv/index.js')),
  },
  {
    id: 'merge-2048',
    title: '数字叠叠 · 学院版',
    category: '益智',
    kind: 'module',
    tagline: '升级版 2048，融入校园成长里程碑、连合音效、历史最高分与 3 次撤回机会。',
    controls: '方向键 / WASD / 滑动 · Z 撤回',
    source: '经典升级',
    accent: '#0b8a72',
    mount: arcade('merge-2048'),
  },
  {
    id: 'star-miner',
    title: '星岩采集 · 闯关版',
    category: '街机',
    kind: 'module',
    tagline: '多关卡进阶、能源核/盲盒/爆裂石、连击倍率、磁力加速与炸药清除，爽快抓矿。',
    controls: '空格 / 点击释放抓钩 · E 炸药清除',
    source: '经典升级',
    accent: '#28648f',
    mount: arcade('star-miner'),
  },
  {
    id: 'campus-pairs',
    title: '校园翻牌 · 连击版',
    category: '校园地标',
    kind: 'html',
    mode: 'pairs',
    tagline: '3D 翻牌动效、三档难度、连击加分加时、提示技能与星级评价，支持导出离线 HTML。',
    controls: '鼠标 / 触控翻牌配对',
    source: '地标升级',
    accent: '#8a5d1c',
  },
  {
    id: 'campus-find',
    title: '限时找图 · 挑战版',
    category: '校园地标',
    kind: 'html',
    mode: 'find',
    tagline: '根据地标名称或线索极速找图，支持三档难度、连击加时、高亮提示与单文件分享。',
    controls: '按提示限时点击对应地标',
    source: '地标升级',
    accent: '#8c3f49',
  },
]

for (const manifest of games) validateGameManifest(manifest)
