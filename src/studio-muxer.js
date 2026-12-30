const encoder = new TextEncoder()

function toUint8(input) {
  if (input instanceof Uint8Array) return input
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  throw new TypeError('Expected Uint8Array, ArrayBuffer, or TypedArray')
}

function concatBytes(parts) {
  let total = 0
  for (const part of parts) total += part.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

function u8(value) {
  return new Uint8Array([value & 0xff])
}

function u16(value) {
  const b = new Uint8Array(2)
  new DataView(b.buffer).setUint16(0, value >>> 0, false)
  return b
}

function u32(value) {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, value >>> 0, false)
  return b
}

function i32(value) {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setInt32(0, value | 0, false)
  return b
}

function u64(value) {
  const b = new Uint8Array(8)
  const view = new DataView(b.buffer)
  const hi = Math.floor(value / 0x100000000)
  const lo = value >>> 0
  view.setUint32(0, hi, false)
  view.setUint32(4, lo, false)
  return b
}

function str(text) {
  return encoder.encode(text)
}

function box(type, ...payloads) {
  const body = concatBytes(payloads)
  return concatBytes([u32(8 + body.byteLength), str(type), body])
}

function fullBox(type, version, flags, ...payloads) {
  const vf = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ])
  return box(type, vf, ...payloads)
}

function identityMatrix() {
  return concatBytes([
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
  ])
}

function runLength(values) {
  const runs = []
  for (const val of values) {
    if (runs.length && runs[runs.length - 1].value === val) runs[runs.length - 1].count++
    else runs.push({ count: 1, value: val })
  }
  return runs
}

export function muxMp4({ width, height, fps = 24, timescale = 90000, description, samples }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || (width % 2) || (height % 2)) {
    throw new Error('MP4 dimensions must be positive even integers.')
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('MP4 muxer requires at least one encoded sample.')
  }
  const avcCData = toUint8(description)
  if (avcCData.byteLength === 0) {
    throw new Error('MP4 muxer requires non-empty H.264 decoderConfig.description (avcC).')
  }
  const safeFps = Math.max(1, Number(fps) || 24)
  const safeScale = Math.max(1000, Math.floor(Number(timescale) || 90000))

  const sampleBytes = samples.map(s => toUint8(s.data))
  const totalDataSize = sampleBytes.reduce((sum, b) => sum + b.byteLength, 0)
  const offsetsRelative = []
  let cursor = 0
  for (const bytes of sampleBytes) {
    offsetsRelative.push(cursor)
    cursor += bytes.byteLength
  }

  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'))
  const largeMdat = 8 + totalDataSize > 0xffffffff
  const mdatHeaderSize = largeMdat ? 16 : 8
  const mdatHeader = largeMdat
    ? concatBytes([u32(1), str('mdat'), u64(16 + totalDataSize)])
    : concatBytes([u32(8 + totalDataSize), str('mdat')])
  const mdatPayloadOffset = ftyp.byteLength + mdatHeaderSize
  const chunkOffsets = offsetsRelative.map(rel => mdatPayloadOffset + rel)
  const useCo64 = chunkOffsets.some(off => off > 0xffffffff)

  const sampleDurations = []
  const cttsOffsets = []
  let needsCtts = false
  let dtsTicks = 0
  for (let i = 0; i < samples.length; i++) {
    const startTick = Math.round((i * safeScale) / safeFps)
    const endTick = Math.round(((i + 1) * safeScale) / safeFps)
    const delta = Math.max(1, endTick - startTick)
    sampleDurations.push(delta)
    const sample = samples[i]
    const ptsTicks = Number.isFinite(sample.timestamp)
      ? Math.round((sample.timestamp * safeScale) / 1_000_000)
      : dtsTicks
    const offset = ptsTicks - dtsTicks
    cttsOffsets.push(offset)
    if (offset !== 0) needsCtts = true
    dtsTicks += delta
  }
  const totalDuration = sampleDurations.reduce((sum, d) => sum + d, 0)

  const sttsRuns = runLength(sampleDurations)
  const stts = fullBox(
    'stts', 0, 0,
    u32(sttsRuns.length),
    ...sttsRuns.flatMap(r => [u32(r.count), u32(r.value)]),
  )

  const cttsRuns = needsCtts ? runLength(cttsOffsets) : []
  const ctts = needsCtts
    ? fullBox(
      'ctts', 1, 0,
      u32(cttsRuns.length),
      ...cttsRuns.flatMap(r => [u32(r.count), i32(r.value)]),
    )
    : null

  const keyIndices = []
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].isKeyframe || i === 0) keyIndices.push(i + 1)
  }
  const stss = fullBox('stss', 0, 0, u32(keyIndices.length), ...keyIndices.map(u32))

  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1))
  const stsz = fullBox('stsz', 0, 0, u32(0), u32(sampleBytes.length), ...sampleBytes.map(b => u32(b.byteLength)))
  const stco = useCo64
    ? fullBox('co64', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u64))
    : fullBox('stco', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u32))

  const avcC = box('avcC', avcCData)
  const colr = box('colr', str('nclx'), u16(1), u16(1), u16(1), u8(0))
  const compressorName = new Uint8Array(32)
  const avc1 = box(
    'avc1',
    new Uint8Array(6), // reserved
    u16(1),            // data_reference_index
    u16(0), u16(0),    // pre_defined, reserved
    u32(0), u32(0), u32(0),
    u16(width), u16(height),
    u32(0x00480000),   // horizresolution 72 dpi
    u32(0x00480000),   // vertresolution 72 dpi
    u32(0),            // reserved
    u16(1),            // frame_count
    compressorName,
    u16(0x0018),       // depth
    u16(0xffff),       // pre_defined = -1
    avcC,
    colr,
  )
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1)
  const stblChildren = [stsd, stts]
  if (ctts) stblChildren.push(ctts)
  stblChildren.push(stss, stsc, stsz, stco)
  const stbl = box('stbl', ...stblChildren)

  const urlBox = fullBox('url ', 0, 1)
  const dref = fullBox('dref', 0, 0, u32(1), urlBox)
  const dinf = box('dinf', dref)
  const vmhd = fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0))
  const minf = box('minf', vmhd, dinf, stbl)

  const mdhd = fullBox(
    'mdhd', 0, 0,
    u32(0), u32(0),
    u32(safeScale),
    u32(totalDuration),
    u16(0x55c4), // 'und'
    u16(0),
  )
  const hdlr = fullBox(
    'hdlr', 0, 0,
    u32(0), str('vide'),
    u32(0), u32(0), u32(0),
    str('OpenZGCA Studio Video\0'),
  )
  const mdia = box('mdia', mdhd, hdlr, minf)

  const tkhd = fullBox(
    'tkhd', 0, 3,
    u32(0), u32(0),
    u32(1), // track_ID
    u32(0),
    u32(totalDuration),
    u32(0), u32(0),
    u16(0), u16(0), u16(0), u16(0),
    identityMatrix(),
    u32(width << 16),
    u32(height << 16),
  )
  const trak = box('trak', tkhd, mdia)

  const mvhd = fullBox(
    'mvhd', 0, 0,
    u32(0), u32(0),
    u32(safeScale),
    u32(totalDuration),
    u32(0x00010000), // rate 1.0
    u16(0x0100),     // volume 1.0
    u16(0),
    u32(0), u32(0),
    identityMatrix(),
    new Uint8Array(24),
    u32(2), // next_track_ID
  )
  const moov = box('moov', mvhd, trak)

  return concatBytes([ftyp, mdatHeader, ...sampleBytes, moov])
}

// --- WebM (EBML / Matroska subset) ---

function ebmlId(...bytes) {
  return new Uint8Array(bytes)
}

function ebmlVintSize(value) {
  if (value < 0x7f) return new Uint8Array([0x80 | value])
  if (value < 0x3fff) return new Uint8Array([0x40 | (value >>> 8), value & 0xff])
  if (value < 0x1fffff) return new Uint8Array([0x20 | (value >>> 16), (value >>> 8) & 0xff, value & 0xff])
  if (value < 0x0fffffff) {
    return new Uint8Array([0x10 | (value >>> 24), (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
  }
  const hi = Math.floor(value / 0x100000000)
  const lo = value >>> 0
  return new Uint8Array([
    0x01,
    (hi >>> 16) & 0xff,
    (hi >>> 8) & 0xff,
    hi & 0xff,
    (lo >>> 24) & 0xff,
    (lo >>> 16) & 0xff,
    (lo >>> 8) & 0xff,
    lo & 0xff,
  ])
}

function ebmlUintBytes(value) {
  let v = Math.max(0, Math.floor(value))
  if (v === 0) return new Uint8Array([0])
  const bytes = []
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return new Uint8Array(bytes)
}

function ebmlFloat64(value) {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setFloat64(0, value, false)
  return b
}

function ebmlElem(id, payload) {
  const data = payload instanceof Uint8Array ? payload : concatBytes(payload)
  return concatBytes([id, ebmlVintSize(data.byteLength), data])
}

function ebmlSimpleBlock(trackNumber, relTimeMs, isKeyframe, frameBytes) {
  const tc = new Uint8Array(2)
  new DataView(tc.buffer).setInt16(0, Math.max(-32768, Math.min(32767, Math.round(relTimeMs))), false)
  const header = new Uint8Array([0x80 | trackNumber, tc[0], tc[1], isKeyframe ? 0x80 : 0x00])
  return ebmlElem(ebmlId(0xa3), [header, frameBytes])
}

export function muxWebm({ width, height, fps = 24, codecId = 'V_VP9', samples }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('WebM dimensions must be positive integers.')
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('WebM muxer requires at least one encoded sample.')
  }
  const safeFps = Math.max(1, Number(fps) || 24)
  const sampleBytes = samples.map(s => toUint8(s.data))
  const frameMsList = samples.map((s, i) => (
    Number.isFinite(s.timestamp) ? Math.round(s.timestamp / 1000) : Math.round((i * 1000) / safeFps)
  ))
  const durationMs = Math.max(
    (samples.length * 1000) / safeFps,
    (frameMsList[frameMsList.length - 1] ?? 0) + 1000 / safeFps,
  )

  const ebmlHeader = ebmlElem(ebmlId(0x1a, 0x45, 0xdf, 0xa3), [
    ebmlElem(ebmlId(0x42, 0x86), ebmlUintBytes(1)),         // EBMLVersion
    ebmlElem(ebmlId(0x42, 0xf7), ebmlUintBytes(1)),         // EBMLReadVersion
    ebmlElem(ebmlId(0x42, 0xf2), ebmlUintBytes(4)),         // EBMLMaxIDLength
    ebmlElem(ebmlId(0x42, 0xf3), ebmlUintBytes(8)),         // EBMLMaxSizeLength
    ebmlElem(ebmlId(0x42, 0x82), str('webm')),              // DocType
    ebmlElem(ebmlId(0x42, 0x87), ebmlUintBytes(4)),         // DocTypeVersion
    ebmlElem(ebmlId(0x42, 0x85), ebmlUintBytes(2)),         // DocTypeReadVersion
  ])

  const info = ebmlElem(ebmlId(0x15, 0x49, 0xa9, 0x66), [
    ebmlElem(ebmlId(0x2a, 0xd7, 0xb1), ebmlUintBytes(1_000_000)), // TimecodeScale (1 ms)
    ebmlElem(ebmlId(0x4d, 0x80), str('OpenZGCA Studio')),          // MuxingApp
    ebmlElem(ebmlId(0x57, 0x41), str('OpenZGCA Studio')),          // WritingApp
    ebmlElem(ebmlId(0x44, 0x89), ebmlFloat64(durationMs)),         // Duration (ms)
  ])

  const videoTrack = ebmlElem(ebmlId(0xe0), [
    ebmlElem(ebmlId(0xb0), ebmlUintBytes(width)),
    ebmlElem(ebmlId(0xba), ebmlUintBytes(height)),
  ])
  const trackEntry = ebmlElem(ebmlId(0xae), [
    ebmlElem(ebmlId(0xd7), ebmlUintBytes(1)),    // TrackNumber
    ebmlElem(ebmlId(0x73, 0xc5), ebmlUintBytes(1)), // TrackUID
    ebmlElem(ebmlId(0x83), ebmlUintBytes(1)),    // TrackType = video
    ebmlElem(ebmlId(0x86), str(codecId)),        // CodecID
    ebmlElem(ebmlId(0x23, 0xe3, 0x83), ebmlUintBytes(Math.round(1_000_000_000 / safeFps))), // DefaultDuration ns
    videoTrack,
  ])
  const tracks = ebmlElem(ebmlId(0x16, 0x54, 0xae, 0x6b), [trackEntry])

  const clusters = []
  let clusterStartMs = 0
  let clusterBlocks = []
  const flushCluster = () => {
    if (!clusterBlocks.length) return
    clusters.push(ebmlElem(ebmlId(0x1f, 0x43, 0xb6, 0x75), [
      ebmlElem(ebmlId(0xe7), ebmlUintBytes(clusterStartMs)),
      ...clusterBlocks,
    ]))
    clusterBlocks = []
  }

  for (let i = 0; i < samples.length; i++) {
    const frameMs = frameMsList[i]
    const isKey = Boolean(samples[i].isKeyframe || i === 0)
    const shouldSplit = i > 0 && (isKey || frameMs - clusterStartMs >= 30000)
    if (shouldSplit) {
      flushCluster()
      clusterStartMs = frameMs
    } else if (i === 0) {
      clusterStartMs = frameMs
    }
    clusterBlocks.push(ebmlSimpleBlock(1, frameMs - clusterStartMs, isKey, sampleBytes[i]))
  }
  flushCluster()

  const segment = ebmlElem(ebmlId(0x18, 0x53, 0x80, 0x67), [info, tracks, ...clusters])
  return concatBytes([ebmlHeader, segment])
}
