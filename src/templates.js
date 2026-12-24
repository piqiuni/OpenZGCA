import {
  createIcons, createElement, X, FileDown, Upload, ScanLine, Copy, Plus, ArrowUp, ArrowDown,
  Save, FolderOpen, Link, Play, Trash2, RotateCcw, Check, AlertTriangle, Crosshair,
  Monitor, Sparkles, Gamepad2, Grid2x2, Pickaxe, Search, Layers, ChevronsLeftRight, Camera, MapPinned,
} from 'lucide'
import game from './game-template.html?raw'
import map from './maps/zgca/map.json'
import deskPreview from './desk-catalog.webp'
import deskSinglePreview from './examples/desk-single-preview.webp'
import deskRow3Preview from './examples/desk-row3-preview.webp'
import { apiUrl } from './api.js'
import { openFeaturePage, closeFeaturePage, setActiveNav } from './feature-state.js'
import { games as playGames } from './games/registry.js'
import { DESK_EXAMPLES, CAMPUS_EXAMPLES, completedOutcomes } from './examples.js'
import './feature-pages.css'

const pictures = import.meta.glob('./maps/zgca/{gate,plaza,tea,bridge,north,court,atrium,d3}.webp',
  { query: '?inline', import: 'default', eager: true })
const cards = map.places
  .map(({ name, id }) => ({ id, name, src: pictures[`./maps/zgca/${id}.webp`] }))
  .filter(card => card.src)
const icons = {
  X, FileDown, Upload, ScanLine, Copy, Plus, ArrowUp, ArrowDown, Save, FolderOpen, Link, Play,
  Trash2, RotateCcw, Check, AlertTriangle, Crosshair,
  Monitor, Sparkles, Gamepad2, Grid2x2, Pickaxe, Search, Layers, ChevronsLeftRight, Camera, MapPinned,
}

function download(name, text, type = 'text/plain') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

const pages = {
  world: {
    name: 'World · 校园漫游',
    summary: '从真实地标编排主题路线，保存或分享站点，并在三维校园中逐站导览。',
  },
  studio: {
    name: 'Studio · 3D 创作与模板中心',
    summary: '一站式使用工位定制器、公开模板目录、AI 建模向导与共建前后对比展厅。',
  },
  play: {
    name: 'Play · 校园游戏中心',
    summary: '内置 4 款可即开即玩的校园小游戏，支持通过 PR 按统一注册协议扩展新游戏。',
  },
  lab: {
    name: 'Lab · 3D 资产质检与实验台',
    summary: '在浏览器内实时检视 GLB 线框、法线、包围盒与人体比例尺，一键居中贴地导出。',
  },
}

function page(key, work, setup) {
  const info = pages[key]
  const root = openFeaturePage(key)
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))
  const baseRoute = location.hash.replace(/^#/, '').split('?')[0].split('/')[0]
  if (baseRoute !== key) history.replaceState(null, '', location.pathname + location.search + `#${key}`)
  root.innerHTML = `<div class="fp-shell">
    <div class="fp-head">
      <div><small>${key.toUpperCase()}</small><h1>${info.name}</h1><p>${info.summary}</p></div>
      <button type="button" class="fp-close" data-page-close title="关闭页面" aria-label="关闭页面"><i data-lucide="x"></i></button>
    </div>
    ${work}
  </div>`
  root.querySelectorAll('[data-page-close]').forEach(button => {
    button.onclick = () => closeFeaturePage()
  })
  createIcons({ root, icons })
  setup?.(root)
}

let activeTour = null

function stopWorldTour() {
  activeTour?.()
}

function mountWorldTour(stops, title, select, ensureViewer) {
  stopWorldTour()
  const hud = document.createElement('section')
  hud.className = 'route-tour-hud'
  hud.setAttribute('aria-label', `3D 逐站导览：${title}`)
  hud.innerHTML = `<div class="tour-copy"><span data-tour-step></span><strong></strong><small></small></div>
    <div class="tour-actions">
      <button type="button" data-tour="previous">上一站</button>
      <button type="button" data-tour="next">下一站</button>
      <button type="button" data-tour="exit" class="secondary">退出导览</button>
    </div>`
  document.body.append(hud)
  const step = hud.querySelector('[data-tour-step]')
  const name = hud.querySelector('strong')
  const note = hud.querySelector('small')
  const previous = hud.querySelector('[data-tour="previous"]')
  const next = hud.querySelector('[data-tour="next"]')
  let index = 0
  let request = 0
  const externalNavigation = () => stopWorldTour()
  const escape = event => {
    if (event.key === 'Escape') stopWorldTour()
  }
  const alive = () => {
    activeTour = null
    hud.remove()
    document.removeEventListener('openzgca-navigate', externalNavigation)
    document.removeEventListener('keydown', escape)
  }
  activeTour = alive
  document.addEventListener('openzgca-navigate', externalNavigation)
  document.addEventListener('keydown', escape)

  async function go(nextIndex) {
    const token = ++request
    index = Math.max(0, Math.min(stops.length - 1, nextIndex))
    const stop = stops[index]
    step.textContent = `第 ${index + 1}/${stops.length} 站`
    name.textContent = stop.place?.name || stop.name || title || '校园导览'
    note.textContent = stop.note || '正在进入校园三维场景…'
    previous.disabled = index === 0
    next.disabled = index === stops.length - 1
    hud.setAttribute('aria-busy', 'true')
    try {
      await ensureViewer()
      if (token !== request || !hud.isConnected) return
      await select(stop.place, undefined, { keepTour: true })
      if (token === request && hud.isConnected) note.textContent = stop.note || title || '已到达本站点'
    } catch (error) {
      console.error(error)
      if (token === request && hud.isConnected) note.textContent = '该站点暂时无法载入，请前往下一站。'
    } finally {
      if (token === request) hud.removeAttribute('aria-busy')
    }
  }

  previous.onclick = () => go(index - 1)
  next.onclick = () => go(index + 1)
  hud.querySelector('[data-tour="exit"]').onclick = () => stopWorldTour()
  go(0)
}

function parseSharedRoute(byId) {
  const query = location.hash.split('?')[1]
  if (!query) return null
  const params = new URLSearchParams(query)
  const ids = (params.get('stops') || '').split(',').map(value => value.trim()).filter(Boolean)
  let notes = []
  try {
    const parsed = JSON.parse(params.get('notes') || '[]')
    if (Array.isArray(parsed)) notes = parsed
  } catch {}
  const stops = ids.map((id, index) => ({ id, note: String(notes[index] || '').slice(0, 300) }))
    .filter(stop => byId.has(stop.id))
  return stops.length ? {
    name: (params.get('name') || '分享路线').slice(0, 80),
    stops,
  } : null
}

export function world(_show, rawPlaces, image, select, routeIndex = 0, ensureViewer = async () => {}) {
  stopWorldTour()
  const places = [...new Map((rawPlaces || []).filter(Boolean).map(place => [place.id, place])).values()]
  const byId = new Map(places.map(place => [place.id, place]))
  const defaultIds = [
    ['gate', 'plaza', 'bridge', 'atrium'],
    ['court', 'north', 'tea', 'mall'],
    ['gate', 'd3', 'atrium', 'dwalk', 'tea'],
  ]
  const presets = ['校园初见', '运动与生活', '教学科研环线'].map((name, index) => ({
    name,
    stops: defaultIds[index].filter(id => byId.has(id)).map(id => ({ id, note: '' })),
  }))
  const shared = parseSharedRoute(byId)
  let route = shared || presets[routeIndex] || presets[0]

  page('world', `<div class="fp-world-layout">
    <section class="fp-panel">
      <div class="fp-panel-head"><div><small>预设路线</small><h2>选择主题路线</h2></div></div>
      <div class="fp-row">
        <label>路线模板<select id="worldPreset">${presets.map((item, index) =>
          `<option value="${index}">${item.name}</option>`).join('')}</select></label>
        <button type="button" id="worldLoadPreset" class="secondary"><i data-lucide="folder-open"></i>载入</button>
      </div>
      <label>路线名称<input id="worldRouteName" maxlength="80" autocomplete="off"></label>
      <div class="fp-row fp-add-stop">
        <label>添加地标<select id="worldPlaceSelect">${places.map(place =>
          `<option value="${place.id}">${place.name}</option>`).join('')}</select></label>
        <button type="button" id="worldAddStop" class="secondary"><i data-lucide="plus"></i>添加站点</button>
      </div>
      <div id="worldStops" class="route-list" aria-live="polite"></div>
      <div class="fp-actions">
        <button type="button" id="worldTour" class="primary"><i data-lucide="play"></i>开始 3D 逐站导览</button>
        <button type="button" id="worldShare"><i data-lucide="link"></i>复制分享链接</button>
        <button type="button" id="worldExport"><i data-lucide="file-down"></i>导出 JSON</button>
        <label class="fp-file-button"><i data-lucide="upload"></i>导入 JSON
          <input id="worldImportInput" type="file" accept=".json,application/json"></label>
      </div>
      <output id="worldStatus" class="fp-status" aria-live="polite"></output>
    </section>
    <aside class="fp-panel fp-saved-routes">
      <div class="fp-panel-head"><div><small>本机保存</small><h2>我的路线</h2></div></div>
      <label>已保存预设<select id="worldSaved"><option value="">暂无已保存路线</option></select></label>
      <div class="fp-actions">
        <button type="button" id="worldSave"><i data-lucide="save"></i>保存当前路线</button>
        <button type="button" id="worldLoad"><i data-lucide="folder-open"></i>载入</button>
        <button type="button" id="worldDelete"><i data-lucide="trash-2"></i>删除</button>
      </div>
      <p>路线只保存地标编号、名称和备注，不包含室内坐标或未公开影像。</p>
    </aside>
  </div>`, root => {
    const storageKey = 'openzgca.world.routes.v1'
    const nameInput = root.querySelector('#worldRouteName')
    const stopsRoot = root.querySelector('#worldStops')
    const placeSelect = root.querySelector('#worldPlaceSelect')
    const presetSelect = root.querySelector('#worldPreset')
    const savedSelect = root.querySelector('#worldSaved')
    const status = root.querySelector('#worldStatus')
    const setStatus = text => {
      status.textContent = text
    }

    function readSaved() {
      try {
        const value = JSON.parse(localStorage.getItem(storageKey) || '[]')
        return Array.isArray(value) ? value : []
      } catch {
        return []
      }
    }

    function writeSaved(routes) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(routes))
        return true
      } catch {
        setStatus('浏览器未允许本机保存，请改用导出 JSON。')
        return false
      }
    }

    function refreshSaved(selectedName = '') {
      const saved = readSaved()
      savedSelect.replaceChildren(new Option(saved.length ? '选择已保存路线' : '暂无已保存路线', ''))
      for (const item of saved) savedSelect.add(new Option(item.name, item.name))
      if (selectedName && saved.some(item => item.name === selectedName)) savedSelect.value = selectedName
    }

    function renderStops() {
      nameInput.value = route.name
      stopsRoot.replaceChildren()
      if (!route.stops.length) {
        const empty = document.createElement('p')
        empty.className = 'fp-empty'
        empty.textContent = '还没有站点。从上方选择地标后添加。'
        stopsRoot.append(empty)
        return
      }
      route.stops.forEach((stop, index) => {
        const place = byId.get(stop.id)
        const row = document.createElement('article')
        row.className = 'route-item'
        row.dataset.index = String(index)
        const src = image(stop.id)
        if (src) {
          const img = document.createElement('img')
          img.src = src
          img.alt = ''
          row.append(img)
        } else {
          const fallback = document.createElement('span')
          fallback.className = 'route-thumb-fallback'
          fallback.textContent = place.name.slice(0, 1)
          row.append(fallback)
        }
        const copy = document.createElement('div')
        copy.className = 'route-copy'
        const title = document.createElement('strong')
        title.textContent = `${index + 1}. ${place.name}`
        const note = document.createElement('input')
        note.dataset.note = 'true'
        note.maxLength = 300
        note.value = stop.note || ''
        note.placeholder = '站点备注（选填）'
        note.setAttribute('aria-label', `${place.name}的导览备注`)
        copy.append(title, note)
        const controls = document.createElement('div')
        controls.className = 'route-controls'
        for (const [action, Icon, label, disabled] of [
          ['up', ArrowUp, '上移', index === 0],
          ['down', ArrowDown, '下移', index === route.stops.length - 1],
          ['remove', Trash2, '移除', false],
        ]) {
          const button = document.createElement('button')
          button.type = 'button'
          button.dataset.action = action
          button.title = label
          button.setAttribute('aria-label', `${label}${place.name}`)
          button.disabled = disabled
          button.append(createElement(Icon))
          controls.append(button)
        }
        row.append(copy, controls)
        stopsRoot.append(row)
      })
    }

    function load(next, message = '') {
      route = {
        name: String(next.name || '未命名路线').slice(0, 80),
        stops: (next.stops || []).map(stop => ({
          id: stop.id,
          note: String(stop.note || '').slice(0, 300),
        })).filter(stop => byId.has(stop.id)),
      }
      renderStops()
      setStatus(message)
    }

    nameInput.oninput = () => {
      route.name = nameInput.value.slice(0, 80)
    }
    root.querySelector('#worldLoadPreset').onclick = () => {
      const preset = presets[Number(presetSelect.value)]
      if (preset) load({ name: preset.name, stops: preset.stops.map(stop => ({ ...stop })) }, '已载入预设路线。')
    }
    root.querySelector('#worldAddStop').onclick = () => {
      if (!byId.has(placeSelect.value)) return
      route.stops.push({ id: placeSelect.value, note: '' })
      renderStops()
      stopsRoot.querySelector('.route-item:last-child input')?.focus()
    }
    stopsRoot.addEventListener('input', event => {
      const input = event.target.closest('[data-note]')
      const row = input?.closest('.route-item')
      if (!row) return
      route.stops[Number(row.dataset.index)].note = input.value.slice(0, 300)
    })
    stopsRoot.addEventListener('click', event => {
      const button = event.target.closest('button[data-action]')
      const row = button?.closest('.route-item')
      if (!row) return
      const index = Number(row.dataset.index)
      if (button.dataset.action === 'up' && index > 0) {
        ;[route.stops[index - 1], route.stops[index]] = [route.stops[index], route.stops[index - 1]]
      } else if (button.dataset.action === 'down' && index < route.stops.length - 1) {
        ;[route.stops[index + 1], route.stops[index]] = [route.stops[index], route.stops[index + 1]]
      } else if (button.dataset.action === 'remove') {
        route.stops.splice(index, 1)
      } else return
      renderStops()
    })
    root.querySelector('#worldSave').onclick = () => {
      const name = nameInput.value.trim()
      if (!name || !route.stops.length) {
        setStatus('请先填写路线名称并添加至少一个站点。')
        return
      }
      route.name = name
      const saved = readSaved()
      const next = { name, stops: route.stops.map(stop => ({ ...stop })) }
      const index = saved.findIndex(item => item.name === name)
      if (index >= 0) saved[index] = next
      else saved.push(next)
      if (writeSaved(saved)) {
        refreshSaved(name)
        setStatus(`已保存“${name}”。`)
      }
    }
    root.querySelector('#worldLoad').onclick = () => {
      const selected = readSaved().find(item => item.name === savedSelect.value)
      if (!selected) return setStatus('请选择一条已保存路线。')
      load(selected, `已载入“${selected.name}”。`)
    }
    root.querySelector('#worldDelete').onclick = () => {
      const name = savedSelect.value
      if (!name) return setStatus('请选择要删除的路线。')
      const saved = readSaved()
      const next = saved.filter(item => item.name !== name)
      if (next.length === saved.length) return
      writeSaved(next)
      refreshSaved()
      setStatus(`已删除“${name}”。`)
    }
    root.querySelector('#worldImportInput').onchange = async event => {
      const file = event.target.files?.[0]
      if (!file) return
      try {
        const data = JSON.parse(await file.text())
        const rows = Array.isArray(data) ? data : data?.stops
        if (!Array.isArray(rows)) throw Error()
        const stops = rows.map(stop => typeof stop === 'string'
          ? { id: stop, note: '' }
          : { id: String(stop?.id || ''), note: String(stop?.note || '').slice(0, 300) })
          .filter(stop => byId.has(stop.id))
        if (!stops.length) throw Error()
        load({ name: data?.name || file.name.replace(/\.json$/i, ''), stops }, `已从 ${file.name} 导入 ${stops.length} 站。`)
      } catch {
        setStatus('JSON 中没有可用的路线站点。')
      } finally {
        event.target.value = ''
      }
    }
    root.querySelector('#worldExport').onclick = () => {
      if (!route.stops.length) return setStatus('请先添加站点。')
      download('campus-route.json', JSON.stringify(route, null, 2), 'application/json')
    }
    root.querySelector('#worldShare').onclick = async () => {
      if (!route.stops.length) return setStatus('请先添加站点。')
      const params = new URLSearchParams({ stops: route.stops.map(stop => stop.id).join(','), name: route.name })
      if (route.stops.some(stop => stop.note)) params.set('notes', JSON.stringify(route.stops.map(stop => stop.note || '')))
      const url = new URL(location.href)
      url.hash = `world?${params}`
      try {
        await navigator.clipboard.writeText(url.href)
        setStatus('分享链接已复制。')
      } catch {
        setStatus(url.href)
      }
    }
    root.querySelector('#worldTour').onclick = () => {
      const stops = route.stops
        .map(stop => ({ ...stop, place: byId.get(stop.id) }))
        .filter(stop => stop.place)
      if (!stops.length) return setStatus('请先添加至少一个站点。')
      const title = nameInput.value.trim() || '校园路线'
      closeFeaturePage()
      mountWorldTour(stops, title, select, ensureViewer)
    }

    refreshSaved()
    renderStops()
  })
}

const builtInTemplates = [
  {
    id: 'asset-v1', title: '通用 Blender 工具包', category: '通用工具',
    description: '包含建模规范、检查脚本、预览工具和投稿回执模板。',
    preview: pictures['./maps/zgca/plaza.webp'], download: '/templates/asset-v1.zip',
  },
  {
    id: 'desk-single', title: '单工位', category: '工位',
    description: '可独立调整桌椅、活动柜与设备的单人工作位模板。',
    preview: deskSinglePreview, download: '/templates/desk-single.zip',
  },
  {
    id: 'desk-row3', title: '三联排工位', category: '工位',
    description: '由标准单元组成的三联排工位，隔板与地毯可拆分。',
    preview: deskRow3Preview, download: '/templates/desk-row3.zip',
  },
  {
    id: 'c3-dorm-v1', title: 'C3 脱敏参考户型', category: '室内空间',
    description: '不含实际房号与私人布置的参考户型，供宿舍漫游与建模练习。',
    preview: '/dorm/render.webp', download: '/templates/c3-dorm-v1.zip',
  },
]

function templatePreview(item) {
  const id = String(item.id || '').toLowerCase()
  const category = String(item.category || item.templateCategory || '')
  if (id === 'desk-single') return deskSinglePreview
  if (id === 'desk-row3') return deskRow3Preview
  if (/desk/.test(id) || category.includes('工位')) return deskPreview
  if (/dorm|c3/.test(id) || category.includes('室内')) return '/dorm/render.webp'
  if (category.includes('建筑') || category.includes('设施')) return pictures['./maps/zgca/atrium.webp']
  return pictures['./maps/zgca/plaza.webp']
}

function normalizeTemplate(item, index) {
  if (!item || typeof item !== 'object') return null
  const id = String(item.id || item.slug || `template-${index}`)
  const title = String(item.title || item.name || '未命名模板').slice(0, 120)
  const category = String(item.category || item.templateCategory || (
    id.startsWith('desk-') ? '工位' : id === 'c3-dorm-v1' ? '室内空间' : '社区模板'))
  const downloadUrl = item.downloadUrl || item.zipUrl || item.url || item.modelUrl || `/templates/${id}.zip`
  const previewUrl = item.previewUrl || item.thumbnailUrl || item.preview || templatePreview({ ...item, id, category })
  return {
    id, title, category,
    description: String(item.description || item.summary || '可下载、修改并参考元数据继续创作。').slice(0, 400),
    preview: String(previewUrl).startsWith('/api/') ? apiUrl(String(previewUrl)) : String(previewUrl),
    download: String(downloadUrl).startsWith('/api/') ? apiUrl(String(downloadUrl)) : String(downloadUrl),
  }
}

function workspace(initialTab, callbacks) {
  const studioHidden = initialTab === 'lab' ? ' hidden' : ''
  const labHidden = initialTab === 'studio' ? ' hidden' : ''
  page(initialTab, `<div class="fp-tabs" role="tablist" aria-label="建模与质检工作区">
          <button type="button" role="tab" id="workspaceStudio" aria-controls="workspaceStudioPanel" aria-selected="${initialTab === 'studio'}" data-workspace-tab="studio">Studio</button>
          <button type="button" role="tab" id="workspaceLab" aria-controls="workspaceLabPanel" aria-selected="${initialTab === 'lab'}" data-workspace-tab="lab">Lab</button>
    </div>
    <section id="workspaceStudioPanel" role="tabpanel" aria-labelledby="workspaceStudio"${studioHidden}>
      <div class="fp-workspace-grid">
        <section class="fp-panel">
          <div class="fp-panel-head"><div><small>建模任务</small><h2>生成任务书与提交入口</h2></div></div>
          <form id="brief" class="fp-work-form">
            <div class="fp-actions">
              <a class="primary" download href="/templates/asset-v1.zip"><i data-lucide="file-down"></i>下载 Blender 工具包</a>
              <button type="button" class="secondary" id="modelLink"><i data-lucide="upload"></i>提交 GLB 模型</button>
            </div>
            <div class="template-grid">
              <label>建模模板<select name="kind"><option>单件物品</option><option>室内空间</option><option>建筑外观</option></select></label>
              <label>对象<input name="subject" required maxlength="100" placeholder="例如：阅览室木椅"></label>
            </div>
            <label>实测尺寸与重点细节<textarea name="details" rows="4" maxlength="1500"></textarea></label>
            <div class="fp-actions">
              <button class="primary">生成建模任务书 · Markdown</button>
              <button type="button" class="secondary" id="deskLink">定制工位</button>
              <button type="button" class="secondary" id="dormLink">宿舍建模提示词</button>
              <button type="button" class="secondary" id="improveLink">提交模板改进</button>
              <button type="button" class="secondary" id="templateLink">上传为模板</button>
            </div>
          </form>
        </section>
        <section class="fp-panel fp-catalog-panel">
          <div class="fp-panel-head fp-catalog-head">
            <div><small>公开模板</small><h2>模板目录</h2></div>
            <label>类别<select id="templateCategory"><option value="">全部类别</option></select></label>
          </div>
          <output id="templateStatus" class="fp-status" aria-live="polite">正在读取公开模板…</output>
          <div id="templateCatalog" class="template-catalog"></div>
        </section>
      </div>
    </section>
    <section id="workspaceLabPanel" role="tabpanel" aria-labelledby="workspaceLab"${labHidden}>
      <div class="fp-inspector-grid">
        <section class="fp-panel">
          <div class="fp-panel-head"><div><small>本地预检</small><h2>GLB Preflight Inspector</h2></div></div>
          <p>文件只在当前浏览器中读取。检查 GLB 结构、大小、三角面、网格、内嵌贴图边长与包围盒。</p>
          <label class="fp-drop" id="glbDrop" for="glbFile">
            <i data-lucide="upload"></i><strong>拖入或选择本地 .glb</strong>
            <span>最大 32 MiB · 最多 50 万三角面 · 贴图边长不超过 4096 px</span>
            <input class="fp-file-input" id="glbFile" type="file" accept=".glb,model/gltf-binary">
          </label>
          <div class="fp-actions">
            <button type="button" class="primary" id="startScan"><i data-lucide="scan-line"></i>开始单件扫描</button>
            <button type="button" class="secondary" id="openAlignment"><i data-lucide="crosshair"></i>打开本地对齐</button>
          </div>
        </section>
        <section id="glbReport" class="fp-panel fp-report" hidden aria-live="polite"></section>
      </div>
    </section>`, root => {
    const tabs = [...root.querySelectorAll('[data-workspace-tab]')]
    const panels = {
      studio: root.querySelector('#workspaceStudioPanel'),
      lab: root.querySelector('#workspaceLabPanel'),
    }
    const form = root.querySelector('#brief')
    const catalog = root.querySelector('#templateCatalog')
    const categorySelect = root.querySelector('#templateCategory')
    const catalogStatus = root.querySelector('#templateStatus')
    let templates = []
    let catalogRequest = 0
    const controller = new AbortController()

    function selectTab(tab, updateHash = true) {
      if (!panels[tab]) return
      for (const button of tabs) {
        const active = button.dataset.workspaceTab === tab
        button.setAttribute('aria-selected', String(active))
        button.classList.toggle('active', active)
      }
      for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== tab
      if (updateHash) {
        history.replaceState(null, '', location.pathname + location.search + `#${tab}`)
        setActiveNav(tab)
      }
    }
    tabs.forEach(button => {
      button.onclick = () => selectTab(button.dataset.workspaceTab)
    })
    selectTab(initialTab, false)

    root.querySelector('#modelLink').onclick = () => {
      closeFeaturePage()
      callbacks.model()
    }
    root.querySelector('#deskLink').onclick = () => {
      closeFeaturePage()
      callbacks.openDesk()
    }
    root.querySelector('#dormLink').onclick = () => {
      closeFeaturePage()
      callbacks.openPrompt(false)
    }
    root.querySelector('#improveLink').onclick = () => {
      closeFeaturePage()
      callbacks.improve()
    }
    root.querySelector('#templateLink').onclick = () => {
      closeFeaturePage()
      callbacks.uploadTemplate()
    }
    form.onsubmit = event => {
      event.preventDefault()
      const { kind, subject, details } = Object.fromEntries(new FormData(form))
      const focus = [
        '环拍主体并补拍底面、接缝和材质特写，移除背景，原点放在底面中心。',
        '核对层高、墙厚与门窗开口，逐件分离家具，检查漫游通道。',
        '核对各立面、屋顶与地面关系，标注实际朝向，不采集室内隐私。',
      ][form.elements.kind.selectedIndex]
      download('model-brief.md', `# ${kind} · ${subject}\n\n${details}\n\n## 采集\n${focus}\n\n## 交付检查\n- [ ] 以米为单位，核对比例和法线\n- [ ] 去除人物和隐私信息，附对照图\n- [ ] 单场景静态 GLB，内嵌 PNG/JPEG，每张不超过 4096 像素边长\n- [ ] 不超过 50 万三角面、32 MiB\n- [ ] 人工确认后再投稿\n`)
    }

    function actionButton(label, icon, className, onclick) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = className
      button.append(createElement(icon), label)
      button.onclick = onclick
      return button
    }

    function customize(item) {
      if (item.id === 'desk-single' || item.id === 'desk-row3') {
        closeFeaturePage()
        callbacks.openDesk(undefined, item.id.slice(5))
        return
      }
      selectTab('studio')
      form.elements.subject.value = `基于「${item.title}」定制`
      form.elements.details.value = `基础模板：${item.title}\n模板说明：${item.description}\n\n需要调整：`
      form.elements.kind.selectedIndex = item.category.includes('建筑') ? 2 : item.category.includes('室内') ? 1 : 0
      form.elements.subject.focus()
      form.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }

    function renderCatalog() {
      const category = categorySelect.value
      const shown = category ? templates.filter(item => item.category === category) : templates
      catalog.replaceChildren()
      if (!shown.length) {
        const empty = document.createElement('p')
        empty.className = 'fp-empty'
        empty.textContent = '这个类别下暂无公开模板。'
        catalog.append(empty)
        return
      }
      for (const item of shown) {
        const article = document.createElement('article')
        article.className = 'template-card'
        const figure = document.createElement('figure')
        const img = document.createElement('img')
        img.src = item.preview
        img.alt = `${item.title}预览`
        img.loading = 'lazy'
        figure.append(img)
        const body = document.createElement('div')
        body.className = 'template-card-copy'
        const meta = document.createElement('small')
        meta.textContent = item.category
        const title = document.createElement('h3')
        title.textContent = item.title
        const description = document.createElement('p')
        description.textContent = item.description
        body.append(meta, title, description)
        const actions = document.createElement('div')
        actions.className = 'template-card-actions'
        const link = document.createElement('a')
        link.className = 'primary'
        link.href = item.download
        link.download = ''
        link.append(createElement(FileDown), '下载')
        actions.append(
          link,
          actionButton('定制', Upload, 'secondary', () => customize(item)),
          actionButton('提示词', Copy, 'secondary', () => callbacks.openPrompt(false, {
            name: item.title,
            id: item.id,
          })),
        )
        article.append(figure, body, actions)
        catalog.append(article)
      }
    }

    async function loadCatalog() {
      const request = ++catalogRequest
      let fetched = []
      try {
        const response = await fetch(apiUrl('/api/templates'), {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw Error()
        const data = await response.json()
        const source = Array.isArray(data) ? data
          : [...(Array.isArray(data?.builtins) ? data.builtins : []),
            ...(Array.isArray(data?.templates) ? data.templates : []),
            ...(Array.isArray(data?.items) ? data.items : [])]
        fetched = source.map(normalizeTemplate).filter(Boolean)
        catalogStatus.textContent = fetched.length ? '' : '当前使用内置模板目录。'
      } catch (error) {
        if (error?.name === 'AbortError' || request !== catalogRequest) return
        catalogStatus.textContent = '公开模板目录暂不可用，已显示内置模板。'
      }
      if (request !== catalogRequest || !root.isConnected) return
      const unique = new Map()
      for (const item of [...builtInTemplates, ...fetched]) {
        if (!unique.has(item.id)) unique.set(item.id, item)
      }
      templates = [...unique.values()]
      const categories = [...new Set(templates.map(item => item.category))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
      categorySelect.replaceChildren(new Option('全部类别', ''))
      for (const category of categories) categorySelect.add(new Option(category, category))
      renderCatalog()
    }
    categorySelect.onchange = renderCatalog
    loadCatalog()

    const drop = root.querySelector('#glbDrop')
    const input = root.querySelector('#glbFile')
    const report = root.querySelector('#glbReport')
    const runInspection = async file => {
      if (!file) return
      report.hidden = false
      report.setAttribute('aria-busy', 'true')
      report.innerHTML = '<div class="fp-panel-head"><div><small>检查结果</small><h2>正在读取 GLB…</h2></div></div>'
      const result = await inspectGLB(file)
      renderInspection(report, file, result)
    }
    input.onchange = () => runInspection(input.files?.[0])
    for (const type of ['dragenter', 'dragover']) {
      drop.addEventListener(type, event => {
        event.preventDefault()
        drop.classList.add('dragging')
      })
    }
    for (const type of ['dragleave', 'drop']) {
      drop.addEventListener(type, event => {
        event.preventDefault()
        drop.classList.remove('dragging')
      })
    }
    drop.addEventListener('drop', event => {
      const file = event.dataTransfer?.files?.[0]
      if (file) runInspection(file)
    })
    root.querySelector('#startScan').onclick = () => {
      closeFeaturePage()
      callbacks.startScan()
    }
    root.querySelector('#openAlignment').onclick = () => {
      closeFeaturePage()
      callbacks.openAlignment()
    }
    root.addEventListener('featurepage-dispose', () => controller.abort(), { once: true })
  })
}

function studioHub(callbacks) {
  page('studio', `<div class="fp-tabs" role="tablist" aria-label="Studio 模块">
      <button type="button" role="tab" data-studio-tab="desk" class="active" aria-selected="true"><i data-lucide="monitor"></i>定制工位</button>
      <button type="button" role="tab" data-studio-tab="templates" aria-selected="false"><i data-lucide="layers"></i>公开模板</button>
      <button type="button" role="tab" data-studio-tab="guide" aria-selected="false"><i data-lucide="sparkles"></i>建模向导</button>
      <button type="button" role="tab" data-studio-tab="examples" aria-selected="false"><i data-lucide="chevrons-left-right"></i>共建示例</button>
    </div>
    <section data-studio-panel="desk">
      <div class="st-featured-grid">
        <article class="fp-panel st-desk-card">
          <img src="${deskSinglePreview}" alt="单工位预览">
          <div>
            <small>零门槛 · 浏览器直接编辑</small>
            <h2>单工位定制</h2>
            <p>自由组合桌面、椅子、活动柜、显示器与灯具，完成后一键提交到共建地图。</p>
            <div class="fp-actions">
              <button type="button" class="primary" data-desk-launch="single"><i data-lucide="monitor"></i>立即在线定制</button>
              <a class="secondary" download href="/templates/desk-single.zip"><i data-lucide="file-down"></i>下载模板 ZIP</a>
              <button type="button" class="secondary" data-improve-id="desk-single">模板改进</button>
            </div>
          </div>
        </article>
        <article class="fp-panel st-desk-card">
          <img src="${deskRow3Preview}" alt="三联排工位预览">
          <div>
            <small>标准单元 · 支持独立拆分</small>
            <h2>三联排工位定制</h2>
            <p>复用标准单元组成一排三个工位，每个工位与隔板、地毯可独立调整或导出。</p>
            <div class="fp-actions">
              <button type="button" class="primary" data-desk-launch="row3"><i data-lucide="monitor"></i>立即在线定制</button>
              <a class="secondary" download href="/templates/desk-row3.zip"><i data-lucide="file-down"></i>下载模板 ZIP</a>
              <button type="button" class="secondary" data-improve-id="desk-row3">模板改进</button>
            </div>
          </div>
        </article>
      </div>
      <div class="fp-panel st-dorm-banner">
        <div>
          <small>室内参考户型</small>
          <h3>C3 脱敏宿舍模板</h3>
          <p>不含真实房号与私人布置，下载后可在 Blender 中继续精修并投稿。</p>
        </div>
        <div class="fp-actions">
          <a class="secondary" download href="/templates/c3-dorm-v1.zip"><i data-lucide="file-down"></i>下载宿舍模板</a>
          <button type="button" class="secondary" id="stDormPrompt"><i data-lucide="copy"></i>查看建模提示词</button>
        </div>
      </div>
    </section>
    <section data-studio-panel="templates" hidden>
      <div class="fp-panel">
        <div class="fp-panel-head fp-catalog-head">
          <div><small>公开模板</small><h2>模板与 3D 预览目录</h2></div>
          <div class="st-filter-row">
            <input id="templateQuery" type="search" placeholder="搜索模板名称" aria-label="搜索模板">
            <select id="templateCategory" aria-label="筛选类别"><option value="">全部类别</option></select>
          </div>
        </div>
        <output id="templateStatus" class="fp-status" aria-live="polite">正在读取公开模板…</output>
        <div id="templateCatalog" class="template-catalog st-wide-catalog"></div>
      </div>
    </section>
    <section data-studio-panel="guide" hidden>
      <div class="fp-workspace-grid">
        <section class="fp-panel">
          <div class="fp-panel-head"><div><small>快速入口</small><h2>三种建模与投稿路径</h2></div></div>
          <div class="st-guide-cards">
            <button type="button" class="st-guide-card" id="modelLink">
              <i data-lucide="upload"></i><strong>直接上传 GLB</strong><small>跳过命令行，自动检测并引导校准</small>
            </button>
            <button type="button" class="st-guide-card" id="deskLink">
              <i data-lucide="monitor"></i><strong>在线定制工位</strong><small>浏览器内拖拽配置并一键投稿</small>
            </button>
            <button type="button" class="st-guide-card" id="templateLink">
              <i data-lucide="layers"></i><strong>提交新模板候选</strong><small>分享通用家具/设施供他人复用</small>
            </button>
            <button type="button" class="st-guide-card" id="improveLink">
              <i data-lucide="copy"></i><strong>提交模板改进</strong><small>基于现有工位或户型继续优化</small>
            </button>
          </div>
          <div class="fp-actions">
            <a class="primary" download href="/templates/asset-v1.zip"><i data-lucide="file-down"></i>下载通用 Blender 工具包</a>
            <button type="button" class="secondary" id="dormLink"><i data-lucide="copy"></i>宿舍 Codex 提示词</button>
          </div>
        </section>
        <section class="fp-panel">
          <div class="fp-panel-head"><div><small>任务书生成</small><h2>AI / 建模任务书 · Markdown</h2></div></div>
          <form id="brief" class="fp-work-form">
            <div class="template-grid">
              <label>建模模板<select name="kind"><option>单件物品</option><option>室内空间</option><option>建筑外观</option></select></label>
              <label>对象<input name="subject" required maxlength="100" placeholder="例如：阅览室木椅"></label>
            </div>
            <label>实测尺寸与重点细节<textarea name="details" rows="4" maxlength="1500"></textarea></label>
            <div class="fp-actions">
              <button class="primary"><i data-lucide="file-down"></i>生成并下载任务书 · Markdown</button>
            </div>
          </form>
        </section>
      </div>
    </section>
    <section data-studio-panel="examples" hidden>
      <div class="fp-panel st-examples-shell">
        <div class="fp-panel-head">
          <div><small>前后对比展厅</small><h2>共建示例</h2></div>
        </div>
        <div id="stExampleList" class="st-example-list" aria-label="示例列表"></div>
        <div class="st-example-stage">
          <div id="stCompare" class="st-compare" style="--split:50%" hidden>
            <img id="stCmpAfter" alt="共建后">
            <img id="stCmpBefore" alt="共建前">
            <b class="st-lbl-l">共建前</b>
            <b class="st-lbl-r">共建后</b>
            <span class="st-handle"><i data-lucide="chevrons-left-right"></i></span>
            <input id="stCmpSlider" type="range" min="0" max="100" value="50" aria-label="前后对比位置">
          </div>
          <div class="st-example-meta">
            <figure id="stExPhotoWrap" hidden><img id="stExPhoto" alt="参考图"><figcaption><i data-lucide="camera"></i>参考影像</figcaption></figure>
            <div>
              <small id="stExKind"></small>
              <h3 id="stExTitle"></h3>
              <p id="stExSummary"></p>
              <div class="fp-actions">
                <button type="button" class="primary" id="stExAction"></button>
                <a class="secondary" id="stExKit" download hidden><i data-lucide="file-down"></i>下载模板</a>
              </div>
            </div>
          </div>
        </div>
        <output id="stExStatus" class="fp-status" aria-live="polite"></output>
      </div>
    </section>`, root => {
    const tabs = [...root.querySelectorAll('[data-studio-tab]')]
    const panels = new Map([...root.querySelectorAll('[data-studio-panel]')].map(el => [el.dataset.studioPanel, el]))
    const controller = new AbortController()
    let templates = []
    let examplesLoaded = false

    const selectTab = key => {
      for (const b of tabs) {
        const active = b.dataset.studioTab === key
        b.classList.toggle('active', active)
        b.setAttribute('aria-selected', String(active))
      }
      for (const [k, el] of panels) el.hidden = k !== key
      if (key === 'examples' && !examplesLoaded) loadExamples()
    }
    tabs.forEach(b => { b.onclick = () => selectTab(b.dataset.studioTab) })
    if (callbacks.initialTab && panels.has(callbacks.initialTab)) selectTab(callbacks.initialTab)

    root.querySelectorAll('[data-desk-launch]').forEach(b => {
      b.onclick = () => { closeFeaturePage(); callbacks.openDesk(undefined, b.dataset.deskLaunch) }
    })
    root.querySelectorAll('[data-improve-id]').forEach(b => {
      b.onclick = () => { closeFeaturePage(); callbacks.improve(b.dataset.improveId) }
    })
    root.querySelector('#stDormPrompt').onclick = () => { closeFeaturePage(); callbacks.openPrompt(false) }
    root.querySelector('#modelLink').onclick = () => { closeFeaturePage(); callbacks.model() }
    root.querySelector('#deskLink').onclick = () => { closeFeaturePage(); callbacks.openDesk() }
    root.querySelector('#dormLink').onclick = () => { closeFeaturePage(); callbacks.openPrompt(false) }
    root.querySelector('#improveLink').onclick = () => { closeFeaturePage(); callbacks.improve() }
    root.querySelector('#templateLink').onclick = () => { closeFeaturePage(); callbacks.uploadTemplate() }

    const form = root.querySelector('#brief')
    form.onsubmit = event => {
      event.preventDefault()
      const { kind, subject, details } = Object.fromEntries(new FormData(form))
      const focus = [
        '环拍主体并补拍底面、接缝和材质特写，移除背景，原点放在底面中心。',
        '核对层高、墙厚与门窗开口，逐件分离家具，检查漫游通道。',
        '核对各立面、屋顶与地面关系，标注实际朝向，不采集室内隐私。',
      ][form.elements.kind.selectedIndex]
      download('model-brief.md', `# ${kind} · ${subject}\n\n${details}\n\n## 采集\n${focus}\n\n## 交付检查\n- [ ] 以米为单位，核对比例和法线\n- [ ] 去除人物和隐私信息，附对照图\n- [ ] 单场景静态 GLB，内嵌 PNG/JPEG，每张不超过 4096 像素边长\n- [ ] 不超过 50 万三角面、32 MiB\n- [ ] 人工确认后再投稿\n`)
    }

    const catalog = root.querySelector('#templateCatalog')
    const categorySelect = root.querySelector('#templateCategory')
    const queryInput = root.querySelector('#templateQuery')
    const catalogStatus = root.querySelector('#templateStatus')

    function actionButton(label, iconNode, className, onclick) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = className
      button.append(createElement(iconNode), label)
      button.onclick = onclick
      return button
    }
    function customize(item) {
      if (item.id === 'desk-single' || item.id === 'desk-row3') {
        closeFeaturePage()
        callbacks.openDesk(undefined, item.id.slice(5))
        return
      }
      selectTab('guide')
      form.elements.subject.value = `基于「${item.title}」定制`
      form.elements.details.value = `基础模板：${item.title}\n模板说明：${item.description}\n\n需要调整：`
      form.elements.kind.selectedIndex = item.category.includes('建筑') ? 2 : item.category.includes('室内') ? 1 : 0
      form.elements.subject.focus()
    }
    function renderCatalog() {
      const category = categorySelect.value
      const q = (queryInput.value || '').trim().toLowerCase()
      const shown = templates.filter(item =>
        (!category || item.category === category) &&
        (!q || `${item.title} ${item.description} ${item.category}`.toLowerCase().includes(q)))
      catalog.replaceChildren()
      if (!shown.length) {
        const empty = document.createElement('p')
        empty.className = 'fp-empty'
        empty.textContent = '没有匹配的公开模板。'
        catalog.append(empty)
        return
      }
      for (const item of shown) {
        const article = document.createElement('article')
        article.className = 'template-card'
        const figure = document.createElement('figure')
        const img = document.createElement('img')
        img.src = item.preview
        img.alt = `${item.title}预览`
        img.loading = 'lazy'
        figure.append(img)
        const body = document.createElement('div')
        body.className = 'template-card-copy'
        const meta = document.createElement('small')
        meta.textContent = item.category
        const title = document.createElement('h3')
        title.textContent = item.title
        const description = document.createElement('p')
        description.textContent = item.description
        body.append(meta, title, description)
        const actions = document.createElement('div')
        actions.className = 'template-card-actions'
        const link = document.createElement('a')
        link.className = 'primary'
        link.href = item.download
        link.download = ''
        link.append(createElement(FileDown), '下载')
        actions.append(
          link,
          actionButton('定制', Monitor, 'secondary', () => customize(item)),
          actionButton('提示词', Copy, 'secondary', () => callbacks.openPrompt(false, { name: item.title, id: item.id })),
        )
        article.append(figure, body, actions)
        catalog.append(article)
      }
    }
    async function loadCatalog() {
      let fetched = []
      try {
        const response = await fetch(apiUrl('/api/templates'), { cache: 'no-store', signal: controller.signal })
        if (!response.ok) throw Error()
        const data = await response.json()
        const source = Array.isArray(data) ? data
          : [...(Array.isArray(data?.builtins) ? data.builtins : []),
            ...(Array.isArray(data?.templates) ? data.templates : []),
            ...(Array.isArray(data?.items) ? data.items : [])]
        fetched = source.map(normalizeTemplate).filter(Boolean)
        catalogStatus.textContent = fetched.length ? '' : '当前使用内置模板目录。'
      } catch (error) {
        if (error?.name === 'AbortError') return
        catalogStatus.textContent = '公开模板目录暂不可用，已显示内置模板。'
      }
      if (!root.isConnected) return
      const unique = new Map()
      for (const item of [...builtInTemplates, ...fetched]) {
        if (!unique.has(item.id)) unique.set(item.id, item)
      }
      templates = [...unique.values()]
      const categories = [...new Set(templates.map(item => item.category))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
      categorySelect.replaceChildren(new Option('全部类别', ''))
      for (const category of categories) categorySelect.add(new Option(category, category))
      renderCatalog()
    }
    categorySelect.onchange = renderCatalog
    queryInput.oninput = renderCatalog
    loadCatalog()

    // Tab 4: Embedded before/after examples showcase
    const exList = root.querySelector('#stExampleList')
    const compare = root.querySelector('#stCompare')
    const cmpSlider = root.querySelector('#stCmpSlider')
    const exStatus = root.querySelector('#stExStatus')
    cmpSlider.oninput = () => compare.style.setProperty('--split', `${cmpSlider.value}%`)

    function showExample(item, btn) {
      for (const el of exList.children) el.classList.toggle('active', el === btn)
      root.querySelector('#stExKind').textContent = [item.sample ? '示范案例' : item.layout ? '内置模板' : '社区成果', item.kind, item.nickname].filter(Boolean).join(' · ')
      root.querySelector('#stExTitle').textContent = item.name
      root.querySelector('#stExSummary').textContent = item.summary
      const kit = root.querySelector('#stExKit')
      kit.hidden = !item.layout
      if (item.layout) kit.href = `/templates/${item.id}.zip`
      const act = root.querySelector('#stExAction')
      act.replaceChildren(
        createElement(item.layout ? Monitor : MapPinned),
        item.layout ? '定制这款工位' : item.spaceId ? '查看共建地图' : '在校园中查看',
      )
      act.onclick = () => {
        closeFeaturePage()
        if (item.layout) callbacks.openDesk(undefined, item.layout)
        else if (item.spaceId) callbacks.openSpace?.(item.spaceId)
        else callbacks.visit?.(item.point)
      }
      const photoWrap = root.querySelector('#stExPhotoWrap')
      if (item.frames?.photo) {
        root.querySelector('#stExPhoto').src = item.frames.photo
        photoWrap.hidden = false
      } else {
        photoWrap.hidden = true
      }
      if (item.frames?.before && item.frames?.after) {
        const labels = item.layout ? ['俯视图', '正面渲染'] : ['共建前', '共建后']
        compare.querySelector('.st-lbl-l').textContent = labels[0]
        compare.querySelector('.st-lbl-r').textContent = labels[1]
        root.querySelector('#stCmpAfter').src = item.frames.after
        root.querySelector('#stCmpBefore').src = item.frames.before
        cmpSlider.value = '50'
        compare.style.setProperty('--split', '50%')
        compare.hidden = false
      } else {
        compare.hidden = true
      }
    }
    async function loadExamples() {
      examplesLoaded = true
      const makeBtn = item => {
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = `${item.kind} · ${item.name}`
        b.onclick = () => showExample(item, b)
        return b
      }
      const seeded = [...DESK_EXAMPLES, ...CAMPUS_EXAMPLES]
      exList.replaceChildren(...seeded.map(makeBtn))
      exList.firstChild?.click()
      try {
        const [tRes, sRes] = await Promise.all([
          fetch(apiUrl('/api/tasks'), { cache: 'no-store', signal: controller.signal }).then(r => r.ok ? r.json() : []),
          fetch(apiUrl('/api/spaces'), { cache: 'no-store', signal: controller.signal }).then(r => r.ok ? r.json() : {}),
        ])
        if (!root.isConnected) return
        const live = completedOutcomes(tRes || [], sRes || {})
        if (live.length) {
          exList.append(...live.map(makeBtn))
          exStatus.textContent = `已加载 ${seeded.length} 组示范案例与 ${live.length} 项公开成果。`
        }
      } catch (err) {
        if (err?.name !== 'AbortError') exStatus.textContent = '已显示内置示例（公开成果暂不可用）。'
      }
    }

    root.addEventListener('featurepage-dispose', () => controller.abort(), { once: true })
  })
}

export function studio(_show, openDesk, openPrompt, improve, uploadTemplate, model, startScan = () => {}, openAlignment = () => {}, extra = {}) {
  studioHub({
    openDesk, openPrompt, improve, uploadTemplate, model, startScan, openAlignment,
    openSpace: extra.openSpace,
    visit: extra.visit,
    ensureViewer: extra.ensureViewer,
    initialTab: extra.initialTab,
  })
}

export function lab(startScan, openAlignment = () => {}, callbacks = {}) {
  page('lab', `<div class="fp-tabs" role="tablist" aria-label="Lab 工作台">
      <button type="button" role="tab" data-lab-tab="inspector" class="active" aria-selected="true"><i data-lucide="scan-line"></i>GLB 3D 质检台</button>
      <button type="button" role="tab" data-lab-tab="align" aria-selected="false"><i data-lucide="crosshair"></i>本地对齐（进阶）</button>
      <button type="button" role="tab" data-lab-tab="scan" aria-selected="false"><i data-lucide="upload"></i>单件扫描与 AI 建模</button>
    </div>
    <section data-lab-panel="inspector" id="labInspectorHost"></section>
    <section data-lab-panel="align" hidden>
      <div class="fp-panel lab-sub-card">
        <div class="fp-panel-head"><div><small>进阶工具</small><h2>本地对齐工作台</h2></div></div>
        <p>将建模完成的资产在二维平面与楼层轮廓上精确校正原点、朝向与缩放。日常普通上传无需手动打开此工具，提交后系统会在需要时自动引导。</p>
        <div class="fp-actions">
          <button type="button" class="primary" id="labAlignLaunch"><i data-lucide="crosshair"></i>打开本地对齐工作台</button>
        </div>
      </div>
    </section>
    <section data-lab-panel="scan" hidden>
      <div class="fp-panel lab-sub-card">
        <div class="fp-panel-head"><div><small>精细采集</small><h2>单件扫描与 AI 建模工作流</h2></div></div>
        <p>对桌椅、灯具、设备或校园雕塑进行环拍/扫描后，按米制比例与静态单 GLB 规范检查并提交私有审核。</p>
        <ul class="lab-checklist">
          <li>单场景静态 GLB · 文件不超过 32 MiB · 三角面不超过 50 万</li>
          <li>贴图内嵌为 PNG / JPEG，单张边长不超过 4096 px</li>
          <li>建议先在「GLB 3D 质检台」检查线框、法线并一键居中贴地</li>
        </ul>
        <div class="fp-actions">
          <button type="button" class="primary" id="labScanLaunch"><i data-lucide="scan-line"></i>提交单件扫描任务</button>
          <button type="button" class="secondary" id="labPromptLaunch"><i data-lucide="copy"></i>复制 AI 建模提示词</button>
          <a class="secondary" download href="/templates/asset-v1.zip"><i data-lucide="file-down"></i>下载通用工具包</a>
        </div>
      </div>
    </section>`, root => {
    const tabs = [...root.querySelectorAll('[data-lab-tab]')]
    const panels = new Map([...root.querySelectorAll('[data-lab-panel]')].map(el => [el.dataset.labPanel, el]))
    const host = root.querySelector('#labInspectorHost')
    let inspectorApi = null
    let disposed = false

    const selectTab = key => {
      for (const b of tabs) {
        const active = b.dataset.labTab === key
        b.classList.toggle('active', active)
        b.setAttribute('aria-selected', String(active))
      }
      for (const [k, el] of panels) el.hidden = k !== key
    }
    tabs.forEach(b => { b.onclick = () => selectTab(b.dataset.labTab) })
    if (callbacks.initialTab && panels.has(callbacks.initialTab)) selectTab(callbacks.initialTab)

    root.querySelector('#labAlignLaunch').onclick = () => { closeFeaturePage(); openAlignment() }
    root.querySelector('#labScanLaunch').onclick = () => { closeFeaturePage(); startScan() }
    root.querySelector('#labPromptLaunch').onclick = () => { closeFeaturePage(); callbacks.openPrompt?.(false) }

    host.innerHTML = '<p class="fp-empty">正在载入 3D 质检工作台…</p>'
    import('./lab-inspector.js').then(({ mountLabInspector }) => {
      if (disposed || !root.isConnected) return
      inspectorApi = mountLabInspector(host, {
        onSubmitModel: () => { closeFeaturePage(); callbacks.model?.() },
        onOpenAlignment: () => { closeFeaturePage(); openAlignment() },
      })
    }).catch(err => {
      if (!disposed) host.innerHTML = `<p class="fp-empty">3D 质检台载入失败：${err.message}</p>`
    })

    root.addEventListener('featurepage-dispose', () => {
      disposed = true
      inspectorApi?.destroy?.()
      inspectorApi = null
    }, { once: true })
  })
}

function savedPlayPresets() {
  try {
    const value = JSON.parse(localStorage.getItem('openzgca.play.presets.v1') || '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

export function play(initialItem = null) {
  page('play', `<div class="play-shelf" role="list" aria-label="校园游戏目录">
      ${playGames.map((g, i) => `<button type="button" role="listitem" class="play-game-card${i === 0 ? ' active' : ''}" data-play-id="${g.id}" style="--card-accent:${g.accent || '#087b67'}">
        <span class="play-card-top"><b>${g.category}</b><small>${g.source || ''}</small></span>
        <strong>${g.title}</strong>
        <p>${g.tagline}</p>
        <span class="play-card-foot">${g.controls}</span>
      </button>`).join('')}
      <button type="button" role="listitem" class="play-game-card play-pr-card" id="playPrGuide">
        <span class="play-card-top"><b>PR 扩展</b></span>
        <strong>+ 贡献新游戏</strong>
        <p>遵循统一注册协议，新增 1 个模块与 1 条配置即可提交 PR 上线。</p>
        <span class="play-card-foot">查看 docs/play-games.md →</span>
      </button>
    </div>
    <section class="fp-panel play-stage-panel">
      <div class="play-stage-head">
        <div>
          <small id="playActiveCat"></small>
          <h2 id="playActiveTitle"></h2>
          <span id="playActiveHint" class="play-stage-hint"></span>
        </div>
        <div class="play-stage-actions">
          <output id="playLiveStatus" class="play-live-status" aria-live="polite"></output>
          <button type="button" class="secondary" id="playRestartBtn"><i data-lucide="rotate-ccw"></i>重新开始</button>
        </div>
      </div>
      <div id="playStage" class="play-stage-body"></div>
      <div id="playPrPanel" class="play-pr-panel" hidden>
        <h3>如何通过 PR 为 Play 添加新游戏</h3>
        <ol>
          <li>在 <code>src/games/&lt;id&gt;.js</code> 实现 <code>mount(container, ctx)</code> 并返回 <code>{ restart, destroy }</code>（或添加无外链的独立 HTML 至 <code>public/games/</code>）。</li>
          <li>在 <code>src/games/registry.js</code> 添加清单条目（通过 <code>validateGameManifest</code> 校验）。</li>
          <li>运行 <code>npm test</code> 与 <code>npm run check:bundle</code> 后提交 Pull Request。</li>
        </ol>
        <p>完整接口契约与安全规则见 <code>docs/play-games.md</code>。</p>
      </div>
    </section>
    <details id="playHtmlOptions" class="fp-panel play-customizer" hidden>
      <summary>自定义地标、线索与导出离线单文件 HTML</summary>
      <form id="gameBuilder" class="fp-work-form">
        <div class="template-grid">
          <label>玩法<select name="mode"><option value="pairs">校园翻牌</option><option value="find">限时找图</option></select></label>
          <label>时长<select name="seconds"><option value="60">60 秒</option><option value="30">30 秒</option><option value="90">90 秒</option></select></label>
          <label>游戏名称<input name="title" maxlength="18" value="校园寻迹" required></label>
          <input name="count" type="hidden" value="${Math.min(8, cards.length)}">
        </div>
        <fieldset class="fp-fieldset"><legend>地标卡片</legend><div id="landmarkPicker" class="fp-check-grid"></div></fieldset>
        <fieldset class="fp-fieldset"><legend>自定义线索（选填）</legend><div id="clueHints" class="fp-hint-list"></div></fieldset>
        <div class="fp-preset-row">
          <label>预设名称<input id="playPresetName" maxlength="30" placeholder="例如：迎新热身"></label>
          <label>已存预设<select id="playPresets"><option value="">选择预设</option></select></label>
          <div class="fp-actions">
            <button type="button" id="playSavePreset"><i data-lucide="save"></i>保存</button>
            <button type="button" id="playLoadPreset"><i data-lucide="folder-open"></i>载入</button>
            <button type="button" id="playDeletePreset"><i data-lucide="trash-2"></i>删除</button>
          </div>
        </div>
        <div class="fp-actions">
          <button class="primary" type="submit"><i data-lucide="file-down"></i>下载游戏源码 · HTML</button>
          <button type="button" id="playDefaults" class="secondary"><i data-lucide="rotate-ccw"></i>恢复默认</button>
        </div>
        <output id="playStatus" class="fp-status" aria-live="polite"></output>
      </form>
    </details>`, root => {
    const stage = root.querySelector('#playStage')
    const prPanel = root.querySelector('#playPrPanel')
    const htmlOptions = root.querySelector('#playHtmlOptions')
    const liveStatus = root.querySelector('#playLiveStatus')
    const form = root.querySelector('#gameBuilder')
    const picker = root.querySelector('#landmarkPicker')
    const hintsRoot = root.querySelector('#clueHints')
    const presetsSelect = root.querySelector('#playPresets')
    const presetName = root.querySelector('#playPresetName')
    const status = root.querySelector('#playStatus')
    const count = form.elements.count
    let activeHandle = null
    let activeGame = null
    let previewTimer = null

    function selectedCards() {
      const checked = new Set([...form.querySelectorAll('[name="landmarks"]:checked')].map(input => input.value))
      return cards.filter(card => checked.has(card.id))
    }
    function renderClues() {
      const selected = selectedCards()
      count.value = String(selected.length)
      hintsRoot.replaceChildren()
      if (!selected.length) {
        const empty = document.createElement('p')
        empty.className = 'fp-empty'
        empty.textContent = '选择地标后可填写自定义线索。'
        hintsRoot.append(empty)
        return
      }
      for (const card of selected) {
        const label = document.createElement('label')
        label.textContent = card.name
        const input = document.createElement('input')
        input.name = `hint-${card.id}`
        input.maxLength = 60
        input.placeholder = '留空时显示地标名称'
        label.append(input)
        hintsRoot.append(label)
      }
    }
    function config() {
      const selected = selectedCards()
      const hints = {}
      for (const card of selected) {
        const value = form.elements[`hint-${card.id}`]?.value.trim()
        if (value) hints[card.id] = value
      }
      return {
        mode: form.elements.mode.value,
        seconds: Math.max(10, Number(form.elements.seconds.value) || 60),
        title: form.elements.title.value.trim() || '校园寻迹',
        cards: selected,
        hints,
      }
    }
    function source() {
      const serialized = JSON.stringify(config())
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
      return game.replace('/*CONFIG*/', () => serialized)
    }
    function refreshIframe() {
      const iframe = stage.querySelector('#gamePreview')
      if (!iframe) return
      const items = selectedCards()
      if (!items.length) {
        status.textContent = '至少选择一张地标卡片。'
        iframe.srcdoc = '<!doctype html><meta charset="utf-8"><p style="font:16px sans-serif;padding:24px">请选择至少一张地标卡片。</p>'
        return
      }
      status.textContent = `当前使用 ${items.length} 张卡片。`
      iframe.srcdoc = source()
    }
    function schedulePreview() {
      clearTimeout(previewTimer)
      previewTimer = setTimeout(refreshIframe, 180)
    }
    function refreshPresets(selected = '') {
      const presets = savedPlayPresets()
      presetsSelect.replaceChildren(new Option(presets.length ? '选择预设' : '暂无已存预设', ''))
      for (const item of presets) presetsSelect.add(new Option(item.name, item.name))
      if (selected && presets.some(item => item.name === selected)) presetsSelect.value = selected
    }
    function applyPreset(item) {
      form.elements.mode.value = item.mode === 'find' ? 'find' : 'pairs'
      form.elements.seconds.value = ['30', '60', '90'].includes(String(item.seconds)) ? String(item.seconds) : '60'
      form.elements.title.value = String(item.title || '校园寻迹').slice(0, 18)
      const chosen = new Set(Array.isArray(item.landmarks) ? item.landmarks : [])
      for (const input of form.querySelectorAll('[name="landmarks"]')) input.checked = chosen.has(input.value)
      renderClues()
      for (const [id, value] of Object.entries(item.hints || {})) {
        const input = form.elements[`hint-${id}`]
        if (input) input.value = String(value).slice(0, 60)
      }
      schedulePreview()
    }

    function unmountActive() {
      clearTimeout(previewTimer)
      activeHandle?.destroy?.()
      activeHandle = null
    }

    function selectGame(manifest) {
      unmountActive()
      activeGame = manifest
      prPanel.hidden = true
      stage.hidden = false
      root.querySelectorAll('[data-play-id]').forEach(b => b.classList.toggle('active', b.dataset.playId === manifest.id))
      root.querySelector('#playPrGuide').classList.remove('active')
      root.querySelector('#playActiveCat').textContent = manifest.category
      root.querySelector('#playActiveTitle').textContent = manifest.title
      root.querySelector('#playActiveHint').textContent = `操作：${manifest.controls}`
      root.querySelector('#playRestartBtn').hidden = false
      liveStatus.textContent = ''

      if (manifest.kind === 'module') {
        htmlOptions.hidden = true
        activeHandle = manifest.mount(stage, { onStatus: text => { liveStatus.textContent = text } })
      } else {
        htmlOptions.hidden = false
        if (manifest.mode) form.elements.mode.value = manifest.mode
        stage.replaceChildren()
        const iframe = document.createElement('iframe')
        iframe.id = 'gamePreview'
        iframe.title = `${manifest.title} 试玩`
        iframe.sandbox = 'allow-scripts'
        stage.append(iframe)
        if (manifest.htmlUrl) iframe.src = manifest.htmlUrl
        else refreshIframe()
        activeHandle = {
          restart: () => (manifest.htmlUrl ? (iframe.src = manifest.htmlUrl) : refreshIframe()),
          destroy: () => { iframe.remove() },
        }
      }
    }

    root.querySelectorAll('[data-play-id]').forEach(b => {
      b.onclick = () => {
        const found = playGames.find(g => g.id === b.dataset.playId)
        if (found) selectGame(found)
      }
    })
    root.querySelector('#playPrGuide').onclick = () => {
      unmountActive()
      activeGame = null
      root.querySelectorAll('[data-play-id]').forEach(b => b.classList.remove('active'))
      root.querySelector('#playPrGuide').classList.add('active')
      root.querySelector('#playActiveCat').textContent = 'PR 插件规范'
      root.querySelector('#playActiveTitle').textContent = '贡献新游戏到 Play'
      root.querySelector('#playActiveHint').textContent = '支持 JS 模块与沙盒 HTML 两种接入方式'
      root.querySelector('#playRestartBtn').hidden = true
      liveStatus.textContent = ''
      htmlOptions.hidden = true
      stage.hidden = true
      prPanel.hidden = false
    }
    root.querySelector('#playRestartBtn').onclick = () => activeHandle?.restart?.()

    picker.innerHTML = ''
    for (const card of cards) {
      const label = document.createElement('label')
      label.className = 'fp-check'
      const input = document.createElement('input')
      input.type = 'checkbox'
      input.name = 'landmarks'
      input.value = card.id
      input.checked = true
      const image = new Image()
      image.src = card.src
      image.alt = ''
      const text = document.createElement('span')
      text.textContent = card.name
      label.append(input, image, text)
      picker.append(label)
    }
    form.addEventListener('input', event => {
      if (event.target.name === 'landmarks') renderClues()
      schedulePreview()
    })
    form.addEventListener('change', event => {
      if (event.target.name === 'landmarks') {
        if (selectedCards().length > 8) {
          event.target.checked = false
          status.textContent = '最多选择 8 个地标。'
        }
        renderClues()
      }
      schedulePreview()
    })
    form.onsubmit = event => {
      event.preventDefault()
      if (!selectedCards().length) {
        status.textContent = '至少选择一张地标卡片。'
        return
      }
      const filename = `${config().title.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'campus-game'}.html`
      download(filename, source(), 'text/html')
      status.textContent = `已生成 ${filename}。`
    }
    root.querySelector('#playDefaults').onclick = () => {
      form.elements.mode.value = activeGame?.mode === 'find' ? 'find' : 'pairs'
      form.elements.seconds.value = '60'
      form.elements.title.value = '校园寻迹'
      for (const input of form.querySelectorAll('[name="landmarks"]')) input.checked = true
      renderClues()
      refreshIframe()
    }
    root.querySelector('#playSavePreset').onclick = () => {
      const name = presetName.value.trim()
      if (!name) return status.textContent = '请填写预设名称。'
      if (!selectedCards().length) return status.textContent = '至少选择一张地标卡片。'
      const presets = savedPlayPresets()
      const item = {
        name: name.slice(0, 30),
        ...config(),
        landmarks: selectedCards().map(card => card.id),
      }
      delete item.cards
      const index = presets.findIndex(preset => preset.name === item.name)
      if (index >= 0) presets[index] = item
      else presets.push(item)
      try {
        localStorage.setItem('openzgca.play.presets.v1', JSON.stringify(presets))
        refreshPresets(item.name)
        status.textContent = `已保存预设“${item.name}”。`
      } catch { status.textContent = '浏览器未允许本机保存。' }
    }
    root.querySelector('#playLoadPreset').onclick = () => {
      const item = savedPlayPresets().find(preset => preset.name === presetsSelect.value)
      if (!item) return status.textContent = '请选择已存预设。'
      presetName.value = item.name
      applyPreset(item)
      status.textContent = `已载入预设“${item.name}”。`
    }
    root.querySelector('#playDeletePreset').onclick = () => {
      const name = presetsSelect.value
      if (!name) return status.textContent = '请选择要删除的预设。'
      const next = savedPlayPresets().filter(item => item.name !== name)
      try {
        localStorage.setItem('openzgca.play.presets.v1', JSON.stringify(next))
        refreshPresets()
        status.textContent = `已删除预设“${name}”。`
      } catch { status.textContent = '浏览器未允许本机保存。' }
    }

    refreshPresets()
    renderClues()
    if (initialItem === 'pr') {
      root.querySelector('#playPrGuide').click()
    } else {
      const target = initialItem && playGames.find(g => g.id === initialItem)
      selectGame(target || playGames[0])
    }
    root.addEventListener('featurepage-dispose', () => unmountActive(), { once: true })
  })
}

const GLB_LIMIT_BYTES = 32 * 1024 * 1024
const GLB_LIMIT_TRIANGLES = 500000
const GLB_LIMIT_TEXTURE = 4096

function readGlbChunks(input) {
  const bytes = input instanceof ArrayBuffer
    ? new Uint8Array(input)
    : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (bytes.byteLength < 20) throw Error('文件过短，不是完整 GLB。')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== 0x46546c67) throw Error('文件头不是 GLB。')
  if (view.getUint32(4, true) !== 2) throw Error('仅支持 glTF 2.0 GLB。')
  const declaredLength = view.getUint32(8, true)
  if (declaredLength < 20 || declaredLength !== bytes.byteLength) throw Error('GLB 声明长度无效。')
  const chunks = []
  let offset = 12
  while (offset + 8 <= declaredLength) {
    const length = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    const start = offset + 8
    const end = start + length
    if (length % 4 || end > declaredLength) throw Error('GLB 数据块超出文件长度或未对齐。')
    chunks.push({ type, start, length })
    offset = end
  }
  const jsonChunk = chunks[0]
  if (!jsonChunk || jsonChunk.type !== 0x4e4f534a) throw Error('GLB 缺少 JSON 数据块。')
  const text = new TextDecoder().decode(bytes.subarray(jsonChunk.start, jsonChunk.start + jsonChunk.length))
  let gltf
  try {
    gltf = JSON.parse(text)
  } catch {
    throw Error('GLB 的 JSON 数据块无法解析。')
  }
  if (!gltf || gltf.asset?.version !== '2.0') throw Error('GLB 的 glTF 版本信息无效。')
  const binChunk = chunks.find(chunk => chunk.type === 0x004e4942)
  return { bytes, view, gltf, declaredLength, binChunk }
}

function imageDimensions(bytes, start, length) {
  if (length < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, length)
  if (bytes[start] === 0x89 && bytes[start + 1] === 0x50 && bytes[start + 2] === 0x4e && bytes[start + 3] === 0x47) {
    return length >= 24 ? { width: view.getUint32(16), height: view.getUint32(20) } : null
  }
  if (bytes[start] === 0xff && bytes[start + 1] === 0xd8) {
    let offset = 2
    while (offset + 3 < length) {
      if (bytes[start + offset] !== 0xff) {
        offset++
        continue
      }
      while (offset < length && bytes[start + offset] === 0xff) offset++
      const marker = bytes[start + offset++]
      if ([0xd8, 0xd9, 0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7].includes(marker)) continue
      if (offset + 2 > length) break
      const segment = view.getUint16(offset, false)
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (offset + 7 <= length) return { height: view.getUint16(offset + 3, false), width: view.getUint16(offset + 5, false) }
        return null
      }
      if (segment < 2) break
      offset += segment
    }
    return null
  }
  if (bytes[start] === 0x52 && bytes[start + 1] === 0x49 && bytes[start + 2] === 0x46 && bytes[start + 3] === 0x46 &&
      bytes[start + 8] === 0x57 && bytes[start + 9] === 0x45 && bytes[start + 10] === 0x42 && bytes[start + 11] === 0x50) {
    const kind = String.fromCharCode(...bytes.subarray(start + 12, start + 16))
    if (kind === 'VP8X' && length >= 30) {
      const width = 1 + bytes[start + 24] + (bytes[start + 25] << 8) + (bytes[start + 26] << 16)
      const height = 1 + bytes[start + 27] + (bytes[start + 28] << 8) + (bytes[start + 29] << 16)
      return { width, height }
    }
    if (kind === 'VP8 ' && length >= 30) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
    }
    if (kind === 'VP8L' && length >= 25) {
      const width = 1 + (((bytes[start + 21] | bytes[start + 22] << 8) & 0x3fff))
      const height = 1 + (((bytes[start + 22] >> 6) | bytes[start + 23] << 2 | bytes[start + 24] << 10) & 0x3fff)
      return { width, height }
    }
  }
  return null
}

function dataUriBytes(uri) {
  const comma = uri.indexOf(',')
  if (comma < 0) throw Error('内嵌贴图 URI 无效。')
  const header = uri.slice(0, comma)
  const payload = uri.slice(comma + 1)
  if (/;base64/i.test(header)) {
    const binary = atob(payload)
    return Uint8Array.from(binary, character => character.charCodeAt(0))
  }
  return new TextEncoder().encode(decodeURIComponent(payload))
}

function inspectImages({ gltf, bytes, binChunk }) {
  const issues = []
  let maxDimension = 0
  let embedded = 0
  for (const [index, image] of (gltf.images || []).entries()) {
    let source = null
    let byteLength = 0
    if (Number.isInteger(image.bufferView)) {
      const bufferView = gltf.bufferViews?.[image.bufferView]
      if (!bufferView || bufferView.buffer !== 0 || !binChunk) {
        issues.push(`第 ${index + 1} 张内嵌贴图的数据块无效`)
        continue
      }
      const start = binChunk.start + (bufferView.byteOffset || 0)
      byteLength = bufferView.byteLength || 0
      if (start < binChunk.start || start + byteLength > binChunk.start + binChunk.length) {
        issues.push(`第 ${index + 1} 张内嵌贴图超出二进制数据块`)
        continue
      }
      source = { bytes, start, length: byteLength }
    } else if (typeof image.uri === 'string' && image.uri.startsWith('data:')) {
      const payload = dataUriBytes(image.uri)
      source = { bytes: payload, start: 0, length: payload.byteLength }
      byteLength = payload.byteLength
    } else {
      issues.push(`第 ${index + 1} 张贴图未内嵌`)
      continue
    }
    embedded++
    const dimensions = imageDimensions(source.bytes, source.start, source.length)
    if (!dimensions || !dimensions.width || !dimensions.height) {
      issues.push(`第 ${index + 1} 张内嵌贴图的格式或尺寸无法识别（${byteLength} 字节）`)
      continue
    }
    maxDimension = Math.max(maxDimension, dimensions.width, dimensions.height)
  }
  return { embedded, maxDimension, issues }
}

const identityMatrix = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function multiplyMatrix(a, b) {
  const out = new Array(16).fill(0)
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k]
    }
  }
  return out
}

function trsMatrix(node) {
  if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix.map(Number)
  const [tx, ty, tz] = node.translation || [0, 0, 0]
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1]
  const [sx, sy, sz] = node.scale || [1, 1, 1]
  const x2 = x + x, y2 = y + y, z2 = z + z
  const xx = x * x2, xy = x * y2, xz = x * z2
  const yy = y * y2, yz = y * z2, zz = z * z2
  const wx = w * x2, wy = w * y2, wz = w * z2
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]
}

function transformPoint(matrix, x, y, z) {
  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ]
}

function accessorBounds(gltf, accessorIndex, binChunk) {
  const accessor = gltf.accessors?.[accessorIndex]
  if (!accessor) throw Error('网格引用了不存在的顶点访问器。')
  if (accessor.type !== 'VEC3') throw Error('位置访问器不是 VEC3。')
  const min = accessor.min
  const max = accessor.max
  if (Array.isArray(min) && Array.isArray(max) && min.length >= 3 && max.length >= 3 &&
      [...min.slice(0, 3), ...max.slice(0, 3)].every(Number.isFinite)) {
    return [min.slice(0, 3), max.slice(0, 3)]
  }
  if (accessor.componentType !== 5126 || !gltf.bufferViews || accessor.bufferView == null || !binChunk) {
    throw Error('位置访问器缺少可用边界。')
  }
  const bufferView = gltf.bufferViews[accessor.bufferView]
  if (!bufferView || bufferView.buffer !== 0) throw Error('位置数据缺少缓冲视图。')
  const start = binChunk.start + (bufferView.byteOffset || 0) + (accessor.byteOffset || 0)
  const stride = bufferView.byteStride || 12
  const count = Number(accessor.count)
  if (start < binChunk.start || count * stride + start > binChunk.start + binChunk.length) {
    throw Error('位置数据超出二进制数据块。')
  }
  const view = new DataView(binChunk.bytes.buffer, binChunk.bytes.byteOffset, binChunk.bytes.byteLength)
  const lower = [Infinity, Infinity, Infinity]
  const upper = [-Infinity, -Infinity, -Infinity]
  for (let index = 0; index < count; index++) {
    const offset = start + index * stride
    for (let axis = 0; axis < 3; axis++) {
      const value = view.getFloat32(offset + axis * 4, true)
      if (!Number.isFinite(value)) throw Error('位置数据包含无效数值。')
      lower[axis] = Math.min(lower[axis], value)
      upper[axis] = Math.max(upper[axis], value)
    }
  }
  return [lower, upper]
}

function collectBounds(gltf, binChunk) {
  const lower = [Infinity, Infinity, Infinity]
  const upper = [-Infinity, -Infinity, -Infinity]
  let found = false
  const add = (meshIndex, world) => {
    for (const primitive of gltf.meshes?.[meshIndex]?.primitives || []) {
      const accessorIndex = primitive.attributes?.POSITION
      if (!Number.isInteger(accessorIndex)) continue
      const [min, max] = accessorBounds(gltf, accessorIndex, binChunk)
      for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
        const point = transformPoint(world, x, y, z)
        if (!point.every(Number.isFinite)) continue
        found = true
        for (let axis = 0; axis < 3; axis++) {
          lower[axis] = Math.min(lower[axis], point[axis])
          upper[axis] = Math.max(upper[axis], point[axis])
        }
      }
    }
  }
  const nodes = gltf.nodes || []
  const scene = gltf.scenes?.[gltf.scene ?? 0]
  const roots = scene?.nodes?.length ? scene.nodes : nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node, index }) => !nodes.some(parent => parent.children?.includes(index)))
    .map(({ index }) => index)
  const parents = new Set()
  const visit = (index, parentMatrix, stack = new Set()) => {
    const node = nodes[index]
    if (!node || stack.has(index) || parents.has(index)) return
    parents.add(index)
    stack.add(index)
    const world = multiplyMatrix(parentMatrix, trsMatrix(node))
    if (Number.isInteger(node.mesh)) add(node.mesh, world)
    for (const child of node.children || []) visit(child, world, stack)
    stack.delete(index)
  }
  for (const index of roots) visit(index, identityMatrix())
  if (!roots.length && gltf.meshes?.length) {
    gltf.meshes.forEach((_, index) => add(index, identityMatrix()))
  }
  if (!found) throw Error('模型缺少可用的网格边界。')
  const size = upper.map((value, axis) => value - lower[axis])
  if (!size.every(value => Number.isFinite(value) && value > 0)) throw Error('模型包围盒没有有效厚度。')
  return { min: lower, max: upper, width: size[0], depth: size[2], height: size[1] }
}

export function parseGLBMetadata(input) {
  const parsed = readGlbChunks(input)
  const { gltf, bytes, view, declaredLength, binChunk } = parsed
  let triangles = 0
  let primitiveCount = 0
  for (const mesh of gltf.meshes || []) {
    for (const primitive of mesh.primitives || []) {
      primitiveCount++
      const mode = primitive.mode ?? 4
      if (![4, 5, 6].includes(mode)) continue
      const accessor = primitive.indices != null ? gltf.accessors?.[primitive.indices]
        : gltf.accessors?.[primitive.attributes?.POSITION]
      const count = Number(accessor?.count)
      if (!Number.isFinite(count)) throw Error('网格缺少有效的顶点或索引数量。')
      triangles += mode === 4 ? Math.floor(count / 3) : Math.max(0, count - 2)
    }
  }
  const images = inspectImages({ gltf, bytes, binChunk })
  const bbox = collectBounds(gltf, binChunk)
  return {
    glbVersion: Number(view.getUint32(4, true)),
    declaredLength,
    bytes: bytes.byteLength,
    meshes: gltf.meshes?.length || 0,
    primitives: primitiveCount,
    triangles,
    embeddedTextures: images.embedded,
    maxTexture: images.maxDimension,
    bbox,
    structuralIssues: images.issues,
  }
}

export async function inspectGLB(file) {
  const bytes = file instanceof Blob ? await file.arrayBuffer() : file
  const issues = []
  const byteLength = bytes?.byteLength ?? 0
  if (byteLength > GLB_LIMIT_BYTES) issues.push('文件超过 32 MiB')
  try {
    const metrics = parseGLBMetadata(bytes)
    if (metrics.triangles > GLB_LIMIT_TRIANGLES) issues.push('三角面超过 50 万')
    if (metrics.maxTexture > GLB_LIMIT_TEXTURE) issues.push('贴图边长超过 4096 px')
    issues.push(...metrics.structuralIssues)
    return { valid: true, ok: issues.length === 0, issues, metrics }
  } catch (error) {
    return {
      valid: false,
      ok: false,
      issues: [error.message || 'GLB 无法解析'],
      metrics: null,
    }
  }
}

function renderInspection(report, file, result) {
  report.removeAttribute('aria-busy')
  report.replaceChildren()
  const head = document.createElement('div')
  head.className = 'fp-panel-head'
  const heading = document.createElement('div')
  const small = document.createElement('small')
  small.textContent = file.name
  const title = document.createElement('h2')
  title.textContent = result.ok ? '预检通过' : result.valid ? '发现问题' : 'GLB 无效'
  heading.append(small, title)
  const badge = document.createElement('span')
  badge.className = `fp-result-badge ${result.ok ? 'pass' : 'fail'}`
  badge.append(createElement(result.ok ? Check : AlertTriangle), result.ok ? '可提交' : '需处理')
  head.append(heading, badge)
  report.append(head)

  if (result.metrics) {
    const m = result.metrics
    const grid = document.createElement('dl')
    grid.className = 'fp-metrics'
    const metrics = [
      ['文件', `${(m.bytes / 1048576).toFixed(2)} MiB`],
      ['网格', `${m.meshes} 个`],
      ['三角面', m.triangles.toLocaleString('zh-CN')],
      ['内嵌贴图', m.embeddedTextures ? `最大 ${m.maxTexture} px` : '无'],
      ['包围盒 W × D × H', `${m.bbox.width.toFixed(3)} × ${m.bbox.depth.toFixed(3)} × ${m.bbox.height.toFixed(3)} m`],
      ['GLB', `glTF ${m.glbVersion} · ${m.primitives} 个绘制原语`],
    ]
    for (const [term, value] of metrics) {
      const pair = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = term
      const dd = document.createElement('dd')
      dd.textContent = value
      pair.append(dt, dd)
      grid.append(pair)
    }
    report.append(grid)
  }
  if (result.issues.length) {
    const list = document.createElement('ul')
    list.className = 'fp-issues'
    for (const issue of result.issues) {
      const item = document.createElement('li')
      item.textContent = issue
      list.append(item)
    }
    report.append(list)
  } else {
    const note = document.createElement('p')
    note.textContent = '本机检查通过。投稿前仍请人工核对比例、原点、法线、封闭性、壁厚和隐私信息。'
    report.append(note)
  }
}
