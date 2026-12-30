const eyeHeight = 1.68
const maxStep = .10

export function createFirstPersonMotion(reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')) {
  let vx, vz, phase, stride, speed, eyeFloor, settling
  function reset(ground = 0) {
    vx = vz = phase = stride = speed = 0
    eyeFloor = ground
    settling = false
  }
  reset()

  function step(dt, keys, yaw, player, ground, surfaceAt) {
    if (dt <= 0) return ground
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'))
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'))
    const running = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const pace = (running ? 3.75 : 1.62) / Math.max(1,Math.hypot(forward,side))
    const sin = Math.sin(yaw), cos = Math.cos(yaw)
    const targetX = (side*cos - forward*sin)*pace
    const targetZ = (-side*sin - forward*cos)*pace
    // Integrate the exponential velocity curve over the entire frame, including on slow devices.
    const rate = forward || side ? 9 : 16
    const blend = 1 - Math.exp(-rate*dt)
    const dx = targetX*dt + (vx-targetX)*blend/rate
    const dz = targetZ*dt + (vz-targetZ)*blend/rate
    vx += (targetX-vx)*blend
    vz += (targetZ-vz)*blend
    if (Math.abs(vx) < .001) vx = 0
    if (Math.abs(vz) < .001) vz = 0

    const startX = player.x, startZ = player.z
    const steps = Math.ceil(Math.hypot(dx,dz)/maxStep)
    // The map resolves overlapping floors from the actual feet, never the damped camera.
    function move(x,z) {
      const height = surfaceAt(x,z,ground)
      if (!Number.isFinite(height) || Math.abs(height-ground) > .6) return false
      player.x = x
      player.z = z
      ground = height
      return true
    }
    for (let i=0; i<steps; i++) {
      const x = player.x + dx/steps, z = player.z + dz/steps
      if (move(x,z)) continue
      if (!dz || !move(x,player.z)) vx = 0
      if (!dx || !move(player.x,z)) vz = 0
    }

    const distance = Math.hypot(player.x-startX,player.z-startZ)
    speed = distance/dt
    const stepLength = .74 + Math.max(0,speed-1.62)*.21
    phase = (phase + distance*Math.PI/stepLength) % (2*Math.PI)
    stride += (Math.min(1,speed/1.62)-stride) * (1-Math.exp(-14*dt))
    if (stride < .001) stride = 0
    eyeFloor += (ground-eyeFloor) * (1-Math.exp(-15*dt))
    settling = Math.abs(ground-eyeFloor) > .0005
    if (!settling) eyeFloor = ground
    return ground
  }

  function applyCamera(camera, player, yaw, pitch) {
    const amount = reduced?.matches ? 0 : stride
    const sway = Math.sin(phase)*amount
    const bob = Math.cos(phase*2)*amount
    camera.position.set(
      player.x + Math.cos(yaw)*sway*.019,
      eyeFloor + eyeHeight - bob*.017,
      player.z - Math.sin(yaw)*sway*.019,
    )
    camera.rotation.set(pitch + bob*.0016,yaw,sway*.003,'YXZ')
  }

  return {
    reset, step, applyCamera,
    get moving() { return Boolean(vx || vz || stride || settling) },
    get phase() { return phase },
    get stride() { return stride },
    get speed() { return speed },
  }
}
