import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { floorSurface, meetingFit } from './registration.js'
import { wrapYaw, transformPoint } from './floor-layout.js'
import { createIcons, X, Copy, Download, Plus, Minus, LocateFixed, Maximize, Trash2, FileUp, Box, Map as MapIcon, Move, Hand, Undo2, Redo2 } from 'lucide'
import { apiUrl } from './api.js'
import { parseContribution, loadLayout, dispose } from './view/explorer.js'
import { setupFloorEditor } from './floor-editor.js'
import outdoorMap from './outdoor.webp'
import './local-alignment.css'

const round = n => Math.round(n*1000)/1000
const fields = [
  ['x','X (m)',-1100,1500,.01],['z','Z (m)',-700,800,.01],
  ['y','Y · 相对高度 (m)',-500,500,.01],
  ['pitch','旋转 X (°)',-180,180,.1],['yaw','朝向 Y (°)',-180,180,.1],['roll','旋转 Z (°)',-180,180,.1],
  ['scale','缩放',.001,1000,.01],
]
const fieldBounds = Object.fromEntries(fields.map(([key,,min,max])=>[key,{min,max}]))
const clampField = (key,value)=>Math.min(fieldBounds[key].max,Math.max(fieldBounds[key].min,value))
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
  const loadCatalogue=async()=>{
    if (context.spaces) return context
    const response=await fetch(apiUrl('/api/spaces'))
    if (!response.ok) {
      const failure=await response.json().catch(()=>null)
      throw Error(failure?.error || `空间服务异常 (${response.status})`)
    }
    const data=await response.json().catch(()=>null)
    if (!data) throw Error('空间服务返回了无效数据')
    return data
  }
  const needsRows=Boolean(context.candidateId || context.readModel)
  const [catalogue,rows]=await Promise.all([loadCatalogue(),
    context.tasks && needsRows ? context.tasks.list() : Promise.resolve([])])
  const {spaces}=catalogue
  const draft=rows.find(t=>t.spaceId===context.spaceId && t.asset?.id===context.candidateId && t.modelUrl && t.status==='review' && t.scope==='interior')
  if (context.candidateId && !draft) throw Error('没有可用的审核模型')
  if (draft) Object.assign(context,{point:draft.asset.point,yaw:draft.asset.yaw,title:draft.title,
    readModel:()=>loadLayout(draft.modelUrl)})
  const single=Boolean(context.readModel)
  if (dialog.open) return
  const index = new Map(spaces.map(s=>[s.id,s]))
  const floors = spaces.filter(s=>s.kind==='floor' && s.polygon?.length>=3)
  const initial = index.get(context.spaceId)
  if (single && !initial?.polygon) throw Error('楼层轮廓不可用')
  const layout=Boolean(context.layout)
  dialog.classList.toggle('la-layout',layout)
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
        <button data-la-undo title="撤销" aria-label="撤销" disabled><i data-lucide="undo-2"></i></button>
        <button data-la-redo title="重做" aria-label="重做" disabled><i data-lucide="redo-2"></i></button>
        <button data-fit title="查看空间全景"><i data-lucide="maximize"></i></button>
        <button data-focus title="聚焦选中模型"><i data-lucide="locate-fixed"></i></button>
        <button data-in title="放大"><i data-lucide="plus"></i></button>
        <button data-out title="缩小"><i data-lucide="minus"></i></button>
      </div>
      <output class="la-point"></output>
    </div>
    <div class="la-side">
      <div class="la-scroll">
        <div class="la-purpose"><strong>对齐模型与场景位置</strong>
          <span>导入一个或多个 GLB，在楼层或校园底图上直接拖动、旋转和缩放，核对模型是否贴准。可导出位置 JSON，也可把多个模型合并成一个 GLB。文件只在本机浏览器处理。</span></div>
        <label>参考空间<select data-floor><option value="">校园室外</option></select></label>
        <small class="la-ref"></small>
        <div class="la-add">
          <button class="secondary" data-import><i data-lucide="file-up"></i>导入 GLB</button>
          <input type="file" multiple hidden accept=".glb">
          <select data-kit aria-label="添加工位模板"><option value="">添加模板</option><option value="single">单工位</option><option value="row3">三联排</option></select>
        </div>
        <div class="la-layers"></div>
        <div class="la-axis"><button data-axis aria-pressed="false">XYZ 平移</button><button data-turn aria-pressed="false">旋转</button><button data-ground>贴地</button></div>
        <div class="la-registration" hidden><button class="secondary" data-fit-door>按门洞试拼</button>
          <select data-fit-choice aria-label="门洞对齐候选" hidden></select><small></small></div>
        <details class="la-precise" open><summary>精确数值（可选）</summary>
          <div class="la-values">${fields.map(([key,label,min,max,step])=>`<label>${label}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}"></label>`).join('')}
          <button data-reset class="secondary">恢复初始位置</button></div>
        </details>
        <label class="la-angle">朝向<input type="range" min="-180" max="180" step="1" aria-label="调整朝向"></label>
        <div class="la-feedback" role="status"></div>
      </div>
      <div class="la-actions">
        <button data-copy class="primary"><i data-lucide="copy"></i>复制位置与变换</button>
        <button data-coords class="secondary"><i data-lucide="download"></i>位置 JSON</button>
        <button data-merge class="secondary"><i data-lucide="download"></i>合并为 GLB</button>
        <button data-apply class="primary" title="仅带回楼层、水平坐标和朝向" hidden>带回位置</button>
      </div>
    </div>`
  const find = s=>dialog.querySelector(s)
  const button = key=>find(`[data-${key}]`)
  const floor = button('floor'), view = find('.la-view'), feedback = find('.la-feedback')
  const icons = {X,Copy,Download,Plus,Minus,LocateFixed,Maximize,Trash2,FileUp,Box,Map:MapIcon,Move,Hand,Undo2,Redo2}
  createIcons({root:dialog,icons})
  for (const s of floors) floor.add(new Option(`${index.get(s.parentId)?.name || s.parentId} · ${s.name}`,s.id))
  floor.value = floors.find(s=>s.id===context.spaceId)?.id || ''
  button('apply').hidden = !context.onApply
  if (context.onApply) button('copy').className='secondary'
  const scene = new T.Scene(), base = new T.Group(), models = new T.Group()
  const camera = new T.OrthographicCamera(-1,1,1,-1,.01,4000)
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,(navigator.hardwareConcurrency || 8) <= 4 ? 1 : 1.5))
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
  let closed=false, top=true, move=true, active, scope, span, pending=false, editor,compare
  const entries = []
  let drawFrame=0, compareFrame=0
  function renderNow() {
    if (!closed) renderer.render(scene,camera)
  }
  function scheduleDraw() {
    if (closed || drawFrame) return
    drawFrame=requestAnimationFrame(()=>{
      drawFrame=0
      renderNow()
    })
  }
  function scheduleCompare() {
    if (closed || compareFrame || !compare) return
    compareFrame=requestAnimationFrame(()=>{
      compareFrame=0
      compare?.()
      scheduleDraw()
    })
  }
  const draw=scheduleDraw
  const ground = new T.Mesh(new T.PlaneGeometry(2600,1500),new T.MeshBasicMaterial({alphaTest:.1}))
  ground.rotation.x=-Math.PI/2
  ground.position.set(200,-.14,50)
  scene.add(ground)
  const ring = new T.Mesh(new T.RingGeometry(.77,1,48),new T.MeshBasicMaterial({color:0xe85a24,depthTest:false}))
  ring.renderOrder=100
  ring.rotation.x=-Math.PI/2
  ring.visible=!layout
  scene.add(ring)
  const outline = new T.Box3Helper(new T.Box3(),0x058274)
  scene.add(outline)
  const gizmo=new TransformControls(camera,canvas)
  const helper=gizmo.getHelper()
  scene.add(helper)
  gizmo.setSize(.72)
  let axisMode
  function setAxis(mode) {
    axisMode=mode
    gizmo.detach()
    gizmo.axis=null
    button('axis').setAttribute('aria-pressed',String(mode==='translate'))
    button('turn').setAttribute('aria-pressed',String(mode==='rotate'))
    if (mode && active.group) {
      setTool(true)
      if (mode==='translate' && top) cameraMode(false)
      gizmo.setMode(mode)
      gizmo.showX=gizmo.showY=gizmo.showZ=true
      gizmo.attach(active.group)
    }
    redraw()
  }
  button('axis').onclick=()=>setAxis(axisMode==='translate'?null:'translate')
  button('turn').onclick=()=>setAxis(axisMode==='rotate'?null:'rotate')
  gizmo.addEventListener('dragging-changed',e=>{
    controls.enabled=!e.value
    if (!e.value) {
      editor?.commit()
      commitAlignHistory()
    }
  })
  gizmo.addEventListener('change',draw)
  gizmo.addEventListener('objectChange',()=>{
    const g=active.group
    if (axisMode==='rotate') {
      const euler=new T.Euler().setFromQuaternion(g.quaternion,'XYZ')
      active.pose.pitch=round(clampField('pitch',wrapYaw(T.MathUtils.radToDeg(euler.x))))
      active.pose.yaw=round(clampField('yaw',wrapYaw(T.MathUtils.radToDeg(euler.y))))
      active.pose.roll=round(clampField('roll',wrapYaw(T.MathUtils.radToDeg(euler.z))))
    } else for(const k of ['x','y','z']) active.pose[k]=round(clampField(k,g.position[k]))
    sync()
  })
  canvas.addEventListener('pointerleave',()=>{
    if (axisMode && !gizmo.dragging) {
      gizmo.axis=null
      draw()
    }
  })
  button('ground').onclick=()=>{
    if (active.group && ((active.pose.pitch || 0) !== 0 || (active.pose.roll || 0) !== 0)) {
      active.group.rotation.set(
        T.MathUtils.degToRad(active.pose.pitch || 0),
        T.MathUtils.degToRad(active.pose.yaw || 0),
        T.MathUtils.degToRad(active.pose.roll || 0),
        'XYZ',
      )
      active.group.scale.setScalar(active.pose.scale)
      active.group.updateMatrixWorld(true)
      const box=new T.Box3().setFromObject(active.group)
      if (Number.isFinite(box.min.y)) active.pose.y=round(clampField('y',active.pose.y - box.min.y))
    } else {
      active.pose.y=round(clampField('y',-active.surface*active.pose.scale))
    }
    sync()
    editor?.commit()
    commitAlignHistory()
  }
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
    editor?.redraw()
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
    const size=box.getSize(new T.Vector2())
    const span=layout && top ? Math.max(size.x*view.clientHeight/view.clientWidth,size.y)*
      Math.min(1,view.clientWidth/view.clientHeight)*1.32 : size.length()*1.16
    focus(center.x,center.y,Math.max(8,span))
  }
  function showSpace() {
    scope=index.get(floor.value)
    ground.visible=!scope
    if (!scope && !ground.material.map) {
      ground.material.map=new T.TextureLoader().load(outdoorMap,draw)
      ground.material.map.colorSpace=T.SRGBColorSpace
    }
    for (const child of [...base.children]) dispose(child)
    for (const s of spaces) {
      if (!s.polygon?.length || (s!==scope && (single || layout || s.kind!=='building' || s.id===scope?.parentId))) continue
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
      grid.material.opacity=layout || single ? .16 : .45
      grid.material.transparent=true
      base.add(grid)
    }
    find('.la-ref').textContent=scope?'楼层参考轮廓 · 网格 1 m · 高度相对本层地面':'校园局部坐标 · 米制 · 建筑轮廓为示意'
    fit()
  }
  function locationOf(entry) {
    const {x,y,z,pitch=0,yaw,roll=0,scale}=entry.pose
    return {spaceId:floor.value,point:[x,z],pitch,yaw,roll,height:y,scale}
  }
  const valid = entry=>!scope || contains(scope.polygon,locationOf(entry).point)
  function sync(editing) {
    const {x,y,z,pitch=0,yaw,roll=0,scale}=active.pose
    if (active.group) {
      active.group.position.set(x,y,z)
      active.group.rotation.set(
        T.MathUtils.degToRad(pitch),
        T.MathUtils.degToRad(yaw),
        T.MathUtils.degToRad(roll),
        'XYZ',
      )
      active.group.scale.setScalar(scale)
      if (!layout) outline.box.setFromObject(active.group)
    }
    outline.visible=Boolean(active.group) && !layout
    ring.position.set(x,y+.02,z)
    for (const [key] of fields) {
      const input=find(`[name=${key}]`)
      if (input!==editing) input.value=round(active.pose[key])
    }
    find('[type=range]').value=yaw
    find('.la-point').textContent=`X ${round(x)}   Z ${round(z)}   ·   ${round(yaw)}°`
    const placed=entries.length?entries:[cursor]
    const invalid=placed.find(entry=>!valid(entry))
    feedback.classList.remove('success')
    if (invalid) {
      const label=invalid===cursor?'当前原点':invalid===active?'当前图层':`图层「${invalid.name || '未命名模型'}」`
      feedback.textContent=`${label}超出楼层轮廓，请调整位置`
    } else feedback.textContent=''
    button('copy').disabled=!valid(active)
    button('apply').disabled=Boolean(invalid) || !scope || (single && (!active.group || pending || Math.abs(y)>30 || scale<.01 || scale>100))
    for (const key of ['axis','turn','ground']) button(key).disabled=!active.group
    button('coords').disabled=Boolean(invalid)
    button('merge').disabled=!entries.length || pending || button('coords').disabled
    editor?.sync()
    scheduleCompare()
    updateAlignHistory()
    redraw()
  }
  function choose(entry) {
    active=entry
    if (axisMode) setAxis(null)
    const list=find('.la-layers')
    list.replaceChildren()
    for (const item of entries) {
      const row=document.createElement('div')
      row.innerHTML='<button></button><button title="移除片段"><i data-lucide="trash-2"></i></button>'
      row.firstChild.textContent=item.name
      row.firstChild.setAttribute('aria-pressed',String(item===entry))
      row.firstChild.onclick=()=>{ choose(item); focusActive() }
      if (layout || single) row.lastChild.remove()
      else row.lastChild.onclick=()=>{
        entries.splice(entries.indexOf(item),1)
        dispose(item.group)
        choose(item===active ? entries.at(-1) || cursor : active)
        resetAlignHistory()
      }
      list.append(row)
    }
    createIcons({root:list,icons:{Trash2}})
    sync()
  }
  function focusActive() {
    const size=layout && active.frame
      ? Math.max(...active.frame.map(([x,z])=>Math.hypot(x,z)))*active.pose.scale*2*
        Math.max(1.25,1+160/Math.max(100,Math.min(view.clientWidth,view.clientHeight)-160))
      : active.group ? outline.box.getSize(new T.Vector3()).length()*1.8 : 12
    focus(active.pose.x,active.pose.z,Math.max(4,size))
  }
  const cursor = {}
  function resetCursor(point,yaw=0) {
    const [x,z]=point || scope?.center || [controls.target.x,controls.target.z]
    cursor.start={x:round(x),z:round(z),y:0,pitch:0,yaw:yaw||0,roll:0,scale:1}
    cursor.pose={...cursor.start}
    choose(cursor)
  }
  const alignPast=[], alignFuture=[]
  let alignPresent=null
  const captureAlignHistory=()=>({
    active,
    items:entries.map(entry=>({entry,pose:{...entry.pose}})),
  })
  const alignHistoryKey=state=>JSON.stringify({
    active:state.items.findIndex(item=>item.entry===state.active),
    items:state.items.map(({entry,pose})=>[entry.name,pose]),
  })
  function updateAlignHistory() {
    button('la-undo').disabled=layout || pending || !alignPast.length
    button('la-redo').disabled=layout || pending || !alignFuture.length
  }
  function resetAlignHistory() {
    alignPresent=captureAlignHistory()
    alignPast.length=alignFuture.length=0
    updateAlignHistory()
  }
  function commitAlignHistory() {
    if (!alignPresent) return resetAlignHistory()
    const next=captureAlignHistory()
    if (alignHistoryKey(next)===alignHistoryKey(alignPresent)) return
    alignPast.push(alignPresent)
    if (alignPast.length>50) alignPast.shift()
    alignPresent=next
    alignFuture.length=0
    updateAlignHistory()
  }
  function applyAlignHistory(state) {
    for (const {entry,pose} of state.items) {
      if (!entries.includes(entry)) continue
      entry.pose={...pose}
      if (entry.group) {
        entry.group.position.set(entry.pose.x,entry.pose.y,entry.pose.z)
        entry.group.rotation.set(
          T.MathUtils.degToRad(entry.pose.pitch || 0),
          T.MathUtils.degToRad(entry.pose.yaw || 0),
          T.MathUtils.degToRad(entry.pose.roll || 0),
          'XYZ',
        )
        entry.group.scale.setScalar(entry.pose.scale)
      }
    }
    const target=state.items.find(item=>item.entry===state.active)?.entry || cursor
    choose(target)
  }
  function undoAlign() {
    if (layout || pending || drag || editor?.rotating || !alignPast.length) return
    alignFuture.push(alignPresent)
    alignPresent=alignPast.pop()
    applyAlignHistory(alignPresent)
  }
  function redoAlign() {
    if (layout || pending || drag || editor?.rotating || !alignFuture.length) return
    alignPast.push(alignPresent)
    alignPresent=alignFuture.pop()
    applyAlignHistory(alignPresent)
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
    canvas.style.cursor=move?(layout?'move':'crosshair'):'grab'
  }
  button('move').onclick=()=>{setAxis(null);setTool(true)}
  button('pan').onclick=()=>{setAxis(null);setTool(false)}
  button('top').onclick=()=>cameraMode(true)
  button('3d').onclick=()=>cameraMode(false)
  button('la-undo').onclick=undoAlign
  button('la-redo').onclick=redoAlign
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
    plane.constant=top ? -active.pose.y : 0
    return ray.ray.intersectPlane(plane,new T.Vector3())
  }
  let drag
  const activePointers=new Set()
  function pointerPosition(e) {
    const r=canvas.getBoundingClientRect()
    return {x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height,button:e.button}
  }
  canvas.addEventListener('pointerdown',e=>{
    activePointers.add(e.pointerId)
    if (e.pointerType==='touch' && activePointers.size>1) {
      if (drag) {
        try { canvas.releasePointerCapture(drag.id) } catch {}
        drag=null
        editor?.endGesture()
        commitAlignHistory()
        if (!gizmo.dragging) controls.enabled=true
      }
      return
    }
    if (!move || e.button!==0 || !e.isPrimary || e.shiftKey || pending) return
    if (axisMode) {
      gizmo.pointerHover(pointerPosition(e))
      if (gizmo.axis) { controls.enabled=false;return }
      return
    }
    const point=intersect(e)
    if (!point) return
    const hit=ray.intersectObjects(models.children.filter(g=>g.visible),true).find(h=>single?h.point.y<=2.15:!layout || h.point.y<=h.object.userData.cut)
    if (editor?.pick(point,hit,e)) {
      if (e.pointerType!=='touch') e.stopImmediatePropagation()
      canvas.setPointerCapture(e.pointerId)
      const p=intersect(e)
      drag=p ? {id:e.pointerId,dx:active.pose.x-p.x,dz:active.pose.z-p.z} : null
      if (e.pointerType!=='touch') controls.enabled=false
      return
    }
    if (hit) {
      let obj=hit.object
      while (obj.parent!==models) obj=obj.parent
      choose(entries.find(item=>item.group===obj))
    } else return
    const p=intersect(e)
    if (!p) return
    drag={id:e.pointerId,dx:active.pose.x-p.x,dz:active.pose.z-p.z}
    if (e.pointerType!=='touch') e.stopImmediatePropagation()
    canvas.setPointerCapture(e.pointerId)
    if (e.pointerType!=='touch') controls.enabled=false
  },true)
  function translate(e) {
    if (editor?.rotating) return editor.rotate(intersect(e),e.pointerId)
    if (drag?.id!==e.pointerId) return
    const p=intersect(e)
    if (!p) return
    active.pose.x=round(clampField('x',p.x+drag.dx))
    active.pose.z=round(clampField('z',p.z+drag.dz))
    editor?.snap()
    sync()
  }
  canvas.addEventListener('pointermove',e=>{
    if (editor?.rotating || drag?.id===e.pointerId) {
      e.stopImmediatePropagation()
      translate(e)
    }
  },true)
  function endPointer(e) {
    activePointers.delete(e.pointerId)
    if (drag?.id!==e.pointerId) return
    drag=null
    editor?.endGesture()
    commitAlignHistory()
    controls.enabled=true
  }
  canvas.addEventListener('pointerup',endPointer,true)
  canvas.addEventListener('pointercancel',endPointer,true)
  canvas.addEventListener('lostpointercapture',e=>{
    activePointers.delete(e.pointerId)
    if (drag?.id===e.pointerId) {
      drag=null
      editor?.endGesture()
      commitAlignHistory()
      controls.enabled=true
    }
  })
  for (const [key] of fields) {
    const input=find(`[name=${key}]`)
    input.oninput=()=>{
      const v=input.valueAsNumber
      if (Number.isFinite(v)) {
        const bounded=clampField(key,v)
        if(key==='scale' && active.group && Math.abs(active.pose.y+active.surface*active.pose.scale)<.001)
          active.pose.y=round(clampField('y',-active.surface*bounded))
        active.pose[key]=round(bounded); sync(input)
      }
    }
    input.onchange=()=>{ sync(); editor?.commit(); commitAlignHistory() }
    input.onblur=()=>sync()
  }
  find('[type=range]').oninput=e=>{ active.pose.yaw=e.target.valueAsNumber; sync() }
  find('[type=range]').onchange=()=>{ editor?.commit(); commitAlignHistory() }
  button('reset').onclick=()=>{ active.pose={...active.start}; sync(); editor?.commit(); commitAlignHistory(); focusActive() }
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
    if (bytes.byteLength<4) throw Error('请选择有效的 GLB 文件')
    if (new DataView(bytes).getUint32(0,true)!==0x46546c67) throw Error('请选择有效的 GLB 文件')
    const group=await parseContribution(bytes)
    if (closed) return dispose(group)
    const start={...active.pose}
    if (entries.length) {
      start.x=round(clampField('x',start.x+outline.box.getSize(new T.Vector3()).x+.2))
      start.scale=1
    }
    start.z=round(clampField('z',start.z))
    group.name=`Fragment_${++fragmentId}`
    models.add(group)
    const surface=floorSurface(group)
    start.y=round(clampField('y',-surface*start.scale))
    const entry={group,name:file.name,start,surface,pose:{...start}}
    entries.push(entry)
    choose(entry)
    resetAlignHistory()
    focusActive()
    setTool(true)
  }
  const files=find('[type=file]')
  async function importFiles(chosen) {
    for (const file of chosen) {
      try { await add(file) }
      catch (error) { throw Error(`${file.name}：${error?.message || '导入失败'}`) }
    }
  }
  button('import').onclick=()=>files.click()
  files.onchange=()=>process(async()=>{
    const chosen=[...files.files]
    files.value=''
    await importFiles(chosen)
  })
  view.addEventListener('dragover',e=>{
    if (single || layout) return
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect='copy'
    view.classList.add('la-dragging')
  })
  view.addEventListener('dragleave',e=>{
    if (single || layout) return
    if (!view.contains(e.relatedTarget)) view.classList.remove('la-dragging')
  })
  view.addEventListener('drop',e=>{
    if (single || layout) return
    e.preventDefault()
    view.classList.remove('la-dragging')
    const chosen=[...e.dataTransfer.files].filter(file=>/\.glb$/i.test(file.name))
    if (!chosen.length) {
      feedback.textContent='请拖入 .glb 模型文件'
      return
    }
    process(()=>importFiles(chosen))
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
    try {
      await navigator.clipboard.writeText(text)
      feedback.classList.add('success')
      feedback.textContent='已复制所选原点坐标和变换'
    } catch {
      feedback.classList.remove('success')
      feedback.textContent=text
    }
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
  button('close').onclick=()=>{ if (!editor || editor.canClose()) dialog.close() }
  function onKey(e) {
    if (document.querySelector('dialog:modal')) return
    if (e.key==='Escape') {
      if (!editor || editor.canClose()) {
        e.preventDefault()
        dialog.close()
      }
      return
    }
    if (e.defaultPrevented) return
    if (e.target instanceof Element && e.target.matches('input,textarea,select,[contenteditable=true]')) return
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return
    const key=e.key.toLowerCase()
    if (key!=='z' && key!=='y') return
    e.preventDefault()
    const redo=key==='y' || e.shiftKey
    if (layout) find(`[data-${redo?'redo':'undo'}]`)?.click()
    else if (redo) redoAlign()
    else undoAlign()
  }
  dialog.onclose=()=>{
    document.removeEventListener('keydown',onKey)
    closed=true
    if (drawFrame) cancelAnimationFrame(drawFrame)
    if (compareFrame) cancelAnimationFrame(compareFrame)
    drawFrame=compareFrame=0
    compare=null
    helper.removeFromParent()
    gizmo.dispose()
    editor?.destroy()
    observer.disconnect()
    controls.dispose()
    dispose(scene)
    renderer.dispose()
    renderer.forceContextLoss()
    dialog.replaceChildren()
    if (location.hash==='#align') hash(prior)
    else if (/^#(align|calibrate)\//.test(location.hash)) hash('')
  }
  dialog.show()
  document.addEventListener('keydown',onKey)
  if (!layout && !single && !location.hash.startsWith('#align/')) hash('#align')
  showSpace()
  resetCursor(context.point,context.yaw)
  cameraMode(true)
  setTool(true)
  if (single) {
    floor.disabled=true
    find('.la-add').remove()
    find('.la-purpose').remove()
    find('h2').textContent=draft?'合并预览':'模型校准'
    find('.la-head small').textContent=scope.id.toUpperCase()
    for (const key of ['merge','coords','copy']) button(key).hidden=true
    const apply=button('apply')
    apply.hidden=false
    apply.textContent=draft?'复制候选坐标':'确认位置并送审'
    apply.onclick=async()=>{
      if (pending || apply.disabled) return
      if (draft) return button('copy').onclick()
      pending=true
      dialog.inert=true
      try {await context.confirm(locationOf(active));dialog.close()}
      catch(e) {feedback.textContent=e.message}
      finally {dialog.inert=false;pending=false}
    }
    renderer.localClippingEnabled=true
    const clip=[new T.Plane(new T.Vector3(0,-1,0),2.15)]
    const paint=(group,color)=>{
      const oldMaps=new Set()
      group.traverse(o=>{
        if (!o.isMesh) return
        for(const m of [o.material].flat()){
          m.clippingPlanes=clip
          if (color) {
            if (m.map) oldMaps.add(m.map)
            m.map=null
            m.color.lerp(new T.Color(color),.65)
            m.needsUpdate=true
          }
        }
      })
      for (const map of oldMaps) {
        if (map?.isTexture && !map.userData?.shared) map.dispose()
      }
    }
    let preview
    function showRetry(message) {
      if (!feedback.isConnected) return
      const retry=document.createElement('button')
      retry.type='button'
      retry.className='secondary'
      retry.textContent='重试'
      retry.onclick=loadSingle
      feedback.replaceChildren(document.createTextNode(message),retry)
    }
    async function loadSingle() {
      pending=true
      find('.la-side').inert=true
      feedback.classList.remove('success')
      feedback.textContent='正在加载模型…'
      if (preview) {
        dispose(preview)
        preview=null
      }
      compare=null
      try {
        const refs=rows.filter(t=>t.spaceId===scope.id && t.status==='done' && t.floorPlacement && t.modelUrl)
        const [raw,...locked]=await Promise.all([context.readModel(),...refs.map(t=>loadLayout(t.modelUrl))])
        const group=draft?raw:await parseContribution(raw)
        if (closed) {for (const g of [group,...locked]) dispose(g);return}
        const initRot = context.initialTransform?.rotation || [0, context.yaw ?? 0, 0]
        const initTrans = context.initialTransform?.translation
        const surface=floorSurface(group), scale=context.initialTransform?.scale ?? draft?.transform?.scale ?? 1
        const start={
          ...cursor.pose,
          scale,
          pitch: initRot[0] || 0,
          yaw: initRot[1] ?? cursor.pose.yaw,
          roll: initRot[2] || 0,
          y:clampField('y',(Array.isArray(initTrans) ? initTrans[1] : context.initialTransform?.lift) ?? round(-surface*scale)),
        }
        const entry={group,name:context.title,start,surface,pose:{...start}}
        const fits=[]
        for(const [i,g] of locked.entries()){
          const p=refs[i].floorPlacement, fit=meetingFit(group,g,p)
          if (fit) fits.push(fit)
          g.position.set(p.point[0],p.height??0,p.point[1])
          g.rotation.y=T.MathUtils.degToRad(p.yaw)
          g.scale.setScalar(p.scale??1)
          paint(g,0xa7b1bb)
          scene.add(g)
        }
        paint(group,draft?0x308aea:null)
        models.add(group)
        entries.push(entry)
        pending=false
        choose(entry)
        resetAlignHistory()
        focusActive()
        const registration=find('.la-registration'), note=registration.querySelector('small')
        const fitButton=button('fit-door'), choice=button('fit-choice')
        let selectedFit=0
        function previewFit(index) {
          if (preview) {
            dispose(preview)
            preview=null
          }
          const fit=fits[index]
          const cells=[]
          for(const {min,max} of fit.floors) for(let u=min.x+.1;u<max.x;u+=.2)
            for(let v=min.z+.1;v<max.z;v+=.2) cells.push([u,v])
          const tiles=new T.InstancedMesh(new T.PlaneGeometry(.195,.195).rotateX(-Math.PI/2),
            new T.MeshBasicMaterial({transparent:true,opacity:.46,depthTest:false,depthWrite:false}),Math.max(1,cells.length))
          tiles.renderOrder=30
          tiles.frustumCulled=false
          const marker=new T.Mesh(new T.RingGeometry(.23,.34,32).rotateX(-Math.PI/2),
            new T.MeshBasicMaterial({color:0x00995b,depthTest:false,transparent:true}))
          const anchor=transformPoint([fit.glass.min.x,fit.doorCenter],{point:[fit.x,fit.z],scale:fit.scale,yaw:fit.yaw})
          marker.position.set(anchor[0],.1,anchor[1])
          marker.renderOrder=31
          preview=new T.Group()
          preview.add(tiles,marker)
          scene.add(preview)
          const matrix=new T.Matrix4(), orange=new T.Color(0xff9400), red=new T.Color(0xe63c40)
          const label=`${fits.length>1?`门洞候选 ${index+1}/${fits.length} · `:''}玻璃端点偏差 ${fit.residual.map(d=>Math.abs(d).toFixed(2)).join(' / ')} m`
          let colored=false
          compare=()=>{
            const placement=locationOf(entry)
            let count=0, outside=0
            for (const cell of cells) {
              const p=transformPoint(cell,placement)
              const bad=!contains(scope.polygon,p)
              if (!bad && !refs.some(t=>t.floorPlacement.polygon && contains(t.floorPlacement.polygon,p))) continue
              if (bad) outside++
              tiles.setMatrixAt(count,matrix.makeRotationY(T.MathUtils.degToRad(placement.yaw))
                .scale(new T.Vector3().setScalar(placement.scale)).setPosition(p[0],.04,p[1]))
              tiles.setColorAt(count++,bad?red:orange)
              if (!colored && tiles.instanceColor) {
                tiles.material.needsUpdate=true
                colored=true
              }
            }
            tiles.count=count
            tiles.instanceMatrix.needsUpdate=true
            if(tiles.instanceColor) tiles.instanceColor.needsUpdate=true
            const area=n=>(n*.04*placement.scale**2).toFixed(1)
            note.textContent=`${label}。绿环：参考门洞；橙色：平面重叠约 ${area(count-outside)} m²；红色：越界约 ${area(outside)} m²。`
          }
        }
        if (fits.length) {
          registration.hidden=false
          choice.replaceChildren(...fits.map((fit,i)=>new Option(
            `候选 ${i+1} · ${fit.residual.map(d=>Math.abs(d).toFixed(2)).join(' / ')} m`,String(i))))
          choice.hidden=fits.length===1
          fitButton.textContent=fits.length>1?'应用当前门洞候选':'按门洞试拼'
          choice.onchange=()=>{
            selectedFit=Number(choice.value)
            previewFit(selectedFit)
            sync()
          }
          fitButton.onclick=()=>{
            const fit=fits[selectedFit]
            entry.pose={
              x:round(clampField('x',fit.x)),z:round(clampField('z',fit.z)),yaw:round(clampField('yaw',fit.yaw)),
              scale:round(clampField('scale',fit.scale)),y:round(clampField('y',fit.height-surface*fit.scale)),
            }
            sync()
            focus(entry.pose.x,entry.pose.z,23)
            commitAlignHistory()
          }
          previewFit(0)
          sync()
          if (!draft && fits.length===1) fitButton.click()
        }
      } catch(error) {
        if (!closed) showRetry(error?.message || '加载失败，请刷新')
      } finally {
        pending=false
        if (!closed) {
          find('.la-side').inert=false
          updateAlignHistory()
        }
      }
    }
    loadSingle()
  }
  if (layout) {
    renderer.localClippingEnabled=true
    button('la-undo').hidden=button('la-redo').hidden=true
    button('close').setAttribute('aria-label','关闭布局编辑')
    button('move').title='拖动布局框平移，拖动橙色手柄旋转'
    find('h2').textContent='编辑布局'
    find('.la-head small').textContent=floor.selectedOptions[0].textContent
    find('.la-scroll').inert=true
    feedback.textContent='正在加载已合入的模型…'
    pending=true
    try {
      const loaded=await Promise.all(context.layout.map(async task=>{
        try { return {task,group:await loadLayout(task.previewUrl || task.modelUrl)} }
        catch (error) { return {task,error} }
      }))
      const failure=loaded.find(item=>item.error)
      if (failure) {
        for (const item of loaded) if (item.group) dispose(item.group)
        throw failure.error
      }
      if (closed) {
        for (const item of loaded) dispose(item.group)
        return
      }
      for (const {task,group} of loaded) {
        const {point:[x,z],yaw,scale=1,height:y=0,name}=task.floorPlacement
        const start={x,z,yaw,y,scale}
        group.position.set(x,y,z)
        group.rotation.y=T.MathUtils.degToRad(yaw)
        group.scale.setScalar(scale)
        models.add(group)
        entries.push({task,group,name,start,surface:(floorSurface(group)-y)/scale,pose:{...start}})
      }
      editor=setupFloorEditor({dialog,context,entries,scope,scene,camera,canvas,view,
        active:()=>active,choose,sync,redraw,setTool,cameraMode,feedback,find,button,locationOf})
      choose(entries.find(e=>e.task.id===context.selectedTask) || entries[0])
      fit()
    } catch (error) {
      feedback.textContent=error.message || '模型加载失败，请重新打开'
    } finally {
      pending=false
      const sidebar=find('.la-scroll')
      if (sidebar) sidebar.inert=false
    }
  }
}
