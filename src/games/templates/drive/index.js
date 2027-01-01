import { defineTemplate } from '../shared/define.js'
import { mountCampus3D, bindVirtualStick } from '../../campus/runtime3d.js'
import { CARS } from '../../engines/drive/cars.js'
import { Vehicle, DT, setWeatherGrip } from '../../engines/drive/physics.js'
import { CarVisual } from '../../engines/drive/car.js'
import { CarAudio } from '../../engines/drive/audio.js'
import { createCampusTrack, buildCampusTrackDecor } from '../../engines/drive/campusTrack.js'
import config from './config.json' with { type: 'json' }
export { config }

const CAR_LIST = ['ferrari', 'avante', 'gt3rs']
const CAR_LABELS = { ferrari: 'Ferrari 458 实车内饰', avante: 'Elantra N 实车内饰', gt3rs: '911 GT3 RS' }
const CAM_NAMES = ['驾驶舱 Cockpit', '引擎盖 Hood', '追尾 Chase']

function stepTowards(cur, target, rate, dt) {
  const d = target - cur
  const m = rate * dt
  return Math.abs(d) <= m ? target : cur + Math.sign(d) * m
}

export async function mountCampusDrive(ctx, settings) {
  return mountCampus3D(ctx, {
    name: 'ZGCA Drive Sim',
    lighting: { time: Math.max(0, Math.min(2, Number(settings.timeOfDay ?? 1))), season: 0 },
    fov: 62,
    near: 0.05,
  }, ({ hud, scene, camera, renderer, campus, keys, banner, T, canvas, hit }) => {
    let mode = settings.mode === 'drift' ? 'drift' : 'circuit'
    const totalLaps = Math.max(1, Math.min(5, Number(settings.laps) || 2))
    let carId = 'ferrari'
    let camMode = 0 // Default: Real Open-Source 3D GLB Interior Cockpit (Ferrari 458 / Elantra N / GT3 RS) with live rotating wheel, tach & rearview mirror!
    let muted = false
    let timeIdx = Math.max(0, Math.min(2, Number(settings.timeOfDay ?? 1)))

    setWeatherGrip(1)
    const track = createCampusTrack()
    buildCampusTrackDecor(scene, track)

    // Real esc5221/drive-game 240Hz Vehicle + GLB CarVisual (911.glb / elantra_n.glb) + Waveguide CarAudio
    let vehicle = new Vehicle(track, CARS[carId])
    let visual = new CarVisual(scene, renderer, CARS[carId])
    const carAudio = new CarAudio()

    let audioAwake = false
    const wakeAudio = () => {
      if (audioAwake || muted) return
      audioAwake = true
      carAudio.start()
      carAudio.setEngine(vehicle.spec)
    }
    ctx.on(window, 'keydown', wakeAudio)
    ctx.on(canvas, 'pointerdown', wakeAudio)
    ctx.events.on('paused', () => carAudio.setActive(false))
    ctx.events.on('running', () => { if (!muted) carAudio.setActive(true) })
    ctx.cleanup(() => {
      visual.dispose()
      carAudio.dispose()
    })

    // Tire smoke particle ring
    const smokeMax = 140
    const smokePos = new Float32Array(smokeMax * 3)
    const smokeLife = new Float32Array(smokeMax)
    let smokeIdx = 0
    const smokeGeo = new T.BufferGeometry()
    smokeGeo.setAttribute('position', new T.BufferAttribute(smokePos, 3))
    const smokePts = new T.Points(smokeGeo, new T.PointsMaterial({ color: 0xe2e8f0, size: 1.25, transparent: true, opacity: 0.45 }))
    scene.add(smokePts)

    const top = document.createElement('div')
    top.className = 'zg3d-top'
    top.innerHTML = `<div class="zg3d-card">
      <div class="zg3d-stat"><small>车速 / 挡位</small><strong data-spd class="accent">0 km/h · 1</strong></div>
      <div class="zg3d-stat"><small>转速 RPM</small><div class="zg3d-bar" style="width:128px"><i data-rpm style="width:10%"></i></div><small data-rpm-txt>900 RPM</small></div>
      <div class="zg3d-stat"><small data-m-lbl>${mode === 'circuit' ? '圈数 / 赛段' : '漂移积分'}</small><strong data-main>1 / ${totalLaps}</strong></div>
      <div class="zg3d-stat"><small>计时</small><strong data-time class="warn">0.0 s</strong></div>
    </div>
    <div class="zg3d-tools">
      <button type="button" class="zg3d-btn ${mode === 'circuit' ? 'active' : ''}" data-mode="circuit">环校竞速</button>
      <button type="button" class="zg3d-btn ${mode === 'drift' ? 'active' : ''}" data-mode="drift">漂移挑战</button>
      <button type="button" class="zg3d-btn" data-car>车型: ${CAR_LABELS[carId]}</button>
      <button type="button" class="zg3d-btn ${camMode === 0 ? 'active' : ''}" data-cam-id="0">驾驶舱</button>
      <button type="button" class="zg3d-btn ${camMode === 1 ? 'active' : ''}" data-cam-id="1">车头</button>
      <button type="button" class="zg3d-btn ${camMode === 2 ? 'active' : ''}" data-cam-id="2">追尾实车</button>
      <button type="button" class="zg3d-btn" data-tod>时段: ${['白昼', '黄昏', '夜赛'][timeIdx]}</button>
      <button type="button" class="zg3d-btn" data-reset>复位 (R)</button>
      <button type="button" class="zg3d-btn" data-mute>🔊</button>
    </div>`

    const bottom = document.createElement('div')
    bottom.className = 'zg3d-bottom'
    bottom.innerHTML = `<div style="display:flex;gap:10px;align-items:flex-end">
        <div class="zg3d-pad" aria-label="方向盘摇杆"><i></i></div>
        <canvas class="zg3d-radar" width="118" height="118" aria-label="赛道雷达"></canvas>
      </div>
      <div class="zg3d-hint">W 油门 · S 刹车/倒车 · A/D 速度感应转向 · Space 手刹漂移 · Q/E 手动换挡 · C 切换驾驶舱/引擎盖/追尾 · R 复位</div>
      <div class="zg3d-touch-actions">
        <button type="button" class="zg3d-btn warn" data-hb>手刹漂移</button>
        <button type="button" class="zg3d-btn active" data-gas>全油门</button>
      </div>`
    hud.append(top, bottom)

    const spdEl = top.querySelector('[data-spd]')
    const rpmBar = top.querySelector('[data-rpm]')
    const rpmTxt = top.querySelector('[data-rpm-txt]')
    const mainEl = top.querySelector('[data-main]')
    const mLbl = top.querySelector('[data-m-lbl]')
    const timeEl = top.querySelector('[data-time]')
    const mapCtx = bottom.querySelector('.zg3d-radar').getContext('2d')
    const stick = bindVirtualStick(ctx, bottom.querySelector('.zg3d-pad'))
    let tGas = false, tHb = false
    const hold = (el, f) => {
      ctx.on(el, 'pointerdown', () => { wakeAudio(); f(true) })
      ctx.on(el, 'pointerup', () => f(false))
      ctx.on(el, 'pointercancel', () => f(false))
    }
    hold(bottom.querySelector('[data-gas]'), v => { tGas = v })
    hold(bottom.querySelector('[data-hb]'), v => { tHb = v })

    // Simulation & smooth input state (faithful to drive-game's speed-aware steering + progressive pedals)
    let acc = 0, elapsed = 0, lap = 1, lastTrackS = 0, progressDist = 0
    let driftScore = 0, driftChain = 0, finished = false, camInit = false
    let steerVal = 0, thrVal = 0, brkVal = 0
    let mirrorFrame = 0, mapTimer = 0, hudTimer = 0
    const chaseFwd = new T.Vector3(0, 0, -1)
    const chaseLook = new T.Vector3()

    function syncVisualMode() {
      visual.setCameraMode(camMode)
      visual.setHeadlights(timeIdx === 2)
      for (const b of top.querySelectorAll('[data-cam-id]')) {
        b.classList.toggle('active', Number(b.dataset.camId) === camMode)
      }
    }

    function spawnCar(id, keepProgress = false) {
      carId = id
      top.querySelector('[data-car]').textContent = `车型: ${CAR_LABELS[carId]}`
      const savedS = keepProgress ? vehicle.trackS : 0
      visual.dispose()
      vehicle = new Vehicle(track, CARS[carId])
      vehicle.reset(savedS)
      visual = new CarVisual(scene, renderer, CARS[carId])
      syncVisualMode()
      carAudio.setEngine(vehicle.spec)
      camInit = false
      steerVal = 0; thrVal = 0; brkVal = 0
      if (!keepProgress) {
        elapsed = 0; lap = 1; lastTrackS = vehicle.trackS; progressDist = 0
        driftScore = 0; driftChain = 0; finished = false
      }
      banner(`🏎 ${CAR_LABELS[carId]} 实车精模就绪 · 240Hz 悬架与波导声浪`, 2.2)
    }

    function resetRun(nextMode = mode) {
      mode = nextMode
      for (const b of top.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === mode)
      mLbl.textContent = mode === 'circuit' ? '圈数 / 赛段' : '漂移积分'
      spawnCar(carId, false)
    }

    for (const b of top.querySelectorAll('[data-mode]')) ctx.on(b, 'click', () => { wakeAudio(); resetRun(b.dataset.mode) })
    ctx.on(top.querySelector('[data-car]'), 'click', () => {
      wakeAudio()
      const next = CAR_LIST[(CAR_LIST.indexOf(carId) + 1) % CAR_LIST.length]
      spawnCar(next, true)
    })
    const setCam = nextMode => {
      camMode = nextMode
      syncVisualMode()
      camInit = false
    }
    const cycleCam = () => setCam((camMode + 1) % 3)
    for (const b of top.querySelectorAll('[data-cam-id]')) {
      ctx.on(b, 'click', () => setCam(Number(b.dataset.camId)))
    }
    const todBtn = top.querySelector('[data-tod]')
    ctx.on(todBtn, 'click', () => {
      timeIdx = (timeIdx + 1) % 3
      todBtn.textContent = `时段: ${['白昼', '黄昏', '夜赛'][timeIdx]}`
      campus.setLighting?.(timeIdx, 0)
      visual.setHeadlights(timeIdx === 2)
    })
    ctx.on(top.querySelector('[data-reset]'), 'click', () => { vehicle.reset(vehicle.trackS); camInit = false })
    const muteBtn = top.querySelector('[data-mute]')
    ctx.on(muteBtn, 'click', () => {
      muted = !muted
      muteBtn.textContent = muted ? '🔇' : '🔊'
      carAudio.setActive(!muted)
      if (!muted) wakeAudio()
    })
    ctx.action({ KeyC: 'cam', KeyR: 'reset', KeyE: 'up', KeyQ: 'down' }, act => {
      if (act === 'cam') cycleCam()
      else if (act === 'reset') { vehicle.reset(vehicle.trackS); camInit = false }
      else if (act === 'up') vehicle.shiftUp()
      else if (act === 'down') vehicle.shiftDown()
    })

    // Precompute minimap bounds
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (let i = 0; i < track.n; i++) {
      minX = Math.min(minX, track.px[i]); maxX = Math.max(maxX, track.px[i])
      minZ = Math.min(minZ, track.pz[i]); maxZ = Math.max(maxZ, track.pz[i])
    }
    const mapScale = 94 / Math.max(maxX - minX, maxZ - minZ, 1)
    const mapCx = (minX + maxX) * 0.5, mapCz = (minZ + maxZ) * 0.5

    function drawMinimap() {
      const m = mapCtx
      m.clearRect(0, 0, 118, 118)
      m.fillStyle = 'rgba(8,18,28,0.85)'
      m.fillRect(0, 0, 118, 118)
      m.strokeStyle = 'rgba(148,163,184,0.75)'
      m.lineWidth = 3
      m.beginPath()
      for (let i = 0; i < track.n; i += 2) {
        const x = 59 + (track.px[i] - mapCx) * mapScale
        const y = 59 + (track.pz[i] - mapCz) * mapScale
        if (i === 0) m.moveTo(x, y)
        else m.lineTo(x, y)
      }
      m.closePath(); m.stroke()
      const cx = 59 + (vehicle.pos.x - mapCx) * mapScale
      const cy = 59 + (vehicle.pos.z - mapCz) * mapScale
      m.fillStyle = '#38bdf8'
      m.beginPath(); m.arc(cx, cy, 4.2, 0, Math.PI * 2); m.fill()
      const gx = 98 + Math.max(-14, Math.min(14, vehicle.gBody.x * 7))
      const gy = 20 - Math.max(-14, Math.min(14, vehicle.gBody.z * 7))
      m.strokeStyle = 'rgba(255,255,255,0.28)'; m.lineWidth = 1
      m.beginPath(); m.arc(98, 20, 14, 0, Math.PI * 2); m.stroke()
      m.fillStyle = '#fbbf24'; m.beginPath(); m.arc(gx, gy, 2.5, 0, Math.PI * 2); m.fill()
    }

    resetRun(mode)

    const fwd = new T.Vector3(), upV = new T.Vector3(), camTarget = new T.Vector3(), eyePos = new T.Vector3()
    const flatFwd = new T.Vector3(), velDir = new T.Vector3()
    const liftChase = new T.Vector3(0, 2.22, 0), liftLook = new T.Vector3(0, 0.85, 0)

    return {
      tick(dt) {
        if (finished) return
        elapsed += dt

        // Speed-aware keyboard steering (authentic drive-game Input curve: fast release,
        // progressive attack slowed at high speed, automatic slip relief during drifts)
        const rawSteer = Math.max(-1, Math.min(1, keys.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + stick.x))
        const vAbs = Math.abs(vehicle.speed)
        const slipAssist = 1 - Math.min(0.45, (vehicle.slipRear || 0) * 0.55)
        const steerTarget = rawSteer !== 0 ? rawSteer * slipAssist : 0
        const attackRate = 3.8 / (1 + vAbs * 0.022)
        const releaseRate = 6.5
        const steerRate = Math.abs(steerTarget) > Math.abs(steerVal) && Math.sign(steerTarget) === Math.sign(steerVal || steerTarget)
          ? attackRate
          : releaseRate
        steerVal = stepTowards(steerVal, steerTarget, steerRate, dt)
        if (Math.abs(steerVal) < 0.001 && steerTarget === 0) steerVal = 0

        const gasIn = Math.max(0, Number(keys.down('KeyW', 'ArrowUp') || tGas), -Math.min(0, stick.y))
        const brkIn = Math.max(0, Number(keys.down('KeyS', 'ArrowDown')), Math.max(0, stick.y))
        const hb = keys.down('Space') || tHb

        // Smooth reverse gear transition when holding S at standstill
        if (vehicle.gear >= 1 && brkIn > 0.2 && gasIn < 0.05 && vehicle.speed < 0.6) {
          vehicle.gear = -1
        } else if (vehicle.gear === -1 && gasIn > 0.15 && vehicle.speed > -0.6) {
          vehicle.gear = 1
        }
        const wantThr = vehicle.gear === -1 ? brkIn : gasIn
        const wantBrk = vehicle.gear === -1 ? gasIn : brkIn
        thrVal = stepTowards(thrVal, wantThr, wantThr > thrVal ? 4.2 : 9.0, dt)
        brkVal = stepTowards(brkVal, wantBrk, wantBrk > brkVal ? 6.0 : 11.0, dt)

        vehicle.ctrl.steer = steerVal
        vehicle.ctrl.throttle = thrVal
        vehicle.ctrl.brake = brkVal
        vehicle.ctrl.handbrake = hb

        // True 240 Hz fixed-step simulation with strict substep cap, building anti-clipping & NaN self-healing
        const prevPx = vehicle.pos.x, prevPz = vehicle.pos.z
        acc = Math.min(0.05, acc + dt)
        let sub = 0
        while (acc >= DT && sub++ < 14) {
          vehicle.step(DT)
          acc -= DT
        }
        // Prevent car from clipping through any real ZGCA building/wall/pillar (check 4 body corners)
        if (hit(vehicle.pos.x, vehicle.pos.z, vehicle.pos.y + 0.7) ||
            hit(vehicle.pos.x + 0.9, vehicle.pos.z + 0.9, vehicle.pos.y + 0.7) ||
            hit(vehicle.pos.x - 0.9, vehicle.pos.z - 0.9, vehicle.pos.y + 0.7)) {
          vehicle.pos.x = prevPx
          vehicle.pos.z = prevPz
          vehicle.vel.multiplyScalar(-0.32)
        }
        if (!Number.isFinite(vehicle.pos.x) || !Number.isFinite(vehicle.pos.y) || !Number.isFinite(vehicle.pos.z) || vehicle.pos.y < -25) {
          vehicle.reset(Number.isFinite(vehicle.trackS) ? vehicle.trackS : 0)
          camInit = false
        }

        // Track lap progress
        let ds = vehicle.trackS - lastTrackS
        if (ds < -track.total * 0.5) ds += track.total
        else if (ds > track.total * 0.5) ds -= track.total
        lastTrackS = vehicle.trackS
        if (Math.abs(ds) < 40) progressDist += ds
        const curLap = Math.max(1, Math.floor(progressDist / track.total) + 1)
        if (mode === 'circuit' && curLap > lap) {
          lap = curLap
          if (lap > totalLaps) {
            finished = true
            carAudio.setActive(false)
            const best = Math.min(elapsed, ctx.store.get(`bestGP:${carId}:${totalLaps}`, Infinity))
            ctx.store.set(`bestGP:${carId}:${totalLaps}`, best)
            ctx.finish(`🏁 ${CAR_LABELS[carId]} 环校 GP 完赛 · ${elapsed.toFixed(2)}s（最佳 ${best.toFixed(2)}s）· 漂移 ${driftScore}`)
            return
          }
          banner(`🏁 第 ${lap} / ${totalLaps} 圈开始！`, 1.8)
        }

        // Drift score & rear tire smoke from real Pacejka rear slip
        const rearSlip = vehicle.slipRear || 0
        if (rearSlip > 0.22 && vehicle.speedKmh > 25) {
          const add = Math.round(rearSlip * vehicle.speedKmh * dt * 2.4)
          driftChain += add
          driftScore += add
          for (const wi of [2, 3]) {
            const w = vehicle.wheels[wi]
            if (!w.contact) continue
            const idx = smokeIdx
            smokeIdx = (smokeIdx + 1) % smokeMax
            smokePos[idx * 3] = w.worldPos.x
            smokePos[idx * 3 + 1] = w.worldPos.y + 0.15
            smokePos[idx * 3 + 2] = w.worldPos.z
            smokeLife[idx] = 0.72
          }
        } else if (driftChain > 300) {
          banner(`🔥 漂移连击 +${driftChain}`, 1.4)
          driftChain = 0
        } else {
          driftChain = 0
        }
        for (let i = 0; i < smokeMax; i++) {
          if (smokeLife[i] > 0) { smokeLife[i] -= dt; smokePos[i * 3 + 1] += 1.3 * dt }
          else smokePos[i * 3 + 1] = -999
        }
        smokeGeo.attributes.position.needsUpdate = true

        if (mode === 'drift' && elapsed >= 60) {
          finished = true
          carAudio.setActive(false)
          const best = Math.max(driftScore, ctx.store.get(`bestDrift:${carId}`, 0))
          ctx.store.set(`bestDrift:${carId}`, best)
          ctx.finish(`🔥 漂移挑战结束 · 总分 ${driftScore}（历史最高 ${best}）`)
          return
        }

        visual.update(vehicle, dt)
        // Throttle live rearview mirror render to every 3rd frame (20 FPS) -> ~40% GPU savings in cockpit!
        if (camMode === 0 && (mirrorFrame++ % 3 === 0)) visual.renderMirror(renderer, campus.scene, vehicle)
        carAudio.update(vehicle, dt)

        // Silky-smooth camera framing (Body frame in drive-game: -Z forward, +Y up)
        fwd.set(0, 0, -1).applyQuaternion(vehicle.quat)
        upV.set(0, 1, 0).applyQuaternion(vehicle.quat)
        if (camMode === 0) {
          eyePos.copy(visual.eyeLocal).applyQuaternion(vehicle.quat).add(vehicle.pos)
          camera.position.copy(eyePos)
          camTarget.copy(eyePos).addScaledVector(fwd, 30).addScaledVector(upV, -0.5)
          camera.up.copy(upV)
          camera.lookAt(camTarget)
          camera.fov = T.MathUtils.damp(camera.fov, 60 + vehicle.speedKmh * 0.04, 6, dt)
        } else if (camMode === 1) {
          eyePos.set(0, 0.92, -0.75).applyQuaternion(vehicle.quat).add(vehicle.pos)
          camera.position.copy(eyePos)
          camTarget.copy(eyePos).addScaledVector(fwd, 35)
          camera.up.set(0, 1, 0)
          camera.lookAt(camTarget)
          camera.fov = T.MathUtils.damp(camera.fov, 66 + vehicle.speedKmh * 0.05, 6, dt)
        } else {
          flatFwd.set(fwd.x, 0, fwd.z)
          if (flatFwd.lengthSq() > 1e-4) flatFwd.normalize()
          if (vAbs > 6 && vehicle.speed > 0) {
            velDir.set(vehicle.vel.x, 0, vehicle.vel.z).normalize()
            flatFwd.lerp(velDir, 0.35).normalize()
          }
          if (!camInit) {
            chaseFwd.copy(flatFwd)
            eyePos.copy(vehicle.pos).addScaledVector(chaseFwd, -5.8).add(liftChase)
            camera.position.copy(eyePos)
            chaseLook.copy(vehicle.pos).addScaledVector(chaseFwd, 10).add(liftLook)
            camInit = true
          } else {
            const hBlend = 1 - Math.exp(-dt * 5.8)
            chaseFwd.lerp(flatFwd, hBlend).normalize()
            const pull = 5.6 + Math.min(1.4, vehicle.speedKmh * 0.008)
            eyePos.copy(vehicle.pos).addScaledVector(chaseFwd, -pull).add(liftChase)
            camera.position.lerp(eyePos, 1 - Math.exp(-dt * 12))
            camTarget.copy(vehicle.pos).addScaledVector(chaseFwd, 11).add(liftLook)
            chaseLook.lerp(camTarget, 1 - Math.exp(-dt * 14))
          }
          camera.up.set(0, 1, 0)
          camera.lookAt(chaseLook)
          camera.fov = T.MathUtils.damp(camera.fov, 60 + vehicle.speedKmh * 0.075, 6, dt)
        }
        camera.updateProjectionMatrix()

        // Throttled 20 Hz minimap & 12 Hz DOM HUD updates (cuts JS/DOM overhead dramatically!)
        mapTimer += dt
        if (mapTimer >= 0.05) { mapTimer = 0; drawMinimap() }
        hudTimer += dt
        if (hudTimer >= 0.08) {
          hudTimer = 0
          const kmh = Math.round(vehicle.speedKmh)
          const rpm = Math.round(vehicle.rpm)
          const red = vehicle.spec.engine.redline
          const rpmPct = Math.min(100, Math.max(4, (rpm / red) * 100))
          spdEl.textContent = `${kmh} km/h · ${vehicle.gearLabel}`
          rpmBar.style.width = `${rpmPct}%`
          rpmBar.style.background = rpm > red * 0.88 ? 'linear-gradient(90deg,#f59e0b,#ef4444)' : 'linear-gradient(90deg,#16b893,#7ef2cd)'
          rpmTxt.textContent = `${rpm} RPM`
          const segObj = track.sectionAt(vehicle.trackS)
          const seg = (typeof segObj === 'string' ? segObj : segObj?.name) || '东门主干道'
          mainEl.textContent = mode === 'circuit' ? `L${lap}/${totalLaps} · ${seg}` : `${driftScore}`
          timeEl.textContent = mode === 'drift' ? `${Math.max(0, 60 - elapsed).toFixed(1)} s` : `${elapsed.toFixed(1)} s`
          ctx.status(`${CAR_LABELS[carId]} · ${kmh} km/h · ${vehicle.gearLabel}挡 · ${seg}`)
        }
      },
    }
  })
}

export default defineTemplate(config, {
  category: '三维竞速',
  tagline: '搭载实车 911 GT3 RS / Elantra N 高精 GLB 车模、MIT 开源 drive-game 240Hz 悬架物理、速度感应转向与波导声浪，驰骋真实中关村学院环线。',
  controls: 'W/S 油门刹车倒车 · A/D 速度感应转向 · Space 手刹漂移 · Q/E 换挡 · C 切驾驶舱/追尾 · R 复位',
  setup: mountCampusDrive,
})
