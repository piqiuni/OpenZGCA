import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { redactMediaFile } from './media.js'
import { renameWithRetry } from './storage-layout.js'

const types = new Map(Object.entries({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
  '.mp4':'video/webm','.mov':'video/webm','.webm':'video/webm'}))
const fail = (status,message)=>{ throw Object.assign(Error(message),{status}) }

export function exampleMedia(root,logger) {
  const dir = join(root,'example-media')
  const index = join(dir,'index.json')
  async function load() {
    try { return JSON.parse(await readFile(index,'utf8')) }
    catch (e) { if (e.code==='ENOENT') return {}; throw e }
  }
  // The gallery has separate copies; publication never changes access to task or report attachments.
  return {
    async list(reviewer,eligible) {
      const entries = Object.entries(await load()).filter(([id,row])=>eligible.has(id) && (reviewer || row.published))
      return Object.fromEntries(entries)
    },
    async update(id,action,form,staged = null) {
      const data = await load()
      const row = data[id]
      const pending = []
      await mkdir(dir,{recursive:true})
      try {
        if (action==='draft') {
          const files = form.getAll('files')
          if (!files.length || files.length>8) fail(400,'请选择 1 至 8 项素材')
          if (row?.published) fail(409,'先撤下当前拼图再替换')
          const items = []
          for (const file of files) {
            const type = file instanceof File && types.get(extname(file.name).toLowerCase())
            if (!type || !file.size) fail(400,'仅支持 JPG、PNG、WebP、MP4、MOV、WebM')
            const key = randomUUID(), path = join(dir,key)
            pending.push(path)
            const prepared = staged?.get(file)
            let info
            if (prepared) {
              await renameWithRetry(prepared.path,path)
              info = prepared.redaction
            } else {
              await writeFile(path,new Uint8Array(await file.arrayBuffer()),{flag:'wx'})
              info = await redactMediaFile(path,file.name,type,logger,true)
            }
            if (!info?.redacted || !(type.startsWith('image/') ? info.exifStripped : info.audioStripped)) fail(400,'人脸检查或转码失败，请更换素材')
            items.push({key,type,size:info.size})
          }
          data[id] = {published:false,items}
        } else {
          if (!row || row.items[0].key!==form.get('revision')) fail(409,'拼图已变化，请刷新后复核')
          if (action==='publish' && form.get('confirmed')!=='1') fail(400,'请先确认授权与人脸检查')
          if (action==='delete') delete data[id]
          else row.published = action==='publish'
        }
        const temp = join(dir,`${randomUUID()}.tmp`)
        pending.push(temp)
        await writeFile(temp,JSON.stringify(data))
        await renameWithRetry(temp,index)
      } catch (e) {
        await Promise.allSettled(pending.map(path=>rm(path,{force:true})))
        throw e
      }
      if (row && row!==data[id]) await Promise.allSettled(row.items.map(item=>rm(join(dir,item.key),{force:true})))
      return data[id] || null
    },
    async stream(id,key,reviewer,req,res) {
      const row = (await load())[id]
      const item = row?.items.find(i=>i.key===key)
      if (!item || !(reviewer || row.published)) fail(404,'示例素材不存在')
      const {type} = item
      const path = join(dir,key)
      let meta
      try { meta = await stat(path) }
      catch (error) { if (['ENOENT','ENOTDIR'].includes(error.code)) fail(404,'示例素材不存在'); throw error }
      if (!meta.isFile()) fail(404,'示例素材不存在')
      const size = meta.size
      res.setHeader('X-Content-Type-Options','nosniff')
      res.setHeader('Content-Type',type)
      res.setHeader('Accept-Ranges','bytes')
      if (!size) {
        if (req.headers.range) return res.writeHead(416,{'Content-Range':'bytes */0'}).end()
        res.setHeader('Content-Length','0')
        return res.end()
      }
      let start=0,end=size-1
      if (req.headers.range) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
        if (match) {
          start=Number(match[1])
          if (match[2]) end=Math.min(end,Number(match[2]))
        }
        if (!match || start>end) return res.writeHead(416,{'Content-Range':`bytes */${size}`}).end()
        res.statusCode=206
        res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`)
      }
      res.setHeader('Content-Length',end-start+1)
      if (req.method === 'HEAD') return res.end()
      await pipeline(createReadStream(path,{start,end}),res)
    },
  }
}
