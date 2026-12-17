import { randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { storeys } from './space-seed.js'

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
  const levels = [...new Set([...note.matchAll(/(?:第)?([一二三四五六七八九]|\d+)\s*(?:楼|层|[Ff])/g)]
    .map(m=>Number(m[1]) || '一二三四五六七八九'.indexOf(m[1])+1))]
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
  Object.assign(asset,{note:note.trim(),point,yaw,state,revision:asset.revision+1})
  task.spaceId = space?.id
  task.spacePath = space?.path
  task.spaceEdition = space?.edition
  delete task.floorPlacement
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
  const c=Math.cos(yaw*Math.PI/180), s=Math.sin(yaw*Math.PI/180)
  const polygon = footprint.map(([x,z])=>[point[0]+c*x+s*z, point[1]-s*x+c*z])
  check(polygon.every(p=>contains(floor.polygon,p)), '模型轮廓超出楼层')
  return {name:name.trim(), point, yaw, polygon, estimated:true}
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
