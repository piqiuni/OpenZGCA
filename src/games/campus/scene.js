import * as T from 'three'

function mesh(parent, geometry, color, x, y, z) {
  const item = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: .43, metalness: .16 }))
  item.position.set(x, y, z)
  parent.add(item)
  return item
}

export function drone(scene) {
  const body = new T.Group()
  mesh(body, new T.CapsuleGeometry(.88, 1.65, 6, 20), 0xff591f, 0, 0, 0).rotation.x = Math.PI / 2
  mesh(body, new T.SphereGeometry(.8), 0x152337, 0, .25, -.88).scale.set(1, .94, 1.16)
  mesh(body, new T.BoxGeometry(.92, .15, .42), 0xfff6e1, 0, .85, .45)
  const rotors = []
  for (const x of [-2.25, 2.25]) {
    for (const z of [-1.8, 1.8]) {
      mesh(body, new T.BoxGeometry(2.9, .34, .39), 0x172338, x / 2, 0, z / 2).rotation.y = -Math.sign(x * z) * .68
      mesh(body, new T.TorusGeometry(1.21, .13, 8, 36), 0x182e43, x, .12, z).rotation.x = Math.PI / 2
      mesh(body, new T.CylinderGeometry(.27, .32, .48, 16), 0xff6332, x, .14, z)
      const blade = mesh(body, new T.BoxGeometry(2.19, .07, .24), 0xeaf6ff, x, .25, z)
      rotors.push(blade)
      const led = mesh(body, new T.SphereGeometry(.14, 8, 6), 0xffffff, x, .35, z)
      led.material.emissive.setHex(z < 0 ? 0x90fff5 : 0xff492b)
    }
  }
  body.userData.rotors = rotors
  scene.add(body)
  return body
}

export function beacon(scene, point, radius, ordered) {
  const group = new T.Group()
  const ring = mesh(group, new T.TorusGeometry(radius, .32, 10, 80), 0x16837b, 0, 0, 0)
  ring.material.emissiveIntensity = .65
  const outline = mesh(group, new T.TorusGeometry(radius - .56, .09, 6, 80), 0xfff9ce, 0, 0, 0)
  outline.rotation.x = Math.PI / 2
  outline.material.emissive.setHex(0xffe6ac)
  ring.rotation.x = Math.PI / 2
  const gem = mesh(group, new T.OctahedronGeometry(2.6), 0xffad1c, 0, 4.5, 0)
  gem.scale.y = 1.4
  gem.material.emissive.setHex(0x8f3300)
  gem.visible = !ordered
  group.position.set(point.x, 30, point.z)
  scene.add(group)
  return { group, gem, ring }
}

export function release(scene) {
  const resources = new Set()
  scene.traverse(item => {
    if (item.geometry) resources.add(item.geometry)
    for (const material of [item.material].flat()) {
      if (!material) continue
      resources.add(material)
      for (const field of Object.values(material)) if (field?.isTexture) resources.add(field)
    }
  })
  resources.forEach(resource => resource.dispose())
  scene.clear()
}
