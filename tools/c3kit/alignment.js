import { readFile } from 'node:fs/promises'
import { deflateSync, inflateSync } from 'node:zlib'
import { registerPairs, wrapYaw } from '../../src/floor-layout.js'
import { composite, floorMap, image, outline, paint, project } from './projection.js'

const pair=p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite)
const polygon=p=>Array.isArray(p) && p.length>=3 && p.every(pair)
const round=n=>Math.round(n*1000)/1000
const draftFile='output/alignment.json'

// This function is also embedded in the offline editor. Use the same test as positionAsset.
function inside(poly,[x,z]) {
  let odd=false
  for (const [i,[a,b]] of poly.entries()) {
    const [c,d]=poly.at(i-1)
    if ((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) odd=!odd
  }
  return odd
}

async function get(origin,path,limit) {
  const response=await fetch(origin+path,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)})
  if (!response.ok) throw Error(`楼层参考请求失败 (${response.status})`)
  const chunks=[]
  let size=0
  for await (const chunk of response.body) {
    size+=chunk.length
    if (size>limit) throw Error('楼层参考过大')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function reference(origin,spaceId) {
  const catalogue=JSON.parse(await get(origin,'/api/spaces',8*1024**2))
  const floor=catalogue.spaces.find(s=>s.id===spaceId && s.kind==='floor')
  if (!floor || !polygon(floor.polygon) || !pair(floor.center)) {
    const floors=catalogue.spaces.filter(s=>s.kind==='floor' && (!spaceId || s.parentId===spaceId))
    throw Error(`请先核对楼层编号 ${floors.map(s=>s.id).join(' ')}，更新 asset.json 后重新 prepare。未知时可选择 align defer`)
  }
  const refs=[]
  for (const p of catalogue.previews || []) {
    if (p.spaceId!==floor.id || !/^[a-f0-9]{64}$/.test(p.id) || p.modelUrl!==`/api/floor-previews/${p.id}` ||
        !pair(p.point) || !polygon(p.polygon) || !Number.isFinite(p.yaw) ||
        !Number.isFinite(p.scale ?? 1) || (p.scale ?? 1)<=0) continue
    const {id,point,polygon:shape,yaw,scale=1,height=0,name,version}=p
    refs.push({id,point,polygon:shape,yaw,scale,height,name,version})
  }
  return {spaceId,polygon:floor.polygon,center:floor.center,edition:floor.edition,refs}
}

async function backdrop(origin,floor) {
  const base=floorMap(floor.polygon)
  const unavailable=[]
  outline(base,floor.polygon)
  for (const ref of floor.refs) {
    try {
      const glb=await get(origin,`/api/floor-previews/${ref.id}`,64*1024**2)
      paint(base,await project(glb),ref)
    } catch (error) {
      unavailable.push(ref.id)
      console.warn('公开预览不可用，改用已公布的轮廓：',error.message)
    }
    outline(base,ref.polygon,0x517b8eff)
  }
  return {base,unavailable}
}

async function loadFile(file) {
  if (!file) throw Error('请选择本机 JSON 文件')
  return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))
}

async function checkReference(origin,spaceId,model,key,hash) {
  const floor=await reference(origin,spaceId)
  if (hash(JSON.stringify({model,floor}))!==key) {
    throw Error('模型、楼层边界或公开参考已经变化，请重新运行 align 并确认')
  }
}

export async function verifyAlignment({origin,model,reviewed,asset,read,optional,hash}) {
  if (reviewed?.status==='deferred') {
    if (asset.point!==undefined || asset.yaw!==undefined) throw Error('待定位投稿不能保留未经确认的坐标，请重新运行 align defer')
    return true
  }
  if (reviewed?.status!=='confirmed') throw Error('尚未确认本次对齐')
  const draft=await optional('output/alignment.json')
  if (!draft || draft.model!==model || draft.spaceId!==asset.spaceId || draft.key!==reviewed.key ||
      hash(await read('output/alignment.png'))!==reviewed.preview ||
      hash(JSON.stringify(draft.pose))!==draft.poseHash ||
      JSON.stringify(draft.pose.point)!==JSON.stringify(asset.point) ||
      draft.pose.yaw!==asset.yaw) throw Error('本机对齐记录或位置已变化，请重新运行 align 并确认')
  await checkReference(origin,asset.spaceId,model,reviewed.key,hash)
  return true
}

export async function alignAsset({origin,args,glb,model,asset,reviewed,read,write,optional,hash}) {
  const [action,...values]=args
  const {spaceId=''}=asset
  if (action==='defer') {
    delete asset.point
    delete asset.yaw
    await write(draftFile,'null\n')
    console.log('待定位：仅保留已知空间与描述，不提交坐标')
    return {asset,decision:{status:'deferred'}}
  }
  const previous=await optional(draftFile)
  const same=previous?.model===model && previous.spaceId===spaceId &&
    previous.key===reviewed?.key && previous.preview===reviewed.preview
  let state,base,subject
  if (!action) {
    const floor=await reference(origin,spaceId)
    if (pair(asset.point) && !inside(floor.polygon,asset.point)) {
      throw Error('asset.json 现有坐标不在所选楼层范围内；请核对 spaceId 后重新 prepare，或选择 align defer')
    }
    subject=await project(glb,true)
    const key=hash(JSON.stringify({model,floor}))
    const projected=await backdrop(origin,floor)
    base=projected.base
    const pose=same ? previous.pose : {point:asset.point ?? floor.center,yaw:asset.yaw ?? 0}
    state={...floor,model,key,pose,placed:same ? previous.placed : pair(asset.point),unavailable:projected.unavailable}
    for (const [name,{pixels,...box}] of Object.entries({base,subject})) {
      const data=deflateSync(pixels)
      state[name]={...box,digest:hash(data)}
      await write(`output/${name}.rgba.z`,data)
    }
  } else {
    if (!same) throw Error('请先运行 python contribute.py align 拉取本版楼层参考')
    state=previous
    for (const name of ['base','subject']) {
      const data=await read(`output/${name}.rgba.z`)
      if (hash(data)!==state[name].digest) throw Error('参考图已变化，请重新运行 align')
      const layer={...state[name],pixels:inflateSync(data,{maxOutputLength:32*1024**2})}
      if (name==='base') base=layer
      else subject=layer
    }
    if (action==='confirm') {
      if (!state.placed) throw Error('楼层中心仅是占位，请先指定位置，或选择 align defer')
      if (!inside(state.polygon,state.pose.point) ||
          !Number.isFinite(state.pose.yaw) || Math.abs(state.pose.yaw)>180) {
        throw Error('坐标未放入所选楼层范围。请先调整位置；无法确认时选择 align defer')
      }
      await checkReference(origin,spaceId,model,state.key,hash)
      if (hash(await read('output/alignment.png'))!==state.preview ||
          hash(JSON.stringify(state.pose))!==state.poseHash) throw Error('草图或坐标有变，请重新预览')
    } else if (action==='pose' || action==='move') {
      const [x,z,yaw]=values.map(Number)
      if (values.length!==3 || values.some(v=>!v.trim()) || ![x,z,yaw].every(Number.isFinite)) throw Error('请输入 X Z 朝向（米、米、度）')
      const [u,v]=state.pose.point
      state.pose=action==='move' ? {point:[u+x,v+z],yaw:wrapYaw(state.pose.yaw+yaw)} : {point:[x,z],yaw}
      state.placed=true
    } else if (action==='import') {
      const input=await loadFile(values[0])
      if (input.key!==state.key || input.spaceId!==spaceId) throw Error('坐标不属于这份模型和楼层参考')
      state.pose={point:input.point,yaw:input.yaw}
      state.placed=true
    } else if (action==='pairs') {
      const pairs=await loadFile(values[0])
      if (!Array.isArray(pairs) || pairs.length<2 || !pairs.every(p=>p.length===2 && p.every(pair))) throw Error('至少需要两对局部与楼层锚点')
      const {pose,error}=registerPairs(pairs,{x:0,z:0,yaw:0})
      console.log('锚点均方根误差',round(error),'m')
      state.pose={point:[pose.x,pose.z],yaw:pose.yaw}
      state.placed=true
    } else throw Error('可用 align [pose X Z YAW | move DX DZ DYAW | pairs FILE | import FILE | confirm | defer]')
  }
  const {point,yaw}=state.pose
  if (!pair(point) || !Number.isFinite(yaw) || Math.abs(yaw)>180) throw Error('无效坐标或朝向')
  state.pose={point:point.map(round),yaw:round(yaw)}
  if (state.placed && !inside(state.polygon,state.pose.point)) throw Error('原点超出所选楼层，请重新调整')
  if (action==='confirm') {
    Object.assign(asset,state.pose)
    return {asset,decision:{status:'confirmed',key:state.key,preview:state.preview}}
  }
  const preview=composite(base,subject,state.pose)
  state.preview=hash(preview)
  state.poseHash=hash(JSON.stringify(state.pose))
  const payload=JSON.stringify({...state,base:image(base),subject:image(subject)}).replaceAll('<','\\u003c')
  const html=(await read('alignment.html')).toString()
  await write('output/alignment.png',preview)
  await write('output/alignment.html',html)
  await write('output/alignment-viewer.js',await read('alignment-viewer.js'))
  await write('output/alignment.css',await read('alignment.css'))
  await write('output/alignment-state.js',`window.OPENZGCA_ALIGNMENT=${payload};`)
  await write(draftFile,JSON.stringify(state,null,2))
  console.log(spaceId,'· 公开参考',state.refs.length,'个 ·',state.placed?'待确认':'楼层中心仅为占位',state.pose)
  console.log('本机俯视图 output/alignment.png · 拖动编辑 output/alignment.html · 未上传')
  return {decision:{status:'pending',key:state.key,preview:state.preview}}
}
