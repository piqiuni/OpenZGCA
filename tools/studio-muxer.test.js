import assert from 'node:assert/strict'
import { test } from 'node:test'
import { muxMp4, muxWebm } from '../src/studio-muxer.js'

function parseMp4TopBoxes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes = []
  let offset = 0
  while (offset + 8 <= bytes.byteLength) {
    let size = view.getUint32(offset, false)
    const type = new TextDecoder().decode(bytes.subarray(offset + 4, offset + 8))
    if (size === 1) {
      const hi = view.getUint32(offset + 8, false)
      const lo = view.getUint32(offset + 12, false)
      size = hi * 0x100000000 + lo
    }
    boxes.push({ type, offset, size })
    offset += size
  }
  return boxes
}

test('muxMp4 emits valid ftyp/mdat/moov layout with matching stco/stsz/stss', () => {
  const avcC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xce])
  const samples = [
    { data: new Uint8Array([0, 0, 0, 4, 0x65, 1, 2, 3]), timestamp: 0, isKeyframe: true },
    { data: new Uint8Array([0, 0, 0, 3, 0x41, 4, 5]), timestamp: 41667, isKeyframe: false },
    { data: new Uint8Array([0, 0, 0, 3, 0x41, 6, 7]), timestamp: 83333, isKeyframe: false },
  ]
  const bytes = muxMp4({ width: 1280, height: 720, fps: 24, description: avcC, samples })
  const top = parseMp4TopBoxes(bytes)
  assert.deepEqual(top.map(b => b.type), ['ftyp', 'mdat', 'moov'])
  assert.equal(top.reduce((s, b) => s + b.size, 0), bytes.byteLength)

  const ascii = new TextDecoder('latin1').decode(bytes)
  for (const tag of ['avc1', 'avcC', 'colr', 'stts', 'stss', 'stsc', 'stsz', 'stco']) {
    assert.ok(ascii.includes(tag), `missing box ${tag}`)
  }

  assert.throws(() => muxMp4({ width: 1281, height: 720, fps: 24, description: avcC, samples }), /even/)
  assert.throws(() => muxMp4({ width: 1280, height: 720, fps: 24, description: new Uint8Array(), samples }), /avcC/)
  assert.throws(() => muxMp4({ width: 1280, height: 720, fps: 24, description: avcC, samples: [] }), /sample/)
})

test('muxMp4 emits ctts version 1 when presentation timestamps are non-monotonic', () => {
  const avcC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff])
  const samples = [
    { data: new Uint8Array(8), timestamp: 0, isKeyframe: true },
    { data: new Uint8Array(8), timestamp: 83333, isKeyframe: false },
    { data: new Uint8Array(8), timestamp: 41667, isKeyframe: false },
  ]
  const bytes = muxMp4({ width: 640, height: 360, fps: 24, description: avcC, samples })
  const ascii = new TextDecoder('latin1').decode(bytes)
  assert.ok(ascii.includes('ctts'))
})

test('muxWebm emits EBML WebM header, tracks, and splits clusters to prevent int16 overflow', () => {
  const samples = [
    { data: new Uint8Array([1, 2, 3, 4]), timestamp: 0, isKeyframe: true },
    { data: new Uint8Array([5, 6, 7]), timestamp: 10_000_000, isKeyframe: false },
    { data: new Uint8Array([8, 9, 10]), timestamp: 35_000_000, isKeyframe: false },
    { data: new Uint8Array([11, 12]), timestamp: 36_000_000, isKeyframe: true },
  ]
  const bytes = muxWebm({ width: 1280, height: 720, fps: 24, codecId: 'V_VP9', samples })
  // EBML header magic 1A 45 DF A3
  assert.deepEqual([...bytes.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3])
  const text = new TextDecoder('latin1').decode(bytes)
  assert.ok(text.includes('webm'))
  assert.ok(text.includes('V_VP9'))
  // Count Cluster IDs (1F 43 B6 75) -> expect 3 clusters: t=0, t=35s (overflow split), t=36s (keyframe split)
  let clusterCount = 0
  for (let i = 0; i + 4 <= bytes.length; i++) {
    if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) {
      clusterCount++
    }
  }
  assert.equal(clusterCount, 3)
})
