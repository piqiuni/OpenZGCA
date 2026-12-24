import test from 'node:test'
import assert from 'node:assert/strict'
import { campus } from '../src/maps/zgca/model/src/site.js'
import { district } from '../src/maps/zgca/model/src/context.js'
import { marks } from '../src/maps/zgca/model/src/marks.js'
import { promenade } from '../src/maps/zgca/model/src/highline.js'
import { ground,hit } from '../src/maps/zgca/model/src/walking.js'
import { deck,stops,mallSpans } from '../src/maps/zgca/model/src/sky-plan.js'
import { seedSpaces } from '../server/space-seed.js'

test('bridge paths stay on deck to the exterior thresholds',()=>{
  const paint=new Proxy({}, {get:()=>()=>paint})
  globalThis.document={createElement:()=>({getContext:()=>paint})}
  marks.plaque=marks.academy={height:1,width:1}
  campus()
  district()
  const trunks=promenade.filter(l=>l.track)
  assert.equal(trunks.length,1)
  assert.deepEqual(trunks[0].pts.at(-1),mallSpans[0].points[0])
  for(const stop of stops){
    const [x,z]=stop.center
    const mall=stop.id==='sky-mall'
    const line=mall?null:promenade.find(l=>l.pts.at(-1)===stop.center)
    if(!mall){
      assert.ok(line,stop.id)
      const polygon=seedSpaces.find(s=>s.id===stop.id.slice(4)).polygon
      assert.ok(polygon.some(([a,b],i)=>{
        const [u,v]=polygon.at(i-1),dx=u-a,dz=v-b
        const f=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)))
        return Math.hypot(a+f*dx-x,b+f*dz-z)<.01
      }),stop.id)
    }
    assert.ok(Math.abs(ground(x,z,deck)-stop.elevation)<.04,stop.id)
  }
  for(const line of promenade){
    let prev=deck
    for(let i=1;i<line.rows.length;i++){
      const a=line.rows[i-1],b=line.rows[i]
      for(let t=0;t<1;t+=.05){
        const [x,z]=a.p.map((v,k)=>v+(b.p[k]-v)*t)
        const y=ground(x,z,prev)
        assert.ok(Math.abs(y-prev)<.1,`step at ${x},${z}`)
        if(line.track||line.len-a.s-t*(b.s-a.s)>1.3)assert.ok(!hit(x,z,y+1.69),`blocked at ${x},${z}`)
        prev=y
      }
    }
  }
})
