import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'

// Keep shared edges across colour boundaries; splitting by finish can turn a
// single watertight wall or engraved nameplate into many open fragments.
export function encode3mf(points, colors) {
  const groups = new Map()
  for (let i=0;i<points.length;i+=9) {
    const rgb = colors?.[i/9] ?? 0xffffff
    if (!groups.has(rgb)) groups.set(rgb,groups.size)
  }
  const bases = []
  for (const rgb of groups.keys()) {
    const hex = '#'+rgb.toString(16).padStart(6,'0').toUpperCase()
    bases.push(`<base name="${hex}" displaycolor="${hex}"/>`)
  }
  let mesh
  {
    const vertices = [], faces = [], indices = new Map()
    const ids = []
    for (let offset=0;offset<points.length;offset+=9) {
      for (let j=0;j<3;j++) {
        const i = offset+j*3
        const x = +points[i].toFixed(5), y = +points[i+1].toFixed(5), z = +points[i+2].toFixed(5)
        const key = `${x},${y},${z}`
        if (!indices.has(key)) {
          indices.set(key,vertices.length)
          vertices.push(`<vertex x="${x}" y="${y}" z="${z}"/>`)
        }
        ids[j] = indices.get(key)
      }
      const [a,b,c] = ids
      const index=groups.get(colors?.[offset/9] ?? 0xffffff)
      if (a!==b && a!==c && b!==c) faces.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${index?` pid="1" p1="${index}"`:''}/>`)
    }
    if (!faces.length) throw Error('模型没有有效三角面')
    mesh=`<mesh><vertices>${vertices.join('')}</vertices><triangles>${faces.join('')}</triangles></mesh>`
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="zh-CN" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><basematerials id="1">${bases.join('')}</basematerials>
<object id="2" type="model" name="OpenZGCA" pid="1" pindex="0">${mesh}</object></resources>
<build><item objectid="2"/></build></model>`
  return zipSync({
    '[Content_Types].xml': strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    '_rels/.rels': strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    '3D/3dmodel.model': strToU8(xml),
  },{level:3})
}
