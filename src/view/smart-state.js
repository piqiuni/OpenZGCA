export const devices = {
  main: ['吸顶灯', 'lightbulb', '主灯'],
  hall: ['走廊筒灯', 'lamp-ceiling', '筒灯'],
  desk: ['书桌灯', 'lamp-desk', '书桌灯'],
  curtain: ['电动窗帘', 'blinds', '窗帘'],
  purifier: ['空气净化器', 'wind', '净化器'],
  ac: ['空调', 'air-vent', '空调'],
  speaker: ['小米音箱 Pro', 'speaker', '音箱'],
  heater: ['电热水器', 'shower-head', '热水器'],
  door: ['入户门磁', 'door-open', '门磁'],
}

export function initialState() {
  return { ...Object.fromEntries(Object.keys(devices).map(id => [id, false])),
    curtain:true, autoHome:true, autoAway:true, message:'门已关 · 等待回家' }
}

const scenes = {
  home: {main:true, hall:true, purifier:true, speaker:true, message:'欢迎回家 · 双灯亮起，净化器最爱模式，音箱播放音乐'},
  away: {main:false, hall:false, desk:false, speaker:false, ac:false, purifier:false, heater:false,
    message:'离家 · 照明、音乐、空调、净化器和热水器已关闭'},
  wake: {main:true, hall:true, curtain:true, message:'07:55 起床演示 · 双灯亮起，窗帘打开'},
  sleep: {main:false, hall:false, desk:false, curtain:false, speaker:false, message:'睡眠 · 关灯、停播并合上窗帘'},
}

export function applyAction(state, action, arriving=false) {
  if (action === 'reset') return initialState()
  if (Object.hasOwn(scenes, action)) return {...state, ...scenes[action]}
  if (action === 'press') return state.autoAway
    ? {...state, ...scenes.away, message:'门磁按键触发 · ' + scenes.away.message}
    : {...state, message:'已按门磁按键 · 离家联动未启用'}
  if (action === 'door' && !state.door && state.autoHome) {
    if (arriving === true || (!state.main && !state.hall)) return {...state, ...scenes.home, door:true, message:'开门触发 · ' + scenes.home.message}
    return {...state, door:true, message:'门已开 · 双键开关已有灯亮，未触发回家'}
  }
  const name = devices[action]?.[0] ?? (action === 'autoHome' ? '回家联动' : '离家联动')
  const on = !state[action]
  return {...state, [action]:on, message:`${name} · ${on ? '已开启' : '已关闭'}`}
}
