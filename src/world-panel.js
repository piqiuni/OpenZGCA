import { createIcons, X, Play, Pause, ChevronLeft, ChevronRight, Sun, Moon, Snowflake, Leaf, Footprints, Box, Plus, ArrowUp, ArrowDown, Trash2, Save, FolderOpen, Link, FileDown, Upload } from 'lucide'
import { getSceneLighting, setSceneLighting, flyToPlace, stopFly } from './view/explorer.js'
import './world-panel.css'

const icons = {
  X, Play, Pause, ChevronLeft, ChevronRight, Sun, Moon, Snowflake, Leaf,
  Footprints, Box, Plus, ArrowUp, ArrowDown, Trash2, Save, FolderOpen, Link, FileDown, Upload,
}

const STORAGE_KEY = 'openzgca.world.routes.v1'

const TIMES = [
  [0, '白昼'],
  [1, '黄昏'],
  [2, '夜晚'],
]

const SEASONS = [
  [0, '常规'],
  [1, '秋季'],
  [2, '雪景'],
]

function download(name, text, type = 'application/json') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

function parseSharedRoute(byId, hash = location.hash) {
  const query = String(hash || '').split('?')[1]
  if (!query) return null
  const params = new URLSearchParams(query)
  const ids = (params.get('stops') || '').split(',').map(v => v.trim()).filter(Boolean)
  let notes = []
  try {
    const parsed = JSON.parse(params.get('notes') || '[]')
    if (Array.isArray(parsed)) notes = parsed
  } catch {}
  const stops = ids
    .map((id, i) => ({ id, note: String(notes[i] || '').slice(0, 300) }))
    .filter(s => byId.has(s.id))
  return stops.length ? {
    name: (params.get('name') || '分享路线').slice(0, 80),
    stops,
  } : null
}

export function createWorldPanel({ panel, places, select, ensureViewer, openWalk, openDorm, openSmart, toast, onClose }) {
  const allPlaces = [...new Map((places || []).filter(Boolean).map(p => [p.id, p])).values()]
  const byId = new Map(allPlaces.map(p => [p.id, p]))
  const presets = [
    {
      name: '校园初见',
      ids: ['gate', 'plaza', 'bridge', 'atrium', 'north'],
      desc: '正门 → 广场 → 连廊 → 中庭 → 北侧建筑',
    },
    {
      name: 'C-D 空中连廊',
      ids: ['skyway-close', 'bridge', 'dwalk', 'atrium'],
      desc: '空中连廊全线视角与 C/D 区衔接',
    },
    {
      name: '大悦城与故宫北院',
      ids: ['skyway', 'shop', 'palace-north', 'home'],
      desc: '周边大悦城、故宫北院与校园全景',
    },
  ].map(p => ({
    name: p.name,
    desc: p.desc,
    stops: p.ids.filter(id => byId.has(id)).map(id => ({ id, note: '' })),
  }))

  let route = { name: presets[0].name, stops: presets[0].stops.map(s => ({ ...s })) }
  let activeIndex = 0
  let autoTimer = null
  let playing = false
  let mounted = false

  function stopAuto() {
    playing = false
    if (autoTimer !== null) {
      clearInterval(autoTimer)
      autoTimer = null
    }
    stopFly()
    updatePlaybackUI()
  }

  function updatePlaybackUI() {
    if (!mounted) return
    const btn = panel.querySelector('#wpPlay')
    if (btn) {
      btn.setAttribute('aria-pressed', String(playing))
      btn.innerHTML = `<i data-lucide="${playing ? 'pause' : 'play'}"></i>${playing ? '暂停导览' : '自动导览'}`
      createIcons({ root: btn, icons })
    }
    const prev = panel.querySelector('#wpPrev')
    const next = panel.querySelector('#wpNext')
    if (prev) prev.disabled = !route.stops.length || activeIndex <= 0
    if (next) next.disabled = !route.stops.length || activeIndex >= route.stops.length - 1
    const caption = panel.querySelector('#wpCaption')
    if (caption) {
      const stop = route.stops[activeIndex]
      const place = stop && byId.get(stop.id)
      caption.textContent = place
        ? `第 ${activeIndex + 1}/${route.stops.length} 站 · ${place.name}${stop.note ? ` — ${stop.note}` : ''}`
        : '请选择或添加导览站点'
    }
    panel.querySelectorAll('[data-wp-stop]').forEach((el, i) => {
      el.classList.toggle('active', i === activeIndex)
    })
  }

  async function goToStop(index) {
    if (!route.stops.length) return
    activeIndex = Math.max(0, Math.min(route.stops.length - 1, index))
    updatePlaybackUI()
    const stop = route.stops[activeIndex]
    const place = stop && byId.get(stop.id)
    if (!place) return
    try {
      await ensureViewer()
      if (panel.hidden) return
      if (place.overview || place.floor) {
        await select(place, undefined, { keepTour: true })
      } else {
        await flyToPlace(place, 1150)
      }
    } catch (err) {
      console.warn('World tour step failed', err)
    }
  }

  function toggleAuto() {
    if (!route.stops.length) return toast?.('请先添加至少一个站点')
    if (playing) {
      stopAuto()
      return
    }
    playing = true
    updatePlaybackUI()
    goToStop(activeIndex)
    autoTimer = setInterval(() => {
      if (panel.hidden) {
        stopAuto()
        return
      }
      if (document.hidden) return
      const next = (activeIndex + 1) % route.stops.length
      goToStop(next)
    }, 5500)
  }

  function readSaved() {
    try {
      const v = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
      return Array.isArray(v) ? v : []
    } catch { return [] }
  }

  function writeSaved(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
      return true
    } catch {
      toast?.('浏览器未允许本机保存，请改用导出 JSON')
      return false
    }
  }

  function refreshSaved(selectedName = '') {
    const sel = panel.querySelector('#wpSaved')
    if (!sel) return
    const saved = readSaved()
    sel.replaceChildren(new Option(saved.length ? '选择已保存路线' : '暂无已保存路线', ''))
    for (const item of saved) sel.add(new Option(item.name, item.name))
    if (selectedName && saved.some(item => item.name === selectedName)) sel.value = selectedName
  }

  function renderStopPills() {
    const pills = panel.querySelector('#wpStopPills')
    if (pills) {
      pills.replaceChildren()
      route.stops.forEach((s, i) => {
        const place = byId.get(s.id)
        if (!place) return
        const b = document.createElement('button')
        b.type = 'button'
        b.dataset.wpStop = String(i)
        b.className = i === activeIndex ? 'active' : ''
        b.textContent = `${i + 1}. ${place.name}`
        b.onclick = () => { stopAuto(); goToStop(i) }
        pills.append(b)
      })
    }
    const editor = panel.querySelector('#wpEditorList')
    if (editor) {
      editor.replaceChildren()
      route.stops.forEach((s, i) => {
        const place = byId.get(s.id)
        if (!place) return
        const row = document.createElement('div')
        row.className = 'wp-edit-row'
        const name = document.createElement('strong')
        name.textContent = `${i + 1}. ${place.name}`
        const note = document.createElement('input')
        note.value = s.note || ''
        note.maxLength = 300
        note.placeholder = '站点备注（选填）'
        note.oninput = () => { route.stops[i].note = note.value.slice(0, 300); updatePlaybackUI() }
        const btns = document.createElement('div')
        btns.className = 'wp-edit-btns'
        for (const [iconName, label, disabled, fn] of [
          ['arrow-up', '上移', i === 0, () => { [route.stops[i - 1], route.stops[i]] = [route.stops[i], route.stops[i - 1]]; renderStopPills() }],
          ['arrow-down', '下移', i === route.stops.length - 1, () => { [route.stops[i + 1], route.stops[i]] = [route.stops[i], route.stops[i + 1]]; renderStopPills() }],
          ['trash-2', '移除', false, () => { route.stops.splice(i, 1); activeIndex = Math.min(activeIndex, Math.max(0, route.stops.length - 1)); renderStopPills() }],
        ]) {
          const bt = document.createElement('button')
          bt.type = 'button'
          bt.title = label
          bt.disabled = disabled
          bt.innerHTML = `<i data-lucide="${iconName}"></i>`
          bt.onclick = fn
          btns.append(bt)
        }
        row.append(name, note, btns)
        editor.append(row)
      })
      createIcons({ root: editor, icons })
    }
    const nameInput = panel.querySelector('#wpRouteName')
    if (nameInput && nameInput.value !== route.name) nameInput.value = route.name
    updatePlaybackUI()
  }

  function syncLightingUI() {
    const cur = getSceneLighting()
    panel.querySelectorAll('[data-wp-time]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.wpTime) === cur.time)
    })
    panel.querySelectorAll('[data-wp-season]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.wpSeason) === cur.season)
    })
  }

  function render() {
    mounted = true
    const cur = getSceneLighting()
    panel.innerHTML = `<div class="wp-head">
      <div><small>漫游与环境</small><h2>三维漫游与导览</h2></div>
      <button type="button" id="wpClose" title="收起 World 面板" aria-label="收起 World 面板"><i data-lucide="x"></i></button>
    </div>
    <div class="wp-section">
      <h3>光照与季节</h3>
      <div class="wp-seg" role="group" aria-label="时段">
        ${TIMES.map(([val, label]) => `<button type="button" data-wp-time="${val}" class="${val === cur.time ? 'active' : ''}">${label}</button>`).join('')}
      </div>
      <div class="wp-seg" role="group" aria-label="季节">
        ${SEASONS.map(([val, label]) => `<button type="button" data-wp-season="${val}" class="${val === cur.season ? 'active' : ''}">${label}</button>`).join('')}
      </div>
    </div>
    <div class="wp-section">
      <h3>一键漫游</h3>
      <div class="wp-quick-grid">
        <button type="button" id="wpWalk" class="secondary"><i data-lucide="footprints"></i>第一人称步行</button>
        <button type="button" id="wpDorm" class="secondary"><i data-lucide="box"></i>C3 宿舍参考户型</button>
        <button type="button" id="wpSmart" class="secondary"><i data-lucide="sun"></i>智能家居演示</button>
      </div>
    </div>
    <div class="wp-section">
      <h3>主题自动导览</h3>
      <div class="wp-presets">
        ${presets.map((p, i) => `<button type="button" data-wp-preset="${i}" title="${p.desc}">${p.name}</button>`).join('')}
      </div>
      <div id="wpStopPills" class="wp-stops"></div>
      <p id="wpCaption" class="wp-caption" aria-live="polite"></p>
      <div class="wp-playbar">
        <button type="button" id="wpPrev" class="secondary" aria-label="上一站"><i data-lucide="chevron-left"></i></button>
        <button type="button" id="wpPlay" class="primary"><i data-lucide="play"></i>自动导览</button>
        <button type="button" id="wpNext" class="secondary" aria-label="下一站"><i data-lucide="chevron-right"></i></button>
      </div>
    </div>
    <details class="wp-more">
      <summary>自定义与分享路线</summary>
      <div class="wp-editor">
        <label>路线名称<input id="wpRouteName" maxlength="80" value="${route.name}"></label>
        <div class="wp-add-row">
          <select id="wpAddSelect">${allPlaces.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select>
          <button type="button" id="wpAddStop" class="secondary"><i data-lucide="plus"></i>添加</button>
        </div>
        <div id="wpEditorList"></div>
        <div class="wp-util-row">
          <button type="button" id="wpShare" class="secondary"><i data-lucide="link"></i>复制分享链接</button>
          <button type="button" id="wpExport" class="secondary"><i data-lucide="file-down"></i>导出 JSON</button>
          <label class="secondary wp-file"><i data-lucide="upload"></i>导入 JSON<input id="wpImport" type="file" accept=".json,application/json" hidden></label>
        </div>
        <div class="wp-save-row">
          <select id="wpSaved"><option value="">暂无已保存路线</option></select>
          <button type="button" id="wpSave" class="secondary" title="保存"><i data-lucide="save"></i></button>
          <button type="button" id="wpLoad" class="secondary" title="载入"><i data-lucide="folder-open"></i></button>
          <button type="button" id="wpDelete" class="secondary" title="删除"><i data-lucide="trash-2"></i></button>
        </div>
      </div>
    </details>`

    createIcons({ root: panel, icons })

    panel.querySelector('#wpClose').onclick = () => onClose?.()
    panel.querySelectorAll('[data-wp-time]').forEach(b => {
      b.onclick = async () => {
        await ensureViewer()
        const curLight = getSceneLighting()
        setSceneLighting(Number(b.dataset.wpTime), curLight.season)
        syncLightingUI()
      }
    })
    panel.querySelectorAll('[data-wp-season]').forEach(b => {
      b.onclick = async () => {
        await ensureViewer()
        const curLight = getSceneLighting()
        setSceneLighting(curLight.time, Number(b.dataset.wpSeason))
        syncLightingUI()
      }
    })
    panel.querySelector('#wpWalk').onclick = () => { stopAuto(); openWalk?.() }
    panel.querySelector('#wpDorm').onclick = () => { stopAuto(); openDorm?.() }
    panel.querySelector('#wpSmart').onclick = () => { stopAuto(); openSmart?.() }

    panel.querySelectorAll('[data-wp-preset]').forEach(b => {
      b.onclick = () => {
        stopAuto()
        const preset = presets[Number(b.dataset.wpPreset)]
        if (!preset) return
        route = { name: preset.name, stops: preset.stops.map(s => ({ ...s })) }
        activeIndex = 0
        renderStopPills()
        goToStop(0)
      }
    })
    panel.querySelector('#wpPlay').onclick = toggleAuto
    panel.querySelector('#wpPrev').onclick = () => { stopAuto(); goToStop(activeIndex - 1) }
    panel.querySelector('#wpNext').onclick = () => { stopAuto(); goToStop(activeIndex + 1) }

    panel.querySelector('#wpRouteName').oninput = e => { route.name = e.target.value.slice(0, 80) }
    panel.querySelector('#wpAddStop').onclick = () => {
      const id = panel.querySelector('#wpAddSelect').value
      if (!byId.has(id)) return
      route.stops.push({ id, note: '' })
      renderStopPills()
    }
    panel.querySelector('#wpShare').onclick = async () => {
      if (!route.stops.length) return toast?.('请先添加站点')
      const params = new URLSearchParams({ stops: route.stops.map(s => s.id).join(','), name: route.name })
      if (route.stops.some(s => s.note)) params.set('notes', JSON.stringify(route.stops.map(s => s.note || '')))
      const url = new URL(location.href)
      url.hash = `world?${params}`
      try {
        await navigator.clipboard.writeText(url.href)
        toast?.('路线分享链接已复制')
      } catch {
        toast?.('无法自动复制，请从地址栏分享')
      }
    }
    panel.querySelector('#wpExport').onclick = () => {
      if (!route.stops.length) return toast?.('请先添加站点')
      download('campus-route.json', JSON.stringify(route, null, 2))
    }
    panel.querySelector('#wpImport').onchange = async e => {
      const file = e.target.files?.[0]
      if (!file) return
      try {
        const data = JSON.parse(await file.text())
        const rows = Array.isArray(data) ? data : data?.stops
        if (!Array.isArray(rows)) throw Error()
        const stops = rows
          .map(s => typeof s === 'string' ? { id: s, note: '' } : { id: String(s?.id || ''), note: String(s?.note || '').slice(0, 300) })
          .filter(s => byId.has(s.id))
        if (!stops.length) throw Error()
        stopAuto()
        route = { name: String(data?.name || file.name.replace(/\.json$/i, '')).slice(0, 80), stops }
        activeIndex = 0
        renderStopPills()
        toast?.(`已导入 ${stops.length} 个站点`)
      } catch {
        toast?.('JSON 中没有可用的路线站点')
      } finally { e.target.value = '' }
    }
    panel.querySelector('#wpSave').onclick = () => {
      const name = panel.querySelector('#wpRouteName').value.trim()
      if (!name || !route.stops.length) return toast?.('请填写路线名称并添加站点')
      route.name = name
      const saved = readSaved()
      const idx = saved.findIndex(item => item.name === name)
      const entry = { name, stops: route.stops.map(s => ({ ...s })) }
      if (idx >= 0) saved[idx] = entry
      else saved.push(entry)
      if (writeSaved(saved)) {
        refreshSaved(name)
        toast?.(`已保存“${name}”`)
      }
    }
    panel.querySelector('#wpLoad').onclick = () => {
      const name = panel.querySelector('#wpSaved').value
      const found = readSaved().find(item => item.name === name)
      if (!found) return toast?.('请先选择已保存路线')
      stopAuto()
      route = { name: found.name, stops: (found.stops || []).filter(s => byId.has(s.id)).map(s => ({ ...s })) }
      activeIndex = 0
      renderStopPills()
    }
    panel.querySelector('#wpDelete').onclick = () => {
      const name = panel.querySelector('#wpSaved').value
      if (!name) return toast?.('请先选择路线')
      const next = readSaved().filter(item => item.name !== name)
      if (writeSaved(next)) {
        refreshSaved()
        toast?.(`已删除“${name}”`)
      }
    }

    refreshSaved()
    renderStopPills()
    syncLightingUI()
  }

  return {
    open(hash = location.hash) {
      const shared = parseSharedRoute(byId, hash)
      if (shared) {
        route = shared
        activeIndex = 0
      }
      document.body.classList.add('world-open')
      panel.hidden = false
      render()
    },
    hide() {
      stopAuto()
      document.body.classList.remove('world-open')
      panel.hidden = true
    },
    stopAuto,
  }
}
