import * as T from 'three'
import { createElement, ArrowUpFromLine, PersonStanding, LocateFixed, DoorOpen, Lightbulb, LampCeiling, House, LogOut, Gamepad2, Armchair, BedSingle, PackageOpen, SlidersHorizontal, LampDesk, Blinds, Wind, AirVent, Speaker, ShowerHead, Sunrise, Moon, Crosshair } from 'lucide'
import { devices } from './smart-state.js'
import { createWalker } from './walker.js'
import { roomItems } from './room-items.js'
import { deskGames } from './desk-games.js'
import './room-walk.css'

function renderIcons(root, icons) {
  for (const placeholder of root.querySelectorAll('i[data-lucide]')) {
    const name = placeholder.dataset.lucide.replace(/(^|-)([a-z])/g,(_,__,letter)=>letter.toUpperCase())
    const icon = icons[name]
    if (icon) placeholder.replaceWith(createElement(icon))
  }
}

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
  const target = new T.WebGLRenderTarget(256,320)
  target.texture.repeat.x = -1
  target.texture.offset.x = 1
  const reflected = new T.PerspectiveCamera(60,.606/.746,.1,12)
  reflected.rotation.y = -Math.PI/2
  const mirror = new T.Mesh(new T.PlaneGeometry(.606,.746),new T.MeshBasicMaterial({map:target.texture}))
  mirror.rotation.y = Math.PI/2
  mirror.position.set(3.87,1.475,1.905)
  mirror.visible = false
  scene.add(mirror)
  for (const sign of [-1,1]) {
    box(scene,trim,3.87,1.475+sign*.38,1.905,.026,.016,.638)
    box(scene,trim,3.87,1.475,1.905+sign*.311,.026,.75,.016)
  }
  const direction = new T.Vector3()
  const lastMirrorPos = new T.Vector3()
  const lastMirrorDir = new T.Vector3()
  let lastMirrorTime = -Infinity
  mirror.onBeforeRender = function(renderer,scene,camera) {
    const {x,y,z} = camera.position
    camera.getWorldDirection(direction)
    if (x<3.9 || x>6.2 || z<1.12 || direction.x>0) return
    const now = performance.now()
    if (now-lastMirrorTime < 80 &&
        camera.position.distanceToSquared(lastMirrorPos) < 1e-4 &&
        direction.dot(lastMirrorDir) > .9999) return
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
      lastMirrorPos.copy(camera.position)
      lastMirrorDir.copy(direction)
      lastMirrorTime = now
    } finally {
      renderer.setRenderTarget(previous)
      mirror.visible = true
      avatar.head.visible = visible
    }
  }
  return {door,face,light,mirror}
}

export function createRoomWalk(scene,camera,host,redraw,home,onViewChange=()=>{}) {
  const hall = landing(scene)
  const passable = (x,z)=>canStand(x,z,open && slideProgress>.9,home().canEnter)
  const avatar = createWalker(scene)
  const {door,face,light,mirror} = bathroom(scene,avatar)
  const games = deskGames(scene,redraw,host,()=>{
    hud.hidden = games.active || !active
    if (active) {
      if (games.active) {
        host.style.cursor = ''
        host.classList.remove('look-dragging')
      }
      resize();look();host.focus({preventScroll:true})
    }
  })
  const hud = document.createElement('div')
  hud.id = 'walkControls'
  hud.hidden = true
  host.after(hud)
  const button = (attr,icon,label,text='') => `<button ${attr} title="${label}" aria-label="${label}"><i data-lucide="${icon}"></i>${text}</button>`
  const isTouch = matchMedia('(pointer: coarse)').matches
  hud.innerHTML = `<div class="walk-stick" aria-label="移动摇杆"><b></b></div>
    <div class="walk-pad" role="group" aria-label="按住 WASD 移动">
      ${Object.entries({W:'前进',A:'左移',S:'后退',D:'右移'}).map(([key,label])=>
        `<button data-move="Key${key}" aria-pressed="false">${key}<small>${label}</small></button>`).join('')}
    </div>
    <div class="walk-motion">${button('data-view','person-standing','切换第一 / 第三人称 (V)','<small>视角</small>')}
    <button data-freelook aria-pressed="false" title="鼠标自由视角（按 Esc 退出）" aria-label="鼠标自由视角"><i data-lucide="crosshair"></i><small>自由</small></button>
    ${button('data-jump','arrow-up-from-line','跳跃 (空格)','<small>跳</small>')}</div>
    <div class="walk-actions">
    ${button('data-device="main"','lightbulb','吸顶灯','主灯')}
    ${button('data-device="hall"','lamp-ceiling','走廊筒灯','筒灯')}
    ${button('data-device="home"','house','回家','回家')}
    ${button('data-device="away"','log-out','离家','离家')}
    ${button('data-start','locate-fixed','回到入口','<small>入口</small>')}</div>
    <div class="walk-look-zone" aria-hidden="true"></div>
    <div class="walk-interact" role="button" tabindex="0" hidden>${isTouch ? '<b class="touch-badge">点击</b>' : '<kbd>F</kbd>'}<span></span></div>
    <div class="walk-rest">
      ${button('data-rest="sit"','armchair','坐到书桌前 (C)','坐下')}
      ${button('data-rest="lie"','bed-single','躺到床上 (B)','躺卧')}
      ${button('data-rest="computer"','gamepad-2','使用电脑 (G)','电脑')}
      ${button('data-rest="stand" hidden','arrow-up-from-line','起身 (E)','起身')}
      ${button('data-items aria-expanded="false"','package-open','物品','物品')}
      ${button('data-quick aria-expanded="false"','sliders-horizontal','控制灯光、窗帘与场景','<span>家电控制</span>')}
    </div><div class="quick-home" hidden>
      ${[['home','house','回家'],['away','log-out','离家'],['wake','sunrise','起床'],['sleep','moon','睡眠']].map(([id,icon,label])=>button(`data-device="${id}"`,icon,label,label)).join('')}
      ${Object.entries(devices).map(([id,[title,icon,label]])=>button(`data-device="${id}"`,icon,title,id==='door'?'入户门':label)).join('')}
    </div><div class="item-list" hidden></div><button data-return hidden></button><output hidden></output>`
  renderIcons(hud,{ArrowUpFromLine,PersonStanding,LocateFixed,DoorOpen,Lightbulb,LampCeiling,House,LogOut,Gamepad2,Armchair,BedSingle,PackageOpen,SlidersHorizontal,LampDesk,Blinds,Wind,AirVent,Speaker,ShowerHead,Sunrise,Moon,Crosshair})
  const prompt = hud.querySelector('.walk-interact')
  const promptLabel = prompt.querySelector('span')
  const quick = hud.querySelector('[data-quick]')
  const shortcuts = hud.querySelector('.quick-home')
  const itemList = hud.querySelector('.item-list')
  const freelook = hud.querySelector('[data-freelook]')
  function showQuick(visible) {
    shortcuts.hidden = !visible
    quick.setAttribute('aria-expanded',String(visible))
    if (visible) items.close()
  }
  quick.onclick=()=>showQuick(shortcuts.hidden)
  hud.querySelector('[data-items]').addEventListener('click',()=>showQuick(false))
  const output = hud.querySelector('output')
  let active = false, open = false, yaw, pitch, drag, timer, frame, last, currentTarget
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
      yaw=T.MathUtils.clamp(yaw,-Math.PI+.25,-.25)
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
    if (player.x>7.03 && !home().canEnter) {
      if (!home().doorOpen) {
        route = null
        controls()
        message('入户门已关闭，已停止前往')
      }
      return false
    }
    if (player.x<=7.03 && player.z>1.12 && player.x>4.4 && slideProgress<.95) {
      if (!open) {
        route = null
        controls()
        message('卫生间门已关闭，已停止前往')
      }
      return false
    }
    const [x,z] = points[0] || [player.x,player.z]
    const dx=x-player.x,dz=z-player.z,d=Math.hypot(dx,dz)
    const target = d>.04 ? Math.atan2(-dx,-dz) : bed?-Math.PI/2:0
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
    const horizontal = 105 * Math.PI/180
    camera.fov = T.MathUtils.clamp(T.MathUtils.radToDeg(2*Math.atan(Math.tan(horizontal/2)/camera.aspect)),62,80)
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
    avatar.root.rotation.set((l-prone)*Math.PI/2,l?-Math.PI/2:s?0:yaw,0,'YXZ')
    if (l) avatar.root.position.lerp(new T.Vector3(2.48,.69,1.98),l)
    if (prone) {
      avatar.root.translateY(-1.25*prone)
      avatar.root.position.y = .18*prone
    }
    camera.position.copy(player)
    camera.position.z -= .09*s
    const eyeY = 1.59 + height-.35*s-.46*crouch-1.29*prone
    camera.position.set(
      T.MathUtils.lerp(camera.position.x,1.02,l),
      T.MathUtils.lerp(eyeY,.91,l),
      T.MathUtils.lerp(camera.position.z,1.98,l),
    )
    camera.rotation.set(pitch,yaw,0,'YXZ')
    avatar.root.visible = true
    let first = true
    if (third && rest) {
      first = false
      if (lying) camera.position.set(1.72,2.35,.55)
      else camera.position.set(3.37,1.84,1.18)
      camera.lookAt(lying ? 1.72 : 2.33,lying ? .63 : .96,lying ? 1.98 : .7)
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
        const eye = 1.59-.35*s-.46*crouch-1.29*prone
        camera.position.y = Math.max(.2,Math.min(2.29,eye+height+distance*.38))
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
    third = false
    view.setAttribute('aria-pressed','false')
    onViewChange(true)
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
    onViewChange(!third)
    look()
  }
  function move(dt) {
    const previousSlide = slideProgress
    slideProgress = T.MathUtils.clamp(slideProgress+(open?1:-1)*dt*2,0,1)
    door.position.x = 5.01+.68*T.MathUtils.smoothstep(slideProgress,0,1)
    if (slideProgress !== previousSlide) {
      const starts = previousSlide === 0 || previousSlide === 1
      const finishes = slideProgress === 0 || slideProgress === 1
      if (starts || finishes) redraw(true)
      else redraw()
    }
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
    const steps = Math.max(1,Math.ceil(Math.hypot(dx,dz)/.06))
    const sx = dx/steps, sz = dz/steps
    for (let i=0;i<steps;i++) {
      if (passable(p.x+sx,p.z)) p.x += sx
      if (passable(p.x,p.z+sz)) p.z += sz
    }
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
  function cancelInput() {
    for (const source of [...held.keys()]) {
      if (typeof source !== 'number') continue
      for (const button of pad.children) {
        if (button.hasPointerCapture?.(source)) button.releasePointerCapture(source)
      }
    }
    releaseKeys()
    releaseStick()
    if (drag) {
      if (host.hasPointerCapture?.(drag.id)) host.releasePointerCapture(drag.id)
      drag = null
    }
    host.classList.remove('look-dragging')
    host.style.cursor = ''
  }
  function stop() {
    cancelInput()
    height = speedY = reach = 0
    cancelAnimationFrame(frame)
    frame = null
    slideProgress = Number(open)
    door.position.x = 5.01+.68*slideProgress
    if (active && yaw != null) look()
  }
  let pendingCtrl = false
  const overlayOpen = () =>
    !!document.querySelector('dialog[open],body.mapping,#panel:not([hidden]),#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open]')
  window.addEventListener('blur',()=>{ pendingCtrl=false;stop() })
  function syncOverlay() {
    if (!active) return
    if (overlayOpen()) {
      if (document.pointerLockElement === host) document.exitPointerLock?.()
      stop()
    } else animate()
  }
  window.addEventListener('focus',syncOverlay)
  document.addEventListener('openzgca-visibility',syncOverlay)
  document.addEventListener('openzgca-navigate',()=>{
    if (!active) return
    if (document.pointerLockElement === host) document.exitPointerLock?.()
    stop()
  })
  freelook.onclick = () => {
    if (document.pointerLockElement === host) document.exitPointerLock?.()
    else host.requestPointerLock?.()
  }
  document.addEventListener('pointerlockchange',()=>{
    const locked = document.pointerLockElement === host
    freelook.setAttribute('aria-pressed',String(locked))
    if (!locked) host.style.cursor = ''
  })
  window.addEventListener('mousemove',e=>{
    if (!active || games.active || document.pointerLockElement !== host) return
    yaw -= e.movementX * .0024
    pitch = T.MathUtils.clamp(pitch - e.movementY * .0024,-1.55,1.45)
    look()
  })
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
        overlayOpen()) {
      if (overlayOpen()) cancelInput()
      return
    }
    const key = keyName(e)
    if (e.ctrlKey && !key.startsWith('Control')) return
    if (games.active) return games.keydown(e,key)
    if (key==='Escape') {
      const openMenu = !shortcuts.hidden || !itemList.hidden
      showQuick(false)
      items.close()
      if (openMenu) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      return
    }
    if (key.startsWith('Control')) { if (!e.repeat) pendingCtrl=true; return }
    if (key==='KeyZ' && !e.repeat) return stance('prone')
    if (!['KeyW','KeyA','KeyS','KeyD','ArrowLeft','ArrowRight','ShiftLeft','Space','KeyV','KeyE','KeyF','KeyC','KeyB','KeyG'].includes(key)) return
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
    if (key === 'KeyF') return activateInteraction()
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
  for (const b of hud.querySelectorAll('[data-device]')) b.onclick = () => gesture(b.dataset.device)
  const lookDirection = new T.Vector3(), screenPoint = new T.Vector3()
  const fixedTargets = [
    {
      point:new T.Vector3(7.31,1.25,.81),radius:1.85,
      label:()=>home().doorOpen?'关上入户门':'打开入户门',
      run:()=>gesture('door'),
    },
    {
      point:new T.Vector3(5.01,1.32,1.45),radius:1.32,
      label:()=>open?'关上卫生间门':'打开卫生间门',
      run:toggle,
    },
    {
      point:new T.Vector3(2.36,1.08,.31),radius:1.18,
      label:()=>'使用电脑',
      run:()=>posture('computer'),
    },
    {
      point:new T.Vector3(1.74,.71,1.98),radius:1.5,
      label:()=>'躺到床上',
      run:()=>posture('lie'),
    },
    {
      point:new T.Vector3(.48,2.2,1.02),radius:1.42,
      label:()=>'切换空调',
      run:()=>gesture('ac'),
    },
    {
      point:new T.Vector3(5.67,2.18,2),radius:1.08,
      label:()=>'切换热水器',
      run:()=>gesture('heater'),
    },
    {
      point:new T.Vector3(3.17,.82,.42),radius:1.02,
      label:()=>'切换空气净化器',
      run:()=>gesture('purifier'),
    },
  ]
  function nearestInteraction() {
    if (!active || games.active) return null
    if (rest || route || low) return {
      screenOnly:true,label:()=>'起身',run:()=>posture('stand'),
    }
    camera.getWorldDirection(lookDirection)
    let best = null, score = Infinity
    for (const target of [...fixedTargets,...items.targets()]) {
      const dx=target.point.x-player.x, dz=target.point.z-player.z
      const distance=Math.hypot(dx,dz)
      if (distance>target.radius) continue
      const range=screenPoint.copy(target.point).sub(camera.position).length()
      if (range<.04 || range>3.4) continue
      const facing=screenPoint.normalize().dot(lookDirection)
      if (facing<-.08) continue
      const next=distance/target.radius+(1-facing)*.56
      if (next<score) {
        score=next
        best=target
      }
    }
    return best
  }
  function updateInteraction() {
    currentTarget = nearestInteraction()
    if (!currentTarget) {
      prompt.hidden = true
      return
    }
    promptLabel.textContent = currentTarget.label()
    if (currentTarget.screenOnly) {
      prompt.hidden = false
      prompt.style.left = `${host.clientWidth/2}px`
      prompt.style.top = `${host.clientHeight*.56}px`
      return
    }
    screenPoint.copy(currentTarget.point).project(camera)
    if (screenPoint.z > 1) {
      prompt.hidden = true
      return
    }
    const x=(1+screenPoint.x)*host.clientWidth/2
    const y=(1-screenPoint.y)*host.clientHeight/2
    prompt.hidden = false
    prompt.style.left = `${T.MathUtils.clamp(x,62,host.clientWidth-62)}px`
    prompt.style.top = `${T.MathUtils.clamp(y,122,host.clientHeight-142)}px`
  }
  function activateInteraction() {
    currentTarget = nearestInteraction()
    currentTarget?.run()
  }
  prompt.onclick = event => { event.stopPropagation(); activateInteraction() }
  prompt.onkeydown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      activateInteraction()
    }
  }
  function requestLook() {
    if (active && !games.active) host.focus({preventScroll:true})
  }
  host.addEventListener('pointerdown',e => {
    if (!active || games.active || e.button !== 0 || e.target.closest?.('button,[role=button]')) return
    host.focus({preventScroll:true})
    const dismissed = !shortcuts.hidden || !itemList.hidden
    showQuick(false)
    items.close()
    const rect=host.getBoundingClientRect()
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch,width:rect.width,height:rect.height,
      moved:false,dismissed}
    host.setPointerCapture(e.pointerId)
    host.classList.add('look-dragging')
    e.preventDefault()
  })
  host.addEventListener('pointermove',e => {
    if (!active || games.active) return
    if (!drag) {
      host.style.cursor = 'grab'
      return
    }
    if (drag.id !== e.pointerId) return
    const dx=e.clientX-drag.x
    const dy=e.clientY-drag.y
    if (Math.hypot(dx,dy)>5) drag.moved=true
    const speed = Math.PI / Math.max(700, drag.width * 0.95)
    yaw = drag.yaw + dx*speed
    pitch = T.MathUtils.clamp(drag.pitch+dy*speed,-1.55,1.45)
    look()
  })
  const releaseLook = e => {
    if (drag?.id !== e.pointerId) return
    const tap=!drag.moved && !drag.dismissed && e.type==='pointerup'
    drag=null
    host.classList.remove('look-dragging')
    host.style.cursor=''
    if (host.hasPointerCapture(e.pointerId)) host.releasePointerCapture(e.pointerId)
    if (tap && e.type==='pointerup') activateInteraction()
  }
  host.addEventListener('pointerup',releaseLook)
  host.addEventListener('pointercancel',releaseLook)
  host.addEventListener('pointerleave',()=>{ if (!drag) host.style.cursor='' })
  return {
    resize,
    isFirstPerson: () => !third,
    setMode(mode) {
      games.close()
      items.stop()
      items.putBack()
      items.close()
      active = mode === 'walk'
      mirror.visible = active
      hall.visible = active
      games.screen.visible = active
      face.visible = !active && mode !== 'full'
      light.visible = active || mode === 'full'
      hud.hidden = !active
      document.body.classList.toggle('walking',active)
      if (!active) {
        prompt.hidden = true
        currentTarget = null
        if (document.pointerLockElement===host) document.exitPointerLock()
      }
      stop()
      avatar.root.visible = false
      output.hidden = true
      if (active) start()
    },
    project() {
      updateInteraction()
    },
    lock:requestLook,
  }
}
