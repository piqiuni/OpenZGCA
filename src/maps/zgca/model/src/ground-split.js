export function isNearCampusTriangle(pts, i) {
  for (let k = 0; k < 6; k += 2) {
    const x = pts[i + k]
    const z = pts[i + k + 1]
    if (x >= -280 && x <= 340 && z >= -240 && z <= 160) return true
  }
  return false
}

export function splitGroundLayers(layers) {
  const core = []
  const deferred = []
  for (const [kind, color, height, pts] of layers) {
    if (kind === 'road') {
      core.push([kind, color, height, pts])
      continue
    }
    const near = []
    const far = []
    for (let i = 0; i < pts.length; i += 6) {
      const target = isNearCampusTriangle(pts, i) ? near : far
      target.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], pts[i + 4], pts[i + 5])
    }
    if (near.length) core.push([kind, color, height, near])
    if (far.length) deferred.push([kind, color, height, far])
  }
  return { core, deferred }
}
