import { NodeIO } from '@gltf-transform/core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cache = join(root,'.local','polyhaven')
const output = join(root,'public','desk-assets')
const manifest = [
  ['alarm_clock_01',['clock']],
  ['potted_plant_04',['cactus','succulent']],
  ['potted_plant_01',['plant']],
  ['standing_picture_frame_01',['frame']],
  ['binder_notebook',['journal']],
  ['gamepad',['console']],
  ['Camera_01',['camera']],
  ['tea_set_01',['tea']],
  ['stationery_supplies',['pencils']],
  ['book_encyclopedia_set_01',['books']],
]

async function fetchJson(url) {
  const response = await fetch(url,{headers:{'User-Agent':'OpenZGCA desk asset builder'}})
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  return response.json()
}
async function download(url,target,size) {
  try { if ((await readFile(target)).length === size) return }
  catch { /* Download a missing or incomplete cache entry. */ }
  const response = await fetch(url,{headers:{'User-Agent':'OpenZGCA desk asset builder'}})
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length !== size) throw new Error(`${target}: expected ${size} bytes, received ${bytes.length}`)
  await mkdir(dirname(target),{recursive:true})
  await writeFile(target,bytes)
}

await mkdir(output,{recursive:true})
const io = new NodeIO()
const credits = []
for (const [id,types] of manifest) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${id}`)
  const model = files.gltf?.['1k']?.gltf
  if (!model) throw new Error(`${id}: no 1k glTF`)
  const folder = join(cache,id)
  await download(model.url,join(folder,'standalone.gltf'),model.size)
  for (const [name,item] of Object.entries(model.include || {})) await download(item.url,join(folder,name),item.size)
  const document = await io.read(join(folder,'standalone.gltf'))
  const bytes = await io.writeBinary(document)
  await writeFile(join(output,`${id}.glb`),bytes)
  const info = await fetchJson(`https://api.polyhaven.com/info/${id}`)
  credits.push({id,types,file:`${id}.glb`,name:info.name,authors:info.authors,license:'CC0',source:`https://polyhaven.com/a/${id}`,bytes:bytes.length})
  console.log(id,types.join('/'),bytes.length)
}
await writeFile(join(output,'sources.json'),JSON.stringify({
  provider:'Poly Haven',
  license:'CC0 1.0 Universal',
  licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/',
  assets:credits,
},null,2)+'\n')
