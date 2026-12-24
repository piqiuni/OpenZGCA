// OpenZGCA accepts a static, self-contained subset of GLB 2.0 for the shared scene.
function reject(reason) {
  throw Object.assign(new Error(`GLB 校验失败：${reason}`), { status: 400 })
}

export async function validateGLB(file) {
  if (!file.name.toLowerCase().endsWith('.glb') || file.size < 36 || file.size > 32 * 1024 * 1024) {
    reject('请使用 32 MiB 以内的 GLB 模型')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const size = i => view.getUint32(i,true)
  const bin = 20 + size(12)
  if (size(0) !== 0x46546c67 || size(4) !== 2 || size(8) !== bytes.length || size(16) !== 0x4e4f534a ||
      bin % 4 || bin > bytes.length - 8 || size(bin + 4) !== 0x004e4942 || bin + 8 + size(bin) !== bytes.length) {
    reject('需要含 JSON 和 BIN 数据块的 glTF 2.0 文件')
  }
  let doc
  try { doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20,bin))) } catch { reject('JSON 无法解析') }
  const array = (key, max) => {
    const items = doc?.[key] ?? []
    if (!Array.isArray(items) || items.length > max || items.some(v => !v || typeof v !== 'object')) reject(`${key} 数量或格式异常`)
    return items
  }
  const buffers = array('buffers',1), views = array('bufferViews',8192), accessors = array('accessors',8192)
  const meshes = array('meshes',2048), nodes = array('nodes',4096), scenes = array('scenes',1)
  const images = array('images',64)
  const uint = value => Number.isSafeInteger(value) && value >= 0
  if (doc?.asset?.version !== '2.0' || !meshes.length || !scenes.length || !nodes.length || !buffers.length ||
      buffers[0].uri != null || !uint(buffers[0].byteLength) || buffers[0].byteLength > size(bin) ||
      doc.animations?.length || doc.skins?.length ||
      doc.extensionsRequired?.length || doc.extensionsUsed?.includes('EXT_mesh_gpu_instancing')) {
    reject('请导出单场景、静态、无压缩且不依赖外部资源的模型')
  }
  for (const v of views) {
    if (v.buffer !== 0 || !uint(v.byteOffset ?? 0) || !uint(v.byteLength) ||
        (v.byteOffset ?? 0) + v.byteLength > size(bin) || v.extensions) reject('缓冲区超出范围或使用了压缩扩展')
  }
  for (const a of accessors) {
    const v = views[a.bufferView]
    const componentWidth = ({5120:1,5121:1,5122:2,5123:2,5125:4,5126:4})[a.componentType]
    const width = componentWidth * ({SCALAR:1,VEC2:2,VEC3:3,VEC4:4})[a.type]
    if (!uint(a.bufferView) || !v || !width || a.sparse || !uint(a.count) || !a.count || !uint(a.byteOffset ?? 0) ||
        (v.byteStride !== undefined && (!Number.isInteger(v.byteStride) || v.byteStride < width ||
          v.byteStride > 252 || v.byteStride % componentWidth)) ||
        (a.byteOffset ?? 0) + (a.count - 1) * (v.byteStride || width) + width > v.byteLength) reject('顶点或索引格式异常')
  }
  let pixels = 0
  for (const image of images) {
    const view = views[image.bufferView]
    if (image.uri != null || !uint(image.bufferView) || !view || !['image/png','image/jpeg'].includes(image.mimeType)) {
      reject('纹理仅支持内嵌 PNG 或 JPEG')
    }
    const start = bin + 8 + (view.byteOffset || 0)
    const data = bytes.subarray(start, start + view.byteLength)
    const [w,h] = imageSize(data, image.mimeType)
    pixels += w * h
    if (!w || !h || w > 4096 || h > 4096 || pixels > 32 * 1024 * 1024) reject('单张贴图不得超过 4K，总像素不得超过 32 MP')
  }
  const visited = new Set()
  let triangles = 0, draws = 0
  function visit(index, depth) {
    const node = nodes[index]
    if (!uint(index) || !node || visited.has(index) || depth > 64 || node.extensions?.EXT_mesh_gpu_instancing) reject('场景层级无效')
    visited.add(index)
    if (node.mesh != null) {
      const parts = meshes[node.mesh]?.primitives
      if (!uint(node.mesh) || !Array.isArray(parts)) reject('缺少网格')
      for (const part of parts) {
        const pos = accessors[part?.attributes?.POSITION]
        const indexed = part?.indices != null
        const indices = indexed ? accessors[part.indices] : pos
        if (pos?.type !== 'VEC3' || pos?.componentType !== 5126 || !indices ||
            (indexed && (indices.type !== 'SCALAR' || ![5121,5123,5125].includes(indices.componentType))) ||
            (part.mode ?? 4) !== 4 || part.targets || part.extensions ||
            indices.count % 3 || ++draws > 1500) reject('请使用静态三角网格，绘制组不超过 1500 个')
        triangles += indices.count / 3
      }
    }
    if (node.children && !Array.isArray(node.children)) reject('节点格式异常')
    for (const child of node.children || []) visit(child, depth + 1)
  }
  if (!Array.isArray(scenes[0].nodes)) reject('场景没有根节点')
  for (const index of scenes[0].nodes) visit(index, 0)
  if (!triangles || triangles > 500000) reject('每次投稿需有 1 至 50 万个三角面')
  return { triangles, draws }
}

export function imageSize(data, mime) {
  const view = new DataView(data.buffer,data.byteOffset,data.length)
  if (mime === 'image/png' && data.length >= 24 && view.getUint32(0) === 0x89504e47) {
    return [view.getUint32(16),view.getUint32(20)]
  }
  if (mime === 'image/jpeg' && data.length > 10 && view.getUint16(0) === 0xffd8) {
    let offset = 2
    while (offset < data.length) {
      if (data[offset] !== 0xff) reject('无法识别内嵌纹理')
      while (offset < data.length && data[offset] === 0xff) offset++
      if (offset >= data.length) break
      const marker = data[offset++]
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
      if (marker === 0xd9 || marker === 0xda || offset + 2 > data.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > data.length) break
      if ([0xc0, 0xc1, 0xc2].includes(marker)) return [view.getUint16(offset+5),view.getUint16(offset+3)]
      offset += length
    }
  }
  reject('无法识别内嵌纹理')
}
