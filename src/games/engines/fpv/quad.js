// High-detail 5-inch Carbon-Fiber Freestyle FPV Quadcopter 3D model
import * as T from 'three'

export function buildFpvQuad() {
  const root = new T.Group()
  const carbon = new T.MeshStandardMaterial({ color: 0x1b2028, roughness: 0.35, metalness: 0.55 })
  const anodize = new T.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.25, metalness: 0.8 })
  const copper = new T.MeshStandardMaterial({ color: 0xd97706, roughness: 0.3, metalness: 0.85 })
  const lipoMat = new T.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 })
  const propMat = new T.MeshStandardMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.55, side: T.DoubleSide, roughness: 0.2 })

  // Main carbon plates + standoffs
  const bottomPlate = new T.Mesh(new T.BoxGeometry(0.16, 0.012, 0.32), carbon)
  const topPlate = new T.Mesh(new T.BoxGeometry(0.14, 0.01, 0.28), carbon)
  topPlate.position.y = 0.068
  root.add(bottomPlate, topPlate)
  for (const [sx, sz] of [[-0.06, -0.11], [0.06, -0.11], [-0.06, 0.11], [0.06, 0.11]]) {
    const post = new T.Mesh(new T.CylinderGeometry(0.008, 0.008, 0.065, 8), anodize)
    post.position.set(sx, 0.034, sz)
    root.add(post)
  }

  // 6S LiPo battery pack + strap on top
  const bat = new T.Mesh(new T.BoxGeometry(0.095, 0.065, 0.16), lipoMat)
  bat.position.set(0, 0.108, 0.03)
  const strap = new T.Mesh(new T.BoxGeometry(0.105, 0.072, 0.035), new T.MeshStandardMaterial({ color: 0x111827 }))
  strap.position.set(0, 0.108, 0.03)
  // Action camera (GoPro style) tilted 25 deg at nose (-Z is forward)
  const gopro = new T.Mesh(new T.BoxGeometry(0.085, 0.062, 0.048), new T.MeshStandardMaterial({ color: 0x262b33, roughness: 0.4 }))
  gopro.position.set(0, 0.105, -0.105)
  gopro.rotation.x = 0.42
  const lens = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.02, 12), new T.MeshStandardMaterial({ color: 0x05080f, metalness: 0.9, roughness: 0.08 }))
  lens.rotation.x = Math.PI / 2
  lens.position.set(0, 0.105, -0.132)
  // Glowing rear LED bar
  const led = new T.Mesh(new T.BoxGeometry(0.11, 0.016, 0.012), new T.MeshBasicMaterial({ color: 0xff3b5c }))
  led.position.set(0, 0.036, 0.162)
  root.add(bat, strap, gopro, lens, led)

  // 4 Carbon X-Arms + Brushless Motors + Spinning Tri-Blade Prop Disks
  const props = []
  const armCoords = [[-0.22, -0.21, -1], [0.22, -0.21, 1], [-0.22, 0.21, 1], [0.22, 0.21, -1]]
  for (const [ax, az, dir] of armCoords) {
    const len = Math.hypot(ax, az)
    const arm = new T.Mesh(new T.BoxGeometry(0.032, 0.012, len), carbon)
    arm.position.set(ax * 0.5, 0.0, az * 0.5)
    arm.rotation.y = Math.atan2(ax, az)
    const bell = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 0.036, 12), anodize)
    bell.position.set(ax, 0.026, az)
    const coil = new T.Mesh(new T.CylinderGeometry(0.026, 0.026, 0.018, 12), copper)
    coil.position.set(ax, 0.022, az)

    const propGrp = new T.Group()
    propGrp.position.set(ax, 0.048, az)
    const blurDisk = new T.Mesh(new T.RingGeometry(0.02, 0.145, 24), propMat)
    blurDisk.rotation.x = -Math.PI / 2
    propGrp.add(blurDisk)
    for (let b = 0; b < 3; b++) {
      const blade = new T.Mesh(new T.BoxGeometry(0.022, 0.004, 0.14), propMat)
      blade.rotation.y = (b * Math.PI * 2) / 3
      blade.position.set(Math.sin(blade.rotation.y) * 0.07, 0, Math.cos(blade.rotation.y) * 0.07)
      propGrp.add(blade)
    }
    root.add(arm, bell, coil, propGrp)
    props.push({ mesh: propGrp, dir })
  }

  root.scale.setScalar(1.45) // clear silhouette in chase view
  root.userData.props = props
  return root
}
