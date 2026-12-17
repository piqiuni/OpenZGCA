import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { loadSculta } from './edge.mjs'
import { compileScene } from './sculta-source.mjs'
import { validateGLB } from './model.mjs'
import { simulationFiles } from './simulation.mjs'

const origin = 'https://openzgca.resha.top'
const hash = data=>createHash('sha256').update(data).digest('hex')
const path = name=>new URL(name,import.meta.url)
const read = name=>readFile(path(name))
const write = (name,data,flag='w')=>writeFile(path(name),data,{flag,mode:0o600})

async function optional(name) {
  try { return JSON.parse((await read(name)).toString().replace(/^\uFEFF/,'')) }
  catch (error) { if (error.code!=='ENOENT') throw error }
}

async function inputs() {
  const source = await read('work.sculta')
  const meta = await optional('asset.json'), claim = await optional('claim.json')
  if (meta !== undefined && (!['工位','宿舍','房间','家具','走廊','建筑','设施','其他'].includes(meta?.kind) ||
      Object.keys(meta).some(k=>!['kind','reference','spaceId','note','point','yaw'].includes(k)))) throw Error('请核对 asset.json')
  if (claim !== undefined && (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(claim?.id) ||
      Object.keys(claim).length!==1)) throw Error('请核对 claim.json')
  return {source,asset:JSON.stringify(meta),claimId:claim?.id}
}

function review({source,asset,claimId},glb,png) {
  const fingerprints = {source:hash(source),asset,claimId,model:hash(glb),preview:hash(png)}
  return {...fingerprints,version:hash(JSON.stringify(fingerprints)).slice(0,12)}
}

async function prepare() {
  const input = await inputs()
  const engine = await loadSculta(await read('sculta.wasm'))
  const {glb,png,labels} = compileScene(engine,input.source.toString(),true)
  const stats = await validateGLB(new File([glb],'model.glb'))
  const scene = await simulationFiles(glb,labels)
  const record = review(input,glb,png)
  await mkdir(path('output/'),{recursive:true})
  await write('output/model.glb',glb)
  await write('output/preview.png',png)
  for (const [name,data] of Object.entries(scene)) await write(`output/${name}`,data)
  console.log('OpenUSD · output/scene.usda · physics.json · semantics.json')
  await write('output/review.json',JSON.stringify(record,null,2))
  console.log(`本机预览 output/preview.png · ${stats.triangles} 个三角面 · ${input.asset?'室内版本 '+record.version:'未填写资产信息，仅作预览'}`)
}

async function upload(version, statusOnly) {
  if (!/^[a-f0-9]{12}$/.test(version)) throw Error('需要本次版本码')
  const pending = `output/pending-${version}.json`, receipt = `output/receipt-${version}.json`
  let state = await optional(pending), input, record
  if (!statusOnly) {
    if (await optional(receipt)) throw Error('此版本已有回执')
    input = await inputs()
    record = review(input,await read('output/model.glb'),await read('output/preview.png'))
    if (!input.asset || record.version!==version || (await optional('output/review.json'))?.version!==version) {
      throw Error('请核对室内资产信息、模型和预览，重新生成并确认版本')
    }
    if (!state) {
      state = {key:randomBytes(32).toString('hex'),claimId:input.claimId}
      await write(pending,JSON.stringify(state),'wx')
    }
  }
  if (!/^[a-f0-9]{64}$/.test(state?.key)) throw Error('缺少本机上传记录')
  const {key} = state
  const options = {redirect:'error',signal:AbortSignal.timeout(30000)}
  const me = await fetch(origin+'/api/me',options)
  const cookie = me.headers.getSetCookie().find(v=>v.startsWith('__Host-openzgca-guest='))?.split(';')[0]
  if (!cookie || !(await me.json()).guest) throw Error('访客服务不可用')
  async function post(route,body,headers) {
    const response = await fetch(origin+'/api/'+route,{...options,method:'POST',body,headers:{origin,cookie,...headers}})
    const data = await response.json()
    if (!response.ok) throw Error(data.error || '投稿失败，请先查询状态')
    return data
  }
  let result = await post('submission-status',JSON.stringify({key,version}),{'Content-Type':'application/json'})
  if (!result.id && !statusOnly) {
    const boundary = hash('upload:'+key).slice(0,48)
    const fields = {version,privacyConfirmed:'1',asset:input.asset,modelSha256:record.model}
    const parts = Object.entries(fields).map(([k,v])=>`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    const body = Buffer.concat([Buffer.from(parts.join('')+`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="model.sculta"\r\nContent-Type: text/plain\r\n\r\n`),
      input.source,Buffer.from(`\r\n--${boundary}--\r\n`)])
    if (body.length>2*1024**2) throw Error('请缩减资产信息')
    result = await post('asset-submissions',body,{'Content-Type':'application/octet-stream','X-Upload-Key':key,
      'X-Upload-Version':version,'X-Upload-Size':String(body.length),'X-Upload-Offset':'0','X-Upload-Sha256':hash(body)})
  }
  if (!result.id) return console.log('未查到完成的投稿')
  if (result.bound) return console.log('回执已绑定',result.id)
  if (!result.assetId || result.version!==version || result.binding!==hash('bind:'+key)) throw Error('回执校验失败')
  await write(receipt,JSON.stringify({...result,claimId:state.claimId},null,2))
  console.log(`投稿已接收 · ${result.assetId} · ${receipt}`)
}

const [, , action, version] = process.argv
if (action==='prepare') await prepare()
else if (action==='upload' || action==='status') await upload(version,action==='status')
else throw Error('node contribute.mjs prepare | upload <版本码> | status <版本码>')
