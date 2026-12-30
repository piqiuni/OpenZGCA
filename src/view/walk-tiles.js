import * as T from 'three'

// Overview meshes span entire districts. Keep their packed vertex buffers,
// partition only triangle indices so each camera can cull its own tiles.
function partition(geometry, simplify) {
  const p = geometry.attributes.position.array, src = geometry.index.array
  const bins = new Map(), owners = new Uint32Array(src.length/3)
  const cells = []
  for (let i=0; i<src.length; i+=3) {
    const a=3*src[i], b=3*src[i+1], c=3*src[i+2]
    const x=Math.floor((p[a]+p[b]+p[c])/96)
    const z=Math.floor((p[a+2]+p[b+2]+p[c+2])/96)
    const key=x*65536+z
    let cell=bins.get(key)
    if (!cell) {
      cell={id:cells.length,count:0}
      bins.set(key,cell)
      cells.push(cell)
    }
    owners[i/3]=cell.id
    cell.count+=3
  }
  // Sparse outer cells are cheaper as a single draw.
  const outer={count:0}
  for (const cell of cells) if (cell.count<1800) {
    cells[cell.id]=outer
    outer.count+=cell.count
  }
  const tiles=[...new Set(cells)]
  if (tiles.length<2) return []
  for (const cell of tiles) {
    cell.indices=new src.constructor(cell.count)
    cell.offset=0
  }
  for (let i=0; i<src.length; i+=3) {
    const cell=cells[owners[i/3]], dst=cell.indices, j=cell.offset
    dst[j]=src[i]; dst[j+1]=src[i+1]; dst[j+2]=src[i+2]
    cell.offset+=3
  }
  return tiles.map(({indices})=>{
    const g=new T.BufferGeometry()
    for (const [key,attr] of Object.entries(geometry.attributes)) g.setAttribute(key,attr)
    g.setIndex(new T.BufferAttribute(indices,1))
    const box=new T.Box3(), point=new T.Vector3()
    for (let i=0;i<indices.length;i++) box.expandByPoint(point.fromArray(p,3*indices[i]))
    g.boundingBox=box
    g.boundingSphere=box.getBoundingSphere(new T.Sphere())
    if (!simplify) return g
    // Beyond 90 m retain the silhouettes but skip tiny fittings. Do not
    // simplify long thin rails or paving, where holes would be visible.
    const small = []
    for (let i=0; i<indices.length; i+=3) {
      const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3
      if (Math.max(Math.abs(p[a]-p[b]),Math.abs(p[a]-p[c]),
        Math.abs(p[a+1]-p[b+1]),Math.abs(p[a+1]-p[c+1]),
        Math.abs(p[a+2]-p[b+2]),Math.abs(p[a+2]-p[c+2]))<.17) small.push(i)
    }
    if (small.length*3>indices.length*.08) {
      let tail=indices.length
      for (let i=small.length-1;i>=0;i--) {
        tail-=3
        const j=small[i]
        for (let k=0;k<3;k++) {
          const v=indices[tail+k];indices[tail+k]=indices[j+k];indices[j+k]=v
        }
      }
      g.userData.farCount=tail
    }
    return g
  })
}

export function createWalkTiles() {
  const tiled=new Map()
  const levels=[]
  return {
    update(eye) {
      for (const g of levels) {
        const distance=g.boundingBox.distanceToPoint(eye)
        if (distance>105) g.drawRange.count=g.userData.farCount
        else if (distance<92) g.drawRange.count=Infinity
      }
    },
    sync(mesh) {
      if (tiled.has(mesh)) {
        for (const tile of tiled.get(mesh).tiles) tile.material=mesh.material
        return
      }
      if (!['solid','pave','leaf','glass'].includes(mesh.userData.kind) ||
          !mesh.geometry.index || mesh.geometry.index.count<90000 || mesh.isInstancedMesh) return
      const tiles=partition(mesh.geometry,mesh.userData.kind==='solid').map(g=>{
        if (g.userData.farCount!==undefined) levels.push(g)
        const tile=new T.Mesh(g,mesh.material)
        tile.castShadow=mesh.castShadow
        tile.receiveShadow=mesh.receiveShadow
        tile.renderOrder=mesh.renderOrder
        tile.matrixAutoUpdate=false
        mesh.add(tile)
        return tile
      })
      tiled.set(mesh,{tiles,mask:mesh.layers.mask})
      if (tiles.length) mesh.layers.disableAll()
    },
    dispose() {
      for (const [mesh,{tiles,mask}] of tiled) {
        mesh.layers.mask=mask
        for (const tile of tiles) {
          tile.removeFromParent()
          // Do not release attributes owned by the original overview geometry.
          for (const key of Object.keys(tile.geometry.attributes)) tile.geometry.deleteAttribute(key)
          tile.geometry.dispose()
        }
      }
      tiled.clear()
      levels.length=0
    },
  }
}
