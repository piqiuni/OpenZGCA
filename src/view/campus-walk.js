import * as T from 'three'
import './campus-walk.css'
import './walk-phone.css'
import './walk-map.css'
import { createElement, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MousePointer2, LogOut, Hand, Eye, Smartphone, Car, Volume2, Map as MapIcon } from 'lucide'
import { createFirstPersonMotion, resolveWalkKey, sanitizeLookDelta } from './first-person-motion.js'
import { createWalkCamera, CAMERA_LABELS } from './walk-camera.js'
import { createWalkWeather } from './walk-weather.js'
import { createWalkVehicles } from './walk-vehicles.js'
import { createWalkPhone } from './walk-phone.js'
import { createWalkMap, computeGpsRoute } from './walk-map.js'
import { createWalkAudio } from './walk-audio.js'
import { createWalkCollider } from './walk-collision.js'
import { createFirstPersonPhoneArm } from './walk-pose.js'
import { escalatorVelocity } from '../maps/zgca/model/src/grandStair.js'
import { c8Door, c8Angle, c8Center } from '../maps/zgca/model/src/c8-plan.js'

export { resolveWalkKey }

const C8_ENTRY_SPOT = [
  c8Door[0] + 3.5 * Math.sin(c8Angle),
  0,
  c8Door[1] - 3.5 * Math.cos(c8Angle),
]

function pointInPolygon(x, z, poly, pad = 0) {
  if (!poly?.length) return false
  let inside = false, nearEdge = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i]
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / ((bz - az) || 1) + ax) inside = !inside
    if (pad > 0) {
      const dx = bx - ax, dz = bz - az
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
      if ((x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2 <= pad * pad) nearEdge = true
    }
  }
  return inside || nearEdge
}

function inC8FirstFloor(x, z, y) {
  if (y < -0.6 || y > 2.8) return false
  const dx = x - c8Door[0], dz = z - c8Door[1]
  const c = Math.cos(c8Angle), s = Math.sin(c8Angle)
  const u = dx * c + dz * s
  const v = -dx * s + dz * c
  return u >= -23.5 && u <= 11.5 && v >= -25.8 && v <= 4.0
}

const clamp = T.MathUtils.clamp
const wrapAngle = a => {
  let r = a
  while (r > Math.PI) r -= Math.PI * 2
  while (r < -Math.PI) r += Math.PI * 2
  return r
}
const CAM_SHORT = { first: '1P', 'third-near': '3P近', 'third-far': '3P远', cinematic: '电影' }
const CLOCK_LABEL = ['14:20', '18:10', '21:30']
const TEMP_LABEL = { clear: '22°', cloudy: '19°', mist: '15°', rain: '14°', storm: '12°', snow: '-2°' }

function makeMissions(landmarks) {
  const byId = id => landmarks.find(p => p.id === id) || null
  const defs = [
    ['gate-auto', '智能道闸通行', '驾驶车辆穿过东门自动抬杆道闸', [19.5, 0, 32.3], 80, null, 'drive-gate'],
    ['tea-visit', '桥下茶舍小憩', '前往桥下茶舍打卡参观', [84, 4, 12], 50, byId('tea'), 'visit'],
    ['sky-bridge', '空中连廊漫步', '登上 C-D 空中连廊远眺校园', [78, 9, -38], 60, byId('bridge'), 'visit'],
    ['c2-lobby', '公寓大厅打卡', '前往 C2 学生公寓一层大厅', [132.6, 1.5, -131.5], 50, byId('c2-hall'), 'visit'],
    ['d5-atrium', 'D5 玻璃中庭', '探索西区 D5 玻璃中庭广场', [-317, 6, -99], 70, byId('atrium'), 'visit'],
    ['joy-city', '大悦城巡航', '骑行或驾车前往海淀大悦城', [366, 9, 114], 90, byId('mall'), 'visit'],
  ]
  return defs.map(([id, title, desc, target, reward, place, type]) => ({ id, title, desc, target, reward, place, type, done: false }))
}

export function createCampusWalk({
  camera, renderer = null, canvas, host, controls, redraw, getTerrain, onChange, landmarks = [],
  getGatesApi, getWalkLighting, getLighting, setLighting, preparePlace, ensureDistrict,
  getFloorPlaces, ensureFloorPlaces, enterWalkFloor, leaveWalkFloor, getColliderRoots,
}) {
  const hud = document.createElement('div')
  hud.id = 'campusWalkHud'
  hud.hidden = true
  hud.innerHTML = `<div class="cw-letterbox cw-letterbox-top" aria-hidden="true"></div>
    <div class="cw-letterbox cw-letterbox-bot" aria-hidden="true"></div>
    <div id="cwTipCard">
      <div class="cw-tip-head"><span data-tip-title>校园自由探索</span><button type="button" data-tip-close aria-label="关闭提示">×</button></div>
      <p data-tip-body><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动 · <kbd>Shift</kbd> 疾跑 · <kbd>Space</kbd> 跳跃<br><kbd>V</kbd> 视角 · <kbd>M</kbd> 矢量地图 · <kbd>T</kbd> 手机 · <kbd>F</kbd> 上下车</p>
    </div>
    <div id="cwBanner" role="status" aria-live="polite"><span class="cw-bn-ic">Z</span><div class="cw-bn-txt"><small data-bn-tag>OpenZGCA</small><b data-bn-msg></b></div></div>
    <div id="cwTopRight">
      <div id="cwStats"><span class="cw-st-time" data-stat-time>☀ 14:20 22°</span><span class="cw-st-score" data-stat-score>★ 0</span></div>
      <div class="cw-tools">
        <button type="button" data-cam title="切换视角 (V)" aria-label="切换视角"><span data-cam-txt>1P</span></button>
        <button type="button" data-map title="全屏地图 (M)" aria-label="地图"><span class="cw-lbl">地图</span></button>
        <button type="button" data-phone title="智能手机 (T / P)" aria-label="智能手机"><span class="cw-lbl">手机</span></button>
        <button type="button" data-lock title="锁定鼠标视角" aria-label="锁定鼠标视角"></button>
        <button type="button" data-exit title="退出校园漫游" aria-label="退出步行"><span class="cw-lbl">退出</span></button>
      </div>
    </div>
    <i class="cw-reticle" aria-hidden="true"></i>
    <div class="cw-pad" role="group" aria-label="移动控制"></div>
    <div id="cwObjective" hidden><i></i><span data-obj-txt></span></div>
    <div class="cw-action" hidden></div>
    <div id="cwZoneMark"><strong data-zone-name>学院入口</strong><small>北京中关村学院</small></div>
    <div class="cw-speedo" hidden>
      <div class="cw-veh-meta"><strong data-spd>0</strong><small>km/h</small></div>
      <div class="cw-veh-meta"><b data-vname>车辆</b><small><span id="cwDriftTag">DRIFT</span> F 下车 · Space 漂移</small></div>
      <button type="button" data-skip-taxi hidden title="快速直达目的地 (Space)" aria-label="快速直达">直达</button>
      <button type="button" data-horn title="喇叭/车铃 (H)" aria-label="喇叭"></button>
      <button type="button" data-exit-veh title="下车 (F)" aria-label="下车">下车</button>
    </div>
    <div id="cwCineHint"><span>电影视角 · 自动运镜</span><button type="button" data-next-shot>切换机位 (C)</button></div>`
  host.after(hud)

  const pad = hud.querySelector('.cw-pad')
  const actionBox = hud.querySelector('.cw-action')
  const tipCard = hud.querySelector('#cwTipCard')
  const tipTitle = hud.querySelector('[data-tip-title]')
  const tipBody = hud.querySelector('[data-tip-body]')
  const banner = hud.querySelector('#cwBanner')
  const bnTag = hud.querySelector('[data-bn-tag]')
  const bnMsg = hud.querySelector('[data-bn-msg]')
  const statTime = hud.querySelector('[data-stat-time]')
  const statScore = hud.querySelector('[data-stat-score]')
  const objEl = hud.querySelector('#cwObjective')
  const objTxt = hud.querySelector('[data-obj-txt]')
  const zoneMark = hud.querySelector('#cwZoneMark')
  const zoneName = hud.querySelector('[data-zone-name]')
  const speedo = hud.querySelector('.cw-speedo')
  const speedNum = hud.querySelector('[data-spd]')
  const vehName = hud.querySelector('[data-vname]')
  const vehHint = hud.querySelector('.cw-speedo .cw-veh-meta:nth-child(2) small')
  const skipTaxiBtn = hud.querySelector('[data-skip-taxi]')
  const driftTag = hud.querySelector('#cwDriftTag')
  const camBtn = hud.querySelector('[data-cam]')
  const camTxt = hud.querySelector('[data-cam-txt]')
  const mapBtn = hud.querySelector('[data-map]')
  const phoneBtn = hud.querySelector('[data-phone]')
  const lock = hud.querySelector('[data-lock]')

  camBtn.prepend(createElement(Eye))
  mapBtn.prepend(createElement(MapIcon))
  phoneBtn.prepend(createElement(Smartphone))
  lock.append(createElement(MousePointer2))
  lock.hidden = !canvas.requestPointerLock
  hud.querySelector('[data-exit]').prepend(createElement(LogOut))
  hud.querySelector('[data-horn]').append(createElement(Volume2))
  hud.querySelector('[data-exit-veh]').prepend(createElement(Car))
  hud.querySelector('[data-tip-close]').onclick = () => { tipCard.hidden = true }

  for (const [key, icon, label] of [['KeyW', ArrowUp, '前进'], ['KeyA', ArrowLeft, '左移'], ['KeyS', ArrowDown, '后退'], ['KeyD', ArrowRight, '右移']]) {
    const button = document.createElement('button')
    button.dataset.move = key; button.setAttribute('aria-label', label); button.append(createElement(icon))
    pad.append(button)
  }

  const held = new Map(), keys = new Set()
  let active = false, drag, hoverMouse = null, lockIgnoreUntil = 0, frame, last = 0, bannerTimer = 0
  const motion = createFirstPersonMotion()
  const eyeState = { y: null }
  let collider = null, phoneArm = null
  const camCtrl = createWalkCamera({ camera, getTerrain, getCollider: () => collider })
  const audio = createWalkAudio()
  let action, people, weather, vehicles, phone, fullMap, generation = 0
  let yaw = 0, bodyYaw = 0, pitch = -.08, ground = 0
  let saved, statusKey = '', actionKey = '', nearName = '学院入口'
  let missions = [], visited = new Set(), score = 0, totalDist = 0
  let gpsRoute = null, lastRouteKey = '', lastRouteAt = 0, lastGateNotifyAt = -1e9
  let activeWalkFloor = null, floorLoading = false, floorQueryStarted = false, lastEscalator = null
  let actionState = null, vehTransition = null, cockpitRig = null, lastUsingDriveRain = false
  let lastVehYaw = null, lastVehManualLookAt = 0
  const player = new T.Vector3()
  const moveVel = new T.Vector3()
  const terrain = () => getTerrain()
  const compact = matchMedia('(pointer:coarse)').matches || innerWidth < 700
  const refocusHost = () => { if (active) host.focus({ preventScroll: true }) }

  function clampVehicleLook(veh) {
    if (!veh || camCtrl.isThirdPerson) return
    const enclosed = veh.type === 'car' || veh.type === 'robotaxi'
    yaw = veh.yaw + clamp(wrapAngle(yaw - veh.yaw), -2.25, 2.25)
    pitch = clamp(pitch, enclosed ? -0.58 : -0.95, enclosed ? 0.42 : 0.72)
  }

  function makeInfoScreenTexture(mode) {
    if (typeof document === 'undefined') return null
    const c = document.createElement('canvas'); c.width = 256; c.height = 128
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#07111c'; ctx.fillRect(0, 0, 256, 128)
    if (mode === 'auto') {
      ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 4; ctx.strokeRect(4, 4, 248, 120)
      ctx.fillStyle = '#22d3ee'; ctx.font = 'bold 24px system-ui, sans-serif'; ctx.textAlign = 'center'
      ctx.fillText('智行 AUTOPILOT', 128, 52)
      ctx.fillStyle = '#cbd5e1'; ctx.font = '600 18px system-ui, sans-serif'
      ctx.fillText('自动驾驶 · 副驾乘坐', 128, 88)
    } else {
      ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 4; ctx.strokeRect(4, 4, 248, 120)
      ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 24px system-ui, sans-serif'; ctx.textAlign = 'center'
      ctx.fillText('SPORT TELEMETRY', 128, 50)
      ctx.fillStyle = '#94a3b8'; ctx.font = '600 17px system-ui, sans-serif'
      ctx.fillText('OPENZGCA · GT MODE', 128, 88)
    }
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace
    return tex
  }

  function buildCockpitRig() {
    const g = new T.Group()
    g.name = 'FirstPersonCarCockpit'
    g.visible = false
    const dashMat = new T.MeshStandardMaterial({ color: 0x161920, roughness: 0.56, metalness: 0.22 })
    const trimMat = new T.MeshStandardMaterial({ color: 0x222834, roughness: 0.44, metalness: 0.38 })
    const seatMat = new T.MeshStandardMaterial({ color: 0x1b2029, roughness: 0.72, metalness: 0.12 })
    const linerMat = new T.MeshStandardMaterial({ color: 0x2b313c, roughness: 0.88, metalness: 0.04 })
    const hoodMat = new T.MeshStandardMaterial({ color: 0xf3f6fa, roughness: 0.22, metalness: 0.48 })
    const mirrorGlassMat = new T.MeshStandardMaterial({ color: 0x9fb8cc, roughness: 0.06, metalness: 0.92 })
    const carbonMat = new T.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.34, metalness: 0.55 })
    const accentMat = new T.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xd97706, emissiveIntensity: 0.35, roughness: 0.3 })
    const autoHaloMat = new T.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 1.6, roughness: 0.2 })
    const autoStripMat = new T.MeshStandardMaterial({ color: 0x06b6d4, emissive: 0x22d3ee, emissiveIntensity: 0.95, roughness: 0.22 })

    // World-locked 360° open-window car cabin (front = -Z, driver = -0.36, passenger = +0.36).
    const floorMat = new T.MeshStandardMaterial({ color: 0x10141a, roughness: 0.9, metalness: 0.08 })
    const cabFloor = new T.Mesh(new T.BoxGeometry(1.56, 0.05, 1.92), floorMat)
    cabFloor.position.set(0, 0.62, 0.36)
    const firewall = new T.Mesh(new T.BoxGeometry(1.56, 0.30, 0.06), dashMat)
    firewall.position.set(0, 0.75, -0.58)
    // Low door cards/armrests (top edge y=0.86) keep side windows wide and panoramic.
    const doorCardL = new T.Mesh(new T.BoxGeometry(0.06, 0.24, 1.88), trimMat)
    doorCardL.position.set(-0.78, 0.74, 0.34)
    const doorCardR = new T.Mesh(new T.BoxGeometry(0.06, 0.24, 1.88), trimMat)
    doorCardR.position.set(0.78, 0.74, 0.34)
    const brow = new T.Mesh(new T.BoxGeometry(1.56, 0.09, 0.28), dashMat)
    brow.position.set(0, 0.87, -0.54); brow.rotation.x = -0.06
    const consoleBox = new T.Mesh(new T.BoxGeometry(0.24, 0.24, 1.06), dashMat)
    consoleBox.position.set(0, 0.74, -0.02)
    const binnacle = new T.Mesh(new T.BoxGeometry(0.36, 0.085, 0.14), carbonMat)
    binnacle.position.set(-0.36, 0.94, -0.52)

    // Color-matched sloping hood (front edge dips down toward -Z) + optional robotaxi cyan strip.
    const hoodMesh = new T.Mesh(new T.BoxGeometry(1.58, 0.06, 1.46), hoodMat)
    hoodMesh.position.set(0, 0.78, -1.32); hoodMesh.rotation.x = -0.12
    const hoodStrip = new T.Mesh(new T.BoxGeometry(1.42, 0.02, 0.045), autoStripMat)
    hoodStrip.position.set(0, 0.705, -2.01)

    // Left & right paint-matched side wing mirrors positioned just outside front door beltline.
    const makeSideMirror = sx => {
      const m = new T.Group()
      m.position.set(sx * 0.93, 0.95, -0.56)
      const stalk = new T.Mesh(new T.BoxGeometry(0.14, 0.036, 0.055), trimMat)
      stalk.position.set(-sx * 0.09, -0.03, 0.03)
      const shell = new T.Mesh(new T.BoxGeometry(0.19, 0.105, 0.11), hoodMat)
      const glass = new T.Mesh(new T.PlaneGeometry(0.16, 0.082), mirrorGlassMat)
      glass.position.set(0, 0, 0.058)
      m.add(stalk, shell, glass)
      return m
    }
    const mirrorL = makeSideMirror(-1), mirrorR = makeSideMirror(1)

    // Slim A / B / C pillars + high headliner (y=1.48) + interior rearview mirror.
    const aGeo = new T.BoxGeometry(0.048, 0.74, 0.055)
    const aL = new T.Mesh(aGeo, dashMat); aL.position.set(-0.76, 1.18, -0.46); aL.rotation.set(0.56, 0, -0.08)
    const aR = new T.Mesh(aGeo, dashMat); aR.position.set(0.76, 1.18, -0.46); aR.rotation.set(0.56, 0, 0.08)
    const bGeo = new T.BoxGeometry(0.046, 0.64, 0.075)
    const bL = new T.Mesh(bGeo, trimMat); bL.position.set(-0.78, 1.16, 0.36)
    const bR = new T.Mesh(bGeo, trimMat); bR.position.set(0.78, 1.16, 0.36)
    const cGeo = new T.BoxGeometry(0.058, 0.68, 0.14)
    const cL = new T.Mesh(cGeo, trimMat); cL.position.set(-0.75, 1.17, 1.12); cL.rotation.set(-0.42, 0, -0.06)
    const cR = new T.Mesh(cGeo, trimMat); cR.position.set(0.75, 1.17, 1.12); cR.rotation.set(-0.42, 0, 0.06)
    const headliner = new T.Mesh(new T.BoxGeometry(1.56, 0.05, 1.66), linerMat)
    headliner.position.set(0, 1.48, 0.32)
    const rearMirrorStem = new T.Mesh(new T.BoxGeometry(0.022, 0.09, 0.022), dashMat)
    rearMirrorStem.position.set(0, 1.42, -0.34)
    const rearMirror = new T.Mesh(new T.BoxGeometry(0.22, 0.055, 0.028), dashMat)
    rearMirror.position.set(0, 1.375, -0.33)
    const rearMirrorGlass = new T.Mesh(new T.PlaneGeometry(0.195, 0.04), mirrorGlassMat)
    rearMirrorGlass.position.set(0, 0, 0.015)
    rearMirror.add(rearMirrorGlass)

    // Adjacent empty front seat dynamically placed opposite player's occupied seat.
    const adjSeat = new T.Group()
    const adjCushion = new T.Mesh(new T.BoxGeometry(0.46, 0.09, 0.44), seatMat)
    adjCushion.position.set(0, 0.72, 0.08)
    const adjBack = new T.Mesh(new T.BoxGeometry(0.46, 0.46, 0.10), seatMat)
    adjBack.position.set(0, 0.96, 0.28); adjBack.rotation.x = 0.18
    const adjHead = new T.Mesh(new T.BoxGeometry(0.22, 0.16, 0.09), trimMat)
    adjHead.position.set(0, 1.24, 0.34)
    adjSeat.add(adjCushion, adjBack, adjHead)

    // Low rear bench + clear rear parcel shelf leaving panoramic rear glass completely open.
    const rearBench = new T.Mesh(new T.BoxGeometry(1.42, 0.12, 0.42), seatMat)
    rearBench.position.set(0, 0.72, 0.92)
    const rearBack = new T.Mesh(new T.BoxGeometry(1.42, 0.26, 0.11), seatMat)
    rearBack.position.set(0, 0.89, 1.12); rearBack.rotation.x = 0.2
    const rearDeck = new T.Mesh(new T.BoxGeometry(1.48, 0.05, 0.34), floorMat)
    rearDeck.position.set(0, 0.87, 1.28)

    // Left-side driver steering wheel (turns autonomously when riding in passenger seat!)
    const wheelPivot = new T.Group()
    wheelPivot.position.set(-0.36, 0.90, -0.42)
    wheelPivot.rotation.x = -0.38
    const rim = new T.Mesh(new T.TorusGeometry(0.145, 0.017, 10, 28), new T.MeshStandardMaterial({ color: 0x11151b, roughness: 0.62, metalness: 0.18 }))
    const topMark = new T.Mesh(new T.BoxGeometry(0.022, 0.038, 0.038), accentMat)
    topMark.position.set(0, 0.145, 0)
    const autoHalo = new T.Mesh(new T.TorusGeometry(0.158, 0.006, 8, 28), autoHaloMat)
    autoHalo.visible = false
    const hub = new T.Mesh(new T.CylinderGeometry(0.046, 0.048, 0.028, 16).rotateX(Math.PI / 2), carbonMat)
    const spokeL = new T.Mesh(new T.BoxGeometry(0.12, 0.024, 0.016), carbonMat); spokeL.position.set(-0.08, -0.01, 0)
    const spokeR = new T.Mesh(new T.BoxGeometry(0.12, 0.024, 0.016), carbonMat); spokeR.position.set(0.08, -0.01, 0)
    const spokeB = new T.Mesh(new T.BoxGeometry(0.026, 0.11, 0.016), carbonMat); spokeB.position.set(0, -0.075, 0)
    wheelPivot.add(rim, topMark, autoHalo, hub, spokeL, spokeR, spokeB)

    // Center infotainment tablet (Robotaxi autopilot UI vs sports car telemetry UI).
    const autoTex = makeInfoScreenTexture('auto')
    const sportTex = makeInfoScreenTexture('sport')
    const screenFrame = new T.Mesh(new T.BoxGeometry(0.29, 0.16, 0.018), carbonMat)
    screenFrame.position.set(0, 0.96, -0.50); screenFrame.rotation.x = -0.22
    const screenFaceMat = new T.MeshBasicMaterial({ map: autoTex || undefined, color: autoTex ? 0xffffff : 0x06b6d4 })
    const screenFace = new T.Mesh(new T.PlaneGeometry(0.265, 0.138), screenFaceMat)
    screenFace.position.z = 0.01
    screenFrame.add(screenFace)

    g.add(
      cabFloor, firewall, doorCardL, doorCardR, brow, consoleBox, binnacle,
      hoodMesh, hoodStrip, mirrorL, mirrorR,
      aL, aR, bL, bR, cL, cR, headliner, rearMirrorStem, rearMirror,
      adjSeat, rearBench, rearBack, rearDeck, wheelPivot, screenFrame,
    )
    g.traverse(o => { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false })
    terrain().scene.add(g)
    let hiddenVehRoot = null
    const restoreHiddenVeh = () => {
      if (hiddenVehRoot) {
        hiddenVehRoot.visible = true
        hiddenVehRoot = null
      }
    }
    return {
      group: g, wheelPivot,
      update(veh, thirdPerson, seat = 'driver') {
        const showIt = Boolean(veh && (veh.type === 'car' || veh.type === 'robotaxi') && !thirdPerson && !vehTransition)
        if (!showIt) {
          g.visible = false
          restoreHiddenVeh()
          return
        }
        // Hide opaque exterior greenhouse/GLB shell in 1P enclosed cars so interior windows stay crystal clear.
        const vehRoot = veh.model?.root || null
        if (hiddenVehRoot && hiddenVehRoot !== vehRoot) restoreHiddenVeh()
        if (vehRoot) { vehRoot.visible = false; hiddenVehRoot = vehRoot }
        g.visible = true
        g.position.set(veh.x, veh.y + (veh.type === 'car' ? -0.06 : 0), veh.z)
        g.rotation.order = 'YXZ'
        g.rotation.set(veh.pitch || 0, veh.yaw, veh.roll || 0)
        hoodMat.color.setHex(veh.paintColor ?? (veh.type === 'robotaxi' ? 0xf3f6fa : 0x1c3d4f))
        hoodStrip.visible = veh.type === 'robotaxi'
        wheelPivot.rotation.z = veh.steerAngle * 2.5
        const isAuto = veh.type === 'robotaxi'
        autoHalo.visible = isAuto && seat === 'passenger'
        adjSeat.position.x = seat === 'passenger' ? -0.36 : 0.36
        const wantTex = isAuto ? autoTex : sportTex
        if (wantTex && screenFaceMat.map !== wantTex) {
          screenFaceMat.map = wantTex
          screenFaceMat.needsUpdate = true
        }
      },
      dispose() {
        restoreHiddenVeh()
        g.removeFromParent()
        autoTex?.dispose?.()
        sportTex?.dispose?.()
        g.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.() })
      },
    }
  }

  function triggerAction(type, duration = 0.65) {
    if (vehicles?.active && type !== 'horn') return
    actionState = { type, t: 0, duration }
    if (type === 'door-open') audio.playDoorLatch?.()
    else if (type === 'button-press') audio.playButtonBeep?.()
    animate()
  }

  function startVehicleTransition(kind, v, exitSpot = null, seat = 'driver') {
    const isPass = seat === 'passenger'
    const rt = v.getRiderTransform ? v.getRiderTransform(seat) : null
    const sin = Math.sin(v.yaw), cos = Math.cos(v.yaw)
    const seatWorld = rt
      ? { x: rt.x, y: rt.y, z: rt.z }
      : { x: v.x + (isPass ? 0.36 : -0.36) * cos, y: v.y - 0.34, z: v.z - (isPass ? 0.36 : -0.36) * sin }
    const sideDist = v.type === 'bike' ? 0.92 : 1.56
    const sideSign = isPass ? 1 : -1
    const toWorld = (lx, lz, y = v.y) => ({
      x: v.x + lx * cos + lz * sin,
      y,
      z: v.z - lx * sin + lz * cos,
    })
    const sideWorld = exitSpot || {
      x: v.x + cos * sideDist * sideSign,
      y: groundAt(v.x + cos * sideDist * sideSign, v.z - sin * sideDist * sideSign, v.y) ?? v.y,
      z: v.z - sin * sideDist * sideSign,
    }
    let waypoints = null
    let delayFrac = 0
    let duration = v.type === 'bike' ? 0.56 : 0.78
    const enclosed = v.type === 'car' || v.type === 'robotaxi'
    const doorSill = enclosed ? toWorld(sideSign * 1.04, 0.14, v.y) : seatWorld
    if (v.type !== 'bike') {
      if (isPass) v.targetPassengerDoorAngle = 1.05
      else v.targetDoorAngle = 1.02
      audio.playDoorLatch?.()
      if (kind === 'enter') {
        // Build a hull-safe piecewise path outside the car to the open doorway threshold.
        const dx = player.x - v.x, dz = player.z - v.z
        const lx = dx * cos - dz * sin
        const lz = dx * sin + dz * cos
        const doorSide = toWorld(sideSign * 1.56, 0.14, groundAt(sideWorld.x, sideWorld.z, v.y) ?? v.y)
        waypoints = [{ x: player.x, y: ground, z: player.z }]
        if (lx * sideSign < 1.15) {
          // Route clear around the hood or trunk flank so the player never passes through the car body.
          const clearZ = lz >= 0 ? Math.max(lz, 2.55) : Math.min(lz, -2.55)
          const corner1 = toWorld(lx, clearZ, v.y)
          const corner2 = toWorld(sideSign * 1.72, clearZ, v.y)
          waypoints.push(corner1, corner2)
          duration = 1.05
        }
        waypoints.push(doorSide, doorSill)
      } else if (enclosed) {
        // Wait for door swing before stepping outward from the doorway threshold.
        waypoints = [doorSill, sideWorld]
        delayFrac = 0.24
      }
    }
    const startPos = kind === 'enter' ? { x: player.x, y: ground, z: player.z } : (enclosed ? doorSill : seatWorld)
    const endPos = kind === 'enter' ? (enclosed ? doorSill : seatWorld) : sideWorld
    vehTransition = {
      kind, vehicle: v, seat, t: 0, duration, delayFrac, closedDoor: false, waypoints,
      startPos, endPos,
      startYaw: kind === 'enter' ? bodyYaw : v.yaw,
      endYaw: kind === 'enter' ? v.yaw : Math.atan2(-(v.x - sideWorld.x), -(v.z - sideWorld.z)),
    }
    animate()
  }

  function startTaxiHail(dest) {
    if (!vehicles || !dest) return null
    if (activeWalkFloor) { notify('请先出楼', '室内楼层无法呼叫无人车，请先返回室外', false); return null }
    if (vehicles.active) { notify('已在车内', '请先下车后再呼叫无人车', false); return null }
    void ensureDistrict?.()
    const target = Array.isArray(dest.target)
      ? { name: dest.name, x: dest.target[0], z: dest.target[2] }
      : { name: dest.name || '目的地', x: dest.x, z: dest.z }
    const snap = vehicles.hailRobotaxi(target, player, yaw)
    animate()
    return snap
  }

  function cancelTaxiRide() {
    if (!vehicles) return false
    if (vehicles.active && vehicles.activeSeat === 'passenger') {
      const v = vehicles.active
      const out = vehicles.exit(player)
      if (out) {
        ground = out.ground; yaw = bodyYaw = out.yaw; eyeState.y = null
        startVehicleTransition('exit', v, { x: out.x, y: out.ground, z: out.z }, 'passenger')
      }
      speedo.hidden = true; zoneMark.hidden = false
    }
    const ok = vehicles.cancelTaxi()
    phone?.setWaypoint(null)
    refreshGpsRoute(performance.now(), true)
    refreshAction(); animate()
    return ok
  }
  function notify(tag, msg, chime = true) {
    bnTag.textContent = tag
    bnMsg.textContent = msg
    banner.classList.add('show')
    clearTimeout(bannerTimer)
    bannerTimer = setTimeout(() => banner.classList.remove('show'), 4800)
    if (chime) audio.playNotification()
  }

  function pose() {
    return { mode: 'walk', x: player.x, z: player.z, y: ground + 1.68 + motion.jumpHeight, yaw: -bodyYaw, pitch }
  }

  function refreshGpsRoute(now, force = false) {
    const wp = phone?.waypoint
    if (!wp) { gpsRoute = null; lastRouteKey = ''; return }
    const key = `${wp.x.toFixed(0)},${wp.z.toFixed(0)}`
    if (force || key !== lastRouteKey || now - lastRouteAt > 1800) {
      lastRouteKey = key
      lastRouteAt = now
      gpsRoute = computeGpsRoute([player.x, player.z], [wp.x, wp.z])
    }
  }

  function checkMissions() {
    for (const ms of missions) {
      if (ms.done) continue
      const d = Math.hypot(ms.target[0] - player.x, ms.target[2] - player.z)
      if (ms.type === 'drive-gate' && vehicles?.active && d < 14 && Math.abs(player.z - 32.3) < 11) {
        ms.done = true
        score += ms.reward
        audio.playMissionComplete()
        notify('任务完成 · +' + ms.reward + '★', `${ms.title} — 智能道闸已自动感应放行！`, false)
      } else if (ms.type === 'visit' && d < 16 && Math.abs(ms.target[1] - (ground + 1.4)) < 6) {
        ms.done = true
        score += ms.reward
        audio.playMissionComplete()
        notify('任务完成 · +' + ms.reward + '★', `${ms.title} 已打卡！`, false)
      }
    }
  }

  async function goToIndoorFloor(place) {
    if (!place || floorLoading) return false
    floorLoading = true
    try {
      if (vehicles?.active) { vehicles.exit(player); speedo.hidden = true; zoneMark.hidden = false }
      const loaded = await enterWalkFloor?.(place)
      if (!loaded || !active) return false
      collider?.invalidate()
      const items = place.items || []
      const liftItem = items.find(i => /电梯/.test(i.name || '')) || items[0]
      const anchor = liftItem?.point || place.target
      const anchorX = anchor[0]
      const anchorZ = anchor.length === 3 ? anchor[2] : anchor[1]
      const spot = collider
        ? collider.findOpenSpot(anchorX, anchorZ, loaded.base, liftItem?.polygon, pointInPolygon)
        : { x: anchorX, y: loaded.base + 0.02, z: anchorZ, bestYaw: 0 }
      activeWalkFloor = { place, base: loaded.base, items, buildingId: place.floor.parentId }
      player.set(spot.x, 0, spot.z); ground = spot.y
      yaw = bodyYaw = spot.bestYaw; pitch = -0.06
      eyeState.y = null; motion.reset(ground); camCtrl.reset(player, ground, yaw)
      notify('室内电梯', `已抵达 ${place.name}`, false)
      audio.playGateChime()
      actionKey = ''; show(0); animate()
      return true
    } finally {
      floorLoading = false
    }
  }

  function returnToBuildingGround(buildingId = 'c8') {
    activeWalkFloor = null
    leaveWalkFloor?.()
    collider?.invalidate()
    if (buildingId === 'c8') {
      const y = groundAt(C8_ENTRY_SPOT[0], C8_ENTRY_SPOT[2], 0) ?? 0
      player.set(C8_ENTRY_SPOT[0], 0, C8_ENTRY_SPOT[2]); ground = y
      yaw = bodyYaw = 0; pitch = -0.06
    }
    eyeState.y = null; motion.reset(ground); camCtrl.reset(player, ground, yaw)
    notify('室内电梯', `已返回 ${buildingId.toUpperCase()} · 1 层`, false)
    audio.playGateChime()
    actionKey = ''; show(0); animate()
  }

  function currentFloorBuilding() {
    if (activeWalkFloor) return activeWalkFloor.buildingId
    if (inC8FirstFloor(player.x, player.z, ground)) return 'c8'
    const floors = getFloorPlaces?.() || []
    for (const p of floors) {
      if (ground >= -0.6 && ground <= 2.8 && p.floor?.polygon && pointInPolygon(player.x, player.z, p.floor.polygon, 0.5)) {
        return p.floor.parentId
      }
    }
    return null
  }

  function refreshAction() {
    const veh = vehicles?.active
    let next = null
    if (!veh) {
      const bId = currentFloorBuilding()
      const bFloors = bId ? (getFloorPlaces?.() || []).filter(p => p.floor.parentId === bId) : []
      if (activeWalkFloor) {
        const others = bFloors.filter(p => p.id !== activeWalkFloor.place.id)
        const choices = [
          { name: '1 层（展厅/入口）', run: () => returnToBuildingGround(activeWalkFloor.buildingId) },
          ...others.map(p => ({ name: `${p.floor.level} 层（室内）`, run: () => { void goToIndoorFloor(p) } })),
        ]
        next = { label: `${activeWalkFloor.buildingId.toUpperCase()} · ${activeWalkFloor.place.floor.level} 层电梯厅`, choices }
      } else {
        const worldAct = terrain()?.action?.(pose())
        const nearVeh = vehicles?.nearest(player.x, player.z, 4.4)
        if (worldAct) next = worldAct
        else if (bId && bFloors.length) {
          if (bFloors.length === 1) {
            const target = bFloors[0]
            next = { label: `按 E 乘电梯前往 ${target.name}（室内）`, run: () => { void goToIndoorFloor(target) } }
          } else {
            next = {
              label: `${bId.toUpperCase()} · 1 层电梯（选择室内楼层）`,
              choices: bFloors.map(p => ({ name: `${p.floor.level} 层`, run: () => { void goToIndoorFloor(p) } })),
            }
          }
        } else if (nearVeh) {
          const waitPass = vehicles?.taxiRide?.phase === 'arrived_pickup' && vehicles.taxiRide.vehicleId === nearVeh.id
          next = waitPass
            ? { label: '按 F 坐上无人车副驾', run: () => enterVehicle(false, 'passenger'), isVehicle: true }
            : { label: `按 F ${nearVeh.type === 'bike' ? '骑行' : '驾驶'} ${nearVeh.spec.label}`, run: () => enterVehicle(), isVehicle: true }
        }
      }
    }
    const key = next ? `${next.label}|${Boolean(next.run)}|${Boolean(next.isVehicle)}|${next.choices?.map(c => c.name).join(',') || ''}` : ''
    action = next
    if (key === actionKey) return
    actionKey = key
    actionBox.hidden = !action
    actionBox.replaceChildren()
    if (!action) return
    const title = document.createElement(action.run ? 'button' : 'span')
    title.textContent = action.label
    if (action.run) {
      title.prepend(createElement(action.isVehicle ? Car : Hand))
      title.onclick = () => { action.isVehicle ? enterVehicle() : interact(); refocusHost() }
    }
    actionBox.append(title)
    action.choices?.forEach((choice, i) => {
      const button = document.createElement('button')
      button.textContent = choice.name
      button.onclick = () => { interact(i); refocusHost() }
      actionBox.append(button)
    })
  }

  function interact(index) {
    const current = action
    const run = index == null ? current?.run : current?.choices?.[index]?.run
    if (!run) return
    const label = current?.label || ''
    if (/电梯|楼层|展厅|层/.test(label)) triggerAction('button-press', 0.55)
    else if (/门|闸|进入|打开/.test(label)) triggerAction('door-open', 0.65)
    run(); animate()
  }

  function finishEnterVehicle(entered, seat = 'driver') {
    yaw = bodyYaw = entered.yaw; pitch = entered.type === 'bike' ? -0.1 : -0.06
    lastVehYaw = entered.yaw; lastVehManualLookAt = 0
    motion.reset(entered.y)
    if (seat === 'passenger') {
      tipTitle.textContent = `副驾乘坐 · ${entered.spec.label}`
      tipBody.innerHTML = '无人车自动驾驶中 · 拖动鼠标环顾车内与窗外<br><kbd>Space</kbd> 快速直达 · <kbd>V</kbd> 视角 · <kbd>T</kbd> 手机 · <kbd>F</kbd> 提前下车'
    } else {
      tipTitle.textContent = `驾驶中 · ${entered.spec.label}`
      tipBody.innerHTML = '<kbd>W</kbd><kbd>S</kbd> 油门/刹车 · <kbd>A</kbd><kbd>D</kbd> 转向 · <kbd>Space</kbd> 手刹漂移<br><kbd>H</kbd> 喇叭 · <kbd>V</kbd> 视角 · <kbd>F</kbd> 下车'
    }
    speedo.hidden = false; zoneMark.hidden = true
    vehName.textContent = seat === 'passenger' ? `${entered.spec.label} · 副驾自动驾驶` : entered.spec.label
    notify(
      seat === 'passenger' ? '副驾已就座' : '载具已就绪',
      seat === 'passenger' ? '系好安全带，无人车正在自动驾驶前往目的地' : `${entered.spec.label} · 靠近东门智能道闸将自动抬杆放行`,
    )
    refreshAction(); animate()
  }

  function enterVehicle(instant = false, seat = null) {
    if (!vehicles || vehTransition) return
    audio.unlock()
    if (vehicles.active) {
      const v = vehicles.active
      const wasPass = vehicles.activeSeat === 'passenger'
      const out = vehicles.exit(player)
      if (wasPass) vehicles.cancelTaxi()
      if (out) {
        ground = out.ground; yaw = bodyYaw = out.yaw; eyeState.y = null; lastVehYaw = null
        if (!instant) startVehicleTransition('exit', v, { x: out.x, y: out.ground, z: out.z }, wasPass ? 'passenger' : 'driver')
      }
      motion.reset(ground)
      tipTitle.textContent = '校园自由探索'
      tipBody.innerHTML = '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动 · <kbd>Shift</kbd> 疾跑 · <kbd>Space</kbd> 跳跃 · <kbd>G</kbd> 挥手<br><kbd>V</kbd> 视角 · <kbd>M</kbd> 矢量地图 · <kbd>T</kbd> 手机 · <kbd>F</kbd> 上下车'
      speedo.hidden = true; zoneMark.hidden = false
      refreshAction(); animate(); return
    }
    const nearVeh = vehicles.nearest(player.x, player.z, vehicles.taxiRide?.phase === 'arrived_pickup' ? 8.5 : 4.4)
    if (!nearVeh) return
    const targetSeat = seat || (vehicles.taxiRide?.phase === 'arrived_pickup' && vehicles.taxiRide.vehicleId === nearVeh.id ? 'passenger' : 'driver')
    if (instant) {
      const entered = vehicles.enterVehicleDirect(nearVeh, targetSeat)
      if (entered) {
        finishEnterVehicle(entered, targetSeat)
        if (targetSeat === 'passenger') vehicles.startTaxiTrip()
      }
      return
    }
    startVehicleTransition('enter', nearVeh, null, targetSeat)
  }

  function updateKeys() {
    keys.clear()
    for (const key of held.values()) keys.add(key)
    for (const button of pad.children) button.setAttribute('aria-pressed', String(keys.has(button.dataset.move)))
    updateStatus()
    if (keys.size) animate()
  }
  function releaseKeys() {
    for (const id of [...held.keys()]) {
      for (const button of pad.children) if (button.hasPointerCapture?.(id)) button.releasePointerCapture(id)
    }
    held.clear(); updateKeys()
  }
  function cancelInput() {
    motion.reset(ground); releaseKeys()
    hoverMouse = null
    if (drag) { if (canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id); drag = null }
    if (active) canvas.style.cursor = 'grab'
  }
  function press(source, key) { held.set(source, key); updateKeys() }

  function groundAt(x, z, previous = ground) {
    const height = terrain()?.walk?.(x, z, previous)
    return Number.isFinite(height) ? height : null
  }
  function walkSurface(x, z, previous = ground) {
    if (activeWalkFloor) {
      const items = activeWalkFloor.items || []
      const insideAny = items.some(it => pointInPolygon(x, z, it.polygon, 0.45))
      if (!insideAny) return null
      if (collider?.isSolidBlocked?.(player.x, player.z, x, z, previous, 0.32, 'indoor')) return null
      return collider ? collider.sampleIndoorFloor(x, z, activeWalkFloor.base) : activeWalkFloor.base + 0.02
    }
    const h = groundAt(x, z, previous)
    if (h == null) return null
    if (collider?.hitLowObstacle?.(x, z, h)) return null
    if (vehicles?.isBlockedForPlayer?.(x, z, h, 0.34)) return null
    if (people?.isBlockedForPlayer?.(player.x, player.z, x, z, h, 0.48)) return null
    if (getGatesApi?.()?.isBarrierBlocking?.(x, z, 0.34)) return null
    if (collider?.isSolidBlocked?.(player.x, player.z, x, z, h, 0.34, 'community')) return null
    return h
  }
  function nearestGround(x, z, minimum = 0, feet = 0) {
    x = clamp(x, -1095, 1495); z = clamp(z, -695, 795)
    const direct = minimum <= 0 ? groundAt(x, z, feet) : null
    if (direct != null && (feet === 0 || Math.abs(direct - feet) < .6)) return { x, z, y: direct }
    for (let radius = Math.max(.35, minimum); radius <= 72; radius += radius < 3 ? .35 : 2) {
      for (let i = 0; i < 16; i++) {
        const angle = i * Math.PI / 8
        const px = clamp(x + Math.sin(angle) * radius, -1095, 1495)
        const pz = clamp(z + Math.cos(angle) * radius, -695, 795)
        const y = groundAt(px, pz, feet)
        if (y != null && (feet === 0 || Math.abs(y - feet) < .6)) return { x: px, z: pz, y }
      }
    }
    return null
  }

  function sharedState() {
    const light = getLighting?.() || { time: 0, season: 0 }
    const allFloors = getFloorPlaces?.() || []
    const extraMarks = [
      { id: 'c8-f1', name: 'C8 · 1 层展厅', target: [C8_ENTRY_SPOT[0], 0, C8_ENTRY_SPOT[2]], walk: [C8_ENTRY_SPOT[0], C8_ENTRY_SPOT[2], 0, 0] },
      ...allFloors.map(p => ({ id: p.id, name: `${p.name}（室内）`, target: p.target, isWalkFloor: true, floorPlace: p })),
    ]
    const mergedMarks = [...landmarks]
    for (const em of extraMarks) if (!mergedMarks.some(m => m.id === em.id)) mergedMarks.push(em)
    return {
      player: { x: player.x, z: player.z },
      yaw: vehicles?.active ? vehicles.active.yaw : yaw,
      near: activeWalkFloor ? activeWalkFloor.place.name : nearName,
      clock: CLOCK_LABEL[light.time ?? 0] || '14:20',
      lighting: light,
      weather: weather?.state,
      vehicle: vehicles?.active || null,
      activeSeat: vehicles?.activeSeat || 'driver',
      taxiRide: vehicles?.taxiRide || null,
      speed: motion.speed,
      stamina: motion.stamina,
      appearance: people?.appearance || { model: 'walker', palette: 'urban' },
      cameraMode: camCtrl.mode,
      trafficEnabled: Boolean(vehicles?.trafficEnabled),
      markers: vehicles?.getMapMarkers() || [],
      gates: getGatesApi?.()?.states?.() || [],
      landmarks: mergedMarks,
      missions,
      score,
      visitedCount: visited.size,
      distance: totalDist,
      waypoint: phone?.waypoint || null,
      route: gpsRoute,
      radio: audio.radio,
      muted: audio.muted,
      fullMapOpen: Boolean(fullMap?.open),
    }
  }

  function updateStatus() {
    let near = '', best = 160 * 160, bestId = null
    for (const place of landmarks) {
      const dy = (place.target[1] - (ground + 1.4)) * 4
      const d = (place.target[0] - player.x) ** 2 + (place.target[2] - player.z) ** 2 + dy * dy
      if (d < best) { best = d; near = place.name; bestId = place.id }
    }
    nearName = activeWalkFloor ? activeWalkFloor.place.name : (near || '校园漫步')
    if (bestId && Math.sqrt(best) < 35 && !visited.has(bestId)) {
      visited.add(bestId)
      score += 10
    }
    const light = getLighting?.() || { time: 0, season: 0 }
    const wId = weather?.state?.id || 'clear'
    const wp = phone?.waypoint
    const nextMs = missions.find(m => !m.done)
    const objLabel = wp ? `GPS 导航：${wp.name} · ${Math.round(gpsRoute?.distance || Math.hypot(wp.x - player.x, wp.z - player.z))} m` : (nextMs ? `${nextMs.title}：${nextMs.desc}` : '')
    const key = `${nearName}|${light.time}|${wId}|${score}|${camCtrl.mode}|${objLabel}`
    if (key === statusKey) return
    statusKey = key
    zoneName.textContent = nearName
    statTime.textContent = `${light.time === 2 ? '☾' : '☀'} ${CLOCK_LABEL[light.time ?? 0]}  ${TEMP_LABEL[wId] || '22°'}`
    statScore.textContent = `★ ${score}`
    objEl.hidden = !objLabel
    if (objLabel) objTxt.textContent = objLabel
    camTxt.textContent = CAM_SHORT[camCtrl.mode] || '1P'
    camBtn.title = `当前：${CAMERA_LABELS[camCtrl.mode]} (按 V 切换)`
  }

  function syncHudModes() {
    hud.classList.toggle('cw-cinematic', camCtrl.isCinematic)
    document.body.classList.toggle('cw-cinematic', camCtrl.isCinematic)
    hud.classList.toggle('cw-snap', Boolean(phone?.snapActive))
    camTxt.textContent = CAM_SHORT[camCtrl.mode] || '1P'
  }

  async function teleportToLandmark(place) {
    if (!place) return
    if (place.isWalkFloor && place.floorPlace) return goToIndoorFloor(place.floorPlace)
    if (activeWalkFloor) { activeWalkFloor = null; leaveWalkFloor?.(); collider?.invalidate() }
    if (vehicles?.active) { vehicles.exit(player); lastVehYaw = null; speedo.hidden = true; zoneMark.hidden = false }
    if (place.customMapPoint) {
      const tx = place.target[0], tz = place.target[2]
      if (Math.abs(tx) > 160 || Math.abs(tz) > 160) {
        try { await Promise.race([ensureDistrict?.(), new Promise(r => setTimeout(r, 3000))]) } catch {}
      }
      if (!active) return
    } else {
      await preparePlace?.(place)
      if (!active) return
    }
    const authored = Array.isArray(place.walk) && place.walk.length >= 3 ? place.walk.map(Number) : null
    const spot = authored
      ? nearestGround(authored[0], authored[1], 0, authored[3] ?? 0)
      : (nearestGround(place.target[0], place.target[2], place.customMapPoint ? 0 : 2, 0)
        || (place.customMapPoint && (nearestGround(place.target[0], place.target[2], 0, -5.24) || nearestGround(place.target[0], place.target[2], 0, 4.5))))
    if (!spot) {
      if (place.customMapPoint) notify('无法传送', '目标点附近暂无可步行地面', false)
      return
    }
    player.set(spot.x, 0, spot.z); ground = spot.y
    yaw = bodyYaw = authored ? -authored[2] : yaw
    pitch = Number.isFinite(place.walkPitch) ? place.walkPitch : -0.08
    eyeState.y = null; motion.reset(ground); camCtrl.reset(player, ground, yaw)
    refreshGpsRoute(performance.now(), true)
    collider?.invalidate()
    if (place.customMapPoint) {
      audio.playTeleport?.()
      notify('传送完成', `已传送至 ${place.name}`, false)
    }
    show(0); animate()
  }

  function show(dt = 0) {
    const veh = vehicles?.active || null
    const indoors = Boolean(activeWalkFloor || terrain()?.indoors?.({ x: player.x, y: ground + 1.0, z: player.z }))
    const extraCamBoxes = camCtrl.isThirdPerson ? (vehicles?.getCameraBoxes?.(veh) || null) : null
    const camInfo = camCtrl.apply({ dt, player, ground, yaw, pitch, bodyYaw, motion, vehicle: veh, indoors, eyeState, extraCamBoxes })
    syncHudModes()
    people?.placeBody(player, ground, veh ? veh.yaw : bodyYaw, motion, {
      dt, thirdPerson: camInfo.thirdPerson, closeFallback: Boolean(camInfo.closeFallback),
      phoneOpen: Boolean(phone?.open), vehicle: veh, camYaw: yaw, camPitch: pitch,
      actionState, vehTransition,
    })
    cockpitRig?.update(veh, camInfo.thirdPerson, vehicles?.activeSeat || 'driver')
    if (veh) {
      const isPass = vehicles?.activeSeat === 'passenger'
      speedo.hidden = false; zoneMark.hidden = true
      speedNum.textContent = String(Math.round(Math.abs(veh.speed) * 3.6))
      vehName.textContent = isPass ? `${veh.spec.label} · 副驾自动驾驶` : veh.spec.label
      if (vehHint) vehHint.innerHTML = isPass
        ? 'F 提前下车 · Space 快速直达 · V 视角'
        : '<span id="cwDriftTag">DRIFT</span> F 下车 · Space 漂移'
      if (skipTaxiBtn) skipTaxiBtn.hidden = !isPass
      if (!isPass) hud.querySelector('#cwDriftTag')?.classList.toggle('on', Boolean(veh.drifting))
    } else {
      speedo.hidden = true; zoneMark.hidden = false
      if (skipTaxiBtn) skipTaxiBtn.hidden = true
    }
    updateStatus()
    refreshAction()
    redraw()
    return camInfo
  }

  function tick(now) {
    frame = null
    if (!active || document.hidden || overlayOpen()) return
    const dt = clamp((now - last) / 1000, 0, .1)
    last = now
    const busyTerrain = terrain().tick?.(dt, { pose: pose(), carry: dy => { ground += dy } })
    const veh = vehicles?.active || null
    const lightState = getLighting?.() || { time: 0, season: 0 }
    const isNight = lightState.time >= 1
    const prevX = player.x, prevZ = player.z

    if (!floorQueryStarted && (Math.hypot(player.x - c8Center[0], player.z - c8Center[1]) < 55 || Math.hypot(player.x - 8, player.z + 84) < 45)) {
      floorQueryStarted = true
      ensureFloorPlaces?.().then(() => { actionKey = ''; refreshAction(); animate() }).catch(() => { floorQueryStarted = false })
    }

    lastEscalator = null
    if (actionState) {
      actionState.t += dt
      if (actionState.t >= actionState.duration) actionState = null
    }
    if (vehTransition) {
      vehTransition.t += dt
      const u = clamp(vehTransition.t / Math.max(0.01, vehTransition.duration), 0, 1)
      const dFrac = vehTransition.delayFrac || 0
      const moveU = dFrac > 0 ? clamp((u - dFrac) / Math.max(0.01, 1 - dFrac), 0, 1) : u
      const e = moveU * moveU * (3 - 2 * moveU)
      if (vehTransition.waypoints && vehTransition.waypoints.length >= 2) {
        const wps = vehTransition.waypoints
        const segLens = []
        let total = 0
        for (let i = 1; i < wps.length; i++) {
          const l = Math.hypot(wps[i].x - wps[i - 1].x, wps[i].z - wps[i - 1].z)
          segLens.push(l); total += l
        }
        let targetD = total * e
        let segI = 0
        while (segI < segLens.length - 1 && targetD > segLens[segI]) {
          targetD -= segLens[segI]; segI++
        }
        const a = wps[segI], b = wps[segI + 1]
        const frac = segLens[segI] > 1e-4 ? clamp(targetD / segLens[segI], 0, 1) : 1
        player.x = T.MathUtils.lerp(a.x, b.x, frac)
        player.z = T.MathUtils.lerp(a.z, b.z, frac)
        ground = T.MathUtils.lerp(a.y, b.y, frac)
        const desiredYaw = segI < segLens.length - 1 && segLens[segI] > 0.1
          ? Math.atan2(-(b.x - a.x), -(b.z - a.z))
          : vehTransition.endYaw
        const dyaw = Math.atan2(Math.sin(desiredYaw - bodyYaw), Math.cos(desiredYaw - bodyYaw))
        bodyYaw += dyaw * (1 - Math.exp(-12 * dt))
      } else {
        player.x = T.MathUtils.lerp(vehTransition.startPos.x, vehTransition.endPos.x, e)
        player.z = T.MathUtils.lerp(vehTransition.startPos.z, vehTransition.endPos.z, e)
        ground = T.MathUtils.lerp(vehTransition.startPos.y, vehTransition.endPos.y, e)
        const dyaw = Math.atan2(Math.sin(vehTransition.endYaw - vehTransition.startYaw), Math.cos(vehTransition.endYaw - vehTransition.startYaw))
        bodyYaw = vehTransition.startYaw + dyaw * e
      }
      if (!camCtrl.isThirdPerson && (vehTransition.vehicle.type === 'car' || vehTransition.vehicle.type === 'robotaxi')) {
        const doorEyeY = vehTransition.vehicle.y + 1.24
        eyeState.y = eyeState.y == null ? doorEyeY : T.MathUtils.damp(eyeState.y, doorEyeY, 10, dt)
      }
      if (vehTransition.kind === 'enter' && vehTransition.vehicle.type !== 'bike' && u > 0.72 && !vehTransition.closedDoor) {
        vehTransition.closedDoor = true
        if (vehTransition.seat === 'passenger') vehTransition.vehicle.targetPassengerDoorAngle = 0
        else vehTransition.vehicle.targetDoorAngle = 0
        audio.playDoorClose?.()
      } else if (vehTransition.kind === 'exit' && vehTransition.vehicle.type !== 'bike' && u > 0.6 && !vehTransition.closedDoor) {
        vehTransition.closedDoor = true
        if (vehTransition.seat === 'passenger') vehTransition.vehicle.targetPassengerDoorAngle = 0
        else vehTransition.vehicle.targetDoorAngle = 0
        audio.playDoorClose?.()
      }
      if (u >= 1) {
        const done = vehTransition
        vehTransition = null
        if (done.kind === 'enter') {
          const entered = vehicles?.enterVehicleDirect?.(done.vehicle, done.seat)
          if (entered) {
            finishEnterVehicle(entered, done.seat)
            if (done.seat === 'passenger') vehicles?.startTaxiTrip?.()
          }
        } else {
          ground = done.endPos.y
          eyeState.y = null
        }
      }
    } else if (!veh) {
      ground = motion.step(dt, keys, yaw, player, ground, walkSurface)
      if (motion.grounded && !activeWalkFloor) {
        const conv = escalatorVelocity(player.x, ground, player.z)
        if (conv) {
          lastEscalator = conv
          const nx = player.x + conv.vx * dt
          const nz = player.z + conv.vz * dt
          const nh = groundAt(nx, nz, ground)
          if (nh != null && Math.abs(nh - ground) <= 0.65) {
            player.x = nx; player.z = nz; ground = nh
          } else {
            const hx = groundAt(nx, player.z, ground)
            if (hx != null && Math.abs(hx - ground) <= 0.65) { player.x = nx; ground = hx }
            const hz = groundAt(player.x, nz, ground)
            if (hz != null && Math.abs(hz - ground) <= 0.65) { player.z = nz; ground = hz }
          }
        }
      }
      if (motion.stepPulse) audio.playFootstep('pave', (weather?.state?.wetness || 0) > 0.35)
      if (motion.justLanded) audio.playLand()
      if (camCtrl.isThirdPerson) {
        const mdx = player.x - prevX, mdz = player.z - prevZ
        if (Math.hypot(mdx, mdz) > 0.002) {
          const moveYaw = Math.atan2(-mdx, -mdz)
          const diff = Math.atan2(Math.sin(moveYaw - bodyYaw), Math.cos(moveYaw - bodyYaw))
          bodyYaw += diff * (1 - Math.exp(-12 * dt))
        }
      } else bodyYaw = yaw
    } else {
      ground = veh.y; bodyYaw = veh.yaw
      if (lastVehYaw === null) lastVehYaw = veh.yaw
      const dVehYaw = wrapAngle(veh.yaw - lastVehYaw)
      lastVehYaw = veh.yaw
      if (!camCtrl.isThirdPerson) {
        yaw += dVehYaw
        clampVehicleLook(veh)
        if (now - lastVehManualLookAt > 2400 && Math.abs(veh.speed) > 1.2) {
          yaw = veh.yaw + T.MathUtils.damp(wrapAngle(yaw - veh.yaw), 0, 2.6, dt)
        }
      } else if (now - lastVehManualLookAt > 1800 && Math.abs(veh.speed) > 0.6) {
        yaw = veh.yaw + T.MathUtils.damp(wrapAngle(yaw - veh.yaw), 0, 2.8, dt)
      }
    }
    totalDist += Math.hypot(player.x - prevX, player.z - prevZ)

    if (dt > 0.001) moveVel.set((player.x - prevX) / dt, 0, (player.z - prevZ) / dt)
    const wOut = weather?.update(dt, { x: player.x, y: ground + 1.0, z: player.z }, moveVel)
    lastUsingDriveRain = Boolean(wOut?.usingDriveRain)
    if (wOut) {
      const wl = getWalkLighting?.()
      if (wl) wl.setWeather({
        wetness: wOut.wetness, rain: wOut.rain, fogMul: wOut.fogMul, sunMul: wOut.sunMul,
        exposureMul: wOut.exposureMul, lampBoost: wOut.lampBoost, lightning: wOut.lightning, time: wOut.time,
      })
      people?.setWeather?.({ rain: wOut.rain })
    }
    audio.updateAmbience({
      rain: wOut?.rain || 0, indoors: Boolean(wOut?.indoors || activeWalkFloor),
      vehicleSpeed: veh?.speed || 0, vehicleType: veh?.type || null, drifting: Boolean(veh?.drifting), dt,
    })

    const vehBusy = vehicles?.update(dt, now, player, keys, isNight || (wOut?.lampBoost || 0) > 15)
    checkMissions()
    refreshGpsRoute(now)
    const camInfo = show(dt)
    const armBusy = Boolean(phoneArm?.update(dt, Boolean(phone?.open) && !camCtrl.isThirdPerson && !veh))
    phone?.update(now)
    fullMap?.refresh?.()
    const nearby = people?.update(dt, {
      playerPos: { x: player.x, y: ground, z: player.z },
      vehicles: vehicles?.getObstacles?.() || [],
    })

    if (keys.size || motion.moving || busyTerrain || nearby || camInfo.busy || vehBusy || wOut?.busy || phone?.open || fullMap?.open || Boolean(lastEscalator) || armBusy || Boolean(actionState) || Boolean(vehTransition)) {
      frame = requestAnimationFrame(tick)
    }
  }

  function animate() {
    if (active && !frame) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }

  function start(options = {}) {
    if (active || !terrain()) return false
    const target = options.target || [controls.target.x, controls.target.z]
    const authored = Array.isArray(options.walk) && options.walk.length >= 3 ? options.walk.map(Number) : null
    if (authored && authored.slice(0, 3).every(Number.isFinite)) {
      const spot = nearestGround(authored[0], authored[1], 0, authored[3] ?? 0)
      if (!spot) throw Error('附近没有可步行的地面')
      player.set(spot.x, 0, spot.z); ground = spot.y; yaw = bodyYaw = -authored[2]
      pitch = Number.isFinite(options.walkPitch) ? options.walkPitch : -.08
    } else {
      const spot = nearestGround(target[0], target.length === 3 ? target[2] : target[1], options.standOff || 0)
      if (!spot) throw Error('附近没有可步行的地面')
      player.set(spot.x, 0, spot.z); ground = spot.y
      const look = options.lookAt || target
      const tx = look[0], tz = look.length === 3 ? look[2] : look[1]
      yaw = bodyYaw = Math.abs(tx - player.x) + Math.abs(tz - player.z) > .01 ? Math.atan2(player.x - tx, player.z - tz) : controls.getAzimuthalAngle()
      pitch = -.08
    }
    saved = {
      position: camera.position.clone(), quaternion: camera.quaternion.clone(),
      target: controls.target.clone(), fov: camera.fov, near: camera.near, enabled: controls.enabled,
    }
    active = true; controls.enabled = false; eyeState.y = null; statusKey = ''; actionKey = ''
    missions = makeMissions(landmarks); visited = new Set(['gate']); score = 0; totalDist = 0
    tipCard.hidden = false
    camCtrl.setMode('first'); camCtrl.reset(player, ground, yaw)
    camera.fov = camera.aspect < 1 ? 78 : 64; camera.near = .08; camera.updateProjectionMatrix()
    document.body.classList.add('campus-walking')
    document.getElementById('firstPerson')?.setAttribute('aria-pressed', 'true')
    document.getElementById('firstPerson')?.setAttribute('title', '退出第一视角')
    hud.hidden = false; cancelInput()
    if (document.activeElement && document.activeElement !== host) document.activeElement.blur?.()
    host.setAttribute('inputmode', 'none')
    host.focus({ preventScroll: true })
    activeWalkFloor = null; floorLoading = false; floorQueryStarted = false; lastEscalator = null
    actionState = null; vehTransition = null; lastUsingDriveRain = false; lastVehYaw = null
    collider = createWalkCollider({ getRoots: getColliderRoots, getTerrain })
    phoneArm = createFirstPersonPhoneArm(camera, terrain().scene)
    cockpitRig = buildCockpitRig()

    weather = createWalkWeather({ scene: terrain().scene, terrain: terrain(), camera, renderer, compact, onChange: () => { updateStatus(); animate() } })
    vehicles = createWalkVehicles({
      terrain: terrain(), camera, compact, getGatesApi, getCollider: () => collider,
      getPedestrians: () => people?.getPedestrians?.() || [],
      onDistrictNeeded: () => { void ensureDistrict?.() },
      onBarrierOpen: () => {
        const now = performance.now()
        const nearGate = Math.hypot(player.x - 19.5, player.z - 32.3) < 32
        if ((vehicles?.active || nearGate) && now - lastGateNotifyAt > 15000) {
          lastGateNotifyAt = now
          audio.playGateChime()
          notify('智能道闸', '东门抬杆已感应车辆并垂直升起', false)
        }
      },
      onHorn: type => audio.playHorn(type),
      onTaxiEvent: (ev, snap, v) => {
        if (ev === 'approaching') {
          notify('智行打车', `无人车已接单，正沿路开过来接您（约 ${Math.round(snap.remainingDist)} m）`)
        } else if (ev === 'arrived_pickup') {
          audio.playGateChime()
          if (!vehicles?.active && !vehTransition && !activeWalkFloor && Math.hypot(player.x - v.x, player.z - v.z) < 18) {
            notify('无人车已到达', '副驾车门已开启，正在上车…', false)
            startVehicleTransition('enter', v, null, 'passenger')
          } else {
            notify('无人车已到达', '请在车旁按 F 坐上无人车副驾', false)
          }
        } else if (ev === 'riding') {
          phone?.setWaypoint({ x: snap.destXZ[0], z: snap.destXZ[1], name: snap.destName })
          refreshGpsRoute(performance.now(), true)
          notify('自动驾驶出发', `前往 ${snap.destName} · 按 Space 快速直达`)
        } else if (ev === 'arrived_dest') {
          audio.playGateChime()
          phone?.setWaypoint(null)
          refreshGpsRoute(performance.now(), true)
          if (vehicles?.active && vehicles.activeSeat === 'passenger') {
            const destLabel = snap?.destName || '目的地'
            const out = vehicles.exit(player)
            vehicles.cancelTaxi()
            if (out) {
              ground = out.ground; yaw = bodyYaw = out.yaw; eyeState.y = null
              startVehicleTransition('exit', v, { x: out.x, y: out.ground, z: out.z }, 'passenger')
            }
            motion.reset(ground)
            tipTitle.textContent = '校园自由探索'
            tipBody.innerHTML = '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动 · <kbd>Shift</kbd> 疾跑 · <kbd>Space</kbd> 跳跃 · <kbd>G</kbd> 挥手<br><kbd>V</kbd> 视角 · <kbd>M</kbd> 矢量地图 · <kbd>T</kbd> 手机 · <kbd>F</kbd> 上下车'
            speedo.hidden = true; zoneMark.hidden = false
            notify('已抵达目的地', `已抵达 ${destLabel} · 欢迎再次使用智行打车`, false)
          }
        }
        refreshAction(); animate()
      },
    })
    fullMap = createWalkMap({
      host, getState: sharedState,
      onSetWaypoint: pt => { phone?.setWaypoint(pt); refreshGpsRoute(performance.now(), true); updateStatus(); animate() },
      onTeleport: p => teleportToLandmark(p),
      onToggle: isOpen => { if (isOpen && document.pointerLockElement === canvas) document.exitPointerLock(); animate() },
    })
    phone = createWalkPhone({
      host, scene: terrain().scene, canvas,
      getState: sharedState,
      onTeleport: p => teleportToLandmark(p),
      onSetWeather: id => { weather?.setWeather(id, false); animate() },
      onRandomWeather: () => { weather?.randomizeNow(false); animate() },
      onSetAutoWeather: on => weather?.setAutoRandom(on),
      onSetLighting: (t, s) => { setLighting?.(t, s); animate() },
      onSetCameraMode: m => { camCtrl.setMode(m); show(0); animate() },
      onSetSelfie: on => { camCtrl.setSelfie(on); syncHudModes(); show(0); animate() },
      onSummonVehicle: type => {
        void ensureDistrict?.()
        const v = vehicles?.summon(type, player, yaw)
        if (v) {
          phone?.setWaypoint({ x: v.x, z: v.z, name: v.spec.label })
          refreshGpsRoute(performance.now(), true)
          notify('车辆已送达', `${v.spec.label}已停靠在附近路面`)
        }
        animate()
      },
      onSetAppearance: opt => {
        people?.setAppearance?.(opt)
        if (opt?.model) phoneArm?.setSleeveModel?.(opt.model)
        animate()
      },
      onHailRobotaxi: dest => { startTaxiHail(dest) },
      onSkipTaxi: () => { vehicles?.skipTaxiTrip?.(player); animate() },
      onCancelTaxi: () => { cancelTaxiRide() },
      onSetTraffic: on => { vehicles?.setTrafficEnabled(on); animate() },
      onSetRadio: ch => { audio.setRadio(ch); animate() },
      onSetMuted: m => { audio.setMuted(m) },
      onOpenFullMap: () => fullMap?.setOpen(true),
      onStartMission: ms => {
        phone?.setWaypoint({ x: ms.target[0], z: ms.target[2], name: ms.title })
        refreshGpsRoute(performance.now(), true)
        notify('已设置导航', `${ms.title} · 沿黄色 GPS 路线前往`)
        animate()
      },
      onTogglePhone: isOpen => {
        audio.playPhonePull(isOpen)
        if (isOpen && document.pointerLockElement === canvas) document.exitPointerLock()
        hoverMouse = null
        animate()
      },
    })

    // Set initial welcoming mission notification
    notify('欢迎来到 OpenZGCA', '东门已上线自动抬杆与无人车，按 M 查看矢量大地图，按 T 打开手机', false)
    show(0)
    onChange(true)
    const token = ++generation
    import('./walk-people.js').then(({ createWalkPeople }) => {
      if (token !== generation) return
      people = createWalkPeople({ terrain: terrain(), camera, redraw: animate, compact })
      animate()
    }).catch(error => console.warn('步行人物载入失败', error))
    animate()
    return true
  }

  function stop() {
    if (!active) return
    active = false; ++generation
    clearTimeout(bannerTimer)
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    people?.dispose(); people = null
    weather?.dispose(); weather = null
    vehicles?.dispose(); vehicles = null
    fullMap?.dispose(); fullMap = null
    phone?.dispose(); phone = null
    phoneArm?.dispose(); phoneArm = null
    cockpitRig?.dispose(); cockpitRig = null
    actionState = null; vehTransition = null; lastUsingDriveRain = false; lastVehYaw = null
    collider = null
    if (activeWalkFloor) { activeWalkFloor = null; leaveWalkFloor?.() }
    host.removeAttribute('inputmode')
    audio.setRadio('off')
    onChange(false)
    cancelInput(); canvas.style.cursor = ''; cancelAnimationFrame(frame); frame = null
    hud.hidden = true; hud.classList.remove('cw-cinematic', 'cw-snap')
    banner.classList.remove('show'); speedo.hidden = true; zoneMark.hidden = false
    action = null; actionBox.hidden = true
    document.body.classList.remove('campus-walking', 'cw-cinematic', 'cw-phone-open')
    const button = document.getElementById('firstPerson')
    button?.setAttribute('aria-pressed', 'false')
    button?.setAttribute('title', '第一人称步行')
    document.dispatchEvent(new Event('campus-walk-exit'))
    if (saved) {
      camera.position.copy(saved.position); camera.quaternion.copy(saved.quaternion)
      camera.fov = saved.fov; camera.near = saved.near; camera.updateProjectionMatrix()
      controls.target.copy(saved.target); controls.enabled = saved.enabled; controls.update()
    }
    redraw()
  }

  canvas.addEventListener('pointerdown', event => {
    if (!active || drag || event.button !== 0 || phone?.snapActive || fullMap?.open) return
    audio.unlock()
    event.preventDefault(); event.stopImmediatePropagation()
    if (document.pointerLockElement === canvas) return interact()
    try { canvas.setPointerCapture(event.pointerId) } catch {}
    hoverMouse = null
    const rect = canvas.getBoundingClientRect()
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, yaw, pitch, width: rect.width, height: rect.height, moved: 0 }
    canvas.style.cursor = 'grabbing'
  }, true)
  canvas.addEventListener('pointermove', event => {
    if (!active || document.pointerLockElement === canvas) return
    const rect = canvas.getBoundingClientRect()
    const nearEdge = event.clientX <= rect.left + 4 || event.clientX >= rect.right - 4 ||
      event.clientY <= rect.top + 4 || event.clientY >= rect.bottom - 4
    if (!drag) {
      if (event.pointerType === 'mouse' && camCtrl.mode === 'first' && !fullMap?.open && !phone?.open && !phone?.snapActive && !overlayOpen()) {
        if (nearEdge) {
          hoverMouse = { x: event.clientX, y: event.clientY }
          return
        }
        if (!hoverMouse) {
          hoverMouse = { x: event.clientX, y: event.clientY }
        } else {
          const [dx, dy] = sanitizeLookDelta(event.clientX - hoverMouse.x, event.clientY - hoverMouse.y, 55, 110)
          hoverMouse = { x: event.clientX, y: event.clientY }
          if (dx || dy) {
            const speed = Math.PI / Math.max(580, rect.width * 1.15)
            yaw -= dx * speed
            pitch = clamp(pitch - dy * speed, -1.55, 1.45)
            if (vehicles?.active) {
              clampVehicleLook(vehicles.active)
              lastVehManualLookAt = performance.now()
            } else {
              bodyYaw = yaw
            }
            show(0)
          }
        }
      }
      canvas.style.cursor = 'grab'
      return
    }
    if (drag.id !== event.pointerId) return
    if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
      if (canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id)
      drag = null; hoverMouse = null; canvas.style.cursor = 'grab'
      return
    }
    event.preventDefault(); event.stopImmediatePropagation()
    const [incX, incY] = sanitizeLookDelta(event.clientX - drag.lastX, event.clientY - drag.lastY, 72, 240)
    drag.lastX = event.clientX; drag.lastY = event.clientY
    drag.moved += Math.hypot(incX, incY)
    if (!incX && !incY) return
    const speed = Math.PI / Math.max(600, drag.width * 1.25)
    yaw -= incX * speed
    pitch = clamp(pitch - incY * speed, -1.55, 1.45)
    if (vehicles?.active) {
      clampVehicleLook(vehicles.active)
      lastVehManualLookAt = performance.now()
    } else if (!camCtrl.isThirdPerson) {
      bodyYaw = yaw
    }
    show(0)
  }, true)
  const release = event => {
    if (drag?.id !== event.pointerId) return
    const wasClick = drag.moved < 4
    drag = null; hoverMouse = null; canvas.style.cursor = 'grab'
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
    const rect = canvas.getBoundingClientRect()
    const interiorClick = event.clientX > rect.left + 48 && event.clientX < rect.right - 48 &&
      event.clientY > rect.top + 48 && event.clientY < rect.bottom - 48
    if (wasClick && interiorClick && event.pointerType === 'mouse' && camCtrl.mode === 'first' && !phone?.open && !fullMap?.open && !overlayOpen() && document.pointerLockElement !== canvas) {
      try { canvas.requestPointerLock?.()?.catch?.(() => {}) } catch {}
    }
  }
  canvas.addEventListener('pointerup', release, true)
  canvas.addEventListener('pointercancel', release, true)
  canvas.addEventListener('lostpointercapture', release, true)
  canvas.addEventListener('pointerleave', () => {
    hoverMouse = null
    if (!drag) canvas.style.cursor = 'default'
  })
  window.addEventListener('mouseout', event => {
    if (!active || event.relatedTarget) return
    hoverMouse = null
    if (drag) cancelInput()
  })
  document.addEventListener('pointerleave', () => {
    if (!active) return
    hoverMouse = null
    if (drag) cancelInput()
  })

  camBtn.onclick = () => { camCtrl.cycleMode(); hoverMouse = null; if (vehicles?.active) { lastVehYaw = vehicles.active.yaw; clampVehicleLook(vehicles.active) } show(0); animate(); refocusHost() }
  mapBtn.onclick = () => { phone?.setOpen(false); fullMap?.toggle(); animate(); refocusHost() }
  phoneBtn.onclick = () => { fullMap?.setOpen(false); phone?.toggle(); animate(); refocusHost() }
  hud.querySelector('[data-next-shot]').onclick = () => { camCtrl.nextCinematicShot(vehicles?.active); show(0); animate(); refocusHost() }
  hud.querySelector('[data-horn]').onclick = () => { audio.unlock(); vehicles?.horn(); refocusHost() }
  if (skipTaxiBtn) skipTaxiBtn.onclick = () => { vehicles?.skipTaxiTrip?.(player); animate(); refocusHost() }
  hud.querySelector('[data-exit-veh]').onclick = () => { enterVehicle(); refocusHost() }
  lock.onclick = async () => { audio.unlock(); try { await canvas.requestPointerLock() } catch { lock.hidden = true } }

  document.addEventListener('pointerlockchange', () => {
    if (!active) return
    lockIgnoreUntil = performance.now() + 70
    hud.classList.toggle('cw-locked', document.pointerLockElement === canvas)
    cancelInput()
  })
  document.addEventListener('mousemove', event => {
    if (!active || document.pointerLockElement !== canvas) return
    if (performance.now() < lockIgnoreUntil) return
    const [mx, my] = sanitizeLookDelta(event.movementX, event.movementY, 65, 220)
    if (!mx && !my) return
    yaw -= mx * .002; pitch = clamp(pitch - my * .002, -1.55, 1.45)
    if (vehicles?.active) {
      clampVehicleLook(vehicles.active)
      lastVehManualLookAt = performance.now()
    } else if (!camCtrl.isThirdPerson) {
      bodyYaw = yaw
    }
    show(0)
  })

  const overlayOpen = () => !!document.querySelector('dialog[open],#panel:not([hidden]),#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],body.mapping')

  window.addEventListener('keydown', event => {
    if (!active) return
    if (event.altKey || event.metaKey || event.ctrlKey || event.target.closest?.('input,textarea,select')?.getClientRects().length || overlayOpen()) {
      if (overlayOpen()) cancelInput()
      return
    }
    audio.unlock()
    const key = resolveWalkKey(event)
    if (key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation()
      if (phone?.snapActive) { phone.closeOverlay(); syncHudModes(); show(0); return }
      if (fullMap?.open) { fullMap.setOpen(false); return }
      if (phone?.closeOverlay()) { syncHudModes(); show(0); return }
      return stop()
    }
    if (fullMap?.open) {
      if (key === 'KeyM') { fullMap.setOpen(false); return }
      if (key === 'KeyC') { fullMap.centerOnPlayer(); return }
      if (key === 'KeyQ') { fullMap.zoomBy(1 / 1.25); return }
      if (key === 'KeyE') { fullMap.zoomBy(1.25); return }
      return
    }
    if (!event.repeat) {
      if (key === 'KeyV') { camCtrl.cycleMode(); hoverMouse = null; if (vehicles?.active) { lastVehYaw = vehicles.active.yaw; clampVehicleLook(vehicles.active) } show(0); animate(); return }
      if (key === 'KeyM') { phone?.setOpen(false); fullMap?.toggle(); animate(); return }
      if (key === 'KeyT' || key === 'KeyP') { fullMap?.setOpen(false); phone?.toggle(); animate(); return }
      if (key === 'KeyF') { enterVehicle(); return }
      if (key === 'KeyG' && !vehicles?.active) { triggerAction('wave', 1.55); return }
      if (key === 'KeyH' && vehicles?.active) { triggerAction('horn', 0.35); vehicles.horn(); return }
      if (key === 'Space' && vehicles?.active && vehicles.activeSeat === 'passenger') {
        event.preventDefault(); event.stopImmediatePropagation()
        vehicles.skipTaxiTrip(player); animate()
        return
      }
      if (key === 'Space' && !vehicles?.active) {
        event.preventDefault(); event.stopImmediatePropagation()
        if (motion.triggerJump()) { audio.playJump(); animate() }
        return
      }
      if (key === 'KeyC') {
        if (camCtrl.isCinematic) { camCtrl.nextCinematicShot(vehicles?.active); show(0); animate(); return }
        if (camCtrl.isThirdPerson) { camCtrl.setRearView(true); show(0); animate(); return }
      }
      if (key === 'KeyE' && action?.run && !action.isVehicle) { interact(); return }
      if (action?.choices && /^Digit[1-6]$/.test(key)) { interact(Number(key.at(-1)) - 1); return }
    }
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space'].includes(key)) return
    event.preventDefault(); event.stopImmediatePropagation()
    press('kbd:' + key, key)
  }, true)

  window.addEventListener('keyup', event => {
    const key = resolveWalkKey(event)
    if (key === 'KeyC' && camCtrl.rearView) { camCtrl.setRearView(false); show(0) }
    let changed = held.delete('kbd:' + key)
    for (const [src, val] of [...held.entries()]) {
      if (src.startsWith('kbd:') && val === key) { held.delete(src); changed = true }
    }
    if (event.code && held.delete(event.code)) changed = true
    if (changed) updateKeys()
  }, true)
  window.addEventListener('blur', () => { if (active) cancelInput() })
  const cancelForOverlay = () => { if (!active) return; if (document.hidden || overlayOpen()) cancelInput(); else animate() }
  document.addEventListener('visibilitychange', cancelForOverlay)
  document.addEventListener('openzgca-visibility', cancelForOverlay)
  document.addEventListener('openzgca-navigate', cancelForOverlay)
  hud.querySelector('[data-exit]').onclick = stop
  for (const button of pad.children) {
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      audio.unlock(); event.preventDefault(); button.setPointerCapture(event.pointerId); press(event.pointerId, button.dataset.move)
    })
    button.addEventListener('lostpointercapture', event => { if (held.delete(event.pointerId)) updateKeys() })
  }

  return {
    start, stop,
    onLightingReady(wl) {
      if (weather) {
        const wOut = weather.update(0, { x: player.x, y: ground + 1.0, z: player.z })
        wl?.setWeather?.({
          wetness: wOut.wetness, rain: wOut.rain, fogMul: wOut.fogMul, sunMul: wOut.sunMul,
          exposureMul: wOut.exposureMul, lampBoost: wOut.lampBoost, lightning: wOut.lightning, time: wOut.time,
        })
      }
    },
    get active() { return active },
    resize() {
      if (!active) return
      camera.fov = camera.aspect < 1 ? 78 : 64; camera.updateProjectionMatrix(); show(0); fullMap?.refresh?.()
    },
    debug() {
      if (!active) return null
      return {
        cameraMode: camCtrl.mode, thirdPerson: camCtrl.isThirdPerson, cinematic: camCtrl.isCinematic,
        player: { x: player.x, y: ground, z: player.z, yaw: bodyYaw, jumpHeight: motion.jumpHeight, stamina: motion.stamina },
        camera: camera.position.toArray(),
        camYaw: yaw,
        camPitch: pitch,
        weather: weather?.state || null,
        vehicle: vehicles?.active ? { id: vehicles.active.id, type: vehicles.active.type, label: vehicles.active.spec.label, x: vehicles.active.x, z: vehicles.active.z, speed: vehicles.active.speed, drifting: vehicles.active.drifting, glbLoaded: Boolean(vehicles.active.glbLoaded) } : null,
        activeSeat: vehicles?.activeSeat || 'driver',
        taxiRide: vehicles?.taxiRide || null,
        hailRobotaxi: dest => startTaxiHail(dest),
        skipTaxiTrip: () => vehicles?.skipTaxiTrip?.(player) || false,
        cancelTaxi: () => cancelTaxiRide(),
        vehicles: vehicles?.vehicles?.map(v => ({ id: v.id, type: v.type, label: v.spec.label, x: v.x, z: v.z, glbLoaded: Boolean(v.glbLoaded), doorAngle: +(v.doorAngle || 0).toFixed(3) })) || [],
        actionState: actionState ? { type: actionState.type, t: +actionState.t.toFixed(2) } : null,
        vehTransition: vehTransition ? { kind: vehTransition.kind, type: vehTransition.vehicle.type, u: +(vehTransition.t / vehTransition.duration).toFixed(2), doorAngle: +(vehTransition.vehicle.doorAngle || 0).toFixed(2) } : null,
        usingDriveRain: lastUsingDriveRain,
        triggerAction: (type, dur) => triggerAction(type, dur),
        trafficCount: vehicles?.trafficPool?.length || 0,
        trafficEnabled: Boolean(vehicles?.trafficEnabled),
        trafficKinds: [...new Set((vehicles?.trafficPool || []).map(c => c.kind))],
        trafficSample: vehicles?.trafficPool?.slice(0, 2).map(c => ({ x: c.x, z: c.z, speed: c.speed })) || [],
        phoneOpen: Boolean(phone?.open), phoneApp: phone?.app || null,
        fullMapOpen: Boolean(fullMap?.open),
        waypoint: phone?.waypoint || null, routeDist: gpsRoute?.distance || 0,
        score, missionsDone: missions.filter(m => m.done).length,
        gates: getGatesApi?.()?.states?.() || [],
        activeFloorId: activeWalkFloor?.place?.id || null,
        availableFloors: (getFloorPlaces?.() || []).map(p => ({ id: p.id, name: p.name, parentId: p.floor.parentId, level: p.floor.level })),
        actionLabel: action?.label || null,
        escalator: lastEscalator,
        colliderStats: collider?.stats?.() || null,
        ceilingAtPlayer: collider?.measureCeiling?.(player.x, ground, player.z, 7.2) ?? null,
        phoneArmProgress: phoneArm?.progress || 0,
        appearance: people?.appearance || null,
        running: motion.running,
        enterFloor: async id => {
          await ensureFloorPlaces?.()
          const target = (getFloorPlaces?.() || []).find(p => p.id === id)
          return target ? goToIndoorFloor(target) : false
        },
        exitFloor: () => { if (activeWalkFloor) returnToBuildingGround(activeWalkFloor.buildingId) },
        setYawPitch: (ny, np) => {
          yaw = ny
          if (np != null) pitch = clamp(np, -1.55, 1.45)
          if (vehicles?.active) {
            clampVehicleLook(vehicles.active)
            lastVehManualLookAt = performance.now()
          } else {
            bodyYaw = ny
          }
          show(0); animate()
        },
        setCameraMode: m => { camCtrl.setMode(m); hoverMouse = null; if (vehicles?.active) { lastVehYaw = vehicles.active.yaw; clampVehicleLook(vehicles.active) } show(0); animate() },
        setWeather: (id, instant = true) => { weather?.setWeather(id, instant); animate() },
        setPhone: (isOpen, appName) => { if (appName) phone?.setApp(appName); phone?.setOpen(isOpen); animate() },
        setFullMap: isOpen => { fullMap?.setOpen(isOpen); animate() },
        getMapView: () => fullMap?.getView?.() || null,
        selectMapPoint: (wx, wz, tp = false) => fullMap?.selectPoint?.(wx, wz, tp) || null,
        getRoute: () => gpsRoute ? { distance: gpsRoute.distance, start: gpsRoute.points[0], end: gpsRoute.points.at(-1), count: gpsRoute.points.length } : null,
        setWaypoint: pt => { phone?.setWaypoint(pt); refreshGpsRoute(performance.now(), true); updateStatus(); animate() },
        setAppearance: opt => { people?.setAppearance?.(opt); if (opt?.model) phoneArm?.setSleeveModel?.(opt.model); animate() },
        setRadio: ch => { audio.setRadio(ch); animate() },
        teleport: p => teleportToLandmark(p),
        teleportStatus: () => ({ toast: bnMsg.textContent, banner: banner.classList.contains('show'), player: { x: player.x, y: ground, z: player.z } }),
        teleportToVehicle: id => {
          const v = vehicles?.vehicles?.find(item => item.id === id)
          if (!v) return false
          player.set(v.x - 1.2, 0, v.z); ground = v.y; yaw = bodyYaw = v.yaw; show(0); animate(); return true
        },
        boardNearest: (instant = false) => enterVehicle(instant),
      }
    },
  }
}
