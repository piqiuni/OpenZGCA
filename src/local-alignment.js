import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createIcons, X, Copy, Download, Plus, Minus, LocateFixed, Maximize, Trash2, FileUp, Box, Map as MapIcon, Move, Hand } from 'lucide'
import { apiUrl } from './api.js'
import { parseContribution, dispose } from './view/explorer.js'
import outdoorMap from './outdoor.webp'
import './local-alignment.css'

const round = n => Math.round(n*1000)/1000
const fields = [
  ['x','X · 东向 (m)',-550,550,.01],['z','Z · 南向 (m)',-330,310,.01],
  ['y','相对高度 (m)',-500,500,.01],['yaw','朝向 (°)',-180,180,1],['scale','缩放',.001,1000,.01],
]
function contains(polygon,[x,z]) {
  let inside = false
  for (const [i,[a,b]] of polygon.entries()) {
    const [c,d] = polygon.at(i-1)
    if ((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) inside=!inside
  }
  return inside
}

function download(name,blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

export async function openLocalAlignment(dialog,context={}) {
  if (dialog.open) return
  const spaces = context.spaces || (await (await fetch(apiUrl('/api/spaces'))).json()).spaces
  if (dialog.open) return
  const index = new Map(spaces.map(s=>[s.id,s]))
  const floors = spaces.filter(s=>s.kind==='floor' && s.polygon?.length>=3)
  const initial = index.get(context.spaceId)
  const prior = location.hash==='#align' ? '' : location.hash
  const hash = value=>history.replaceState(null,'',location.pathname+location.search+value)
  dialog.innerHTML = `
    <div class="la-head"><button data-close aria-label="关闭本地对齐" title="关闭"><i data-lucide="x"></i></button>
      <h2 id="localAlignTitle">本地对齐</h2><small>文件仅在本机处理</small>
      <div class="filters"><button data-top><i data-lucide="map"></i>俯视</button><button data-3d><i data-lucide="box"></i>3D</button></div>
    </div>
    <div class="la-view">
      <div class="la-tools">
        <button data-move title="移动选中模型或点选位置"><i data-lucide="move"></i></button>
        <button data-pan title="平移或旋转视图"><i data-lucide="hand"></i></button>
        <button data-fit title="查看空间全景"><i data-lucide="maximize"></i></button>
        <button data-focus title="聚焦选中模型"><i data-lucide="locate-fixed"></i></button>
        <button data-in title="放大"><i data-lucide="plus"></i></button>
        <button data-out title="缩小"><i data-lucide="minus"></i></button>
      </div>
      <output class="la-point"></output>
    </div>
    <div class="la-side">
      <div class="la-scroll">
        <label>参考空间<select data-floor><option value="">校园室外</option></select></label>
        <small class="la-ref"></small>
        <div class="la-add">
          <button class="secondary" data-import><i data-lucide="file-up"></i>导入 GLB</button>
          <input type="file" multiple hidden accept=".glb">
          <select data-kit aria-label="添加工位模板"><option value="">添加模板</option><option value="single">单工位</option><option value="row3">三联排</option></select>
        </div>
        <div class="la-layers"></div>
        <div class="la-values">${fields.map(([key,label,min,max,step])=>`<label>${label}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}"></label>`).join('')}
        <button data-reset class="secondary">恢复初始位置</button></div>
        <label class="la-angle">朝向<input type="range" min="-180" max="180" step="1" aria-label="调整朝向"></label>
        <div class="la-feedback" role="status"></div>
      </div>
      <div class="la-actions">
        <button data-copy class="primary"><i data-lucide="copy"></i>复制坐标</button>
        <button data-coords class="secondary"><i data-lucide="download"></i>坐标 JSON</button>
        <button data-merge class="secondary"><i data-lucide="download"></i>合并 GLB</button>
        <button data-apply class="primary" title="仅带回楼层、水平坐标和朝向" hidden>带回位置</button>
      </div>
    </div>`
  const find = s=>dialog.querySelector(s)
  const button = key=>find(`[data-${key}]`)
  const floor = button('floor'), view = find('.la-view'), feedback = find('.la-feedback')
  const icons = {X,Copy,Download,Plus,Minus,LocateFixed,Maximize,Trash2,FileUp,Box,Map:MapIcon,Move,Hand}
  createIcons({root:dialog,icons})
  for (const s of floors) floor.add(new Option(`${index.get(s.parentId)?.name || s.parentId} · ${s.name}`,s.id))
  floor.value = floors.find(s=>s.id===context.spaceId)?.id || ''
  button('apply').hidden = !context.onApply
  const scene = new T.Scene(), base = new T.Group(), models = new T.Group()
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,4000)
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const canvas = renderer.domElement
  view.prepend(canvas)
  const controls = new OrbitControls(camera,canvas)
  controls.maxPolarAngle = Math.PI*.47
  controls.minZoom = .1
  controls.maxZoom = 600
  controls.mouseButtons.MIDDLE = T.MOUSE.PAN
  controls.screenSpacePanning = false
  const sun = new T.DirectionalLight(0xfff8f0,2)
  sun.position.set(-6,9,4)
  scene.add(base,models,sun,new T.HemisphereLight(0xffffff,0xcddade,1.85))
  let closed=false, top=true, move=true, active, scope, span, pending=false
  const entries = []
  const draw = ()=>{ if (!closed) renderer.render(scene,camera) }
  const map = new T.TextureLoader().load(outdoorMap,draw)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy())
  const ground = new T.Mesh(new T.PlaneGeometry(1100,640),new T.MeshBasicMaterial({map,alphaTest:.1}))
  ground.rotation.x=-Math.PI/2
  ground.position.set(0,-.14,-10)
  scene.add(ground)
  const ring = new T.Mesh(new T.RingGeometry(.77,1,48),new T.MeshBasicMaterial({color:0xe85a24,depthTest:false}))
  ring.renderOrder=100
  ring.rotation.x=-Math.PI/2
  scene.add(ring)
  const outline = new T.Box3Helper(new T.Box3(),0x058274)
  scene.add(outline)
  function resize() {
    const w=view.clientWidth,h=view.clientHeight
    if (!w || !h || !span) return
    renderer.setSize(w,h,false)
    const unit=span/Math.min(w,h)/2
    Object.assign(camera,{left:-w*unit,right:w*unit,top:h*unit,bottom:-h*unit})
    camera.updateProjectionMatrix()
    redraw()
  }
  function redraw() {
    ring.scale.setScalar(Math.max(.035,9*(camera.top-camera.bottom)/Math.max(view.clientHeight,1)/camera.zoom))
    draw()
  }
  controls.addEventListener('change',redraw)
  const observer = new ResizeObserver(resize)
  observer.observe(view)
  function cameraMode(isTop) {
    top=isTop
    controls.enableRotate=!top
    controls.mouseButtons.LEFT=top ? T.MOUSE.PAN : T.MOUSE.ROTATE
    controls.touches.ONE=top ? T.TOUCH.PAN : T.TOUCH.ROTATE
    camera.position.copy(controls.target).add(top ? new T.Vector3(0,1200,.001) : new T.Vector3(580,880,780))
    controls.update()
    button('top').classList.toggle('selected',top)
    button('3d').classList.toggle('selected',!top)
    redraw()
  }
  function focus(x,z,size) {
    span=size
    camera.zoom=1
    camera.position.sub(controls.target)
    controls.target.set(x,0,z)
    camera.position.add(controls.target)
    controls.update()
    resize()
  }
  function fit() {
    const space = scope || initial
    if (!space?.polygon?.length) return focus(0,-10,740)
    const box = new T.Box2().setFromPoints(space.polygon.map(p=>new T.Vector2(...p)))
    const center = box.getCenter(new T.Vector2())
    focus(center.x,center.y,Math.max(8,box.getSize(new T.Vector2()).length()*1.16))
  }
  function showSpace() {
    scope=index.get(floor.value)
    ground.visible=!scope
    for (const child of [...base.children]) dispose(child)
    for (const s of spaces) {
      if (!s.polygon?.length || (s!==scope && (s.kind!=='building' || s.id===scope?.parentId))) continue
      const here = s===scope
      const shape = new T.Shape(s.polygon.map(([x,z])=>new T.Vector2(x,-z)))
      const geo = new T.ExtrudeGeometry(shape,{depth:here ? .08 : (s.storeys||3)*3.5,bevelEnabled:false}).rotateX(-Math.PI/2)
      const block = new T.Mesh(geo,new T.MeshStandardMaterial({color:here?0xe3f4ee:0xc6d4d9,transparent:!here,opacity:here?1:.55,depthWrite:here}))
      block.position.y=here?-.09:-.1
      block.add(new T.LineSegments(new T.EdgesGeometry(geo),new T.LineBasicMaterial({color:here?0x007b68:0x87a0a7})))
      base.add(block)
    }
    if (scope) {
      const grid = new T.GridHelper(160,160,0x719894,0xa2c9c2)
      const [x,z]=scope.center || scope.polygon[0]
      grid.position.set(Math.round(x),-.004,Math.round(z))
      grid.material.opacity=.45
      grid.material.transparent=true
      base.add(grid)
    }
    find('.la-ref').textContent=scope?'楼层参考轮廓 · 网格 1 m · 高度相对本层地面':'校园局部坐标 · 米制 · 建筑轮廓为示意'
    fit()
  }
  function locationOf(entry) {
    const {x,y,z,yaw,scale}=entry.pose
    return {spaceId:floor.value,point:[x,z],yaw,height:y,scale}
  }
  const valid = entry=>!scope || contains(scope.polygon,locationOf(entry).point)
  function sync(editing) {
    const {x,y,z,yaw,scale}=active.pose
    if (active.group) {
      active.group.position.set(x,y,z)
      active.group.rotation.y=T.MathUtils.degToRad(yaw)
      active.group.scale.setScalar(scale)
      outline.box.setFromObject(active.group)
    }
    outline.visible=Boolean(active.group)
    ring.position.set(x,y+.02,z)
    for (const [key] of fields) {
      const input=find(`[name=${key}]`)
      if (input!==editing) input.value=active.pose[key]
    }
    find('[type=range]').value=yaw
    find('.la-point').textContent=`X ${x}   Z ${z}   ·   ${yaw}°`
    feedback.textContent=valid(active)?'':'原点超出楼层轮廓，请调整位置'
    button('copy').disabled=!valid(active)
    button('apply').disabled=!valid(active) || !scope
    button('coords').disabled=(entries.length?entries:[cursor]).some(entry=>!valid(entry))
    button('merge').disabled=!entries.length || pending || button('coords').disabled
    redraw()
  }
  function choose(entry) {
    active=entry
    const list=find('.la-layers')
    list.replaceChildren()
    for (const item of entries) {
      const row=document.createElement('div')
      row.innerHTML='<button></button><button title="移除片段"><i data-lucide="trash-2"></i></button>'
      row.firstChild.textContent=item.name
      row.firstChild.setAttribute('aria-pressed',String(item===entry))
      row.firstChild.onclick=()=>{ choose(item); focusActive() }
      row.lastChild.onclick=()=>{
        entries.splice(entries.indexOf(item),1)
        dispose(item.group)
        choose(item===active ? entries.at(-1) || cursor : active)
      }
      list.append(row)
    }
    createIcons({root:list,icons:{Trash2}})
    sync()
  }
  function focusActive() {
    const size=active.group ? outline.box.getSize(new T.Vector3()).length()*1.8 : 12
    focus(active.pose.x,active.pose.z,Math.max(4,size))
  }
  const cursor = {}
  function resetCursor(point,yaw=0) {
    const [x,z]=point || scope?.center || [controls.target.x,controls.target.z]
    cursor.start={x:round(x),z:round(z),y:0,yaw:yaw||0,scale:1}
    cursor.pose={...cursor.start}
    choose(cursor)
  }
  floor.onchange=()=>{
    showSpace()
    if (!entries.length) resetCursor()
    else sync()
  }
  function setTool(moving) {
    move=moving
    button('move').setAttribute('aria-pressed',String(move))
    button('pan').setAttribute('aria-pressed',String(!move))
    canvas.style.cursor=move?'crosshair':'grab'
  }
  button('move').onclick=()=>setTool(true)
  button('pan').onclick=()=>setTool(false)
  button('top').onclick=()=>cameraMode(true)
  button('3d').onclick=()=>cameraMode(false)
  button('focus').onclick=focusActive
  button('fit').onclick=fit
  for (const [key,factor] of [['in',1.4],['out',1/1.4]]) button(key).onclick=()=>{
    camera.zoom=T.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
    camera.updateProjectionMatrix()
    redraw()
  }
  const ray = new T.Raycaster()
  const plane = new T.Plane(new T.Vector3(0,1,0),0)
  function intersect(e) {
    const r=canvas.getBoundingClientRect()
    ray.setFromCamera(new T.Vector2((e.clientX-r.left)/r.width*2-1,1-2*(e.clientY-r.top)/r.height),camera)
    plane.constant=-active.pose.y
    return ray.ray.intersectPlane(plane,new T.Vector3())
  }
  let drag
  canvas.addEventListener('pointerdown',e=>{
    if (!move || e.button!==0 || !e.isPrimary || e.shiftKey || pending) return
    intersect(e)
    const hit=ray.intersectObjects(models.children,true)[0]
    e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    if (hit) {
      let obj=hit.object
      while (obj.parent!==models) obj=obj.parent
      choose(entries.find(item=>item.group===obj))
    }
    const p=intersect(e)
    if (!p) return
    drag={id:e.pointerId,dx:hit?active.pose.x-p.x:0,dz:hit?active.pose.z-p.z:0}
    translate(e)
  },true)
  function translate(e) {
    if (drag?.id!==e.pointerId) return
    const p=intersect(e)
    if (!p) return
    active.pose.x=round(T.MathUtils.clamp(p.x+drag.dx,-550,550))
    active.pose.z=round(T.MathUtils.clamp(p.z+drag.dz,-330,310))
    sync()
  }
  canvas.onpointermove=translate
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{ if (drag?.id===e.pointerId) drag=null }
  for (const [key,,min,max] of fields) {
    const input=find(`[name=${key}]`)
    input.oninput=()=>{
      const v=input.valueAsNumber
      if (v>=min && v<=max) { active.pose[key]=round(v); sync(input) }
    }
    input.onchange=()=>sync()
    input.onblur=()=>sync()
  }
  find('[type=range]').oninput=e=>{ active.pose.yaw=e.target.valueAsNumber; sync() }
  button('reset').onclick=()=>{ active.pose={...active.start}; sync(); focusActive() }
  async function process(action) {
    if (pending) return
    pending=true
    find('.la-side').inert=true
    feedback.textContent='正在处理…'
    let error
    try { await action() }
    catch (e) { error=e.message }
    finally {
      pending=false
      if (!closed) {
        find('.la-side').inert=false
        sync()
        if (error) feedback.textContent=error
      }
    }
  }
  let fragmentId=0
  async function add(file) {
    if (file.size>128*1024**2) throw Error('单个 GLB 最大 128 MiB')
    const bytes=await file.arrayBuffer()
    if (new DataView(bytes).getUint32(0,true)!==0x46546c67) throw Error('请选择有效的 GLB 文件')
    const group=await parseContribution(bytes)
    if (closed) return dispose(group)
    const start={...active.pose}
    if (entries.length) {
      start.x=round(start.x+outline.box.getSize(new T.Vector3()).x+.2)
      start.scale=1
    }
    group.name=`Fragment_${++fragmentId}`
    models.add(group)
    const entry={group,name:file.name,start,pose:{...start}}
    entries.push(entry)
    choose(entry)
    focusActive()
    setTool(true)
  }
  const files=find('[type=file]')
  button('import').onclick=()=>files.click()
  files.onchange=()=>process(async()=>{
    const chosen=[...files.files]
    files.value=''
    for (const file of chosen) await add(file)
  })
  button('kit').onchange=e=>process(async()=>{
    const key=e.target.value
    e.target.value=''
    if (!key) return
    const res=await fetch(`/templates/desk-${key}.glb`)
    if (!res.ok) throw Error('模板暂时不可用')
    await add(new File([await res.blob()],`desk-${key}.glb`))
  })
  button('apply').onclick=()=>{ context.onApply(locationOf(active)); dialog.close() }
  button('copy').onclick=async()=>{
    const text=JSON.stringify(locationOf(active))
    try { await navigator.clipboard.writeText(text); feedback.textContent='已复制所选原点坐标和变换' }
    catch { feedback.textContent=text }
  }
  button('coords').onclick=()=>{
    const fragments=(entries.length?entries:[cursor]).map(item=>({file:item.name,...locationOf(item)}))
    download('alignment.json',new Blob([JSON.stringify({units:'m',up:'Y',fragments},null,2)],{type:'application/json'}))
  }
  button('merge').onclick=()=>process(async()=>{
    const {GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js')
    const data=await new GLTFExporter().parseAsync(models,{binary:true})
    if (!closed) download('aligned.glb',new Blob([data],{type:'model/gltf-binary'}))
  })
  button('close').onclick=()=>dialog.close()
  dialog.onclose=()=>{
    closed=true
    observer.disconnect()
    controls.dispose()
    dispose(scene)
    renderer.dispose()
    renderer.forceContextLoss()
    dialog.replaceChildren()
    if (location.hash==='#align') hash(prior)
  }
  dialog.showModal()
  hash('#align')
  showSpace()
  resetCursor(context.point,context.yaw)
  cameraMode(true)
  setTool(true)
}
