import * as T from 'three'
import { useCampusForGame } from '../../view/explorer.js'
import { ground, hit } from '../../maps/zgca/model/src/walking.js'
import { release } from './scene.js'
import { createSfx } from './sfx.js'
import { landmarks, locate, distance } from './index.js'
import './runtime3d.css'

export { T, ground, hit, landmarks, locate, distance }

export function createKeyState(ctx) {
  const keys = new Set()
  ctx.on(window, 'keydown', e => {
    if (e.target?.isContentEditable || e.target?.closest?.('input,textarea,select')) return
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault()
    keys.add(e.code)
  })
  ctx.on(window, 'keyup', e => keys.delete(e.code))
  const clear = () => keys.clear()
  ctx.on(window, 'blur', clear)
  ctx.events.on('paused', clear)
  return {
    keys,
    down: (...codes) => codes.some(c => keys.has(c)),
    axis(neg, pos) { return Number(pos.some(c => keys.has(c))) - Number(neg.some(c => keys.has(c))) },
  }
}

export function bindVirtualStick(ctx, padEl) {
  const knob = padEl.querySelector('i')
  const state = { x: 0, y: 0, active: false }
  let pid = null
  const reset = () => { pid = null; state.x = 0; state.y = 0; state.active = false; knob.style.transform = '' }
  const update = e => {
    if (e.pointerId !== pid) return
    const r = padEl.getBoundingClientRect()
    const dx = e.clientX - (r.left + r.width / 2)
    const dy = e.clientY - (r.top + r.height / 2)
    const max = r.width * 0.36
    const len = Math.hypot(dx, dy) || 1
    const clamped = Math.min(max, len)
    state.x = (dx / len) * (clamped / max)
    state.y = (dy / len) * (clamped / max)
    knob.style.transform = `translate(${(dx / len) * clamped}px, ${(dy / len) * clamped}px)`
  }
  ctx.on(padEl, 'pointerdown', e => {
    if (pid !== null || e.button !== 0) return
    pid = e.pointerId
    state.active = true
    padEl.setPointerCapture(pid)
    update(e)
  })
  ctx.on(padEl, 'pointermove', update)
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    ctx.on(padEl, ev, e => { if (e.pointerId === pid) reset() })
  }
  ctx.events.on('paused', reset)
  return state
}

export async function mountCampus3D(ctx, options, build) {
  const { root, cleanup, signal } = ctx
  const stage = document.createElement('div')
  stage.className = 'zg3d'
  stage.innerHTML = `<div class="zg3d-load" role="status">正在载入真实中关村学院 3D 场景…</div><div class="zg3d-hud"></div>`
  root.replaceChildren(stage)
  const hud = stage.querySelector('.zg3d-hud')
  const loaderEl = stage.querySelector('.zg3d-load')

  const { campus, renderer, canvas } = await useCampusForGame(stage, signal)
  stage.dataset.model = 'zgca'

  // Preserve & restore campus lighting/season + fog cleanly on exit.
  const prevLighting = campus.getLighting?.() || { time: 0, season: 0 }
  const prevFogDensity = campus.scene.fog?.density
  const prevFogColor = campus.scene.fog?.color?.clone?.()
  const prevBg = campus.scene.background?.clone?.()

  if (options?.lighting) {
    campus.setLighting?.(options.lighting.time ?? prevLighting.time, options.lighting.season ?? prevLighting.season)
  }

  const group = new T.Group()
  group.name = options?.name || 'ZGCA 3D Game'
  campus.scene.add(group)

  cleanup(() => {
    group.removeFromParent()
    release(group)
    campus.setLighting?.(prevLighting.time, prevLighting.season)
    if (campus.scene.fog && prevFogColor) {
      campus.scene.fog.color.copy(prevFogColor)
      if (Number.isFinite(prevFogDensity)) campus.scene.fog.density = prevFogDensity
    }
    if (campus.scene.background && prevBg) campus.scene.background.copy(prevBg)
  })

  const camera = new T.PerspectiveCamera(options?.fov ?? 64, 1, options?.near ?? 0.12, campus.far)
  const sfx = createSfx(ctx)
  const keys = createKeyState(ctx)

  // Adaptive DPR scaler keeps frame times silky-smooth across laptops & HiDPI screens
  let renderedOnce = false
  let dprScale = 1.0
  let curW = 0, curH = 0, appliedRatio = 0
  let emaFrameMs = 16.6
  let perfCooldown = 0

  function applyResolution(forceRender = false) {
    const { clientWidth: w, clientHeight: h } = stage
    if (!w || !h || signal.aborted) return
    const maxCap = campus.lite ? 1.15 : 1.45
    const pixelCap = Math.sqrt((campus.lite ? 1150000 : 1550000) / (w * h))
    const baseRatio = Math.min(devicePixelRatio, maxCap, pixelCap)
    const ratio = Math.max(0.68, Math.round(baseRatio * dprScale * 20) / 20)
    if (w !== curW || h !== curH || Math.abs(ratio - appliedRatio) >= 0.04) {
      curW = w; curH = h; appliedRatio = ratio
      renderer.setDrawingBufferSize(w, h, ratio)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      if (forceRender && renderedOnce) {
        renderer.render(campus.scene, camera)
        hooks?.afterRender?.(0)
      }
    }
  }

  function resize() { applyResolution(true) }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(stage)
  cleanup(() => observer.disconnect())

  const bannerEl = document.createElement('div')
  bannerEl.className = 'zg3d-banner'
  hud.append(bannerEl)
  let bannerTimer = 0
  function banner(text, sec = 2.2) {
    bannerEl.textContent = text
    bannerEl.classList.add('show')
    bannerTimer = sec
  }

  const hooks = await build({
    ctx, signal, stage, hud, canvas, renderer, campus, scene: group, camera, sfx, keys, banner, T,
    ground, hit, landmarks, locate, distance,
  })
  if (signal.aborted) return

  // Guard against WebGL context loss / GPU driver reset (prevents permanent black-screen freeze)
  let contextLost = false
  ctx.on(canvas, 'webglcontextlost', e => {
    e.preventDefault()
    contextLost = true
    banner('⚠ GPU 上下文重置中，正在自动恢复画面…', 4)
  })
  ctx.on(canvas, 'webglcontextrestored', () => {
    contextLost = false
    applyResolution(true)
    banner('✓ 画面已恢复', 1.5)
  })

  let first = true
  let lastPerfT = performance.now()
  let frameNo = 0
  let tickErrors = 0
  ctx.frame(rawDt => {
    if (contextLost || signal.aborted) return
    const dt = Math.min(0.05, Math.max(0.001, Number.isFinite(rawDt) ? rawDt : 0.016))
    const now = performance.now()
    const rawMs = Math.min(100, Math.max(4, now - lastPerfT))
    lastPerfT = now
    emaFrameMs = emaFrameMs * 0.92 + rawMs * 0.08
    frameNo++

    // Adaptive resolution check every ~1.2s (never thrashes resize every frame)
    perfCooldown += dt
    if (perfCooldown > 1.2 && frameNo > 40) {
      perfCooldown = 0
      if (emaFrameMs > 24 && dprScale > 0.72) {
        dprScale = Math.max(0.72, dprScale - 0.12)
        applyResolution(false)
      } else if (emaFrameMs < 13.5 && dprScale < 1.0) {
        dprScale = Math.min(1.0, dprScale + 0.08)
        applyResolution(false)
      }
    }

    if (bannerTimer > 0) {
      bannerTimer -= dt
      if (bannerTimer <= 0) bannerEl.classList.remove('show')
    }
    try {
      hooks?.tick?.(dt)
      tickErrors = 0
    } catch (err) {
      tickErrors++
      if (tickErrors === 1) console.warn('[runtime3d] tick recovered:', err)
      if (tickErrors > 10) return
    }
    camera.updateMatrixWorld()
    // Campus animations/LOD update cleanly at 30 Hz when frame budget is tight
    if (emaFrameMs < 24 || (frameNo & 1) === 0) {
      campus.update(now * 0.001, camera)
    }
    hooks?.afterCampusUpdate?.(dt)
    renderer.render(campus.scene, camera)
    hooks?.afterRender?.(dt)
    renderedOnce = true
    if (first) {
      first = false
      loaderEl.remove()
      stage.classList.add('ready')
      // Only load heavy 570k-tri outer district if explicitly requested (prevents mid-game shader-compile stalls!)
      if (options?.fullDistrict === true) void campus.ensureFullDistrict?.()
    }
  })
}
