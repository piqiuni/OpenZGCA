import { defineTemplate } from '../shared/define.js'
import { mountCampus3D, bindVirtualStick } from '../../campus/runtime3d.js'
import { c8Center, c8Angle, c8Size, c8OpenWindows, c8Point } from '../../../maps/zgca/model/src/c8-plan.js'
import { FpvDrone, FPV_DT, RATE_PRESETS, pollGamepad } from '../../engines/fpv/physics.js'
import { buildFpvQuad } from '../../engines/fpv/quad.js'
import { FpvAudio } from '../../engines/fpv/audio.js'
import { drawBetaflightOsd } from '../../engines/fpv/osd.js'
import config from './config.json' with { type: 'json' }
export { config }

const c8World = (u, y, v) => {
  const [x, z] = c8Point(u, v)
  return { x, y, z }
}

const southWin = c8OpenWindows[0]
const eastWin = c8OpenWindows[1]
const westWin = c8OpenWindows[2]

const GATES = [
  { x: 10, y: 12, z: 10, r: 4.6, label: '东门 V6 廊架起飞门', indoor: false },
  { x: 8, y: 11, z: -28, r: 4.6, label: 'C5 下沉广场俯冲门', indoor: false },
  { x: southWin.point[0] + southWin.normal[0] * 14, y: 16.0, z: southWin.point[1] + southWin.normal[1] * 14, r: 4.3, label: 'C8 四楼南窗进近门', indoor: false },
  { x: southWin.point[0], y: 15.85, z: southWin.point[1], r: 3.4, label: '★ 穿窗飞入 C8 四楼南窗!', indoor: true },
  { ...c8World(0, 15.8, 3), r: 3.1, label: 'C8-4F 室内大厅门 1', indoor: true },
  { ...c8World(-12, 15.8, -2), r: 3.1, label: 'C8-4F 室内会议区门 2', indoor: true },
  { x: westWin.point[0], y: 15.85, z: westWin.point[1], r: 3.4, label: '★ 穿出 C8 四楼西窗!', indoor: false },
  { x: -78, y: 13, z: -130, r: 5.2, label: '西侧足球场回旋门', indoor: false },
  { x: 46, y: 14, z: -50, r: 5.0, label: '空中连廊下穿门', indoor: false },
  { x: eastWin.point[0] + eastWin.normal[0] * 14, y: 16.0, z: eastWin.point[1] + eastWin.normal[1] * 14, r: 4.4, label: 'C8 东窗彩蛋返程门', indoor: false },
  { x: 12, y: 10, z: 18, r: 5.0, label: '东门终点冲线', indoor: false },
]

function buildC8FourthFloorInterior(T, scene, signal) {
  const g = new T.Group()
  g.name = 'C8-4F FPV Interior'
  const [w, d] = c8Size
  g.position.set(c8Center[0], 13.94, c8Center[1])
  g.rotation.y = -c8Angle

  const floorMat = new T.MeshStandardMaterial({ color: 0xd6cdc0, roughness: 0.65 })
  const ceilMat = new T.MeshStandardMaterial({ color: 0xe6edf4, roughness: 0.8 })
  const colMat = new T.MeshStandardMaterial({ color: 0xb6b0a6, roughness: 0.7 })
  const stripMat = new T.MeshBasicMaterial({ color: 0xf8fbff })
  const floor = new T.Mesh(new T.PlaneGeometry(w - 0.8, d - 0.8), floorMat)
  floor.rotation.x = -Math.PI / 2; floor.position.y = 0.04
  const ceil = new T.Mesh(new T.PlaneGeometry(w - 0.8, d - 0.8), ceilMat)
  ceil.rotation.x = Math.PI / 2; ceil.position.y = 4.35
  g.add(floor, ceil)

  for (const lx of [-20, 0, 20]) {
    const pt = new T.PointLight(0xfff6e5, 8, 30)
    pt.position.set(lx, 3.6, 0)
    g.add(pt)
    for (const lz of [-7, 7]) {
      const bar = new T.Mesh(new T.BoxGeometry(12, 0.08, 0.35), stripMat)
      bar.position.set(lx, 4.28, lz)
      g.add(bar)
    }
  }
  for (const cx of [-18, -6, 8, 20]) {
    for (const cz of [-7.5, 7.5]) {
      const col = new T.Mesh(new T.BoxGeometry(0.75, 4.3, 0.75), colMat)
      col.position.set(cx, 2.15, cz)
      g.add(col)
    }
  }
  const glassWallMat = new T.MeshStandardMaterial({ color: 0x99d6ea, transparent: true, opacity: 0.25, roughness: 0.1 })
  for (const px of [-14, 14]) {
    const gw = new T.Mesh(new T.BoxGeometry(0.14, 3.6, 11), glassWallMat)
    gw.position.set(px, 1.8, -8.5)
    g.add(gw)
  }

  // Modern workstations & monitors along north bay
  const deskMat = new T.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.5 })
  const screenMat = new T.MeshBasicMaterial({ color: 0x38bdf8 })
  for (let i = 0; i < 6; i++) {
    const dx = -22 + i * 8.5
    const desk = new T.Mesh(new T.BoxGeometry(3.2, 0.76, 1.2), deskMat)
    desk.position.set(dx, 0.38, -10.5)
    const mon = new T.Mesh(new T.BoxGeometry(0.95, 0.54, 0.06), screenMat)
    mon.position.set(dx, 1.08, -10.8)
    g.add(desk, mon)
  }

  // Load real public C8 meeting room GLB inside C8 4F east bay
  import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => {
    if (signal.aborted) return
    const loader = new GLTFLoader()
    loader.load('/templates/meeting-c8.glb', gltf => {
      if (signal.aborted) return
      const m = gltf.scene
      const box = new T.Box3().setFromObject(m)
      const size = box.getSize(new T.Vector3())
      const center = box.getCenter(new T.Vector3())
      const s = Math.min(1, 13 / Math.max(size.x, size.z, 1))
      m.scale.setScalar(s)
      m.position.set(16 - center.x * s, 0.05 - box.min.y * s, 4 - center.z * s)
      g.add(m)
    }, undefined, () => {})
  }).catch(() => {})

  scene.add(g)

  // Glowing LED FPV frames around all 3 physically opened C8 4F windows
  for (const win of c8OpenWindows) {
    const frame = new T.Group()
    frame.position.set(win.point[0], win.y, win.point[1])
    frame.lookAt(win.point[0] + win.normal[0], win.y, win.point[1] + win.normal[1])
    const col = win.id === 'south' ? 0x22d3ee : win.id === 'west' ? 0xf59e0b : 0x34d399
    const mat = new T.MeshBasicMaterial({ color: col })
    const hw = win.w / 2, hh = win.h / 2
    const topB = new T.Mesh(new T.BoxGeometry(win.w, 0.16, 0.25), mat); topB.position.y = hh
    const botB = topB.clone(); botB.position.y = -hh
    const leftB = new T.Mesh(new T.BoxGeometry(0.16, win.h, 0.25), mat); leftB.position.x = -hw
    const rightB = leftB.clone(); rightB.position.x = hw
    frame.add(topB, botB, leftB, rightB)
    scene.add(frame)
  }
}

function insideC8FourthFloor(x, y, z) {
  if (y < 13.8 || y > 18.5) return false
  const dx = x - c8Center[0], dz = z - c8Center[1]
  const c = Math.cos(c8Angle), s = Math.sin(c8Angle)
  const u = dx * c + dz * s
  const v = -dx * s + dz * c
  return Math.abs(u) < c8Size[0] / 2 - 0.3 && Math.abs(v) < c8Size[1] / 2 - 0.3
}

function nearC8OpenWindow(x, y, z) {
  if (y < 13.9 || y > 18.0) return false
  for (const w of c8OpenWindows) {
    if (Math.hypot(x - w.point[0], z - w.point[1]) < w.w * 0.56) return true
  }
  return false
}

export async function mountCampusFpv(ctx, settings) {
  return mountCampus3D(ctx, {
    name: 'ZGCA Betaflight FPV',
    lighting: { time: Math.max(0, Math.min(2, Number(settings.timeOfDay ?? 1))), season: 0 },
    fov: 96,
    near: 0.06,
  }, ({ hud, scene, camera, keys, banner, T, ground, hit, signal, canvas }) => {
    const tiltRad = T.MathUtils.degToRad(Math.max(0, Math.min(45, Number(settings.cameraTilt ?? 24))))
    const speedScale = Math.max(0.6, Math.min(1.6, Number(settings.speedScale) || 1))

    buildC8FourthFloorInterior(T, scene, signal)

    // Real 5-inch Carbon Freestyle FPV Quadcopter + Betaflight Physics + 4-Motor Acoustic Synth
    const drone = new FpvDrone()
    drone.mode = settings.flightMode === 'acro' ? 'acro' : 'angle'
    const quad = buildFpvQuad()
    scene.add(quad)

    const fpvAudio = new FpvAudio()
    let audioAwake = false, muted = false
    const wakeAudio = () => {
      if (audioAwake || muted) return
      audioAwake = true
      fpvAudio.start()
    }
    ctx.on(window, 'keydown', wakeAudio)
    ctx.on(canvas, 'pointerdown', wakeAudio)
    ctx.events.on('paused', () => fpvAudio.setMuted(true))
    ctx.events.on('running', () => fpvAudio.setMuted(muted))
    ctx.cleanup(() => fpvAudio.dispose())

    // Glowing racing gates
    const gateMeshes = GATES.map((g, idx) => {
      const next = GATES[(idx + 1) % GATES.length]
      const grp = new T.Group()
      grp.position.set(g.x, g.y, g.z)
      grp.lookAt(next.x, next.y, next.z)
      const col = g.indoor ? 0x22d3ee : 0xff6b2b
      const ring = new T.Mesh(new T.TorusGeometry(g.r * 0.72, 0.16, 10, 36), new T.MeshBasicMaterial({ color: col }))
      grp.add(ring)
      scene.add(grp)
      return { grp, ring }
    })

    // Betaflight Goggles OSD Canvas + HUD
    const osdCanvas = document.createElement('canvas')
    osdCanvas.className = 'zg3d-osd'
    osdCanvas.width = 960
    osdCanvas.height = 540
    const osd = osdCanvas.getContext('2d')

    let rateKey = 'freestyle'
    let chaseView = false
    let nextGate = 0, elapsed = 0, inC8 = false, finished = false, acc = 0
    let freestyleScore = 0, trickBanner = '', trickTimer = 0

    const top = document.createElement('div')
    top.className = 'zg3d-top'
    top.innerHTML = `<div class="zg3d-card">
      <div class="zg3d-stat"><small>空速</small><strong data-spd class="accent">0 km/h</strong></div>
      <div class="zg3d-stat"><small>高度 ALT</small><strong data-alt>12.0 m</strong></div>
      <div class="zg3d-stat"><small>穿越门</small><strong data-gate class="warn">0 / ${GATES.length}</strong></div>
      <div class="zg3d-stat"><small>花飞分 / 计时</small><strong data-time>0 · 0.0 s</strong></div>
    </div>
    <div class="zg3d-tools">
      <button type="button" class="zg3d-btn ${drone.mode === 'angle' ? 'active' : ''}" data-fm="angle">自稳 Angle</button>
      <button type="button" class="zg3d-btn ${drone.mode === 'horizon' ? 'active' : ''}" data-fm="horizon">半自稳 Horizon</button>
      <button type="button" class="zg3d-btn ${drone.mode === 'acro' ? 'active' : ''}" data-fm="acro">纯手动 Acro</button>
      <button type="button" class="zg3d-btn" data-rates>Rates: ${RATE_PRESETS[rateKey].label}</button>
      <button type="button" class="zg3d-btn" data-cam>视角: FPV 眼镜</button>
      <button type="button" class="zg3d-btn warn" data-c8>直飞 C8 开窗 (T)</button>
      <button type="button" class="zg3d-btn" data-mute>🔊</button>
    </div>`
    const bottom = document.createElement('div')
    bottom.className = 'zg3d-bottom'
    bottom.innerHTML = `<div class="zg3d-pad" aria-label="姿态摇杆"><i></i></div>
      <div class="zg3d-hint">W/S 前进俯仰 · A/D 滚转横移 · Q/E 偏航 · Space/Shift 油门升降 · 支持 USB 遥控器/手柄 · T 瞬移 C8 四楼开窗 · C 切换追尾机模</div>
      <div class="zg3d-touch-actions">
        <button type="button" class="zg3d-btn active" data-up>加推爬升</button>
        <button type="button" class="zg3d-btn" data-down>降油下降</button>
      </div>`
    hud.append(osdCanvas, top, bottom)

    const spdEl = top.querySelector('[data-spd]')
    const altEl = top.querySelector('[data-alt]')
    const gateEl = top.querySelector('[data-gate]')
    const timeEl = top.querySelector('[data-time]')
    const stick = bindVirtualStick(ctx, bottom.querySelector('.zg3d-pad'))
    let tUp = false, tDown = false
    const hold = (el, f) => {
      ctx.on(el, 'pointerdown', () => { wakeAudio(); f(true) })
      ctx.on(el, 'pointerup', () => f(false))
      ctx.on(el, 'pointercancel', () => f(false))
    }
    hold(bottom.querySelector('[data-up]'), v => { tUp = v })
    hold(bottom.querySelector('[data-down]'), v => { tDown = v })

    function warpToC8Window() {
      wakeAudio()
      drone.reset(
        southWin.point[0] + southWin.normal[0] * 18,
        16.0,
        southWin.point[1] + southWin.normal[1] * 18,
        Math.atan2(southWin.normal[0], southWin.normal[1])
      )
      if (nextGate < 3) nextGate = 3
      banner('🪟 已对准 C8 四楼敞开南窗！按 W 直接穿窗飞入四楼室内！', 2.8)
    }

    for (const b of top.querySelectorAll('[data-fm]')) {
      ctx.on(b, 'click', () => {
        wakeAudio()
        drone.mode = b.dataset.fm
        for (const x of top.querySelectorAll('[data-fm]')) x.classList.toggle('active', x.dataset.fm === drone.mode)
        banner(`⚡ Betaflight 飞控切换：${drone.mode.toUpperCase()}`, 1.8)
      })
    }
    const rateKeys = Object.keys(RATE_PRESETS)
    const rateBtn = top.querySelector('[data-rates]')
    ctx.on(rateBtn, 'click', () => {
      rateKey = rateKeys[(rateKeys.indexOf(rateKey) + 1) % rateKeys.length]
      drone.rates = RATE_PRESETS[rateKey]
      rateBtn.textContent = `Rates: ${drone.rates.label}`
    })
    const camBtn = top.querySelector('[data-cam]')
    const toggleCam = () => {
      chaseView = !chaseView
      quad.visible = chaseView
      camBtn.textContent = chaseView ? '视角: 机尾追拍' : '视角: FPV 眼镜'
    }
    quad.visible = chaseView
    ctx.on(camBtn, 'click', toggleCam)
    ctx.on(top.querySelector('[data-c8]'), 'click', warpToC8Window)
    const muteBtn = top.querySelector('[data-mute]')
    ctx.on(muteBtn, 'click', () => {
      muted = !muted
      muteBtn.textContent = muted ? '🔇' : '🔊'
      fpvAudio.setMuted(muted)
      if (!muted) wakeAudio()
    })
    ctx.action({ KeyT: 'c8', KeyC: 'cam', KeyR: 'reset' }, act => {
      if (act === 'c8') warpToC8Window()
      else if (act === 'cam') toggleCam()
      else { drone.reset(10, 12, 26, 0); nextGate = 0; elapsed = 0 }
    })

    banner('🛸 Betaflight 240Hz 穿越机就绪！WASD 飞行 · 鼠标拖拽/Q/E 转向 · Space/Shift 升降 · 按 T 一键对准 C8 四楼开窗！', 3.4)

    const tiltQuat = new T.Quaternion()
    const tiltAxis = new T.Vector3(1, 0, 0)
    const chaseOffset = new T.Vector3()
    const chasePos = new T.Vector3()
    const wantChasePos = new T.Vector3()
    const lookTarget = new T.Vector3()
    let chaseInit = false, osdTimer = 0.05, hudTimer = 0.08
    let mouseDrag = false, mouseLastX = 0, mouseYawImpulse = 0
    ctx.on(canvas, 'pointerdown', e => { if (e.button === 0) { mouseDrag = true; mouseLastX = e.clientX } })
    ctx.on(window, 'pointermove', e => {
      if (!mouseDrag) return
      const dx = e.clientX - mouseLastX
      mouseLastX = e.clientX
      mouseYawImpulse = T.MathUtils.clamp(mouseYawImpulse - dx * 0.045, -1.6, 1.6)
    })
    ctx.on(window, 'pointerup', () => { mouseDrag = false })

    return {
      tick(dt) {
        if (finished) return
        elapsed += dt
        if (trickTimer > 0) { trickTimer -= dt; if (trickTimer <= 0) trickBanner = '' }

        const gp = pollGamepad()
        const pitch = gp ? gp.pitch : Math.max(-1, Math.min(1, keys.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) - stick.y))
        const roll = gp ? gp.roll : Math.max(-1, Math.min(1, keys.axis(['KeyA'], ['KeyD']) + stick.x))
        const keyYaw = keys.axis(['KeyE', 'ArrowRight'], ['KeyQ', 'ArrowLeft'])
        const yaw = gp ? gp.yaw : Math.max(-1, Math.min(1, keyYaw + mouseYawImpulse))
        mouseYawImpulse *= Math.exp(-16 * dt)
        const climb = gp ? gp.throttle : (Number(keys.down('Space') || tUp) - Number(keys.down('ShiftLeft', 'ShiftRight', 'KeyF') || tDown))

        const input = {
          roll, pitch, yaw, climb, speedScale,
          directThrottle: gp && drone.mode !== 'angle' ? (gp.throttle + 1) * 0.5 : null,
        }

        // Fixed 240 Hz Betaflight simulation substeps with real 3D building anti-clipping & open-window portals!
        acc = Math.min(0.05, acc + dt)
        let sub = 0
        while (acc >= FPV_DT && sub++ < 14) {
          const prevX = drone.pos.x, prevY = drone.pos.y, prevZ = drone.pos.z
          const inRoom = insideC8FourthFloor(prevX, prevY, prevZ)
          const floorY = inRoom ? 14.32 : ground(prevX, prevZ, prevY + 1) + 0.45
          const ceilY = inRoom ? 18.02 : 150
          drone.step(FPV_DT, input, floorY, ceilY)
          // Solid building collision outside C8 4F open windows (prevents flying through solid walls!)
          const nextInRoom = insideC8FourthFloor(drone.pos.x, drone.pos.y, drone.pos.z)
          const atWin = nearC8OpenWindow(drone.pos.x, drone.pos.y, drone.pos.z) || nearC8OpenWindow(prevX, prevY, prevZ)
          if (!nextInRoom && !atWin && hit(drone.pos.x, drone.pos.z, drone.pos.y)) {
            if (hit(drone.pos.x, prevZ, drone.pos.y)) { drone.pos.x = prevX; drone.vel.x *= -0.35 }
            if (hit(prevX, drone.pos.z, drone.pos.y)) { drone.pos.z = prevZ; drone.vel.z *= -0.35 }
          } else if (inRoom && !nextInRoom && !atWin) {
            // Inside C8 4F: solid walls block exit except through the 3 physically opened windows!
            drone.pos.x = prevX; drone.pos.z = prevZ
            drone.vel.x *= -0.3; drone.vel.z *= -0.3
          }
          acc -= FPV_DT
        }
        if (!Number.isFinite(drone.pos.x) || !Number.isFinite(drone.pos.y) || !Number.isFinite(drone.pos.z)) {
          drone.reset(10, 12, 26, 0)
        }

        // Freestyle trick popups
        while (drone.airTricks.length) {
          const name = drone.airTricks.shift()
          freestyleScore += 350
          trickBanner = name
          trickTimer = 2.0
          fpvAudio.gateChime(5)
        }

        const nowInC8 = insideC8FourthFloor(drone.pos.x, drone.pos.y, drone.pos.z)
        if (nowInC8 && !inC8) {
          freestyleScore += 500
          trickBanner = 'C8 四楼穿窗入室 +500'
          trickTimer = 2.4
          fpvAudio.gateChime(6)
          banner('🪟 成功穿窗飞入 C8 四楼室内！穿越室内门并从西窗穿出！', 2.4)
        }
        inC8 = nowInC8

        // Update 3D 5-inch carbon quad & spinning propellers
        quad.position.copy(drone.pos)
        quad.quaternion.copy(drone.quat)
        for (let i = 0; i < 4; i++) {
          const p = quad.userData.props[i]
          p.mesh.rotation.y += p.dir * (18 + drone.motors[i] * 75) * dt
        }

        // Gate check
        const curG = GATES[nextGate]
        for (let i = 0; i < gateMeshes.length; i++) {
          gateMeshes[i].grp.visible = i >= nextGate && i <= nextGate + 2
          gateMeshes[i].ring.scale.setScalar(i === nextGate ? 1 + Math.sin(elapsed * 5.5) * 0.06 : 0.85)
        }
        if (curG && Math.hypot(drone.pos.x - curG.x, drone.pos.y - curG.y, drone.pos.z - curG.z) < curG.r) {
          fpvAudio.gateChime(nextGate + 1)
          freestyleScore += curG.indoor ? 400 : 180
          banner(`✓ ${curG.label}`, 1.4)
          nextGate++
          if (nextGate >= GATES.length) {
            finished = true
            fpvAudio.setMuted(true)
            const best = Math.min(elapsed, ctx.store.get(`bestFpv:${drone.mode}`, Infinity))
            ctx.store.set(`bestFpv:${drone.mode}`, best)
            ctx.finish(`🛸 Betaflight 校园穿窗赛完赛！用时 ${elapsed.toFixed(2)}s（最佳 ${best.toFixed(2)}s）· 花飞分 ${freestyleScore}`)
            return
          }
        }

        // Camera (True FPV Goggles OR silky spring-damped 3rd-person Chase seeing the 5-inch Carbon Quad!)
        if (chaseView) {
          chaseOffset.set(0, 0.72, 2.25).applyQuaternion(drone.quat)
          wantChasePos.copy(drone.pos).add(chaseOffset)
          if (!chaseInit) { chasePos.copy(wantChasePos); chaseInit = true }
          else chasePos.lerp(wantChasePos, 1 - Math.exp(-dt * 12))
          camera.position.copy(chasePos)
          lookTarget.set(0, 0.15, -6).applyQuaternion(drone.quat).add(drone.pos)
          camera.lookAt(lookTarget)
        } else {
          chaseInit = false
          camera.position.copy(drone.pos)
          camera.quaternion.copy(drone.quat)
          if (drone.mode !== 'angle') {
            tiltQuat.setFromAxisAngle(tiltAxis, tiltRad)
            camera.quaternion.multiply(tiltQuat)
          }
        }

        const speed = drone.vel.length()
        fpvAudio.update(drone.motors, speed, drone.propWash)
        // Throttle 960x540 Betaflight 2D OSD canvas to 24 Hz & DOM HUD to 12 Hz!
        osdTimer += dt
        if (osdTimer >= 0.042) {
          osdTimer = 0
          drawBetaflightOsd(osd, osdCanvas.width, osdCanvas.height, drone, {
            nextGate: GATES[nextGate],
            inC8,
            sticks: { roll, pitch, yaw, throttle: drone.throttle },
            gamepadName: gp?.id || '',
            freestyleScore,
            trickBanner,
          })
        }
        hudTimer += dt
        if (hudTimer >= 0.08) {
          hudTimer = 0
          spdEl.textContent = `${Math.round(speed * 3.6)} km/h`
          altEl.textContent = `${drone.pos.y.toFixed(1)} m`
          gateEl.textContent = `${nextGate} / ${GATES.length}`
          timeEl.textContent = `${freestyleScore} · ${elapsed.toFixed(1)} s`
          ctx.status(`${inC8 ? 'C8-4F 室内' : '校园空域'} · 门 ${nextGate}/${GATES.length} · ${Math.round(speed * 3.6)} km/h`)
        }
      },
    }
  })
}

export default defineTemplate(config, {
  category: '三维穿越机',
  tagline: '移植 MIT 开源 Betaflight Actual Rates 240Hz 飞控、5 寸碳纤穿越机模、四电机独立声浪与专业 OSD，室外直接穿窗飞入 C8 四楼。',
  controls: 'W/S 俯仰前进 · A/D 滚转横移 · Q/E 偏航 · Space/Shift 油门 · 支持手柄 · T 瞬移 C8 开窗 · C 切换追尾',
  setup: mountCampusFpv,
})
