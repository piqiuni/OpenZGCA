import * as T from 'three'
import { createIcons, ArrowUpFromLine, PersonStanding, LocateFixed, DoorOpen, Lightbulb, LampCeiling, House, LogOut, Gamepad2, Armchair, BedSingle, PackageOpen, SlidersHorizontal, LampDesk, Blinds, Wind, AirVent, Speaker, ShowerHead, Sunrise, Moon } from 'lucide'
import { devices } from './smart-state.js'
import { createWalker } from './walker.js'
import { roomItems } from './room-items.js'
import { deskGames } from './desk-games.js'
import './room-walk.css'

// Floor plan in metres, with a small clearance around the viewer.
export function canStand(x,z,open,entry=false) {
  if (x>=7.61) return x<=9.45 && z>=-.06 && z<=2.64
  if (x>7.03) return entry && z>=.79 && z<=1.02
  if (entry && x>6.28 && z>1.02) return false
  if (x < .17 || x > 7.03 || z < .17 || z > 2.405) return false
  if (x < .96 && z > 1.65) return false
  if (x < 3.75) {
    if (x > .68 && z > 1.16) return false
    if (x > 1.6 && x < 3.46 && z < .83) return false
    if (x > 1.94 && x < 2.64 && z < .92) return false
  }
  if (x > 3.44 && z < .79) return false
  if (z <= 1.12) return true
  if (z < 1.6) return open && x > 4.84 && x < 5.18
  return x > 4.4 && x < 5.08
}

function landing(scene) {
  const hall = new T.Group()
  hall.visible = false
  scene.add(hall)
  const cube = new T.BoxGeometry()
  function block(color,x,y,z,w,h,d) {
    const mesh = new T.Mesh(cube,new T.MeshStandardMaterial({color}))
    mesh.position.set(x,y,z)
    mesh.scale.set(w,h,d)
    hall.add(mesh)
    return mesh
  }
  const wall=0xe8ebe6, base=0x648882, trim=0x364d50
  block(0x9baba9,8.53,-.05,1.29,2.18,.1,3.07)
  block(wall,8.53,2.55,1.29,2.18,.1,3.07)
  for (const z of [-.28,2.86]) {
    block(wall,8.53,1.25,z,2.18,2.5,.1)
    block(base,8.53,.45,z<0?-.22:2.8,2.18,.9,.02)
  }
  block(wall,9.67,1.25,1.29,.1,2.5,3.1)
  block(base,9.61,.45,1.29,.02,.9,3.1)
  for (const z of [.36,1.26]) block(trim,7.46,1.05,z,.055,2.1,.05)
  block(trim,7.46,2.1,.81,.055,.06,.95)
  block(0x44565a,7.74,.005,.81,.56,.01,.95)
  const label=document.createElement('canvas')
  label.width=384
  label.height=192
  const ctx=label.getContext('2d')
  ctx.fillStyle='#135e57'
  ctx.fillRect(0,0,384,192)
  ctx.fillStyle='white'
  ctx.font='bold 102px sans-serif'
  ctx.fillText('C3',26,130)
  ctx.font='48px sans-serif'
  ctx.fillText('宿舍',230,117)
  const map = new T.CanvasTexture(label)
  map.colorSpace=T.SRGBColorSpace
  const plaque = new T.Mesh(new T.PlaneGeometry(.36,.18),new T.MeshBasicMaterial({map}))
  plaque.rotation.y=Math.PI/2
  plaque.position.set(7.47,1.56,1.57)
  hall.add(plaque)
  const lamp = new T.PointLight(0xfff4dd,2.4,3.4)
  lamp.position.set(8.32,2.31,.85)
  hall.add(lamp)
  return hall
}

function bathroom(scene,avatar) {
  const door = new T.Group()
  door.name = 'BathroomSlider'
  scene.add(door)
  const trim = new T.MeshStandardMaterial({color:0x4a5456,metalness:.32,roughness:.5})
  const glass = new T.MeshStandardMaterial({color:0xc3d8d5,roughness:.68})
  const cube = new T.BoxGeometry()
  function box(parent, material, x,y,z,w,h,d) {
    const mesh = new T.Mesh(cube,material)
    mesh.position.set(x,y,z)
    mesh.scale.set(w,h,d)
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  door.position.set(5.01,0,1.465)
  box(door,glass,0,1.03,0,.65,1.96,.024)
  for (const side of [-1,1]) {
    box(door,trim,side*.337,1.03,0,.035,2.05,.04)
    box(door,trim,0,1.03+side*1.005,0,.68,.04,.04)
    box(door,trim,-.266,1.05,side*.024,.028,.32,.028)
  }
  box(scene,trim,5.33,2.089,1.47,1.36,.048,.058)
  const front = scene.getObjectByName('CutawayFront')
  const wall = front.getObjectByName('Wall_South') || front.children.find(o => o.material?.name === 'Cutaway_Wall')
  // Only the bathroom portion of the exterior wall remains in the cutaway.
  const face = box(scene,wall.material,4.89,1.25,2.695,2.6,2.5,.24)
  const light = new T.PointLight(0xfff5de,1,2.4)
  light.position.set(4.9,2.23,1.96)
  scene.add(light)
  const target = new T.WebGLRenderTarget(384,472)
  target.texture.repeat.x = -1
  target.texture.offset.x = 1
  const reflected = new T.PerspectiveCamera(60,.606/.746,.1,12)
  reflected.rotation.y = -Math.PI/2
  const mirror = new T.Mesh(new T.PlaneGeometry(.606,.746),new T.MeshBasicMaterial({map:target.texture}))
  mirror.rotation.y = Math.PI/2
  mirror.position.set(3.87,1.475,1.905)
  scene.add(mirror)
  for (const sign of [-1,1]) {
    box(scene,trim,3.87,1.475+sign*.38,1.905,.026,.016,.638)
    box(scene,trim,3.87,1.475,1.905+sign*.311,.026,.75,.016)
  }
  mirror.onBeforeRender = function(renderer,scene,camera) {
    const {x,y,z} = camera.position
    if (x<3.9 || x>6.2 || z<1.12 || camera.getWorldDirection(direction).x>0) return
    // Position the eye behind the glass and use its edges as the near plane.
    const distance = x-3.87
    reflected.position.set(3.87-distance,y,z)
    reflected.near = distance+.002
    reflected.fov = T.MathUtils.radToDeg(2*Math.atan(.373/distance))
    reflected.setViewOffset(.606,.746,1.905-z,y-1.475,.606,.746)
    const previous = renderer.getRenderTarget()
    const visible = avatar.head.visible
    mirror.visible = false
    avatar.head.visible = true
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene,reflected)
    } finally {
      renderer.setRenderTarget(previous)
      mirror.visible = true
      avatar.head.visible = visible
    }
  }
  const direction = new T.Vector3()
  return {door,face,light}
}

export function createRoomWalk(scene,camera,host,redraw,home) {
  const hall = landing(scene)
  const passable = (x,z)=>canStand(x,z,open && slideProgress>.9,home().canEnter)
  const avatar = createWalker(scene)
  const {door,face,light} = bathroom(scene,avatar)
  host.tabIndex = -1
  const games = deskGames(scene,redraw,host,()=>{
    hud.hidden = games.active || !active
    if (active) { resize();look();host.focus({preventScroll:true}) }
  })
  const hud = document.createElement('div')
  hud.id = 'walkControls'
  hud.hidden = true
  host.after(hud)
  const button = (attr,icon,label,text='') => `<button ${attr} title="${label}" aria-label="${label}"><i data-lucide="${icon}"></i>${text}</button>`
  hud.innerHTML = `<div class="walk-stick" aria-label="移动摇杆"><b></b></div>
    <div class="walk-pad" role="group" aria-label="按住 WASD 移动">
      ${Object.entries({W:'前进',A:'左移',S:'后退',D:'右移'}).map(([key,label])=>
        `<button data-move="Key${key}" aria-pressed="false">${key}<small>${label}</small></button>`).join('')}
    </div>
    <div class="walk-motion">${button('data-view','person-standing','切换第一 / 第三人称 (V)')}
    ${button('data-jump','arrow-up-from-line','跳跃 (空格)')}</div>
    <div class="walk-actions">
    ${button('data-device="main"','lightbulb','吸顶灯','主灯')}
    ${button('data-device="hall"','lamp-ceiling','走廊筒灯','筒灯')}
    ${button('data-device="home"','house','回家','回家')}
    ${button('data-device="away"','log-out','离家','离家')}
    ${button('data-start','locate-fixed','回到入口')}</div>
    ${button('data-bath','door-open','卫生间门','<span>开门</span>')}
    ${button('data-entry hidden','door-open','入户门','<span>开门</span>')}
    <div class="walk-rest">
      ${button('data-rest="sit"','armchair','坐到书桌前 (C)','坐下')}
      ${button('data-rest="lie"','bed-single','躺到床上 (B)','躺卧')}
      ${button('data-rest="computer"','gamepad-2','使用电脑 (G)','电脑')}
      ${button('data-rest="stand" hidden','arrow-up-from-line','起身 (E)','起身')}
      ${button('data-items aria-expanded="false"','package-open','物品','物品')}
      ${button('data-quick aria-expanded="false"','sliders-horizontal','智能家居','<span>智能家居</span>')}
    </div><div class="quick-home" hidden>
      ${[['home','house','回家'],['away','log-out','离家'],['wake','sunrise','起床'],['sleep','moon','睡眠']].map(([id,icon,label])=>button(`data-device="${id}"`,icon,label,label)).join('')}
      ${Object.entries(devices).map(([id,[title,icon,label]])=>button(`data-device="${id}"`,icon,title,id==='door'?'入户门':label)).join('')}
    </div><div class="item-list" hidden></div><button data-return hidden></button><output hidden></output>`
  createIcons({icons:{ArrowUpFromLine,PersonStanding,LocateFixed,DoorOpen,Lightbulb,LampCeiling,House,LogOut,Gamepad2,Armchair,BedSingle,PackageOpen,SlidersHorizontal,LampDesk,Blinds,Wind,AirVent,Speaker,ShowerHead,Sunrise,Moon}})
  const entry = hud.querySelector('[data-entry]')
  const quick = hud.querySelector('[data-quick]')
  const shortcuts = hud.querySelector('.quick-home')
  function showQuick(visible) {
    shortcuts.hidden = !visible
    quick.setAttribute('aria-expanded',String(visible))
    if (visible) items.close()
  }
  quick.onclick=()=>showQuick(shortcuts.hidden)
  hud.querySelector('[data-items]').addEventListener('click',()=>showQuick(false))
  entry.onclick=()=>gesture('door')
  const bath = hud.querySelector('[data-bath]')
  const output = hud.querySelector('output')
  let active = false, open = false, yaw, pitch, drag, timer, frame, last
  const keys = new Set()
  const pad = hud.querySelector('.walk-pad')
  const held = new Map()
  function updateKeys() {
    keys.clear()
    for (const key of held.values()) keys.add(key)
    for (const b of pad.children) b.setAttribute('aria-pressed',String(keys.has(b.dataset.move)))
  }
  function releaseKeys() {
    held.clear()
    updateKeys()
  }
  function press(source,key) {
    if (held.has(source)) return
    if ((rest || route) && /^(Key[WASD]|ArrowLeft|ArrowRight)$/.test(key)) posture('stand')
    held.set(source,key)
    updateKeys()
    move(.025)
    animate()
  }
  const player = new T.Vector3()
  const items = roomItems(scene,avatar.grip,redraw,message,hud,gesture)
  // The camera can turn independently of the body when sitting or lying down.
  function clampLook() {
    if (rest==='lie') {
      yaw=T.MathUtils.clamp(yaw,.25,Math.PI-.25)
      pitch=T.MathUtils.clamp(pitch,-.17,1.48)
    } else if (rest==='sit') {
      yaw=T.MathUtils.clamp(yaw,-1.34,1.34)
      pitch=T.MathUtils.clamp(pitch,-1.27,1.36)
    }
  }
  let rest = '', slideProgress = 0, route, sit = 0, lie = 0, low = '', crouch = 0, prone = 0
  function controls() {
    hud.querySelector('[data-rest=stand]').hidden = !rest && !route && !low
    hud.querySelector('[data-rest=sit]').hidden = rest==='sit'
    hud.querySelector('[data-rest=lie]').hidden = rest==='lie'
    hud.querySelector('[data-jump]').hidden = !!rest
    stick.hidden = !!rest
    pad.hidden = !!rest
  }
  function posture(next) {
    showQuick(false)
    items.putBack()
    items.close()
    if (next==='computer' && rest==='sit' && !route) return games.open()
    releaseKeys()
    releaseStick()
    low = rest = ''
    route = null
    if (next!=='stand') {
      const bed = next==='lie'
      const points = []
      if (player.x>7.03) {
        if (!home().doorOpen) gesture('door')
        if (player.x>=7.61) points.push([player.x,.9])
        points.push([6.24,.9])
      }
      // Cross the bathroom threshold before turning into the clear aisle.
      else if (player.z>1.12 && player.x>4.4) {
        if (!open) toggle()
        points.push([5,Math.min(player.z,1.68)],[5,1.03])
      } else if (player.z>1.12 || player.z<.92) points.push([player.x,1.03])
      points.push([bed?2.66:2.33,bed?1.1:1.03])
      route = {points,bed,computer:next==='computer'}
    }
    controls()
    animate()
  }
  function approach(dt) {
    const {points,bed,computer} = route
    if (player.x>7.03 && !home().canEnter) return false
    if (player.x<=7.03 && player.z>1.12 && player.x>4.4 && slideProgress<.95) return false
    const [x,z] = points[0] || [player.x,player.z]
    const dx=x-player.x,dz=z-player.z,d=Math.hypot(dx,dz)
    const target = d>.04 ? Math.atan2(-dx,-dz) : bed?Math.PI/2:0
    const angle = Math.atan2(Math.sin(target-yaw),Math.cos(target-yaw))
    yaw += angle*Math.min(1,dt*9)
    pitch += ((bed && !points.length ? .48 : -.2)-pitch)*Math.min(1,dt*7)
    if (points.length) {
      const step = Math.min(d,dt*1.85)
      if (d) {
        player.x += dx*step/d
        player.z += dz*step/d
        phase += step*6.8
      }
      if (d<=step) points.shift()
      return step>0
    }
    if (Math.abs(angle)>.1) return false
    yaw = target
    rest = bed?'lie':'sit'
    if ((bed?lie:sit)===1) {
      route = null
      controls()
      if (computer) games.open()
    }
    return false
  }
  for (const b of hud.querySelectorAll('[data-rest]')) b.onclick=()=>posture(b.dataset.rest)
  const view = hud.querySelector('[data-view]')
  const stick = hud.querySelector('.walk-stick')
  const axis = new T.Vector2()
  let third = false, height = 0, speedY = 0, phase = 0, reach = 0, stickId, center
  const aliases = {ArrowUp:'KeyW',ArrowDown:'KeyS',ShiftRight:'ShiftLeft'}
  function resize() {
    const horizontal = 91 * Math.PI/180
    camera.fov = T.MathUtils.clamp(T.MathUtils.radToDeg(2*Math.atan(Math.tan(horizontal/2)/camera.aspect)),53,71)
    if (games.active) camera.fov = T.MathUtils.radToDeg(2*Math.atan(Math.max(.215,.29/camera.aspect)/.59))
    camera.updateProjectionMatrix()
  }
  function message(text) {
    output.hidden = false
    output.textContent = text
    clearTimeout(timer)
    timer = setTimeout(() => output.hidden = true, 2300)
  }
  // Probe the arm's path in the room's collision map, including the hand's width.
  function clearance(side) {
    const dx = Math.sin(yaw), dz = Math.cos(yaw)
    for (let i=0;i<=6;i++) {
      const x=player.x+side*dz*.13-dx*i*.09
      const z=player.z-side*dx*.13-dz*i*.09
      if (!passable(x,z)) return i/7
    }
    return 1
  }
  function look(moving = false) {
    if (games.active) {
      avatar.root.visible = false
      camera.position.set(2.36,1.11,.768)
      camera.lookAt(games.screen.position)
      redraw()
      return
    }
    clampLook()
    avatar.root.position.copy(player)
    const seated = rest==='sit', lying=rest==='lie'
    const s=T.MathUtils.smoothstep(sit,0,1), l=T.MathUtils.smoothstep(lie,0,1)
    avatar.root.position.y = height-.35*s-.39*crouch+.69*l
    avatar.root.position.z -= .09*s
    avatar.root.rotation.set((l-prone)*Math.PI/2,l?Math.PI/2:s?0:yaw,0,'YXZ')
    if (l) avatar.root.position.lerp(new T.Vector3(.92,.69,1.98),l)
    if (prone) {
      avatar.root.translateY(-1.25*prone)
      avatar.root.position.y = .18*prone
    }
    camera.position.copy(player)
    camera.position.z += .88*l-.09*s
    camera.position.y = 1.59 + height-.35*s-.75*l-.46*crouch-1.29*prone
    camera.rotation.set(pitch,yaw,0,'YXZ')
    avatar.root.visible = true
    let first = true
    if (third && rest) {
      first = false
      if (lying) camera.position.set(1.8,2.31,1.16)
      else camera.position.set(3.37,1.84,1.18)
      camera.lookAt(lying ? 1.8 : 2.33,lying ? .63 : .96,lying ? 1.98 : .7)
    } else if (third) {
      // Pull the camera forward before it can cross a wall in the narrow corridor.
      const dx = Math.sin(yaw), dz = Math.cos(yaw)
      let distance = 0
      for (let d=.05; d<=1.65; d+=.05) {
        if (!passable(player.x+d*dx,player.z+d*dz)) break
        distance = d
      }
      first = distance < .5
      if (!first) {
        camera.position.x += distance*dx
        camera.position.z += distance*dz
        camera.position.y = Math.min(2.29,1.59+height+distance*.38)
        camera.rotation.x = pitch - Math.min(.51,distance*.53)
      }
    }
    if (first && !l) {
      const lean = seated ? .11 : .105 + .065*T.MathUtils.smoothstep(-pitch,.6,1.51)
      const angle = seated ? 0 : yaw
      const frontX = player.x-Math.sin(angle)*lean
      const frontZ = player.z-Math.cos(angle)*lean
      if (seated || passable(frontX,frontZ)) {
        camera.position.x = frontX
        camera.position.z = frontZ
      } else {
        // Keep the eyes inside the clearance envelope beside walls and counters.
        camera.position.x -= Math.sin(angle)*.092
        camera.position.z -= Math.cos(angle)*.092
      }
    }
    avatar.pose(phase,moving,height>0,Math.sin(Math.PI*reach),first,s,pitch,camera.aspect,l,clearance,crouch,prone)
    redraw()
  }
  function start() {
    showQuick(false)
    items.close()
    releaseKeys()
    releaseStick()
    if (home().doorOpen) home().act('door')
    host.focus({preventScroll:true})
    route = null
    low = rest = ''
    sit = lie = crouch = prone = 0
    controls()
    yaw = Math.PI/2
    pitch = -.28
    player.set(8.95,0,.9)
    height = speedY = reach = 0
    camera.near = .018
    resize()
    look()
  }
  function toggle() {
    const {x,z} = player
    if (open && z > 1.12 && z < 1.61 && x > 4.63 && x < 5.4) return message('请先离开门口')
    open = !open
    bath.querySelector('span').textContent = open ? '关门' : '开门'
    bath.setAttribute('aria-pressed',open)
    gesture()
  }
  function gesture(action) {
    if (action==='door' && home().doorOpen && (player.x>6.28 && player.x<7.61 || route && player.x>7.03)) return message('请先离开入户门口')
    if (action) message(home().act(action,action==='door' && player.x>=7.44))
    reach = 1
    animate()
  }
  function jump() {
    if (rest || route || height || speedY || low || prone || crouch) return
    speedY = 2.85
    animate()
  }
  function switchView() {
    third = !third
    view.setAttribute('aria-pressed',third)
    look()
  }
  function move(dt) {
    slideProgress = T.MathUtils.clamp(slideProgress+(open?1:-1)*dt*2,0,1)
    door.position.x = 5.01+.68*T.MathUtils.smoothstep(slideProgress,0,1)
    const blend = (value,on,seconds)=>T.MathUtils.clamp(value+(on?1:-1)*dt/seconds,0,1)
    sit = blend(sit,rest==='sit',.62)
    lie = blend(lie,rest==='lie',.94)
    crouch = blend(crouch,low==='crouch',.34)
    prone = blend(prone,low==='prone',.58)
    if (route && (rest || !(sit || lie || prone || crouch || height || speedY))) {
      look(approach(dt))
      return
    }
    yaw += (Number(keys.has('ArrowLeft'))-Number(keys.has('ArrowRight')))*dt*2.15
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - axis.y
    const side = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + axis.x
    const speed = prone ? .48 : crouch ? .8 : keys.has('ShiftLeft') ? 2.55 : 1.45
    const step = rest || sit || lie ? 0 : dt*speed/Math.max(1,Math.hypot(forward,side))
    const dx = (side*Math.cos(yaw)-forward*Math.sin(yaw))*step
    const dz = (-side*Math.sin(yaw)-forward*Math.cos(yaw))*step
    const p = player, x = p.x, z = p.z
    if (passable(p.x+dx,p.z)) p.x += dx
    if (passable(p.x,p.z+dz)) p.z += dz
    const travel = Math.hypot(p.x-x,p.z-z)
    phase += travel*6.8
    reach = Math.max(0,reach-dt*1.72)
    height = Math.max(0,height+speedY*dt-4.9*dt*dt)
    if (dt > 0) speedY = height ? speedY-9.8*dt : 0
    look(travel>0)
  }
  function tick(now) {
    frame = null
    if (!active) return
    move(T.MathUtils.clamp((now-last)/1000,0,.08))
    last = now
    const changing = route || sit!==Number(rest==='sit') || lie!==Number(rest==='lie') ||
      crouch!==Number(low==='crouch') || prone!==Number(low==='prone')
    if (changing || keys.size || axis.lengthSq() || height || speedY || reach || slideProgress!==Number(open)) frame = requestAnimationFrame(tick)
  }
  function animate() {
    if (!frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  function stop() {
    releaseKeys()
    releaseStick()
    height = speedY = reach = 0
    drag = null
    cancelAnimationFrame(frame)
    frame = null
    slideProgress = Number(open)
    door.position.x = 5.01+.68*slideProgress
    if (active && yaw != null) look()
  }
  let pendingCtrl = false
  window.addEventListener('blur',()=>{ pendingCtrl=false;stop() })
  window.addEventListener('focus',()=>{ if (active) animate() })
  function keyName(e) {
    if (/^Key[WASDZ]$/.test(e.code)) return e.code
    if (/^[wasdz]$/i.test(e.key)) return 'Key'+e.key.toUpperCase()
    const code = e.code && e.code!=='Unidentified' ? e.code :
      ({87:'KeyW',65:'KeyA',83:'KeyS',68:'KeyD',90:'KeyZ'})[e.keyCode || e.which] || e.key || ''
    return aliases[code] || code
  }
  function stance(next) {
    if (height || speedY) return
    if (rest || route) posture('stand')
    low = low===next?'':next
    message(low==='prone'?'趴下':low?'蹲下':'站立')
    controls()
    animate()
  }
  window.addEventListener('keydown',e => {
    if (!e.code?.startsWith('Control')) pendingCtrl = false
    if (!active || e.altKey || e.metaKey || e.target.isContentEditable ||
        e.target.closest?.('input,textarea,select')?.getClientRects().length ||
        document.querySelector('dialog[open],body.mapping,#panel:not([hidden])')) return
    const key = keyName(e)
    if (e.ctrlKey && !key.startsWith('Control')) return
    if (games.active) return games.keydown(e,key)
    if (key==='Escape') showQuick(false)
    if (key.startsWith('Control')) { if (!e.repeat) pendingCtrl=true; return }
    if (key==='KeyZ' && !e.repeat) return stance('prone')
    if (!['KeyW','KeyA','KeyS','KeyD','ArrowLeft','ArrowRight','ShiftLeft','Space','KeyV','KeyE','KeyC','KeyB','KeyG'].includes(key)) return
    e.preventDefault()
    // A held key can resume with a repeat event after Edge returns focus.
    if (/^(Key[WASD]|ArrowLeft|ArrowRight|ShiftLeft)$/.test(key)) return press(e.code && e.code!=='Unidentified' ? e.code : key,key)
    if (e.repeat) return
    if (key === 'Space') return jump()
    if (key === 'KeyV') return switchView()
    if (key === 'KeyC') return posture(rest==='sit'?'stand':'sit')
    if (key === 'KeyB') return posture(rest==='lie'?'stand':'lie')
    if (key === 'KeyG') return posture('computer')
    if ((rest || route || low) && key === 'KeyE') return posture('stand')
    if (key === 'KeyE') return interact(0,0)
  },true)
  window.addEventListener('keyup',e => {
    if (held.delete(e.code && e.code!=='Unidentified' ? e.code : keyName(e))) updateKeys()
    if (pendingCtrl && e.code?.startsWith('Control')) {
      pendingCtrl=false
      if (active && !games.active) stance('crouch')
    }
  },true)
  for (const b of pad.children) {
    b.onpointerdown = e => {
      if (e.button!==0) return
      e.preventDefault()
      host.focus({preventScroll:true})
      b.setPointerCapture(e.pointerId)
      press(e.pointerId,b.dataset.move)
    }
    b.onlostpointercapture = e => { if (held.delete(e.pointerId)) updateKeys() }
    b.onclick = e => {
      if (e.detail!==0) return
      press(b,b.dataset.move)
      held.delete(b)
      updateKeys()
    }
  }
  function releaseStick() {
    stickId = null
    axis.set(0,0)
    stick.firstElementChild.style.transform = ''
  }
  function slide(e) {
    if (e.pointerId !== stickId) return
    const radius = center.width*.33
    axis.set((e.clientX-center.x-center.width/2)/radius,(e.clientY-center.y-center.height/2)/radius).clampLength(0,1)
    if (axis.lengthSq()<.025) axis.set(0,0)
    stick.firstElementChild.style.transform = `translate(${axis.x*radius}px,${axis.y*radius}px)`
    animate()
  }
  stick.onpointerdown = e => {
    if (route) posture('stand')
    stickId = e.pointerId
    stick.setPointerCapture(stickId)
    center = stick.getBoundingClientRect()
    slide(e)
  }
  stick.onpointermove = slide
  stick.onlostpointercapture = releaseStick
  view.onclick = switchView
  hud.querySelector('[data-jump]').onclick = jump
  hud.querySelector('[data-start]').onclick = start
  bath.onclick = toggle
  for (const b of hud.querySelectorAll('[data-device]')) b.onclick = () => gesture(b.dataset.device)
  const ray = new T.Raycaster()
  host.addEventListener('pointerdown',e => {
    if (!active || games.active || e.button !== 0) return
    host.focus({preventScroll:true})
    showQuick(false)
    items.close()
    host.setPointerCapture(e.pointerId)
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch}
  })
  host.addEventListener('pointermove',e => {
    if (drag?.id !== e.pointerId) return
    const speed = Math.PI/Math.max(460,host.clientWidth*.72)
    yaw = drag.yaw + (e.clientX-drag.x)*speed
    pitch = T.MathUtils.clamp(drag.pitch+(e.clientY-drag.y)*speed,-1.55,1.45)
    look()
  })
  host.addEventListener('pointercancel',() => drag = null)
  host.addEventListener('pointerup',e => {
    if (drag?.id !== e.pointerId) return
    const click = Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6
    drag = null
    if (!click) return
    const rect = host.getBoundingClientRect()
    interact(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
  })
  function interact(x,y) {
    if (x===0 && y===0 && !entry.hidden) return gesture('door')
    ray.setFromCamera({x,y},camera)
    const hit = ray.intersectObjects(scene.children.filter(o => o.visible && o !== avatar.root)).find(h => h.object.visible && h.object.isMesh)
    const mat = hit?.object.material?.name
    if (hit?.object.userData.item) items.pick(hit.object.userData.item)
    else if (hit?.object.userData.device) items.device(hit.object.userData.device)
    else if (hit && hit.point.x>5.12 && hit.point.x<5.75 && hit.point.y<.86 && hit.point.z<.62 && /^(metal|glass|_defaultMat)/.test(mat)) items.device('洗衣机')
    else if (mat==='HouseRevision_BrushedSteel' && hit.point.x<4.5) items.device('厨房水龙头')
    else if (mat==='Revision_Steel' && hit.point.x<4.05 && hit.point.z>1.9) items.device('洗手池')
    else if (hit?.object === games.screen || mat==='Props_Screen') posture('computer')
    else if (mat==='AC_shell') gesture('ac')
    else if (mat==='Reinforced_FFFFFF') gesture('desk')
    else if (mat?.startsWith('Props_') && hit.point.x>3) gesture('purifier')
    else if (hit && hit.point.x>5.6 && hit.point.z>1.55 && hit.point.y>2.18 && mat?.startsWith('Bespoke')) gesture('heater')
    else if (hit?.object.material?.name === 'Chair_neutral') posture('sit')
    else if (hit && hit.point.x>.8 && hit.point.x<2.8 && hit.point.z>1.4 && hit.point.y<.8) posture('lie')
    else if (hit?.object.parent === door) toggle()
    else if (hit?.object.userData.action) gesture(hit.object.userData.action)
    else if (x===0 && y===0 && !bath.hidden) toggle()
  }
  return {
    resize,
    setMode(mode) {
      games.close()
      items.stop()
      items.putBack()
      items.close()
      active = mode === 'walk'
      hall.visible = active
      games.screen.visible = active
      face.visible = !active && mode !== 'full'
      light.visible = active || mode === 'full'
      hud.hidden = !active
      document.body.classList.toggle('walking',active)
      stop()
      avatar.root.visible = false
      output.hidden = true
      if (active) start()
    },
    project() {
      const threshold = new T.Vector3(7.31,1.24,.81)
      const relative = threshold.clone().sub(camera.position)
      threshold.project(camera)
      const nearDoor = Math.abs(player.x-7.31)<.72 && Math.abs(player.z-.81)<.45
      entry.hidden = relative.dot(camera.getWorldDirection(new T.Vector3()))<=0 ||
        (!nearDoor && (relative.length()>2.3 || Math.abs(threshold.x)>.93 || Math.abs(threshold.y)>.88 || Math.abs(threshold.z)>1))
      if (!entry.hidden) {
        entry.style.left = `${nearDoor ? host.clientWidth/2 : T.MathUtils.clamp((1+threshold.x)*host.clientWidth/2,65,host.clientWidth-65)}px`
        entry.style.top = `${nearDoor ? host.clientHeight*.55 : T.MathUtils.clamp((1-threshold.y)*host.clientHeight/2,125,host.clientHeight-160)}px`
        const label = home().doorOpen?'关入户门':'开入户门'
        if (entry.lastChild.textContent!==label) entry.lastChild.textContent=label
      }
      const v = new T.Vector3(5.01,1.5,1.36)
      const offset = v.clone().sub(camera.position)
      const ahead = offset.dot(camera.getWorldDirection(new T.Vector3()))
      v.project(camera)
      const x = (1+v.x)*host.clientWidth/2, y = (1-v.y)*host.clientHeight/2
      bath.hidden = player.x>7.03 || ahead < .06 || offset.length() > 2.3 || Math.abs(v.z)>1 || x<48 || x>host.clientWidth-48 || y<90 || y>host.clientHeight-110 ||
        (host.clientWidth < 681 && x > host.clientWidth-100 && y > host.clientHeight-180)
      bath.style.left = `${x}px`
      bath.style.top = `${y}px`
    },
  }
}
