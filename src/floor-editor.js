import * as T from 'three'
import { createElement, createIcons, Undo2, Redo2, Save, Magnet, History, Crosshair, RotateCw } from 'lucide'
import { localOutline, registerPairs, snapOffset, transformPoint, withinFloor, wrapYaw } from './floor-layout.js'
import './floor-editor.css'

const round=n=>Math.round(n*1000)/1000
const savedPose=(row={})=>{
  const [x,z]=row.point || []
  return {x,z,yaw:row.yaw??0,y:row.height??0,scale:row.scale??1}
}

function deskReference({context,scope,scene,find,redraw}) {
  const cells=Object.entries(context.desks || {}).filter(([,d])=>d.floor===scope.id)
    .flatMap(([id,d])=>d.cells.map(([x,z])=>({id,x,z,conflict:d.cells.length>1})))
  if (!cells.length || !scope.polygon?.length) return ()=>{}
  const extent=key=>[Math.min(...cells.map(c=>c[key])),Math.max(...cells.map(c=>c[key]))]
  const [x0,x1]=extent('x'), [z0,z1]=extent('z')
  const wide=z1-z0>x1-x0
  const cols=wide?z1-z0+1:x1-x0+1, rows=wide?x1-x0+1:z1-z0+1
  const logicalWidth=cols*64, logicalHeight=rows*48
  const scale=Math.min(1,4096/logicalWidth,4096/logicalHeight)
  const box=new T.Box2().setFromPoints(scope.polygon.map(p=>new T.Vector2(...p)))
  const size=box.getSize(new T.Vector2()), center=box.getCenter(new T.Vector2())
  const section=find('.fl-desks')
  section.hidden=false
  const inputs=[...section.querySelectorAll('input')]
  const values=[0,55,center.x,center.y,size.x*.88,size.y*.78,0]
  let bitmap, map, ref
  function createReference() {
    bitmap=document.createElement('canvas')
    bitmap.width=Math.max(1,Math.floor(logicalWidth*scale))
    bitmap.height=Math.max(1,Math.floor(logicalHeight*scale))
    const ctx=bitmap.getContext('2d')
    ctx.scale(scale,scale)
    ctx.font='bold 14px sans-serif'
    ctx.textAlign='center'
    for (const {id,x,z,conflict} of cells) {
      const u=(wide?z-z0:x-x0)*64, v=(wide?x1-x:z-z0)*48
      ctx.fillStyle=conflict?'#a54212':'#1855a2'
      ctx.fillRect(u+2,v+2,60,44)
      ctx.fillStyle='white'
      ctx.fillText(id,u+32,v+29,56)
    }
    map=new T.CanvasTexture(bitmap)
    map.colorSpace=T.SRGBColorSpace
    ref=new T.Mesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),
      new T.MeshBasicMaterial({map,transparent:true,depthTest:false,depthWrite:false}))
    ref.renderOrder=10
    ref.visible=false
    scene.add(ref)
  }
  function update() {
    const [show,opacity,x,z,width,depth,yaw]=inputs
    const alpha=Number(opacity.value)
    const visible=show.checked && alpha>0
    if (visible && !ref) createReference()
    if (ref) {
      ref.visible=visible
      ref.position.set(Number(x.value),.03,Number(z.value))
      ref.scale.set(Math.max(.1,Number(width.value)),1,Math.max(.1,Number(depth.value)))
      ref.rotation.y=T.MathUtils.degToRad(Number(yaw.value))
      ref.material.opacity=alpha/100
    }
    section.querySelector('.fl-grid').hidden=!show.checked
    redraw()
  }
  inputs.forEach((input,i)=>{
    if (i) input.value=round(values[i])
    input.oninput=update
  })
  update()
  return ()=>{
    if (!ref) return
    scene.remove(ref)
    ref.geometry.dispose()
    ref.material.dispose()
    if (map?.isTexture && !map.userData?.shared) map.dispose()
    bitmap.width=bitmap.height=1
  }
}

export function setupFloorEditor(env) {
  const {context,scope,entries,active,scene,view,canvas,camera,dialog,find,button,
    locationOf,sync,redraw,feedback,cameraMode,setTool}=env
  const tools=document.createElement('div')
  tools.className='fl-tools'
  tools.innerHTML=`
    <button data-undo title="撤销" aria-label="撤销"><i data-lucide="undo-2"></i></button>
    <button data-redo title="重做" aria-label="重做"><i data-lucide="redo-2"></i></button>`
  find('.la-tools').append(tools)
  const panel=document.createElement('div')
  panel.className='fl-title'
  panel.innerHTML=`<strong>楼层片段 · ${entries.length}</strong>
    <button data-snap aria-pressed="true" title="吸附楼层、房间边缘与相邻片段"><i data-lucide="magnet"></i>吸附</button>`
  find('.la-layers').before(panel)
  find('.la-layers').insertAdjacentHTML('afterend',`<small class="fl-help">拖动框内任意位置平移，拖动橙色手柄旋转。高度相对本层地面，红框表示越界。</small>`)
  const options=document.createElement('div')
  options.className='fl-options'
  options.innerHTML=`
    <div class="fl-line"><label><input type="checkbox" data-slice checked>剖切</label>
    <label><i data-lucide="rotate-cw"></i>角度吸附<select data-step><option value="0">自由</option><option value="5">5°</option><option value="15" selected>15°</option><option value="45">45°</option><option value="90">90°</option></select></label></div>
    <div class="fl-pair"><select data-count aria-label="配准点数"><option value="2">两点配准</option><option value="3">三点配准</option></select>
    <button class="secondary" data-match><i data-lucide="crosshair"></i><span>开始选点</span></button></div>
    <div class="fl-result" role="status" hidden></div>
    <div class="fl-desks" hidden>
      <label><input type="checkbox" data-desks>工位图叠加 <small>表格示意 · 仅本次参考</small></label>
      <div class="fl-grid" hidden>
        <label>不透明度<input type="range" min="5" max="100"></label>
        <label>中心 X<input type="number" step=".1"></label><label>中心 Z<input type="number" step=".1"></label>
        <label>宽度 (m)<input type="number" min=".1" step=".1"></label><label>深度 (m)<input type="number" min=".1" step=".1"></label>
        <label>朝向 (°)<input type="number" step="1"></label>
      </div>
    </div>
    <div class="fl-history"><label><i data-lucide="history"></i>历史布局</label>
      <select data-history aria-label="历史布局"><option value="">暂无历史版本</option></select></div>`
  find('.la-angle').after(options)
  find('.la-actions').prepend(feedback)
  find('.la-actions').insertAdjacentHTML('beforeend',`<button data-save-layout class="primary"><i data-lucide="save"></i><span>保存布局</span></button>`)
  view.insertAdjacentHTML('beforeend','<div class="fl-picking" role="status" hidden></div>')
  for (const root of [tools,panel,options,button('save-layout')]) {
    createIcons({root,icons:{Undo2,Redo2,Save,Magnet,History,Crosshair,RotateCw}})
  }
  const save=button('save-layout'), result=find('.fl-result'), prompt=find('.fl-picking')
  const saveLabel=save.querySelector('span')
  const floorPolygon=scope.polygon?.length ? scope.polygon : []
  const walls=[...floorPolygon.length ? [floorPolygon] : [],
    ...context.spaces.filter(s=>s.parentId===scope.id && s.polygon?.length).map(s=>s.polygon)]
  const roomLines=[]
  for (const poly of walls.slice(floorPolygon.length ? 1 : 0)) {
    const line=new T.LineLoop(new T.BufferGeometry().setFromPoints(poly.map(([x,z])=>new T.Vector3(x,.01,z))),
      new T.LineBasicMaterial({color:0x728c90}))
    scene.add(line)
    roomLines.push(line)
  }
  const disposeDesk=deskReference(env)
  for (const entry of entries) {
    entry.outline=localOutline(entry.task.floorPlacement)
    const {min,max}=new T.Box2().setFromPoints(entry.outline.map(p=>new T.Vector2(...p)))
    entry.frame=[[min.x,min.y],[max.x,min.y],[max.x,max.y],[min.x,max.y]]
    entry.cut=new T.Plane(new T.Vector3(0,-1,0),2.15)
    entry.group.traverse(o=>{
      if (o.isMesh) for (const m of [o.material].flat()) m.clippingPlanes=[entry.cut]
    })
  }
  const polygon=e=>e.outline.map(p=>transformPoint(p,locationOf(e)))
  const snapshot=()=>JSON.stringify(entries.map(e=>e.pose))
  const original=snapshot(), past=[original], future=[]
  let rotation, picking, saving=false, pixels=1
  const markers=[]
  const dirty=()=>snapshot()!==original
  view.insertAdjacentHTML('beforeend',`<svg class="fl-frame" aria-hidden="true">
    <polygon/><line/>${'<circle r="4"/>'.repeat(4)}</svg><div class="fl-handle" title="拖动旋转"></div>`)
  const frame=find('.fl-frame'), handle=find('.fl-handle')
  handle.append(createElement(RotateCw))
  const corners=[...frame.querySelectorAll('circle')]
  const boxOf=e=>e.frame.map(p=>transformPoint(p,locationOf(e)))
  let knob
  function positionTools() {
    if (!active().frame) return
    const {y}=active().pose
    if (!canvas.clientHeight || !canvas.clientWidth) {
      knob=null
      frame.style.display=handle.style.display='none'
      return
    }
    if (camera.isPerspectiveCamera) {
      const distance=camera.position.distanceTo(new T.Vector3(active().pose.x,y,active().pose.z))
      pixels=2*Math.tan(T.MathUtils.degToRad(camera.fov)/2)*distance/canvas.clientHeight/(camera.zoom||1)
    } else if (camera.isOrthographicCamera) {
      pixels=(camera.top-camera.bottom)/camera.zoom/canvas.clientHeight
    } else {
      knob=null
      frame.style.display=handle.style.display='none'
      return
    }
    if (!Number.isFinite(pixels) || pixels<=0) {
      knob=null
      frame.style.display=handle.style.display='none'
      return
    }
    camera.updateMatrixWorld()
    const points=boxOf(active()).map(([x,z],i)=>{
      const p=new T.Vector3(x,y,z).project(camera)
      const u=(1+p.x)*canvas.clientWidth/2, v=(1-p.y)*canvas.clientHeight/2
      corners[i].setAttribute('cx',u)
      corners[i].setAttribute('cy',v)
      return new T.Vector2(u,v)
    })
    frame.style.display=handle.style.display=picking?'none':''
    frame.querySelector('polygon').setAttribute('points',points.map(p=>`${p.x},${p.y}`).join(' '))
    const mid=points[1].clone().lerp(points[2],.5)
    knob=mid.clone().addScaledVector(points[1].clone().sub(points[0]).normalize(),32)
    const line=frame.querySelector('line')
    for (const [key,value] of Object.entries({x1:mid.x,y1:mid.y,x2:knob.x,y2:knob.y})) line.setAttribute(key,value)
    handle.style.left=`${knob.x}px`
    handle.style.top=`${knob.y}px`
    for (const {p,el} of markers) {
      const screen=p.clone().project(camera)
      el.style.left=(screen.x+1)*50+'%'
      el.style.top=(1-screen.y)*50+'%'
    }
  }
  function state() {
    const e=active()
    const invalid=floorPolygon.length ? entries.find(item=>!withinFloor(floorPolygon,locationOf(item).point,polygon(item))) : null
    const bad=entries.some(({pose:p})=>p.scale<.01 || p.scale>100 || Math.abs(p.y)>30)
    feedback.textContent=invalid?`${invalid.name}超出楼层轮廓`:bad?'比例范围 0.01 至 100，高度范围 ±30 m':''
    save.disabled=Boolean(saving || picking || invalid || bad || !dirty())
    button('undo').disabled=past.length<2 || !!picking
    button('redo').disabled=!future.length || !!picking
    for (const item of entries) {
      const cut=button('slice').checked ? item.pose.y+2.15*item.pose.scale : 1e5
      if (item.cut.constant!==cut || !item.initialized) {
        item.initialized=true
        item.cut.constant=cut
        item.group.traverse(o=>{if (o.isMesh) o.userData.cut=cut})
      }
    }
    frame.classList.toggle('invalid',invalid===e)
  }
  function commit() {
    const next=snapshot()
    if (next===past.at(-1)) return
    past.push(next)
    if (past.length>101) past.shift()
    future.length=0
    result.hidden=true
    state()
  }
  function restore(poses) {
    entries.forEach((entry,i)=>{
      entry.pose=poses[i]
      entry.group.position.set(entry.pose.x,entry.pose.y,entry.pose.z)
      entry.group.rotation.y=T.MathUtils.degToRad(entry.pose.yaw)
      entry.group.scale.setScalar(entry.pose.scale)
    })
    result.hidden=true
    sync()
  }
  function undo() {
    if (picking || past.length<2) return
    future.push(past.pop())
    restore(JSON.parse(past.at(-1)))
  }
  function redo() {
    if (picking || !future.length) return
    past.push(future.pop())
    restore(JSON.parse(past.at(-1)))
  }
  button('undo').onclick=undo
  button('redo').onclick=redo
  const history=button('history')
  const batchMap=new Map()
  for (const entry of entries) for (const row of entry.task.floorHistory || []) {
    if (!batchMap.has(row.batch)) batchMap.set(row.batch,row)
  }
  const batches=[...batchMap.values()].sort((a,b)=>
    (Date.parse(a.changedAt || a.savedAt) || 0)-(Date.parse(b.changedAt || b.savedAt) || 0))
  history.disabled=!batches.length
  if (batches.length) {
    history.options[0].text='选择版本预览'
    batches.forEach((h,i)=>history.add(new Option(`${i+1} · ${new Date(h.changedAt || h.savedAt).toLocaleString('zh-CN')}${h.editor?' · '+h.editor+' 修改前':''}`,h.batch)))
  }
  history.onchange=()=>{
    if (!history.value) return
    restore(entries.map(e=>{
      const row=e.task.floorHistory?.find(h=>h.batch===history.value)
      return row ? savedPose(row) : {...e.pose}
    }))
    commit()
    result.textContent='历史布局预览 · 保存后生效'
    result.hidden=false
  }
  button('slice').onchange=()=>sync()
  const snap=button('snap')
  snap.onclick=()=>snap.setAttribute('aria-pressed',String(snap.getAttribute('aria-pressed')!=='true'))
  const step=button('step')
  const angle=p=>Math.atan2(active().pose.z-p.z,p.x-active().pose.x)*180/Math.PI
  function translateSnap() {
    if (snap.getAttribute('aria-pressed')!=='true') return
    const item=active()
    const targets=[...walls,...entries.filter(e=>e!==item).map(polygon)]
    const delta=snapOffset(polygon(item),targets,Math.min(.4,pixels*8))
    if (delta) {
      item.pose.x+=delta[0]
      item.pose.z+=delta[1]
    }
  }
  function phase() {
    const target=picking && picking.length%2===1
    active().group.visible=!target
    prompt.hidden=!picking
    if (picking) prompt.textContent=`${1+Math.floor(picking.length/2)} / ${button('count').value} · ${target?'楼层目标点':'模型参考点'}`
    for (const selector of ['.la-tools','.la-layers','.la-values','.la-angle','.fl-history']) find(selector).inert=!!picking
    button('count').disabled=!!picking
    find('[data-match] span').textContent=picking?'取消选点':'开始选点'
    setTool(true)
    sync()
    redraw()
  }
  function stopPicking() {
    picking=null
    for (const {el} of markers) el.remove()
    markers.length=0
    phase()
  }
  button('match').onclick=()=>{
    if (picking) return stopPicking()
    result.hidden=true
    cameraMode(true)
    picking=[]
    phase()
  }
  function mark(p) {
    const e=active(), source=picking.length%2===0
    const point=[p.x,p.z]
    if ((source && !withinFloor(polygon(e),point,[])) ||
      (!source && floorPolygon.length && !withinFloor(floorPolygon,point,[]))) {
      prompt.textContent=source?'请选择模型轮廓内的点':'请选择楼层内的点'
      return
    }
    const el=document.createElement('b')
    el.className='fl-marker'+(source?'':' target')
    el.textContent=1+Math.floor(picking.length/2)
    view.append(el)
    markers.push({el,p:p.clone()})
    picking.push(point)
    if (picking.length<Number(button('count').value)*2) return phase()
    const pairs=picking.filter((_,i)=>i%2===0).map((a,i)=>[a,picking[i*2+1]])
    stopPicking()
    try {
      const {pose,error}=registerPairs(pairs,e.pose)
      e.pose=pose
      sync()
      commit()
      result.textContent=`${pairs.length} 点配准 · 均方根误差 ${error.toFixed(3)} m${error>.1?' · 偏差较大，请检查选点':''}`
    } catch (err) { result.textContent=err.message }
    result.hidden=false
  }
  function keydown(event) {
    if (event.key==='Escape' && picking) {
      event.preventDefault()
      event.stopPropagation()
      stopPicking()
      return
    }
    if (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable=true]')) return
    if (!(event.ctrlKey || event.metaKey)) return
    const key=event.key.toLowerCase()
    if (key==='z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    } else if (key==='y') {
      event.preventDefault()
      redo()
    }
  }
  dialog.addEventListener('keydown',keydown)
  function beforeUnload(event) {
    if (dirty()) {event.preventDefault();event.returnValue=true}
  }
  window.addEventListener('beforeunload',beforeUnload)
  save.onclick=async()=>{
    if (save.disabled) return
    saving=true
    find('.la-side').inert=view.inert=true
    saveLabel.textContent='正在保存…'
    try {
      await context.saveLayout(entries.map(e=>({
        id:e.task.id,modelUrl:e.task.modelUrl,revision:e.task.asset?.revision,
        version:e.task.floorPlacement.version ?? null,...locationOf(e),
      })))
      dialog.close()
    } catch (error) {
      saving=false
      find('.la-side').inert=view.inert=false
      saveLabel.textContent='保存布局'
      feedback.textContent=error.message
      feedback.scrollIntoView({block:'nearest'})
    }
  }
  return {
    redraw:positionTools,sync:state,commit,snap:translateSnap,
    get rotating() {return !!rotation},
    pick(p,hit,event) {
      if (picking) {mark(p);return true}
      const rect=canvas.getBoundingClientRect()
      if (knob && Math.hypot(event.clientX-rect.left-knob.x,event.clientY-rect.top-knob.y)<22) {
        rotation={start:angle(p),yaw:active().pose.yaw,id:event.pointerId}
        return true
      }
      return !hit && !withinFloor(boxOf(active()),[p.x,p.z],[])
    },
    rotate(p,id) {
      if (!p || rotation?.id!==id) return
      const yaw=rotation.yaw+angle(p)-rotation.start, stepSize=Number(step.value)
      const nearest=Math.round(yaw/stepSize)*stepSize
      active().pose.yaw=round(wrapYaw(stepSize && Math.abs(yaw-nearest)<3?nearest:yaw))
      sync()
    },
    endGesture() { rotation=null;commit() },
    canClose() {
      if (picking) {stopPicking();return false}
      return !saving && (!dirty() || confirm('放弃尚未保存的布局调整？'))
    },
    destroy() {
      window.removeEventListener('beforeunload',beforeUnload)
      dialog.removeEventListener('keydown',keydown)
      disposeDesk()
      for (const line of roomLines) {
        scene.remove(line)
        line.geometry.dispose()
        line.material.dispose()
      }
    },
  }
}
