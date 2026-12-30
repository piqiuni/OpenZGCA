import { deepStrictEqual } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { splitGroundLayers } from '../src/maps/zgca/model/src/ground-split.js'

const source = fileURLToPath(new URL('../src/maps/zgca/model/src/registered-ground.json', import.meta.url))
const splitSource = fileURLToPath(new URL('../src/maps/zgca/model/src/ground-split.js', import.meta.url))

function encodeVarint(out, n) {
  let v = ((n << 1) ^ (n >> 31)) >>> 0
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80)
    v >>>= 7
  }
  out.push(v)
}

function packLayers(layers) {
  const meta = []
  const bytes = []
  for (const [kind, color, height, points] of layers) {
    const ids = new Map()
    const coords = []
    const indices = []
    let x = 0, z = 0, previous = 0
    for (let i = 0; i < points.length; i += 2) {
      const a = Math.round(points[i] * 100)
      const b = Math.round(points[i + 1] * 100)
      const key = `${a},${b}`
      if (!ids.has(key)) {
        ids.set(key, ids.size)
        coords.push(a - x, b - z)
        x = a
        z = b
      }
      const id = ids.get(key)
      indices.push(id - previous)
      previous = id
    }
    meta.push([kind, color, height, coords.length / 2, indices.length])
    for (const v of coords) encodeVarint(bytes, v)
    for (const v of indices) encodeVarint(bytes, v)
  }
  return { meta, b64: Buffer.from(bytes).toString('base64') }
}

// This function also runs in the browser. Keep it self-contained.
function unpackLayers(meta, b64) {
  const bin = atob(b64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  let pos = 0
  const readVarint = () => {
    let shift = 0, value = 0
    while (true) {
      const byte = buf[pos++]
      value |= (byte & 0x7f) << shift
      if (!(byte & 0x80)) break
      shift += 7
    }
    return (value >>> 1) ^ -(value & 1)
  }
  const out = new Array(meta.length)
  for (let l = 0; l < meta.length; l++) {
    const [kind, color, height, vertCount, indexCount] = meta[l]
    const coords = new Int32Array(vertCount * 2)
    let x = 0, z = 0
    for (let i = 0; i < vertCount; i++) {
      x += readVarint()
      z += readVarint()
      coords[i * 2] = x
      coords[i * 2 + 1] = z
    }
    const points = new Array(indexCount * 2)
    let offset = 0
    for (let i = 0; i < indexCount; i++) {
      offset += readVarint() * 2
      points[i * 2] = coords[offset] / 100
      points[i * 2 + 1] = coords[offset + 1] / 100
    }
    out[l] = [kind, color, height, points]
  }
  return out
}

function makeModule(exportName, layers) {
  const { meta, b64 } = packLayers(layers)
  // Never silently round future survey data with finer than centimetre precision.
  deepStrictEqual(unpackLayers(meta, b64), layers)
  return `const _meta=${JSON.stringify(meta)};
const _data=${JSON.stringify(b64)};
const _unpack=${unpackLayers.toString()};
let _cached=null;
export function ${exportName}(){return _cached??(_cached=_unpack(_meta,_data));}`
}

export const groundPacking = {
  name: 'openzgca-ground-packing',
  apply: 'build',
  enforce: 'pre',
  resolveId(id, importer) {
    const norm = importer?.replaceAll('\\', '/') || ''
    if (id === './ground-core.js' && norm.includes('/maps/zgca/model/src/')) {
      return '\0openzgca-ground-core'
    }
    if (
      (id === './ground-deferred.js' && norm.includes('/maps/zgca/model/src/')) ||
      (id === './maps/zgca/model/src/ground-deferred.js' && norm.endsWith('/src/print-campus.worker.js'))
    ) {
      return '\0openzgca-ground-deferred'
    }
  },
  async load(id) {
    if (id !== '\0openzgca-ground-core' && id !== '\0openzgca-ground-deferred') return
    this.addWatchFile(source)
    this.addWatchFile(splitSource)
    const original = JSON.parse(await readFile(source, 'utf8'))
    const { core, deferred } = splitGroundLayers(original)
    if (id === '\0openzgca-ground-core') return makeModule('loadGroundCore', core)
    return makeModule('loadGroundDeferred', deferred)
  },
}
