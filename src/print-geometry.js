import * as T from 'three'

// Keep the model in its original Y-up space. No camera, grid or preview scale
// participates in measurement or export. Cutaway walls still count.
export function inspectModel(root) {
  root.updateWorldMatrix(true,true)
  const box = new T.Box3(), draws = []
  let triangles = 0
  function visit(node) {
    if (!node.visible && !node.userData.printAlways) return
    if (node.isMesh) {
      const g = node.geometry
      const count = g.index?.count ?? g.attributes.position.count
      if (count % 3) throw Error('模型含有不完整的三角面')
      if (!g.boundingBox) g.computeBoundingBox()
      const instances = node.isInstancedMesh ? node.count : 1
      triangles += instances * count / 3
      if (triangles > 2500000) throw Error('模型过大，请减少选中的部件')
      for (let i=0; i<instances; i++) {
        const matrix = node.matrixWorld.clone()
        if (node.isInstancedMesh) {
          const instance = new T.Matrix4()
          node.getMatrixAt(i,instance)
          matrix.multiply(instance)
        }
        box.union(g.boundingBox.clone().applyMatrix4(matrix))
        draws.push({g,matrix,material:node.material,count})
      }
    }
    node.children.forEach(visit)
  }
  visit(root)
  const {x,y,z} = box.getSize(new T.Vector3())
  if (![x,y,z].every(v=>Number.isFinite(v) && v>0)) throw Error('模型缺少有效的实体尺寸')
  return {box,draws,triangles,dims:[x,z,y],length:Math.max(x,y,z)}
}

// Only flatten on export. Bounds of rotated boxes are conservative, so use
// the actual transformed vertices for the final fit to the requested mm.
export function printTriangles(root, mm, color = false) {
  const {draws,triangles} = inspectModel(root)
  const points = new Float32Array(triangles*9)
  const colors = color ? new Uint32Array(triangles) : null
  const v = new T.Vector3(), tint = new T.Color(), bounds = new T.Box3()
  let cursor = 0
  for (const {g,matrix,material,count} of draws) {
    const mirrored = matrix.determinant()<0
    let group = 0
    for (let i=0;i<count;i+=3) {
      if (colors) {
        while (group+1<g.groups.length && i>=g.groups[group+1].start) group++
        const mat = Array.isArray(material) ? material[g.groups[group]?.materialIndex ?? 0] : material
        tint.set(mat?.color ?? 0xffffff)
        if (g.attributes.color) {
          const idx = g.index ? g.index.getX(i) : i
          tint.multiply(new T.Color().fromBufferAttribute(g.attributes.color,idx))
        }
        colors[cursor/9] = tint.getHex()
      }
      for (let k=0;k<3;k++) {
        const slot = i+(mirrored ? 2-k : k)
        v.fromBufferAttribute(g.attributes.position,g.index ? g.index.getX(slot) : slot).applyMatrix4(matrix)
        v.set(v.x,-v.z,v.y)
        bounds.expandByPoint(v)
        v.toArray(points,cursor)
        cursor+=3
      }
    }
  }
  const dims = bounds.getSize(v).toArray()
  if (!dims.every(d=>Number.isFinite(d) && d>0)) throw Error('无法计算模型尺寸')
  const scale = mm/Math.max(...dims)
  for (let i=0;i<points.length;i+=3) {
    v.fromArray(points,i).sub(bounds.min).multiplyScalar(scale).toArray(points,i)
  }
  return {points,colors,dims:dims.map(d=>d*scale)}
}
