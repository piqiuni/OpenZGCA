import { templates } from '../catalog.js'
import { setupTuning } from './tuning.js'
import { setupCreator, templateActions } from './creator.js'
import { createElement, Gamepad2, Blocks, BookOpen, GitPullRequest, Trophy, Aperture, Route, Box, Brain, Images, ScanSearch, Grid2X2, Mail, Lightbulb, Footprints, MessagesSquare, FlaskConical, Download, CodeXml, Copy, Check, Maximize2, Minimize2, Play, RotateCcw, HardDrive, TriangleAlert, Snowflake, ShieldAlert, Car, Compass } from 'lucide'

const symbols = { ski: Snowflake, survival: ShieldAlert, drive: Car, fpv: Compass,
  quiz: Brain, memory: Images, spot: ScanSearch, grid: Grid2X2, arcade: Mail, puzzle: Lightbulb,
  runner: Footprints, 'treasure-hunt': Aperture, race: Route, 'sandbox-3d': Box, story: MessagesSquare, simulation: FlaskConical }

export function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function playNavigation(template, item) {
  const active = template ? 'templates' : ['pr', 'docs'].includes(item) ? item : ''
  const links = [['', '游戏大厅'], ['templates', '模板中心'], ['docs', '开发文档'], ['pr', '游戏共建']]
  return `<nav class="game-tabs" aria-label="游戏中心">${links.map(([key,label]) =>
    `<a href="#play${key ? '/' + key : ''}" ${active === key ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`
}

export function showRoundState(stage, state, message, action) {
  stage.querySelector('.game-round-state')?.remove()
  if (!['paused', 'finished', 'error'].includes(state)) return
  const paused = state === 'paused'
  const banner = document.createElement('div')
  banner.className = `game-round-state round-${state}`
  const heading = document.createElement('strong')
  heading.textContent = paused ? '已暂停' : state === 'error' ? '加载失败' : message || '本局结束'
  const button = document.createElement('button')
  button.type = 'button'
  button.append(createElement(paused ? Play : RotateCcw), paused ? '继续游戏' : state === 'error' ? '重试' : '再玩一局')
  button.onclick = action
  banner.append(heading, button)
  stage.append(banner)
}

export function setupWorkshop(root, id, item, download, apply) {
  const shell = root.querySelector('.fp-shell')
  shell.classList.add('game-shell')
  const head = shell.querySelector('.fp-head')
  head.querySelector('h1').prepend(createElement(Trophy))
  head.insertBefore(shell.querySelector('.game-tabs'), head.lastElementChild)
  head.querySelectorAll('.game-tabs a').forEach((a, i) => a.prepend(createElement([Gamepad2, Blocks, BookOpen, GitPullRequest][i])))
  const stage = root.querySelector('.play-stage-panel')
  const expand = document.createElement('button')
  expand.type = 'button'
  expand.className = 'secondary game-expand'
  function focusGame(active) {
    shell.classList.toggle('game-focus', active)
    expand.replaceChildren(createElement(active ? Minimize2 : Maximize2))
    expand.title = active ? '退出专注模式' : '专注模式'
    expand.setAttribute('aria-label', expand.title)
  }
  focusGame(false)
  expand.onclick = () => focusGame(!shell.classList.contains('game-focus'))
  const close = event => {
    if (event.key === 'Escape' && shell.querySelector('.game-tuning[open]')) {
      event.stopPropagation()
      return
    }
    if (event.key !== 'Escape' || !shell.classList.contains('game-focus')) return
    event.stopPropagation()
    focusGame(false)
  }
  window.addEventListener('keydown', close, true)
  root.addEventListener('featurepage-dispose', () => window.removeEventListener('keydown', close, true), { once:true })
  if (!['docs','pr'].includes(item)) stage.querySelector('.play-stage-actions').append(expand)
  const panel = root.querySelector('#gameSource')
  if (item === 'pr') setupCreator(root.querySelector('#playPrPanel'))
  if (item === 'docs') {
    panel.hidden = false
    panel.className = 'game-guide'
    panel.innerHTML = '<h2>游戏开发指南</h2><pre>加载中…</pre>'
    import('../../../docs/play-games.md?raw').then(({default: text}) => {
      panel.querySelector('pre').textContent = text
    })
  }
  if (!id) return
  const catalog = root.querySelector('#gameCatalog')
  const groups = [['三维校园',['ski','survival','drive','fpv','treasure-hunt','race','sandbox-3d']],['内容与卡片',['quiz','memory','spot']],
    ['二维玩法',['grid','arcade','puzzle','runner']],['叙事与经营',['story','simulation']]]
  catalog.innerHTML = groups.map(([label, keys]) => `<section><h3>${label}</h3>${keys.map(key =>
    `<a href="#play/${key}" ${key === id ? 'aria-current="page"' : ''}>${templates[key]}</a>`).join('')}</section>`).join('') +
    `<label>模板<select>${Object.entries(templates).map(([key, label]) => `<option value="${key}" ${key === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`
  catalog.querySelector('select').onchange = e => { location.hash = `play/${e.target.value}` }
  for (const link of catalog.querySelectorAll('a')) link.prepend(createElement(symbols[link.hash.split('/')[1]]))
  panel.hidden = false
  panel.innerHTML = `<div class="game-source-bar">
    <button type="button" data-prompt-copy disabled></button><button type="button" data-prompt-edit disabled>定制提示词</button>
    <span class="game-draft" role="status" hidden></span><button type="button" class="secondary" data-zip disabled>下载模板</button></div>
    <output data-prompt-status></output><textarea aria-label="Codex 提示词" data-prompt-fallback readonly hidden></textarea>
    <details><summary>高级开发选项 · 配置与源码</summary>
      <div class="game-source-bar"><code>npm run create:game -- --template ${id} --name my-game</code></div>
      <select aria-label="源文件"></select><pre></pre></details><output data-download-status></output>`
  const updatePrompts = templateActions(panel, id)
  const select = panel.querySelector('select'), output = panel.querySelector('[data-download-status]')
  panel.querySelector('[data-zip]').prepend(createElement(Download))
  panel.querySelector('summary').prepend(createElement(CodeXml))
  const command = panel.querySelector('code')
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.title = '复制创建命令'
  copy.setAttribute('aria-label', copy.title)
  copy.append(createElement(Copy))
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(command.textContent)
      copy.replaceChildren(createElement(Check))
      setTimeout(() => copy.replaceChildren(createElement(Copy)), 1500)
    } catch { output.textContent = '请选中命令复制。' }
  }
  command.after(copy)
  const files = import.meta.glob('../templates/*/*.{js,json,md,css}', {query:'?raw', import:'default'})
  const entries = Object.entries(files).filter(([path]) => path.startsWith(`../templates/${id}/`))
    .map(([path, load]) => [path.split('/').pop(), load])
  for (const [name] of entries) select.add(new Option(name, name))
  const zip = panel.querySelector('[data-zip]')
  const draft = panel.querySelector('.game-draft')
  let current, defaults, revision = 0, saved = true
  const contentOf = ([name, load], info) => name === 'config.json' && info ? JSON.stringify(info.config, null, 2) + '\n' : load()
  async function preview() {
    const ticket = ++revision
    const file = select.value
    try {
      const content = await contentOf(entries.find(([name]) => name === file), current)
      if (ticket === revision) panel.querySelector('pre').textContent = content
    } catch { output.textContent = '读取失败，请刷新后重试。' }
  }
  select.onchange = preview
  panel.querySelector('details').ontoggle = e => { if (e.target.open) preview() }
  zip.onclick = async () => {
    const info = current
    zip.disabled = true
    try {
      const { zipSync, strToU8 } = await import('three/addons/libs/fflate.module.js')
      const archive = {}
      for (const entry of entries) archive[`my-game/${entry[0]}`] = strToU8(await contentOf(entry, info))
      archive['my-game/game.json'] = strToU8(JSON.stringify({ title: info.title, category: info.category,
        controls: info.controls, tagline: info.tagline }, null, 2))
      if (!panel.isConnected || current !== info) return
      download(`openzgca-${id}.zip`, zipSync(archive), 'application/zip')
      output.textContent = '解压到 OpenZGCA 的 src/games/community/，将 my-game 改为唯一的游戏 ID。'
    } catch { output.textContent = '下载失败，请重试或使用创建命令。' }
    finally { zip.disabled = false }
  }
  return info => {
    current = info
    updatePrompts(info.config)
    if (!defaults) {
      defaults = info.configure().config
      setupTuning(root, id, defaults, info.config, (config, ok) => {
        saved = ok
        apply(config)
      })
    }
    const changed = JSON.stringify(info.config) !== JSON.stringify(defaults)
    draft.hidden = !changed && saved
    draft.classList.toggle('unsaved', !saved)
    draft.replaceChildren(createElement(saved ? HardDrive : TriangleAlert), saved ? '草稿已存至本机' : '本机保存失败，请下载备份')
    command.parentElement.hidden = changed
    zip.disabled = false
    zip.replaceChildren(createElement(Download), changed ? '下载当前配置与源码' : '下载模板')
    output.textContent = ''
    select.value = 'config.json'
    if (panel.querySelector('details').open) preview()
  }
}
