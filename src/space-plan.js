import { createElement, MousePointer2, RectangleHorizontal, Pentagon, Check, Magnet,
  Undo2, Redo2, Trash2, Plus, Minus, Maximize } from 'lucide'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { loadLayout, dispose, placeFloorModel, layoutKey } from './view/explorer.js'
import {limits,width as regionWidth} from './repair.js'
import { levelBase, elevationOf } from './maps/zgca/model/src/court-levels.js'
import './space-plan.css'
import outdoorMap from './outdoor.webp'
import outdoorGround from './outdoor-ground.webp'
import { routes } from './maps/zgca/model/src/sky-plan.js'
import { regionFeatures,boundary } from './maps/zgca/model/src/region-plan.js'
const regional=new Map(regionFeatures.map(s=>[s.id,s]))

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const midpoint = (a, b) => [(a[0]+b[0])/2, (a[1]+b[1])/2]
const rectangle = ([x,z], [u,v]) => [[x,z],[u,z],[u,v],[x,v]]
const same = (a,b) => a.length === b.length && a.every((p,i) => distance(p,b[i]) < 1e-7)
const extent = points => {
  const box = new THREE.Box2()
  for (const [x,z] of points) box.expandByPoint(new THREE.Vector2(x,z))
  if (box.isEmpty()) box.set(new THREE.Vector2(-20,-15), new THREE.Vector2(20,15))
  const [x,z] = box.getCenter(new THREE.Vector2()).toArray()
  const [w,h] = box.getSize(new THREE.Vector2()).toArray()
  return { x,z,w,h }
}
function gridStep(scale) {
  const n = 60/scale, base = 10 ** Math.floor(Math.log10(n))
  return [1,2,5,10].find(v => v*base >= n) * base
}
function svgNode(tag, attrs, parent, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag)
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
  if (text != null) node.textContent = text
  parent.append(node)
  return node
}
const orientation=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
const onSegment=(a,b,p)=>p[0]>=Math.min(a[0],b[0])-1e-8 && p[0]<=Math.max(a[0],b[0])+1e-8 &&
  p[1]>=Math.min(a[1],b[1])-1e-8 && p[1]<=Math.max(a[1],b[1])+1e-8
function segmentsCross(a,b,c,d) {
  const u=orientation(a,b,c), v=orientation(a,b,d), x=orientation(c,d,a), y=orientation(c,d,b)
  if (Math.abs(u)<1e-8 && onSegment(a,b,c)) return true
  if (Math.abs(v)<1e-8 && onSegment(a,b,d)) return true
  if (Math.abs(x)<1e-8 && onSegment(c,d,a)) return true
  if (Math.abs(y)<1e-8 && onSegment(c,d,b)) return true
  return (u>0)!==(v>0) && (x>0)!==(y>0)
}
function polygonError(points) {
  if (!points?.length) return null
  if (points.length<3) return '轮廓至少需要三个顶点'
  if (points.some((p,i)=>distance(p,points[(i+1)%points.length])<1e-6)) return '相邻顶点不能重合'
  if (Math.abs(THREE.ShapeUtils.area(points.map(([x,z])=>new THREE.Vector2(x,z))))<1e-6) return '轮廓面积不能为 0'
  for (let i=0;i<points.length;i++) for (let j=i+2;j<points.length;j++) {
    if (i===0 && j===points.length-1) continue
    if (segmentsCross(points[i],points[(i+1)%points.length],points[j],points[(j+1)%points.length])) {
      return '轮廓不能自相交，请调整顶点'
    }
  }
  return null
}

export function createPlan(container, { onSelect, onChange, onMark, onSpot } = {}) {
  const root = document.createElement('div')
  root.className = 'space-plan'
  root.innerHTML = `
    <svg class="sp-plane" tabindex="0" aria-label="空间平面图"></svg>
    <div class="sp-model" hidden></div>
    <div class="sp-bar sp-modes" role="group" aria-label="视图"></div>
    <div class="sp-bar sp-tools" role="group" aria-label="编辑轮廓" hidden></div>
    <div class="sp-bar sp-floors" role="group" aria-label="楼层" hidden></div>
    <div class="sp-bar sp-zoom" role="group" aria-label="缩放"></div>
    <div class="sp-scale"></div>
    <div class="sp-status" role="status" hidden></div>`
  container.append(root)
  const find = name => root.querySelector(`.sp-${name}`)
  const plane = find('plane'), model = find('model'), tools = find('tools')
  const scaleBar = find('scale'), status = find('status'), floors = find('floors')
  const basemap = svgNode('image',{href:outdoorMap,class:'sp-basemap'},plane)
  let marker, marking = false, noWebGL = false
  let outdoor = false, pickingSpot = false, frame, reports = [], environment = []
  let items = [], coverage = [], outline = [], roof, showRoof = false
  let selectedId, editable = false, focusKey = Symbol()
  let w = 0, h = 0, cx = 0, cz = 0, scale = 1, fitted = true, spatialFitted = false, snap = true
  let view, spatial = false, tool = 'select', draft = [], pending = [], hover, gesture
  let past = [], future = [], anchors = []
  let noticeTimer
  const planView = { svg: plane, base: null, frame: 0 }
  const touches = new Map()
  const buttons = {}
  function button(group, id, label, icon, action) {
    const b = document.createElement('button')
    b.type = 'button'
    b.title = label
    b.setAttribute('aria-label',label)
    b.append(icon ? createElement(icon) : id)
    b.onclick = action
    find(group).append(b)
    buttons[id] = b
  }
  button('modes','2D','二维平面',null,() => setView(false))
  button('modes','3D','三维体块',null,() => setView(true))
  button('modes','屋顶','显示屋顶',null,() => setRoof(!showRoof))
  for (const [id,label,icon] of [['select','选择与平移',MousePointer2],['rect','矩形',RectangleHorizontal],['poly','多边形',Pentagon]]) {
    button('tools',id,label,icon,() => changeTool(id))
  }
  button('tools','finish','闭合多边形',Check,finish)
  button('tools','snap','吸附顶点与网格',Magnet,() => { snap = !snap; render() })
  button('tools','undo','撤销',Undo2,() => travel(past,future))
  button('tools','redo','重做',Redo2,() => travel(future,past))
  button('tools','clear','清除轮廓',Trash2,() => commit([]))
  button('zoom','fit','适应范围',Maximize,fit)
  button('zoom','in','放大',Plus,() => zoom(1.35))
  button('zoom','out','缩小',Minus,() => zoom(1/1.35))

  const bounds = () => extent([...(frame || anchors),...draft,...(marker ? [marker] : [])])
  const screen = ([x,z]) => [(x-cx)*scale+w/2,(z-cz)*scale+h/2]
  const world = ([x,y]) => [cx+(x-w/2)/scale,cz+(y-h/2)/scale]
  function fit() {
    const b = bounds()
    const padding = editable && w < 440 ? 170 : 122
    cx = b.x
    cz = b.z
    scale = Math.min(Math.max(40,w-90)/Math.max(b.w,5),Math.max(40,h-padding)/Math.max(b.h,5))
    fitted = true
    if (spatial) {
      if (w && h) {
        view.fit(b,w,h)
        spatialFitted = true
      } else {
        spatialFitted = false
      }
    }
    render()
  }
  function zoom(factor, at = [w/2,h/2], fixed = world(at)) {
    fitted = false
    if (spatial) return view.zoom(factor)
    scale = THREE.MathUtils.clamp(scale*factor,0.001,4000)
    cx = fixed[0]-(at[0]-w/2)/scale
    cz = fixed[1]-(at[1]-h/2)/scale
    scheduleViewUpdate()
  }
  function updateCanvasScale() {
    const step = gridStep(scale), px = step*scale, [ox,oy] = screen([0,0])
    plane.style.backgroundSize = `${px}px ${px}px,${px}px ${px}px,${px/5}px ${px/5}px,${px/5}px ${px/5}px`
    plane.style.backgroundPosition = `${ox % px}px ${oy % px}px`
    scaleBar.style.width = `${px}px`
    scaleBar.textContent = `${+step.toPrecision(3)} m`
  }
  function updateViewBox() {
    const base = planView.base
    if (!planView.svg || !base || spatial || !w || !h) return
    const width = w*base.scale/scale
    const height = h*base.scale/scale
    const x = w/2+(cx-base.cx)*base.scale-width/2
    const y = h/2+(cz-base.cz)*base.scale-height/2
    planView.svg.setAttribute('viewBox', `${x} ${y} ${width} ${height}`)
  }
  function scheduleViewUpdate() {
    if (planView.frame || spatial || !w || !h) return
    planView.frame = requestAnimationFrame(() => {
      planView.frame = 0
      updateCanvasScale()
      updateViewBox()
    })
  }
  function setView(next) {
    if (!next && status.dataset.error==='webgl') {
      delete status.dataset.error
      status.hidden=true
    }
    if (next && noWebGL) return
    if (next && editable && (tool==='poly' || pending.length)) return
    if (next === spatial || (next && (marking || pickingSpot))) return
    if (next && !view) {
      try { view = createModel(model,select,status) }
      catch {
        clearTimeout(noticeTimer)
        status.textContent = '当前设备无法显示三维视图'
        status.hidden = false
        status.dataset.error = 'webgl'
        noWebGL = buttons['3D'].disabled = true
        return
      }
    }
    spatial = next
    gesture = hover = null
    touches.clear()
    plane.toggleAttribute('hidden',next)
    model.hidden = !next
    scaleBar.hidden = next
    if (next) {
      spatialFitted = false
      view.build(items,outline,draft,selectedId,environment,coverage,showRoof ? roof : null)
      if (w && h) {
        view.fit(bounds(),w,h)
        spatialFitted = true
      }
    }
    render()
  }
  function setRoof(next) {
    if (!spatial || !roof) return
    showRoof=next
    view.build(items,outline,draft,selectedId,environment,coverage,showRoof ? roof : null)
    view.fit(bounds(),w,h)
    render()
  }
  function select(id,hit) {
    const item=items.find(item=>item.id===id && item.modelUrl)
    if (item) return onSelect?.(id,hit && {...hit,item})
    if (id===selectedId && spatial) return
    selectedId = id
    for (const b of floors.children) b.setAttribute('aria-pressed',b.dataset.id === id)
    render()
    onSelect?.(id)
  }
  function changeTool(next) {
    if (pending.length) {
      past = past.filter(state => !state.pending.length)
      future = []
    }
    tool = next
    pending = []
    hover = gesture = null
    render()
  }
  const state = () => ({draft,pending,tool})
  function restore(next) {
    const changed = !same(draft,next.draft)
    ;({draft,pending,tool} = next)
    gesture = hover = null
    render()
    if (changed) onChange?.(draft.map(p => [...p]))
  }
  function travel(from,to) {
    if (!from.length) return
    to.push(state())
    restore(from.pop())
  }
  function save(next) {
    past.push(state())
    if (past.length > 200) past.shift()
    future = []
    restore(next)
  }
  function commit(points) {
    const error=polygonError(points)
    if (error) {
      status.textContent=error
      status.hidden=false
      clearTimeout(noticeTimer)
      noticeTimer=setTimeout(()=>{status.hidden=true},2400)
      return
    }
    save({draft:points,pending:[],tool:'select'})
  }
  function finish() {
    if (tool === 'poly' && pending.length >= 3) commit(pending)
  }
  function point(at, skip = -1) {
    const p = world(at)
    if (snap) {
      let hit, best = 10/scale
      for (const v of [...anchors,...pending,...draft]) {
        const d = distance(v,p)
        if (d < best) { best = d; hit = v }
      }
      if (hit) return hit
    }
    const step = snap ? gridStep(scale)/5 : 0.001
    return p.map(v => +((Math.round(v/step)*step).toFixed(4)))
  }
  function render() {
    if (planView.frame) {
      cancelAnimationFrame(planView.frame)
      planView.frame = 0
    }
    buttons['2D'].setAttribute('aria-pressed',!spatial)
    buttons['3D'].setAttribute('aria-pressed',spatial)
    buttons['3D'].disabled = marking || pickingSpot || noWebGL ||
      Boolean(editable && (tool==='poly' || pending.length))
    buttons['屋顶'].hidden = !spatial || !roof
    buttons['屋顶'].setAttribute('aria-pressed',showRoof)
    tools.hidden = !editable || spatial
    if (spatial || !w || !h) return
    plane.dataset.tool = marking ? 'mark' : tool
    for (const id of ['select','rect','poly']) buttons[id].setAttribute('aria-pressed',tool === id)
    buttons.snap.setAttribute('aria-pressed',snap)
    buttons.finish.disabled = tool !== 'poly' || pending.length < 3
    buttons.undo.disabled = !past.length
    buttons.redo.disabled = !future.length
    buttons.clear.disabled = !draft.length && !pending.length
    updateCanvasScale()
    const fragment = document.createDocumentFragment()
    const path = points => points.map(p => screen(p).join(',')).join(' ')
    plane.classList.toggle('sp-outdoor',outdoor)
    const [baseX,baseY] = screen([-1100,-700])
    basemap.setAttribute('x',baseX)
    basemap.setAttribute('y',baseY)
    basemap.setAttribute('width',2600*scale)
    basemap.setAttribute('height',1500*scale)
    basemap.setAttribute('pointer-events','none')
    fragment.append(basemap)
    if(outdoor)svgNode('polygon',{points:path(boundary),fill:'none',stroke:'#a85540','stroke-dasharray':'6 4','pointer-events':'none'},fragment)
    if (outline.length >= 3) svgNode('polygon',{points:path(outline),class:'sp-outline'},fragment)
    const labels = []
    // Coincident floor plates must show the same level for picking and labelling.
    const priority = item => item.id === selectedId ? 2 : item.kind === 'floor' && item.modeled ? 1 : 0
    const ordered = [...items].sort((a,b) => priority(a)-priority(b))
    for (const item of ordered) {
      const poly = item.polygon || []
      if (poly.length < 3 && !item.center) continue
      const active = item.id === selectedId
      const g = svgNode('g',{'data-item':item.id,class:`sp-item sp-${item.kind}${active?' sp-selected':''}${item.indoor?' sp-indoor':''}`},fragment)
      const feature=regional.get(item.id)
      if (item.tint) g.style.setProperty('--item-tint',feature&&outdoor?'#'+feature.color:item.tint)
      svgNode('title',{},g,item.name)
      const b = extent(poly), [x,y] = screen(item.center || [b.x,b.z])
      if (poly.length >= 3) svgNode('polygon',{points:path(poly)},g)
      else svgNode('circle',{cx:x,cy:y,r:item.parentId==='skyway'?5:7,...(item.parentId==='skyway'?{style:'fill:#a3441b;stroke:white;stroke-width:1.5'}:{})},g)
      labels.push({x,y:y+(poly.length>=3?0:19),active,rank:priority(item),name:(item.name || item.id)+(item.modeled?' · 部分已建模':''),issues:item.issueCount || 0})
    }
    if(outdoor||items.some(s=>s.parentId==='skyway')){
      const group=svgNode('g',{'pointer-events':'none',fill:'none','stroke-linejoin':'round','stroke-linecap':'round'},fragment)
      for(const {points,width} of routes)svgNode('polyline',{points:path(points),stroke:'#ce5d28','stroke-width':Math.max(1.6,width*scale),opacity:.8},group)
      for(const pin of [...fragment.querySelectorAll('[data-item^="sky-"]')])fragment.append(pin)
    }
    for (const region of coverage) {
      if (region.polygon?.length < 3) continue
      const g = svgNode('g',{class:'sp-coverage','aria-hidden':'true'},fragment)
      svgNode('polygon',{points:path(region.polygon)},g)
    }
    const occupied = []
    for (const {x,y,active,name,issues} of labels.sort((a,b) => b.rank-a.rank)) {
      const short = name.length > 18 ? `${name.slice(0,17)}…` : name
      const text = issues ? `${short} · ${issues}` : short
      const half = text.length*6.4 + 5
      if (x < half || y < 10 || x > w-half || y > h-10 || occupied.some(l => Math.abs(l.x-x) < half+l.half && Math.abs(l.y-y)<21)) continue
      occupied.push({x,y,half})
      svgNode('text',{x,y,class:`sp-label${active?' sp-current':''}`},fragment,text)
    }
    if (editable) {
      const moving = gesture?.type === 'vertex'
      const origin = pending[0] || (gesture?.type === 'rect' && gesture.origin)
      let points = draft
      if (moving && hover) points = draft.map((p,i) => i === gesture.index ? hover : p)
      else if (tool === 'rect' && origin) points = hover ? rectangle(origin,hover) : [origin]
      else if (pending.length) points = pending
      const line = tool === 'poly' && pending.length
      const preview = line && hover ? [...points,hover] : points
      svgNode(line?'polyline':'polygon',{points:path(preview),class:'sp-draft'},fragment)
      points.forEach((p,i) => {
        const [x,y] = screen(p)
        svgNode('circle',{cx:x,cy:y,r:tool==='select'?7:line && !i ? 6 : 4.5,'data-vertex':i,class:'sp-vertex'},fragment)
      })
      if (hover && (moving || tool !== 'select')) {
        const [x,y] = screen(hover)
        svgNode('circle',{cx:x,cy:y,r:4,class:'sp-target'},fragment)
      }
    }
    if (marking && draft.length >= 3) svgNode('polygon',{points:path(draft),class:'sp-draft'},fragment)
    for (const report of reports) {
      const [x,y] = screen(report.point)
      const g = svgNode('g',{'data-item':`report-${report.id}`,class:'sp-report'},fragment)
      svgNode('title',{},g,report.category || '纠错')
      svgNode('circle',{cx:x,cy:y,r:9,fill:report.action==='photo'?'#256aa7':'#be482d',stroke:'white','stroke-width':2},g)
      svgNode('text',{x,y:y+4,'text-anchor':'middle',fill:'white','font-size':12,'font-weight':700},g,report.action==='photo'?'+':'!')
    }
    if (marker) {
      const [x,y] = screen(marker)
      svgNode('circle',{cx:x,cy:y,r:12,fill:'#cb442738',stroke:'#c64223','stroke-width':1},fragment)
      svgNode('circle',{cx:x,cy:y,r:5,fill:'#cb4427',stroke:'#fff','stroke-width':2},fragment)
    }
    plane.replaceChildren(fragment)
    planView.base = { w, h, cx, cz, scale }
    plane.setAttribute('viewBox', `0 0 ${w} ${h}`)
  }

  function local(event) {
    const r = plane.getBoundingClientRect()
    return [event.clientX-r.left,event.clientY-r.top]
  }
  plane.onwheel = event => {
    event.preventDefault()
    zoom(Math.exp(-Math.sign(event.deltaY)*0.18),local(event))
  }
  plane.onpointerdown = event => {
    if (event.button > 1 || touches.size >= 2) return
    plane.focus({preventScroll:true})
    plane.setPointerCapture(event.pointerId)
    const at = local(event)
    touches.set(event.pointerId,at)
    if (touches.size === 2) {
      const [a,b] = touches.values()
      gesture = {type:'pinch',span:distance(a,b),fixed:world(midpoint(a,b))}
      hover = null
      return
    }
    const id = event.target.closest('[data-item]')?.dataset.item
    let index = event.target.dataset.vertex
    if (editable && tool==='select' && index==null) {
      let best=event.pointerType==='touch' ? 22 : 12
      draft.forEach((v,i)=>{
        const d=distance(screen(v),at)
        if (d<best) { best=d; index=i }
      })
    }
    let type = event.button === 1 || event.shiftKey ? 'pan' : marking ? 'mark' : tool
    if (type === 'select' && index != null) type = 'vertex'
    gesture = {type,at,id,index:Number(index),cx,cz,origin:point(at),detail:event.detail}
    if (type==='vertex') gesture.offset=screen(draft[index]).map((v,i)=>v-at[i])
    if (type === 'rect') hover = gesture.origin
  }
  plane.onpointermove = event => {
    const at = local(event)
    if (touches.has(event.pointerId)) touches.set(event.pointerId,at)
    const g = gesture
    if (g?.type === 'pinch') {
      if (touches.size < 2) return
      const [a,b] = touches.values(), span = distance(a,b)
      zoom(span/Math.max(1,g.span),midpoint(a,b),g.fixed)
      g.span = span
      return
    }
    if (g && ['select','pan','mark'].includes(g.type)) {
      cx = g.cx-(at[0]-g.at[0])/scale
      cz = g.cz-(at[1]-g.at[1])/scale
      fitted = false
      scheduleViewUpdate()
      return
    } else if (tool !== 'select' || g?.type === 'vertex') hover = point(g?.offset ? at.map((v,i)=>v+g.offset[i]) : at,g?.index)
    else return
    render()
  }
  plane.onpointerup = event => {
    if (!touches.delete(event.pointerId) || !gesture) return
    const g = gesture, at = local(event), p = point(g.offset ? at.map((v,i)=>v+g.offset[i]) : at,g.index)
    if (touches.size) return
    gesture = hover = null
    if (g.type === 'mark' && distance(at,g.at)<5) {
      marker = world(at).map(v => +v.toFixed(3))
      onMark?.([...marker])
    } else if (g.type === 'select' && distance(at,g.at)<5) {
      if (outdoor && !g.id?.startsWith('report-')) onSpot?.(world(at).map(v=>+v.toFixed(3)),g.id)
      else if (g.id) select(g.id)
    }
    else if (g.type === 'vertex' && distance(at,g.at)>2) commit(draft.map((v,i) => i === g.index ? p : v))
    else if (g.type === 'rect') {
      if (!pending.length && distance(at,g.at)<5) save({draft,pending:[g.origin],tool})
      else commit(rectangle(pending[0] || g.origin,p))
    } else if (g.type === 'poly') {
      if (g.detail > 1) {
        // The second pointerup belongs to the same double-click that finishes the outline.
      } else if (pending.length >= 3 && distance(at,screen(pending[0])) < 12) finish()
      else if (!pending.some(v=>distance(v,p)<1e-4)) save({draft,pending:[...pending,p],tool})
    }
    render()
  }
  plane.onpointercancel = () => { touches.clear(); gesture = hover = null; render() }
  plane.onpointerleave = () => { if (!gesture && hover) { hover = null; render() } }
  plane.ondblclick = () => {
    if (tool==='poly' && pending.length>1 && distance(screen(pending.at(-1)),screen(pending.at(-2)))<12) {
      pending=pending.slice(0,-1)
    }
    finish()
  }
  root.onkeydown = event => {
    if (!editable || spatial) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      changeTool('select')
    }
    else if (event.key === 'Enter' && event.target === plane) finish()
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) travel(future,past)
      else travel(past,future)
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault()
      travel(future,past)
    }
  }
  const resize = new ResizeObserver(() => {
    w = root.clientWidth
    h = root.clientHeight
    if (!w || !h) render()
    else if (spatial) {
      if (fitted && !spatialFitted) fit()
      else view?.resize(w,h)
    }
    else if (fitted) fit()
    else render()
  })
  resize.observe(root)
  return {
    get hasUnfinishedShape() { return pending.length > 0 },
    focusModel(id) {
      const item = items.find(s=>s.id===id && s.modelUrl)
      if (!item) return
      setView(true)
      if (spatial) view.fit(extent(item.polygon),w,h)
    },
    update(data) {
      const nextEdit = Boolean(data.editable && !data.marking)
      const focusChanged = focusKey !== data.focusKey
      const reset = focusChanged || editable !== nextEdit || marking !== Boolean(data.marking)
      if (focusChanged) showRoof = false
      focusKey = data.focusKey
      editable = nextEdit
      marking = Boolean(data.marking)
      marker = data.marker
      outdoor = Boolean(data.outdoor)
      pickingSpot = Boolean(data.pickingSpot)
      frame = data.frame
      environment = data.environment || []
      coverage = data.coverage || []
      roof = data.roof || null
      reports = data.reports || []
      selectedId = data.selectedId
      items = data.items || []
      outline = data.outline || []
      anchors = [...outline,...items.flatMap(item => item.polygon?.length ? item.polygon : item.center ? [item.center] : [])]
      if (reset || (data.draft && !same(draft,data.draft))) {
        draft = editable || marking ? data.draft || [] : []
        past = []
        future = []
        pending = []
        touches.clear()
        gesture = hover = null
        tool = 'select'
      }
      const levels = items.filter(item => item.kind === 'floor').sort((a,b) => a.level-b.level)
      floors.hidden = levels.length < 2 || marking || editable
      floors.replaceChildren(...levels.map(item => {
        const b = document.createElement('button')
        b.type = 'button'
        b.title = item.name+(item.modeled?' · 部分已建模':'')
        if (item.modeled) b.classList.add('sp-modeled')
        b.dataset.id = item.id
        b.textContent = `${item.level}F`
        b.setAttribute('aria-pressed',item.id === selectedId)
        b.onclick = () => select(item.id)
        return b
      }))
      const wasSpatial = spatial
      if (pickingSpot) setView(false)
      else if (reset) setView(!editable && !marking && (levels.length>1 || items.some(s=>s.modelUrl)))
      if (spatial && wasSpatial) view.build(items,outline,draft,selectedId,environment,coverage,
        showRoof ? roof : null)
      if (reset) { spatialFitted = false; fit() }
      else render()
    },
    setRepairPick(next) {
      if (!next) return view?.showRegion(false)
      if (!noWebGL) setView(true)
    },
    destroy() {
      clearTimeout(noticeTimer)
      if (planView.frame) cancelAnimationFrame(planView.frame)
      resize.disconnect()
      view?.destroy()
      root.remove()
    },
  }
}

let walkNetworks
function loadWalkNetworks() {
  if (!walkNetworks) walkNetworks = Promise.all([
    import('./maps/zgca/model/src/cwalk.js'), import('./maps/zgca/model/src/dzone.js'),
  ]).then(([c, d]) => [c.czoneWalks, d.dzoneWalks])
    .catch(error => { walkNetworks = null; throw error })
  return walkNetworks
}

function createModel(container, select, status) {
  const renderer = new THREE.WebGLRenderer({antialias:true,alpha:true})
  const maxPixelRatio = (navigator.hardwareConcurrency || 8) <= 4 ? 1 : 1.5
  renderer.setPixelRatio(Math.min(devicePixelRatio,maxPixelRatio))
  const canvas = renderer.domElement
  container.append(canvas)
  const labelLayer = document.createElement('div')
  labelLayer.className = 'sp-3d-labels'
  const hint3d = document.createElement('div')
  hint3d.className = 'sp-3d-hint'
  hint3d.textContent = '拖拽旋转 · 右键平移 · 滚轮缩放'
  container.append(labelLayer, hint3d)
  let labelAnchors = []
  const projVec = new THREE.Vector3()
  function projectLabels() {
    if (!viewportWidth || !viewportHeight || roofMode || !labelAnchors.length) {
      labelLayer.replaceChildren()
      return
    }
    const occupied = []
    const frag = document.createDocumentFragment()
    for (const a of labelAnchors) {
      projVec.set(a.x, a.y, a.z).project(camera)
      if (projVec.z < -1 || projVec.z > 1) continue
      const sx = (projVec.x * 0.5 + 0.5) * viewportWidth
      const sy = (-projVec.y * 0.5 + 0.5) * viewportHeight
      if (sx < 16 || sx > viewportWidth - 16 || sy < 16 || sy > viewportHeight - 16) continue
      if (!a.selected && occupied.some(([ox, oy]) => Math.abs(sx - ox) < 64 && Math.abs(sy - oy) < 22)) continue
      occupied.push([sx, sy])
      const el = document.createElement('span')
      el.className = a.selected ? 'sp-3d-label selected' : 'sp-3d-label'
      el.textContent = a.name
      el.style.transform = `translate3d(${Math.round(sx)}px,${Math.round(sy)}px,0) translate(-50%,-100%)`
      frag.append(el)
    }
    labelLayer.replaceChildren(frag)
  }
  const scene = new THREE.Scene(), blocks = new THREE.Group(), neighbors = new THREE.Group()
  const skywalks = new THREE.Group(), fragments = new THREE.Group()
  scene.add(fragments,skywalks)
  renderer.localClippingEnabled = true
  const meshMaterials = new Map(), lineMaterials = new Map(), sharedMaterials = new Set()
  function standardMaterial(color, {opacity=1,roughness=.8,metalness=0,transparent=opacity<1,
    depthWrite=!transparent,side=THREE.FrontSide}={}) {
    const key = [color,opacity,roughness,metalness,transparent?1:0,depthWrite?1:0,side].join('|')
    let material = meshMaterials.get(key)
    if (!material) {
      material = new THREE.MeshStandardMaterial({color,opacity,roughness,metalness,transparent,depthWrite,side})
      meshMaterials.set(key, material)
      sharedMaterials.add(material)
    }
    return material
  }
  function lineMaterial(color, {opacity=1,transparent=opacity<1,depthTest=true}={}) {
    const key = [color,opacity,transparent?1:0,depthTest?1:0].join('|')
    let material = lineMaterials.get(key)
    if (!material) {
      material = new THREE.LineBasicMaterial({color,opacity,transparent,depthTest})
      lineMaterials.set(key, material)
      sharedMaterials.add(material)
    }
    return material
  }
  const camera = new THREE.OrthographicCamera()
  const controls = new OrbitControls(camera,canvas)
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN
  controls.zoomToCursor = true
  canvas.onauxclick = event => event.preventDefault()
  controls.maxPolarAngle = Math.PI*0.48
  controls.minZoom = 0.2
  controls.maxZoom = 100
  let cameraMoved = false
  const light = new THREE.DirectionalLight(0xffffff,2.1)
  light.position.set(-5,9,6)
  scene.add(blocks,neighbors,new THREE.HemisphereLight(0xffffff,0xb5c3cf,1.8),light)
  const draw = () => { renderer.render(scene,camera); projectLabels() }
  let disposed = false
  const map = new THREE.TextureLoader().load(outdoorGround, () => { if (!disposed) draw() })
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy())
  const base = new THREE.Mesh(new THREE.PlaneGeometry(2600,1500),
    new THREE.MeshBasicMaterial({map,alphaTest:.1,transparent:true}))
  base.rotation.x = -Math.PI/2
  base.position.set(200,-.18,50)
  scene.add(base)
  controls.addEventListener('change',draw)
  controls.addEventListener('start',()=>{ cameraMoved=true })
  const ray = new THREE.Raycaster()
  const region=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
    [[0,0],[regionWidth,0],[regionWidth,regionWidth],[0,regionWidth]].map(([x,z])=>new THREE.Vector3(x,0,z))),
    new THREE.LineBasicMaterial({color:0xe34810,depthTest:false,transparent:true}))
  region.visible=false
  region.renderOrder=200
  scene.add(region)
  let start
  canvas.onpointerdown = e => { start = e.isPrimary && e.button===0 && !e.shiftKey && !e.ctrlKey && !e.metaKey ? [e.clientX,e.clientY] : null }
  canvas.onpointercancel = () => { start = null }
  canvas.onpointerup = e => {
    if (!start || distance(start,[e.clientX,e.clientY])>4) return
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera)
    const model = ray.intersectObjects(fragments.children,true).find(hit=>hit.point.y<=hit.object.userData.slice)
    if (model) {
      const point=model.point.toArray()
      if (document.getElementById('repairPick')?.checked) {
        const [x,z]=limits({point})
        region.position.set(x,model.point.y,z)
        region.visible=true
        draw()
      }
      return select(model.object.userData.pin,{point,direction:camera.getWorldDirection(new THREE.Vector3()).toArray()})
    }
    const hit = ray.intersectObjects([...blocks.children,...neighbors.children],false)
      .find(hit => hit.object.userData.id)
    if (hit) select(hit.object.userData.id)
  }
  let generation=0, currentCoverage=[], roofMode=false
  function clearModels() {
    region.visible=false
    generation++
    for (const group of [...fragments.children]) dispose(group)
    status.hidden=true
    delete canvas.dataset.loaded
  }
  async function loadModels(items) {
    const token=generation
    status.hidden=false
    status.textContent='正在加载室内模型…'
    await Promise.all(items.map(async item=>{
      try {
        const key=layoutKey(item.modelUrl)
        const group=await loadLayout(item.modelUrl)
        if (token!==generation) return dispose(group)
        group.userData.layoutUrl=key
        group.userData.layoutId=item.id
        placeFloorModel(group,item,elevationOf(item),!roofMode)
        fragments.add(group)
        draw()
      } catch (error) { console.warn('室内模型加载失败',error) }
    }))
    if (token!==generation) return
    canvas.dataset.loaded=fragments.children.length
    status.textContent=fragments.children.length===items.length?'局部重建 · 位置待校准':'部分模型加载失败，请刷新'
    if (lastFit && !cameraMoved) fitView(lastFit.b,lastFit.w,lastFit.h)
  }
  function disposeObject(object) {
    object.traverse(item=>{
      item.geometry?.dispose()
      for (const material of [item.material].flat()) {
        if (material && !sharedMaterials.has(material)) material.dispose()
      }
    })
  }
  function clear(keepModels=false) {
    if (!keepModels) clearModels()
    for (const group of [blocks,neighbors]) {
      disposeObject(group)
      group.clear()
    }
  }
  function solid(poly,center,depth,y,color,id,ghost=false,target=ghost ? neighbors : blocks,opacity=ghost ? .54 : 1) {
    const geometry = poly?.length >= 3
      ? new THREE.ExtrudeGeometry(new THREE.Shape(poly.map(([x,z]) => new THREE.Vector2(x,-z))),
        {depth,bevelEnabled:false}).rotateX(-Math.PI/2)
      : new THREE.CylinderGeometry(depth/3,depth/3,depth,16).translate(center[0],depth/2,center[1])
    const mesh = new THREE.Mesh(geometry,standardMaterial(color,{
      roughness:0.8,transparent:ghost,opacity:ghost ? opacity : 1,depthWrite:!ghost,
    }))
    mesh.position.y = y
    mesh.userData.id = id
    const context = !id && ghost
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
      lineMaterial(context ? 0xacc0c2 : 0x547572,{transparent:ghost,
        opacity:ghost ? Math.min(1,opacity+.25) : 1})))
    target.add(mesh)
  }
  const floorColor = 0xcdd9d7, walkColor = 0x956ba0
  function deckPoints(a,b,width) {
    const dx=b[0]-a[0], dz=b[1]-a[1], length=Math.hypot(dx,dz)
    if (length<.001) return []
    const nx=-dz/length*width/2, nz=dx/length*width/2
    return [[a[0]+nx,a[1]+nz],[b[0]+nx,b[1]+nz],[b[0]-nx,b[1]-nz],[a[0]-nx,a[1]-nz]]
  }
  function walkJoint([x,z],width,y) {
    const geometry=new THREE.CylinderGeometry(width/2,width/2,.28,24).translate(x,0,z)
    const mesh=new THREE.Mesh(geometry,standardMaterial(walkColor,{roughness:.8}))
    mesh.position.y=y-.28
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
      lineMaterial(0x62476c)))
    skywalks.add(mesh)
  }
  function walkRamp({from,to,width},low,high) {
    const dx=to[0]-from[0], dz=to[1]-from[1], length=Math.hypot(dx,dz)
    if (length<.001) return
    const nx=-dz/length*width/2, nz=dx/length*width/2, thickness=.24
    const aL=[from[0]+nx,low,from[1]+nz], aR=[from[0]-nx,low,from[1]-nz]
    const bL=[to[0]+nx,high,to[1]+nz], bR=[to[0]-nx,high,to[1]-nz]
    const points=[aL,aR,bR,bL,...[aL,aR,bR,bL].map(([x,y,z])=>[x,y-thickness,z])]
    const faces=[0,1,2,0,2,3,7,6,5,7,5,4,0,4,5,0,5,1,1,5,6,1,6,2,
      2,6,7,2,7,3,3,7,4,3,4,0]
    const geometry=new THREE.BufferGeometry()
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(points.flat(),3))
    geometry.setIndex(faces)
    geometry.computeVertexNormals()
    const mesh=new THREE.Mesh(geometry,standardMaterial(walkColor,{
      roughness:.8,side:THREE.DoubleSide}))
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
      lineMaterial(0x62476c)))
    skywalks.add(mesh)
  }
  let walkDraw = 0, walkReady = false, indoors = false
  async function drawWalks() {
    const token = ++walkDraw
    if (walkReady) {
      skywalks.visible=true
      draw()
      return
    }
    let networks
    try { networks = await loadWalkNetworks() }
    catch (error) { console.warn('回廊模型加载失败', error); return }
    if (token !== walkDraw || disposed || roofMode || indoors) return
    for (const network of networks) {
      for (const {points,width,end} of network.spans) {
        for (let i=1;i<points.length;i++) {
          if(end && i===points.length-1){
            walkRamp({from:points[i-1],to:points[i],width},network.deck,end)
            continue
          }
          const polygon=deckPoints(points[i-1],points[i],width)
          if (polygon.length===4) solid(polygon,null,.28,network.deck-.28,walkColor,
            null,false,skywalks)
        }
        for (const point of points.slice(1,-1)) walkJoint(point,width,network.deck)
      }
      for (const ramp of network.ramps) walkRamp(ramp,0,network.deck)
    }
    walkReady=true
    skywalks.visible=true
    draw()
  }
  let lastFit, viewportUnit = 1, viewportWidth = 0, viewportHeight = 0
  function fitView(b,w,h) {
    if (!w || !h) return
    lastFit={b,w,h}
    const box = new THREE.Box3()
    if (!roofMode) box.setFromObject(blocks)
    for (const group of fragments.children) box.expandByObject(group)
    const modelBox = roofMode && !box.isEmpty()
    const modelCenter = modelBox ? box.getCenter(new THREE.Vector3()) : null
    const across = modelBox ? box.getSize(new THREE.Vector3()).x : b.w
    const depth = modelBox ? box.getSize(new THREE.Vector3()).z : b.h
    const baseElevation=currentCoverage.length ? Math.max(...currentCoverage.map(elevationOf)) : 0
    const center = new THREE.Vector3(modelBox ? modelCenter.x : b.x,box.isEmpty() ? baseElevation+1.2 : box.getCenter(new THREE.Vector3()).y,modelBox ? modelCenter.z : b.z)
    const height = box.isEmpty() ? 2.4 : box.getSize(new THREE.Vector3()).y
    const size = Math.max(8,Math.hypot(across,depth,height)*(modelBox?1.35:1))
    const pitch = roofMode ? 2.35 : blocks.children.some(b=>b.material.transparent) ? .57 : 1.3
    const back = new THREE.Vector3(roofMode ? .25 : .65,pitch,1).normalize()
    const right = new THREE.Vector3().crossVectors(camera.up,back).normalize()
    const up = new THREE.Vector3().crossVectors(back,right)
    const span = axis => Math.abs(axis.x)*across + Math.abs(axis.z)*depth + Math.abs(axis.y)*height
    const unit = .58*Math.max(Math.max(8,span(right))/Math.max(60,w-80),Math.max(8,span(up))/Math.max(60,h-76))
    viewportUnit=unit
    viewportWidth=w
    viewportHeight=h
    renderer.setSize(w,h)
    Object.assign(camera,{left:-w*unit,right:w*unit,top:h*unit,bottom:-h*unit,near:0.01,far:8000,zoom:1})
    camera.position.copy(center).addScaledVector(back,Math.max(1200,size))
    camera.updateProjectionMatrix()
    controls.target.copy(center)
    controls.update()
    cameraMoved=false
    draw()
  }
  function resizeViewport(width,height) {
    if (!width || !height || (width===viewportWidth && height===viewportHeight)) return
    if (!viewportWidth || !viewportHeight) return fitView(lastFit?.b || {x:0,z:0,w:20,h:20},width,height)
    viewportWidth=width
    viewportHeight=height
    renderer.setSize(width,height)
    Object.assign(camera,{left:-width*viewportUnit,right:width*viewportUnit,
      top:height*viewportUnit,bottom:-height*viewportUnit})
    camera.updateProjectionMatrix()
    draw()
  }
  return {
    clearModels,
    build(items,outline,draft,selectedId,environment,coverage=[],roof=null) {
      currentCoverage=coverage
      const models=items.filter(item=>item.modelUrl)
      roofMode=Boolean(roof?.modeled && models.length)
      indoors=items.some(item=>item.indoor)
      blocks.visible=neighbors.visible=!roofMode
      skywalks.visible=!roofMode && !indoors
      canvas.dataset.roof=roofMode?'model':'off'
      const existing=new Map(fragments.children.map(g=>[g.userData.layoutId,g]))
      const reuse=models.length && models.length===existing.size && models.every(m=>existing.get(m.id)?.userData.layoutUrl===layoutKey(m.modelUrl))
      clear(reuse)
      base.visible=!models.length
      base.material.opacity=.9
      if (reuse) for (const m of models) placeFloorModel(existing.get(m.id),m,elevationOf(m),!roofMode)
      else if (models.length) loadModels(models)
      if (roofMode || indoors) {
        walkDraw++
        skywalks.visible=false
      } else drawWalks()
      for (const s of environment) solid(s.polygon,null,s.storeys ? levelBase(s.id,s.storeys) : 9,0,0xc0cfd3,s.id,true)
      const ground = items.length ? Math.min(...items.map(elevationOf)) : 0
      canvas.dataset.elevation=ground
      const floorShells=items.some(item=>item.kind==='floor' && item.shell)
      if (outline.length >= 3 && !floorShells) {
        solid(outline,null,.16,models.length ? ground-.22 : ground-.1,floorColor)
      }
      const modelElevations=models.map(elevationOf)
      const hasModelAt=el=>modelElevations.some(my=>Math.abs(my-el)<0.5)
      labelAnchors = []
      for (const item of items) {
        if (item.modelUrl) continue
        if (!item.center && !(item.polygon?.length >= 3)) continue
        let anchorX, anchorZ
        if (item.center) [anchorX, anchorZ] = item.center
        else {
          anchorX = item.polygon.reduce((s, p) => s + p[0], 0) / item.polygon.length
          anchorZ = item.polygon.reduce((s, p) => s + p[1], 0) / item.polygon.length
        }
        if (item.storeys && item.polygon) {
          for (let n=0;n<item.storeys;n++) {
            const y=levelBase(item.id,n)
            solid(item.polygon,null,levelBase(item.id,n+1)-y-.4,y,item.tint,item.id)
          }
          if (item.name) labelAnchors.push({ name: item.name, x: anchorX, y: levelBase(item.id, item.storeys) + 0.8, z: anchorZ, selected: item.id === selectedId })
          continue
        }
        const feature=regional.get(item.id)
        const el=elevationOf(item)
        const isFloorSlab=item.kind==='floor' && item.polygon?.length>=3
        const height = isFloorSlab
          ? (hasModelAt(el) ? 0.28 : 0.34)
          : (feature?.height || (item.parentId==='skyway'?1.2:!item.polygon?.length ? 5 : item.kind === 'floor' ? 0.5 : item.kind === 'area' ? 0.2 : item.indoor ? 2.8 : /^d\d$/.test(item.id)?17.1:item.id==='mall'?29:8))
        const color = item.shell ? floorColor :
          item.id === selectedId ? 0x17ac8c : item.tint || (item.indoor ? 0xa8c7da : 0xb2cec7)
        const y = isFloorSlab ? el - 0.34 : (item.kind==='area' ? Math.max(0,el) : el)
        solid(item.polygon,item.center,height,y,item.id===selectedId?color:feature?'#'+feature.color:item.parentId==='skyway'?0xe77331:color,item.id)
        if (item.name && !item.shell) labelAnchors.push({ name: item.name, x: anchorX, y: y + height + 0.6, z: anchorZ, selected: item.id === selectedId })
      }
      labelAnchors.sort((a, b) => (b.selected ? 1 : 0) - (a.selected ? 1 : 0))
      for (const region of coverage) if (!models.length && region.polygon?.length>=3) {
        solid(region.polygon,null,.035,elevationOf(region)+.04,0x478df5,null,false,blocks)
      }
      if (draft.length >= 3) solid(draft,null,3,ground+0.05,0xf0b05b)
      draw()
    },
    fit:fitView,
    resize:resizeViewport,
    zoom(factor) {
      camera.zoom = THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
      camera.updateProjectionMatrix()
      draw()
    },
    showRegion(visible) {
      region.visible=Boolean(visible)
      draw()
    },
    destroy() {
      disposed = true
      walkDraw++
      map.dispose()
      base.geometry.dispose()
      base.material.dispose()
      region.geometry.dispose()
      region.material.dispose()
      controls.dispose()
      clear()
      disposeObject(skywalks)
      skywalks.clear()
      for (const material of sharedMaterials) material.dispose()
      sharedMaterials.clear()
      meshMaterials.clear()
      lineMaterials.clear()
      labelLayer.remove()
      hint3d.remove()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
