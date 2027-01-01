import { height, clamp, FINISH } from './terrain.js';
import { lineX } from './course.js';
import { STEP, carveRate } from './physics.js';

const { abs, min, max, sin, cos, atan2, hypot, PI } = Math;
const airForecasts = new WeakMap();

// Air controls change pose, never the centre-of-mass trajectory. A forward
// simulation only needs to run once per takeoff. Cache a timestamp so every
// call within a flight sees a stable rotation and grab window.
export function predictLanding(s) {
  if (s.grounded || s.crashed) return null;
  let forecast = airForecasts.get(s._airFrom);
  // A pop released just past the crest is still allowed. Its vertical
  // impulse changes the landing point after the first forecast was made.
  if (!forecast||forecast.popped!==s._popped) {
    let { x, d, y, vx, vd, vy } = s;
    let gap = s.height;
    const dt = STEP, horizon = Math.ceil(6 / dt);
    for (let i = 1; i <= horizon; i++) {
      const drag = 1 - .0017 * hypot(vx, vd, vy) * dt;
      vx *= drag;
      vd *= drag;
      vy *= drag;
      const nx = x + vx * dt, nd = d + vd * dt;
      const ny = y + (vy - .5 * 9.81 * dt) * dt;
      const nextGap = ny - height(nx, nd);
      if (nextGap <= 0 || i === horizon) {
        const f = clamp(gap / (gap - nextGap) || 0);
        forecast = {
          popped:s._popped,
          x: x + (nx - x) * f, d: d + (nd - d) * f,
          y: y + (ny - y) * f, t: s.t + (i - 1 + f) * dt
        };
        if (s._airFrom) airForecasts.set(s._airFrom, forecast);
        break;
      }
      x = nx;
      d = nd;
      y = ny;
      vy -= 9.81 * dt;
      gap = nextGap;
    }
  }
  return { x: forecast.x, d: forecast.d, y: forecast.y, time: max(0, forecast.t - s.t) };
}

const moves = ['safety', 'mute', 'shifty', 'tail', 'japan', 'spread', 'daffy'];
function fly(s, line, seed, tricks) {
  const jump = s._jump > 0 && s.airTime <= .16;
  if (!tricks) return { jump };
  const { time } = predictLanding(s);
  const airtime = time + s.airTime;
  const index = line.features.filter(f => f.d < s._airFrom.d + 8).length;
  const choice = abs(Math.floor(seed) + index + line.id * 3);
  const dir = choice % 2 ? 1 : -1;
  const flip = airtime > 1.28 && (choice % 4 === 2 || choice % 4 === 3);
  const halfTurns = flip && airtime < 1.85 ? 0 :
    min(6, Math.floor((airtime - .20) * 8.1 / PI));
  const spin = halfTurns > 0 && s.airTime < halfTurns * PI / 8.1;
  const grab = time > .30 && s.airTime > .12 && airtime > .73;
  return {
    spin: spin ? dir : 0,
    flip: flip && s.airTime < 2 * PI / 6.25 ? dir : 0,
    grab: grab ? moves[choice % moves.length] : '', jump
  };
}

// Add linked turns in open powder, returning to the inspected centre line
// for each commitment. This is only a target for steering. The pilot goes
// through the same physics inputs, gravity and snow changes as the player.
function path(line, d, seed) {
  let room = min(d / 42, (FINISH - d) / 52, 1);
  for (const f of line.features) room = min(room, abs(d - f.d) / 38);
  const t = clamp(room);
  return lineX(line, d) + (4.7 - line.id * .8) * t * t * (3 - 2 * t)
    * sin(d * .074 + seed * 1.47);
}

function steerTo(s, line, seed) {
  // Pure pursuit with a short preview for edge response. Width of the
  // preview grows with speed and shrinks while traversing the fall line.
  const ahead = clamp(s.vd * .83, 6, 18);
  const heading = atan2(path(line, s.d + ahead, seed) - s.x, ahead);
  const roll = carveRate(s);
  // A snowboard has to cross the flat base before it can change edges.
  const want = (heading - s.heading - roll * (s.board ? .14 : .048)) * max(2.2, 2 * s.vd / ahead)
    + (s.heading - atan2(-s.dx, max(.08, -s.dd))) * .31;
  const dir = want < 0 ? -1 : 1;
  let low = 0, high = 1;
  for (let i = 0; i < 7; i++) {
    const edge = (low + high) * .5;
    if (abs(carveRate(s, dir * edge)) < abs(want))
      low = edge;
    else high = edge;
  }
  return dir * (low + high) * .5;
}

export function autopilot(s, line, {
  speed = 19, noise = 0, seed = 1, tricks = true
} = {}) {
  if (s.crashed) return {};
  if (!s.grounded) return fly(s, line, seed, tricks);
  const next = line.features.find(f => f.d > s.d);
  const launch = next && (next.kind === 'lip' || next.kind === 'pillow');
  const lead = next ? (next.d - s.d - 1.6) / max(1, s.vd) : Infinity;
  const jump = launch && lead > 0 && lead < .39;
  const miss = noise * (.58 * sin(s.t * 2.9 + seed * 3.7)
    + .28 * cos(s.t * 7.5 + seed * 1.5) + .14 * sin(s.t * 14.4 - seed * 6.2));
  const steer = clamp(steerTo(s, line, seed) + miss, -1, 1);
  const delta = speed - s.speed + miss * 3;
  const brake = clamp((-delta - .30) * .14, 0, .61);
  const lean = clamp(delta * .36, -.36, .82);
  return { steer, lean, brake, jump: !!jump };
}
