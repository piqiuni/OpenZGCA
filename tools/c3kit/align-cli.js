import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { alignAsset, verifyAlignment } from './alignment.js'

const [origin, mode, ...args] = process.argv.slice(2)
const hash = data => createHash('sha256').update(data).digest('hex')
const read = name => readFile(name)
const write = (name,data) => writeFile(name,data,{mode:0o600})
async function optional(name) {
  try { return JSON.parse(await read(name)) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}
const review = await optional('output/review.json')
const glb = await read('output/model.glb')
const model = hash(glb)
if (model !== review.files['model.glb']) throw Error('模型已变化，请重新 prepare')
const options = {origin,args,glb,model,asset:review.asset,reviewed:review.alignment,read,write,optional,hash}
if (mode === 'verify') await verifyAlignment(options)
else {
  const result = await alignAsset(options)
  await write('output/alignment-result.json', JSON.stringify(result))
}
