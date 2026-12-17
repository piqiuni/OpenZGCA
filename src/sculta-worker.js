import { loadSculta } from 'sculta-3d/edge'
import wasm from 'sculta-3d/sculta.wasm?url'
import { compileScene } from '../server/sculta-source.js'
import { validateGLB } from '../server/model.js'

let engine
self.onmessage = async ({data:{source,revision,simulation}})=>{
  try {
    engine ??= loadSculta(await fetch(wasm))
    const {glb,labels} = compileScene(await engine,source)
    const stats = await validateGLB(new File([glb],'model.glb'))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',glb))
    const hash = Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')
    if (simulation) {
      const {simulationFiles,simulationZip} = await import('../server/simulation.js')
      const archive = simulationZip(await simulationFiles(glb,labels))
      self.postMessage({revision,archive,hash},[archive.buffer])
      return
    }
    self.postMessage({revision,glb,stats,hash},[glb.buffer])
  } catch (error) {
    engine = null
    self.postMessage({revision,simulation,error:error.message})
  }
}
