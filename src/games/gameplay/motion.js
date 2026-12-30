export function intersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function createSpawner(interval, spawn) {
  let remaining = 0
  if (!(interval > 0)) throw new Error('生成间隔必须大于零')
  return dt => {
    remaining -= dt
    while (remaining <= 0) {
      spawn()
      remaining += interval
    }
  }
}

export function createRun({ speed, jump, gravity, distance, obstacles }) {
  const player = { x: 90, y: 220, w: 32, h: 52 }
  let velocity = 0
  let traveled = 0
  let outcome = null
  const barriers = obstacles.map(x => ({ x, y: 234, w: 30, h: 38 }))
  return {
    player, barriers,
    get traveled() { return traveled },
    jump() {
      if (player.y !== 220 || outcome) return
      velocity = -jump
    },
    step(dt) {
      if (outcome) return outcome
      velocity += gravity * dt
      player.y = Math.min(220, player.y + velocity * dt)
      if (player.y === 220) velocity = 0
      traveled += speed * dt
      for (const barrier of barriers) {
        barrier.x -= speed * dt
        if (intersects(player, barrier)) outcome = 'hit'
      }
      if (!outcome && traveled >= distance) outcome = 'win'
      return outcome
    },
  }
}
