import * as T from 'three'
import { createElement, Navigation, LocateFixed, Timer, Gem, Flag, View, Mountain, Map } from 'lucide'
import { useCampusForGame } from '../../view/explorer.js'
import { drone, beacon, release } from './scene.js'
import { distance, landmarks } from './index.js'
import './view.css'

function controls(ctx, canvas, stick) {
  const keys = new Set()
  const touch = { x: 0, z: 0 }
  let origin
  const reset = () => {
    origin = null
    touch.x = touch.z = 0
    stick.style.transform = ''
  }
  ctx.action({
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  }, (_, e) => keys.add(e.code))
  ctx.on(window, 'keyup', e => keys.delete(e.code))
  const clear = () => { keys.clear(); reset() }
  ctx.on(window, 'blur', clear)
  ctx.events.on('paused', clear)
  function move(e) {
    if (origin?.id !== e.pointerId) return
    const dx = e.clientX - origin.x, dz = e.clientY - origin.y
    const scale = Math.max(28, Math.hypot(dx, dz))
    touch.x = dx / scale
    touch.z = dz / scale
    stick.style.transform = `translate(${touch.x * 23}px,${touch.z * 23}px)`
  }
  for (const surface of [canvas, stick.parentElement]) {
    ctx.on(surface, 'pointerdown', e => {
      if (origin || e.button !== 0) return
      const rect = surface.getBoundingClientRect()
      origin = surface === canvas ? { x: e.clientX, y: e.clientY, id: e.pointerId } :
        { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: e.pointerId }
      surface.setPointerCapture(e.pointerId)
      move(e)
    })
    ctx.on(surface, 'pointermove', move)
    for (const name of ['pointercancel', 'pointerup', 'lostpointercapture']) {
      ctx.on(surface, name, e => { if (origin?.id === e.pointerId) reset() })
    }
  }
  const held = (a, b) => Number(keys.has(a) || keys.has(b))
  return () => [
    touch.x + held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA'),
    touch.z + held('ArrowDown', 'KeyS') - held('ArrowUp', 'KeyW'),
  ]
}

export async function renderFlight(ctx, options, flight, customize) {
  const { root, cleanup, status, finish, store } = ctx
  const stage = document.createElement('div')
  stage.className = 'zg-flight'
  stage.innerHTML = `<div class="zg-flight-load" role="status">正在载入校园场景…</div>
    <div class="zg-flight-nav"><span></span></div>
    <div class="zg-flight-time"><b></b><output></output></div>
    <div class="zg-flight-pad"><i></i></div><div class="zg-flight-tools"></div>`
  root.replaceChildren(stage)
  const nav = stage.querySelector('.zg-flight-nav'), targetLabel = nav.firstElementChild
  const arrow = createElement(Navigation)
  nav.prepend(arrow)
  const meter = stage.querySelector('.zg-flight-time output')
  const score = stage.querySelector('.zg-flight-time b')
  score.before(createElement(options.ordered ? Flag : flight.points.length ? Gem : Map))
  if (flight.points.length) meter.before(createElement(Timer))
  else score.hidden = true
  const { campus, renderer, canvas } = await useCampusForGame(stage, ctx.signal)
  stage.dataset.model = 'zgca'
  const scene = new T.Group()
  scene.name = 'Play flight'
  campus.scene.add(scene)
  cleanup(() => { scene.removeFromParent(); release(scene) })
  const camera = new T.PerspectiveCamera(53, 1, .35, campus.far)
  const tools = stage.querySelector('.zg-flight-tools')
  function tool(icon, label, click) {
    const button = document.createElement('button')
    button.type = 'button'
    button.title = label
    button.setAttribute('aria-label', label)
    button.append(createElement(icon))
    tools.append(button)
    ctx.on(button, 'click', click)
    return button
  }
  let overhead = false
  const viewpoint = tool(View, '切换俯视', () => {
    overhead = !overhead
    viewpoint.replaceChildren(createElement(overhead ? Mountain : View))
    viewpoint.title = overhead ? '切换跟拍' : '切换俯视'
    viewpoint.setAttribute('aria-label', viewpoint.title)
  })
  const body = drone(scene)
  const beacons = flight.points.map(point => ({ point, ...beacon(scene, point, flight.radius, options.ordered) }))
  const { player } = flight
  const read = controls(ctx, canvas, stage.querySelector('.zg-flight-pad i'))
  if (!flight.points.length) {
    tool(LocateFixed, '返回出生点', () => flight.teleport(options.spawn ?? 'gate'))
  }
  customize?.({ ...ctx, flight, scene, camera, body, T })
  function resize() {
    const { clientWidth: width, clientHeight: height } = stage
    if (!width || !height || ctx.signal.aborted) return
    const ratio = Math.min(devicePixelRatio, campus.lite ? 1.35 : 1.75, Math.sqrt(2100000 / (width * height)))
    renderer.setDrawingBufferSize(width, height, ratio)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(stage)
  cleanup(() => observer.disconnect())
  let lastProgress = -1, lastPlace, animationTime = 0, altitude = 0, first = true
  ctx.frame(dt => {
    const [x, z] = read()
    flight.step(dt, x, z)
    animationTime += dt
    const next = flight.next()
    const nearest = next ?? landmarks.reduce((a, b) => distance(player, a) < distance(player, b) ? a : b)
    const metres = Math.round(distance(player, nearest))
    targetLabel.textContent = `${nearest.name} · ${metres} m`
    arrow.style.transform = `rotate(${Math.atan2(nearest.x - player.x, player.z - nearest.z) - Math.PI / 4}rad)`
    if (flight.points.length) {
      const time = options.seconds ? `${Math.max(0, Math.ceil(options.seconds - flight.elapsed))} s` : `${flight.elapsed.toFixed(1)} s`
      meter.textContent = time
      if (flight.collected !== lastProgress) {
        lastProgress = flight.collected
        score.textContent = `${flight.collected} / ${flight.points.length}`
        if (lastProgress) score.animate([{transform:'scale(1.25)'},{transform:'scale(1)'}], {duration:360})
        status(`${options.ordered ? '检查点' : '已收集'} ${flight.collected}/${flight.points.length}`)
      }
    } else {
      meter.textContent = `${Math.round(player.x)}, ${Math.round(player.z)}`
      if (nearest.id !== lastPlace) {
        lastPlace = nearest.id
        status(`附近地标：${nearest.name}`)
      }
    }
    body.position.set(player.x, 31 + Math.sin(animationTime * 3) * .35, player.z)
    if (x || z) {
      const angle = Math.atan2(-x, -z) - body.rotation.y
      body.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-dt * 13))
    }
    body.rotation.x = T.MathUtils.damp(body.rotation.x, x || z ? -.16 : 0, 8, dt)
    for (const rotor of body.userData.rotors) rotor.rotation.y += dt * 34
    for (const { point, group, ring, gem } of beacons) {
      group.visible = flight.pending.has(point) && (!options.ordered || point === next)
      ring.material.color.setHex(point === next ? 0xff5c1e : 0x00bb9a)
      ring.material.emissive.copy(ring.material.color)
      gem.rotation.y = animationTime * 1.6
      gem.position.y = 4.5 + Math.sin(animationTime * 3)
    }
    altitude = T.MathUtils.damp(altitude, overhead ? 1 : 0, 7, dt)
    camera.position.set(player.x, 53 + altitude * 67, player.z + 35 - altitude * 23)
    camera.lookAt(player.x, 28, player.z - 21 + altitude * 18)
    camera.updateMatrixWorld()
    campus.update(performance.now() * .001, camera)
    renderer.render(campus.scene, camera)
    if (first) {
      first = false
      stage.querySelector('.zg-flight-load').remove()
      stage.classList.add('ready')
      void campus.ensureFullDistrict?.()
    }
    if (!flight.result) return
    if (flight.result === 'timeout') {
      finish(`时间到，已收集 ${flight.collected}/${flight.points.length}`)
      return
    }
    const record = 'bestSeconds:' + JSON.stringify([options.spawn, options.targets, options.speed, options.radius, options.ordered, options.seconds])
    const best = Math.min(flight.elapsed, store.get(record, Infinity))
    store.set(record, best)
    finish(`${options.ordered ? '冲线' : '全部收集'} · 用时 ${flight.elapsed.toFixed(1)} 秒 · 最佳 ${best.toFixed(1)} 秒`)
  })
}
