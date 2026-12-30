import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeSpatialTransform,
  parseAssetPlacement,
  parseGroundEvidence,
  parseSpatialTransform,
  wrapDegrees,
} from '../src/spatial-transform.js'

test('spatial transforms accept legacy yaw/lift data and emit one canonical shape', () => {
  assert.deepEqual(parseSpatialTransform({ yaw: -180, scale: 1.5, lift: 2 }), {
    translation: [0, 2, 0],
    rotation: [0, 180, 0],
    scale: 1.5,
  })
  assert.deepEqual(normalizeSpatialTransform({ translation: [1, 2, 3], rotation: [10, 20, 30], scale: 2 }), {
    translation: [1, 2, 3],
    rotation: [10, 20, 30],
    scale: 2,
  })
  assert.equal(wrapDegrees(-180), 180)
})

test('spatial transform validation rejects unsafe or incomplete values', () => {
  assert.equal(parseSpatialTransform({ translation: [0, 0, 0], rotation: [0, 0, 0] }), null)
  assert.equal(parseSpatialTransform({ translation: [1001, 0, 0], rotation: [0, 0, 0], scale: 1 }), null)
  assert.equal(parseSpatialTransform({ yaw: 0, lift: 0, scale: 0 }), null)
})

test('ground evidence is derived from valid terrain samples', () => {
  assert.deepEqual(parseGroundEvidence({
    source: 'campus-terrain', minY: 0.1, maxY: 0.18, spread: 0.2, samples: 25, stable: false,
  }), null)
  assert.deepEqual(parseGroundEvidence({
    source: 'campus-terrain', minY: 0.1, maxY: 0.18, spread: 0.08, samples: 25, stable: false,
    method: 'mesh-raycast', clearanceMin: 0, clearanceMax: 0.08,
  }), {
    source: 'campus-terrain', minY: 0.1, maxY: 0.18, spread: 0.08, samples: 25, stable: true,
    method: 'mesh-raycast', clearanceMin: 0, clearanceMax: 0.08,
  })
  assert.equal(parseGroundEvidence({
    source: 'campus-terrain', minY: 0.1, maxY: 0.18, spread: 0.08, samples: 25, method: 'invalid',
  }), null)
})

test('parseAssetPlacement validates local and world coordinate placements and defaults autoGround', () => {
  assert.deepEqual(parseAssetPlacement({
    coordinateSpace: 'world',
    anchor: [18.5, 0.05, 32.1],
    baseVersion: 'abc123def456',
  }), {
    coordinateSpace: 'world',
    translation: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: 1,
    autoGround: false,
    anchor: [18.5, 0.05, 32.1],
    baseVersion: 'abc123def456',
  })
  assert.deepEqual(parseAssetPlacement({
    translation: [1, 2, 3],
    rotation: [0, 15, 0],
    scale: 0.8,
  }), {
    coordinateSpace: 'local',
    translation: [1, 2, 3],
    rotation: [0, 15, 0],
    scale: 0.8,
    autoGround: true,
  })
  assert.equal(parseAssetPlacement({ coordinateSpace: 'gps' }), null)
  assert.equal(parseAssetPlacement({ coordinateSpace: 'world', autoGround: 'no' }), null)
  assert.equal(parseAssetPlacement({ coordinateSpace: 'world', orbit: [0, 1, 0] }), null)
  assert.equal(parseAssetPlacement({ coordinateSpace: 'world', translation: [1001, 0, 0] }), null)
})
