import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  blenderCameraToThree,
  parseInteractionSchema,
  parseQaReport,
  parseReviewCameras,
  parseScenePatch,
  parseScenePatchWithReason,
} from '../src/scene-patch.js'

test('parseScenePatch accepts all 6 patch ops and rejects incomplete target ops', () => {
  const valid = parseScenePatch({
    schemaVersion: 1,
    baseVersion: '1eddf264a113',
    editBounds: [-35, -10, -30, 35, 40, 40],
    ops: [
      { id: 'op-add', op: 'ADD', nodeName: 'GateArm_Added', confidence: 'visual_confirmed' },
      { id: 'op-rm', op: 'REMOVE', targetSemanticId: 'c5_columns', confidence: 'user_confirmed' },
      { id: 'op-rep', op: 'REPLACE', targetSemanticId: 'c5_c9_pergola_beam_0', nodeName: 'Beam0_New' },
      {
        id: 'op-tf',
        op: 'TRANSFORM',
        targetPart: 'Entrance garden',
        transform: { translation: [0.2, 0, -0.1], rotation: [0, 12, 0], scale: 1 },
      },
      {
        id: 'op-mat',
        op: 'UPDATE_MATERIAL',
        targetBounds: [-5, 0, 2, 5, 4, 6],
        material: { color: 'd4af37', roughness: 0.4, metalness: 0.2, opacity: 1 },
      },
      { id: 'op-geo', op: 'UPDATE_GEOMETRY', targetSemanticId: 'entrance_plaque', reason: 'fix edge', evidenceFrames: ['frame-01.jpg'] },
    ],
  })
  assert.equal(valid.ops.length, 6)
  assert.equal(valid.ops[4].material.color, '#d4af37')

  assert.equal(parseScenePatch({ schemaVersion: 2, ops: [] }), null)
  assert.equal(parseScenePatch({ schemaVersion: 1, ops: [{ id: 'bad', op: 'REMOVE' }] }), null)
  assert.equal(parseScenePatch({ schemaVersion: 1, ops: [{ id: 'bad', op: 'TRANSFORM', targetSemanticId: 'c5' }] }), null)
  assert.equal(parseScenePatch({ schemaVersion: 1, ops: [{ id: 'bad', op: 'ADD', confidence: 'guessed' }] }), null)
})

test('parseReviewCameras validates intrinsics, roles, and optional frame metadata', () => {
  const parsed = parseReviewCameras({
    schemaVersion: 1,
    videoSha256: 'a'.repeat(64),
    sharedIntrinsics: { focalMm: 16, sensorWidthMm: 36, width: 1920, height: 1080, lensNote: '0.6x ultra-wide' },
    views: [{
      viewId: 'cam-040',
      role: 'target',
      framePath: 'reference/frames/frame-01.jpg',
      frameIndex: 40,
      timestampSec: 1.33,
      location: [10, -25, 1.65],
      rotationEuler: [1.55, 0, 0.3],
      focalMm: 16,
      sensorWidthMm: 36,
      reprojectionErrorPx: 2.1,
      targetIds: ['c5_c9_pergola_beams'],
    }],
  })
  assert.equal(parsed.views.length, 1)
  assert.equal(parsed.sharedIntrinsics.focalMm, 16)
  assert.equal(parseReviewCameras({ schemaVersion: 1, views: [{ viewId: 'bad', location: [0, 0], rotationEuler: [0, 0, 0] }] }), null)
})

test('parseInteractionSchema validates articulated object definitions', () => {
  const parsed = parseInteractionSchema({
    schemaVersion: 1,
    objects: [{
      nodeName: 'BarrierArm_01',
      kind: 'vehicle-gate',
      jointType: 'hinge',
      pivot: [0, 0, 0.9],
      axis: [0, 1, 0],
      defaultState: 0,
      limits: [0, 90],
      clearanceBox: [-0.2, -3.5, 0.8, 0.2, 0.2, 4.2],
    }],
  })
  assert.equal(parsed.objects[0].jointType, 'hinge')
  assert.equal(parseInteractionSchema({
    schemaVersion: 1,
    objects: [{ nodeName: 'Bad', kind: 'door', jointType: 'hinge', pivot: [0, 0, 0], axis: [0, 0, 1], defaultState: 0, limits: [90, 0] }],
  }), null)
})

test('parseQaReport enforces four-state gate so pending visual review blocks overallPass', () => {
  const pendingVisual = parseQaReport({
    schemaVersion: 1,
    verifierMode: 'self',
    checks: { geometry: 'pass', file: 'pass', visual: 'pending_visual_review', human: 'pending' },
    alignmentViews: [{ viewId: 'v1', status: 'PASS' }],
    reviewViews: [],
    blockers: [],
    warnings: [],
  })
  assert.equal(pendingVisual.overallPass, false)

  const passed = parseQaReport({
    schemaVersion: 1,
    verifierMode: 'subagent',
    checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
    alignmentViews: [{ viewId: 'v1', status: 'PASS' }],
    reviewViews: [{ viewId: 'v2', status: 'PASS' }],
    blockers: [],
    warnings: [],
  })
  assert.equal(passed.overallPass, true)

  const viewFailed = parseQaReport({
    schemaVersion: 1,
    verifierMode: 'subagent',
    checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
    reviewViews: [{ viewId: 'v2', status: 'FAIL' }],
  })
  assert.equal(viewFailed.overallPass, false)
})

test('blenderCameraToThree maps Blender Z-up pose into Three.js Y-up pose and vertical FOV', () => {
  const pose = blenderCameraToThree({
    location: [3, -10, 2],
    rotationEuler: [Math.PI / 2, 0, 0],
    focalMm: 18,
    sensorWidthMm: 36,
    aspect: 16 / 9,
  })
  assert.deepEqual(pose.position, [3, 2, 10])
  assert.deepEqual(pose.forward, [0, 0, -1])
  assert.deepEqual(pose.up, [0, 1, 0])
  assert.ok(pose.fovDeg > 50 && pose.fovDeg < 70)
})

test('parseScenePatch supports targetSemanticIds, targetPolygon, zoneRole, blendBounds, and blendedConnections', () => {
  const parsed = parseScenePatch({
    schemaVersion: 1,
    baseVersion: 'aabbccddeeff',
    editBounds: [-10, -25, -10, 50, 80, 60],
    blendBounds: [-22, -25, -22, 62, 80, 72],
    blendedConnections: [{
      id: 'conn-east-sidewalk',
      kind: 'sidewalk',
      targetSemanticId: 'entrance_sidewalk_east_east_of_gate',
      seamPoint: [24.2, 0.02, 14.3],
      heightDeltaM: 0.012,
      gapM: 0.005,
      note: 'smooth curb ramp',
    }],
    ops: [
      {
        id: 'rm-pergola-and-bollards',
        op: 'REMOVE',
        targetSemanticIds: ['c5_c9_pergola_beams', 'east_gate_bollards'],
        zoneRole: 'primary',
      },
      {
        id: 'cut-paving',
        op: 'REPLACE',
        targetPolygon: [[10, 30], [25, 30], [25, 45], [10, 45]],
        targetBounds: [10, -0.5, 30, 25, 0.5, 45],
        zoneRole: 'transition',
        nodeName: 'EntryTiles',
      },
    ],
  })
  assert.equal(parsed.ops.length, 2)
  assert.deepEqual(parsed.ops[0].targetSemanticIds, ['c5_c9_pergola_beams', 'east_gate_bollards'])
  assert.equal(parsed.ops[1].targetPolygon.length, 4)
  assert.equal(parsed.ops[1].zoneRole, 'transition')
  assert.equal(parsed.blendedConnections[0].kind, 'sidewalk')
  assert.equal(parseScenePatch({
    schemaVersion: 1,
    ops: [{ id: 'bad-poly', op: 'REMOVE', targetPolygon: [[0, 0], [1, 1]] }],
  }), null)
  assert.equal(parseScenePatch({
    schemaVersion: 1,
    ops: [{ id: 'bad-role', op: 'ADD', zoneRole: 'unknown' }],
  }), null)
  assert.equal(parseScenePatch({
    schemaVersion: 1,
    blendedConnections: [{ id: 'bad-conn', kind: 'invalid' }],
    ops: [],
  }), null)

  const seamCam = parseReviewCameras({
    schemaVersion: 1,
    views: [{
      viewId: 'seam-01',
      role: 'seam',
      location: [24, -14, 1.5],
      rotationEuler: [1.3, 0, 0],
    }],
  })
  assert.equal(seamCam.views[0].role, 'seam')
})

test('parseScenePatch normalizes real-world 9-op + 13-connection agent payloads and emits field-level errors', () => {
  const poly120 = Array.from({ length: 120 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2
    return [15 + Math.cos(a) * 6, 0.05, 38 + Math.sin(a) * 6]
  })
  const connRoles = [
    'sidewalk-curb', 'stair-apron', 'roof-structure', 'gate-entrance', 'structure',
    'road', 'curb', 'sidewalk', 'landscape', 'facade', 'roof', 'stair', 'other',
  ]
  const payload = {
    schemaVersion: 1,
    baseVersion: '549469732184',
    blendBounds: { min: [-57, -25, -67], max: [97, 80, 87] },
    blendedConnections: connRoles.map((role, i) => ({
      role,
      targetSemanticId: `conn_zone_${i}`,
      seamPoint: [15 + i * 0.5, 35 + i * 0.2],
      gapM: -0.005,
      heightDeltaM: 0.015,
      description: `blended ${role}`,
    })),
    ops: [
      { op: 'replace', semanticId: 'c5_c9_pergola_beams', nodeName: ['FoldBeam_00', 'FoldBeam_01'], zoneRole: 'core', confidence: 'confirmed' },
      { op: 'replace', targetSemanticIds: ['east_gate_bollards'], nodeNames: ['Boom_C5', 'Boom_C9'], zoneRole: 'primary' },
      { op: 'cutout', targetSemanticId: 'campus_paving_base', targetPolygon: poly120, zoneRole: 'blend' },
      { op: 'modify', targetSemanticId: 'entrance_sidewalk_east_west_of_gate', nodeName: 'Footway_W', zoneRole: 'seam' },
      { op: 'modify', targetSemanticId: 'entrance_sidewalk_east_east_of_gate', nodeName: 'Footway_E', zoneRole: 'adjacent' },
      { op: 'modify', targetSemanticId: 'entrance_curb_east_south', nodeName: 'KerbExtension', zoneRole: 'transition' },
      { op: 'modify', targetSemanticId: 'crossing_east_gate', nodeName: 'ApronRamp', zoneRole: 'connection' },
      { op: 'modify', targetSemanticId: 'approach_road_3', nodeName: 'RoadTieIn', evidenceFrames: 'frame-01.jpg' },
      { op: 'add', nodeName: 'AddedTree_01_Canopy', note: 'street tree canopy reusing Mat_leaf', confidence: 'high' },
    ],
  }
  const { value, error } = parseScenePatchWithReason(payload)
  assert.equal(error, null)
  assert.equal(value.ops.length, 9)
  assert.equal(value.blendedConnections.length, 13)
  assert.equal(value.ops[0].id, 'op-1')
  assert.equal(value.ops[0].nodeName, 'FoldBeam_00')
  assert.deepEqual(value.ops[0].nodeNames, ['FoldBeam_00', 'FoldBeam_01'])
  assert.equal(value.ops[2].op, 'UPDATE_GEOMETRY')
  assert.equal(value.ops[2].targetPolygon.length, 120)
  assert.equal(value.ops[2].targetPolygon[0].length, 2)
  assert.equal(value.blendedConnections[0].id, 'conn_zone_0')
  assert.deepEqual(value.blendedConnections[0].seamPoint, [15, 0, 35])
  assert.equal(value.blendedConnections[0].gapM, -0.005)
  assert.equal(value.blendedConnections[0].kind, 'sidewalk')
  assert.equal(value.blendedConnections[1].kind, 'stair')
  assert.equal(value.blendedConnections[2].kind, 'roof')
  assert.equal(value.blendedConnections[3].kind, 'facade')

  // Field-level error messages pinpoint exact bad index and field.
  const bad = parseScenePatchWithReason({ schemaVersion: 1, ops: [], blendedConnections: [{ id: 'x', kind: 'bogus_kind' }] })
  assert.equal(bad.value, null)
  assert.match(bad.error, /blendedConnections\[0\]\.kind/)

  // Companion parsers accept natural aliases too.
  assert.equal(parseInteractionSchema({
    objects: [{ nodeName: 'Boom_C5', jointType: 'revolute', defaultState: 'closed', limits: { min: 0, max: 90 } }],
  })?.objects[0].jointType, 'hinge')
  assert.equal(parseReviewCameras({
    views: [{ viewId: 's1', role: 'transition', location: [1, 2, 3], rotationEuler: [1, 0, 0] }],
  })?.views[0].role, 'seam')
  assert.equal(parseQaReport({
    verifierMode: 'blind_self',
    checks: { geometry: 'pass', file: 'pass', visual: 'pass', human: 'pending' },
  })?.verifierMode, 'self')

  // Legacy barrier interaction.json without jointType, string axis, and rangeDeg.
  const legacyBarrier = parseInteractionSchema({
    objects: [
      { nodeName: 'Boom_C9', kind: 'barrier', axis: 'localY', rangeDeg: [-83, 0] },
      { nodeName: 'Boom_C5', kind: 'barrier', axis: 'localY', rangeDeg: [-83, 0] },
    ],
  })
  assert.equal(legacyBarrier?.objects.length, 2)
  assert.deepEqual(legacyBarrier.objects[0], {
    nodeName: 'Boom_C9',
    kind: 'barrier',
    jointType: 'hinge',
    pivot: [0, 0, 0],
    axis: [0, 1, 0],
    defaultState: 0,
    limits: [-83, 0],
  })
  assert.deepEqual(legacyBarrier.objects[1].limits, [-83, 0])
  assert.equal(parseInteractionSchema({
    objects: [{ nodeName: 'Bad', jointType: 'bogus_joint' }],
  }), null)
})
