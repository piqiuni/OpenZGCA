import * as T from 'three'
import './campus-walk.css'
import { createElement, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MousePointer2, LogOut, Hand } from 'lucide'
import { createFirstPersonMotion } from './first-person-motion.js'
import { northAzimuth } from '../maps/zgca/model/src/region-plan.js'

const clamp = T.MathUtils.clamp
const COMPASS = ['北','东北','东','东南','南','西南','西','西北']

export function createCampusWalk({ camera, canvas, host, controls, redraw, getTerrain, onChange, landmarks = [] }) {
  const hud = document.createElement('div')
  hud.id = 'campusWalkHud'
  hud.hidden = true
  hud.innerHTML = `<div class="cw-status" role="status"><b data-near>校园</b><span data-head>北</span><em data-sprint hidden>Shift 疾跑</em></div>
    <i class="cw-reticle" aria-hidden="true"></i>
    <div class="cw-pad" role="group" aria-label="第一视角移动"></div>
    <div class="cw-action" hidden></div>
    <div class="cw-tools">
      <button type="button" data-lock title="锁定鼠标视角" aria-label="锁定鼠标视角"></button>
      <button type="button" data-exit title="退出第一视角" aria-label="退出第一视角">退出步行</button>
    </div>`
  host.after(hud)
  const pad = hud.querySelector('.cw-pad')
  const actionBox = hud.querySelector('.cw-action')
  const statusNear = hud.querySelector('[data-near]'), statusHead = hud.querySelector('[data-head]'), statusSprint = hud.querySelector('[data-sprint]')
  let statusKey = '', eyeY = null, eyeAt = 0, eyeBusy = false
  const lock = hud.querySelector('[data-lock]')
  lock.append(createElement(MousePointer2))
  lock.hidden = !canvas.requestPointerLock
  hud.querySelector('[data-exit]').prepend(createElement(LogOut))
  for (const [key,icon,label] of [['KeyW',ArrowUp,'前进'],['KeyA',ArrowLeft,'左移'],['KeyS',ArrowDown,'后退'],['KeyD',ArrowRight,'右移']]) {
    const button = document.createElement('button')
    button.dataset.move = key
    button.setAttribute('aria-label',label)
    button.append(createElement(icon))
    pad.append(button)
  }
  const held = new Map(), keys = new Set()
  let active = false, drag, frame, last = 0
  const motion = createFirstPersonMotion()
  let action, people, generation = 0
  let yaw = 0, pitch = -.08, ground = 0
  let saved
  const player = new T.Vector3()
  const terrain = () => getTerrain()

  function pose() {
    return { mode:'walk',x:player.x,z:player.z,y:ground+1.68,yaw:-yaw,pitch }
  }
  function refreshAction() {
    const next = terrain()?.action?.(pose())
    const same = next?.label === action?.label && !!next?.run === !!action?.run
    action = next
    if (same) return
    actionBox.hidden = !action
    actionBox.replaceChildren()
    if (!action) return
    const title = document.createElement(action.run ? 'button' : 'span')
    title.textContent = action.label
    if (action.run) {
      title.prepend(createElement(Hand))
      title.onclick = () => interact()
    }
    actionBox.append(title)
    action.choices?.forEach((choice,i) => {
      const button = document.createElement('button')
      button.textContent = choice.name
      button.onclick = () => interact(i)
      actionBox.append(button)
    })
  }
  function interact(index) {
    const current = terrain().action?.(pose())
    const run = index == null ? current?.run : current?.choices?.[index]?.run
    if (!run) return
    run()
    animate()
  }
  function updateKeys() {
    keys.clear()
    for (const key of held.values()) keys.add(key)
    for (const button of pad.children) button.setAttribute('aria-pressed',String(keys.has(button.dataset.move)))
    updateStatus()
    if (keys.size) animate()
  }
  function releaseKeys() {
    for (const id of [...held.keys()]) {
      for (const button of pad.children) {
        if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id)
      }
    }
    held.clear()
    updateKeys()
  }
  function cancelInput() {
    motion.reset(ground)
    releaseKeys()
    if (drag) {
      if (canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id)
      drag = null
    }
    if (active) canvas.style.cursor = 'grab'
  }
  function press(source,key) {
    held.set(source,key)
    updateKeys()
  }
  function groundAt(x,z,previous=ground) {
    const height = terrain()?.walk?.(x,z,previous)
    return Number.isFinite(height) ? height : null
  }
  function nearestGround(x,z,minimum=0,feet=0) {
    x = clamp(x,-1095,1495)
    z = clamp(z,-695,795)
    const direct = minimum<=0 ? groundAt(x,z,feet) : null
    if (direct != null && (feet === 0 || Math.abs(direct-feet)<.6)) return {x,z,y:direct}
    for (let radius = Math.max(.35,minimum); radius <= 72; radius += radius < 3 ? .35 : 2) {
      for (let i = 0; i < 16; i++) {
        const angle = i*Math.PI/8
        const px = clamp(x + Math.sin(angle)*radius,-1095,1495)
        const pz = clamp(z + Math.cos(angle)*radius,-695,795)
        const y = groundAt(px,pz,feet)
        if (y != null && (feet===0 || Math.abs(y-feet)<.6)) return {x:px,z:pz,y}
      }
    }
    return null
  }
  function updateStatus() {
    let near = '', best = 160 * 160
    for (const place of landmarks) {
      const d = (place.target[0] - player.x) ** 2 + (place.target[2] - player.z) ** 2
      if (d < best) { best = d; near = place.name }
    }
    const bearing = (((northAzimuth - yaw) * 180 / Math.PI) % 360 + 360) % 360
    const head = COMPASS[Math.round(bearing / 45) % 8]
    const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const key = `${near}|${head}|${sprint}`
    if (key === statusKey) return
    statusKey = key
    statusNear.textContent = near || '校园漫步'
    statusHead.textContent = head
    statusSprint.hidden = !sprint
  }
  function show() {
    motion.applyCamera(camera,player,yaw,pitch)
    // Ease the eye over curbs and steps; larger jumps (lifts, teleports) snap.
    const now = performance.now(), raw = camera.position.y
    if (eyeY === null || Math.abs(raw-eyeY) >= .28) eyeY = raw
    else eyeY += (raw-eyeY) * (1-Math.exp(-clamp((now-eyeAt)/1000,0,.1)*12))
    if (Math.abs(raw-eyeY) < .0005) eyeY = raw
    eyeBusy = eyeY !== raw
    eyeAt = now
    camera.position.y = eyeY
    people?.placeBody(player,ground,yaw,motion)
    updateStatus()
    refreshAction()
    redraw()
  }
  function tick(now) {
    frame = null
    if (!active || document.hidden || overlayOpen()) return
    const dt = clamp((now-last)/1000,0,.1)
    last = now
    const busy = terrain().tick?.(dt,{pose:pose(),carry:dy=>{ ground += dy }})
    // terrain.walk already expands walls and railings by the visitor's radius.
    ground = motion.step(dt,keys,yaw,player,ground,groundAt)
    show()
    const nearby = people?.update(dt)
    if (keys.size || motion.moving || busy || nearby || eyeBusy) frame = requestAnimationFrame(tick)
  }
  function animate() {
    if (active && !frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }

  function start(options={}) {
    if (active || !terrain()) return false
    const target = options.target || [controls.target.x,controls.target.z]
    const authored = Array.isArray(options.walk) && options.walk.length >= 3 ? options.walk.map(Number) : null
    if (authored && authored.slice(0,3).every(Number.isFinite)) {
      const spot = nearestGround(authored[0],authored[1],0,authored[3] ?? 0)
      if (!spot) throw Error('附近没有可步行的地面')
      player.set(spot.x,0,spot.z)
      ground = spot.y
      // Map headings turn clockwise from north; Three rotates around +Y.
      yaw = -authored[2]
      pitch = Number.isFinite(options.walkPitch) ? options.walkPitch : -.08
    } else {
      const spot = nearestGround(target[0],target.length===3 ? target[2] : target[1],options.standOff || 0)
      if (!spot) throw Error('附近没有可步行的地面')
      player.set(spot.x,0,spot.z)
      ground = spot.y
      const look = options.lookAt || target
      const tx = look[0], tz = look.length === 3 ? look[2] : look[1]
      yaw = Math.abs(tx-player.x)+Math.abs(tz-player.z) > .01
        ? Math.atan2(player.x-tx,player.z-tz) : controls.getAzimuthalAngle()
      pitch = -.08
    }
    saved = {
      position:camera.position.clone(), quaternion:camera.quaternion.clone(),
      target:controls.target.clone(), fov:camera.fov, near:camera.near,
      enabled:controls.enabled,
    }
    active = true
    controls.enabled = false
    eyeY = null
    statusKey = ''
    camera.fov = camera.aspect < 1 ? 78 : 64
    camera.near = .08
    camera.updateProjectionMatrix()
    document.body.classList.add('campus-walking')
    document.getElementById('firstPerson')?.setAttribute('aria-pressed','true')
    document.getElementById('firstPerson')?.setAttribute('title','退出第一视角')
    hud.hidden = false
    cancelInput()
    host.focus({preventScroll:true})
    show()
    onChange(true)
    const token = ++generation
    import('./walk-people.js').then(({createWalkPeople})=>{
      if (token !== generation) return
      people = createWalkPeople({terrain:terrain(),camera,redraw:animate})
      animate()
    }).catch(error => console.warn('步行人物载入失败',error))
    animate()
    return true
  }
  function stop() {
    if (!active) return
    active = false
    ++generation
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    people?.dispose()
    people = null
    onChange(false)
    cancelInput()
    canvas.style.cursor = ''
    cancelAnimationFrame(frame)
    frame = null
    hud.hidden = true
    action = null
    actionBox.hidden = true
    document.body.classList.remove('campus-walking')
    const button = document.getElementById('firstPerson')
    button?.setAttribute('aria-pressed','false')
    button?.setAttribute('title','第一人称步行')
    document.dispatchEvent(new Event('campus-walk-exit'))
    if (saved) {
      camera.position.copy(saved.position)
      camera.quaternion.copy(saved.quaternion)
      camera.fov = saved.fov
      camera.near = saved.near
      camera.updateProjectionMatrix()
      controls.target.copy(saved.target)
      controls.enabled = saved.enabled
      controls.update()
    }
    redraw()
  }

  canvas.addEventListener('pointerdown',event => {
    if (!active || drag || event.button !== 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (document.pointerLockElement === canvas) return interact()
    canvas.setPointerCapture(event.pointerId)
    const rect = canvas.getBoundingClientRect()
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,yaw,pitch,width:rect.width,height:rect.height}
    canvas.style.cursor = 'grabbing'
  },true)
  canvas.addEventListener('pointermove',event => {
    if (!active || document.pointerLockElement === canvas) return
    if (!drag) {
      canvas.style.cursor = 'grab'
      return
    }
    if (drag.id !== event.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const dx = event.clientX-drag.x
    const dy = event.clientY-drag.y
    const speed = Math.PI/Math.max(600,drag.width*1.25)
    yaw = drag.yaw - dx*speed
    pitch = clamp(drag.pitch-dy*speed,-1.55,1.45)
    show()
  },true)
  const release = event => {
    if (drag?.id !== event.pointerId) return
    drag = null
    canvas.style.cursor = 'grab'
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
  }
  canvas.addEventListener('pointerup',release,true)
  canvas.addEventListener('pointercancel',release,true)
  canvas.addEventListener('lostpointercapture',release,true)
  canvas.addEventListener('pointerleave',() => { if (!drag) canvas.style.cursor = 'default' })
  lock.onclick = async () => {
    try { await canvas.requestPointerLock() }
    catch { lock.hidden = true }
  }
  document.addEventListener('pointerlockchange',()=>{
    const locked = document.pointerLockElement === canvas
    if (!active) return
    hud.classList.toggle('cw-locked',locked)
    if (active) cancelInput()
  })
  document.addEventListener('mousemove',event=>{
    if (!active || document.pointerLockElement !== canvas) return
    yaw -= event.movementX*.002
    pitch = clamp(pitch-event.movementY*.002,-1.55,1.45)
    show()
  })

  const code = event => {
    if (/^Key[WASD]$/.test(event.code)) return event.code
    return {ArrowUp:'KeyW',ArrowDown:'KeyS',ArrowLeft:'KeyA',ArrowRight:'KeyD'}[event.code] || event.code
  }
  const overlayOpen = () =>
    !!document.querySelector('dialog[open],#panel:not([hidden]),#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],body.mapping')
  window.addEventListener('keydown',event => {
    if (!active) return
    if (event.altKey || event.metaKey || event.ctrlKey ||
      event.target.closest?.('input,textarea,select')?.getClientRects().length ||
      overlayOpen()) {
      if (overlayOpen()) cancelInput()
      return
    }
    if (event.code === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      return stop()
    }
    const key = code(event)
    if (key === 'KeyE' && action?.run) {
      if (!event.repeat) interact()
      return
    }
    if (action?.choices && /^Digit[1-6]$/.test(key)) {
      if (!event.repeat) interact(Number(key.at(-1))-1)
      return
    }
    if (!['KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight'].includes(key)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    press(event.code || key,key)
  },true)
  window.addEventListener('keyup',event => {
    const source = event.code || code(event)
    if (held.delete(source)) updateKeys()
  },true)
  window.addEventListener('blur', () => { if (active) cancelInput() })
  const cancelForOverlay = () => {
    if (!active) return
    if (document.hidden || overlayOpen()) cancelInput()
    else animate()
  }
  document.addEventListener('visibilitychange', cancelForOverlay)
  document.addEventListener('openzgca-visibility', cancelForOverlay)
  document.addEventListener('openzgca-navigate', cancelForOverlay)
  hud.querySelector('[data-exit]').onclick = stop
  for (const button of pad.children) {
    button.addEventListener('pointerdown',event => {
      if (event.button !== 0) return
      event.preventDefault()
      button.setPointerCapture(event.pointerId)
      press(event.pointerId,button.dataset.move)
    })
    button.addEventListener('lostpointercapture',event => {
      if (held.delete(event.pointerId)) updateKeys()
    })
  }
  return {
    start,
    stop,
    get active() { return active },
    resize() {
      if (!active) return
      camera.fov = camera.aspect < 1 ? 78 : 64
      show()
    },
  }
}
