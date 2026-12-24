import * as T from 'three'
import './campus-walk.css'

const eyeHeight = 1.68
const bodyRadius = .28
const stepSize = .2
const clamp = T.MathUtils.clamp

export function createCampusWalk({ camera, canvas, host, controls, redraw, getTerrain }) {
  const hud = document.createElement('div')
  hud.id = 'campusWalkHud'
  hud.hidden = true
  hud.innerHTML = `<div class="cw-look-zone" aria-hidden="true"></div>
    <div class="cw-pad" role="group" aria-label="第一视角移动">
      ${[['KeyW','W','前进'],['KeyA','A','左移'],['KeyS','S','后退'],['KeyD','D','右移']]
        .map(([key,letter,label]) => `<button type="button" data-move="${key}" aria-label="${label}">${letter}</button>`).join('')}
    </div>
    <div class="cw-hint" role="note"><span>拖动画面转向 · WASD / 方向键移动 · Esc 退出</span>
      <button type="button" data-hint-close title="关闭提示" aria-label="关闭提示">×</button></div>
    <button type="button" class="cw-exit" data-exit title="退出第一视角" aria-label="退出第一视角">退出</button>`
  host.after(hud)
  const pad = hud.querySelector('.cw-pad')
  const hint = hud.querySelector('.cw-hint')
  const hintClose = hint.querySelector('[data-hint-close]')
  const held = new Map(), keys = new Set()
  let active = false, drag, frame, last = 0
  let hintDismissed = false
  let yaw = 0, pitch = -.08, ground = 0
  let saved
  const player = new T.Vector3()
  const terrain = () => getTerrain()

  function inLookZone() {
    return true
  }
  function updateKeys() {
    keys.clear()
    for (const key of held.values()) keys.add(key)
    for (const button of pad.children) button.setAttribute('aria-pressed',String(keys.has(button.dataset.move)))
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
    releaseKeys()
    if (drag) {
      if (canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id)
      drag = null
    }
    canvas.style.cursor = 'default'
  }
  function press(source,key) {
    held.set(source,key)
    updateKeys()
  }
  function groundAt(x,z,previous=ground) {
    const height = terrain()?.walk?.(x,z,previous)
    return Number.isFinite(height) ? height : null
  }
  function surfaceAt(x,z,previous=ground) {
    const center = groundAt(x,z,previous)
    if (center == null) return null
    let checkDiagonals = false
    for (const i of [0,2,4,6]) {
      const angle=i*Math.PI/4
      const height=groundAt(x+Math.cos(angle)*bodyRadius,z+Math.sin(angle)*bodyRadius,center)
      if (height == null || Math.abs(height-center)>.72) return null
      if (Math.abs(height-center)>.15) checkDiagonals = true
    }
    if (checkDiagonals) {
      for (const i of [1,3,5,7]) {
        const angle=i*Math.PI/4
        const height=groundAt(x+Math.cos(angle)*bodyRadius,z+Math.sin(angle)*bodyRadius,center)
        if (height == null || Math.abs(height-center)>.72) return null
      }
    }
    return center
  }
  function nearestGround(x,z,minimum=0) {
    x = clamp(x,-1095,1495)
    z = clamp(z,-695,795)
    const direct = minimum<=0 ? surfaceAt(x,z,0) ?? groundAt(x,z,0) : null
    if (direct != null) return {x,z,y:direct}
    for (let radius = Math.max(2,minimum); radius <= 72; radius += 2) {
      for (let i = 0; i < 16; i++) {
        const angle = i*Math.PI/8
        const px = clamp(x + Math.sin(angle)*radius,-1095,1495)
        const pz = clamp(z + Math.cos(angle)*radius,-695,795)
        const y = surfaceAt(px,pz,0) ?? groundAt(px,pz,0)
        if (y != null) return {x:px,z:pz,y}
      }
    }
    return {x,z,y:0}
  }
  function show() {
    camera.position.set(player.x,ground+eyeHeight,player.z)
    camera.rotation.set(pitch,yaw,0,'YXZ')
    redraw()
  }
  function step(dt) {
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'))
    const side = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
    if (!forward && !side) return
    const length = Math.hypot(forward,side)
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 9.5 : 5.2
    const distance = dt*speed/Math.max(1,length)
    const dx = (side*Math.cos(yaw)-forward*Math.sin(yaw))*distance
    const dz = (-side*Math.sin(yaw)-forward*Math.cos(yaw))*distance
    const steps = Math.max(1,Math.ceil(Math.hypot(dx,dz)/stepSize))
    const sx = dx/steps, sz = dz/steps
    for (let i=0;i<steps;i++) {
      const xHeight = surfaceAt(player.x+sx,player.z,ground)
      if (xHeight != null) {
        player.x += sx
        ground = xHeight
      }
      const zHeight = surfaceAt(player.x,player.z+sz,ground)
      if (zHeight != null) {
        player.z += sz
        ground = zHeight
      }
    }
  }
  function tick(now) {
    frame = null
    if (!active) return
    step(clamp((now-last)/1000,0,.05))
    last = now
    show()
    if (keys.size) frame = requestAnimationFrame(tick)
  }
  function animate() {
    if (!frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }

  function start(options={}) {
    if (active || !terrain()) return false
    const target = options.target || [controls.target.x,controls.target.z]
    const authored = Array.isArray(options.walk) && options.walk.length >= 3 ? options.walk.map(Number) : null
    if (authored && authored.slice(0,3).every(Number.isFinite)) {
      player.set(authored[0],0,authored[1])
      ground = Number.isFinite(authored[3])
        ? authored[3]
        : (groundAt(player.x,player.z,0) ?? nearestGround(player.x,player.z).y)
      yaw = authored[2]
      pitch = Number.isFinite(options.walkPitch) ? options.walkPitch : -.08
    } else {
      const spot = nearestGround(target[0],target.length===3 ? target[2] : target[1],options.standOff || 0)
      player.set(spot.x,0,spot.z)
      ground = spot.y
      const look = options.lookAt || target
      const tx = look[0], tz = look.length === 3 ? look[2] : look[1]
      yaw = Math.abs(tx-player.x)+Math.abs(tz-player.z) > .01
        ? Math.atan2(player.x-tx,player.z-tz) : controls.getAzimuthalAngle()+Math.PI
      pitch = -.08
    }
    saved = {
      position:camera.position.clone(), quaternion:camera.quaternion.clone(),
      target:controls.target.clone(), fov:camera.fov, near:camera.near,
      enabled:controls.enabled,
    }
    active = true
    controls.enabled = false
    camera.fov = 66
    camera.near = .08
    camera.updateProjectionMatrix()
    document.body.classList.add('campus-walking')
    document.getElementById('firstPerson')?.setAttribute('aria-pressed','true')
    document.getElementById('firstPerson')?.setAttribute('title','退出第一视角')
    hud.hidden = false
    hint.hidden = hintDismissed
    cancelInput()
    host.focus({preventScroll:true})
    show()
    return true
  }
  function stop() {
    if (!active) return
    active = false
    cancelInput()
    canvas.style.cursor = ''
    cancelAnimationFrame(frame)
    frame = null
    hud.hidden = true
    document.body.classList.remove('campus-walking')
    const button = document.getElementById('firstPerson')
    button?.setAttribute('aria-pressed','false')
    button?.setAttribute('title','第一视角进入')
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
    if (!active || drag || event.button !== 0 || !inLookZone(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    canvas.setPointerCapture(event.pointerId)
    const rect = canvas.getBoundingClientRect()
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,yaw,pitch,width:rect.width,height:rect.height}
    canvas.style.cursor = 'grabbing'
  },true)
  canvas.addEventListener('pointermove',event => {
    if (!active) return
    if (!drag) {
      canvas.style.cursor = inLookZone(event) ? 'grab' : 'default'
      return
    }
    if (drag.id !== event.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const dx = event.clientX-drag.x
    const dy = event.clientY-drag.y
    const speed = Math.PI/Math.max(1200,drag.width*1.45)
    yaw = drag.yaw + dx*speed
    pitch = clamp(drag.pitch+dy*speed,-1.55,1.45)
    show()
  },true)
  const release = event => {
    if (drag?.id !== event.pointerId) return
    drag = null
    canvas.style.cursor = inLookZone(event) ? 'grab' : 'default'
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
  }
  canvas.addEventListener('pointerup',release,true)
  canvas.addEventListener('pointercancel',release,true)
  canvas.addEventListener('pointerleave',() => { if (!drag) canvas.style.cursor = 'default' })

  const code = event => {
    if (/^Key[WASD]$/.test(event.code)) return event.code
    return {ArrowUp:'KeyW',ArrowDown:'KeyS',ArrowLeft:'KeyA',ArrowRight:'KeyD'}[event.code] || event.code
  }
  const overlayOpen = () =>
    !!document.querySelector('dialog[open],#panel:not([hidden]),#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],body.mapping')
  window.addEventListener('keydown',event => {
    if (!active || event.altKey || event.metaKey || event.ctrlKey ||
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
    if (!['KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight'].includes(key)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    press(event.code || key,key)
  },true)
  window.addEventListener('keyup',event => {
    const source = event.code || code(event)
    if (held.delete(source)) updateKeys()
  },true)
  window.addEventListener('blur', cancelInput)
  const cancelForOverlay = () => { if (active && overlayOpen()) cancelInput() }
  document.addEventListener('openzgca-visibility', cancelForOverlay)
  document.addEventListener('openzgca-navigate', cancelForOverlay)
  hintClose.onclick = () => {
    hintDismissed = true
    hint.hidden = true
  }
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
    resize() { if (active) show() },
  }
}
