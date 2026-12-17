// Run the trusted exterior generators only. Painted signs need no texture in STL.
import { batches } from '../src/maps/zgca/model/src/geometry.js'
import { c5 } from '../src/maps/zgca/model/src/buildings.js'
import { north } from '../src/maps/zgca/model/src/north.js'
import { courtWings } from '../src/maps/zgca/model/src/courtWings.js'
import { dzone } from '../src/maps/zgca/model/src/dzone.js'
import { surround } from '../src/maps/zgca/model/src/surround.js'

const paint = new Proxy({}, { get: () => () => paint })
globalThis.document = { createElement: () => ({ getContext: () => paint }) }
c5()
north()
courtWings()
dzone()
surround()

const surfaces = {}
for (const { part, k, p, i } of batches.values()) {
  const id = part === 'North · Joy City' ? 'mall' :
    /^(C[1235789]|D[1-9])(?:$| · (?:Apartments|court)$|-1$)/.exec(part)?.[1]?.toLowerCase()
  if (!id || !['solid', 'roof', 'glass', 'far', 'pave'].includes(k)) continue
  const faces = surfaces[id] ??= []
  for (let j = 0; j < i.length; j += 3) {
    const a = i[j]*3, b = i[j+1]*3, c = i[j+2]*3
    const h = p[a+1]
    if (h < 3 || h > 100 || h !== p[b+1] || h !== p[c+1]) continue
    // Keep substantial upward-facing roof, slab and mechanical plant surfaces.
    const area2 = (p[b+2]-p[a+2])*(p[c]-p[a]) - (p[b]-p[a])*(p[c+2]-p[a+2])
    if (area2 > .5) faces.push([h, p[a], -p[a+2], p[b], -p[b+2], p[c], -p[c+2]])
  }
}
console.log(JSON.stringify(surfaces))
