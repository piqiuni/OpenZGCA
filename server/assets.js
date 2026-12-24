import { randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { storeys } from './space-seed.js'
import { localOutline, transformPoint, withinFloor } from '../src/floor-layout.js'

export async function deskIndex(root) {
  try {
    return JSON.parse(await readFile(join(root,'desks.json'),'utf8'))
  } catch (error) {
    if (error.code!=='ENOENT') throw error
    return {}
  }
}

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), {status:400})
}

function contains(polygon, [x,z]) {
  let inside = false
  for (const [i,[a,b]] of polygon.entries()) {
    const [c,d] = polygon.at(i-1)
    if ((b>z) !== (d>z) && x < (c-a)*(z-b)/(d-b)+a) inside = !inside
  }
  return inside
}

function chineseNumber(value) {
  if (/^\d+$/.test(value)) return Number(value)
  let total = 0, digit = 0
  for (const char of value) {
    if (char === '十') {
      total += (digit || 1) * 10
      digit = 0
    } else {
      digit = '一二三四五六七八九'.indexOf(char) + 1
      if (!digit) return NaN
    }
  }
  return total + digit
}

export function newAsset(tasks, kind, reference, desks) {
  check(['工位','宿舍','房间','家具','走廊','建筑','设施','其他'].includes(kind), '请选择资产类型')
  let id
  do { id = `${kind==='工位'?'WS':'AS'}-${randomInt(10000000,100000000)}` }
  while (tasks.some(t => t.asset?.id === id))
  if (reference) {
    check(kind==='工位' && Object.hasOwn(desks,reference), '未匹配到工位号，可留空自动分配')
    id = reference
  }
  return {id,kind,revision:0}
}

export async function positionAsset(task, input, spaces, user, desks) {
  check(input && typeof input==='object' && !Array.isArray(input), '请核对位置')
  const asset = task.asset
  const { note='', point=null, yaw=0 } = input
  check(typeof note==='string' && note.length<=300 && Number.isFinite(yaw) && Math.abs(yaw)<=180,'请核对位置描述或朝向')
  let spaceId = input.spaceId || ''
  check(typeof spaceId==='string' && spaceId.length<=128, '关联空间无效')
  const desk = desks[asset.id]
  const buildings = [...new Set([...note.matchAll(/[Cc]([1235789])(?!\d)/g)].map(m=>'c'+m[1]))]
  const levels = [...new Set([...note.matchAll(/(?:第)?([一二三四五六七八九十]+|\d+)\s*(?:楼|层|[Ff])/g)]
    .map(m=>chineseNumber(m[1])).filter(level=>Number.isInteger(level) && level>0))]
  if (!asset.revision && desk) {
    check(!spaceId || spaceId===desk.floor || spaceId===desk.floor.split('-')[0], '工位号与所选楼层不符，请核对')
    spaceId = desk.floor
    asset.ambiguous = desk.cells.length > 1
  }
  if (!spaceId && !asset.revision) spaceId = buildings.length===1 ? buildings[0] : ''
  if (!asset.revision && Object.hasOwn(storeys,spaceId) && levels.length===1 && levels[0]>0 && levels[0]<=storeys[spaceId]) {
    spaceId += `-f${levels[0]}`
  }
  const space = spaceId ? await spaces.lookup(spaceId,user) : null
  if (point !== null) {
    check(Array.isArray(point) && point.length===2 && point.every(Number.isFinite) &&
      space?.polygon && space.kind!=='building' && contains(space.polygon,point),'请在所选楼层或区域轮廓内标点')
  }
  const state = point ? '已标点' : !space ? '待定位' : space.kind==='building' ? '已知楼栋' :
    space.kind==='floor' ? '已知楼层' : '已知区域'
  archiveLayout(task)
  Object.assign(asset,{note:note.trim(),point,yaw,state,revision:asset.revision+1})
  task.spaceId = space?.id
  task.spacePath = space?.path
  task.spaceEdition = space?.edition
}

export function archiveLayout(task) {
  if (!task.floorPlacement) return
  task.archivedLayouts ??= []
  task.archivedLayouts.push({spaceId:task.spaceId,modelUrl:task.modelUrl,revision:task.asset.revision,
    placement:task.floorPlacement,history:task.floorHistory || [],archivedAt:new Date().toISOString()})
  delete task.floorPlacement
  delete task.floorHistory
}

// Keep the provisional map transform separate from the contributor's own coordinates.
export async function floorPlacement(task, input, spaces, user) {
  check(task.scope==='interior' && task.kind==='建模' && task.modelUrl && task.asset && task.privacyConfirmed,
    '仅支持已脱敏的室内模型')
  const {spaceId, revision, modelUrl, point, yaw, name, footprint} = input || {}
  if (!spaceId || task.spaceId!==spaceId || task.asset.revision!==revision || task.modelUrl!==modelUrl) {
    throw Object.assign(new Error('模型或位置已变更，请重新核对'), {status:409})
  }
  const floor = await spaces.lookup(spaceId,user)
  const pair = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
  check(floor.kind==='floor' && floor.polygon && pair(point) && contains(floor.polygon,point) &&
    Number.isFinite(yaw) && Math.abs(yaw)<=180, '请核对楼层与示意位置')
  check(typeof name==='string' && name.trim() && name.length<=40, '请填写区域名称')
  check(Array.isArray(footprint) && footprint.length>=3 && footprint.length<=256 && footprint.every(pair),
    '请核对模型局部轮廓')
  const polygon = footprint.map(p=>transformPoint(p,{point,yaw}))
  check(withinFloor(floor.polygon,point,polygon), '模型轮廓超出楼层')
  return {name:name.trim(), point, yaw, polygon, estimated:true}
}

export function updateLayout(tasks, floor, body, version, editor) {
  const rows=tasks.filter(t=>t.spaceId===floor.id && t.scope==='interior' && t.status==='done' && t.floorPlacement && t.modelUrl)
  check(floor.kind==='floor' && floor.polygon && Array.isArray(body?.models) && body.models.length, '请选择已合入模型的楼层')
  const stale=()=>{ throw Object.assign(new Error('楼层、模型或布局已变化，请刷新后重新核对'),{status:409}) }
  const changes=new Map(body.models.map(m=>[m?.id,m]))
  if (floor.edition!==body.edition || changes.size!==rows.length || changes.size!==body.models.length) stale()
  const now=new Date().toISOString()
  const updates=rows.map(task=>{
    const m=changes.get(task.id), prev=task.floorPlacement
    if (!m || m.modelUrl!==task.modelUrl || m.revision!==task.asset.revision ||
        m.version!==(prev.version ?? null) || task.pendingVersion) stale()
    const {point,yaw,scale,height}=m
    check(Array.isArray(point) && point.length===2 && point.every(Number.isFinite) &&
      Number.isFinite(yaw) && Math.abs(yaw)<=180 && Number.isFinite(scale) && scale>=.01 && scale<=100 &&
      Number.isFinite(height) && Math.abs(height)<=30,'请核对模型位置、朝向、比例和高度')
    const polygon=localOutline(prev).map(p=>transformPoint(p,m))
    check(withinFloor(floor.polygon,point,polygon),`${prev.name}超出楼层轮廓`)
    return {...prev,point,yaw,scale,height,polygon,version,savedAt:now}
  })
  rows.forEach((task,i)=>{
    const {point,yaw,scale=1,height=0,savedAt}=task.floorPlacement
    const {point:nextPoint,yaw:nextYaw,scale:nextScale,height:nextHeight}=updates[i]
    task.floorHistory=[{point,yaw,scale,height,savedAt:savedAt || task.updatedAt,batch:version,
      changedAt:now,editor,after:{point:nextPoint,yaw:nextYaw,scale:nextScale,height:nextHeight}},
      ...(task.floorHistory || [])]
    task.floorPlacement=updates[i]
    task.updatedAt=now
  })
  return rows
}

// A suggestion may use only the viewer's visible, reviewed areas. Never guess an exact desk point.
export function suggestLocation(task, catalogue) {
  if (!task.asset || task.asset.point || !task.spaceId || !task.asset.note) return
  const candidates = catalogue.filter(s => s.parentId===task.spaceId && s.source==='community' &&
    ['room','area'].includes(s.kind) && s.name.length>=2 && task.asset.note.includes(s.name))
  if (candidates.length===1) {
    const {id,name} = candidates[0]
    task.suggestion = {id,name}
  }
}
