import { parentPort, workerData } from 'node:worker_threads'
import { loadSculta } from 'sculta-3d'
import { compileScene } from './sculta-source.js'
import { validateGLB } from './model.js'

const engine = await loadSculta()
try {
  const {glb,labels} = compileScene(engine, workerData.source)
  let archive
  if (workerData.simulation) {
    const {simulationFiles,simulationZip} = await import('./simulation.js')
    await validateGLB(new File([glb],'model.glb'))
    archive = simulationZip(await simulationFiles(glb,labels))
  }
  parentPort.postMessage({glb,archive}, archive ? [glb.buffer,archive.buffer] : [glb.buffer])
} catch (error) {
  parentPort.postMessage({error:error.message})
}
