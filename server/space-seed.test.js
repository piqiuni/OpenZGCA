import assert from 'node:assert/strict'
import test from 'node:test'
import { seedSpaces } from './space-seed.js'

const spaces = new Map(seedSpaces.map(space => [space.id, space]))
const children = id => seedSpaces.filter(space => space.parentId === id)

function inside([x,z], polygon) {
  let hits = 0
  for (const [i,[u,v]] of polygon.entries()) {
    const [a,b] = polygon.at(i-1)
    if ((v > z) !== (b > z) && x < u + (a-u)*(z-v)/(b-v)) hits++
  }
  return hits % 2 === 1
}

function area(polygon) {
  return polygon.reduce((sum,[x,z],i) => {
    const [u,v] = polygon.at(i-1)
    return sum + (u*z - v*x)/2
  }, 0)
}

test('seed has unique stable IDs, valid parent order and private interiors', () => {
  const seen = new Set(), names = new Set()
  for (const space of seedSpaces) {
    const { id,parentId,name,kind,source,indoor } = space
    assert.match(id, /^[a-z0-9-]+$/)
    assert(!seen.has(id), id)
    assert(!names.has(`${parentId}:${name}`), id)
    if (kind === 'zone') assert.equal(parentId,null)
    else assert(seen.has(parentId), id)
    assert(['reference','template','unknown'].includes(source), id)
    assert.equal(indoor, kind === 'room' || kind === 'floor', id)
    seen.add(id)
    names.add(`${parentId}:${name}`)
  }
  const unknown = spaces.get('palace-north')
  assert.equal(unknown.source, 'unknown')
  assert.match(unknown.name, /待核验/)
  assert(inside(unknown.center,unknown.polygon))
  for(const node of children('zone-nearby').filter(s=>s.source==='unknown')){
    assert(inside(node.center,node.polygon),node.id)
    assert(area(node.polygon)>0,node.id)
  }
  assert.equal(children('skyway').length,9)
  assert.equal(spaces.get('sky-d5').elevation,8.6)
  assert(!spaces.has('c6'))
})

test('reference geometry is in campus metres, with label points inside the outlines', () => {
  for (const { id,kind,source,polygon,center } of seedSpaces) {
    if (kind === 'zone' || source === 'unknown') continue
    for (const p of [center,...(polygon || [])]) {
      assert.equal(p.length, 2, id)
      assert(p.every(n => Number.isFinite(n) && Math.abs(n) < 560), id)
    }
    if (!polygon) continue
    assert.equal(new Set(polygon.map(String)).size, polygon.length, id)
    assert(area(polygon) > 0, id)
    assert(inside(center, polygon), id)
  }
  for (const id of ['c1','c2','c3','c5','c7','c8','c9','d1','d2','d3','d4','d5','d6','d7','d8','d9','mall','mall-west','mall-huawei']) {
    const building = spaces.get(id)
    assert.equal(building.kind, 'building', id)
    assert.equal(building.parentId, id.startsWith('mall') ? 'zone-nearby' : `zone-${id[0]}`, id)
    assert(building.polygon.length >= 4, id)
  }
  assert.equal(spaces.get('tea').polygon, undefined)
  assert.deepEqual(spaces.get('c2').polygon[0], [133.043,-140.895])
  assert.deepEqual(spaces.get('d5').center, [-311.98312,-99.70223])
  assert.deepEqual(spaces.get('d3').polygon[0], [-294.23,-212.90516])
  assert(Math.abs(area(spaces.get('c9').polygon) - (60*34 + 9.46*24.4)) < .001)
})

test('C2 follows the lobby and five repeated apartment levels, without door numbers', () => {
  const floors = children('c2')
  assert.deepEqual(floors.map(f => f.elevation), [.082,4.6,8.26,11.92,15.58,19.24])
  for (const [i,floor] of floors.entries()) {
    assert.equal(floor.id, `c2-f${i+1}`)
    assert.equal(floor.kind, 'floor')
    assert.equal(floor.level, i+1)
    assert.equal(floor.source, 'template')
    assert.deepEqual(floor.polygon, spaces.get('c2').polygon)
    const rooms = children(floor.id)
    assert.equal(rooms.length, i === 0 ? 0 : 99)
    if (!i) continue
    for (const room of rooms) {
      assert.equal(room.kind, 'room')
      assert.equal(room.source, 'template')
      assert.equal(room.level, floor.level)
      assert.equal(room.elevation, floor.elevation)
      assert.match(room.name, /^匿名单元 0\d{2}$/)
      assert.equal(room.polygon.length, 4)
      assert(room.polygon.every(p => inside(p, floor.polygon)), room.id)
    }
    // Sum of the twelve corridor lengths multiplied by their respective depths.
    assert(Math.abs(rooms.reduce((sum,r) => sum + area(r.polygon), 0) - 1863.0113) < .001)
    assert.deepEqual(rooms[0].center, [92.96226,-121.6093])
    assert.deepEqual(rooms[55].center, [141.71422,-135.26954])
    assert.deepEqual(rooms[98].center, [161.4091,-96.24382])
    assert.deepEqual(rooms[0].polygon[1], rooms[1].polygon[0])
    assert(Math.abs(area(rooms[4].polygon) / area(rooms[0].polygon) - 1.4) < .0001)
  }
})
