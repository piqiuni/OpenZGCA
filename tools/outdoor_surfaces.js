// Project the same site geometry as the viewer. Ignore texture painting and interior batches.
import { marks } from '../src/maps/zgca/model/src/marks.js'
import { batches } from '../src/maps/zgca/model/src/geometry.js'
import { campus } from '../src/maps/zgca/model/src/site.js'
import { district } from '../src/maps/zgca/model/src/context.js'

const paint = new Proxy({}, {get: () => () => paint})
globalThis.document = {createElement: () => ({getContext: () => paint})}
marks.plaque = marks.academy = {height:1,width:1}
campus()
district()
const layers = {pave:[], lawn:[], road:[], roof:[], walk:[], line:[]}
for (const {part,k,p,i} of batches.values()) {
  if (['Edges','Outer tree belt','West · distant meadows'].includes(part)) continue
  const bridge = /high line|skywalk/i.test(part)
  const category = bridge && ['planks','rubber','solid','pave'].includes(k) ? 'walk' : k
  if (!Object.hasOwn(layers,category)) continue
  for (let j=0;j<i.length;j+=3) {
    const a=i[j]*3, b=i[j+1]*3, c=i[j+2]*3
    const area=(p[b+2]-p[a+2])*(p[c]-p[a])-(p[b]-p[a])*(p[c+2]-p[a+2])
    if (area < .12 || (bridge && p[a+1] < 1) || (k==='lawn' && p[a+1]<0)) continue
    layers[category].push([p[a],p[a+2],p[b],p[b+2],p[c],p[c+2]])
  }
}
console.log(JSON.stringify(layers))
