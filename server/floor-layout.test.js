import test from 'node:test'
import assert from 'node:assert/strict'
import {registerPairs,withinFloor,snapOffset} from '../src/floor-layout.js'
import {updateLayout} from './assets.js'

test('two and three anchors recover the same rigid pose, including Three.js yaw',()=>{
  const pairs=[[[0,0],[7,5]],[[2,0],[7,3]],[[1,1],[8,4]]]
  for (const count of [2,3]) {
    const {pose,error}=registerPairs(pairs.slice(0,count),{x:1,z:2,y:1,yaw:110,scale:2})
    assert.deepEqual(pose,{x:9,z:4,y:1,yaw:-160,scale:2})
    assert.ok(error<1e-8)
  }
  assert.throws(()=>registerPairs([pairs[0],pairs[0]],{}))
  assert.ok(registerPairs([...pairs.slice(0,2),[[1,1],[8,5]]],{x:0,z:0,yaw:0}).error>.1)
})

test('edge snapping permits contact but rejects bridging an indentation in the floor',()=>{
  const floor=[[0,0],[8,0],[8,8],[5,8],[5,3],[4,3],[4,8],[0,8]]
  assert.equal(withinFloor(floor,[2,2],[[0,0],[4,0],[4,8],[0,8]]),true)
  assert.equal(withinFloor(floor,[2,2],[[1,1],[7,1],[7,7],[1,7]]),false)
  assert.deepEqual(snapOffset([[.125,1]],[floor],.2),[-.125,0])
  assert.equal(snapOffset([[1,1]],[floor],.2),undefined)
})

test('multiple fragments update together, with a common restore point and no partial writes',()=>{
  const floor={id:'x',kind:'floor',edition:1,polygon:[[0,0],[10,0],[10,10],[0,10]]}
  const tasks=['a','b'].map(id=>({id,spaceId:'x',status:'done',modelUrl:id,scope:'interior',asset:{revision:1},
    floorPlacement:{point:[1,1],polygon:[[1,1],[2,1],[2,2]],yaw:0}}))
  const body={edition:1,models:tasks.map(({id},i)=>({id,revision:1,version:null,modelUrl:id,
    point:[i?10:3,4],yaw:0,scale:1,height:0}))}
  assert.throws(()=>updateLayout(tasks,floor,body,'first'),{status:400})
  assert.deepEqual(tasks[0].floorPlacement.point,[1,1])
  body.models[1].point=[7,7]
  updateLayout(tasks,floor,body,'first')
  assert.deepEqual(tasks.map(t=>t.floorPlacement.point),[[3,4],[7,7]])
  assert.ok(tasks.every(t=>t.floorHistory[0].batch==='first'))
  assert.throws(()=>updateLayout(tasks,floor,body,'second'),{status:409})
})
