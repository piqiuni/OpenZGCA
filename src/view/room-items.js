import * as T from 'three'

// C3 is exported in world coordinates, batched by material. Split only the
// index buffers so movable parts share the original normals, UVs and vertices.
export function roomItems(scene, grip, redraw, message, hud, gesture) {
  const items = []
  function item(name,x,y,z,angle=0) {
    const group = new T.Group()
    group.name = name
    group.position.set(x,y,z)
    scene.add(group)
    const entry = {name,group,home:group.position.clone(),angle,open:false}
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
    for (const mesh of [...scene.getObjectByName(zone).children]) {
      const geo = mesh.geometry, mat = mesh.material.name
      if (!/^(Bespoke_|HouseRevision_BrushedSteel|Revision_|Refined_)/.test(mat)) continue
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
      else mesh.removeFromParent()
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
  function device(label,mesh) {
    scene.add(mesh)
    mesh.visible = false
    mesh.userData.device = label
    const button = document.createElement('button')
    button.textContent = `开启${label}`
    list.append(button)
    button.onclick = ()=>{
      mesh.visible = !mesh.visible
      button.textContent = (mesh.visible?'关闭':'开启')+label
      message(`${label}已${mesh.visible?'开启':'关闭'}`)
      list.hidden = true
      menu.setAttribute('aria-expanded','false')
      if (mesh===washer && mesh.visible) spin()
      redraw()
    }
    devices.set(label,button)
  }
  function spin() {
    if (!washer.visible) return
    washer.rotation.z = performance.now()*.004
    redraw()
    requestAnimationFrame(spin)
  }
  function tap(label,x,y,z,h) {
    const stream = new T.Mesh(new T.CylinderGeometry(.007,.012,h,12),water)
    stream.position.set(x,y,z)
    device(label,stream)
  }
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
      const start = performance.now(), from = entry.group.rotation.y
      function tick(now) {
        const t = T.MathUtils.smoothstep(now-start,0,440)
        entry.group.rotation.y = T.MathUtils.lerp(from,entry.open?entry.angle:0,t)
        redraw()
        if (t<1) entry.frame = requestAnimationFrame(tick)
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
  device('洗衣机',washer)
  menu.onclick = ()=>{
    list.hidden = !list.hidden
    menu.setAttribute('aria-expanded',String(!list.hidden))
  }
  back.onclick = () => { putBack(); gesture() }
  refresh()
  return {putBack,close() { list.hidden=true; menu.setAttribute('aria-expanded','false') },
    stop() { if (washer.visible) devices.get('洗衣机').click() },
    device(name) { devices.get(name).click() },
    pick(name) { use(items.find(entry=>entry.name===name)) }}
}
