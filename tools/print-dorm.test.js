import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Group, Mesh } from 'three'
import { makeDormPlate, prepareDorm } from '../src/print-dorm-model.js'

function mesh(name, parent, materialName) {
  const obj = new Mesh()
  obj.name = name
  obj.material.name = materialName
  parent.add(obj)
  return obj
}

test('dorm shell keeps windows, walls and doors from both source layouts without changing the source', () => {
  const source = new Group()
  const furniture = new Group()
  furniture.name = 'Furnishings'
  source.add(furniture)
  mesh('Furnishings_1', furniture, 'Detail_frame')
  mesh('Furnishings_2', furniture, 'Refined_Wood')
  for (const id of ['CutawayRoof', 'Ceiling', 'Wall_South', 'Win_head', 'Wardrobe_Rail', 'DoorMain_head', 'Floor']) mesh(id, source)
  const front = new Group()
  front.name = 'CutawayFront'
  source.add(front)
  mesh('CutawayFront_2', front, 'Cutaway_Wall')

  const shell = prepareDorm(source, { shell: true, cutaway: true })
  for (const name of ['CutawayRoof', 'Ceiling', 'Wardrobe_Rail', 'Furnishings_2']) assert.equal(shell.getObjectByName(name), undefined)
  for (const name of ['CutawayFront_2', 'Floor', 'Win_head', 'DoorMain_head', 'Furnishings_1']) assert.ok(shell.getObjectByName(name))
  for (const name of ['Wall_South', 'CutawayFront']) {
    assert.equal(shell.getObjectByName(name).visible, false)
    assert.equal(shell.getObjectByName(name).userData.printAlways, true)
    assert.equal(source.getObjectByName(name).visible, true)
  }
  const full = prepareDorm(source, { shell: false, cutaway: false })
  for (const name of ['Furnishings_2', 'Wardrobe_Rail', 'Wall_South', 'CutawayFront']) assert.ok(full.getObjectByName(name).visible)
  assert.equal(full.getObjectByName('CutawayRoof'), undefined)
  assert.equal(full.getObjectByName('Ceiling'), undefined)
  assert.ok(source.getObjectByName('CutawayRoof'))
})

test('raised and engraved plates are closed and stay on the entrance floor at the slider limits', () => {
  const mask = new Uint8Array(9 * 7)
  mask[31] = 255
  for (const engraved of [false, true]) {
    for (const scale of [.6, 1]) for (const offset of [-1, 1]) {
      const plate = makeDormPlate(mask, 9, 7, { engraved, scale, offset })
      const { min, max } = new Box3().setFromObject(plate)
      assert.ok(min.x >= 6.19 && max.x <= 7.44 && min.z >= 1.44 && max.z <= 2.815)
      assert.ok(min.y < 0 && max.y > 0)
      const { index, attributes: { position } } = plate.geometry
      assert.equal(position.getY(31) < position.getY(0), engraved)
      const edges = new Set()
      for (let i = 0; i < index.count; i += 3) {
        for (let j = 0; j < 3; j++) {
          const a = index.getX(i + j), b = index.getX(i + (j + 1) % 3)
          const key = `${a}:${b}`
          assert.ok(!edges.has(key))
          edges.add(key)
        }
      }
      for (const edge of edges) assert.ok(edges.has(edge.split(':').reverse().join(':')))
    }
  }
})
