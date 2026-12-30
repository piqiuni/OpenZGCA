import { createIcons, Building2, Layers, DoorOpen, MapPinned, Shapes, Plus, Camera, Box,
  ClipboardList, Flag, PencilLine, Search, ChevronRight, RefreshCw, X, ListTree, LocateFixed,
  ArrowLeft, History, LockKeyhole, Check, FileDown, Copy, Eye, Printer, Footprints, Upload, Monitor, Sparkles, AlertTriangle } from 'lucide'
import { printCatalog } from '../server/print-catalog.js'
import { apiUrl, cachedJson, invalidateCache } from './api.js'
import { readNickname, rememberNickname } from './nickname.js'
import { createPlan } from './space-plan.js'
import { elevationOf } from './maps/zgca/model/src/court-levels.js'
import { regionFeatures } from './maps/zgca/model/src/region-plan.js'
import { registerSpace } from './maps/zgca/model/src/registration.js'
import { stops } from './maps/zgca/model/src/sky-plan.js'
import campusMap from './maps/zgca/map.json'
import { refreshModels, prepareLayout, setPreviewVersions } from './view/explorer.js'
import './spaces.css'

const placeNames = new Map([
  ['home', campusMap.name],
  ['dorm', 'C3 宿舍参考户型'],
  ...campusMap.places.map(p => [p.id, p.name]),
])

const labels = {zone:'区域', building:'建筑', floor:'楼层', room:'房间', area:'局部空间'}
const symbols = {zone:'map-pinned', building:'building-2', floor:'layers', room:'door-open', area:'shapes'}
const sources = {unknown:'待调查', reference:'模型参考', template:'参考模板', community:'社区修订'}
const states = {pending:'待审核', accepted:'已合并', returned:'已退回', resolved:'已解决'}
const actions = {add:'新增', edit:'修订', correct:'纠错', photo:'补图'}
const taskStates = {open:'待认领', claimed:'进行中', calibrate:'待校准', review:'待审核', done:'已完成'}
const layers = {
  outdoor:['室外覆盖',{building:['建筑','#7ac9b6'],pave:['广场与铺装','#f6dfb7'],road:['道路','#a6bacb'],walk:['连廊','#bd82af'],skyway:['空中天桥','#c25438'],lawn:['绿地','#bbdfac'],empty:['待补充','#f6f9fa']}],
  source:['结构来源', {reference:['模型参考','#aad9cd'],template:['模板','#afcfe9'],community:['社区','#d2bde9'],unknown:['未知','#d3dbdf']}],
  survey:['内部调查', {empty:['待调查','#e4e9ec'],template:['仅模板','#afcfe9'],partial:['有补充','#87d5bd']}],
  jobs:['共建任务', {empty:['无关联','#dce5e6'],open:['待处理','#f4c080'],done:['已完成','#87d5bd']}],
  media:['素材归档', {empty:['未归档','#dce5e6'],done:['已归档','#87d5bd']}],
  models:['模型投稿', {empty:['暂无','#dce5e6'],open:['进行中','#f4c080'],done:['已审核','#87d5bd']}],
  issues:['待处理纠错', {empty:['无记录','#dce5e6'],open:['待处理','#f0a08d']}],
}
const next = {zone:'building', building:'floor', floor:'room', room:'area', area:'area'}
const mapped = t => t.status==='done' && t.scope==='interior' && t.modelUrl && t.floorPlacement
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const icon = name => `<i data-lucide="${name}"></i>`
const go = (item, content = esc(item.name)) => `<button data-space="${esc(item.id)}">${content}</button>`
const control = (key, symbol, text, style = '', hidden = false) =>
  `<button type="button" class="${style}" data-op="${key}"${hidden ? ' hidden' : ''}>${icon(symbol)}${text}</button>`
const square = (key, symbol, title, hidden = false) =>
  `<button class="at-square" data-op="${key}" title="${title}" aria-label="${title}"${hidden ? ' hidden' : ''}>${icon(symbol)}</button>`
const area = points => Math.abs(points.reduce((sum, [x,z], i) => {
  const [u,v] = points[(i+1)%points.length]
  return sum+x*v-u*z
},0))/2
function centerOf(item) {
  if (item.center) return item.center
  const p = item.polygon
  return p?.length ? [0,1].map(i => p.reduce((sum,v) => sum+v[i],0)/p.length) : null
}
async function request(path = '', body) {
  if (!path && body === undefined) return cachedJson('/api/spaces')
  const res = await fetch(apiUrl('/api/spaces' + path), body instanceof FormData ? {method:'POST',body} : body && {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  })
  const result = await res.json().catch(() => null)
  if (!res.ok || !result) throw new Error(result?.error || `空间服务不可用 (${res.status})`)
  invalidateCache('/api/spaces')
  return result
}

export function setupSpaces({ $, toast, close, tasks, locate, enterWalk, showDorm, openPrompt, openDesk, openAlignment }) {
  const root = $('atlas')
  let plan, epoch = 0, user, data, linked, current, mode, draft, marker, reviewing, filter = 'all'
  let loadedAt = 0
  let index = new Map(), children = new Map(), counts = new Map()
  let layer = 'outdoor', contributions = new Map()
  let spot, wide = false, reportReturn
  let doneCycle = 0
  let atlasView = 'map', wizardMode = 'upload', wizardFile = null, wizardCheck = null, wizardChecking = false
  let boardSearch = '', boardKind = '', boardStatus = ''
  const accountsDialog = () => document.getElementById('account')?.getAttribute('aria-haspopup') === 'dialog'
  function requireLogin() {
    if (user?.login) return true
    if (accountsDialog()) document.getElementById('account')?.click()
    else location.assign('/auth/github')
    return false
  }
  const outside = () => data.spaces.filter(s=>!s.indoor && s.kind!=='zone' && (s.center || s.polygon))
  const publicLayout = id => (data.previews || []).filter(p=>p.spaceId===id)
  const previewUrl = t => data.layoutCopies?.[t.modelUrl] || publicLayout(t.spaceId).find(p=>p.ownTask===t.id)?.modelUrl || t.modelUrl
  const modelEntries = () => {
    const result = (data.previews || []).map(p=>({
      ...p, completeness:p.completeness==='complete' ? 'complete' : 'partial',
    }))
    const seen = new Set(result.map(p=>p.ownTask).filter(Boolean))
    for (const t of (linked || []).filter(mapped)) {
      if (seen.has(t.id)) continue
      result.push({...t.floorPlacement,spaceId:t.spaceId,ownTask:t.id,modelUrl:previewUrl(t),
        completeness:t.floorPlacement.completeness==='complete' ? 'complete' : 'partial'})
    }
    return result
  }
  const modeled = new Set()
  const mark = id => modeled.has(id) ? '<b class="at-modeled">部分已建模</b>' : ''
  const previews = id => publicLayout(id).filter(p=>!p.ownTask || !linked?.some(t=>t.id===p.ownTask && mapped(t)))
  const modelCoverage = space => modelEntries().flatMap(entry=>{
    if (entry.polygon?.length < 3 || !chain(index.get(entry.spaceId)).some(s=>s.id===space.id)) return []
    const owner = index.get(entry.spaceId)
    return owner ? [{...entry,elevation:elevationOf(owner)}] : []
  })
  const reports = () => data.proposals.filter(p=>p.point && !p.indoor && p.status==='pending')
  let moving, desk
  const tree = item => children.get(item.id) || []
  const chain = item => {
    const result = []
    for (let p=item; p; p=index.get(p.parentId)) result.unshift(p)
    return result
  }
  const path = item => chain(item).map(i => i.name).join(' / ')
  const floor = () => chain(current).find(i => i.kind === 'floor')
  const building = () => chain(current).find(i => i.kind === 'building')
  const usingTemplate = () => $('atForm')?.elements.templateId?.checked
  function rebuildDerived() {
    modeled.clear()
    for (const p of modelEntries()) {
      for (const s of chain(index.get(p.spaceId))) if (s?.kind !== 'zone') modeled.add(s.id)
    }
    contributions = new Map()
    counts = new Map()
    for (const t of linked || []) for (const s of chain(index.get(t.spaceId))) {
      if (!contributions.has(s.id)) contributions.set(s.id,[])
      contributions.get(s.id).push(t)
    }
    for (const p of data.proposals.filter(p => p.action === 'correct' && p.status === 'pending')) {
      for (const item of chain(index.get(p.targetId))) counts.set(item.id,1+(counts.get(item.id)||0))
    }
  }
  function placeTemplate() {
    const {length, width} = building().roomTemplate
    const angle = $('atAngle').valueAsNumber * Math.PI / 180
    $('atRotation').textContent = `${$('atAngle').value}°`
    draft = !marker || !usingTemplate() ? [] : [[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v]) => {
      const x=u*length/2, z=v*width/2
      return [marker[0]+x*Math.cos(angle)-z*Math.sin(angle),marker[1]+x*Math.sin(angle)+z*Math.cos(angle)]
    })
    showMap()
    updateMeasure()
  }
  const drawIcons = () => createIcons({root, icons:{ Building2, Layers, DoorOpen, MapPinned, Shapes, Printer,
    Plus, Camera, Box, ClipboardList, Flag, PencilLine, Search, ChevronRight, RefreshCw, X,
    ListTree, LocateFixed, ArrowLeft, History, LockKeyhole, Check, FileDown, Copy, Eye, Footprints, Upload, Monitor, Sparkles, AlertTriangle }})
  function hide() {
    if (root.hidden) {
      document.body.classList.remove('atlas-open')
      return
    }
    epoch++
    plan?.destroy()
    plan = null
    root.hidden = true
    root.replaceChildren()
    document.body.classList.remove('mapping')
    document.body.classList.remove('atlas-open')
    $('spaces')?.classList.remove('active')
    if (location.hash.startsWith('#spaces') || location.hash.startsWith('#tasks')) {
      history.replaceState(null,'',location.pathname+location.search)
    }
  }
  function restoreReport() {
    const target=reportReturn
    reportReturn=null
    if (target?.id && index.has(target.id)) return select(target.id,false,null,target.layer)
    return select(reviewing?.targetId || current?.id)
  }
  function cancel() {
    if (root.hidden) return false
    if (root.classList.contains('at-browsing')) root.classList.remove('at-browsing')
    else if (mode==='review' && reportReturn) restoreReport()
    else if (mode) select(layer==='outdoor' ? chain(current)[0].id : current.id)
    else close()
    return true
  }
  function setAtlasView(view) {
    atlasView = view
    root.classList.toggle('at-board-open', view !== 'map')
    root.querySelectorAll('[data-at-view]').forEach(b => {
      b.classList.toggle('active', b.dataset.atView === view)
      b.setAttribute('aria-pressed', String(b.dataset.atView === view))
    })
    const board = $('atBoard')
    if (!board) return
    if (view === 'map') {
      board.hidden = true
      if (current) history.replaceState(null, '', `#spaces/${current.id}`)
      plan?.resize?.()
    } else {
      board.hidden = false
      if (view === 'tasks') history.replaceState(null, '', '#tasks')
      renderBoard()
    }
  }
  function taskCounts() {
    const list = linked || []
    const openCount = list.filter(t => ['open', 'claimed', 'calibrate'].includes(tasks.displayStatus ? tasks.displayStatus(t) : t.status)).length
    const pendingProposals = data?.proposals?.filter(p => p.status === 'pending').length || 0
    const reviewTasks = list.filter(t => (tasks.displayStatus ? tasks.displayStatus(t) : t.status) === 'review').length
    return { openCount, pendingProposals, reviewTotal: pendingProposals + reviewTasks }
  }
  function renderBoard() {
    const board = $('atBoard')
    if (!board || !data) return
    const list = linked || []
    const statusOf = t => tasks.displayStatus ? tasks.displayStatus(t) : t.status
    const labelOf = t => tasks.badgeLabel ? tasks.badgeLabel(t) : (taskStates[t.status] || t.status)
    const proposals = data.proposals || []
    const doneOnMap = list.filter(t => t.status === 'done' && t.kind === '建模' && t.modelUrl && t.point && !t.asset)
    const q = boardSearch.trim().toLowerCase()

    const filteredTasks = list.filter(t => {
      const st = statusOf(t)
      if (atlasView === 'mine' && !t.mine) return false
      if (atlasView === 'review' && st !== 'review') return false
      if (boardKind && t.kind !== boardKind) return false
      if (boardStatus && st !== boardStatus) return false
      if (!q) return true
      return [t.title, t.spacePath, t.place, t.id, t.nickname, t.asset?.id]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(q))
    })
    const filteredProposals = proposals.filter(p => {
      if (atlasView === 'mine' && !p.mine) return false
      if (atlasView === 'review' && p.status !== 'pending') return false
      if (atlasView === 'tasks' && p.status !== 'pending') return false
      if (!q) return true
      return [p.category, p.name, p.description, index.get(p.targetId)?.name]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(q))
    })
    const heading = atlasView === 'mine' ? '我的参与与提案' : atlasView === 'review' ? '待审核队列' : '共建任务清单'
    const hint = atlasView === 'mine'
      ? '集中查看我认领/提交的模型任务与空间提案。'
      : atlasView === 'review'
        ? '处理待审核的模型投稿与空间纠错提案。'
        : '所有任务已合并至共建地图；可按状态筛选或点击进入详情。'

    board.innerHTML = `<div class="at-board-inner">
      <div class="at-board-head">
        <div><h2>${heading}</h2><p>${hint} 改代码或提功能建议请走 <a href="https://github.com/piqiuni/OpenZGCA" target="_blank" rel="noopener noreferrer">GitHub PR ↗</a>（<button type="button" class="at-link-btn" data-board-op="github-diff">查看与模型共建的区别</button>）。</p></div>
        <div class="at-board-actions">
          <button type="button" class="primary" data-board-op="new">${icon('plus')}发布新任务</button>
          <button type="button" class="secondary" data-board-op="template">${icon('upload')}上传为模板</button>
          <button type="button" class="secondary" data-board-op="locate-done" ${doneOnMap.length ? '' : 'hidden'} title="在 3D 校园中飞往已通过审核的室外模型">${icon('locate-fixed')}定位已完成模型 ${doneOnMap.length}</button>
          <button type="button" class="secondary" data-board-op="tutorial">${icon('eye')}查看完整图文与视频教程</button>
        </div>
      </div>
      <div class="at-board-filters">
        <label class="at-search">${icon('search')}<input id="boardSearch" type="search" value="${esc(boardSearch)}" placeholder="搜索标题、空间或任务 ID"></label>
        <div class="at-chip-group">
          ${['','采集','建模','校验'].map(k => `<button type="button" data-board-kind="${k}" class="${boardKind === k ? 'selected' : ''}">${k || '全部类型'}</button>`).join('')}
        </div>
        ${atlasView === 'tasks' ? `<div class="at-chip-group">
          ${[['','全部状态'],['open','待认领'],['claimed','进行中'],['calibrate','待校准'],['review','待审核'],['done','已完成']]
            .map(([k,v]) => `<button type="button" data-board-status="${k}" class="${boardStatus === k ? 'selected' : ''}">${v}</button>`).join('')}
        </div>` : ''}
      </div>
      <section class="at-board-section">
        <h3>模型与共建任务 <small>${filteredTasks.length} 项</small></h3>
        <div class="at-board-grid">
          ${filteredTasks.map(t => {
            const st = statusOf(t)
            const sp = t.spaceId && index.get(t.spaceId)
            return `<article class="at-board-card">
              <div class="at-board-card-top">
                <span class="at-kind">${esc(t.kind || '建模')}</span>
                <span class="tag ${esc(st)}">${esc(labelOf(t))}</span>
              </div>
              <strong>${esc(t.title)}</strong>
              <small>${esc(t.spacePath || sp?.name || placeNames.get(t.place) || t.place || '校园')}${t.nickname ? ` · ${esc(t.nickname)}` : ''}${t.files?.length ? ` · ${t.files.length} 个附件` : ''}</small>
              <div class="at-board-card-actions">
                <button type="button" class="secondary" data-task="${esc(t.id)}">查看详情</button>
                ${sp ? `<button type="button" class="at-link-btn" data-board-space="${esc(sp.id)}">在地图定位 →</button>` : ''}
              </div>
            </article>`
          }).join('') || '<p class="at-board-empty">暂无符合条件的任务。</p>'}
        </div>
      </section>
      <section class="at-board-section">
        <h3>空间纠错与补图提案 <small>${filteredProposals.length} 条</small></h3>
        <div class="at-board-grid">
          ${filteredProposals.map(p => `<article class="at-board-card">
            <div class="at-board-card-top">
              <span class="at-kind">${esc(actions[p.action] || p.action)}</span>
              <span class="tag ${p.status === 'pending' ? 'review' : 'done'}">${esc(states[p.status] || p.status)}</span>
            </div>
            <strong>${esc(p.category || p.name || '空间提案')}</strong>
            <small>${esc(index.get(p.targetId)?.name || p.targetId || '')} · ${esc(String(p.updatedAt || '').slice(0, 10))}</small>
            <div class="at-board-card-actions">
              <button type="button" class="secondary" data-board-proposal="${esc(p.id)}">打开提案</button>
            </div>
          </article>`).join('') || '<p class="at-board-empty">暂无相关提案。</p>'}
        </div>
      </section>
    </div>`
    drawIcons()
    const sInput = $('boardSearch')
    if (sInput) sInput.oninput = e => { boardSearch = e.target.value; renderBoard() }
    board.querySelector('[data-board-op=template]').onclick = () => tasks.uploadTemplate()
    board.querySelector('[data-board-op=tutorial]').onclick = () => { location.hash = '#tutorial' }
    board.querySelector('[data-board-op=github-diff]')?.addEventListener('click', () => { location.hash = '#tutorial/github' })
    board.querySelector('[data-board-op=locate-done]').onclick = () => {
      const t = doneOnMap[doneCycle++ % doneOnMap.length]
      if (!t) return
      toast(`正在飞往 ${t.title}（${doneOnMap.length > 1 ? `${(doneCycle - 1) % doneOnMap.length + 1}/${doneOnMap.length}，再次点击切换下一个` : '已完成模型'}）`)
      locate(t.point)
    }
    board.querySelector('[data-board-op=new]')?.addEventListener('click', () => {
      tasks.createNew?.(false)
    })
    board.querySelectorAll('[data-board-kind]').forEach(b => {
      b.onclick = () => { boardKind = b.dataset.boardKind; renderBoard() }
    })
    board.querySelectorAll('[data-board-status]').forEach(b => {
      b.onclick = () => { boardStatus = b.dataset.boardStatus; renderBoard() }
    })
    board.querySelectorAll('[data-board-space]').forEach(b => {
      b.onclick = () => { setAtlasView('map'); select(b.dataset.boardSpace) }
    })
    board.querySelectorAll('[data-board-proposal]').forEach(b => {
      b.onclick = () => { setAtlasView('map'); openReport(b.dataset.boardProposal) }
    })
  }
  async function open(id, assetTask, force = false, opts = {}) {
    const requestedView = opts.view || (location.hash === '#tasks' ? 'tasks' : 'map')
    if (id == null && assetTask == null && !force && !$('atlas').hidden && plan && data &&
      $('atPlan') && Date.now()-loadedAt < 8000) {
      setAtlasView(requestedView)
      if (opts.focusWizard) {
        const wz = root.querySelector('.at-wizard')
        wz?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        wz?.classList.remove('at-wizard-pulse')
        void wz?.offsetWidth
        wz?.classList.add('at-wizard-pulse')
      }
      return
    }
    id ??= current?.id
    close({ restore: false })
    $('campus')?.classList.remove('active')
    $('dorm')?.classList.remove('active')
    $('world')?.classList.remove('active')
    $('spaces')?.classList.add('active')
    document.body.classList.add('mapping')
    document.body.classList.add('atlas-open')
    root.hidden = false
    root.className = ''
    root.innerHTML = '<p class="at-loading" role="status">正在读取空间目录…</p>'
    const rev = ++epoch
    reportReturn=null
    try {
      const catalogue=cachedJson('/api/spaces',{force}).then(result=>{
        if (rev===epoch) setPreviewVersions(result.previewVersions)
        if (rev===epoch) for (const p of (result.previews || []).filter(p=>p.spaceId===id).slice(0,3))
          prepareLayout(p.modelUrl).catch(()=>{})
        return result
      })
      const [me,result,rows] = await Promise.all([
        tasks.user(),catalogue,cachedJson('/api/tasks',{force}).catch(() => null),
      ])
      if (rev !== epoch) return
      user = me
      data = result
      loadedAt = Date.now()
      linked = rows
      index = new Map(data.spaces.map(s => [s.id,s]))
      // Allow a new static map to be read while the previous API is still serving.
      if(!index.has('skyway') && index.has('zone-nearby')){
        for(const [id,s] of index)if(s.edition===1)index.set(id,registerSpace(s))
        for(const item of [{id:'skyway',name:'空中天桥',kind:'zone',parentId:null},
          ...stops.map(s=>({...s,kind:'area',parentId:'skyway'})),
          ...regionFeatures.map(s=>({...s,parentId:'zone-nearby'}))]){
          const old=index.get(item.id)
          if(!old || (old.id==='palace-north' && old.edition===1 && !old.center && !old.polygon))
            index.set(item.id,{...item,source:'unknown',indoor:false,mapOnly:true})
        }
        data={...result,spaces:[...index.values()]}
      }
      children = new Map()
      for (const s of data.spaces) {
        if (!children.has(s.parentId)) children.set(s.parentId,[])
        children.get(s.parentId).push(s)
      }
      for (const list of children.values()) list.sort((a,b) => (a.level ?? Infinity) - (b.level ?? Infinity))
      rebuildDerived()
      const { openCount, reviewTotal } = taskCounts()
      const showReviewTab = user.reviewer || reviewTotal > 0
      root.innerHTML = `<div class="at-top">
        ${square('directory','list-tree','空间目录')}
        <div class="at-view-tabs" role="group" aria-label="共建视图">
          <button type="button" data-at-view="map" class="${requestedView === 'map' ? 'active' : ''}">空间视图</button>
          <button type="button" data-at-view="tasks" class="${requestedView === 'tasks' ? 'active' : ''}">任务清单${openCount ? ` <b>${openCount}</b>` : ''}</button>
          <button type="button" data-at-view="mine" class="${requestedView === 'mine' ? 'active' : ''}">我的参与</button>
          ${showReviewTab ? `<button type="button" data-at-view="review" class="${requestedView === 'review' ? 'active' : ''}">待审核${reviewTotal ? ` <b>${reviewTotal}</b>` : ''}</button>` : ''}
        </div>
        <div id="atPath"></div>
        ${control('firstPerson','footprints','第一视角','at-walk')}
        ${square('reload','refresh-cw','刷新空间')}${square('close','x','退出共建地图')}</div>
        <aside id="atTree"><label class="at-search">${icon('search')}<input id="atSearch" type="search" placeholder="搜索建筑、楼层、房间" aria-label="搜索空间"></label>
        <div id="atList"></div></aside>
        <div class="at-map"><div class="at-layers"><select id="atLayer" aria-label="共建图层">${Object.entries(layers)
          .filter(([id]) => (id!=='survey' || user.reviewer) && (linked || !['jobs','media','models'].includes(id)))
          .map(([id,[label]])=>`<option value="${id}" ${id===layer?'selected':''}>${label}</option>`).join('')}</select><div id="atLegend"></div></div>
          <div id="atPlan"></div><div id="atLevels"></div></div>
        <aside id="atDetail"></aside>
        <section id="atBoard" class="at-board" hidden></section>`
      root.querySelectorAll('[data-at-view]').forEach(b => {
        b.onclick = () => setAtlasView(b.dataset.atView)
      })
      $('atSearch').oninput = renderTree
      layer = $('atLayer').value
      $('atLayer').onchange = e => {
        layer=e.target.value
        if (layer==='outdoor' && current.kind!=='zone') return select(chain(current)[0].id)
        showMap()
      }
      plan = createPlan($('atPlan'), {
        onSelect: (key,hit) => {
          if (mode) return
          if (hit && $('repairPick')?.checked) {
            if (!/^\/api\/floor-previews\/[a-f0-9]{64}$/.test(hit.item.modelUrl)) return toast('此片段还没有公开修复副本')
            const {point,direction,item}=hit
            const repair={point,direction,url:item.modelUrl,origin:[item.center[0],item.elevation+(item.height??0),item.center[1]],
              yaw:item.yaw,scale:item.scale??1,version:item.version??null}
            return openPrompt(true,{id:current.id,name:path(current),claimSpace:{id:current.id,name:path(current),repair}})
          }
          if (key.startsWith('report-')) return openReport(key.slice(7))
          if (key.startsWith('view-')) return plan.focusModel(key)
          if (key.startsWith('pin-')) {
            const task=linked.find(t=>`pin-${t.id}`===key)
            if (task) return mapped(task) ? plan.focusModel(key) : tasks.detail(task)
          }
          if (index.has(key)) select(key)
        },
        onChange: points => { draft=points; updateMeasure() },
        onSpot: (point,key) => {
          if (mode && mode!=='spot') return
          const hit = index.get(key)
          if (!mode && hit?.kind==='building' && tree(hit).some(s=>s.kind==='floor')) return select(key)
          if (point[0]<-1100 || point[0]>1500 || point[1]<-700 || point[1]>800) return toast('该点超出当前室外底图范围')
          marker=point
          spot=index.get(key) || nearestZone(point)
          if (mode==='spot') {
            updateSpot()
            showMap()
          } else {
            mode='spot'
            render()
          }
        },
        onMark: point => { marker=point; if (usingTemplate()) placeTemplate(); else updateMeasure() },
      })
      if (id && !index.has(id)) toast('空间不存在或当前账户不可见')
      moving = assetTask
      select(index.has(id) ? id : data.spaces[0].id,Boolean(moving))
      if (requestedView !== 'map') setAtlasView(requestedView)
      if (opts.focusWizard) {
        const wz = root.querySelector('.at-wizard')
        wz?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        wz?.classList.add('at-wizard-pulse')
      }
    } catch (e) {
      if (rev !== epoch) return
      root.innerHTML = `<div class="at-loading"><p>${esc(e.message)}</p><div class="at-actions">${control('reload','refresh-cw','重新加载','secondary')}${control('close','x','关闭','secondary')}</div></div>`
      drawIcons()
    }
  }
  function select(id, positioning = false, deskId = null, selectedLayer = null) {
    if (!index.has(id)) return
    $('panel').hidden=true
    current = index.get(id)
    if (selectedLayer) layer=selectedLayer
    else {
      if (current.kind!=='zone' && layer==='outdoor') layer='source'
      if (current.kind==='zone' && !positioning && layer==='source') layer='outdoor'
    }
    wide=false
    spot=null
    desk = deskId
    mode = reviewing = marker = null
    reportReturn=null
    if (positioning) {
      mode='position'
      marker=moving.asset.point
    } else moving=null
    draft = []
    root.classList.remove('at-browsing')
    $('atSearch').value = ''
    history.replaceState(null,'',`#spaces/${id}`)
    render()
  }
  function renderTree() {
    const key = $('atSearch').value.trim().toLowerCase()
    const parents = new Set(current ? chain(current).map(s => s.id) : [])
    function row(item,depth) {
      const list = tree(item)
      const badge = counts.get(item.id)
      return `<button data-space="${esc(item.id)}" style="--indent:${depth}" aria-current="${item===current}">
        ${icon(symbols[item.kind])}<span>${esc(key ? path(item) : item.name)}</span>${mark(item.id)}
        ${badge ? `<em>${badge}</em>` : list.length ? `<small title="包含 ${list.length} 个子空间">${list.length} 处</small>` : ''}</button>` +
        (!key && parents.has(item.id) ? list.map(child => row(child,depth+1)).join('') : '')
    }
    const matches = key ? Object.entries(data.desks || {}).filter(([code,item])=>
      code.toLowerCase().includes(key) && item.floor && index.has(item.floor))
      .map(([code,item])=>`<button data-desk="${esc(code)}" style="--indent:0">${icon('locate-fixed')}${esc(code)} · ${esc(String(item.floor).toUpperCase())}</button>`).join('') : ''
    const spaces = key ? data.spaces.filter(s => `${path(s)} ${s.id}`.toLowerCase().includes(key)).map(s => row(s,0)).join('') : ''
    const roots = (children.get(null) || []).map(s => row(s,0)).join('')
    const content = key ? matches + spaces : roots
    $('atList').innerHTML = content || '<p>没有匹配的空间</p>'
    drawIcons()
    if (!key) $('atList').querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  }
  function layerState(item) {
    if (layer==='outdoor') return item.kind==='building' ? 'building':'pave'
    if (layer==='models' && (item.modelUrl || previews(item.id).length)) return 'done'
    if (item.modelUrl && layer==='survey') return 'modeled'
    if (layer==='source') return item.source || 'unknown'
    if (layer==='issues') return counts.get(item.id) ? 'open':'empty'
    if (layer==='survey') {
      const spaces = item.indoor ? [item,...tree(item)] : tree(item).filter(s=>s.indoor)
      return spaces.some(s=>s.source==='community') ? 'partial' : spaces.length ? 'template' : 'empty'
    }
    const jobs = contributions.get(item.id) || []
    if (layer==='media') return jobs.some(t=>t.kind==='采集' && t.status==='done') ||
      data.proposals.some(p=>p.targetId===item.id && p.files?.length && p.status==='resolved') ? 'done' : 'empty'
    const selected = layer==='models' ? jobs.filter(t=>t.kind==='建模') : jobs
    return selected.some(t=>t.status!=='done') ? 'open':selected.length ? 'done':'empty'
  }
  function showMap() {
    const edit = ['add','edit'].includes(mode)
    const outdoor = layer==='outdoor' && !edit && !moving
    $('atLayer').value=layer
    $('atLayer').disabled=Boolean(mode)
    let context = moving ? index.get($('moveSpace')?.value) || current : current
    if (mode === 'edit' && current.parentId) context = index.get(current.parentId)
    else if (!mode && ['room','area'].includes(current.kind) && !tree(current).length) context = index.get(current.parentId)
    let items = tree(context)
    if (moving) items = items.filter(s=>s.kind!=='floor')
    if ((mode === 'correct' || reviewing?.action==='correct') && !items.length) items = [current]
    if (context.kind === 'building' && mode === 'add') items = items.filter(s => s.kind !== 'floor')
    if (mode === 'edit') items = items.filter(s => s !== current)
    if (context.kind==='floor') items=items.map(s=>({...s,elevation:s.elevation ?? elevationOf(context)}))
    const outline = context.polygon || (context.kind === 'floor' ? building()?.polygon : undefined)
    if (!items.length && !edit && (outline || context.center)) items=[{...context,polygon:outline}]
    if (!mode && context.kind!=='building') {
      const pins = (linked||[]).filter(t=>t.spaceId===context.id && (t.asset?.point || mapped(t)))
      const views=previews(context.id)
      if (pins.length || views.length) items = [...items.filter(s=>s!==context && s.id!==context.id),
        ...views.map(p=>({...p,id:`view-${p.id}`,kind:'asset',center:p.point,elevation:elevationOf(context),source:'community'})),
        ...pins.map(t=>({id:`pin-${t.id}`,name:t.asset.id,kind:'asset',center:t.asset.point,
          elevation:elevationOf(context),source:'community',...(mapped(t) ? {
            name:t.floorPlacement.name,center:t.floorPlacement.point,polygon:t.floorPlacement.polygon,
            yaw:t.floorPlacement.yaw,scale:t.floorPlacement.scale,height:t.floorPlacement.height,version:t.floorPlacement.version,modelUrl:previewUrl(t),indoor:true,
          } : {})}))]
    }
    if (reviewing?.polygon) items = [...items.filter(s => s.id !== reviewing.spaceId), {...reviewing,id:'preview'}]
    let frame
    if (outdoor) {
      const zone=chain(current)[0]
      items=outside()
      frame=wide ? [[-1100,-700],[1500,800]] : items.filter(s=>s.parentId===zone.id).flatMap(s=>s.polygon || [s.center])
    }
    if(!mode && current.id.startsWith('sky-')){
      const [x,z]=current.center
      items=outside()
      frame=[[x-50,z-40],[x+50,z+40]]
    }
    if(!mode && current.kind==='area' && current.parentId==='zone-nearby' && current.polygon)frame=current.polygon
    const coverage=modelCoverage(context)
    if (!outdoor && !mode && context.kind==='building' && coverage.length) {
      items=[...items,...coverage.map((entry,index)=>({...entry,id:`view-${entry.id||entry.ownTask||index}`,kind:'asset',
        center:entry.point,elevation:entry.elevation,modeled:true,source:'community'}))]
    }
    if (!outdoor && context.kind==='floor' && coverage.length) {
      frame=coverage.flatMap(region=>region.polygon)
    }
    const roof=!outdoor && !mode && items.some(item=>item.modelUrl) ? {modeled:true} : null
    const colors = {modeled:['部分已建模','#478df5'],...layers[layer][1]}
    $('atLegend').innerHTML = Object.values(colors).map(([name,color])=>`<span><i style="background:${color}"></i>${name}</span>`).join('')
    const environment = outside().filter(s=>s.kind==='building' && s.id!==building()?.id && s.polygon && !items.includes(s))
    plan.update({ outdoor, frame, environment, pickingSpot:mode==='spot', reports:outdoor && !mode ? reports() : [], items:items.map(item => {
      const state=layerState(item), tint=colors[state]?.[1] || layers[layer][1].unknown?.[1] || '#d3dbdf'
      return {...item,issueCount:counts.get(item.id),modeled:modeled.has(item.id),
        tint:item.id==='preview' ? '#f4c080' : tint}
    }),
      coverage, outline, roof,
      selectedId:spot?.id || (reviewing?.polygon ? 'preview' : current.id),
      focusKey:outdoor ? `outdoor-${current.id}-${wide}-${reviewing?.id || ''}` : `${context.id}-${mode || ''}-${reviewing?.id || ''}`,
      editable:edit, marking:mode==='correct' || Boolean(moving) || usingTemplate(), marker, draft:edit ? draft : [] })
    const levels = building() && tree(building()).filter(s => s.kind==='floor')
    $('atLevels').hidden = !levels?.length || !floor() || Boolean(mode)
    $('atLevels').innerHTML = levels?.map(s => `<button data-space="${esc(s.id)}" aria-pressed="${s===floor()}">${s.level}F${mark(s.id)}</button>`).join('') || ''
  }
  function info() {
    const sub = tree(current)
    const main = next[current.kind]
    const list = sub.filter(s => s.kind === main)
    const related = data.proposals.filter(p => p.targetId === current.id || p.spaceId === current.id)
    const directJobs = linked?.filter(t => t.spaceId === current.id)
    const seen = new Set((directJobs || []).map(t=>t.id))
    const aggregateJobs = current.kind === 'building' && linked ?
      (contributions.get(current.id) || []).filter(t=>t.status!=='done' && !seen.has(t.id)) : []
    const jobs = linked ? [...(directJobs || []),...aggregateJobs] : null
    const models = directJobs?.filter(mapped) || []
    const views=previews(current.id)
    const indoor = current.kind === 'building' && !user.reviewer && !current.storeys
    const countText = indoor ? '仅授权可见' : list.length ? `${list.length} 个已登记` : '待调查'
    const status = current.source === 'template' ? '参考模板 · 未实测' : `${sources[current.source] || sources.unknown} · 待核验`
    const template = building()?.roomTemplate
    const seats = Object.entries(data.desks || {}).filter(([,d])=>d.floor===current.id)
    const conflicts = seats.filter(([,d])=>d.cells.length>1).length
    if(current.mapOnly)return `<section class="at-band at-overview" data-band="overview">
      <div class="at-heading"><h2>${esc(current.name)}</h2></div>
      <small>模型参考 · 位置待核验 · 只读</small>
      <div class="at-actions">${control('locate','locate-fixed','在校园中查看','primary')}</div>
      <div class="at-floor-links">${(current.id==='skyway'?tree(current):[index.get(current.parentId)]).map(s=>go(s)).join('')}</div>
    </section>`
    const openJobs = jobs?.filter(t=>t.status!=='done').length || 0
    const taskRows = jobs?.map(t=>{
      const state=t.pendingVersion ? '新版待审' : taskStates[t.status] || t.status || '待处理'
      const source=current.kind==='building' && t.spaceId!==current.id
        ? `子空间 · ${esc(index.get(t.spaceId)?.name || t.spaceId)}`
        : t.asset ? `${esc(t.asset.id)}${t.asset.state?` · ${esc(t.asset.state)}`:''}` : '直接关联'
      return `<button class="at-entry at-task" data-task="${esc(t.id)}">
        <span>${esc(t.title)}<small>${source}</small></span>
        <span class="at-task-cues"><b class="at-kind">${esc(t.kind || '共建')}</b><em class="at-status">${esc(state)}</em></span>
      </button>`
    }).join('') || `<small>${jobs ? '暂无关联任务' : '任务加载失败，请刷新'}</small>`
    const wizardResultHtml = () => {
      if (wizardChecking) return '<small class="at-wz-msg">正在本地检查 GLB 文件…</small>'
      if (!wizardCheck) return ''
      const m = wizardCheck.metrics
      if (wizardCheck.ok && m) {
        return `<div class="at-wz-result pass">${icon('check')}<div><strong>${esc(wizardFile?.name || '模型')} · 预检通过</strong>
          <small>${(m.bytes/1048576).toFixed(2)} MiB · ${m.triangles.toLocaleString('zh-CN')} 面 · ${m.bbox.width.toFixed(1)}×${m.bbox.depth.toFixed(1)}×${m.bbox.height.toFixed(1)} m</small></div></div>`
      }
      return `<div class="at-wz-result fail">${icon('alert-triangle')}<div><strong>${esc(wizardFile?.name || '模型')} · 需处理</strong>
        <small>${esc((wizardCheck.issues || ['无法解析 GLB']).slice(0,2).join('；'))}</small></div></div>`
    }
    const step2Html = wizardMode === 'upload'
      ? `<div class="at-wz-step">
          <div class="at-wz-label"><span>2</span>放置位置与本地预检</div>
          <div class="at-wz-target">当前位置：<strong>${esc(path(current))}</strong></div>
          ${current.kind === 'zone' ? `<div class="at-actions">${control('spot','locate-fixed','在地图上选点','primary')}${control('overview','map-pinned',wide?'聚焦本区':'室外全景','secondary')}</div>` : ''}
          <label class="at-wz-drop" for="atWizardFile">
            ${icon('upload')}<span>${wizardFile ? `已选择：${esc(wizardFile.name)}（点击更换）` : '拖入或选择 .glb 模型（≤32 MiB）'}</span>
            <input type="file" id="atWizardFile" accept=".glb,model/gltf-binary" hidden>
          </label>
          ${wizardResultHtml()}
          <small>无需配置本地工具；提交后若需微调位置，网页会自动引导 3D 校准。</small>
        </div>`
      : wizardMode === 'desk'
        ? `<div class="at-wz-step">
            <div class="at-wz-label"><span>2</span>浏览器内拖拽定制工位</div>
            <p class="at-wz-note">支持单工位与三联排工位模板，调整桌椅、隔板与设备后一键投稿，无需安装 Blender。</p>
            ${template ? `<button class="at-template" data-op="dorm"><img src="${esc(template.preview)}" alt=""><span>${esc(template.name)}<small>参考户型 · ${template.length} × ${template.width} m</small></span>${icon('chevron-right')}</button>` : ''}
          </div>`
        : `<div class="at-wz-step">
            <div class="at-wz-label"><span>2</span>复制提示词与工具包</div>
            <p class="at-wz-note">粘贴到本机 AI / Codex 协助按实景建模，完成自检后再回到此处上传。</p>
            <div class="at-actions">
              <button type="button" class="secondary" data-op="viewPrompt">${icon('eye')}查看提示词</button>
              <a class="secondary" href="${template ? '/templates/c3-dorm-v1.zip' : '/templates/asset-v1.zip'}" download>${icon('file-down')}工具包</a>
            </div>
          </div>`
    const step3Html = wizardMode === 'upload'
      ? `<button type="button" class="primary at-wz-cta" data-op="wizardUpload">${icon('upload')}${wizardFile ? '确认并提交模型' : '去填写说明并上传 GLB'}</button>`
      : wizardMode === 'desk'
        ? `<button type="button" class="primary at-wz-cta" data-op="deskStudio">${icon('monitor')}打开工位编辑器</button>`
        : `<button type="button" class="primary at-wz-cta" data-op="codex">${icon('copy')}复制 AI 提示词并认领</button>`

    return `<section class="at-band at-head-card" data-band="overview">
      <div class="at-heading"><h2>${current.kind==='floor'?esc(building()?.name)+' · ':''}${esc(current.name)}</h2>
        ${Object.hasOwn(printCatalog,current.id) ? square('print','printer','3D Print It') : ''}
        ${centerOf(current) && !current.indoor ? square('locate','locate-fixed','在校园中查看') : ''}</div>
      <div class="at-meta">${models.length || views.length?'局部重建 · 示意定位':current.storeys?`地上 ${current.storeys} 层`:current.shell?'楼层轮廓 · 内部待补充':labels[current.kind]}${current.edition != null?` · v${current.edition}`:''} ${current.indoor && (!current.shell || models.length) ? `${icon('lock-keyhole')} 内部` : ''}</div>
      ${current.kind==='floor' && modelEntries().some(p=>p.spaceId===current.id && p.modelUrl.startsWith('/api/floor-previews/')) ?
        `<label class="repair-toggle"><input type="checkbox" id="repairPick">认领纠错 · 3D 选点</label>`:''}
      ${views.map(p=>`<button class="at-entry" data-focus-view="${esc(p.id)}"><span>${esc(p.name)}<small>公开预览 · ${area(p.polygon).toFixed(1)} m²</small></span>${icon('locate-fixed')}</button>`).join('')}
      ${models.map(t=>`<button class="at-entry" data-focus-model="${esc(t.id)}"><span>${esc(t.floorPlacement.name)}<small>${esc(t.asset.id)} · ${area(t.floorPlacement.polygon).toFixed(1)} m²</small></span>${icon('locate-fixed')}</button>`).join('')}
      ${current.kind==='zone' ? `<div class="at-floor-links">${(children.get(null) || []).map(s=>go(s)).join('')}</div>`:''}
      ${current.kind === 'building' && list.length ? `<div class="at-floor-links">${list.map(s => go(s,`${s.level}F${mark(s.id)}`)).join('')}</div>` : ''}
      ${desk && data.desks[desk] ? `<strong>${esc(desk)} · ${data.desks[desk].cells.length>1?'位置待核对':'楼层已匹配'}</strong>`:''}
    </section>
    <section class="at-wizard" data-band="participate" aria-label="三步参与模型共建">
      <div class="at-wz-head">
        <h3>三步参与共建</h3>
        <span class="at-wz-pills">① 方式 · ② 定位 · ③ 提交</span>
      </div>
      <p class="at-wz-tutorial">首次共建？<button type="button" class="at-link-btn" data-op="tutorial">查看完整图文与视频教程 →</button> · 改代码请走 <a href="https://github.com/piqiuni/OpenZGCA" target="_blank" rel="noopener noreferrer">GitHub PR ↗</a>（<button type="button" class="at-link-btn" data-op="github-diff">区别说明</button>）</p>
      <div class="at-wz-step">
        <div class="at-wz-label"><span>1</span>选择贡献方式</div>
        <div class="at-wz-modes" role="radiogroup" aria-label="贡献方式">
          <button type="button" data-wz-mode="upload" class="${wizardMode==='upload'?'active':''}" aria-pressed="${wizardMode==='upload'}">
            ${icon('upload')}<strong>上传 GLB</strong><small>推荐</small>
          </button>
          <button type="button" data-wz-mode="desk" class="${wizardMode==='desk'?'active':''}" aria-pressed="${wizardMode==='desk'}">
            ${icon('monitor')}<strong>定制工位</strong><small>零门槛</small>
          </button>
          <button type="button" data-wz-mode="ai" class="${wizardMode==='ai'?'active':''}" aria-pressed="${wizardMode==='ai'}">
            ${icon('sparkles')}<strong>AI 建模</strong><small>进阶</small>
          </button>
        </div>
      </div>
      ${step2Html}
      <div class="at-wz-step">
        <div class="at-wz-label"><span>3</span>提交审核</div>
        ${step3Html}
      </div>
      <div class="at-helper-row">
        <span>纠错或补图：</span>
        <button type="button" data-op="correct">提交纠错</button>
        <button type="button" data-op="media">上传素材</button>
        <button type="button" data-op="task">发布任务</button>
        ${(user.reviewer ? models.length : user.account && publicLayout(current.id).length) ? '<button type="button" data-op="editLayout">编辑布局</button>' : ''}
      </div>
    </section>
    <details class="at-more">
      <summary>空间详情与记录 · ${jobs ? `${openJobs} 项待处理` : '查看'} · ${related.length} 条记录</summary>
      <div class="at-more-body">
        <dl><dt>结构来源</dt><dd>${status}</dd><dt>${labels[main]}</dt><dd>${countText}</dd>
        ${current.polygon ? `<dt>轮廓面积</dt><dd>约 ${area(current.polygon).toFixed(1)} m²</dd>` : ''}
        ${current.elevation != null ? `<dt>标高</dt><dd>${current.elevation} m</dd>` : ''}
        <dt>待处理纠错</dt><dd>${counts.get(current.id)||0}</dd></dl>
        ${!current.center && !current.polygon && current.kind!=='zone' ? '<small>空间边界待补充</small>' : ''}
        ${current.kind === 'floor' && list.length ? `<small>房间来源 · 模板 ${list.filter(s=>s.source==='template').length} / 社区 ${list.filter(s=>s.source==='community').length}</small>` : ''}
        <h4>关联任务与进度</h4>
        ${taskRows}
        ${seats.length ? `<h4>工位参考 · ${seats.length} 个编号</h4>
          <small>表格相对位置 · ${conflicts} 个编号待核对</small>
          <div id="deskGrid">${seats.flatMap(([id,s])=>s.cells.map(([x,z])=>`<button data-desk="${esc(id)}" class="${s.cells.length>1?'conflict':''} ${desk===id?'chosen':''}" style="grid-column:${x};grid-row:${z}" title="${esc(id)}" aria-label="${esc(id)}"></button>`)).join('')}</div>` : ''}
        ${user.reviewer ? `<h4>结构维护</h4><div class="at-actions at-maintainer-actions">
          ${control('add','plus',`新增${labels[main]}`,'secondary')}
          ${current.kind==='building' ? control('reportRoom','door-open','补充房间','secondary'):''}
          ${main !== 'area' ? control('area','shapes',current.kind==='zone'?'新增区域':'新增局部空间','secondary') : ''}
          ${control('edit','pencil-line','修订结构','secondary')}
          ${current.kind!=='room' && template ? control('template','plus','套用户型轮廓','secondary'):''}
          ${control('export','file-down','空间数据','secondary')}
        </div>` : ''}
        <h4>空间记录 · ${related.length}</h4>${records(related)}
      </div>
    </details>`
  }
  function nearestZone([x,z]) {
    let zone=current, best=Infinity
    for (const s of outside()) {
      const [u,v]=centerOf(s), d=Math.hypot(x-u,z-v)
      if (d<best) { best=d; zone=chain(s)[0] }
    }
    return zone
  }
  function spotForm() {
    const link=spot && spot.kind!=='zone' ? go(spot,`查看空间 ${icon('chevron-right')}`) : ''
    return `<div class="at-heading"><div><h2 id="spotTitle">${esc(spot?.name || '室外选点')}</h2>
      <small id="spotPosition" role="status">${marker ? `X ${marker[0].toFixed(1)} m · Z ${marker[1].toFixed(1)} m` : '请在地图上选择共建位置'}</small></div>
      ${square('visit','locate-fixed','在校园中查看',!marker)}${control('repick','map-pinned','重选','secondary',!marker)}</div>
      <div id="spotLink"${link ? '' : ' hidden'}>${link}</div>
      <div id="spotTools"${marker && spot ? '' : ' hidden'}>
      <div class="at-prompt">${control('spotCopy','copy','复制 AI 共建说明','primary')}${control('spotPreview','eye','预览','secondary')}</div>
      <label>共建需求（选填）<textarea id="spotNote" maxlength="800" rows="2" placeholder="例如：按现场照片补建入口雨棚"></textarea></label>
      <h4>提交模型</h4>
      <div class="at-actions">${control('modelMode','box','新增模型','secondary')}${control('revisionMode','pencil-line','模型纠错','secondary')}</div>
      <h4>现场反馈</h4>
      <div class="filters">${control('issueMode','flag','位置纠错')}${control('photoMode','camera','补充图片')}</div>
      <form id="spotForm">
      <label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，仅本人和审核员可见" value="${esc(readNickname())}"></label>
      <label>问题类型<select name="category">${['模型缺失','位置或比例','外立面与材质','道路与连廊','绿化与设施','现实变化','名称或用途','其他'].map(v=>`<option>${v}</option>`).join('')}</select></label>
      <label><span id="spotLabel">纠错说明</span><textarea name="description" maxlength="1900" rows="3" placeholder="例如：东侧入口新增了雨棚"></textarea></label>
      <label>现场照片<input type="file" name="images" accept="image/jpeg,image/png,image/webp" multiple></label>
      <div id="spotPhotos"></div>
      <small>最多 8 张，共 48 MiB。仅本人和审核员可见。只对检测到的人脸打码，移除定位信息。</small>
      <label class="consent" hidden><input type="checkbox" name="consent">我有权分享这些照片，已避开个人隐私。</label>
      <button id="spotSend" class="primary"${marker ? '' : ' disabled'}>提交审核</button></form></div>`
  }
  function updateSpot() {
    $('spotTitle').textContent=spot?.name || '室外选点'
    $('spotPosition').textContent=marker ? `X ${marker[0].toFixed(1)} m · Z ${marker[1].toFixed(1)} m` : '请在地图上选择共建位置'
    $('spotLink').innerHTML=spot && spot.kind!=='zone' ? go(spot,`查看空间 ${icon('chevron-right')}`) : ''
    $('spotLink').hidden=!$('spotLink').childElementCount
    root.querySelector('[data-op=visit]').hidden=!marker
    root.querySelector('[data-op=repick]').hidden=!marker
    $('spotTools').hidden=!marker || !spot
    $('atDetail').scrollTop=0
    $('spotSend').disabled=!marker
    drawIcons()
  }
  function setupSpot() {
    const form=$('spotForm'), f=form.elements
    root.querySelector('[data-op=repick]').onclick=()=>{
      marker=spot=null
      updateSpot()
      showMap()
    }
    const prompt=copy=>{
      const target=index.get(spot.id) || spot
      return openPrompt(copy,{id:target.id,name:path(target),claimSpace:target,defaultName:target.name,
        point:marker,goal:'现场建模或修订',taskMode:'revision',note:$('spotNote').value.trim()})
    }
    root.querySelector('[data-op=spotCopy]').onclick=()=>prompt(true)
    root.querySelector('[data-op=spotPreview]').onclick=()=>prompt(false)
    $('spotSend').onclick=event=>{
      if (!user?.login && !requireLogin()) event.preventDefault()
    }
    function contributeModel(sourceEdit = false) {
      if (!marker || !spot) return
      const target=index.get(spot.id) || spot
      const building=chain(target).find(s=>s.kind==='building')
      const point={target:[marker[0],target.elevation || 0,marker[1]],orbit:[.49,.83,65]}
      return tasks.contribute({...target,path:path(target),buildingId:building?.id || target.id,initialNote:$('spotNote').value.trim()},
        '建模',true,point,'exterior',sourceEdit)
    }
    function toggle(photo) {
      form.dataset.action=photo?'photo':'correct'
      f.category.parentElement.hidden=photo
      f.description.required=!photo
      f.images.required=photo
      $('spotLabel').textContent=photo?'照片说明（选填）':'纠错说明'
      for (const b of $('spotTools').querySelectorAll('.filters button')) {
        const selected=(b.dataset.op==='photoMode')===photo
        b.classList.toggle('selected',selected)
        b.setAttribute('aria-pressed',selected)
      }
    }
    toggle(false); form.hidden=false
    root.querySelector('[data-op=modelMode]').onclick=()=>contributeModel()
    root.querySelector('[data-op=revisionMode]').onclick=()=>contributeModel(true)
    for (const b of $('spotTools').querySelectorAll('.filters button')) {
      b.onclick=()=>{
        form.hidden=b.getAttribute('aria-pressed')==='true'
        toggle(b.dataset.op==='photoMode')
        if (form.hidden) {
          b.classList.remove('selected')
          b.setAttribute('aria-pressed','false')
        } else b.scrollIntoView({block:'start'})
      }
    }
    f.images.onchange=()=>{
      const files=[...f.images.files]
      f.consent.parentElement.hidden=!files.length
      f.consent.required=Boolean(files.length)
      f.consent.checked=false
      $('spotPhotos').replaceChildren()
      const invalid=files.length>8 || files.reduce((n,file)=>n+file.size,0)>=48*1024**2
      f.images.setCustomValidity(invalid?'最多 8 张，共 48 MiB':'')
      if (invalid) return f.images.reportValidity()
      for (const file of files) {
        const img=new Image()
        img.alt=file.name
        img.onload=img.onerror=()=>URL.revokeObjectURL(img.src)
        img.src=URL.createObjectURL(file)
        $('spotPhotos').append(img)
      }
    }
    form.onsubmit=e=>{
      e.preventDefault()
      if (!marker || !spot) return
      if (!requireLogin()) return
      const body={action:form.dataset.action,spaceId:spot.id,point:marker,
        nickname:f.nickname.value.trim(),description:f.description.value.trim(),category:f.category.value}
      if (!f.images.files.length) return save('',body)
      const payload=new FormData()
      payload.set('report',JSON.stringify(body))
      for (const file of f.images.files) payload.append('images',file)
      save('',payload)
    }
  }
  function records(list) {
    return list.map(p => `<button class="at-entry" data-proposal="${p.id}"><span>${actions[p.action]} · ${esc(p.category || p.name)}
      <small>${esc(index.get(p.targetId)?.name)} · ${esc(p.updatedAt.slice(0,10))}</small></span><small>${states[p.status]}</small></button>`).join('') || '<small>暂无记录</small>'
  }
  function queue() {
    const list = data.proposals.filter(p => filter==='all' || (filter==='pending' ? p.status==='pending' : p.action===filter))
    return `<h2>${user.reviewer ? '提案与纠错' : '我的提案与纠错'}</h2><div class="filters">${[['all','全部'],['pending','待审核'],['correct','纠错'],['photo','补图']].map(([value,text]) =>
      `<button data-filter-space="${value}" class="${filter===value?'selected':''}">${text}</button>`).join('')}</div>${records(list)}`
  }
  function review(p) {
    const allowed = p.status==='pending' && user.reviewer
    const reopen = ['resolved','returned'].includes(p.status) && (user.reviewer || p.mine)
    return `<h2>${actions[p.action]} · ${esc(p.category || p.name)}</h2>
      <small>${states[p.status]} · ${esc(p.nickname || p.creator)} · 基于 v${p.baseEdition}</small>
      <p>${esc(path(current))}${p.indoor?' · 仅内部':''}</p>
      ${p.point && !p.indoor ? control('again','camera','在此处补图或纠错','secondary') : ''}
      ${p.level != null ? `<p>楼层 ${p.level}F</p>`:''}
      ${p.floorLevel != null ? `<p>目标楼层 ${p.floorLevel}F · 仅内部</p>`:''}
      ${p.templateId ? `<p>参考户型 · ${esc(building()?.roomTemplate?.name)}</p>`:''}
      ${p.elevation != null ? `<p>标高 ${p.elevation} m</p>`:''}
      ${p.polygon ? `<p>提交轮廓 · ${area(p.polygon).toFixed(1)} m²</p>`:''}
      ${p.previous ? `<small>原版本 v${p.previous.edition} · ${esc(p.previous.name)} · ${p.previous.polygon?`${area(p.previous.polygon).toFixed(1)} m²`:'未划边界'}</small>`:''}
      ${p.previous && p.status==='accepted' && user.reviewer ? control('restore','history',`申请恢复 v${p.previous.edition}`,'secondary'):''}
      ${p.point ? `<p>${p.action==='photo'?'照片位置':'纠错点'} · ${p.point.map(v=>v.toFixed(2)).join(', ')} m</p>`:''}
      ${(p.files || []).map(f=>`<a class="at-photo" download href="${esc(apiUrl(f.url))}">${icon('file-down')}${esc(f.name)}</a>`).join('')}
      <p>${esc(p.description)}</p>${p.feedback?`<p>审核意见 · ${esc(p.feedback)}</p>`:''}
      ${allowed ? `<label>审核意见<textarea id="atFeedback" rows="3" maxlength="2000"></textarea></label>
        <div class="row">${control('return','arrow-left','退回','secondary')}${['correct','photo'].includes(p.action)?control('resolve','check',p.action==='photo'?'审核归档':'标记解决','primary'):control('accept','check','审核合并','primary')}</div>`:''}
      ${reopen ? control('reopen','refresh-cw','重新打开','secondary'):''}`
  }
  function editForm(kind) {
    const edit = mode==='edit', issue = mode==='correct'
    const formSources=['待核实','个人记忆','参考模板','现场观察','实际测量','已授权资料']
    const stored=edit ? current.description || '' : ''
    const prefixed=stored.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)
    const sourceMap={template:'参考模板',reference:'待核实',community:'待核实',unknown:'待核实'}
    const existingSource=prefixed && formSources.includes(prefixed[1]) ? prefixed[1]
      : formSources.includes(current.source) ? current.source : sourceMap[current.source] || '待核实'
    const existingDescription=prefixed ? prefixed[2] : stored
    return `<h2>${actions[mode]}${issue?'':labels[kind]}</h2><small>${esc(path(current))} · v${current.edition}</small>
      <form id="atForm" data-kind="${esc(kind)}">
      <label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，仅本人和审核员可见" value="${esc(readNickname())}"></label>
      ${issue ? `<label>问题类型<select name="category">${['空间缺失','边界错误','楼层或归属','空间拆分或合并','多余空间','模型位置或比例','门窗与家具','材质与灯光','穿模','名称或用途','现实变化','隐私或版权','其他'].map(v=>`<option>${v}</option>`).join('')}</select></label>` :
        `<label>空间名称<input name="name" required maxlength="120" value="${edit?esc(current.name):''}" placeholder="${kind==='room'?'匿名空间名，勿填真实门牌':'名称或临时编号'}"></label>
        ${kind==='room' && current.kind==='building' ? '<label>目标楼层<input required name="floorLevel" type="number" min="-500" max="500"></label>' : ''}
        ${kind==='room' && !edit && building()?.roomTemplate ? `<label class="consent"><input type="checkbox" name="templateId" value="${esc(building().roomTemplate.id)}">使用 C3 宿舍模板</label>
          <label id="atRotate" hidden><span>户型朝向 · <output id="atRotation">0°</output></span><input id="atAngle" type="range" min="-180" max="180" value="0"></label>` : ''}
        ${kind==='floor'?`<div class="at-fields"><label>楼层编号<input type="number" name="level" required min="-500" max="500" value="${edit?current.level:''}"></label>
        <label>标高 (m)<input type="number" step="any" name="elevation" value="${edit?current.elevation??'':''}" placeholder="选填"></label></div>`:''}
        ${!edit && kind==='area' && !current.indoor?`<label class="consent"><input type="checkbox" name="indoor" ${current.kind==='building'?'checked':''}>室内空间，仅内部可见</label>`:''}
        <label>信息依据<select name="source">${formSources.map(v=>`<option${v===existingSource?' selected':''}>${v}</option>`).join('')}</select></label>`}
      <small id="atMeasure"></small>
      <label>${issue?'问题描述':'补充说明'}<textarea name="description" rows="3" maxlength="1900" ${issue?'required':''} placeholder="请勿填写个人信息或真实门牌">${esc(existingDescription)}</textarea></label>
      <button class="primary">提交审核</button></form>`
  }
  function updateMeasure() {
    if (!$('atMeasure')) return
    if (moving) {
      $('atMeasure').textContent = marker ? `已标点 · ${marker.join(', ')} m` : '精确位置待补充'
      return
    }
    $('atMeasure').textContent = mode==='correct' ? marker ? `纠错点 · ${marker.map(v=>v.toFixed(2)).join(', ')} m` : '未标点 · 关联整个空间' :
      draft.length ? `${draft.length} 个顶点 · ${area(draft).toFixed(2)} m²` : usingTemplate() ? '户型中心待标注 · 可暂缺' : '边界可暂缺'
  }
  function moveForm() {
    const t=moving, a=t.asset
    const options=data.spaces.filter(s=>['floor','building','area'].includes(s.kind) || s.id===t.spaceId || s.id===t.suggestion?.id)
    return `<h3>${esc(a.id)}</h3><form id="moveForm">
      <small>选择楼层，在平面图上点选模型原点。朝向以度为单位，位置不确定时可只填位置描述。${t.status==='done'?'修改投稿位置会重新送审，并撤下当前布局。':''}</small>
      <label>空间<select id="moveSpace"><option value="">待定位</option>${options.map(s=>`<option value="${s.id}" ${t.spaceId===s.id?'selected':''}>${esc(path(s))}</option>`).join('')}</select></label>
      ${t.suggestion?control('suggest','locate-fixed','匹配 '+esc(t.suggestion.name),'secondary'):''}
      <label>位置描述<textarea id="moveNote" maxlength="300">${esc(a.note)}</textarea></label>
      <label>朝向 (°)<input type="number" id="moveYaw" min="-180" max="180" step="any" value="${a.yaw}" required></label>
      ${control('localAlign','locate-fixed','本地对齐并带回坐标','secondary')}
      <small id="atMeasure"></small>${control('clearPoint','x','清除标点','secondary')}
      <button class="primary">${t.status==='done'?'保存并重新送审':'保存位置'}</button></form>`
  }
  function render(kind) {
    $('atPath').innerHTML = chain(current).map(s => go(s)).join(icon('chevron-right'))
    $('atPath').scrollLeft = $('atPath').scrollWidth
    const detail = $('atDetail')
    detail.innerHTML = (mode ? control('back','arrow-left','返回空间','at-back') : '') +
      (!mode ? info() : moving ? moveForm() : mode==='spot' ? spotForm() : mode==='queue' ? queue() : mode==='review' ? review(reviewing) : editForm(kind))
    detail.scrollTop=0
    renderTree()
    showMap()
    updateMeasure()
    if (mode==='spot') setupSpot()
    const repair=$('repairPick')
    if (repair) repair.onchange=()=>plan.setRepairPick(repair.checked)
    detail.querySelectorAll('[data-wz-mode]').forEach(btn => {
      btn.onclick = () => { wizardMode = btn.dataset.wzMode; render(kind) }
    })
    const wzInput = $('atWizardFile')
    const wzDrop = detail.querySelector('.at-wz-drop')
    const inspectPicked = async file => {
      if (!file) return
      wizardFile = file
      wizardCheck = null
      wizardChecking = true
      render(kind)
      try {
        const { inspectGLB } = await import('./templates.js')
        const res = await inspectGLB(file)
        if (wizardFile === file) wizardCheck = res
      } catch (err) {
        if (wizardFile === file) wizardCheck = { valid: false, ok: false, issues: [err.message || '预检失败'], metrics: null }
      } finally {
        if (wizardFile === file) {
          wizardChecking = false
          if (!mode) render(kind)
        }
      }
    }
    if (wzInput) wzInput.onchange = () => inspectPicked(wzInput.files?.[0])
    if (wzDrop) {
      wzDrop.addEventListener('dragover', e => { e.preventDefault(); wzDrop.classList.add('dragging') })
      wzDrop.addEventListener('dragleave', () => wzDrop.classList.remove('dragging'))
      wzDrop.addEventListener('drop', e => {
        e.preventDefault()
        wzDrop.classList.remove('dragging')
        const file = e.dataTransfer?.files?.[0]
        if (file) inspectPicked(file)
      })
    }
    if ($('atForm')) $('atForm').onsubmit = submit
    if (moving) {
      $('moveSpace').onchange = () => { marker=null; showMap(); updateMeasure() }
      $('moveForm').onsubmit = async e => {
        e.preventDefault()
        const t=moving
        e.submitter.disabled=true
        try {
          const res=await fetch(apiUrl(`/api/tasks/${t.id}/position`),{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({spaceId:$('moveSpace').value,note:$('moveNote').value,yaw:$('moveYaw').valueAsNumber,
              point:marker,revision:t.asset.revision})})
          const result=await res.json().catch(()=>null)
          if (!res.ok || !result) throw Error(result?.error || `保存位置失败 (${res.status})`)
          invalidateCache('/api/tasks')
          invalidateCache('/api/spaces')
          const destination=result.spaceId || $('moveSpace').value || current.id
          moving=null
          await open(index.has(destination) ? destination : current.id)
          toast('已保存位置 · '+(result.asset?.id || t.asset.id))
        } catch (err) { toast(err.message) }
        finally { e.submitter.disabled=false }
      }
    }
    if ($('atAngle')) {
      const check = $('atForm').elements.templateId
      let drawn = draft
      check.onchange = () => {
        $('atRotate').hidden = !check.checked
        if (check.checked) {
          drawn=draft
          $('atForm').elements.source.value='参考模板'
          placeTemplate()
        } else {
          marker=null
          draft=drawn
          $('atForm').elements.source.value='待核实'
          showMap()
          updateMeasure()
        }
      }
      $('atAngle').oninput = placeTemplate
    }
  }
  async function save(endpoint, body) {
    const rev = epoch
    const detail = $('atDetail')
    const send = $('spotSend')
    if (send) {
      send.disabled=true
      send.textContent=body instanceof FormData ? '正在处理照片…' : '正在提交…'
      $('atPlan').inert=true
    }
    detail.inert = true
    try {
      const p = await request(endpoint,body)
      if (!endpoint && p.nickname!=null) rememberNickname(p.nickname)
      if (rev!==epoch) return
      const target=index.get(p.targetId)
      const areaReport=p.point && !p.indoor && ['correct','photo'].includes(p.action)
      if (areaReport) layer='outdoor'
      await open(areaReport ? chain(target)[0].id : p.status==='accepted' ? p.spaceId : p.targetId)
      if (areaReport && !root.hidden) openReport(p.id)
      toast(`已保存 · ${states[p.status]}`)
    } catch (e) { toast(e.message) }
    finally {
      detail.inert = false
      if (send && rev===epoch && $('atPlan')) {
        $('atPlan').inert=false
        send.disabled=false
        send.textContent='提交审核'
      }
    }
  }
  function submit(event) {
    event.preventDefault()
    if (plan.hasUnfinishedShape) return toast('轮廓还未闭合，请先完成或清除绘制')
    const form = event.target, fields = new FormData(form)
    const body = {action:mode, nickname:fields.get('nickname').trim(), description:fields.get('description').trim()}
    if (mode==='add') {
      body.parentId=current.id
      body.kind=form.dataset.kind
      if (usingTemplate()) body.templateId=fields.get('templateId')
      if (fields.has('indoor')) body.indoor=true
    } else body.spaceId=current.id
    if (mode==='correct') {
      body.category=fields.get('category')
      if (marker) body.point=marker
    } else {
      body.name=fields.get('name')
      body.description=`[${fields.get('source')}] ${body.description}`
      if (mode==='edit') body.edition=current.edition
      for (const key of ['level','elevation','floorLevel']) if (fields.has(key)) {
        const value=fields.get(key)
        body[key]=value==='' ? null : Number(value)
      }
      if (draft.length) {
        body.polygon=draft
        body.center=centerOf({polygon:draft})
      } else if (mode==='edit' && (current.polygon || current.center)) {
        body.polygon=null
        body.center=null
      }
    }
    save('',body)
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({
      space:current, path:path(current), units:'m', axes:'XZ, Y up', children:tree(current),
    },null,2)], {type:'application/json'}))
    const a = document.createElement('a')
    a.href=url
    a.download=`${current.id}-v${current.edition}.json`
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  function openReport(id) {
    reviewing=data.proposals.find(p=>p.id===id)
    if (!reviewing) return
    if (!reportReturn) reportReturn={id:current?.id || reviewing.targetId,layer}
    current=index.get(reviewing.targetId)
    if (!current) return
    if (reviewing.point && !reviewing.indoor) layer='outdoor'
    else if (layer==='outdoor') layer='source'
    history.replaceState(null,'',`#spaces/${current.id}`)
    marker=reviewing.point
    spot=moving=null
    mode='review'
    render()
  }
  root.onclick = async e => {
    const button=e.target.closest('button')
    if (!button || button.closest('#atPlan')) return
    if (button.id==='spotSend') return
    const {op,space,proposal,task,filterSpace}=button.dataset
    if (button.dataset.desk) {
      const id=button.dataset.desk
      const deskItem=data.desks?.[id], floorId=deskItem?.floor
      if (!deskItem || !index.has(floorId)) return toast('工位关联的楼层不可用')
      if (mode || current?.id!==floorId) return select(floorId,false,id)
      desk=id
      render()
      return
    }
    if (op==='clearPoint') { marker=null; showMap(); return updateMeasure() }
    if (op==='tutorial') { location.hash = '#tutorial'; return }
    if (op==='github-diff') { location.hash = '#tutorial/github'; return }
    if (op==='suggest') { $('moveSpace').value=moving.suggestion.id; return $('moveSpace').onchange() }
    if (op==='close') return close()
    if (op==='reload') return open(current?.id, undefined, true)
    if (op==='firstPerson') {
      const point=centerOf(current) || [0,-10]
      return enterWalk({target:[point[0],current.elevation || 0,point[1]],orbit:[.65,.82,58]},point)
    }
    if (op==='directory') return root.classList.toggle('at-browsing')
    if (op==='overview') {
      wide=layer!=='outdoor' || !wide
      layer='outdoor'
      return render()
    }
    if (op==='spot') {
      layer='outdoor'
      mode='spot'
      return render()
    }
    if (op==='again' && reviewing?.point && !reviewing.indoor) {
      spot=current
      current=chain(current)[0]
      reviewing=null
      mode='spot'
      history.replaceState(null,'',`#spaces/${current.id}`)
      render()
      return root.querySelector('[data-op=photoMode]').click()
    }
    if (op==='visit' && marker) return locate({target:[marker[0],spot?.elevation || 0,marker[1]],orbit:[.49,.83,65]})
    if (['modelMode','revisionMode','issueMode','photoMode','repick','spotCopy','spotPreview'].includes(op)) return
    if (space) return select(space)
    if (button.dataset.focusView) return plan.focusModel(`view-${button.dataset.focusView}`)
    if (button.dataset.focusModel) return plan.focusModel(`pin-${button.dataset.focusModel}`)
    if (task) return tasks.detail(linked.find(t=>t.id===task))
    if (op==='back') return mode==='review' && reportReturn ? restoreReport() : select(layer==='outdoor' ? chain(current)[0].id : current.id)
    if (op==='export') return download()
    if (op==='print') return (await import('./print.js')).openPrint(current.id)
    if (op==='dorm') return showDorm()
    if (op==='deskStudio') return openDesk({...current,path:path(current),reference:desk})
    if (op==='editLayout' && (user.reviewer || user.account)) {
      if (!linked) {
        toast('任务列表加载失败，正在重新加载')
        return open(current?.id)
      }
      return editPlacement()
    }
    if (op==='localAlign') {
      const spaceId=moving ? $('moveSpace').value : floor()?.id || current.id
      const yaw=moving ? $('moveYaw').valueAsNumber : 0
      if (!spaceId || !index.has(spaceId)) return toast('请选择可用的目标空间')
      if (!Number.isFinite(yaw)) return toast('请填写有效的朝向')
      return openAlignment({
        spaces:data.spaces, spaceId, point:moving ? marker : null, yaw,
        onApply:moving ? result=>{
          if (!index.has(result.spaceId) || !Number.isFinite(result.yaw)) return toast('对齐结果不可用，请重试')
          $('moveSpace').value=result.spaceId
          $('moveYaw').value=result.yaw
          marker=result.point
          showMap()
          updateMeasure()
        } : null,
      })
    }
    if (op==='codex' || op==='viewPrompt') {
      const scope = chain(current).reverse().find(s=>!s.indoor || s.kind==='floor')
      if (!scope) return toast('请先选择公开的建筑或楼层')
      return openPrompt(op==='codex',{id:current.id,name:path(current),reference:desk,claimSpace:{id:scope.id,name:path(scope)}})
    }
    if (op==='locate') {
      if(current.id==='skyway')return locate({landmark:current.id})
      const [x,z]=centerOf(current)
      return locate({buildingId:current.kind==='building'?current.id:null,landmark:current.id,target:[x,current.elevation || 0,z],orbit:[0.49,0.81,110]})
    }
    if (op==='queue' || filterSpace) {
      moving=null
      filter=filterSpace || 'all'
      mode='queue'
      marker=reviewing=spot=null
      return render()
    }
    if (proposal) return openReport(proposal)
    if (!requireLogin()) return
    if (op==='restore') return save(`/${reviewing.id}/restore`,{edition:current.edition})
    if (['accept','resolve','return','reopen'].includes(op)) {
      return save(`/${reviewing.id}/${op}`,{feedback:$('atFeedback')?.value})
    }
    if (['model','media','task','wizardUpload'].includes(op)) {
      if (op === 'wizardUpload') {
        return tasks.contribute({...current,path:path(current),buildingId:building()?.id || current.id,reference:desk},
          '建模',true,undefined,undefined,false,wizardFile)
      }
      return tasks.contribute({...current,path:path(current),buildingId:building()?.id || current.id,reference:desk},
        op==='model'?'建模':'采集',op!=='task')
    }
    if (['add','area','reportRoom','template','edit','correct'].includes(op)) {
      if (layer==='outdoor' && op!=='correct') layer='source'
      mode=['area','reportRoom','template'].includes(op)?'add':op
      draft=mode==='edit'?current.polygon || []:[]
      marker=null
      render(['reportRoom','template'].includes(op)?'room':op==='area'?'area':op==='add'?next[current.kind]:current.kind)
      if (op==='template') $('atForm').elements.templateId.click()
    }
  }
  $('spaces').onclick = () => open()
  async function editPlacement(task) {
    if (task && (root.hidden || current?.id!==task.spaceId || mode)) await open(task.spaceId)
    if (root.hidden || (!user?.reviewer && !user?.account)) return
    if (!linked) {
      toast('任务列表加载失败，正在重新加载')
      await open(task?.spaceId || current?.id)
      return
    }
    if (current?.kind!=='floor') return
    const floor=current
    const publicOnly=!user.reviewer
    const layout=publicOnly ? publicLayout(floor.id).map(p=>({id:p.id,modelUrl:p.modelUrl,floorPlacement:p}))
      : linked.filter(t=>t.spaceId===floor.id && mapped(t)).map(t=>({...t,previewUrl:previewUrl(t)}))
    if (!layout.length || (task && !layout.some(t=>t.id===task.id))) return toast('布局已变化，请刷新地图')
    $('panel').hidden=true
    return openAlignment({spaces:data.spaces,spaceId:floor.id,desks:data.desks,layout,selectedTask:task?.id,
      async saveLayout(models) {
        const res=await fetch(apiUrl(`/api/floor-layout/${floor.id}${publicOnly?'/public':''}`),{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({edition:floor.edition,models}),
        })
        const rows=await res.json().catch(()=>null)
        if (!res.ok || !rows) throw Error(rows?.error || '保存布局失败')
        invalidateCache('/api/spaces')
        invalidateCache('/api/tasks')
        await open(floor.id)
        refreshModels(data,linked).catch(()=>toast('校园布局刷新失败，请重新加载'))
        toast('楼层布局已保存')
      }})
  }
  return { open, hide, cancel, editPlacement }
}
