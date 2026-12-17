import { createElement, MousePointer2, RectangleHorizontal, Pentagon, Check, Magnet,
  Undo2, Redo2, Trash2, Plus, Minus, Maximize } from 'lucide'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { loadContribution, dispose } from './view/explorer.js'
import './space-plan.css'
import outdoorMap from './outdoor.webp'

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
  let marker, marking = false, noWebGL = false
  let outdoor = false, pickingSpot = false, frame, reports = [], environment = []
  let items = [], outline = [], selectedId, editable = false, focusKey = Symbol()
  let w = 0, h = 0, cx = 0, cz = 0, scale = 1, fitted = true, snap = true
  let view, spatial = false, tool = 'select', draft = [], pending = [], hover, gesture
  let past = [], future = [], anchors = []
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
    if (spatial) view.fit(b,w,h)
    render()
  }
  function zoom(factor, at = [w/2,h/2], fixed = world(at)) {
    fitted = false
    if (spatial) return view.zoom(factor)
    scale = THREE.MathUtils.clamp(scale*factor,0.001,4000)
    cx = fixed[0]-(at[0]-w/2)/scale
    cz = fixed[1]-(at[1]-h/2)/scale
    render()
  }
  function setView(next) {
    if (next === spatial || (next && (marking || pickingSpot))) return
    if (next && !view) {
      try { view = createModel(model,select,status) }
      catch {
        status.textContent = '当前设备无法显示三维视图'
        status.hidden = false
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
      view.build(items,outline,draft,selectedId,environment)
      view.fit(bounds(),w,h)
    } else view?.clearModels()
    render()
  }
  function select(id) {
    selectedId = id
    for (const b of floors.children) b.setAttribute('aria-pressed',b.dataset.id === id)
    if (spatial && !id.startsWith('pin-')) view.build(items,outline,draft,id,environment)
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
    if (points.length && !THREE.ShapeUtils.area(points.map(([x,z]) => new THREE.Vector2(x,z)))) return
    save({draft:points,pending:[],tool:'select'})
  }
  function finish() {
    if (tool === 'poly' && pending.length >= 3) commit(pending)
  }
  function point(at, skip = -1) {
    const p = world(at)
    if (snap) {
      let hit, best = 10/scale
      for (const v of [...anchors,...pending,...draft.filter((_,i) => i !== skip)]) {
        const d = distance(v,p)
        if (d < best) { best = d; hit = v }
      }
      if (hit) return hit
    }
    const step = snap ? gridStep(scale)/5 : 0.001
    return p.map(v => +((Math.round(v/step)*step).toFixed(4)))
  }
  function render() {
    buttons['2D'].setAttribute('aria-pressed',!spatial)
    buttons['3D'].setAttribute('aria-pressed',spatial)
    buttons['3D'].disabled = marking || pickingSpot || noWebGL
    tools.hidden = !editable || spatial
    if (spatial || !w || !h) return
    plane.dataset.tool = marking ? 'mark' : tool
    for (const id of ['select','rect','poly']) buttons[id].setAttribute('aria-pressed',tool === id)
    buttons.snap.setAttribute('aria-pressed',snap)
    buttons.finish.disabled = tool !== 'poly' || pending.length < 3
    buttons.undo.disabled = !past.length
    buttons.redo.disabled = !future.length
    buttons.clear.disabled = !draft.length && !pending.length
    const step = gridStep(scale), px = step*scale, [ox,oy] = screen([0,0])
    plane.style.backgroundSize = `${px}px ${px}px,${px}px ${px}px,${px/5}px ${px/5}px,${px/5}px ${px/5}px`
    plane.style.backgroundPosition = `${ox % px}px ${oy % px}px`
    scaleBar.style.width = `${px}px`
    scaleBar.textContent = `${+step.toPrecision(3)} m`
    const fragment = document.createDocumentFragment()
    const path = points => points.map(p => screen(p).join(',')).join(' ')
    plane.classList.toggle('sp-outdoor',outdoor)
    if (outdoor) {
      const [x,y] = screen([-550,-330])
      svgNode('image',{href:outdoorMap,x,y,width:1100*scale,height:640*scale,'pointer-events':'none'},fragment)
    }
    if (outline.length >= 3) svgNode('polygon',{points:path(outline),class:'sp-outline'},fragment)
    const labels = []
    const ordered = [...items].sort((a,b) => Number(a.id === selectedId)-Number(b.id === selectedId))
    for (const item of ordered) {
      const poly = item.polygon || []
      if (poly.length < 3 && !item.center) continue
      const active = item.id === selectedId
      const g = svgNode('g',{'data-item':item.id,class:`sp-item sp-${item.kind}${active?' sp-selected':''}${item.indoor?' sp-indoor':''}`},fragment)
      if (item.tint) g.style.setProperty('--item-tint',item.tint)
      svgNode('title',{},g,item.name)
      const b = extent(poly), [x,y] = screen(item.center || [b.x,b.z])
      if (poly.length >= 3) svgNode('polygon',{points:path(poly)},g)
      else svgNode('circle',{cx:x,cy:y,r:7},g)
      labels.push({x,y:y+(poly.length>=3?0:19),active,name:item.name || item.id,issues:item.issueCount || 0})
    }
    const occupied = []
    for (const {x,y,active,name,issues} of labels.sort((a,b) => Number(b.active)-Number(a.active))) {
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
        svgNode('circle',{cx:x,cy:y,r:line && !i ? 6 : 4.5,'data-vertex':i,class:'sp-vertex'},fragment)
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
    const index = event.target.dataset.vertex
    let type = event.button === 1 || event.shiftKey ? 'pan' : marking ? 'mark' : tool
    if (type === 'select' && index != null) type = 'vertex'
    gesture = {type,at,id,index:Number(index),cx,cz,origin:point(at)}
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
    } else if (tool !== 'select' || g?.type === 'vertex') hover = point(at,g?.index)
    else return
    render()
  }
  plane.onpointerup = event => {
    if (!touches.delete(event.pointerId) || !gesture) return
    const g = gesture, at = local(event), p = point(at,g.index)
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
      if (pending.length >= 3 && distance(at,screen(pending[0])) < 12) finish()
      else if (!pending.some(v => !distance(v,p))) save({draft,pending:[...pending,p],tool})
    }
    render()
  }
  plane.onpointercancel = () => { touches.clear(); gesture = hover = null; render() }
  plane.onpointerleave = () => { if (!gesture && hover) { hover = null; render() } }
  plane.ondblclick = finish
  root.onkeydown = event => {
    if (!editable || spatial) return
    if (event.key === 'Escape') changeTool('select')
    else if (event.key === 'Enter' && event.target === plane) finish()
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) travel(future,past)
      else travel(past,future)
    }
  }
  const resize = new ResizeObserver(() => {
    w = root.clientWidth
    h = root.clientHeight
    if (w && h && (fitted || spatial)) fit()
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
      const reset = focusKey !== data.focusKey || editable !== nextEdit || marking !== Boolean(data.marking)
      focusKey = data.focusKey
      editable = nextEdit
      marking = Boolean(data.marking)
      marker = data.marker
      outdoor = Boolean(data.outdoor)
      pickingSpot = Boolean(data.pickingSpot)
      frame = data.frame
      environment = data.environment || []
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
        b.title = item.name
        b.dataset.id = item.id
        b.textContent = `${item.level}F`
        b.setAttribute('aria-pressed',item.id === selectedId)
        b.onclick = () => select(item.id)
        return b
      }))
      const wasSpatial = spatial
      if (pickingSpot) setView(false)
      else if (reset) setView(!editable && !marking && (levels.length>1 || items.some(s=>s.modelUrl)))
      if (spatial && wasSpatial) view.build(items,outline,draft,selectedId,environment)
      if (reset) fit()
      else render()
    },
    destroy() {
      resize.disconnect()
      view?.destroy()
      root.remove()
    },
  }
}

function createModel(container, select, status) {
  const renderer = new THREE.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const canvas = renderer.domElement
  container.append(canvas)
  const scene = new THREE.Scene(), blocks = new THREE.Group(), neighbors = new THREE.Group()
  const fragments = new THREE.Group()
  scene.add(fragments)
  renderer.localClippingEnabled = true
  const camera = new THREE.OrthographicCamera()
  const controls = new OrbitControls(camera,canvas)
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN
  controls.zoomToCursor = true
  canvas.onauxclick = event => event.preventDefault()
  controls.maxPolarAngle = Math.PI*0.48
  controls.minZoom = 0.2
  controls.maxZoom = 100
  const light = new THREE.DirectionalLight(0xffffff,2.1)
  light.position.set(-5,9,6)
  scene.add(blocks,neighbors,new THREE.HemisphereLight(0xffffff,0xb5c3cf,1.8),light)
  const draw = () => renderer.render(scene,camera)
  let disposed = false
  const map = new THREE.TextureLoader().load(outdoorMap, () => { if (!disposed) draw() })
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy())
  const base = new THREE.Mesh(new THREE.PlaneGeometry(1100,640),
    new THREE.MeshBasicMaterial({map,alphaTest:.1}))
  base.rotation.x = -Math.PI/2
  base.position.set(0,-.18,-10)
  scene.add(base)
  controls.addEventListener('change',draw)
  const ray = new THREE.Raycaster()
  let start
  canvas.onpointerdown = e => { start = e.isPrimary && e.button===0 && !e.shiftKey && !e.ctrlKey && !e.metaKey ? [e.clientX,e.clientY] : null }
  canvas.onpointercancel = () => { start = null }
  canvas.onpointerup = e => {
    if (!start || distance(start,[e.clientX,e.clientY])>4) return
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera)
    const model = ray.intersectObjects(fragments.children,true).find(hit=>hit.point.y<=hit.object.userData.slice)
    if (model) return select(model.object.userData.pin)
    const hit = ray.intersectObjects(blocks.children,false).find(hit => hit.object.userData.id)
    if (hit) select(hit.object.userData.id)
  }
  let generation=0
  function clearModels() {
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
        const group=await loadContribution(item.modelUrl)
        if (token!==generation) return dispose(group)
        const [x,z]=item.center, y=item.elevation ?? 0
        group.position.set(x,y,z)
        group.rotation.y=THREE.MathUtils.degToRad(item.yaw)
        // Clip above door height for a readable floor cutaway without modifying the GLB.
        const slice=y+2.15
        const planes=[new THREE.Plane(new THREE.Vector3(0,-1,0),slice)]
        group.traverse(o=>{
          if (!o.isMesh) return
          o.userData.pin=item.id
          o.userData.slice=slice
          for (const mat of [o.material].flat()) mat.clippingPlanes=planes
        })
        fragments.add(group)
        draw()
      } catch (error) { console.warn('室内模型加载失败',error) }
    }))
    if (token!==generation) return
    canvas.dataset.loaded=fragments.children.length
    status.textContent=fragments.children.length===items.length?'局部重建 · 位置待校准':'部分模型加载失败，请刷新'
  }
  function clear() {
    clearModels()
    for (const group of [blocks,neighbors]) {
      group.traverse(obj => { obj.geometry?.dispose(); obj.material?.dispose() })
      group.clear()
    }
  }
  function solid(poly,center,depth,y,color,id,ghost=false) {
    const geometry = poly?.length >= 3
      ? new THREE.ExtrudeGeometry(new THREE.Shape(poly.map(([x,z]) => new THREE.Vector2(x,-z))),
        {depth,bevelEnabled:false}).rotateX(-Math.PI/2)
      : new THREE.CylinderGeometry(depth/3,depth/3,depth,16).translate(center[0],depth/2,center[1])
    const mesh = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color,roughness:0.8,
      transparent:ghost,opacity:ghost ? .54 : 1,depthWrite:!ghost}))
    mesh.position.y = y
    mesh.userData.id = id
    const context = !id && ghost
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),new THREE.LineBasicMaterial({color:context ? 0xacc0c2 : 0x547572})))
    if (context) neighbors.add(mesh)
    else blocks.add(mesh)
  }
  return {
    clearModels,
    build(items,outline,draft,selectedId,environment) {
      clear()
      const models=items.filter(item=>item.modelUrl)
      base.visible=!models.length
      if (models.length) loadModels(models)
      for (const s of environment) solid(s.polygon,null,s.storeys ? s.storeys*3.5 : 9,0,0xc0cfd3,null,true)
      const elevation = item => item.elevation ?? ((item.level ?? 1)-1)*3.5
      const ground = items.length ? Math.min(...items.map(elevation)) : 0
      if (outline.length >= 3) solid(outline,null,0.08,ground-0.1,0xf2f6f6)
      const stacked = items.filter(s=>s.kind==='floor').length>1
      for (const item of items) {
        if (item.modelUrl) continue
        if (!item.center && !(item.polygon?.length >= 3)) continue
        if (item.storeys && item.polygon) {
          for (let n=0;n<item.storeys;n++) solid(item.polygon,null,3.1,n*3.5,item.tint,item.id)
          continue
        }
        const height = !item.polygon?.length ? 5 : item.kind === 'floor' ? 0.5 : item.kind === 'area' ? 0.2 : item.indoor ? 2.8 : 8
        const color = item.id === selectedId ? 0x17ac8c : item.tint || (item.indoor ? 0xa8c7da : 0xb2cec7)
        const y = stacked && item.kind==='floor' ? (item.level-1)*8 : item.kind==='area' ? Math.max(0,elevation(item)) : elevation(item)
        solid(item.polygon,item.center,height,y,color,item.id,item.kind==='floor' && item.shell)
      }
      if (draft.length >= 3) solid(draft,null,3,ground+0.05,0xf0b05b)
      draw()
    },
    fit(b,w,h) {
      if (!w || !h) return
      const box = new THREE.Box3().setFromObject(blocks)
      const center = new THREE.Vector3(b.x,box.getCenter(new THREE.Vector3()).y,b.z)
      const height = box.getSize(new THREE.Vector3()).y
      const size = Math.max(8,Math.hypot(b.w,b.h,height))
      const pitch = blocks.children.some(b=>b.material.transparent) ? .57 : 1.3
      const back = new THREE.Vector3(.65,pitch,1).normalize()
      const right = new THREE.Vector3().crossVectors(camera.up,back).normalize()
      const up = new THREE.Vector3().crossVectors(back,right)
      const span = axis => Math.abs(axis.x)*b.w + Math.abs(axis.z)*b.h + Math.abs(axis.y)*height
      const unit = .58*Math.max(Math.max(8,span(right))/Math.max(60,w-80),Math.max(8,span(up))/Math.max(60,h-76))
      renderer.setSize(w,h)
      Object.assign(camera,{left:-w*unit,right:w*unit,top:h*unit,bottom:-h*unit,near:0.01,far:4000,zoom:1})
      camera.position.copy(center).addScaledVector(back,Math.max(1200,size))
      camera.updateProjectionMatrix()
      controls.target.copy(center)
      controls.update()
      draw()
    },
    zoom(factor) {
      camera.zoom = THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom)
      camera.updateProjectionMatrix()
      draw()
    },
    destroy() {
      disposed = true
      map.dispose()
      base.geometry.dispose()
      base.material.dispose()
      controls.dispose()
      clear()
      renderer.dispose()
    },
  }
}
