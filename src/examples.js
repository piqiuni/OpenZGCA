import { createElement, ChevronsLeftRight, X, MapPinned, Camera, Monitor, FileDown } from 'lucide'
import { apiUrl } from './api.js'
import { captureExample } from './view/explorer.js'
import map from './maps/zgca/map.json'
import './examples.css'

const images = import.meta.glob('./examples/*.webp',{eager:true,import:'default'})
const desks = [
  ['single','单工位','从现场影像提取桌椅、活动柜与设备，去掉个人物品。椅子和柜子保留独立的移动轴心。'],
  ['row3','三联排工位','复用标准单元组成一排三个工位。每个工位可独立编辑，地毯和隔板可拆分。'],
].map(([layout,name,summary])=>({
  id:`desk-${layout}`,kind:'工位建模',name,summary,layout,
  frames:{photo:images[`./examples/desk-${layout}-preview.webp`],
    before:images[`./examples/desk-${layout}-plan.webp`],after:images[`./examples/desk-${layout}-hero.webp`]},
}))
const samples = [
  ['court','场地补建','西侧足球场','从草坪到完整球场，补齐场地标线、围网和周边步道。'],
  ['d3','位置纠错','D3 楼前广场','依据广场和连廊的相对位置，校正偏移的 D3 楼体。'],
  ['tea','模型补全','C4 桥下茶舍','补齐连廊下的茶舍门面、玻璃电梯和平台。'],
].map(([id,kind,name,summary])=>({id,kind,name,summary,sample:true,spaceId:id,
  frames:Object.fromEntries(['photo','before','after'].map(key=>[key,images[`./examples/${id}-${key}.webp`]]))}))

async function read(path) {
  const response = await fetch(apiUrl(path),{cache:'no-store'})
  if (!response.ok) throw Error()
  return response.json()
}

function completed(tasks, spaces) {
  const results = []
  for (const task of tasks) {
    if (task.status!=='done' || task.scope!=='exterior' || !task.openSource) continue
    const point = task.point || map.places.find(p=>p.id===task.place) || (task.place==='home' && map.home)
    if (!point || (task.kind==='建模' && !(task.modelUrl && task.transform && task.point))) continue
    const model = task.kind==='建模'
    results.push({id:task.id,kind:task.kind,name:task.title,nickname:task.nickname,point,model:model ? task : null,
      summary:model ? '已审核的室外模型。对比画面以基础校园为底图，叠加本次提交。' :
        task.kind==='采集' ? '现场资料已审核归档。' : '空间核验已完成。'})
  }
  for (const outcome of spaces.outcomes || []) {
    const s = spaces.spaces.find(item=>item.id===outcome.spaceId && !item.indoor)
    if (!s) continue
    const photo = outcome.action==='photo'
    const [x,z] = s.center || s.polygon?.[0] || ({'zone-c':[72,-65],'zone-d':[-288,-115],'zone-nearby':[366,114]}[s.id] || [12,-30])
    const point = map.places.find(p=>p.id===s.id) || {target:[x,5,z],orbit:[.58,.72,s.kind==='zone'?320:110]}
    results.push({id:`${s.id}-${outcome.action}`,kind:photo?'现场补图':'空间纠错',name:s.name,
      spaceId:s.id,point,summary:`${outcome.count} 条${photo?'补图已审核归档':'纠错已解决'}。仅展示所在空间。`})
  }
  return results
}

export function setupExamples({ensureViewer,openSpace,visit,openDesk,improve}) {
  const dialog = document.getElementById('examplesDialog')
  dialog.innerHTML = `<div class="ex-head"><h2 id="examplesTitle">共建示例</h2>
    <button title="关闭" aria-label="关闭共建示例"></button></div>
    <div class="ex-list" aria-label="案例"></div>
    <section class="ex-content">
      <div class="ex-compare" hidden>
        <img alt="共建后"><img alt="共建前">
        <b>共建前</b><b>共建后</b><span></span>
        <input type="range" min="0" max="100" aria-label="前后对比位置">
      </div>
      <div class="ex-info">
        <figure><img alt="当前空间模拟照片"><figcaption>模拟照片</figcaption></figure>
        <div class="ex-text"><small></small><h3></h3><p></p>
        <button class="secondary"></button><a class="ex-kit" download hidden>下载 Blender 模板</a>
        <button class="ex-improve secondary" hidden>提交模板改进</button></div>
      </div>
    </section><div class="ex-status" role="status"></div>
    <section class="ex-media" hidden></section>`
  const find = selector=>dialog.querySelector(selector)
  const list = find('.ex-list'), compare = find('.ex-compare'), slider = find('input')
  const status = find('.ex-status'), action = find('.secondary')
  const close = find('.ex-head button')
  close.append(createElement(X))
  close.onclick = ()=>dialog.close()
  find('figcaption').prepend(createElement(Camera))
  find('.ex-compare span').append(createElement(ChevronsLeftRight))
  slider.oninput = ()=>compare.style.setProperty('--split',`${slider.value}%`)
  let epoch = 0, revision = 0, previousHash, media, activeId
  const gallery = find('.ex-media')
  const kit = find('.ex-kit')
  kit.prepend(createElement(FileDown))
  function renderMedia() {
    const id=activeId, row=media?.rows[id], reviewer=media?.reviewer
    gallery.hidden = !row && !reviewer
    gallery.replaceChildren()
    if (gallery.hidden) return
    const title = document.createElement('h3')
    title.textContent = row ? `现场影像 · ${row.published?'已公开':'仅审核员可见'}` : '现场影像'
    gallery.append(title)
    const grid = document.createElement('div')
    grid.className='ex-grid'
    for (const item of row?.items || []) {
      const video = item.type.startsWith('video/')
      const el = document.createElement(video?'video':'img')
      el.src=apiUrl(`/api/example-media/${id}/${item.key}`)
      if (video) {
        el.controls=true
        el.playsInline=true
        el.preload='metadata'
        grid.append(el)
      } else {
        const a = document.createElement('a')
        a.href=el.src
        a.target='_blank'
        a.rel='noopener'
        el.alt='现场照片'
        a.append(el)
        grid.append(a)
      }
    }
    gallery.append(grid)
    if (!reviewer) return
    const form = document.createElement('form')
    form.innerHTML = row?.published ? '<button class="secondary" value="hide">撤下拼图</button>' :
      `<label>现场照片与视频 · 最多 8 项，共 96 MiB<input type="file" name="files" multiple accept=".jpg,.jpeg,.png,.webp,.mp4,.webm,.mov"></label>
       <div class="row"><button class="secondary" value="draft">${row?'替换草稿':'生成私有预览'}</button>
       ${row?'<button class="secondary" value="delete">删除草稿</button>':''}</div>
       ${row?'<label class="consent"><input type="checkbox" name="confirmed" value="1">已获公开授权，逐项核对人脸、文字及其他隐私，可在公网展示。</label><button class="primary" value="publish">公开这组影像</button>':''}`
    const message = document.createElement('small')
    message.setAttribute('role','status')
    form.append(message)
    gallery.append(form)
    form.onsubmit = async e=>{
      e.preventDefault()
      const op=e.submitter.value, version=epoch
      const body=new FormData(form)
      if (op!=='draft') body.delete('files')
      if (row) body.set('revision',row.items[0].key)
      if (op==='publish' && !body.has('confirmed')) { message.textContent='请先确认授权和隐私检查。'; return }
      if (op==='delete' && !confirm('删除这组未公开的影像？')) return
      form.querySelectorAll('button').forEach(b=>b.disabled=true)
      message.textContent=op==='draft'?'正在检查人脸并生成预览…':'正在保存…'
      try {
        const res=await fetch(apiUrl(`/api/example-media/${id}/${op}`),{method:'POST',body})
        const data=await res.json()
        if (!res.ok) throw Error(data.error)
        if (version!==epoch) return
        media.rows[id]=data.row
        if (id===activeId) renderMedia()
      } catch (error) {
        message.textContent=error.message
        form.querySelectorAll('button').forEach(b=>b.disabled=false)
      }
    }
  }
  async function show(item,button) {
    const version = ++revision
    activeId=item.id
    renderMedia()
    for (const b of list.children) b.setAttribute('aria-pressed',b===button)
    find('small').textContent = [item.sample?'模拟案例':'已完成',item.kind,item.nickname].filter(Boolean).join(' · ')
    find('h3').textContent = item.name
    find('p').textContent = item.summary
    kit.hidden = !item.layout
    find('.ex-improve').hidden = !item.layout
    find('.ex-improve').onclick = ()=>{ dialog.close(); improve(item.id) }
    if (item.layout) kit.href = `/templates/${item.id}.zip`
    action.replaceChildren(createElement(item.layout ? Monitor : MapPinned),item.layout ? '定制这款工位' : item.spaceId ? '查看共建地图' : '查看校园位置')
    action.onclick = ()=>{
      dialog.close()
      if (item.layout) {
        history.replaceState(null,'',location.pathname+location.search+previousHash)
        openDesk(undefined,item.layout)
      } else if (item.spaceId) openSpace(item.spaceId)
      else visit(item.point)
    }
    compare.hidden = find('figure').hidden = true
    status.textContent = item.frames ? '' : '正在渲染空间…'
    try {
      if (!item.frames) {
        await ensureViewer()
        if (version!==revision) return
        item.frames = await captureExample(item.point,item.model)
      }
      if (version!==revision) return
      status.textContent = ''
      const {photo,before,after} = item.frames
      const labels = item.layout ? ['俯视图','正面渲染'] : ['共建前','共建后']
      compare.querySelectorAll('b').forEach((b,i)=>b.textContent=labels[i])
      slider.setAttribute('aria-label',item.layout?'工位视角对比位置':'前后对比位置')
      const caption = item.layout ? '模型渲染' : '模拟照片'
      find('figcaption').replaceChildren(createElement(Camera),caption)
      find('figure img').alt = caption
      find('figure img').src = photo
      find('figure').hidden = false
      if (before && after) {
        const [a,b] = compare.querySelectorAll('img')
        a.alt=labels[1]
        b.alt=labels[0]
        a.src=after
        b.src=before
        slider.value=item.layout?0:50
        slider.oninput()
        compare.hidden=false
      }
    } catch {
      if (version===revision) status.textContent='空间渲染暂不可用，重新选择可重试。'
    }
  }
  function choice(item) {
    const b = document.createElement('button')
    b.title = `${item.kind} · ${item.name}`
    b.setAttribute('aria-label',b.title)
    if (item.sample) {
      const detail = document.createElement('span')
      detail.textContent = ` · ${item.name}`
      b.append(item.kind,detail)
    } else b.textContent=b.title
    b.onclick = ()=>show(item,b)
    return b
  }
  async function open() {
    const version = ++epoch
    media=null
    previousHash = location.hash==='#examples' ? '' : location.hash
    history.replaceState(null,'','#examples')
    list.replaceChildren(...desks.map(choice),...samples.map(choice))
    list.firstChild.click()
    dialog.showModal()
    list.scrollLeft=0
    const [tasks,spaces,photos] = await Promise.allSettled([read('/api/tasks'),read('/api/spaces'),read('/api/example-media')])
    if (version!==epoch) return
    media=photos.value
    renderMedia()
    const results = completed(tasks.value || [],spaces.value || {})
    list.children[desks.length].before(...results.map(choice))
    if (tasks.status==='rejected' || spaces.status==='rejected') status.textContent='部分公开成果暂时不可用。'
  }
  dialog.onclose = ()=>{
    gallery.replaceChildren()
    epoch++
    revision++
    if (location.hash==='#examples') history.replaceState(null,'',location.pathname+location.search+previousHash)
  }
  document.getElementById('examples').onclick = open
  if (location.hash==='#examples') open()
}
