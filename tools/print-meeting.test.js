import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Group, Mesh } from 'three'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { prepareMeetingC8 } from '../src/print-meeting-model.js'
import { validateGLB } from '../server/model.js'

function mesh(name, parent) {
  const obj = new Mesh()
  obj.name = name
  parent.add(obj)
  return obj
}

test('meeting-c8 preparation strips ceiling, preserves walls, and hides front wall only for preview', () => {
  const source = new Group()
  for (const name of [
    'Ceiling', 'Recess', 'Recess.001', 'Recess002', 'Panel', 'Panel.003', 'Panel002',
    'DisplayWall', 'Return', 'WindowSill', 'Partition', 'Glazing',
    'Skirt', 'Skirt.001', 'Skirt001', 'Skirt.002', 'Skirt002',
    'Socket.024', 'Socket025', 'Contact', 'Contact001',
    'MeetingTable', 'ConferenceSeat', 'MeetingDisplay',
  ]) mesh(name, source)

  const full = prepareMeetingC8(source, { cutaway: false })
  assert.equal(full.userData.printShared, true)
  for (const name of ['Ceiling', 'Recess', 'Recess.001', 'Recess002', 'Panel', 'Panel.003', 'Panel002']) {
    assert.equal(full.getObjectByName(name), undefined)
    assert.ok(source.getObjectByName(name))
  }
  for (const name of ['DisplayWall', 'Return', 'WindowSill', 'Partition', 'Glazing', 'Skirt.001', 'Skirt001', 'MeetingTable']) {
    assert.ok(full.getObjectByName(name).visible)
  }

  const cut = prepareMeetingC8(source, { cutaway: true })
  for (const name of ['Return', 'Skirt', 'Skirt.002', 'Skirt002', 'Socket.024', 'Socket025', 'Contact', 'Contact001']) {
    assert.equal(cut.getObjectByName(name).visible, false)
    assert.equal(cut.getObjectByName(name).userData.printAlways, true)
    assert.equal(source.getObjectByName(name).visible, true)
  }
  assert.equal(cut.getObjectByName('Skirt.001').visible, true)
  assert.equal(cut.getObjectByName('Skirt001').visible, true)
  assert.equal(cut.getObjectByName('DisplayWall').visible, true)
  assert.equal(cut.getObjectByName('Partition').visible, true)
})

test('meeting-c8 built-in GLB and template ZIP pass validation', async () => {
  const glbBytes = await readFile(new URL('../public/templates/meeting-c8.glb', import.meta.url))
  const file = new File([glbBytes], 'meeting-c8.glb', { type: 'model/gltf-binary' })
  const info = await validateGLB(file)
  assert.ok(info.triangles > 1000 && info.triangles < 500000)

  const zipBytes = await readFile(new URL('../public/templates/meeting-c8.zip', import.meta.url))
  const archive = unzipSync(new Uint8Array(zipBytes))
  for (const entry of ['editable/template.blend', 'README.md', 'contribute.py']) {
    assert.ok(archive[entry]?.byteLength > 0, `missing ${entry}`)
  }
  const blend = archive['editable/template.blend']
  assert.equal(new TextDecoder().decode(blend.subarray(0, 7)), 'BLENDER')
})
