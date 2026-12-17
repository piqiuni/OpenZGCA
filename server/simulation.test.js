import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSculta } from 'sculta-3d'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { compileScene, parseProgram } from './sculta-source.js'
import { compileFile } from './sculta.js'
import { simulationFiles } from './simulation.js'
import { templates } from '../tools/sculta/templates.js'
import { validateGLB } from './model.js'

test('offline and isolated server builds agree on geometry, semantics and USD collision schemas', async ()=>{
  const engine = await loadSculta()
  for (const source of Object.values(templates)) {
    const {glb,labels} = compileScene(engine,source)
    const files = await simulationFiles(glb,labels)
    const {model,archive} = await compileFile(new File([source],'model.sculta'),true)
    assert.deepEqual(new Uint8Array(await model.arrayBuffer()),glb)
    assert.deepEqual(unzipSync(archive),files)
    const {draws} = await validateGLB(model)
    const scene = new TextDecoder().decode(files['scene.usda'])
    assert.equal(scene.match(/def Mesh /g).length,draws)
    assert.match(scene,/metersPerUnit = 1/)
    assert.match(scene,/upAxis = "Z"/)
    assert.doesNotMatch(scene,/prepend apiSchemas = \[\]/)
    const physics = JSON.parse(new TextDecoder().decode(files['physics.json']))
    assert.equal(physics.parts.length,labels.size)
    assert.equal(scene.match(/PhysicsCollisionAPI/g).length,physics.parts.filter(p=>p.body!=='visual').length)
  }
})

test('agent source supports dimension parameters, window openings, UVs, glass and a movable prop',async ()=>{
  const engine = await loadSculta()
  const source = `height = 3.2
wall = box(8,0.26,height,at=(0,0,1.6)) | cut(box(1.5,0.5,1.35),at=[(-2.5,0,1.8),(0,0,1.8),(2.5,0,1.8)]) | unwrap()
glass = box(1.5,0.02,1.35,at=(0,0,1.8)) | mat("window",roughness=0.17,transmission=0.7,ior=1.48) # sim window visual
item = box(0.4,0.2,0.2,at=(0,1,0.3)) | pivot("center") # sim crate dynamic 2.5`
  const {glb,labels} = compileScene(engine,source)
  const files = await simulationFiles(glb,labels)
  const usd = new TextDecoder().decode(files['scene.usda'])
  assert.match(usd,/primvars:st/)
  assert.match(usd,/inputs:ior = 1\.48/)
  assert.match(usd,/physics:mass = 2\.5/)
  assert.match(usd,/physics:approximation = "convexHull"/)
  assert.equal(labels.get('glass').body,'visual')
})

test('rejects unbounded operations, external assets and malformed simulation metadata',()=>{
  for (const expr of ['load("part.glb")','box(1,2,3) | cut(load("part.glb"))','box(1,2,3) | array(100,(1,0,0))',
    'box(1,2,3) | array(2,(1,0,0)) | array(3,(1,0,0))','box(1,2,3) | move(rand(1),0,0)',
    'box(1,2,3) # sim wall dynamic -1','box(1,2,3) # sim wall static 5','box(1,2,3) # sim bad"name visual',
    'box(1,2,3) | group("../../bad")','box(1,2,3) | bevel(all,0.1,10)',
    'box(0.0001,1,2)','cyl(0.3,-1)','box(1,1,1,at=(0,0,0])',
    'sphere(1) | mat("test",color=(1,1,2))','box(1,1,1) | mat("test",metallic=-1)',
    'box(1,2,3) # sim door dynamic 12 hinge Z 0 90','box(1,2,3) # sim floor static friction 0.2 0.4',
    'box(1,2,3) | pivot("base") # sim door dynamic 4 hinge X -80 -10']) {
    assert.throws(()=>parseProgram(`part = ${expr}`),/第 1 行/)
  }
})

test('a drawer gets a prismatic joint in metres, a pivot and an explicit mass', async ()=>{
  const source = 'drawer = box(0.5,0.55,0.18,at=(0,0,0.6)) | pivot("center") # sim drawer dynamic 3 slide Y -0.4 0'
  const {glb,labels} = compileScene(await loadSculta(),source)
  const files = await simulationFiles(glb,labels)
  const scene = new TextDecoder().decode(files['scene.usda'])
  assert.match(scene,/def PhysicsPrismaticJoint/)
  assert.match(scene,/physics:lowerLimit = -0.4/)
  assert.match(scene,/physics:axis = "Y"/)
  assert.match(scene,/physics:localPos0 = \(0, -?[\d.e-]+, 0\.6/)
})
