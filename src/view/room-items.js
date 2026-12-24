import * as T from 'three'

const OVERLAY_SELECTOR = '#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],#printDialog[open]'
const occluded = () => typeof document === 'undefined' || document.hidden ||
  !!document.querySelector?.(OVERLAY_SELECTOR)

// C3 is exported in world coordinates, batched by material. Split only the
// index buffers so movable parts share the original normals, UVs and vertices.
export function roomItems(scene, grip, redraw, message, hud, gesture) {
  const items = []
  function item(name,x,y,z,angle=0) {
    const group = new T.Group()
    group.name = name
    group.position.set(x,y,z)
    scene.add(group)
    const entry = {
      name,group,home:group.position.clone(),angle,open:false,
      anchor:new T.Vector3(x,Math.max(.58,y+.18),z),
      radius:angle ? .92 : .72,
    }
    items.push(entry)
    return entry
  }
  const kettle = item('水壶',5.92,1.074,.32)
  const cup = item('水杯',2.785,.877,.322)
  const pot = item('汤锅',5.261,1.045,.28)
  const book = item('书本',2.785,.919,.176)
  const mouse = item('鼠标',2.602,.84,.475)
  const jars = [item('调料罐一',6.108,1.007,.384),item('调料罐二',6.196,1,.384)]
  const doors = [
    [3.598,4.149],[4.165,4.715],[5.12,5.423],[5.439,5.742],
    [3.593,3.967],[3.973,4.342],[4.348,4.72],[4.726,5.109],[6.303,6.747],[5.79,6.27],
  ].map(([l,r],i)=>{
    const right = [1,3,6,8].includes(i)
    const label = i<4 ? `顶柜 ${i+1}` : i<8 ? `地柜 ${i-3}` : i===8 ? '高柜' : '冰箱'
    const d = item(label,right?r:l,0,i<4?.448:i===7||i===8?.618:.6,right?1.36:-1.36)
    return Object.assign(d,{l,r})
  })
  const cube = new T.BoxGeometry()
  const ivory = new T.MeshStandardMaterial({color:0xe4dfd5})
  const teal = new T.MeshStandardMaterial({color:0x679d95})
  const handle = new T.Mesh(new T.TorusGeometry(.073,.012,8,24,Math.PI),teal)
  handle.rotation.z = -Math.PI/2
  handle.position.x = .095
  const spout = new T.Mesh(new T.CylinderGeometry(.027,.045,.09,18),ivory)
  spout.position.set(-.115,.045,0)
  spout.rotation.z = .84
  for (const part of [handle,spout]) {
    part.userData.item = kettle.name
    kettle.group.add(part)
  }
  function box(mat,x,y,z,w,h,d) {
    const mesh = new T.Mesh(cube,mat)
    mesh.position.set(x,y,z)
    mesh.scale.set(w,h,d)
    scene.add(mesh)
    return mesh
  }
  for (const {l,r} of doors.slice(0,4)) {
    const x = (l+r)/2
    box(ivory,x,1.91,.23,r-l,.018,.366)
    for (const side of [-1,1]) {
      const can = new T.Mesh(new T.CylinderGeometry(.048,.049,.145,20),side<0?teal:ivory)
      can.position.set(x+side*.061,1.992,.305)
      scene.add(can)
      box(ivory,can.position.x,2.067,.305,.097,.013,.097)
    }
  }
  function classify(zone,mat,x,y,z) {
    if (zone==='Kitchen') {
      if (mat==='Bespoke_white' && y>1.588 && z>.4299)
        return doors.slice(0,4).find(d=>x>d.l-.001 && x<d.r+.001)
      if (y<.72 && x>5.78 && z>.589 && ['Bespoke_steel','Bespoke_black','Bespoke_white'].includes(mat)) return doors[9]
      if (z>.579 && ['Bespoke_wood','Bespoke_black','HouseRevision_BrushedSteel'].includes(mat) && y>.111)
        return doors.slice(4,9).find(d=>x>d.l-.001 && x<d.r+.001)
    } else if (mat.startsWith('Revision_')) return pot
    else if (mat.startsWith('Refined_')) {
      if (x>5.8 && x<6.04 && y>.939 && mat!=='Refined_Wood') return kettle
      if (x>6.06 && x<6.235 && y>.939 && z>.34 && z<.427 && (mat!=='Refined_Wood'||y>1.03)) return jars[Number(x>6.154)]
      if (mat==='Refined_White' && y>.817) {
        if (x>2.72 && x<2.84 && z>.26 && z<.39) return cup
        if (x>2.68 && x<2.89 && z>.15 && z<.199) return book
        if (x>=2.549 && x<2.655 && z>.4 && z<.546) return mouse
      }
    }
  }
  for (const zone of ['Kitchen','Furnishings']) {
    const group = scene.getObjectByName(zone)
    if (!group) continue
    for (const mesh of [...group.children]) {
      const geo = mesh?.geometry, mat = mesh?.material?.name
      if (!mesh?.isMesh || !geo?.index || !mat ||
        !/^(Bespoke_|HouseRevision_BrushedSteel|Revision_|Refined_)/.test(mat)) continue
      const pos = geo.attributes.position, ids = geo.index.array
      const parts = new Map()
      for (let i=0;i<ids.length;i+=3) {
        const a=ids[i],b=ids[i+1],c=ids[i+2]
        const entry = classify(zone,mat,(pos.getX(a)+pos.getX(b)+pos.getX(c))/3,
          (pos.getY(a)+pos.getY(b)+pos.getY(c))/3,(pos.getZ(a)+pos.getZ(b)+pos.getZ(c))/3)
        if (!parts.has(entry)) parts.set(entry,[])
        parts.get(entry).push(a,b,c)
      }
      if (parts.size===1 && parts.has(undefined)) continue
      for (const [entry,indices] of parts) {
        if (!entry) continue
        const geometry = new T.BufferGeometry()
        for (const [key,attr] of Object.entries(geo.attributes)) geometry.setAttribute(key,attr)
        geometry.setIndex(indices)
        const part = new T.Mesh(geometry,mesh.material)
        part.position.copy(entry.home).negate()
        part.userData.item = entry.name
        part.receiveShadow = true
        entry.group.add(part)
      }
      if (parts.has(undefined)) geo.setIndex(parts.get(undefined))
      else {
        mesh.removeFromParent()
        geo.dispose()
      }
    }
  }
  const menu = hud.querySelector('[data-items]')
  const list = hud.querySelector('.item-list')
  const back = hud.querySelector('[data-return]')
  const water = new T.MeshBasicMaterial({color:0x80d8ee,transparent:true,opacity:.72})
  const washer = new T.Mesh(new T.CircleGeometry(.134,32),new T.MeshBasicMaterial({color:0x4997aa,transparent:true,opacity:.68}))
  washer.position.set(5.44,.404,.591)
  const stripe = new T.Mesh(new T.RingGeometry(.095,.11,24,1,0,4),ivory)
  stripe.position.z = .002
  washer.add(stripe)
  const devices = new Map()
  let spinFrame = 0
  function stopSpin() {
    cancelAnimationFrame(spinFrame)
    spinFrame = 0
  }
  function spin(now=performance.now()) {
    spinFrame = 0
    if (!washer.visible || occluded()) return
    washer.rotation.z = now*.004
    redraw()
    spinFrame = requestAnimationFrame(spin)
  }
  function startSpin() {
    if (!spinFrame && washer.visible && !occluded()) spinFrame = requestAnimationFrame(spin)
  }
  function device(label,mesh,options={}) {
    scene.add(mesh)
    mesh.visible = false
    mesh.userData.device = label
    const verbs = options.verbs || ['开启','关闭']
    const labels = options.labels || verbs.map(verb=>`${verb}${label}`)
    const button = document.createElement('button')
    button.textContent = labels[0]
    button.setAttribute('aria-pressed','false')
    list.append(button)
    button.onclick = ()=>{
      const on = !mesh.visible
      mesh.visible = on
      button.textContent = labels[Number(on)]
      button.setAttribute('aria-pressed',String(on))
      message(options.message?.(on) || `${label}已${on?'开启':'关闭'}`)
      list.hidden = true
      menu.setAttribute('aria-expanded','false')
      if (mesh===washer) {
        if (on) startSpin()
        else stopSpin()
      }
      options.onChange?.(on)
      redraw()
    }
    devices.set(label,{button,mesh,options,anchor:options.anchor || new T.Vector3()})
  }
  function tap(label,x,y,z,h) {
    const stream = new T.Mesh(new T.CylinderGeometry(.007,.012,h,12),water)
    stream.position.set(x,y,z)
    device(label,stream,{anchor:new T.Vector3(x,y,z),radius:.9})
  }

  const dropletGeometry = new T.SphereGeometry(.014,6,4)
  function createShower() {
    const group = new T.Group()
    group.name = 'ShowerWater'
    const source = new T.Vector3(4.9,1.69,2.31)
    const drops = []
    let frame = 0
    for (let i=0;i<34;i++) {
      const drop = new T.Mesh(dropletGeometry,water)
      drop.scale.set(.7+Math.random()*.5,3.2+Math.random()*1.6,.7+Math.random()*.5)
      drop.rotation.z = (Math.random()-.5)*.18
      drop.raycast = ()=>{}
      group.add(drop)
      drops.push({
        drop,phase:Math.random(),speed:.68+Math.random()*.22,
        x:(Math.random()-.5)*.15,z:(Math.random()-.5)*.09,
      })
    }
    const splash = new T.Mesh(new T.RingGeometry(.025,.095,24),new T.MeshBasicMaterial({
      color:0xb6efff,transparent:true,opacity:.28,side:T.DoubleSide,depthWrite:false,
    }))
    splash.rotation.x = -Math.PI/2
    splash.position.set(4.9,.025,1.97)
    splash.raycast = ()=>{}
    group.add(splash)
    function flow(now) {
      frame = 0
      if (!group.visible || occluded()) return
      const time = now*.001
      for (const {drop,phase,speed,x,z} of drops) {
        const t = (time*speed+phase)%1
        drop.position.set(
          source.x+x*t+Math.sin(time*4.2+phase*17)*.012*t,
          source.y-.31*t-1.27*t*t,
          source.z-.32*t+z*t,
        )
      }
      const pulse = (Math.sin(time*12)+1)/2
      splash.scale.setScalar(.82+.3*pulse)
      splash.material.opacity = .14+.2*pulse
      redraw()
      frame = requestAnimationFrame(flow)
    }
    return {
      group,
      start() { if (!frame && !occluded()) frame = requestAnimationFrame(flow) },
      stop() { cancelAnimationFrame(frame); frame = 0 },
    }
  }
  const shower = createShower()
  device('淋浴',shower.group,{
    verbs:['打开','关闭'],labels:['打开淋浴','关闭淋浴'],
    anchor:new T.Vector3(4.9,1.45,2.13),radius:1.1,
    message:on=>on?'淋浴已出水':'淋浴已关水',
    onChange:on=>on ? shower.start() : shower.stop(),
  })

  function splitToiletLid() {
    const body = scene.getObjectByName('Bathroom')?.children.find(mesh =>
      mesh.isMesh && mesh.material?.name === 'Bespoke_white' &&
      mesh.geometry.attributes.position.count>2500)
    if (!body?.geometry?.index || !body.parent) return null
    const source = body.geometry, positions = source.attributes.position, indices = source.index
    const lidIndices = [], restIndices = []
    for (let i=0;i<indices.count;i+=3) {
      const a=indices.getX(i),b=indices.getX(i+1),c=indices.getX(i+2)
      const x=(positions.getX(a)+positions.getX(b)+positions.getX(c))/3
      const y=(positions.getY(a)+positions.getY(b)+positions.getY(c))/3
      const z=(positions.getZ(a)+positions.getZ(b)+positions.getZ(c))/3
      const lid = x>5.2 && x<5.77 && y>.414 && y<.48 && z>1.76 && z<2.24
      ;(lid?lidIndices:restIndices).push(a,b,c)
    }
    if (!lidIndices.length) return null
    const slice = values => {
      const geometry = new T.BufferGeometry()
      for (const [name,attribute] of Object.entries(source.attributes))
        geometry.setAttribute(name,attribute)
      geometry.setIndex(values)
      geometry.computeBoundingSphere()
      return geometry
    }
    const restGeometry = slice(restIndices)
    const lidGeometry = slice(lidIndices)
    body.geometry = restGeometry
    const pivot = new T.Vector3(5.735,.45,1.998)
    const hinge = new T.Group()
    hinge.name = 'ToiletLid'
    hinge.position.copy(pivot)
    body.parent.add(hinge)
    const lid = new T.Mesh(lidGeometry,body.material)
    lid.position.copy(pivot).multiplyScalar(-1)
    lid.castShadow = lid.receiveShadow = true
    hinge.add(lid)
    source.dispose()
    return hinge
  }

  function createPrankHead() {
    const group = new T.Group()
    group.name = 'ToiletPrankHead'
    const skin = new T.MeshStandardMaterial({color:0xf1ad82,roughness:.72})
    const hair = new T.MeshStandardMaterial({color:0x36a878,roughness:.8})
    const eye = new T.MeshStandardMaterial({color:0xffffff,roughness:.42})
    const dark = new T.MeshStandardMaterial({color:0x24353c,roughness:.55})
    const nose = new T.MeshStandardMaterial({color:0xf06d4a,roughness:.6})
    const sphere = new T.SphereGeometry(1,20,14)
    function part(material,x,y,z,sx,sy,sz) {
      const mesh = new T.Mesh(sphere,material)
      mesh.position.set(x,y,z)
      mesh.scale.set(sx,sy,sz)
      mesh.castShadow = true
      group.add(mesh)
      return mesh
    }
    part(skin,0,.2,0,.19,.205,.175)
    for (const side of [-1,1]) {
      part(skin,0,.2,side*.185,.06,.072,.048)
      part(eye,-.181,.235,side*.068,.027,.055,.048)
      part(dark,-.207,.231,side*.064,.012,.029,.024)
      part(hair,-.035,.393,side*.092,.075,.06,.09)
    }
    part(hair,.01,.405,0,.105,.055,.11)
    part(nose,-.213,.168,0,.066,.054,.06)
    part(dark,-.184,.105,0,.018,.034,.135)
    for (const side of [-1,1]) part(eye,-.205,.108,side*.032,.012,.025,.027)
    group.scale.setScalar(.001)
    group.visible = false
    return {
      group,
      dispose() {
        group.removeFromParent()
        sphere.dispose()
        for (const material of new Set([skin,hair,eye,dark,nose])) material.dispose()
      },
    }
  }

  const toiletLid = splitToiletLid()
  let toiletHead = null
  function ensureToiletHead() {
    toiletHead ??= createPrankHead()
    if (!toiletHead.group.parent) scene.add(toiletHead.group)
    return toiletHead.group
  }
  function clearToiletHead() {
    toiletHead?.dispose()
    toiletHead = null
  }
  const toiletState = new T.Group()
  let toiletTarget = 0, toiletValue = 0, toiletFrame = 0, toiletLast = 0
  function toiletTick(now) {
    toiletFrame = 0
    const dt = Math.min(.05,(now-toiletLast)/1000)
    toiletLast = now
    const step = (toiletTarget ? 1.45 : 1.15)*dt
    toiletValue = toiletTarget > toiletValue
      ? Math.min(toiletTarget,toiletValue+step)
      : Math.max(toiletTarget,toiletValue-step)
    if (toiletLid)
      toiletLid.rotation.z = -1.18*T.MathUtils.smoothstep(toiletValue,0,.54)
    const t = T.MathUtils.clamp((toiletValue-.27)/.73,0,1)
    const c = 1.55
    const spring = 1+(c+1)*Math.pow(t-1,3)+c*Math.pow(t-1,2)
    if (toiletHead) {
      const head = toiletHead.group
      head.visible = t>.005
      head.scale.setScalar(Math.max(.001,t))
      head.position.set(5.47,.17+.55*spring,1.998)
      head.rotation.z = -.16*t+Math.sin(now*.012)*.08*t
      head.rotation.y = Math.sin(now*.007)*.09*t
    }
    redraw()
    if (Math.abs(toiletTarget-toiletValue)>.001) toiletFrame = requestAnimationFrame(toiletTick)
    else if (!toiletTarget) clearToiletHead()
  }
  function setToilet(on) {
    toiletTarget = Number(on)
    if (on) ensureToiletHead()
    if (!toiletFrame) {
      toiletLast = performance.now()
      toiletFrame = requestAnimationFrame(toiletTick)
    }
  }
  device('马桶',toiletState,{
    verbs:['打开','关闭'],labels:['打开马桶盖','合上马桶盖'],
    anchor:new T.Vector3(5.48,.67,1.998),radius:1.08,
    message:on=>on?'马桶盖打开，里面弹出了一个搞怪脑袋':'马桶盖已合上',
    onChange:setToilet,
  })
  let held
  function refresh() {
    back.hidden = !held
    back.textContent = held ? `放回${held.name}` : ''
    for (const entry of items) {
      entry.button.textContent = (entry.angle ? entry.open?'关闭':'打开' : held===entry?'放回':'拿起') + entry.name
    }
  }
  function putBack() {
    if (!held) return
    scene.add(held.group)
    held.group.position.copy(held.home)
    held = null
    refresh()
    redraw()
  }
  function use(entry) {
    gesture()
    list.hidden = true
    menu.setAttribute('aria-expanded','false')
    message(entry.button.textContent)
    if (entry.angle) {
      entry.open = !entry.open
      cancelAnimationFrame(entry.frame)
      entry.frame = 0
      const start = performance.now(), from = entry.group.rotation.y
      function tick(now) {
        const t = T.MathUtils.smoothstep(now-start,0,440)
        entry.group.rotation.y = T.MathUtils.lerp(from,entry.open?entry.angle:0,t)
        redraw()
        if (t<1) entry.frame = requestAnimationFrame(tick)
        else entry.frame = 0
      }
      entry.frame = requestAnimationFrame(tick)
    } else {
      const drop = held===entry
      putBack()
      if (!drop) {
        held = entry
        grip.add(entry.group)
        entry.group.position.set(entry===kettle?-.119:-.046,.03,-.055)
      }
    }
    refresh()
    redraw()
  }
  for (const entry of items) {
    entry.button = document.createElement('button')
    entry.button.onclick = ()=>use(entry)
    entry.button.disabled = !entry.group.children.length
    list.append(entry.button)
  }
  tap('厨房水龙头',4.15,.958,.2,.48)
  tap('洗手池',3.96,.926,1.995,.15)
  device('洗衣机',washer,{
    anchor:new T.Vector3(5.44,.55,.56),radius:.83,
    labels:['打开洗衣机','关闭洗衣机'],
  })
  menu.onclick = ()=>{
    list.hidden = !list.hidden
    menu.setAttribute('aria-expanded',String(!list.hidden))
  }
  back.onclick = () => { putBack(); gesture() }
  refresh()
  function stopToilet() {
    cancelAnimationFrame(toiletFrame)
    toiletFrame = 0
    toiletTarget = toiletValue = 0
    if (toiletLid) toiletLid.rotation.z = 0
    clearToiletHead()
    const entry = devices.get('马桶')
    if (entry) {
      entry.mesh.visible = false
      entry.button.textContent = entry.options.labels?.[0] || '打开马桶盖'
      entry.button.setAttribute('aria-pressed','false')
    }
  }
  function stopCabinets() {
    for (const entry of items) {
      if (!entry.angle) continue
      cancelAnimationFrame(entry.frame)
      entry.frame = 0
      entry.open = false
      entry.group.rotation.y = 0
    }
  }
  function syncLoops() {
    if (occluded()) {
      stopSpin()
      shower.stop()
    } else {
      if (washer.visible) startSpin()
      if (shower.group.visible) shower.start()
    }
  }
  document.addEventListener('visibilitychange',syncLoops)
  document.addEventListener('openzgca-visibility',syncLoops)
  function targets() {
    const result = []
    for (const entry of items) {
      if (!entry.group.children.length || held===entry) continue
      result.push({
        name:entry.name,point:entry.anchor,radius:entry.radius,
        label:()=>entry.button.textContent,
        run:()=>use(entry),
      })
    }
    for (const [name,{mesh,options,anchor}] of devices) {
      const labels = options.labels || (options.verbs || ['开启','关闭']).map(verb=>`${verb}${name}`)
      result.push({
        name,point:anchor,radius:options.radius || .85,
        label:()=>labels[Number(mesh.visible)],
        run:()=>devices.get(name).button.click(),
      })
    }
    return result
  }
  return {putBack,close() { list.hidden=true; menu.setAttribute('aria-expanded','false') },
    stop() {
      putBack()
      stopSpin()
      shower.stop()
      for (const name of ['洗衣机','淋浴','厨房水龙头','洗手池']) {
        const entry = devices.get(name)
        if (entry?.mesh.visible) entry.button.click()
      }
      stopToilet()
      stopCabinets()
      refresh()
      redraw()
    },
    device(name) { devices.get(name)?.button.click() },
    on(name) { return !!devices.get(name)?.mesh.visible },
    targets,
    pick(name) { const entry=items.find(item=>item.name===name); if (entry) use(entry) }}
}
