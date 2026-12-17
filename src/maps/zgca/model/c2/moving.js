import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { model } from '../src/geometry.js'

export const ease = (t) => t * t * (3 - 2 * t)
export function mount([x, z, a], y = 0) {
  const node = new T.Group()
  node.position.set(x, y, z)
  node.rotation.y = -a
  model.add(node)
  return node
}

// Batch all rigid parts that move together. The same mesh is shared across floors.
const solid = new T.MeshBasicMaterial({ vertexColors: true })
const glass = new T.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.27,
  depthWrite: false,
})
export function assembly(draw, finish = 'plain') {
  const pieces = [[], []]
  draw((x, y, z, w, h, d, c, clear = false) => {
    const geom = new T.BoxGeometry(w, h, d).translate(x, y + h * 0.5, z)
    const normals = geom.attributes.normal,
      positions = geom.attributes.position
    const tint = new T.Color('#' + c),
      colors = []
    for (let i = 0; i < normals.count; i++) {
      const factor =
        (0.86 + normals.getY(i) * 0.1 - Math.abs(normals.getX(i)) * 0.09) *
        (0.82 + 0.18 * Math.min(1, positions.getY(i) / 1.9))
      colors.push(tint.r * factor, tint.g * factor, tint.b * factor)
    }
    geom.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    pieces[Number(clear)].push(geom)
  })
  const root = new T.Group()
  for (const [i, parts] of pieces.entries()) {
    if (!parts.length) continue
    let mat = i ? glass : solid
    if (!i && finish !== 'plain') {
      mat = solid.clone()
      mat.customProgramCacheKey = () => 'c2-' + finish
      mat.onBeforeCompile = (s) => {
        s.vertexShader =
          'varying vec3 part;\n' +
          s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\npart=position;')
        const pattern =
          finish === 'wood'
            ? 'float grain = part.x*248.+.72*sin(part.y*3.+part.x*11.); diffuseColor.rgb *= .96+.033*sin(grain)+.025*sin(grain*2.73+part.y);'
            : 'float stripe = fract(sin(floor(part.y*810.)*12.9898)*43758.54); diffuseColor.rgb *= .96+.058*stripe+.084*sin(part.x*6.+part.z*5.);'
        s.fragmentShader =
          'varying vec3 part;\n' +
          s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + pattern)
      }
    }
    const mesh = new T.Mesh(mergeGeometries(parts), mat)
    mesh.name = 'C2 moving ' + finish
    root.add(mesh)
  }
  return root
}
