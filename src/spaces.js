import { createIcons, Building2, Layers, DoorOpen, MapPinned, Shapes, Plus, Camera, Box,
  ClipboardList, Flag, PencilLine, Search, ChevronRight, RefreshCw, X, ListTree, LocateFixed,
  ArrowLeft, History, LockKeyhole, Check, FileDown, Copy, Eye, Printer } from 'lucide'
import { openPrint } from './print.js'
import { printCatalog } from '../server/print-catalog.js'
import { apiUrl } from './api.js'
import { readNickname, rememberNickname } from './claims.js'
import { createPlan } from './space-plan.js'
import './spaces.css'

const labels = {zone:'区域', building:'建筑', floor:'楼层', room:'房间', area:'局部空间'}
const symbols = {zone:'map-pinned', building:'building-2', floor:'layers', room:'door-open', area:'shapes'}
const sources = {unknown:'待调查', reference:'模型参考', template:'参考模板', community:'社区修订'}
const states = {pending:'待审核', accepted:'已合并', returned:'已退回', resolved:'已解决'}
const actions = {add:'新增', edit:'修订', correct:'纠错', photo:'补图'}
const layers = {
  outdoor:['室外覆盖',{building:['建筑','#7ac9b6'],pave:['广场与铺装','#f6dfb7'],road:['道路','#a6bacb'],walk:['连廊','#bd82af'],lawn:['绿地','#bbdfac'],empty:['待补充','#f6f9fa']}],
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
const control = (key, symbol, text, style = '') =>
  `<button type="button" class="${style}" data-op="${key}">${icon(symbol)}${text}</button>`
const square = (key, symbol, title) =>
  `<button class="at-square" data-op="${key}" title="${title}" aria-label="${title}">${icon(symbol)}</button>`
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
  const res = await fetch(apiUrl('/api/spaces' + path), body instanceof FormData ? {method:'POST',body} : body && {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
  })
  const result = await res.json().catch(() => null)
  if (!res.ok || !result) throw new Error(result?.error || `空间服务不可用 (${res.status})`)
  return result
}

export function setupSpaces({ $, toast, close, tasks, locate, showDorm, openPrompt, openDesk, openAlignment }) {
  const root = $('atlas')
  let plan, epoch = 0, user, data, linked, current, mode, draft, marker, reviewing, filter = 'all'
  let index = new Map(), children = new Map(), counts = new Map()
  let layer = 'outdoor', contributions = new Map()
  let spot, wide = false
  const outside = () => data.spaces.filter(s=>!s.indoor && s.kind!=='zone' && (s.center || s.polygon))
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
    ListTree, LocateFixed, ArrowLeft, History, LockKeyhole, Check, FileDown, Copy, Eye }})
  function hide() {
    if (root.hidden) return
    epoch++
    plan?.destroy()
    plan = null
    root.hidden = true
    root.replaceChildren()
    document.body.classList.remove('mapping')
    $('spaces').classList.remove('active')
    if (location.hash.startsWith('#spaces')) history.replaceState(null,'',location.pathname+location.search)
  }
  function cancel() {
    if (root.hidden) return false
    if (root.classList.contains('at-browsing')) root.classList.remove('at-browsing')
    else if (mode) select(layer==='outdoor' ? chain(current)[0].id : current.id)
    else close()
    return true
  }
  async function open(id = current?.id, assetTask) {
    close()
    $('campus').classList.remove('active')
    $('dorm').classList.remove('active')
    $('spaces').classList.add('active')
    document.body.classList.add('mapping')
    root.hidden = false
    root.className = ''
    root.innerHTML = '<p class="at-loading" role="status">正在读取空间目录…</p>'
    const rev = ++epoch
    try {
      const me = await tasks.user()
      if (rev !== epoch) return
      const [result, rows] = await Promise.all([request(), tasks.list().catch(() => null)])
      if (rev !== epoch) return
      user = me
      data = result
      linked = rows
      index = new Map(data.spaces.map(s => [s.id,s]))
      children = new Map()
      for (const s of data.spaces) {
        if (!children.has(s.parentId)) children.set(s.parentId,[])
        children.get(s.parentId).push(s)
      }
      for (const list of children.values()) list.sort((a,b) => (a.level ?? Infinity) - (b.level ?? Infinity))
      counts = new Map()
      contributions = new Map()
      for (const t of linked || []) for (const s of chain(index.get(t.spaceId))) {
        if (!contributions.has(s.id)) contributions.set(s.id,[])
        contributions.get(s.id).push(t)
      }
      for (const p of data.proposals.filter(p => p.action === 'correct' && p.status === 'pending')) {
        for (const item of chain(index.get(p.targetId))) counts.set(item.id,1+(counts.get(item.id)||0))
      }
      root.innerHTML = `<div class="at-top">
        ${square('directory','list-tree','空间目录')}<div id="atPath"></div>
        ${control('queue','history',`提案与纠错 <b>${data.proposals.filter(p => p.status==='pending').length}</b>`)}
        ${square('reload','refresh-cw','刷新空间')}${square('close','x','退出共建地图')}</div>
        <aside id="atTree"><label class="at-search">${icon('search')}<input id="atSearch" type="search" placeholder="搜索建筑、楼层、房间" aria-label="搜索空间"></label>
        <div id="atList"></div></aside>
        <div class="at-map"><div class="at-layers"><select id="atLayer" aria-label="共建图层">${Object.entries(layers)
          .filter(([id]) => (id!=='survey' || user.reviewer) && (linked || !['jobs','media','models'].includes(id)))
          .map(([id,[label]])=>`<option value="${id}" ${id===layer?'selected':''}>${label}</option>`).join('')}</select><div id="atLegend"></div></div>
          <div id="atPlan"></div><div id="atLevels"></div></div>
        <aside id="atDetail"></aside>`
      $('atSearch').oninput = renderTree
      layer = $('atLayer').value
      $('atLayer').onchange = e => {
        layer=e.target.value
        if (layer==='outdoor' && current.kind!=='zone') return select(chain(current)[0].id)
        showMap()
      }
      plan = createPlan($('atPlan'), {
        onSelect: key => {
          if (mode) return
          if (key.startsWith('report-')) return openReport(key.slice(7))
          if (key.startsWith('pin-')) return tasks.detail(linked.find(t=>`pin-${t.id}`===key))
          if (index.has(key)) select(key)
        },
        onChange: points => { draft=points; updateMeasure() },
        onSpot: (point,key) => {
          if (mode && mode!=='spot') return
          const hit = index.get(key)
          if (!mode && hit?.kind==='building' && tree(hit).some(s=>s.kind==='floor')) return select(key)
          if (Math.abs(point[0])>550 || point[1]<-330 || point[1]>310) return toast('该点超出当前室外底图范围')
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
    } catch (e) {
      if (rev !== epoch) return
      root.innerHTML = `<div class="at-loading"><p>${esc(e.message)}</p>${control('reload','refresh-cw','重新加载','secondary')}</div>`
      drawIcons()
    }
  }
  function select(id, positioning = false) {
    current = index.get(id)
    if (current.kind!=='zone' && layer==='outdoor') layer='source'
    if (current.kind==='zone' && !positioning && layer==='source') layer='outdoor'
    wide=false
    spot=null
    desk = null
    mode = reviewing = marker = null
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
    const parents = new Set(chain(current).map(s => s.id))
    function row(item,depth) {
      const list = tree(item)
      const badge = counts.get(item.id)
      return `<button data-space="${item.id}" style="--indent:${depth}" aria-current="${item===current}">
        ${icon(symbols[item.kind])}<span>${esc(key ? path(item) : item.name)}</span>
        ${badge ? `<em>${badge}</em>` : list.length ? `<small>${list.length}</small>` : ''}</button>` +
        (!key && parents.has(item.id) ? list.map(child => row(child,depth+1)).join('') : '')
    }
    const matches = key ? Object.entries(data.desks || {}).filter(([code])=>code.toLowerCase().includes(key))
      .map(([code,item])=>`<button data-desk="${code}" style="--indent:0">${icon('locate-fixed')}${code} · ${item.floor.toUpperCase()}</button>`).join('') : ''
    $('atList').innerHTML = key ? matches + data.spaces.filter(s => `${path(s)} ${s.id}`.toLowerCase().includes(key))
      .map(s => row(s,0)).join('') || '<p>没有匹配的空间</p>' : children.get(null).map(s => row(s,0)).join('')
    drawIcons()
    if (!key) $('atList').querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  }
  function layerState(item) {
    if (layer==='outdoor') return item.kind==='building' ? 'building':'pave'
    if (item.modelUrl && layer==='models') return 'done'
    if (item.modelUrl && layer==='survey') return 'partial'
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
    const outline = context.polygon || (context.kind === 'floor' ? building()?.polygon : undefined)
    if (!items.length && !edit && (outline || context.center)) items=[{...context,polygon:outline}]
    if (!mode && context.kind!=='building') {
      const pins = (linked||[]).filter(t=>t.spaceId===context.id && (t.asset?.point || mapped(t)))
      if (pins.length) items = [...items.filter(s=>s!==context && s.id!==context.id),
        ...pins.map(t=>({id:`pin-${t.id}`,name:t.asset.id,kind:'asset',center:t.asset.point,
          elevation:context.elevation,source:'community',...(mapped(t) ? {
            name:t.floorPlacement.name,center:t.floorPlacement.point,polygon:t.floorPlacement.polygon,
            yaw:t.floorPlacement.yaw,modelUrl:t.modelUrl,indoor:true,
          } : {})}))]
    }
    if (reviewing?.polygon) items = [...items.filter(s => s.id !== reviewing.spaceId), {...reviewing,id:'preview'}]
    let frame
    if (outdoor) {
      const zone=chain(current)[0]
      items=outside()
      frame=wide ? [[-550,-330],[550,310]] : items.filter(s=>s.parentId===zone.id).flatMap(s=>s.polygon || [s.center])
    }
    const colors = layers[layer][1]
    $('atLegend').innerHTML = Object.values(colors).map(([name,color])=>`<span><i style="background:${color}"></i>${name}</span>`).join('')
    const environment = outside().filter(s=>s.kind==='building' && s.id!==building()?.id && s.polygon && !items.includes(s))
    plan.update({ outdoor, frame, environment, pickingSpot:mode==='spot', reports:outdoor && !mode ? reports() : [], items:items.map(item => ({...item,issueCount:counts.get(item.id),
      tint:item.id==='preview' ? '#f4c080' : colors[layerState(item)][1]})), outline,
      selectedId:spot?.id || (reviewing?.polygon ? 'preview' : current.id),
      focusKey:outdoor ? `outdoor-${current.id}-${wide}-${reviewing?.id || ''}` : `${context.id}-${mode || ''}-${reviewing?.id || ''}`,
      editable:edit, marking:mode==='correct' || Boolean(moving) || usingTemplate(), marker, draft:edit ? draft : [] })
    const levels = building() && tree(building()).filter(s => s.kind==='floor')
    $('atLevels').hidden = !levels?.length || !floor() || Boolean(mode)
    $('atLevels').innerHTML = levels?.map(s => `<button data-space="${s.id}" aria-pressed="${s===floor()}">${s.level}F</button>`).join('') || ''
  }
  function info() {
    const sub = tree(current)
    const main = next[current.kind]
    const list = sub.filter(s => s.kind === main)
    const related = data.proposals.filter(p => p.targetId === current.id || p.spaceId === current.id)
    const jobs = linked?.filter(t => t.spaceId === current.id)
    const models = jobs?.filter(mapped) || []
    const indoor = current.kind === 'building' && !user.reviewer && !current.storeys
    const countText = indoor ? '仅授权可见' : list.length ? `${list.length} 个已登记` : '待调查'
    const status = current.source === 'template' ? '参考模板 · 未实测' : `${sources[current.source]} · 待核验`
    const template = building()?.roomTemplate
    const seats = Object.entries(data.desks || {}).filter(([,d])=>d.floor===current.id)
    const conflicts = seats.filter(([,d])=>d.cells.length>1).length
    return `<div class="at-heading"><h2>${current.kind==='floor'?esc(building()?.name)+' · ':''}${esc(current.name)}</h2>
      ${Object.hasOwn(printCatalog,current.id) ? square('print','printer','3D Print It') : ''}
      ${centerOf(current) && !current.indoor ? square('locate','locate-fixed','在校园中查看') : ''}</div>
      <div class="at-meta">${models.length?'局部重建 · 示意定位，待校准':current.storeys?`地上 ${current.storeys} 层 · 层高示意`:current.shell?'楼层轮廓 · 内部待补充':labels[current.kind]}${user.reviewer?` · v${current.edition}`:''} ${current.indoor && (!current.shell || models.length) ? `${icon('lock-keyhole')} 内部` : ''}</div>
      ${models.map(t=>`<button class="at-entry" data-focus-model="${esc(t.id)}"><span>${esc(t.floorPlacement.name)}<small>${esc(t.asset.id)} · ${area(t.floorPlacement.polygon).toFixed(1)} m²</small></span>${icon('locate-fixed')}</button>`).join('')}
      ${current.kind==='zone' ? `<div class="at-actions">${control('overview','map-pinned',wide?'聚焦本区':'室外全景','secondary')}${control('spot','locate-fixed','选点共建','primary')}</div>
        <div class="at-floor-links">${children.get(null).map(s=>go(s)).join('')}</div>
        <small>室外模型参考 · 非实测<br>${sub.filter(s=>s.kind==='building' && s.polygon).length} 栋建筑轮廓 · ${sub.filter(s=>s.kind==='area' && s.center).length} 处室外地标</small>`:''}
      ${current.kind === 'building' && list.length ? `<div class="at-floor-links">${list.map(s => go(s,`${s.level}F`)).join('')}</div>` : ''}
      ${desk?`<strong>${desk} · ${data.desks[desk].cells.length>1?'位置待核对':'楼层已匹配'}</strong>`:''}
      <div class="at-prompt">${control('codex','copy','复制 Codex 共建提示词','primary')}
        <button class="secondary" data-op="viewPrompt" title="查看 Codex 共建提示词" aria-label="查看 Codex 共建提示词">${icon('eye')}查看</button></div>
      <div class="at-actions">${control('model','box','直接提交模型','secondary')}${control('correct','flag','提交纠错','secondary')}</div>
      <div class="at-actions">${current.kind==='floor' ? control('deskStudio','box','定制工位','secondary') : ''}
        ${control('localAlign','locate-fixed','本地对齐','secondary')}</div>
      ${seats.length ? `<h4>工位参考 · ${seats.length} 个编号</h4>
        <small>表格相对位置 · ${conflicts} 个编号待核对</small>
        <div id="deskGrid">${seats.flatMap(([id,s])=>s.cells.map(([x,z])=>`<button data-desk="${id}" class="${s.cells.length>1?'conflict':''} ${desk===id?'chosen':''}" style="grid-column:${x};grid-row:${z}" title="${id}" aria-label="${id}"></button>`)).join('')}</div>
        `:''}
      ${template && (['building','floor'].includes(current.kind) || current.templateId===template.id) ?
        `<button class="at-template" data-op="dorm"><img src="${esc(template.preview)}" alt=""><span>${esc(template.name)}<small>参考户型 · ${template.length} × ${template.width} m</small></span>${icon('chevron-right')}</button>
        <div class="at-actions"><a class="secondary" href="/templates/c3-dorm-v1.zip" download>${icon('file-down')}下载模板</a>
        ${user.reviewer && current.kind!=='room' ? control('template','plus','套用户型轮廓','secondary'):''}</div>` : ''}
      <dl><dt>结构来源</dt><dd>${status}</dd><dt>${labels[main]}</dt><dd>${countText}</dd>
      ${current.polygon ? `<dt>轮廓面积</dt><dd>约 ${area(current.polygon).toFixed(1)} m²</dd>` : ''}
      ${current.elevation != null ? `<dt>标高</dt><dd>${current.elevation} m</dd>` : ''}
      <dt>待处理纠错</dt><dd>${counts.get(current.id)||0}</dd></dl>
      ${!current.center && !current.polygon && current.kind!=='zone' ? '<small>空间边界待补充</small>' : ''}
      ${current.kind === 'floor' && list.length ? `<small>房间来源 · 模板 ${list.filter(s=>s.source==='template').length} / 社区 ${list.filter(s=>s.source==='community').length}</small>` : ''}
      <div class="at-actions">
      ${user.reviewer ? `${control('add','plus',`新增${labels[main]}`,'secondary')}
      ${current.kind==='building' ? control('reportRoom','door-open','补充房间','secondary'):''}
      ${main !== 'area' ? control('area','shapes',current.kind==='zone'?'新增区域':'新增局部空间','secondary') : ''}
      ${control('edit','pencil-line','修订结构','secondary')}`:''}
      ${control('media','camera','上传素材','secondary')}
      ${control('task','clipboard-list','发布任务','secondary')}
      ${user.reviewer?control('export','file-down','空间数据','secondary'):''}</div>
      <h4>关联任务${jobs ? ` · ${jobs.length}` : ''}</h4>
      ${jobs?.map(t=>`<button class="at-entry" data-task="${esc(t.id)}"><span>${esc(t.title)}${t.asset?`<small>${esc(t.asset.id)} · ${esc(t.asset.state)}</small>`:''}</span>${icon('chevron-right')}</button>`).join('') || `<small>${jobs ? '暂无关联任务' : '任务加载失败，请刷新'}</small>`}
      <h4>空间记录 · ${related.length}</h4>${records(related)}`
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
    return `<div class="at-heading"><h2 id="spotTitle">室外选点</h2>${square('visit','locate-fixed','在校园中查看')}</div>
      <small id="spotPosition"></small><div id="spotLink"></div>
      <form id="spotForm">
      <div class="filters">${control('modelMode','box','模型共建')}${control('revisionMode','pencil-line','模型纠错')}${control('issueMode','flag','位置纠错')}${control('photoMode','camera','补充图片')}</div>
      <label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，仅本人和审核员可见" value="${esc(readNickname())}"></label>
      <label>问题类型<select name="category">${['模型缺失','位置或比例','外立面与材质','道路与连廊','绿化与设施','现实变化','名称或用途','其他'].map(v=>`<option>${v}</option>`).join('')}</select></label>
      <label><span id="spotLabel">纠错说明</span><textarea name="description" maxlength="1900" rows="3" placeholder="例如：东侧入口新增了雨棚"></textarea></label>
      <label>现场照片<input type="file" name="images" accept="image/jpeg,image/png,image/webp" multiple></label>
      <div id="spotPhotos"></div>
      <small>最多 8 张，共 48 MiB。仅本人和审核员可见。只对检测到的人脸打码，移除定位信息。</small>
      <label class="consent" hidden><input type="checkbox" name="consent">我有权分享这些照片，已避开个人隐私。</label>
      <button id="spotSend" class="primary">提交审核</button></form>`
  }
  function updateSpot() {
    $('spotTitle').textContent=spot?.name || '室外选点'
    $('spotPosition').textContent=marker ? `室外 · X ${marker[0].toFixed(1)} m · Z ${marker[1].toFixed(1)} m` : '待选择地图位置'
    $('spotLink').innerHTML=spot && spot.kind!=='zone' ? go(spot,`${esc(spot.name)} · 查看空间 ${icon('chevron-right')}`) : ''
    $('spotLink').hidden=!$('spotLink').childElementCount
    root.querySelector('[data-op=visit]').hidden=!marker
    $('spotSend').disabled=!marker
    drawIcons()
  }
  function setupSpot() {
    const form=$('spotForm'), f=form.elements
    updateSpot()
    function contributeModel(sourceEdit = false) {
      if (!marker || !spot) return
      const target=index.get(spot.id) || spot
      const building=chain(target).find(s=>s.kind==='building')
      const point={target:[marker[0],target.elevation || 0,marker[1]],orbit:[.49,.83,65]}
      return tasks.contribute({...target,path:path(target),buildingId:building?.id || target.id,reference:desk},
        '建模',true,point,'exterior',sourceEdit)
    }
    function toggle(photo) {
      form.dataset.action=photo?'photo':'correct'
      f.category.parentElement.hidden=photo
      f.description.required=!photo
      f.images.required=photo
      $('spotLabel').textContent=photo?'照片说明（选填）':'纠错说明'
      for (const b of form.querySelectorAll('[data-op]')) {
        const selected=(b.dataset.op==='photoMode')===photo
        b.classList.toggle('selected',selected)
        b.setAttribute('aria-pressed',selected)
      }
    }
    toggle(false)
    form.querySelector('[data-op=modelMode]').onclick=()=>contributeModel()
    form.querySelector('[data-op=revisionMode]').onclick=()=>contributeModel(true)
    form.querySelector('[data-op=issueMode]').onclick=()=>toggle(false)
    form.querySelector('[data-op=photoMode]').onclick=()=>toggle(true)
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
    return `<h2>${actions[mode]}${issue?'':labels[kind]}</h2><small>${esc(path(current))} · v${current.edition}</small>
      <form id="atForm" data-kind="${kind}">
      <label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，仅本人和审核员可见" value="${esc(readNickname())}"></label>
      ${issue ? `<label>问题类型<select name="category">${['空间缺失','边界错误','楼层或归属','空间拆分或合并','多余空间','模型位置或比例','门窗与家具','材质与灯光','穿模','名称或用途','现实变化','隐私或版权','其他'].map(v=>`<option>${v}</option>`).join('')}</select></label>` :
        `<label>空间名称<input name="name" required maxlength="120" value="${edit?esc(current.name):''}" placeholder="${kind==='room'?'匿名空间名，勿填真实门牌':'名称或临时编号'}"></label>
        ${kind==='room' && current.kind==='building' ? '<label>目标楼层<input required name="floorLevel" type="number" min="-500" max="500"></label>' : ''}
        ${kind==='room' && !edit && building()?.roomTemplate ? `<label class="consent"><input type="checkbox" name="templateId" value="${esc(building().roomTemplate.id)}">使用 C3 宿舍模板</label>
          <label id="atRotate" hidden><span>户型朝向 · <output id="atRotation">0°</output></span><input id="atAngle" type="range" min="-180" max="180" value="0"></label>` : ''}
        ${kind==='floor'?`<div class="at-fields"><label>楼层编号<input type="number" name="level" required min="-500" max="500" value="${edit?current.level:''}"></label>
        <label>标高 (m)<input type="number" step="any" name="elevation" value="${edit?current.elevation??'':''}" placeholder="选填"></label></div>`:''}
        ${!edit && kind==='area' && !current.indoor?`<label class="consent"><input type="checkbox" name="indoor" ${current.kind==='building'?'checked':''}>室内空间，仅内部可见</label>`:''}
        <label>信息依据<select name="source">${['待核实','个人记忆','参考模板','现场观察','实际测量','已授权资料'].map(v=>`<option>${v}</option>`).join('')}</select></label>`}
      <small id="atMeasure"></small>
      <label>${issue?'问题描述':'补充说明'}<textarea name="description" rows="3" maxlength="1900" ${issue?'required':''} placeholder="请勿填写个人信息或真实门牌"></textarea></label>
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
          const result=await res.json()
          if (!res.ok) throw Error(result.error)
          tasks.detail(result)
          toast('已保存位置 · '+result.asset.id)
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
      for (const key of ['level','elevation','floorLevel']) if (fields.get(key)) body[key]=Number(fields.get(key))
      if (draft.length) {
        body.polygon=draft
        body.center=centerOf({polygon:draft})
      } else if (mode==='edit' && current.polygon) body.polygon=null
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
    current=index.get(reviewing.targetId)
    if (reviewing.point && !reviewing.indoor) layer='outdoor'
    else if (layer==='outdoor') layer='source'
    history.replaceState(null,'',`#spaces/${current.id}`)
    marker=reviewing.point
    spot=moving=null
    mode='review'
    render()
  }
  root.onclick = e => {
    const button=e.target.closest('button')
    if (!button || button.closest('#atPlan')) return
    const {op,space,proposal,task,filterSpace}=button.dataset
    if (button.dataset.desk) {
      const id=button.dataset.desk
      if (current.id!==data.desks[id].floor) select(data.desks[id].floor)
      desk=id
      render()
      return
    }
    if (op==='clearPoint') { marker=null; showMap(); return updateMeasure() }
    if (op==='suggest') { $('moveSpace').value=moving.suggestion.id; return $('moveSpace').onchange() }
    if (op==='close') return close()
    if (op==='reload') return open()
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
    if (op==='modelMode' || op==='revisionMode' || op==='issueMode' || op==='photoMode') return
    if (space) return select(space)
    if (button.dataset.focusModel) return plan.focusModel(`pin-${button.dataset.focusModel}`)
    if (task) return tasks.detail(linked.find(t=>t.id===task))
    if (op==='back') return select(layer==='outdoor' ? chain(current)[0].id : current.id)
    if (op==='export') return download()
    if (op==='print') return openPrint(current.id)
    if (op==='dorm') return showDorm()
    if (op==='deskStudio') return openDesk({...current,path:path(current),reference:desk})
    if (op==='localAlign') return openAlignment({
      spaces:data.spaces, spaceId:moving ? $('moveSpace').value : floor()?.id || current.id,
      point:moving ? marker : null, yaw:moving ? $('moveYaw').valueAsNumber : 0,
      onApply:moving ? result=>{
        $('moveSpace').value=result.spaceId
        $('moveYaw').value=result.yaw
        marker=result.point
        showMap()
        updateMeasure()
      } : null,
    })
    if (op==='codex' || op==='viewPrompt') {
      const scope = chain(current).reverse().find(s=>!s.indoor || (s.kind==='floor' && /^c[1235789]-f[1-6]$/.test(s.id)))
      if (!scope) return toast('请先选择公开的建筑或楼层')
      return openPrompt(op==='codex',{id:current.id,name:path(current),reference:desk,claimSpace:{id:scope.id,name:path(scope)}})
    }
    if (op==='locate') {
      const [x,z]=centerOf(current)
      return locate({target:[x,current.elevation || 0,z],orbit:[0.49,0.81,110]})
    }
    if (op==='queue' || filterSpace) {
      moving=null
      filter=filterSpace || 'all'
      mode='queue'
      marker=reviewing=spot=null
      return render()
    }
    if (proposal) return openReport(proposal)
    if (!user.login) return location.assign('/auth/github')
    if (op==='restore') return save(`/${reviewing.id}/restore`,{edition:current.edition})
    if (['accept','resolve','return','reopen'].includes(op)) {
      return save(`/${reviewing.id}/${op}`,{feedback:$('atFeedback')?.value})
    }
    if (['model','media','task'].includes(op)) {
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
  return { open, hide, cancel }
}
