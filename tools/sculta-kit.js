import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { zipSync } from 'three/addons/libs/fflate.module.js'
import { build } from 'esbuild'
import { templates } from './sculta/templates.js'

export async function bundleSimulation(root) {
  const result = await build({entryPoints:[join(root,'server/simulation.js')],bundle:true,
    write:false,format:'esm',platform:'node',target:'node24'})
  return result.outputFiles[0].contents
}

async function assets(root) {
  const read = path=>readFile(join(root,path))
  const text = async path=>Buffer.from((await read(path)).toString().replaceAll('\r\n','\n'))
  const pkg = 'node_modules/sculta-3d/'
  const {version} = JSON.parse(await read(pkg+'package.json'))
  const license = `Sculta ${version} by wrong-nebula, GPL-3.0-or-later
Source, build instructions and lock file: https://github.com/wrong-nebula/sculta/tree/v${version}
Source archive: https://github.com/wrong-nebula/sculta/archive/refs/tags/v${version}.tar.gz
Unmodified npm SDK and WASM. The OpenZGCA Sculta kit includes its editable JS sources.

${await read(pkg+'LICENSE')}`
  const guide = `${await text('tools/sculta/guide.txt')}\n${await text('docs/merging.md')}`
  const shared = {
    'LICENSE.txt':Buffer.from(license),
    'licenses/gltf-transform.txt':await read('node_modules/@gltf-transform/core/LICENSE.md'),
    'licenses/property-graph.txt':await read('node_modules/property-graph/LICENSE'),
    'licenses/three.txt':await read('node_modules/three/LICENSE'),
    'contribute.mjs':await text('tools/sculta/contribute.mjs'),
    'simulation.mjs':await bundleSimulation(root),
    'sculta-source.mjs':await text('server/sculta-source.js'),
    'model.mjs':await text('server/model.js'),
    'edge.mjs':await read(pkg+'lib/edge.mjs'),
    'sculta.wasm':await read(pkg+'wasm/sculta.wasm'),
  }
  const output = new Map([['licenses/sculta.txt',license]])
  const basic = await text('tools/sculta/work.sculta')
  for (const [name,source] of Object.entries({'sculta-v1':basic,'asset-v1':basic,...templates})) {
    const meta = name==='c3-dorm-v1' ? {kind:'宿舍',spaceId:'c3'} : name.startsWith('desk-') ? {kind:'工位'} : null
    const instructions = guide.replaceAll('sculta-v1.zip',`${name}.zip`)
    const zip = zipSync({...shared,
      'README.txt':Buffer.from(instructions.split('## 本地制作')[1]),
      'work.sculta':Buffer.from(source),
      ...(meta && {'asset.json':Buffer.from(JSON.stringify(meta,null,2))}),
    },{mtime:new Date(2026,0,1)})
    const sha256 = createHash('sha256').update(zip).digest('hex')
    const base = `templates/${name}`
    output.set(`${base}.zip`,zip)
    if (!name.startsWith('desk-')) output.set(`${base}.txt`,instructions.replace('__SHA256__',sha256))
    if (['c3-dorm-v1','asset-v1'].includes(name)) output.set(`${base}.json`,
      JSON.stringify({id:name,engine:`sculta-3d@${version}`,url:`/${base}.zip`,sha256,bytes:zip.length}))
  }
  return output
}

export function scultaKit() {
  let root, files
  return {
    name:'openzgca-sculta-kit',
    configResolved(config) { root = config.root },
    configureServer(server) {
      server.middlewares.use(async (req,res,next)=>{
        const path = req.url.split('?')[0].slice(1)
        if (!path.startsWith('templates/') && path!=='licenses/sculta.txt') return next()
        try {
          files ??= assets(root)
          const file = (await files).get(path)
          if (!file) return next()
          res.setHeader('Content-Type',path.endsWith('.zip')?'application/zip':path.endsWith('.json')?'application/json':'text/plain; charset=utf-8')
          res.end(file)
        } catch (error) { next(error) }
      })
    },
    async generateBundle() {
      for (const [fileName,source] of await assets(root)) this.emitFile({type:'asset',fileName,source})
    },
  }
}
