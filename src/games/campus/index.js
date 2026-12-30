import map from '../../maps/zgca/map.json' with { type: 'json' }

// Keep the public map's horizontal axes in metres. Indoor places can share X/Z.
export const landmarks = map.places.map(({ id, name, walk, target }) => ({
  id, name, x: walk?.[0] ?? target[0], z: walk?.[1] ?? target[2], elevation: walk?.[3] ?? 0,
}))

export function locate(point) {
  const place = typeof point === 'string' ? landmarks.find(item => item.id === point) : point
  if (!Number.isFinite(place?.x) || !Number.isFinite(place?.z)) {
    throw new TypeError(`无效的校园坐标或地标：${String(point)}`)
  }
  return { ...place }
}

export const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z)

export function createTriggers() {
  const zones = new Set()
  return {
    add(place, radius, enter, { once = true } = {}) {
      if (!(Number.isFinite(radius) && radius > 0)) throw new RangeError('触发半径必须为正数')
      const zone = { point: locate(place), radius, enter, once, inside: false }
      zones.add(zone)
      return () => zones.delete(zone)
    },
    update(player) {
      for (const zone of [...zones]) {
        if (!zones.has(zone)) continue
        const inside = distance(player, zone.point) <= zone.radius
        if (inside && !zone.inside) {
          if (zone.once) zones.delete(zone)
          zone.enter(zone.point)
        }
        zone.inside = inside
      }
    },
  }
}

export function createFlight({ spawn = 'gate', targets = [], ordered = false, speed = 28, radius = 9, seconds }) {
  if (![speed, radius, seconds ?? 1].every(n => Number.isFinite(n) && n > 0)) {
    throw new RangeError('速度、半径和时限必须为正数')
  }
  const origin = locate(spawn)
  const player = { x: origin.x, z: origin.z }
  const points = targets.map(locate)
  const pending = new Set(points)
  const triggers = createTriggers()
  let elapsed = 0, started = false, result = null
  const next = () => {
    let nearest
    for (const point of pending) {
      if (!nearest || distance(player, point) < distance(player, nearest)) nearest = point
      if (ordered) break
    }
    return nearest
  }
  function teleport(place) {
    const { x, z } = locate(place)
    Object.assign(player, { x, z })
  }
  function step(dt, x = 0, z = 0) {
    if (result) return
    const length = Math.hypot(x, z)
    if (length) started = true
    if (started) elapsed += dt
    if (seconds && elapsed >= seconds) {
      result = 'timeout'
      return
    }
    const advance = dt * speed / Math.max(1, length)
    player.x = Math.max(-1080, Math.min(1480, player.x + x * advance))
    player.z = Math.max(-680, Math.min(780, player.z + z * advance))
    triggers.update(player)
    const target = next()
    if (target && distance(player, target) <= radius) {
      pending.delete(target)
      if (!pending.size) result = 'complete'
    }
  }
  return {
    player, points, pending, next, teleport, step, trigger: triggers.add, radius, speed,
    get elapsed() { return elapsed },
    get result() { return result },
    get collected() { return points.length - pending.size },
  }
}

export async function mountCampus(ctx, options, customize) {
  const flight = createFlight(options)
  const { renderFlight } = await import('./view.js')
  if (!ctx.signal.aborted) return renderFlight(ctx, options, flight, customize)
}
