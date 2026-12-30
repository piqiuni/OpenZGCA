const offsets = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }

export function neighbor(index, direction, width, height = width) {
  const [dx, dy] = offsets[direction]
  const x = index % width + dx
  const y = Math.floor(index / width) + dy
  return x < 0 || x >= width || y < 0 || y >= height ? null : y * width + x
}

export function cross(index, width) {
  return [index, ...Object.keys(offsets).map(dir => neighbor(index, dir, width))].filter(i => i !== null)
}

export function toggleLights(lights, index, width) {
  for (const i of cross(index, width)) lights[i] = !lights[i]
}

export function createDelivery(rows) {
  const width = rows[0].length
  const map = rows.join('')
  let player = map.indexOf('@')
  let crate = map.indexOf('$')
  const target = map.indexOf('*')
  if (rows.some(row => row.length !== width) || [player, crate, target].includes(-1)) {
    throw new Error('地图必须是矩形，且包含人物、包裹与目的地')
  }
  const history = []
  const free = i => i !== null && map[i] !== '#'
  return {
    map, width, target,
    get player() { return player },
    get crate() { return crate },
    get steps() { return history.length },
    get complete() { return crate === target },
    undo() {
      if (history.length) [player, crate] = history.pop()
    },
    move(direction) {
      const next = neighbor(player, direction, width, rows.length)
      if (!free(next)) return false
      const pushed = next === crate ? neighbor(crate, direction, width, rows.length) : crate
      if (!free(pushed)) return false
      history.push([player, crate])
      player = next
      crate = pushed
      return true
    },
  }
}
