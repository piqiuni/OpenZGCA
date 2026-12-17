import { Worker } from 'node:worker_threads'
import { sourceLimit } from './sculta-source.js'

const invalid = message => Object.assign(Error(message), {status:400})
let active = 0

export async function compileFile(file, simulation = false) {
  if (!file.size || file.size > sourceLimit) throw invalid('请提交 64 KiB 以内的 Sculta 源文件')
  if (active >= 2) throw Object.assign(Error('建模服务繁忙，请稍后重试'), {status:429})
  active++
  let worker, timer
  try {
    worker = new Worker(new URL('./sculta-worker.js',import.meta.url), {
      workerData:{source:await file.text(),simulation}, execArgv:[],
      resourceLimits:{maxOldGenerationSizeMb:simulation ? 192 : 64},
    })
    const bytes = await new Promise((resolve,reject)=>{
      timer = setTimeout(()=>reject(invalid('Sculta 生成超时，请减少部件')), 8000)
      worker.once('error',reject)
      worker.once('exit',()=>reject(Error('Sculta worker stopped')))
      worker.once('message',data=> data.error ? reject(invalid(data.error)) : resolve(data))
    })
    return {model:new File([bytes.glb], 'model.glb', {type:'model/gltf-binary'}),archive:bytes.archive}
  } finally {
    clearTimeout(timer)
    await worker?.terminate()
    active--
  }
}
