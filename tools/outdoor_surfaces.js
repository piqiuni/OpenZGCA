// Project the same site geometry as the viewer. Ignore texture painting and interior batches.
import { marks } from '../src/maps/zgca/model/src/marks.js'
import { batches, footprints } from '../src/maps/zgca/model/src/geometry.js'
import { avenues } from '../src/maps/zgca/model/src/streetGrid.js'
import { canalAxis,regionFeatures } from '../src/maps/zgca/model/src/region-plan.js'
import { routes } from '../src/maps/zgca/model/src/sky-plan.js'
import { basement } from '../src/maps/zgca/model/src/courtPlan.js'
import { northVoid } from '../src/maps/zgca/model/src/lowerNorth.js'
import { joyVoid } from '../src/maps/zgca/model/src/joyPlan.js'
import { dVoids } from '../src/maps/zgca/model/src/dPlan.js'
import { campus } from '../src/maps/zgca/model/src/site.js'
import { district } from '../src/maps/zgca/model/src/context.js'

const paint = new Proxy({}, {get: () => () => paint})
globalThis.document = {createElement: () => ({getContext: () => paint})}
marks.plaque = marks.academy = {height:1,width:1}
campus()
district(process.argv.includes('--raw'))
const layers = {bank:[], water:[], vegetation:[], soil:[], hard:[], pave:[], lawn:[], road:[], roof:[], walk:[], line:[]}
const audit=process.argv.includes('--audit'), roads={}
for (const {part,k,p,i} of batches.values()) {
  if (['Edges','Outer tree belt','West · distant meadows'].includes(part)) continue
  const bridge = /high line|skywalk/i.test(part)
  const category = part.startsWith('Region · ') && k==='solid' ? part.slice(9) : bridge && ['planks','rubber','solid','pave'].includes(k) ? 'walk' : k
  if(audit && category!=='road')continue
  if (!Object.hasOwn(layers,category)) continue
  for (let j=0;j<i.length;j+=3) {
    const a=i[j]*3, b=i[j+1]*3, c=i[j+2]*3
    const area=(p[b+2]-p[a+2])*(p[c]-p[a])-(p[b]-p[a])*(p[c+2]-p[a+2])
    if (area <= (audit?0:.12) || (bridge && p[a+1] < 1) || (k==='lawn' && p[a+1]<0)) continue
    const target=audit?(roads[part]??=[]):layers[category]
    const coords=[p[a],p[a+2],p[b],p[b+2],p[c],p[c+2]]
    if(process.argv.includes('--levels'))coords.push(p[a+1])
    target.push(coords)
  }
}
console.log(JSON.stringify(audit?{roads,canalAxis,waters:regionFeatures.filter(f=>f.water).map(f=>f.polygon),voids:[basement,northVoid,joyVoid,...dVoids],footprints,routes,avenues:avenues.map(({route,width})=>({route,width}))}:layers))
