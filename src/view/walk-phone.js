import * as T from 'three'
import { createElement, Target, Car, Newspaper, Map as MapIcon, CloudSun, Radio, Camera, Award, Settings, ChevronLeft, X, Navigation, Shuffle, Volume2, VolumeX, Maximize2 } from 'lucide'
import { CAMERA_MODES, CAMERA_LABELS } from './walk-camera.js'
import { WEATHER_TYPES, WEATHER_INFO } from './walk-weather.js'
import { OUTFIT_PALETTES } from './walk-pose.js'
import { RADIO_CHANNELS } from './walk-audio.js'
import { renderCircularRadar } from './walk-map.js'

const FILTERS = [
  ['none', '自然', 'none'],
  ['film', '胶片', 'contrast(1.08) saturate(0.86) sepia(0.14)'],
  ['warm', '暖阳', 'contrast(1.06) saturate(1.18) sepia(0.08) brightness(1.03)'],
  ['night', '赛博夜', 'contrast(1.2) saturate(1.32) hue-rotate(-14deg)'],
  ['bw', '黑白', 'grayscale(1) contrast(1.16)'],
]
const CLOCK_LABEL = ['14:20', '18:10', '21:30']
const TEMP_LABEL = { clear: '22°', cloudy: '19°', mist: '15°', rain: '14°', storm: '12°', snow: '-2°' }

export const CAMPUS_NEWS = [
  { tag: '校园快讯', time: '刚刚', text: '东门智能道闸已完成自动感应升级，驾车靠近即可垂直抬杆放行。' },
  { tag: '智行车队', time: '5 分钟前', text: '中关村智行号无人车已上线巡游，配备顶置旋转激光雷达。' },
  { tag: '气象中心', time: '12 分钟前', text: '实时天气系统已启用，雨天广场将自动形成水洼镜面反光。' },
  { tag: '漫游提示', time: '20 分钟前', text: '按 M 打开全屏矢量地图设置黄色 GPS 导航路线，按 V 切换电影视角。' },
]

export function createWalkPhone({
  host, scene, canvas,
  getState, onTeleport, onSetWeather, onRandomWeather, onSetAutoWeather,
  onSetLighting, onSetCameraMode, onSetSelfie, onSummonVehicle,
  onHailRobotaxi, onSkipTaxi, onCancelTaxi,
  onSetAppearance, onSetTraffic, onTogglePhone, onOpenFullMap,
  onSetRadio, onSetMuted, onStartMission,
}) {
  // 3D Waypoint beacon pillar in world space (bright golden matching GTA GPS)
  const beaconMat = new T.MeshBasicMaterial({
    color: 0xfacc15, transparent: true, opacity: 0.28, depthWrite: false, side: T.DoubleSide,
  })
  const beacon = new T.Mesh(new T.CylinderGeometry(0.42, 0.88, 62, 12, 1, true), beaconMat)
  beacon.position.y = 31
  beacon.visible = false
  beacon.name = 'WalkWaypointBeacon'
  const beaconRing = new T.Mesh(
    new T.RingGeometry(1.05, 1.55, 24).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.9, depthWrite: false, side: T.DoubleSide }),
  )
  beaconRing.position.y = 0.14
  beaconRing.visible = false
  beaconRing.name = 'WalkWaypointRing'
  scene.add(beacon, beaconRing)

  let open = false
  let app = 'home'
  let radarEnabled = true
  let waypoint = null
  let snapActive = false
  let snapFilter = FILTERS[0]
  let selfie = false

  // Phone shell wrap (outside close button + titanium phone body)
  const wrap = document.createElement('div')
  wrap.id = 'walkPhoneWrap'
  const closeOut = document.createElement('button')
  closeOut.id = 'walkPhoneClose'
  closeOut.type = 'button'
  closeOut.setAttribute('aria-label', '收起手机')
  closeOut.append(createElement(X))
  closeOut.onclick = () => setOpen(false)

  const phoneEl = document.createElement('aside')
  phoneEl.id = 'walkPhone'
  phoneEl.setAttribute('aria-label', '校园智能手机')
  phoneEl.innerHTML = `<div class="wp-island"></div>
    <div class="wp-status"><span data-time>14:20</span><span class="wp-sig">5G<span class="wp-batt"><i></i></span></span></div>
    <div class="wp-screen"></div>
    <div class="wp-homebar" title="返回桌面"><span></span></div>`
  wrap.append(closeOut, phoneEl)

  // Bottom-left Circular GTA Radar + Stamina / Speed bars
  const radarWrap = document.createElement('div')
  radarWrap.id = 'walkRadarWrap'
  const radarEl = document.createElement('div')
  radarEl.id = 'walkRadar'
  radarEl.title = '打开全屏地图 (M)'
  const radarCanvas = document.createElement('canvas')
  radarCanvas.width = radarCanvas.height = 240
  const radarDist = document.createElement('span')
  radarDist.id = 'walkRadarDist'
  radarDist.hidden = true
  radarEl.append(radarCanvas, radarDist)
  radarEl.onclick = () => onOpenFullMap?.()
  const bars = document.createElement('div')
  bars.id = 'walkBars'
  bars.innerHTML = `<div class="wb-stam"><i data-stam style="width:100%"></i></div><div class="wb-spd"><i data-spdbar style="width:0%"></i></div>`
  radarWrap.append(radarEl, bars)
  const rCtx = radarCanvas.getContext('2d')
  const stamBar = bars.querySelector('[data-stam]')
  const spdBar = bars.querySelector('[data-spdbar]')

  // Snapmatic Viewfinder
  const snapEl = document.createElement('div')
  snapEl.id = 'walkSnapHud'
  snapEl.hidden = true
  snapEl.innerHTML = `<div class="ws-frame"></div><div class="ws-bar"></div>`

  host.after(radarWrap, wrap, snapEl)
  const screen = phoneEl.querySelector('.wp-screen')
  const statusTime = phoneEl.querySelector('[data-time]')
  phoneEl.querySelector('.wp-homebar').onclick = () => {
    if (app === 'home') setOpen(false)
    else setApp('home')
  }

  let lastRadarAt = 0
  let lastTaxiUiAt = 0

  function setWaypoint(pt) {
    if (!pt) {
      waypoint = null
      beacon.visible = beaconRing.visible = false
      radarDist.hidden = true
      return
    }
    waypoint = { x: pt.x, z: pt.z, name: pt.name || '导航标记' }
    beacon.position.set(pt.x, 31, pt.z)
    beaconRing.position.set(pt.x, 0.14, pt.z)
    beacon.visible = beaconRing.visible = true
  }

  function renderAppHead(title) {
    const head = document.createElement('div')
    head.className = 'wp-app-head'
    const back = document.createElement('button')
    back.type = 'button'; back.append(createElement(ChevronLeft))
    back.onclick = () => setApp('home')
    const h = document.createElement('b'); h.textContent = title
    const close = document.createElement('button')
    close.type = 'button'; close.append(createElement(X))
    close.onclick = () => setOpen(false)
    head.append(back, h, close)
    return head
  }

  function renderSnapBar() {
    const bar = snapEl.querySelector('.ws-bar')
    bar.replaceChildren()
    for (const f of FILTERS) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = f[1]
      b.className = f === snapFilter ? 'active' : ''
      b.onclick = () => { snapFilter = f; canvas.style.filter = f[2]; renderSnapBar() }
      bar.append(b)
    }
    const selfBtn = document.createElement('button'); selfBtn.type = 'button'
    selfBtn.textContent = selfie ? '后置' : '自拍'; selfBtn.className = selfie ? 'active' : ''
    selfBtn.onclick = () => { selfie = !selfie; onSetSelfie?.(selfie); renderSnapBar() }
    const shotBtn = document.createElement('button'); shotBtn.type = 'button'
    shotBtn.className = 'ws-shutter'; shotBtn.textContent = '拍照保存'
    shotBtn.onclick = () => {
      const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height
      const ctx = out.getContext('2d'); ctx.filter = snapFilter[2]; ctx.drawImage(canvas, 0, 0)
      const a = document.createElement('a'); a.href = out.toDataURL('image/png'); a.download = `zgca-snap-${Date.now()}.png`; a.click()
    }
    const exitBtn = document.createElement('button'); exitBtn.type = 'button'; exitBtn.textContent = '退出相机'
    exitBtn.onclick = () => stopSnapmatic()
    bar.append(selfBtn, shotBtn, exitBtn)
  }

  function startSnapmatic() {
    snapActive = true; snapEl.hidden = false; wrap.classList.remove('wp-open')
    canvas.style.filter = snapFilter[2]; renderSnapBar()
  }
  function stopSnapmatic() {
    if (!snapActive) return
    snapActive = false; selfie = false; onSetSelfie?.(false)
    snapEl.hidden = true; canvas.style.filter = ''
    if (open) wrap.classList.add('wp-open')
  }

  function render() {
    const st = getState()
    const clock = CLOCK_LABEL[st.lighting?.time ?? 0] || '14:20'
    const temp = TEMP_LABEL[st.weather?.id] || '22°'
    statusTime.textContent = clock
    screen.replaceChildren()

    if (app === 'home') {
      const home = document.createElement('div'); home.className = 'wp-home'
      const openMissions = (st.missions || []).filter(m => !m.done).length
      home.innerHTML = `<svg class="wp-skyline" viewBox="0 0 300 180" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 180V128h18V96h16v32h10V78h22v50h14V112h12v16h12V64h16v18h8V52h18v76h12V92h14v36h10V72h26v56h12V104h18v24h14V86h20v42h12V110h18v70Z" fill="#090c14"/>
          <path d="M0 180V146h28v-14h18v14h24v-26h14v26h20v-18h28v18h18v-32h16v32h22v-16h20v16h26v-24h16v24h24v-12h26v46Z" fill="#05070c"/>
        </svg>
        <div class="wp-clock-hero"><strong>${clock}</strong><small>北京中关村学院 · ${st.near || '校园'}</small><span>${st.weather?.label || '晴朗'} ${temp} · ★ ${st.score || 0}</span></div>`
      const grid = document.createElement('div'); grid.className = 'wp-grid'
      const apps = [
        ['missions', '任务', Target, 'linear-gradient(135deg,#f59e0b,#ea580c)', openMissions ? String(openMissions) : ''],
        ['ride', '打车', Car, 'linear-gradient(135deg,#06b6d4,#0f766e)', st.taxiRide ? (st.taxiRide.phase === 'riding' ? '乘车' : '接驾') : ''],
        ['news', '动态', Newspaper, 'linear-gradient(135deg,#fb923c,#db2777)', String(CAMPUS_NEWS.length)],
        ['map', '地图', MapIcon, 'linear-gradient(135deg,#10b981,#0f766e)', ''],
        ['weather', '天气', CloudSun, 'linear-gradient(135deg,#38bdf8,#2563eb)', ''],
        ['radio', '电台', Radio, 'linear-gradient(135deg,#ec4899,#be185d)', st.radio && st.radio !== 'off' ? 'ON' : ''],
        ['camera', '相机', Camera, 'linear-gradient(135deg,#64748b,#334155)', ''],
        ['passport', '通行证', Award, 'linear-gradient(135deg,#3b82f6,#4338ca)', 'NEW'],
        ['settings', '设置', Settings, 'linear-gradient(135deg,#475569,#1e293b)', ''],
      ]
      for (const [id, label, icon, bg, badge] of apps) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-app-btn'
        const ic = document.createElement('i'); ic.style.background = bg; ic.append(createElement(icon))
        const sp = document.createElement('span'); sp.textContent = label
        b.append(ic, sp)
        if (badge) { const bd = document.createElement('em'); bd.className = 'wp-badge'; bd.textContent = badge; b.append(bd) }
        b.onclick = () => id === 'camera' ? startSnapmatic() : setApp(id)
        grid.append(b)
      }
      home.append(grid)
      screen.append(home)
      return
    }

    if (app === 'missions') {
      screen.append(renderAppHead('探索任务'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      for (const ms of st.missions || []) {
        const row = document.createElement('div'); row.className = `wp-row ${ms.done ? 'done' : ''}`
        row.innerHTML = `<span><strong>${ms.done ? '✓ ' : ''}${ms.title} (+${ms.reward}★)</strong><small>${ms.desc}</small></span>`
        if (!ms.done) {
          const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'wp-mini-btn gold'; btn.textContent = '追踪'
          btn.onclick = () => { onStartMission?.(ms); setOpen(false) }
          row.append(btn)
        }
        body.append(row)
      }
      screen.append(body); return
    }

    if (app === 'ride') {
      screen.append(renderAppHead('智行打车'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const ride = st.taxiRide
      if (ride) {
        const card = document.createElement('div'); card.className = 'wp-taxi-card'
        const distTxt = `${Math.round(ride.remainingDist || 0)} m`
        const title = ride.phase === 'approaching'
          ? '无人车正赶来接您'
          : ride.phase === 'arrived_pickup'
            ? '无人车已到达 · 副驾开门中'
            : ride.phase === 'riding'
              ? `前往 ${ride.destName}`
              : '行程已完成'
        const sub = ride.phase === 'approaching'
          ? `距离接驾点 ${distTxt} · 预计 ${ride.etaSec || 0}s`
          : ride.phase === 'riding'
            ? `自动驾驶中 · 剩余 ${distTxt} · ${Math.round((ride.speed || 0) * 3.6)} km/h`
            : '请坐上右侧副驾驶位出发'
        card.innerHTML = `<div class="wp-taxi-meta"><strong>${title}</strong><small>${sub}</small></div>`
        const actions = document.createElement('div'); actions.className = 'wp-taxi-actions'
        if (ride.phase === 'riding') {
          const sk = document.createElement('button'); sk.type = 'button'; sk.className = 'wp-mini-btn cyan'; sk.textContent = '快速直达'
          sk.onclick = () => { onSkipTaxi?.(); setOpen(false) }
          actions.append(sk)
        }
        const cn = document.createElement('button'); cn.type = 'button'; cn.className = 'wp-mini-btn alt'
        cn.textContent = ride.phase === 'riding' ? '提前下车' : '取消叫车'
        cn.onclick = () => { onCancelTaxi?.(); render() }
        actions.append(cn)
        card.append(actions)
        body.append(card)
      }

      if (waypoint && !ride) {
        const wRow = document.createElement('div'); wRow.className = 'wp-row wp-taxi-pin'
        const d = Math.round(Math.hypot(waypoint.x - st.player.x, waypoint.z - st.player.z))
        wRow.innerHTML = `<span><strong>前往标记：${waypoint.name}</strong><small>直线约 ${d} m · 副驾自动驾驶</small></span>`
        const go = document.createElement('button'); go.type = 'button'; go.className = 'wp-mini-btn cyan'; go.textContent = '打车'
        go.onclick = () => { onHailRobotaxi?.({ name: waypoint.name, x: waypoint.x, z: waypoint.z }); setOpen(false) }
        wRow.append(go); body.append(wRow)
      }

      const dLbl = document.createElement('div'); dLbl.className = 'wp-section-lbl'; dLbl.textContent = '选择目的地 · 无人车接驾（坐副驾）'
      body.append(dLbl)
      const dests = (st.landmarks || []).filter(lm => !lm.isWalkFloor).slice(0, 10)
      for (const lm of dests) {
        const d = Math.round(Math.hypot(lm.target[0] - st.player.x, lm.target[2] - st.player.z))
        const row = document.createElement('div'); row.className = 'wp-row'
        row.innerHTML = `<span><strong>${lm.name}</strong><small>约 ${d} m</small></span>`
        const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-mini-btn cyan'; b.textContent = '打车'
        b.onclick = () => { onHailRobotaxi?.({ name: lm.name, x: lm.target[0], z: lm.target[2] }); setOpen(false) }
        row.append(b); body.append(row)
      }

      const sLbl = document.createElement('div'); sLbl.className = 'wp-section-lbl'; sLbl.textContent = '自驾呼叫载具'
      body.append(sLbl)
      const sGrid = document.createElement('div'); sGrid.className = 'wp-chip-grid'
      for (const [type, label] of [['car', '纯电轿跑'], ['shuttle', '观光车'], ['bike', '共享单车']]) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'wp-chip'; b.textContent = label
        b.onclick = () => { onSummonVehicle?.(type); setOpen(false) }
        sGrid.append(b)
      }
      body.append(sGrid)
      const gateState = st.gates?.filter(g => /boom/i.test(g.nodeName)) || []
      const gRow = document.createElement('div'); gRow.className = 'wp-row'
      gRow.innerHTML = `<span><strong>东门智能道闸</strong><small>${gateState.length ? `${gateState.filter(g => g.open).length}/${gateState.length} 杆已垂直抬起（无人车靠近自动放行）` : '同步中'}</small></span>`
      body.append(gRow); screen.append(body); return
    }

    if (app === 'news') {
      screen.append(renderAppHead('校园动态'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      for (const n of CAMPUS_NEWS) {
        const row = document.createElement('div'); row.className = 'wp-row'
        row.innerHTML = `<span><strong>${n.tag} · ${n.time}</strong><small>${n.text}</small></span>`
        body.append(row)
      }
      screen.append(body); return
    }

    if (app === 'map') {
      screen.append(renderAppHead('校园地图'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const openFull = document.createElement('button'); openFull.type = 'button'; openFull.className = 'wp-chip active'
      openFull.style.height = '38px'
      openFull.append(createElement(Maximize2), document.createTextNode(' 打开全屏矢量大地图 (M)'))
      openFull.onclick = () => { setOpen(false); onOpenFullMap?.() }
      body.append(openFull)
      if (waypoint) {
        const wRow = document.createElement('div'); wRow.className = 'wp-row'
        wRow.innerHTML = `<span><strong>${waypoint.name}</strong><small>路线 ${Math.round(st.route?.distance || Math.hypot(waypoint.x - st.player.x, waypoint.z - st.player.z))} m</small></span>`
        const clr = document.createElement('button'); clr.type = 'button'; clr.className = 'wp-mini-btn alt'; clr.textContent = '清除'
        clr.onclick = () => { setWaypoint(null); render() }
        wRow.append(clr); body.append(wRow)
      }
      for (const lm of (st.landmarks || []).slice(0, 12)) {
        const row = document.createElement('div'); row.className = 'wp-row'
        row.innerHTML = `<span><strong>${lm.name}</strong></span>`
        const btns = document.createElement('div'); btns.style.cssText = 'display:flex;gap:4px'
        const pin = document.createElement('button'); pin.type = 'button'; pin.className = 'wp-mini-btn gold'; pin.append(createElement(Navigation))
        pin.onclick = () => { setWaypoint({ x: lm.target[0], z: lm.target[2], name: lm.name }); render() }
        const tp = document.createElement('button'); tp.type = 'button'; tp.className = 'wp-mini-btn'; tp.textContent = '传送'
        tp.onclick = () => { onTeleport?.(lm); setOpen(false) }
        btns.append(pin, tp); row.append(btns); body.append(row)
      }
      screen.append(body); return
    }

    if (app === 'weather') {
      screen.append(renderAppHead('天气与时间'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const cur = document.createElement('div'); cur.className = 'wp-row'
      cur.innerHTML = `<span><strong>${st.weather?.label || '晴朗'} ${temp}</strong><small>随机动态天气</small></span>`
      const autoBtn = document.createElement('button'); autoBtn.type = 'button'
      autoBtn.className = `wp-mini-btn ${st.weather?.autoRandom ? '' : 'alt'}`
      autoBtn.textContent = st.weather?.autoRandom ? '开启' : '关闭'
      autoBtn.onclick = () => { onSetAutoWeather?.(!st.weather?.autoRandom); render() }
      cur.append(autoBtn)
      const randBtn = document.createElement('button'); randBtn.type = 'button'; randBtn.className = 'wp-chip active'
      randBtn.append(createElement(Shuffle), document.createTextNode(' 立即随机天气'))
      randBtn.onclick = () => { onRandomWeather?.(); setTimeout(render, 60) }
      const wGrid = document.createElement('div'); wGrid.className = 'wp-chip-grid'
      for (const id of WEATHER_TYPES) {
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-chip ${st.weather?.id === id ? 'active' : ''}`; b.textContent = WEATHER_INFO[id].label
        b.onclick = () => { onSetWeather?.(id); render() }; wGrid.append(b)
      }
      const tGrid = document.createElement('div'); tGrid.className = 'wp-chip-grid'
      for (const [idx, name] of [[0, '白昼'], [1, '黄昏'], [2, '夜晚']]) {
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-chip ${st.lighting?.time === idx ? 'active' : ''}`; b.textContent = name
        b.onclick = () => { onSetLighting?.(idx, st.lighting?.season ?? 0); setTimeout(render, 60) }; tGrid.append(b)
      }
      const sGrid = document.createElement('div'); sGrid.className = 'wp-chip-grid'
      for (const [idx, name] of [[0, '常规'], [1, '秋季'], [2, '雪景']]) {
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-chip ${st.lighting?.season === idx ? 'active' : ''}`; b.textContent = name
        b.onclick = () => { onSetLighting?.(st.lighting?.time ?? 0, idx); setTimeout(render, 60) }; sGrid.append(b)
      }
      body.append(cur, randBtn, wGrid, tGrid, sGrid); screen.append(body); return
    }

    if (app === 'radio') {
      screen.append(renderAppHead('校园电台'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const muteRow = document.createElement('div'); muteRow.className = 'wp-row'
      muteRow.innerHTML = '<span><strong>全部音效</strong><small>脚步声、雨声、引擎与道闸提示音</small></span>'
      const mBtn = document.createElement('button'); mBtn.type = 'button'
      mBtn.className = `wp-mini-btn ${st.muted ? 'alt' : ''}`
      mBtn.append(createElement(st.muted ? VolumeX : Volume2))
      mBtn.onclick = () => { onSetMuted?.(!st.muted); render() }
      muteRow.append(mBtn); body.append(muteRow)
      for (const ch of RADIO_CHANNELS) {
        const row = document.createElement('div'); row.className = 'wp-row'
        row.innerHTML = `<span><strong>${ch.label}</strong><small>${ch.desc}</small></span>`
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-mini-btn ${st.radio === ch.id ? 'gold' : 'alt'}`
        b.textContent = st.radio === ch.id ? '播放中' : '切换'
        b.onclick = () => { onSetRadio?.(ch.id); render() }
        row.append(b); body.append(row)
      }
      screen.append(body); return
    }

    if (app === 'passport') {
      screen.append(renderAppHead('学院通行证'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const doneM = (st.missions || []).filter(m => m.done).length
      const totM = (st.missions || []).length
      const vis = st.visitedCount || 1
      const totL = (st.landmarks || []).length
      const rank = st.score >= 300 ? '中关村首席探索官' : st.score >= 150 ? '校园资深领航员' : '新生探索者'
      body.innerHTML = `
        <div class="wp-row"><span><strong>${rank}</strong><small>累计探索积分 ★ ${st.score || 0}</small></span></div>
        <div class="wp-row"><span><strong>地标打卡</strong><small>已到访 ${vis} / ${totL} 处</small></span></div>
        <div class="wp-row"><span><strong>探索任务</strong><small>已完成 ${doneM} / ${totM} 项</small></span></div>
        <div class="wp-row"><span><strong>累计里程</strong><small>${Math.round(st.distance || 0)} m</small></span></div>`
      screen.append(body); return
    }

    if (app === 'settings') {
      screen.append(renderAppHead('外观与设置'))
      const body = document.createElement('div'); body.className = 'wp-app-body'
      const mGrid = document.createElement('div'); mGrid.className = 'wp-chip-grid'
      for (const [id, name] of [['walker', '青年'], ['hiker', '户外'], ['older', '学者']]) {
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-chip ${st.appearance?.model === id ? 'active' : ''}`; b.textContent = name
        b.onclick = () => { onSetAppearance?.({ model: id }); setTimeout(render, 60) }; mGrid.append(b)
      }
      const swatches = document.createElement('div'); swatches.className = 'wp-swatch-row'
      for (const pal of OUTFIT_PALETTES) {
        const sw = document.createElement('button'); sw.type = 'button'
        sw.className = `wp-swatch ${st.appearance?.palette === pal.id ? 'active' : ''}`
        sw.title = pal.label; sw.style.background = pal.hex
        sw.onclick = () => { onSetAppearance?.({ palette: pal.id }); render() }; swatches.append(sw)
      }
      const cGrid = document.createElement('div'); cGrid.className = 'wp-chip-grid'
      for (const id of CAMERA_MODES) {
        const b = document.createElement('button'); b.type = 'button'
        b.className = `wp-chip ${st.cameraMode === id ? 'active' : ''}`; b.textContent = CAMERA_LABELS[id]
        b.onclick = () => { onSetCameraMode?.(id); render() }; cGrid.append(b)
      }
      const trRow = document.createElement('div'); trRow.className = 'wp-row'
      trRow.innerHTML = '<span><strong>AI 道路车流</strong><small>含无人车、SUV 与校园巴士</small></span>'
      const trBtn = document.createElement('button'); trBtn.type = 'button'
      trBtn.className = `wp-mini-btn ${st.trafficEnabled ? '' : 'alt'}`
      trBtn.textContent = st.trafficEnabled ? '开启' : '关闭'
      trBtn.onclick = () => { onSetTraffic?.(!st.trafficEnabled); render() }
      trRow.append(trBtn)
      const rrRow = document.createElement('div'); rrRow.className = 'wp-row'
      rrRow.innerHTML = '<span><strong>圆形雷达小地图</strong></span>'
      const rrBtn = document.createElement('button'); rrBtn.type = 'button'
      rrBtn.className = `wp-mini-btn ${radarEnabled ? '' : 'alt'}`
      rrBtn.textContent = radarEnabled ? '显示' : '隐藏'
      rrBtn.onclick = () => { radarEnabled = !radarEnabled; render() }
      rrRow.append(rrBtn)
      body.append(mGrid, swatches, cGrid, trRow, rrRow)
      screen.append(body)
    }
  }

  function setApp(next) { app = next; render() }
  function setOpen(next) {
    if (snapActive && !next) stopSnapmatic()
    open = Boolean(next)
    wrap.classList.toggle('wp-open', open)
    document.body.classList.toggle('cw-phone-open', open)
    if (open) render()
    onTogglePhone?.(open)
  }

  function update(now) {
    const st = getState()
    if (waypoint && Math.hypot(waypoint.x - st.player.x, waypoint.z - st.player.z) < 7.0) {
      setWaypoint(null)
    }
    if (beaconRing.visible) beaconRing.scale.setScalar(1 + 0.14 * Math.sin(now * 0.005))
    radarWrap.hidden = !radarEnabled || snapActive || st.fullMapOpen
    if (open && app === 'ride' && st.taxiRide && now - lastTaxiUiAt > 450) {
      lastTaxiUiAt = now
      const meta = screen.querySelector('.wp-taxi-meta small')
      if (meta) {
        const ride = st.taxiRide
        const distTxt = `${Math.round(ride.remainingDist || 0)} m`
        meta.textContent = ride.phase === 'approaching'
          ? `距离接驾点 ${distTxt} · 预计 ${ride.etaSec || 0}s`
          : ride.phase === 'riding'
            ? `自动驾驶中 · 剩余 ${distTxt} · ${Math.round((ride.speed || 0) * 3.6)} km/h`
            : '请坐上右侧副驾驶位出发'
      }
    }
    if (!radarWrap.hidden) {
      stamBar.style.width = `${Math.round((st.stamina ?? 1) * 100)}%`
      const spdPct = st.vehicle ? Math.min(100, (Math.abs(st.vehicle.speed) / st.vehicle.spec.maxSpeed) * 100) : Math.min(100, ((st.speed || 0) / 3.75) * 100)
      spdBar.style.width = `${Math.round(spdPct)}%`
      if (waypoint) {
        const d = st.route?.distance || Math.hypot(waypoint.x - st.player.x, waypoint.z - st.player.z)
        radarDist.textContent = d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`
        radarDist.hidden = false
      } else radarDist.hidden = true
      if (now - lastRadarAt >= 45) {
        lastRadarAt = now
        renderCircularRadar(rCtx, radarCanvas.width, st)
      }
    }
  }

  function dispose() {
    stopSnapmatic()
    document.body.classList.remove('cw-phone-open')
    beacon.removeFromParent(); beacon.geometry.dispose(); beacon.material.dispose()
    beaconRing.removeFromParent(); beaconRing.geometry.dispose(); beaconRing.material.dispose()
    wrap.remove(); radarWrap.remove(); snapEl.remove()
    canvas.style.filter = ''
  }

  return {
    get open() { return open },
    get snapActive() { return snapActive },
    get radarEnabled() { return radarEnabled },
    get waypoint() { return waypoint },
    get app() { return app },
    setOpen, setApp, setWaypoint,
    setRadarEnabled(on) { radarEnabled = Boolean(on) },
    toggle() { setOpen(!open) },
    closeOverlay() {
      if (snapActive) { stopSnapmatic(); return true }
      if (open) { setOpen(false); return true }
      return false
    },
    update, dispose,
  }
}
