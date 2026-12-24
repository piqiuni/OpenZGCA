import { createElement, Lightbulb, LampCeiling, LampDesk, Blinds, Wind, AirVent, Speaker,
  ShowerHead, DoorOpen, House, LogOut, Sunrise, Moon, RotateCcw, Thermometer, Droplets,
  Fingerprint, Zap, Bluetooth, Power } from 'lucide'
import { createSmartScene } from './smart-scene.js'
import { roomAudio } from './room-audio.js'
import { devices, initialState, applyAction } from './smart-state.js'
import './smart-home.css'

const icon = name => `<i data-lucide="${name}"></i>`
const scenes = [['home','house','回家'],['away','log-out','离家'],['wake','sunrise','起床'],['sleep','moon','睡眠']]
const rules = [['autoHome','开门且双灯关闭','执行回家'],['autoAway','按下门磁按键','执行离家']]
const commands = [['desk','打开书桌灯'],['ac','打开空调'],['curtain','合上窗帘'],['speaker','播放音乐']]
const icons = { Lightbulb, LampCeiling, LampDesk, Blinds, Wind, AirVent, Speaker,
  ShowerHead, DoorOpen, House, LogOut, Sunrise, Moon, RotateCcw, Thermometer, Droplets,
  Fingerprint, Zap, Bluetooth, Power }

function renderIcons(root, available) {
  for (const placeholder of root.querySelectorAll('i[data-lucide]')) {
    const name = placeholder.dataset.lucide.replace(/(^|-)([a-z])/g,(_,__,letter)=>letter.toUpperCase())
    const icon = available[name]
    if (icon) placeholder.replaceWith(createElement(icon))
  }
}

export function setupSmartHome(scene, redraw) {
  const model = createSmartScene(scene,redraw)
  const audio = roomAudio()
  const panel = document.getElementById('smartHome')
  const pins = document.getElementById('smartPins')
  let state = initialState()
  panel.innerHTML = `
    <div class="sh-title"><strong>C3 智能宿舍</strong><span>本地模拟</span>
      <button data-action="reset" title="重置演示" aria-label="重置演示">${icon('rotate-ccw')}</button></div>
    <div class="sh-readings">
      <span>${icon('thermometer')}25.3 °C</span><span>${icon('droplets')}20%</span>
      <span>${icon('bluetooth')}音箱网关</span>
    </div>
    <div class="sh-scenes">${scenes.map(([id,i,label]) =>
      `<button data-action="${id}">${icon(i)}${label}</button>`).join('')}</div>
    <div class="sh-status" role="status"></div>
    <div class="sh-tabs">${['设备','自动化','小爱','用电'].map((label,i) =>
      `<button data-page="${i}" aria-pressed="${!i}">${label}</button>`).join('')}</div>
    <div class="sh-scroll">
      <div class="sh-devices">${Object.entries(devices).map(([id,[name,i]]) =>
        `<button data-action="${id}" aria-pressed="false">${icon(i)}<span>${name}<small></small></span>${icon('power')}</button>`).join('')}</div>
      <div class="sh-rules" hidden>
        ${rules.map(([id,condition,action]) => `<button data-action="${id}" role="switch">
          <span>${condition}<small>${action}</small></span><b></b></button>`).join('')}
        <div class="sh-events"><button data-action="door">${icon('door-open')}<span></span></button>
          <button data-action="press">${icon('fingerprint')}按门磁键</button></div>
      </div>
      <div class="sh-commands" hidden>
        <strong>小爱同学 · 模拟口令</strong>
        ${commands.map(([id,text]) => `<button data-command="${id}">${icon(devices[id][1])}${text}</button>`).join('')}
      </div>
      <div class="sh-energy" hidden>
        <strong>${icon('zap')}智能插座 · 电热水器</strong>
        <div><span>今日用电<b>1.7 kWh</b></span><span>近一月用电<b>21.7 kWh</b></span></div>
        <button data-action="heater">${icon('power')}<span></span></button>
        <small>米家截图示例值 · 功率按 1,500 W 模拟</small>
      </div>
    </div>`
  pins.innerHTML = ['door','main','desk','curtain','heater','purifier','hall','ac','speaker']
    .filter(id => model.anchors[id]).map(id =>
      `<button data-action="${id}" title="${devices[id][0]}" aria-label="${devices[id][0]}" hidden>
        ${icon(devices[id][1])}<span>${devices[id][2]}</span></button>`).join('')
  renderIcons(panel,icons)
  renderIcons(pins,icons)
  const status = panel.querySelector('.sh-status')
  const scroll = panel.querySelector('.sh-scroll')
  const toggles = [...panel.querySelectorAll('[aria-pressed][data-action], [role=switch]'), ...pins.children]

  function render() {
    status.textContent = state.message
    document.getElementById('walkControls')?.querySelectorAll('[data-device]').forEach(button => {
      if (button.dataset.device in state) button.setAttribute('aria-pressed', state[button.dataset.device])
    })
    for (const button of toggles) {
      const id = button.dataset.action
      const on = state[id]
      button.setAttribute(button.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed', on)
      const sub = button.querySelector('small')
      if (sub && devices[id]) sub.textContent = on
        ? ({purifier:'最爱模式', speaker:'播放中', ac:'制冷 26 °C', heater:'1,500 W', door:'门已开', curtain:'已拉开'}[id] || '已开启')
        : ({door:'门已关', curtain:'已合上', speaker:'已停止'}[id] || '已关闭')
    }
    panel.querySelector('.sh-events span').textContent = state.door ? '关门' : '开门'
    panel.querySelector('.sh-energy button span').textContent = state.heater ? '关闭热水器 · 1,500 W' : '开启热水器 · 0 W'
    model.update({...state, plug:state.heater, walking:panel.hidden})
    redraw()
  }

  function act(action,arriving=false) {
    const arrival = action === 'door' && !state.door && state.autoHome &&
      (arriving === true || (!state.main && !state.hall))
    state = applyAction(state, action,arriving)
    render()
    audio.update(action,state,{arrival})
    return state.message
  }
  panel.onclick = pins.onclick = event => {
    const button = event.target.closest('button')
    if (!button) return
    const {action,page,command} = button.dataset
    if (page != null) {
      panel.querySelectorAll('[data-page]').forEach(b => b.setAttribute('aria-pressed', b === button))
      Array.from(scroll.children).forEach((group,i) => group.hidden = i !== Number(page))
      scroll.scrollTop = 0
    } else if (command) {
      state = {...state, [command]:command !== 'curtain', message:`小爱同学 · 已执行「${button.textContent}」`}
      render()
      audio.update(command,state)
    } else act(action)
  }
  return {
    act,
    get doorOpen(){ return state.door },
    get canEnter(){ return state.door && model.doorProgress>.94 },
    show(active, walking) {
      document.body.classList.toggle('smart-room', active && !walking)
      panel.hidden = pins.hidden = !active || walking
      if (active) render()
      else {
        audio.close()
        if (state.speaker) state = {...state,speaker:false,message:'音箱已停止'}
        model.update(null)
      }
    },
    project(camera, w, h) {
      const portrait = globalThis.matchMedia?.('(max-width:850px) and (orientation:portrait)')?.matches ?? false
      const landscape = globalThis.matchMedia?.('(max-height:590px) and (orientation:landscape)')?.matches ?? false
      const compact = w < 620
      const occupied = []
      const width = compact ? 38 : 80
      const minY = portrait || landscape ? 16 : 92
      const maxY = h - (portrait || landscape ? 68 : 12)
      const candidates = []
      for (const pin of pins.children) {
        const v = model.anchors[pin.dataset.action].clone().project(camera)
        candidates.push({pin,x:(1 + v.x)*w/2,y:(1 - v.y)*h/2,depth:v.z})
      }
      candidates.sort((a,b) => a.depth-b.depth)
      for (const {pin,x,y,depth} of candidates) {
        const lift = [0, 46, 92].find(offset => y-offset >= minY &&
          !occupied.some(([a,b]) => Math.abs(a-x)<width && Math.abs(b-y+offset)<44))
        const topTools = !portrait && !landscape && x > w-110 && y < 280
        pin.hidden = Math.abs(depth) > 1 || x < width/2 || x > w-width/2 || y > maxY ||
          topTools || lift == null
        if (!pin.hidden) {
          occupied.push([x,y-lift])
          pin.style.left = `${x}px`
          pin.style.top = `${y-lift}px`
          pin.style.setProperty('--lift', `${lift}px`)
          pin.style.zIndex = String(Math.round((10-depth)*100))
        }
      }
    },
  }
}
