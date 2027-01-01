// Authentic DJI / Betaflight FPV Goggles OSD Renderer
import * as T from 'three'

const _euler = new T.Euler(0, 0, 0, 'YXZ')

export function drawBetaflightOsd(ctx, w, h, drone, { nextGate, inC8, sticks, gamepadName, freestyleScore, trickBanner }) {
  ctx.clearRect(0, 0, w, h)
  _euler.setFromQuaternion(drone.quat, 'YXZ')
  const pitch = _euler.x
  const yaw = _euler.y
  const roll = _euler.z
  const speed = drone.vel.length()

  // Subtle FPV goggle lens vignette & deep-indoor signal grain
  const grad = ctx.createRadialGradient(w / 2, h / 2, h * 0.34, w / 2, h / 2, w * 0.62)
  grad.addColorStop(0, 'rgba(0,0,0,0)')
  grad.addColorStop(1, 'rgba(2,8,16,0.44)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  // High-speed motion edge streaks (> 60 km/h)
  if (speed > 16) {
    const alpha = Math.min(0.4, (speed - 16) * 0.015)
    ctx.strokeStyle = `rgba(210, 245, 255, ${alpha})`
    ctx.lineWidth = 1.5
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + (performance.now() * 0.0005)
      ctx.beginPath()
      ctx.moveTo(w / 2 + Math.cos(a) * w * 0.36, h / 2 + Math.sin(a) * h * 0.36)
      ctx.lineTo(w / 2 + Math.cos(a) * w * 0.52, h / 2 + Math.sin(a) * h * 0.52)
      ctx.stroke()
    }
  }

  ctx.strokeStyle = 'rgba(126, 242, 205, 0.82)'
  ctx.fillStyle = 'rgba(225, 255, 246, 0.94)'
  ctx.lineWidth = 2

  // Artificial Horizon + Pitch Ladder
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.rotate(-roll)
  const py = pitch * 210
  ctx.beginPath()
  ctx.moveTo(-118, py); ctx.lineTo(-34, py)
  ctx.moveTo(34, py); ctx.lineTo(118, py)
  for (const deg of [-20, -10, 10, 20]) {
    const ly = py - T.MathUtils.degToRad(deg) * 210
    ctx.moveTo(-46, ly); ctx.lineTo(-24, ly)
    ctx.moveTo(24, ly); ctx.lineTo(46, ly)
  }
  ctx.stroke()
  ctx.restore()

  // Center FPV Crosshair
  ctx.beginPath()
  ctx.moveTo(w / 2 - 18, h / 2); ctx.lineTo(w / 2 - 7, h / 2)
  ctx.moveTo(w / 2 + 7, h / 2); ctx.lineTo(w / 2 + 18, h / 2)
  ctx.moveTo(w / 2, h / 2 - 12); ctx.lineTo(w / 2, h / 2 - 5)
  ctx.stroke()

  // Next gate direction chevron + distance
  if (nextGate) {
    const dx = nextGate.x - drone.pos.x, dz = nextGate.z - drone.pos.z
    const targetYaw = Math.atan2(-dx, -dz)
    let rel = targetYaw - yaw
    rel = Math.atan2(Math.sin(rel), Math.cos(rel))
    const cx = w / 2 + Math.max(-200, Math.min(200, -rel * 155))
    ctx.fillStyle = nextGate.indoor ? '#22d3ee' : '#fbbf24'
    ctx.beginPath()
    ctx.moveTo(cx, 92); ctx.lineTo(cx - 9, 106); ctx.lineTo(cx + 9, 106); ctx.closePath(); ctx.fill()
    ctx.font = 'bold 14px "Consolas",monospace'
    ctx.textAlign = 'center'
    const distM = Math.round(Math.hypot(dx, nextGate.y - drone.pos.y, dz))
    ctx.fillText(`NEXT: ${nextGate.label} [${distM}m]`, w / 2, h - 76)
  }

  // Left Betaflight Telemetry Column
  ctx.font = 'bold 13px "Consolas",monospace'
  ctx.textAlign = 'left'
  const cellV = (drone.battery / 6).toFixed(2)
  ctx.fillStyle = drone.battery < 21 ? '#ff7b70' : '#8ef7d4'
  ctx.fillText(`6S ${drone.battery.toFixed(1)}V (${cellV}V/C)`, 22, h - 148)
  ctx.fillText(`mAh ${Math.round(drone.mah)}  THR ${Math.round(drone.throttle * 100)}%`, 22, h - 130)
  ctx.fillText(`G ${drone.gForce.toFixed(1)}G  LQ ${inC8 ? '88%' : '99%'}  ${drone.mode.toUpperCase()}`, 22, h - 112)
  if (gamepadName) ctx.fillText(`TX: ${gamepadName.slice(0, 18)}`, 22, h - 94)

  // Right Real-time Dual-Stick Visualizer (Mode 2)
  const drawStickBox = (bx, by, sx, sy, label) => {
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'
    ctx.lineWidth = 1.2
    ctx.strokeRect(bx, by, 48, 48)
    ctx.fillStyle = '#38bdf8'
    ctx.beginPath()
    ctx.arc(bx + 24 + sx * 20, by + 24 - sy * 20, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = 'rgba(200,235,245,0.75)'
    ctx.font = '10px monospace'
    ctx.textAlign = 'center'
    ctx.fillText(label, bx + 24, by + 60)
  }
  drawStickBox(w - 132, h - 154, -sticks.yaw, sticks.throttle * 2 - 1, 'THR/YAW')
  drawStickBox(w - 74, h - 154, sticks.roll, sticks.pitch, 'PIT/ROL')

  // C8-4F Indoor Alert & Freestyle Trick Badge
  if (inC8) {
    ctx.fillStyle = '#22d3ee'
    ctx.font = 'bold 19px "Consolas",monospace'
    ctx.textAlign = 'center'
    ctx.fillText('● INSIDE C8-4F 室内穿窗飞行中 ●', w / 2, 134)
  } else if (trickBanner) {
    ctx.fillStyle = '#fbbf24'
    ctx.font = 'bold 18px "Consolas",monospace'
    ctx.textAlign = 'center'
    ctx.fillText(`⚡ ${trickBanner}  (花飞分 ${freestyleScore})`, w / 2, 134)
  }
}
