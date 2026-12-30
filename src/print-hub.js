import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { createIcons, X, FileDown, RotateCcw, Building2, Box, Monitor, SlidersHorizontal, Printer, Copy, Users } from 'lucide'
import { printCatalog } from '../server/print-catalog.js'
import { openFeaturePage, closeFeaturePage } from './feature-state.js'
import { normalizeDesign } from './desk-config.js'
import { buildDeskModel, release } from './desk-scene.js'
import { dormPanelHtml, setupDormPanel } from './print-dorm.js'
import { prepareMeetingC8 } from './print-meeting-model.js'
import { createPrintPreview } from './print-preview.js'
import { inspectModel, printTriangles } from './print-geometry.js'
import './feature-pages.css'
import './print-hub.css'

const rooms = new Map()
const loopback = ['127.0.0.1','localhost','[::1]'].includes(location.hostname)
const levels = {campus:'学院',dorm:'宿舍',desk:'工位',meeting:'会议室'}
const zones = {'zone-c':'C 区','zone-d':'D 区',mall:'海淀大悦城',outer:'外围区域'}
const zoneNotes = {'zone-c':'教学与公寓','zone-d':'科研院区',mall:'商业地标',outer:'周边住宅与街区'}
const buildings = Object.keys(printCatalog).filter(id=>/^[cd]\d+$/.test(id))
const meetingC8Glb = '/templates/meeting-c8.glb'

function roomModel(url,progress) {
  if (!rooms.has(url)) {
    rooms.set(url,new GLTFLoader().loadAsync(url,progress).then(gltf=>gltf.scene).catch(error=>{
      rooms.delete(url)
      throw error
    }))
  }
  return rooms.get(url)
}

function disposeModel(level,model) {
  if (!model) return
  if (level!=='dorm' && !model.userData.printShared) return release(model)
  model.traverse(node=>{
    if (node.userData.printOwned) {
      node.geometry?.dispose()
      for (const material of [node.material].flat()) material?.dispose()
    }
  })
}

async function savedDesk(tasks) {
  try {
    const user=await tasks?.user?.()
    const key='openzgca.desk.v1'+(user?.account ? `.${user.login}` : '')
    const stored=JSON.parse(localStorage.getItem(key))
    return normalizeDesign(stored?.design ?? stored)
  } catch { return null }
}

function processGeometry(data,signal,repair=false) {
  return new Promise((resolve,reject)=>{
    const worker=repair ? new Worker(new URL('./print-repair.worker.js',import.meta.url),{type:'module'})
      : new Worker(new URL('./print-3mf.worker.js',import.meta.url),{type:'module'})
    function finish(error,payload) {
      worker.terminate()
      signal.removeEventListener('abort',abort)
      if (error) reject(Error(error))
      else resolve(repair ? payload : new Blob([payload.archive],{type:'model/3mf'}))
    }
    const abort=()=>finish('导出已取消')
    signal.addEventListener('abort',abort,{once:true})
    worker.onerror=()=>finish(repair?'修复失败，请关闭修复选项后重试':'无法生成 3MF，请尝试 STL')
    worker.onmessage=({data})=>finish(data.error,data)
    worker.postMessage(data,[data.points.buffer,...(data.colors ? [data.colors.buffer] : [])])
  })
}

function binaryStl(points) {
  const geometry=new T.BufferGeometry().setAttribute('position',new T.BufferAttribute(points,3))
  const mesh=new T.Mesh(geometry)
  const bytes=new STLExporter().parse(mesh,{binary:true})
  geometry.dispose()
  mesh.material.dispose()
  return new Blob([bytes],{type:'model/stl'})
}

export async function openPrintHub(initialLevel='campus',{openDesk,tasks}={}) {
  const root=openFeaturePage('print-hub')
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))
  const $=id=>root.querySelector('#'+id)
  const all=selector=>root.querySelectorAll(selector)
  const selected=new Set(Object.hasOwn(zones,initialLevel) ? [initialLevel] : Object.keys(zones))
  let meetingKind=initialLevel==='meeting-c8' ? 'c8' : 'c7'
  let level=Object.hasOwn(levels,initialLevel) ? initialLevel
    : /^meeting-(?:c7|c8)$/.test(initialLevel) ? 'meeting'
    : initialLevel==='c3-dorm' ? 'dorm' : 'campus'
  let single=buildings.includes(initialLevel) ? initialLevel : ''
  let layout='relative', deskMode='blank', deskLayout='single', blank=false
  let current, preview, revision=0, exporting, disposed=false
  root.scrollTop=0
  root.innerHTML=`<div class="fp-shell ph-shell">
    <div class="fp-head">
      <h1>三维打印中心</h1>
      <button class="fp-close" id="phClose" title="关闭" aria-label="关闭打印中心"><i data-lucide="x"></i></button>
    </div>
    <div class="fp-tabs" role="tablist" aria-label="打印层级">
      ${Object.entries(levels).map(([id,name],i)=>`<button role="tab" data-ph-level="${id}"><i data-lucide="${['building-2','box','monitor','users'][i]}"></i>${name}</button>`).join('')}
    </div>
    <div class="ph-grid">
      <section class="ph-stage-card">
        <div class="ph-stage-head"><div><strong id="phStageTitle">准备预览</strong> <small id="phStageMeta"></small></div>
          <button id="phReset" title="重置视角" aria-label="重置视角"><i data-lucide="rotate-ccw"></i></button>
        </div>
        <div class="ph-viewport" id="phViewport"><div class="ph-status" id="phStatus" role="status">正在载入模型…</div></div>
        <div class="ph-finish">
          <div class="ph-seg" role="group" aria-label="模型颜色">
            <button data-color="real" class="active" aria-pressed="true"><i class="ph-swatch"></i>真实颜色</button>
            <button data-color="white" aria-pressed="false"><i class="ph-swatch white"></i>白色</button>
          </div>
          <small id="phColorNote">使用原模型配色，实际成色取决于耗材。</small>
        </div>
      </section>
      <aside class="ph-side">
        <section class="fp-panel ph-panel" data-ph-panel="campus">
          <div class="ph-panel-head"><h2>学院沙盘</h2><button type="button" class="secondary ph-mini-btn" id="phCampusAll">全景</button></div>
          <div class="ph-checks">${Object.entries(zones).map(([id,name])=>`
            <label class="ph-check"><span class="ph-check-left"><input type="checkbox" data-campus-part="${id}" ${selected.has(id)&&!single?'checked':''}>${name}</span>
            <small>${zoneNotes[id]}</small></label>`).join('')}
          </div>
          <div class="ph-seg" role="group" aria-label="组合排布">
            <button data-campus-layout="relative" class="active">真实方位比例</button>
            <button data-campus-layout="compact">紧凑拼排</button>
          </div>
          <label class="ph-toggle"><input type="checkbox" id="phBasePlate" checked>打印地面与道路</label>
          <div class="ph-single-row"><select id="phSingleSelect" aria-label="选择单栋建筑">${buildings.map(id=>`<option value="${id}" ${single===id?'selected':''}>${printCatalog[id]}</option>`).join('')}</select>
            <button class="secondary" id="phSingleOpen">单栋预览</button>
          </div>
        </section>
        <section class="fp-panel ph-panel" data-ph-panel="dorm" hidden>${dormPanelHtml}</section>
        <section class="fp-panel ph-panel" data-ph-panel="meeting" hidden>
          <h2>会议室</h2>
          <div class="ph-seg" role="group" aria-label="会议室类型">
            <button type="button" data-meeting-kind="c7" class="${meetingKind==='c7'?'active':''}">C7 八人会议室</button>
            <button type="button" data-meeting-kind="c8" class="${meetingKind==='c8'?'active':''}">C8 四楼会议室</button>
          </div>
          <p id="phMeetingDesc"></p>
          <label class="ph-toggle" id="phLaptopsRow" ${meetingKind==='c8'?'hidden':''}><input type="checkbox" id="phLaptops" checked>保留桌上电脑</label>
          <label class="ph-toggle"><input type="checkbox" id="phMeetingCutaway">剖面展示（仅预览隐藏前墙）</label>
          <div id="phMeetingTemplate" class="ph-dorm-controls" ${meetingKind==='c7'?'hidden':''}>
            <div class="ph-template-downloads">
              <a class="secondary" href="/templates/meeting-c8.zip" download><i data-lucide="file-down"></i>Blender 模板</a>
              <a class="secondary" href="${meetingC8Glb}" download><i data-lucide="file-down"></i>GLB 模型</a>
            </div>
            <p>已从 C8 四楼场景拆出为独立可复用模板，不含门外走廊与工位。</p>
          </div>
        </section>
        <section class="fp-panel ph-panel" data-ph-panel="desk" hidden>
          <h2>工位模型</h2>
          <div class="ph-seg" role="group" aria-label="工位模式">
            <button data-desk-mode="blank" class="active">白模</button><button data-desk-mode="custom">定制</button>
          </div>
          <div id="phDeskBlankOpts">
            <div class="ph-seg" role="group" aria-label="工位版型">
              <button data-desk-layout="single" class="active">单工位</button><button data-desk-layout="row3">三联排工位</button>
            </div>
            <p>标配办公椅、横屏、竖屏和活动柜。</p>
          </div>
          <div id="phDeskCustomOpts" hidden>
            <p id="phDeskSummary"></p>
            <div class="ph-sub-actions"><button class="secondary" id="phOpenDesk"><i data-lucide="sliders-horizontal"></i>修改工位</button>
            <button class="secondary" id="phRefreshDesk"><i data-lucide="rotate-ccw"></i>刷新方案</button></div>
          </div>
        </section>
        <section class="fp-panel ph-panel" id="phOutput">
          <h2>打印与导出</h2>
          <div class="ph-size-row"><label for="phSize">最长边 (mm)</label><input id="phSize" type="number" min="30" max="500" step="1" value="180" required></div>
          <div class="ph-presets" id="phPresets">${[100,150,180,240,300].map(v=>`<button data-size="${v}">${v}</button>`).join('')}</div>
          <div class="ph-dims">成品尺寸 · X × Y × Z<output id="phDims">待载入</output></div>
          <p id="phNote"></p>
          <div id="phRepairOptions"><label class="ph-toggle"><input id="phRepair" type="checkbox">加厚并封闭网格</label>
            <p>原模型有开口或切片缺件时可启用。细小文字、网面和薄杆可能变粗或合并。</p>
          </div>
          <button class="primary ph-export-btn" id="phBambu" disabled><i data-lucide="printer"></i>在 Bambu Studio 中打开</button>
          <p id="phTransferNote"></p>
          <div class="ph-downloads">
            <button class="secondary" id="phExport" disabled><i data-lucide="file-down"></i>下载 STL</button>
            <button class="secondary" id="ph3mf" disabled><i data-lucide="file-down"></i>下载 3MF</button>
          </div>
          <p role="status" id="phResult"></p>
          <a id="phLaunch" hidden>再次打开 Bambu Studio</a>
          <details class="ph-guide"><summary>如何导入 Bambu Studio 打印？</summary>
            <ol><li>打开 Bambu Studio，新建项目，选择打印机、喷嘴和耗材。</li>
            <li>将 STL 或 3MF 拖入准备区。按毫米核对成品尺寸，确认模型贴底并在打印盘范围内，给裙边留出空间。多部件请选择作为一个对象导入。</li>
            <li>STL 不含颜色。3MF 保留基础色分区，不含照片纹理；请按实际耗材分配颜色，必要时手动涂色。</li>
            <li>检查薄壁和悬空部件，按需启用支撑。点击“切片单盘”，逐层预览后再打印。</li></ol>
          </details>
        </section>
      </aside>
    </div>
  </div>`
  const dorm=setupDormPanel(root.querySelector('[data-ph-panel="dorm"]'),()=>{ if (level==='dorm') rebuild(true) })
  createIcons({root,icons:{X,FileDown,RotateCcw,Building2,Box,Monitor,SlidersHorizontal,Printer,Copy,Users}})
  try { preview=createPrintPreview($('phViewport')) }
  catch { $('phReset').disabled=true }
  const size=$('phSize'), status=$('phStatus'), result=$('phResult'), launch=$('phLaunch')
  function measure() {
    const valid=size.validity.valid && current
    for (const id of ['phExport','ph3mf','phBambu']) $(id).disabled=!valid || !!exporting
    $('phDims').value=!size.validity.valid ? '请输入 30–500 的整数' : !current ? '待载入' :
      current.info.dims.map(d=>(d*size.valueAsNumber/current.info.length).toFixed(1)).join(' × ')+' mm'
    all('[data-size]').forEach(b=>b.classList.toggle('active',b.dataset.size===size.value))
  }
  function invalidate() {
    exporting?.abort()
    exporting=null
    launch.hidden=true
    launch.removeAttribute('href')
    result.textContent=''
    measure()
  }
  function syncMeetingPanel() {
    const c8=meetingKind==='c8'
    $('phMeetingDesc').textContent=c8
      ? '会议长桌、十一把座椅、壁挂屏、绿植与四面墙体（含窗户与玻璃隔断）。'
      : '长桌、八把办公椅、展示屏及四面围墙（含门洞与地板）。'
    $('phLaptopsRow').hidden=c8
    $('phMeetingTemplate').hidden=!c8
  }
  async function loadModel(key,progress) {
    if (key==='meeting') {
      syncMeetingPanel()
      const cutaway=$('phMeetingCutaway').checked
      if (meetingKind==='c8') {
        const source=await roomModel(meetingC8Glb,progress)
        const model=prepareMeetingC8(source,{cutaway})
        Object.assign(model.userData,{
          printTitle:'C8 四楼 · 会议室',printSlug:'c8-meeting',printPrivate:false,
          printNote:'由 C8 四楼会议室拆出的独立模板，保留四面墙体与门窗，去掉吊顶便于打印与查看室内。如玻璃隔断偏薄，可勾选下方加厚并封闭网格。',
        })
        return model
      }
      const laptops=$('phLaptops').checked
      const {createMeetingModel}=await import('./print-campus.js')
      const model=await createMeetingModel(laptops,cutaway)
      Object.assign(model.userData,{
        printTitle:'C7 · 八人会议室',printSlug:`c7-meeting${laptops?'-laptops':''}`,
        printNote:'取自 C7 共享学习区，已补齐四面围墙、门洞与地板，不含屋顶。切片时检查椅背、扶手和门洞上方的支撑。',
      })
      return model
    }
    if (key==='dorm') return dorm.build(url=>roomModel(url,progress))
    if (key==='desk') {
      const custom=deskMode==='custom'
      const design=custom ? await savedDesk(tasks) : null
      const kind=design?.kind ?? deskLayout
      const model=await buildDeskModel(kind,design,progress)
      Object.assign(model.userData,{
        printTitle:`${kind==='row3'?'三联排':'单工位'} · ${custom?'定制':'白模'}`,
        printSlug:`desk-${custom?'custom':'blank'}-${kind}`, printPrivate:custom,
        printNote:'请按打印盘大小留出边距。缩小后检查椅臂、椅轮和显示器支架是否完整。',
        summary:design ? `已载入本机方案，含 ${design.items.filter(i=>!i.seat || kind==='row3').length} 件桌面物品。` : '未找到已保存的方案，当前展示标准工位。',
      })
      return model
    }
    const parts=single ? [single] : [...selected]
    const allZones=Object.keys(zones)
    const full=layout==='relative' && !single && allZones.every(id=>selected.has(id))
    if (!parts.length) throw Error('请选择至少一个区域或单栋建筑。')
    const basePlate=$('phBasePlate').checked
    const {createCampusModel}=await import('./print-campus.js')
    const model=await createCampusModel({parts,layout,basePlate})
    const links=[]
    if (layout==='relative' && parts.includes('zone-c')) {
      if (parts.includes('zone-d')) links.push('C–D 跨区天桥')
      if (parts.includes('mall')) links.push('C–大悦城跨区天桥')
    }
    const linkNote=full ? '已连接全部天桥主线与支线，切片后请检查桥下支撑。'
      : layout==='compact' ? '紧凑排布不含跨区天桥，边界处已平切收口。'
      : links.length ? `已包含${links.join('、')}，其余跨区桥段已在直线处平切收口。`
      : '跨区天桥已在直线处平切收口，切片后请检查桥下支撑。'
    Object.assign(model.userData,{
      printTitle:full?'学院全景 · 四大区域':parts.map(id=>zones[id] || id.toUpperCase()).join(' + '),
      printSlug:`campus-${full?'all':parts.join('-')}${basePlate?'-ground':''}`,
      printNote:(basePlate?'地面、道路与建筑一体打印。':'无地面，独立建筑可分开取下。')+linkNote,
    })
    return model
  }
  async function rebuild(keepView=false) {
    const token=++revision, key=level
    preview?.clear()
    if (current) disposeModel(current.key,current.model)
    current=null
    invalidate()
    $('phStageMeta').textContent=''
    $('phStageTitle').textContent=levels[key]+'模型'
    $('phNote').textContent=''
    $('phTransferNote').textContent=''
    status.textContent=`正在载入${levels[key]}模型…`
    let model
    try {
      model=await loadModel(key,event=>{
        if (token!==revision || disposed || !event.total) return
        status.textContent=`正在载入${levels[key]}模型 · ${Math.round(event.loaded/event.total*100)}%`
      })
      if (disposed || token!==revision) return disposeModel(key,model)
      const info=inspectModel(model), meta=model.userData
      preview?.show(model,info,key,blank,keepView)
      current={key,model,info}
      $('phStageTitle').textContent=meta.printTitle
      $('phStageMeta').textContent=`${info.triangles.toLocaleString('zh-CN')} 三角面`
      $('phNote').textContent=meta.printNote
      if (key==='desk') $('phDeskSummary').textContent=meta.summary
      $('phBambu').hidden=!!meta.printPrivate && !loopback
      $('phTransferNote').textContent=$('phBambu').hidden ? '个性化模型请下载后在本机导入。' :
        `点击后在${loopback?'本机':'本站'}临时保留 3MF 两分钟，需安装桌面版。`
      status.textContent=preview ? '' : '浏览器无法预览，仍可下载模型。'
      measure()
    } catch (error) {
      if (disposed || token!==revision) return
      preview?.clear()
      disposeModel(key,model)
      current=null
      status.textContent=error.message || '模型载入失败，请重试。'
      measure()
    }
  }
  async function output(format) {
    if (!current || !size.validity.valid || exporting) return
    const {model,key}=current, mm=size.valueAsNumber
    const controller=new AbortController(), {signal}=controller
    exporting=controller
    measure()
    launch.hidden=true
    result.textContent='正在生成打印文件…'
    let prepared
    try {
      await new Promise(resolve=>requestAnimationFrame(resolve))
      if (signal.aborted) return
      if (key==='campus') {
        const {prepareCampusPrint}=await import('./print-campus.js')
        if (signal.aborted) return
        prepared=await prepareCampusPrint(model,mm)
      }
      if (signal.aborted) return
      let data=printTriangles(prepared || model,mm,format!=='stl' && !blank)
      if (key!=='campus' && $('phRepair').checked) {
        result.textContent='正在加厚并封闭网格…'
        data=await processGeometry({...data,mm},signal,true)
      }
      if (signal.aborted) return
      const blob=format==='stl' ? binaryStl(data.points) : await processGeometry(data,signal)
      if (signal.aborted) return
      $('phDims').value=data.dims.map(d=>d.toFixed(1)).join(' × ')+' mm'
      if (format==='bambu') {
        if (model.userData.printPrivate && !loopback) throw Error('请在本机导入个性化模型。')
        const response=await fetch('/api/print-transfer',{method:'POST',body:blob,signal})
        if (!response.ok) throw Error('临时导入不可用，请下载 3MF 后拖入 Bambu Studio。')
        const {url}=await response.json()
        if (signal.aborted) return
        if (!/^\/api\/print-transfer\/[a-f0-9-]+\.3mf$/.test(url)) throw Error('模型链接不可用')
        launch.href='bambustudio://open?file='+encodeURIComponent(location.origin+url)
        launch.hidden=false
        result.textContent='请允许浏览器打开 Bambu Studio。没有响应时可再次打开，或手动下载。'
        launch.click()
      } else {
        const link=document.createElement('a')
        link.href=URL.createObjectURL(blob)
        link.download=`OpenZGCA-${model.userData.printSlug}-${mm}mm.${format}`
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),30000)
        result.textContent=format==='stl' ? 'STL 仅含几何，打印前请按毫米核对尺寸。' : '3MF 已生成，请在切片软件中检查分色和支撑。'
      }
    } catch (error) {
      if (!signal.aborted) result.textContent=`导出失败：${error.message}`
    } finally {
      if (prepared && prepared!==model) disposeModel(key,prepared)
      if (exporting===controller) { exporting=null; measure() }
    }
  }
  function setLevel(key) {
    level=key
    $('phRepairOptions').hidden=level==='campus'
    all('[data-ph-level]').forEach(b=>{
      const active=b.dataset.phLevel===level
      b.classList.toggle('active',active)
      b.setAttribute('aria-selected',String(active))
    })
    all('[data-ph-panel]').forEach(p=>{p.hidden=p.dataset.phPanel!==level})
    const slug=level==='campus' ? single || (selected.size===1 ? [...selected][0] : '')
      : level==='meeting' && meetingKind==='c8' ? 'meeting-c8' : level
    history.replaceState(null,'',location.pathname+location.search+'#print-hub'+(slug?'/'+slug:''))
    rebuild()
  }
  function segment(name,action) {
    const buttons=all(`[data-${name}]`)
    buttons.forEach(button=>{
      button.setAttribute('aria-pressed',String(button.classList.contains('active')))
      button.onclick=()=>{
        buttons.forEach(b=>{
          b.classList.toggle('active',b===button)
          b.setAttribute('aria-pressed',String(b===button))
        })
        action(button.getAttribute('data-'+name))
      }
    })
  }
  all('[data-ph-level]').forEach(b=>{b.onclick=()=>setLevel(b.dataset.phLevel)})
  all('[data-campus-part]').forEach(b=>{b.onchange=()=>{
    single=''
    if (b.checked) selected.add(b.dataset.campusPart)
    else selected.delete(b.dataset.campusPart)
    setLevel('campus')
  }})
  if (single) selected.clear()
  $('phCampusAll').onclick=()=>{
    single=''
    layout='relative'
    for (const id of Object.keys(zones)) selected.add(id)
    all('[data-campus-part]').forEach(b=>{b.checked=true})
    all('[data-campus-layout]').forEach(b=>{
      const active=b.dataset.campusLayout==='relative'
      b.classList.toggle('active',active)
      b.setAttribute('aria-pressed',String(active))
    })
    $('phBasePlate').checked=true
    setLevel('campus')
  }
  $('phSingleOpen').onclick=()=>{
    single=$('phSingleSelect').value
    selected.clear()
    all('[data-campus-part]').forEach(b=>{b.checked=false})
    setLevel('campus')
  }
  segment('color',value=>{
    blank=value==='white'
    preview?.finish(blank)
    $('phColorNote').textContent=blank ? '白色耗材打印后，可自行手工上色。' : '使用原模型配色，实际成色取决于耗材。'
    invalidate()
  })
  segment('campus-layout',value=>{layout=value; rebuild()})
  segment('meeting-kind',value=>{
    meetingKind=value
    syncMeetingPanel()
    const slug=meetingKind==='c8' ? 'meeting-c8' : 'meeting'
    history.replaceState(null,'',location.pathname+location.search+'#print-hub/'+slug)
    rebuild()
  })
  segment('desk-mode',value=>{
    deskMode=value
    $('phDeskBlankOpts').hidden=value!=='blank'
    $('phDeskCustomOpts').hidden=value!=='custom'
    rebuild()
  })
  segment('desk-layout',value=>{deskLayout=value; rebuild()})
  $('phBasePlate').onchange=()=>rebuild()
  $('phLaptops').onchange=()=>rebuild(true)
  $('phMeetingCutaway').onchange=()=>rebuild(true)
  $('phRepair').onchange=invalidate
  $('phOpenDesk').onclick=()=>openDesk?.()
  $('phRefreshDesk').onclick=()=>rebuild()
  $('phReset').onclick=()=>preview?.reset()
  $('phClose').onclick=()=>closeFeaturePage()
  $('phExport').onclick=()=>output('stl')
  $('ph3mf').onclick=()=>output('3mf')
  $('phBambu').onclick=()=>output('bambu')
  size.oninput=invalidate
  all('[data-size]').forEach(b=>{b.onclick=()=>{size.value=b.dataset.size; invalidate()}})
  root.addEventListener('featurepage-dispose',()=>{
    disposed=true
    exporting?.abort()
    preview?.dispose()
    dorm.dispose()
    if (current) disposeModel(current.key,current.model)
  },{once:true})
  syncMeetingPanel()
  setLevel(level)
}
