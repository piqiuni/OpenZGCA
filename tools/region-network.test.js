import test from 'node:test'
import assert from 'node:assert/strict'
import ground from '../src/maps/zgca/model/src/registered-ground.json' with {type:'json'}
import {sketchPoint} from '../src/maps/zgca/model/src/region-plan.js'
import {avenues} from '../src/maps/zgca/model/src/streetGrid.js'

function contains(kind,[x,z]){
  for(const [name,,,v] of ground){
    if(name!==kind)continue
    for(let i=0;i<v.length;i+=6){
      const side=(a,b)=>(v[b]-v[a])*(z-v[a+1])-(v[b+1]-v[a+1])*(x-v[a])
      if(Math.max(side(i,i+2),side(i+2,i+4),side(i+4,i))<=1e-7)return true
    }
  }
  return false
}
test('annotated bank is dry and the canal and enclosed basin are wet',()=>{
  assert(!contains('water',sketchPoint([1898,485])))
  assert(contains('bank',sketchPoint([1898,485])))
  for(const p of [[1780,490],[1400,420],[1510,660],[714,250],[176,116]])assert(contains('water',sketchPoint(p)),String(p))
})
test('red road extensions and both repaired junctions are paved',()=>{
  for(const p of [[157,467],[240,636],[392,758],[508,969],[660,880],[830,822],[1154,469],[1842,481],[1868,329]])assert(contains('road',sketchPoint(p)),String(p))
  assert(!contains('road',sketchPoint([105,474])))
})
test('all internal street junctions have a continuous paved centreline',()=>{
  for(const {rows,id} of avenues)for(const {a,c,s,l} of rows){
    for(let d=1;d<l;d+=3){
      const p=[a[0]+d*c,a[1]+d*s]
      assert(contains('road',p),`avenue ${id}: ${p}`)
    }
  }
})
