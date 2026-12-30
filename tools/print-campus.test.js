import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, BufferAttribute } from 'three'
import { campusParts, meetingParts } from '../src/print-campus.worker.js'
import { campusSolid } from '../src/print-campus-solid.js'
import { createCampusModel } from '../src/print-campus.js'
import { printCatalog } from '../server/print-catalog.js'

const parts = campusParts()

function bounds(surfaces) {
  const box = new Box3()
  for (const m of surfaces) box.union(new Box3().setFromBufferAttribute(new BufferAttribute(m.position, 3)))
  return box
}

test('campus: panoramic data includes mapped region-ground, outer blocks, clean zone split, and skyway links', () => {
  for (const kind of ['road', 'lawn']) assert.ok(parts.some(p => p.id === 'region-ground' && p.kind === kind), kind)
  assert.ok(parts.some(p => p.id === 'outer' && p.kind === 'roof'))
  assert.ok(parts.some(p => p.id === 'outer' && p.kind === 'glass'))
  for (const id of ['zone-d', 'link-cd', 'zone-c', 'link-mall']) {
    assert.ok(parts.some(p => p.skyway && p.id === id && p.kind === 'rubber'), id)
  }
  // sky-mall entrance sign (solid; mall entrance has no glass portal) stays inside standalone mall.
  assert.ok(parts.some(p => p.skyway && p.id === 'mall' && p.kind === 'solid' &&
    p.position.some((v, i) => i % 3 === 0 && v > 315)))
  // C-zone skyway spurs/stairs stay inside C zone; zone-d does not leak east across x=-133.
  const dBounds = bounds(parts.filter(p => p.id === 'zone-d' || /^d\d+$/.test(p.id)))
  const cBounds = bounds(parts.filter(p => p.id === 'zone-c' || /^c\d+$/.test(p.id)))
  assert.ok(dBounds.max.x < -133, `zone-d leaked east: maxX=${dBounds.max.x}`)
  assert.ok(cBounds.min.x >= -126, `zone-c leaked west: minX=${cBounds.min.x}`)
  assert.ok(parts.some(p => p.skyway && p.id === 'zone-c' && p.kind === 'planks'))
})

test('campus: every public building comes from coloured, above-grade walker geometry', () => {
  for (const id of Object.keys(printCatalog)) {
    if (id === 'c3-dorm' || id.startsWith('zone-')) continue
    const surfaces = parts.filter(m => m.id === id)
    const walls = surfaces.find(m => m.kind === 'solid')
    assert.ok(walls?.index.length > 3000, id)
    assert.ok(new Set(walls.color).size > 10, id)
    assert.ok(surfaces.some(m => m.kind === 'glass'), id)
    assert.ok(surfaces.some(m => m.kind === 'roof'), id)
    assert.equal(bounds(surfaces).min.y, 0, id)
  }
})

for (const [name, surfacesFilter, plate] of [
  ['single c5', m => m.id === 'c5', false],
  ['zone-c on plate', m => /^(?:c\d+|zone-c)$/.test(m.id), true],
  ['zone-c + zone-d on plate', m => /^(?:[cd]\d+|zone-[cd]|link-cd)$/.test(m.id), true],
  ['all 4 zones on plate', m => m.id !== 'region-ground', true],
]) {
  test(`campus: ${name} forms closed, consistently wound solids with matching dimensions`, async () => {
    const surfaces = structuredClone(parts.filter(surfacesFilter))
    for (const surface of surfaces) surface.offset = [0, 0, 0]
    const box = bounds(surfaces)
    if (plate) box.min.y = -8
    const mesh = await campusSolid({ surfaces, min: box.min.toArray(), max: box.max.toArray(), targetMm: 100 })
    assert.ok(bounds([mesh]).equals(box))
    const edges = new Set(), index = mesh.index, n = mesh.position.length / 3
    assert.ok(index.length > 3000)
    for (let i = 0; i < index.length; i++) {
      const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1]
      assert.notEqual(a, b)
      assert.ok(!edges.has(a * n + b), `multiple faces meet the same directed edge ${a},${b}`)
      edges.add(a * n + b)
    }
    for (const edge of edges) assert.ok(edges.has((edge % n) * n + Math.floor(edge / n)))
  })
}

test('meeting: C7 includes four full-height walls separated for preview cutaway', () => {
  const c7 = meetingParts(true)
  assert.ok(c7.some(p => p.id === 'meeting'))
  assert.ok(c7.some(p => p.id === 'meeting-front'))
  const allBox = bounds(c7)
  const frontBox = bounds(c7.filter(p => p.id === 'meeting-front'))
  assert.ok(allBox.min.y >= 0, `expected y >= 0, got ${allBox.min.y}`)
  assert.ok(allBox.max.y > 3.2, `expected full wall height > 3.2m, got ${allBox.max.y}`)
  assert.ok(allBox.max.x - allBox.min.x > 4.5)
  assert.ok(allBox.max.z - allBox.min.z > 8.0)
  assert.ok(Math.abs(frontBox.max.z - allBox.max.z) < 0.01)
  assert.ok(typeof createCampusModel === 'function')
})
