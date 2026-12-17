import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validDesign } from '../src/desk-config.js'

function fail(status,message) {
  throw Object.assign(new Error(message),{status})
}

export async function deskDesigns(root,user,body) {
  if (!user.account || !user.id) fail(401,'请先登录共建账号')
  const dir = join(root,'desk-designs')
  const file = join(dir,createHash('sha256').update(user.id).digest('hex')+'.json')
  let designs = []
  try { designs = JSON.parse(await readFile(file,'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  if (!body) return {designs,login:user.login}
  if (body.login!==user.login) fail(409,'登录账号已更换，请刷新后重试')
  const {id,revision,design,action} = body
  const index = designs.findIndex(row=>row.id===id)
  if (id!==undefined && index<0) fail(404,'工位方案不存在')
  if (index>=0 && designs[index].revision!==revision) fail(409,'方案已被修改，请重新打开或另存为新方案')
  let saved
  if (action==='delete' && index>=0) designs.splice(index,1)
  else if (action==='save') {
    const name = typeof body.name==='string' ? body.name.trim() : ''
    if (!name || name.length>40 || /[\x00-\x1f]/.test(name)) fail(400,'请输入 1 至 40 字的方案名称')
    if (!validDesign(design)) fail(400,'工位配置无效')
    if (index<0 && designs.length>=30) fail(409,'最多保存 30 套方案，请先删除不需要的方案')
    if (index>=0) designs.splice(index,1)
    saved = {id:id??randomUUID(),revision:index>=0 ? revision+1 : 1,name,design,updatedAt:new Date().toISOString()}
    designs.unshift(saved)
  } else fail(400,'无效的工位操作')
  await mkdir(dir,{recursive:true,mode:0o700})
  const temp = join(dir,`${randomUUID()}.tmp`)
  try {
    await writeFile(temp,JSON.stringify(designs),{mode:0o600,flag:'wx'})
    await rename(temp,file)
  } finally { await rm(temp,{force:true}) }
  return {saved,designs,login:user.login}
}
