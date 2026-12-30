#!/usr/bin/env node
/**
 * Reorder mesh vertices/indices and apply EXT_meshopt_compression to a GLB,
 * then emit precompressed .glb.gz and .glb.br siblings for server/static.js.
 *
 * Usage:
 *   node tools/usd/compress_glb_meshopt.mjs [input.glb] [output.glb]
 *   (defaults to in-place compression of public/surroundings/zgca-exterior-s224.glb)
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { MeshoptEncoder } from 'meshoptimizer'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const DEFAULT_GLB = path.join(ROOT, 'public', 'surroundings', 'zgca-exterior-s224.glb')

const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }

function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Invalid GLB magic')
  const jsonLen = buf.readUInt32LE(12)
  const jsonType = buf.readUInt32LE(16)
  if (jsonType !== 0x4e4f534a) throw new Error('Expected JSON chunk')
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'))
  const binOff = 20 + jsonLen
  const binLen = buf.readUInt32LE(binOff)
  const binType = buf.readUInt32LE(binOff + 4)
  if (binType !== 0x004e4942) throw new Error('Expected BIN chunk')
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen)
  return { json, bin }
}

function writeGlb(json, binBuf) {
  let jsonBytes = Buffer.from(JSON.stringify(json), 'utf8')
  const jPad = (4 - (jsonBytes.length % 4)) % 4
  if (jPad) jsonBytes = Buffer.concat([jsonBytes, Buffer.alloc(jPad, 0x20)])
  const bPad = (4 - (binBuf.length % 4)) % 4
  const binPadded = bPad ? Buffer.concat([binBuf, Buffer.alloc(bPad, 0)]) : binBuf

  const totalLen = 12 + 8 + jsonBytes.length + 8 + binPadded.length
  const out = Buffer.allocUnsafe(totalLen)
  out.writeUInt32LE(0x46546c67, 0) // glTF
  out.writeUInt32LE(2, 4)          // version
  out.writeUInt32LE(totalLen, 8)
  out.writeUInt32LE(jsonBytes.length, 12)
  out.writeUInt32LE(0x4e4f534a, 16) // JSON
  jsonBytes.copy(out, 20)
  const binChunkOff = 20 + jsonBytes.length
  out.writeUInt32LE(binPadded.length, binChunkOff)
  out.writeUInt32LE(0x004e4942, binChunkOff + 4) // BIN
  binPadded.copy(out, binChunkOff + 8)
  return out
}

function getSlice(bin, bv) {
  const off = bv.byteOffset || 0
  return new Uint8Array(bin.buffer, bin.byteOffset + off, bv.byteLength)
}

function pad4(n) {
  return (n + 3) & ~3
}

async function main() {
  const t0 = Date.now()
  const inPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_GLB
  const outPath = process.argv[3] ? path.resolve(process.argv[3]) : inPath

  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])

  const rawGlb = fs.readFileSync(inPath)
  const { json, bin } = parseGlb(rawGlb)

  if (json.extensionsUsed?.includes('EXT_meshopt_compression')) {
    console.log('[compress_glb_meshopt] Input GLB is already meshopt-compressed; skipping.')
    return
  }

  // Classify each bufferView: image vs vertex attribute vs triangle indices
  const bvData = json.bufferViews.map(bv => Uint8Array.from(getSlice(bin, bv)))
  const bvMeta = json.bufferViews.map(() => ({ kind: 'raw', stride: 0, count: 0 }))

  for (const img of json.images || []) {
    if (img.bufferView != null) bvMeta[img.bufferView].kind = 'image'
  }

  // Step 1: Reorder every indexed primitive for optimal vertex cache + meshopt ratio
  let reorderedPrims = 0
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const mode = prim.mode ?? 4
      if (mode !== 4 || prim.indices == null) continue

      const idxAcc = json.accessors[prim.indices]
      const idxBv = json.bufferViews[idxAcc.bufferView]
      const idxRaw = bvData[idxAcc.bufferView]
      const idxCount = idxAcc.count
      const idx32 = new Uint32Array(idxCount)
      if (idxAcc.componentType === 5123) {
        const u16 = new Uint16Array(idxRaw.buffer, idxRaw.byteOffset, idxCount)
        idx32.set(u16)
      } else if (idxAcc.componentType === 5125) {
        const u32 = new Uint32Array(idxRaw.buffer, idxRaw.byteOffset, idxCount)
        idx32.set(u32)
      } else {
        continue
      }

      const [remap, uniqueCount] = MeshoptEncoder.reorderMesh(idx32, true, true)
      // Write compacted index buffer (UINT16 when uniqueCount <= 65535)
      if (uniqueCount <= 65535) {
        const u16 = new Uint16Array(idxCount)
        for (let i = 0; i < idxCount; i++) u16[i] = idx32[i]
        bvData[idxAcc.bufferView] = new Uint8Array(u16.buffer)
        idxAcc.componentType = 5123
        bvMeta[idxAcc.bufferView] = { kind: 'indices', stride: 2, count: idxCount }
      } else {
        bvData[idxAcc.bufferView] = new Uint8Array(idx32.buffer)
        idxAcc.componentType = 5125
        bvMeta[idxAcc.bufferView] = { kind: 'indices', stride: 4, count: idxCount }
      }
      idxBv.byteLength = bvData[idxAcc.bufferView].byteLength

      // Remap each attribute array of this primitive
      for (const accIdx of Object.values(prim.attributes || {})) {
        const acc = json.accessors[accIdx]
        const bv = json.bufferViews[acc.bufferView]
        const elemSize = COMP_BYTES[acc.componentType] * TYPE_COMPS[acc.type]
        const stride = bv.byteStride || elemSize
        const paddedStride = pad4(stride)
        const src = bvData[acc.bufferView]
        const dst = new Uint8Array(uniqueCount * paddedStride)
        const oldCount = acc.count
        for (let oldV = 0; oldV < oldCount; oldV++) {
          const newV = remap[oldV]
          if (newV !== 0xffffffff && newV < uniqueCount) {
            dst.set(src.subarray(oldV * stride, oldV * stride + elemSize), newV * paddedStride)
          }
        }
        bvData[acc.bufferView] = dst
        acc.count = uniqueCount
        bv.byteLength = dst.byteLength
        bv.byteStride = paddedStride
        bvMeta[acc.bufferView] = { kind: 'attributes', stride: paddedStride, count: uniqueCount }
      }
      reorderedPrims++
    }
  }

  // Handle any non-indexed attributes if present
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      for (const accIdx of Object.values(prim.attributes || {})) {
        const acc = json.accessors[accIdx]
        if (bvMeta[acc.bufferView].kind !== 'raw') continue
        const bv = json.bufferViews[acc.bufferView]
        const elemSize = COMP_BYTES[acc.componentType] * TYPE_COMPS[acc.type]
        const stride = bv.byteStride || elemSize
        const paddedStride = pad4(stride)
        if (paddedStride !== stride) {
          const src = bvData[acc.bufferView]
          const dst = new Uint8Array(acc.count * paddedStride)
          for (let i = 0; i < acc.count; i++) {
            dst.set(src.subarray(i * stride, i * stride + elemSize), i * paddedStride)
          }
          bvData[acc.bufferView] = dst
        }
        bv.byteLength = bvData[acc.bufferView].byteLength
        bv.byteStride = paddedStride
        bvMeta[acc.bufferView] = { kind: 'attributes', stride: paddedStride, count: acc.count }
      }
    }
  }

  // Step 2: Rebuild BIN chunk (buffer 0) + virtual fallback buffer (buffer 1)
  const chunks = []
  let binOffset = 0
  let fallbackOffset = 0
  let statsRawGeom = 0
  let statsCompGeom = 0
  let statsImg = 0
  let verifiedViews = 0

  function appendBin(u8) {
    const start = binOffset
    chunks.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength))
    binOffset += u8.byteLength
    const p = (4 - (binOffset % 4)) % 4
    if (p) {
      chunks.push(Buffer.alloc(p, 0))
      binOffset += p
    }
    return start
  }

  for (let i = 0; i < json.bufferViews.length; i++) {
    const bv = json.bufferViews[i]
    const meta = bvMeta[i]
    const data = bvData[i]

    if (meta.kind === 'attributes' || meta.kind === 'indices') {
      const mode = meta.kind === 'attributes' ? 'ATTRIBUTES' : 'TRIANGLES'
      const encoded = MeshoptEncoder.encodeGltfBuffer(data, meta.count, meta.stride, mode, 0)

      // Immediate roundtrip check with Three.js MeshoptDecoder
      const check = new Uint8Array(meta.count * meta.stride)
      MeshoptDecoder.decodeGltfBuffer(check, meta.count, meta.stride, encoded, mode)
      if (check.byteLength !== data.byteLength) {
        throw new Error(`Meshopt decode length mismatch on bufferView ${i}`)
      }
      if (mode === 'ATTRIBUTES') {
        for (let b = 0; b < data.byteLength; b++) {
          if (check[b] !== data[b]) throw new Error(`Meshopt decode byte mismatch on attr bufferView ${i} @${b}`)
        }
      }
      verifiedViews++

      statsRawGeom += data.byteLength
      statsCompGeom += encoded.byteLength

      const compOffset = appendBin(encoded)
      bv.buffer = 1
      bv.byteOffset = fallbackOffset
      bv.byteLength = data.byteLength
      if (mode === 'TRIANGLES') delete bv.byteStride
      else bv.byteStride = meta.stride
      bv.extensions = {
        EXT_meshopt_compression: {
          buffer: 0,
          byteOffset: compOffset,
          byteLength: encoded.byteLength,
          byteStride: meta.stride,
          count: meta.count,
          mode,
        },
      }
      fallbackOffset = pad4(fallbackOffset + data.byteLength)
    } else {
      const off = appendBin(data)
      bv.buffer = 0
      bv.byteOffset = off
      bv.byteLength = data.byteLength
      if (meta.kind === 'image') statsImg += data.byteLength
    }
  }

  const newBin = Buffer.concat(chunks)
  json.buffers = [
    { byteLength: newBin.byteLength },
    {
      byteLength: fallbackOffset,
      extensions: { EXT_meshopt_compression: { fallback: true } },
    },
  ]

  const used = new Set(json.extensionsUsed || [])
  const req = new Set(json.extensionsRequired || [])
  used.add('EXT_meshopt_compression')
  req.add('EXT_meshopt_compression')
  json.extensionsUsed = [...used]
  json.extensionsRequired = [...req]

  const outGlb = writeGlb(json, newBin)
  fs.writeFileSync(outPath, outGlb)

  const gz = zlib.gzipSync(outGlb, { level: 9 })
  fs.writeFileSync(`${outPath}.gz`, gz)

  const br = zlib.brotliCompressSync(outGlb, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: outGlb.length,
    },
  })
  fs.writeFileSync(`${outPath}.br`, br)

  const dt = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`[compress_glb_meshopt] DONE in ${dt}s (reordered ${reorderedPrims} prims, verified ${verifiedViews} views)`)
  console.log(`  geometry: ${(statsRawGeom / 1e6).toFixed(2)} MB -> ${(statsCompGeom / 1e6).toFixed(2)} MB (${(statsCompGeom / statsRawGeom * 100).toFixed(1)}%) | images: ${(statsImg / 1e6).toFixed(2)} MB`)
  console.log(`  GLB: ${(rawGlb.length / 1e6).toFixed(2)} MB -> ${(outGlb.length / 1e6).toFixed(2)} MB | GZIP: ${(gz.length / 1e6).toFixed(2)} MB | BROTLI: ${(br.length / 1e6).toFixed(2)} MB`)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
