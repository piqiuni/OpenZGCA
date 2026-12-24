// Dimensions and positions use centimetres relative to the centre of each top.
const collections = {
  数码:[
    ['keyboard','机械键盘',36,14,'#435262',-2,21],
    ['mouse','无线鼠标',7,12,'#e8e6de',25,21],
    ['phone','手机支架',9,11,'#445568',32,7],
    ['headset','头戴耳机',19,13,'#303945',-56,-25],
    ['speaker','音箱',11,11,'#304754',-43,-26],
    ['tablet','平板电脑',23,16,'#55677d',4,14],
    ['camera','相机',14,10,'#353b48',38,12],
    ['console','掌机',24,11,'#1499bd',0,18],
    ['drive','移动硬盘',9,6,'#697786',19,6],
  ],
  文具:[
    ['pencils','彩铅笔筒',10,10,'#e39c50',55,9],
    ['books','书摞',20,15,'#54857b',46,20],
    ['journal','手账本',15,21,'#bf654b',48,18],
    ['sticky','便签纸',8,8,'#f7cf54',20,10],
    ['calendar','台历',16,8,'#b15348',-46,-28],
    ['files','文件盒',17,23,'#7492a2',-56,-25],
    ['pencil','铅笔',16,2,'#eda943',38,29],
    ['calculator','计算器',10,15,'#425768',42,22],
    ['tray','收纳盘',21,12,'#b67d59',42,21],
  ],
  生活:[
    ['mug','咖啡杯',13,10,'#c67343',51,17],
    ['bottle','保温杯',8,8,'#33837f',59,10],
    ['takeout','外带咖啡',10,10,'#b0845e',51,13],
    ['soda','汽水罐',7,7,'#d44741',45,14],
    ['tea','茶壶',19,13,'#3f867a',48,16],
    ['tissue','纸巾盒',20,12,'#76a4a8',-53,-27],
    ['fan','桌面风扇',18,13,'#86bdb1',-57,-28],
    ['lamp','阅读灯',17,23,'#e4a035',-57,-25],
    ['clock','闹钟',14,8,'#ec8460',20,6],
  ],
  摆件:[
    ['plant','绿萝',19,19,'#b46b49',-56,-26],
    ['cactus','仙人掌',13,12,'#e6bc75',55,13],
    ['succulent','多肉',13,13,'#87a6be',55,13],
    ['flowers','花瓶',17,15,'#488795',-56,-27],
    ['frame','风景相框',18,8,'#ae7546',-54,-28],
    ['globe','地球仪',17,16,'#518ab4',-56,-27],
    ['cube','魔方',6,6,'#e05042',26,13],
    ['robot','机器人',11,8,'#f0b341',32,12],
    ['lantern','蘑菇灯',16,16,'#e26a49',-55,-27],
  ],
}
export const openModels = {
  camera:'Camera_01',
  console:'gamepad',
  pencils:'stationery_supplies',
  books:'book_encyclopedia_set_01',
  journal:'binder_notebook',
  clock:'alarm_clock_01',
  tea:'tea_set_01',
  frame:'standing_picture_frame_01',
  plant:'potted_plant_01',
  cactus:'potted_plant_04',
  succulent:'potted_plant_04',
}
export const catalog = Object.entries(collections).flatMap(([category,items]) =>
  items.map(([type,name,w,d,color,x,z]) => ({category,type,name,w,d,color,x,z,open:openModels[type] || null})))
export const byType = new Map(catalog.map(item => [item.type,item]))
export const maxItems = 36
export const parts = {display:'横屏',portrait:'竖屏',laptop:'笔记本',chair:'办公椅',cabinet:'活动柜',divider:'侧隔板',carpet:'地毯'}
export const sliders = [
  ['chairOffset','椅子后移',0,45,'cm','chair'],
  ['chairAngle','椅子转角',-45,45,'°','chair'],
  ['chairLift','椅座升降',-6,10,'cm','chair'],
  ['seatSwivel','椅座旋转',-90,90,'°','chair'],
  ['backTilt','椅背后仰',0,30,'°','chair'],
  ['headTilt','头枕俯仰',-20,30,'°','chair'],
  ['armLift','扶手升降',0,10,'cm','chair'],
  ['footrestSlide','腿托拉出',0,32,'cm','chair'],
  ['monitorLift','屏幕升降',-8,18,'cm',''],
  ['monitorSide','显示器左右',-35,35,'cm',''],
  ['monitorDepth','显示器前后',-16,16,'cm',''],
  ['monitorSwivel','屏幕转角',-45,45,'°',''],
  ['monitorTilt','屏幕俯仰',-20,20,'°',''],
  ['cabinetOffset','柜子拉出',0,40,'cm','cabinet'],
]
export const finishes = [
  ['desktopColor','桌面','#eeede9','#d7b792','#99694d','#829899','#39424a'],
  ['chairColor','椅背','#2f3338','#7d8987','#487761','#425e88','#a4553c'],
  ['dividerColor','隔板','#aca99e','#e4d8bd','#9fb9ac','#91adc4','#b27365'],
]
export const names = { single:'单工位',row3:'三联排' }
export const defaults = () => ({
  ...Object.fromEntries(Object.keys(parts).map(key=>[key,true])),
  ...Object.fromEntries(sliders.map(([key])=>[key,0])),
  ...Object.fromEntries(finishes.map(([key])=>[key,null])),
  items:[],
})

export function footprint(item) {
  const {w,d} = byType.get(item.type)
  const angle = item.angle*Math.PI/180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle))
  return {x:Math.ceil((w*c+d*s)/2-1e-6),z:Math.ceil((d*c+w*s)/2-1e-6)}
}
export function constrain(item) {
  const size = footprint(item)
  for (const [axis,limit] of [['x',70-size.x],['z',37-size.z]]) {
    item[axis] = Math.round(Math.min(limit,Math.max(-limit,item[axis])))
  }
  return item
}

function collisionCheck(item,config) {
  const half = footprint(item)
  const occupied = config.items.filter(i=>i!==item && i.seat===item.seat).map(i=>[i.x,i.z,footprint(i)])
  if (config.laptop) occupied.push([-46,7,{x:20,z:19}])
  const monitorSide = Number(config.monitorSide) || 0
  const monitorDepth = Number(config.monitorDepth) || 0
  if (config.display) occupied.push([-5+monitorSide,-21+monitorDepth,{x:31,z:10}])
  if (config.portrait) occupied.push([48+monitorSide,-13+monitorDepth,{x:17,z:13}])
  return (x,z,gap=0)=>occupied.some(([u,v,r])=>Math.abs(x-u)<half.x+r.x+gap && Math.abs(z-v)<half.z+r.z+gap)
}

export function overlaps(item,config) {
  return collisionCheck(item,config)(item.x,item.z)
}

export function newItem(type,seat,config) {
  const {x,z,color} = byType.get(type)
  const item = constrain({type,seat,x,z,color,angle:0})
  const half = footprint(item), blocked = collisionCheck(item,config)
  let best = Infinity
  for (let a = half.x-70; a<=70-half.x; a++) {
    for (let b = half.z-37; b<=37-half.z; b++) {
      const cost = (a-x)**2+(b-z)**2
      if (cost >= best || blocked(a,b,1)) continue
      best = cost
      item.x = a
      item.z = b
    }
  }
  return best===Infinity ? null : item
}

const integer = (n,min,max) => Number.isInteger(n) && n>=min && n<=max
const hex = v => typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v)
const designKeys = new Set([
  'kind', ...Object.keys(parts), ...sliders.map(([key])=>key), ...finishes.map(([key])=>key), 'items',
])
export function validDesign(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) &&
    Object.keys(v).every(key=>designKeys.has(key)) &&
    typeof v.kind==='string' && Object.hasOwn(names,v.kind) &&
    Object.keys(parts).every(key=>typeof v[key]==='boolean') &&
    sliders.every(([key,,min,max])=>v[key]===undefined || integer(v[key],min,max)) &&
    finishes.every(([key])=>v[key]===undefined || v[key]===null || hex(v[key])) &&
    Array.isArray(v.items) && v.items.length<=maxItems && v.items.every(i=>{
      if (!i || Object.keys(i).length!==6 || !byType.has(i.type) || !hex(i.color) ||
        !integer(i.angle,-180,180) || !integer(i.seat,-1,1)) return false
      const half = footprint(i)
      return integer(i.x,half.x-70,70-half.x) && integer(i.z,half.z-37,37-half.z)
    })
}

// Older saved designs predate the articulation sliders. Fill their neutral
// defaults before handing the design to the scene or account library.
export function normalizeDesign(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const design = { ...defaults(), ...value, items: Array.isArray(value.items) ? value.items : [] }
  return validDesign(design) ? design : null
}
