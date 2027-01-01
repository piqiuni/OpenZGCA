// Right-handed world positions are (x, y, -d). The integrator uses positive d
// downhill and the speed along the snow. Angles are radians, except the trick
// summary in a landing event. All side effects are confined to the rider state.
import { sample, height, HALF_WIDTH, clamp } from './terrain.js';
import { stoneHeight } from './outcrops.js';
import { brushContact } from './branches.js';
import { newSlab, updateSlab, PACKET_LIMIT } from './slab.js';
import { checkCorral } from './corral.js';

export const STEP = 1 / 120;
export const GRABS = ['mute', 'safety', 'tail', 'japan', 'shifty', 'spread', 'daffy'];
const G = 9.81, PI = Math.PI, TAU = 2 * PI;
const { sin, cos, atan, abs, min, max, sqrt } = Math;
const approach = (x, target, rate, dt) => x + (target - x) * min(1, rate * dt);
const axis = v => clamp(v || 0, -1, 1);
const sign = x => x < 0 ? -1 : 1;
const surfacePitch = (g, heading) => atan(g.dx * sin(heading) + g.dd * cos(heading));

// Effective running resistance, quadratic loss, lateral grip, vibration, spray.
const snow = {
  powder:  { drag: .52, aero: .0091, grip: 1.00, shake: .045, spray: 1.00 },
  tracked: { drag: .45, aero: .0085, grip:  .92, shake: .60,  spray:  .61 },
  crust:   { drag: .30, aero: .0070, grip:  .85, shake: .73,  spray:  .28 },
  ice:     { drag: .19, aero: .0061, grip:  .35, shake: .45,  spray:  .08 },
  rock:    { drag: 2.2, aero: .0220, grip:  .25, shake: 1,    spray:  .05 }
};

function sense(s) {
  const g = sample(s.x, s.d, s._ground);
  s.dx = g.dx;
  s.dd = g.dd;
  s.depth = g.depth;
  s.surface = g.surface;
  s.height = max(0, s.y - g.y);
  return g;
}

export function createState(x = 0, d = 0, speed = 0, heading = 0, board = false) {
  const s = {
    t: 0, x, d, y: height(x, d), heading, speed,
    board: !!board, flex: 0,
    grounded: true, edge: 0, skid: 0, switch: false,
    lean: 0, brake: 0, crouch: 0, compression: 0, wobble: 0,
    spray: 0, chatter: 0, sluff: [], sluffDanger: 0, sluffCut: 0, slab: newSlab(x, d),
    airTime: 0, maxHeight: 0, spin: 0, flip: 0, spinRate: 0, flipRate: 0,
    grab: '', previousGrab: '', grabBlend: 1, grabMix: 0, grabTime: 0, grabs: [], trick: '',
    crashed: false, crashTime: 0, crashStart: null, reason: '', finishSide: 0, events: [],
    lastLanding: null, timeSinceLand: 100,
    _ground: {}, _loose: 0, _under: 0, _sluffBias: 0, _nextHit: 0, _nextBrush: 0, _rock: 0,
    _probeGap: 0, _probeV: 0, _probeFlat: 0, _probeCos: 1, _jump: 0, _side: 1,
    _hold: 0, _best: '', _airFrom: null, _popped: false
  };
  s.pitch = surfacePitch(sense(s), heading);
  setVelocity(s, speed * cos(s.pitch), speed * sin(s.pitch));
  return s;
}

function setVelocity(s, horizontal, vertical) {
  s.vx = sin(s.heading) * horizontal;
  s.vd = cos(s.heading) * horizontal;
  s.vy = vertical;
}

function emit(s, type, detail) {
  const e = { type, t: s.t, x: s.x, d: s.d, y: s.y, speed: s.speed, ...detail };
  s.events.push(e);
  return e;
}

export function crash(s, reason = 'balance') {
  if (s.crashed) return;
  s.crashed = true;
  s.crashTime = 0;
  s.reason = reason;
  s.spray = s.compression = s.wobble = 1;
  // Loose equipment inherits the incoming trajectory, before the rider rebounds.
  s.crashStart = {
    x: s.x, d: s.d, y: s.y, vx: s.vx, vd: s.vd, vy: s.vy, speed: s.speed,
    heading: s.heading, pitch: s.pitch, edge: s.edge, skid: s.skid, switch: s.switch,
    spin: s.spin, flip: s.flip, spinRate: s.spinRate, flipRate: s.flipRate
  };
  s.vy += 2;
  emit(s, 'crash', { reason });
}

function ballistic(s, dt) {
  // A cross-slope launch can overshoot even the outermost banks. Ease
  // outward motion down at the boundary so contact never snaps us back.
  const limit = 2.2 * max(0, HALF_WIDTH - abs(s.x));
  if (s.x * s.vx > 0 && abs(s.vx) > limit) {
    s.vx = sign(s.vx) * limit;
    s.heading = Math.atan2(s.vx, s.vd);
  }
  s.x += s.vx * dt;
  s.d += s.vd * dt;
  s.y += (s.vy - .5 * G * dt) * dt;
  s.vy -= G * dt;
}

function tumble(s, dt) {
  s.crashTime += dt;
  ballistic(s, dt);
  const g = sense(s);
  s.grounded = s.y <= g.y;
  if (s.grounded) {
    s.y = g.y;
    const bounce = max(0, g.dx * s.vx + g.dd * s.vd - s.vy);
    const friction = max(0, 1 - 2.2 * dt - min(.24, bounce * .04));
    s.vx *= friction;
    s.vd *= friction;
    s.vy = s.vx * g.dx + s.vd * g.dd + (bounce > .9 ? .28 * bounce : 0);
  }
  s.speed = Math.hypot(s.vx, s.vy, s.vd);
  s.spray = clamp((1.4 - s.crashTime) * s.speed / 9);
}

// Impact is the component of velocity normal to the landing. A fast flight
// nearly parallel to the snow can land more gently than a short drop to flat.
// Generous margins give the player room to save an imperfect landing.
export function classifyLanding({
  impact, speed = 20, depth = .45, lean = 0, spinError = 0, flipError = 0,
  pitchError = 0, grabMix = 0, wobble = 0, board = false
}) {
  // A single broad edge catches sooner if it comes down sideways on firm
  // snow. Powder allows the base to smear the last few degrees of rotation.
  const tolerance = board ? .90 + .20 * depth : 1.06;
  const offAxis = Math.hypot(spinError / tolerance, flipError / .95);
  const nose = pitchError - (board ? .30 : .24) * lean;
  const load = impact + max(0, speed - 24) * .15
    + max(0, abs(nose) - .24) * 5 + wobble * 2.4 + offAxis * 2.5;
  if (grabMix > .62 || offAxis > 1 || abs(nose) > .98 || load > 13.8 + depth * 7)
    return 'crash';
  if (lean < -.56 || nose > .54 || offAxis > .60 || grabMix > .28 || wobble > .72)
    return 'back-seat';
  if (load > 7.6 + depth * 5.6 || abs(nose) > .39 || offAxis > .38 || lean > .87)
    return 'heavy';
  return 'stomped';
}

function trickName(spin, flip, grabs) {
  const parts = [];
  if (flip) {
    const count = abs(flip) / 360;
    parts.push((count === 2 ? 'Double ' : count > 2 ? count + '× ' : '')
      + (flip > 0 ? 'Backflip' : 'Front flip'));
  }
  if (spin) parts.push(String(abs(spin)));
  for (const g of grabs)
    parts.push(g === 'spread' ? 'Spread eagle' : g[0].toUpperCase() + g.slice(1));
  return parts.join(' + ');
}

function takeoff(s, pop) {
  s.grounded = false;
  s.airTime = s.maxHeight = 0;
  s._probeGap = 0;
  s._popped = pop > 0;
  s.vy += pop;
  s.speed = Math.hypot(s.vx, s.vy, s.vd);
  s._airFrom = emit(s, 'takeoff', { pop });
}

// Build angular momentum while held. On release, open out, then spot the
// nearest half-turn (full turn for flips) reachable with remaining momentum.
function turnInAir(angle, rate, input, top, interval, dt) {
  if (input) return approach(rate, input * top, 13, dt);
  const target = Math.round((angle + rate * .085) / interval) * interval;
  const delta = target - angle;
  // Spotting is a small correction. Releasing upside down cannot magically
  // reverse a somersault. Keep some momentum or actively finish the move.
  if (abs(delta) > 1.26) return approach(rate, 0, rate * delta < 0 ? 6 : 1.1, dt);
  return approach(rate, clamp(delta * 10, -top, top), 24, dt);
}

function tricks(s, input, dt) {
  s.spinRate = turnInAir(s.spin, s.spinRate, axis(input.spin), 8.1, PI, dt);
  s.flipRate = turnInAir(s.flip, s.flipRate, axis(input.flip), 6.25, TAU, dt);
  s.spin += dt * s.spinRate;
  s.flip += dt * s.flipRate;
  // Allow the hands to move between holds. This visual transition is
  // independent of grabMix, which measures the risk at touchdown.
  if (s.previousGrab) {
    s.grabBlend = min(1, s.grabBlend + 7 * dt);
    if (s.grabBlend === 1) s.previousGrab = '';
  }
  if (input.grab && (input.grab === s.grab || GRABS.includes(input.grab))) {
    if (s.grab !== input.grab) {
      if (s.grab) {
        s.previousGrab = s.grab;
        s.grabBlend = 0;
      }
      s.grab = input.grab;
      // A move change starts a new hold. Only opening out releases the ski.
      s._hold = 0;
    }
    s.grabMix = min(1, s.grabMix + 6 * dt);
    s._hold += dt;
    if (s._hold >= .18 && !s.grabs.includes(s.grab)) s.grabs.push(s.grab);
    if (s._hold > s.grabTime) {
      s.grabTime = s._hold;
      s._best = s.grab;
    }
  } else {
    s.grabMix = max(0, s.grabMix - 5.5 * dt);
    s._hold = 0;
    if (!s.grabMix) {
      s.grab = s.previousGrab = '';
      s.grabBlend = 1;
    }
  }
  s.trick = trickName(Math.trunc(s.spin / PI * 1.001) * 180,
    Math.trunc(s.flip / TAU * 1.001) * 360, s.grabs);
}

function land(s, g) {
  const { airTime, maxHeight, grabTime, grabs } = s;
  const { x: fromX, d: fromD, y: fromY } = s._airFrom;
  const pitch = surfacePitch(g, s.heading);
  const impact = max(0, (s.vx * g.dx + s.vd * g.dd - s.vy) / sqrt(1 + g.dx ** 2 + g.dd ** 2));
  const spins = Math.round(s.spin / PI) || 0, flips = Math.round(s.flip / TAU) || 0;
  const spinError = s.spin - spins * PI;
  const flipError = s.flip - flips * TAU;
  const pitchError = s.pitch - pitch;
  const spin = spins * 180, flip = flips * 360;
  const grade = s.surface === 'rock' ? 'crash' : classifyLanding({
    impact, speed: s.speed, depth: s.depth, lean: s.lean,
    spinError, flipError, pitchError, grabMix: s.grabMix, wobble: s.wobble, board: s.board
  });
  const trick = trickName(spin, flip, grabs);
  s.y = g.y;
  s.grounded = true;
  s.previousGrab = '';
  s.grabBlend = 1;
  s.height = 0;
  if (abs(spins) % 2) s.switch = !s.switch;
  s.lastLanding = emit(s, 'land', {
    grade, impact, airTime, maxHeight, drop: fromY - s.y, spin, flip,
    grab: grabTime >= .18 ? s._best : '', grabTime, grabs, trick,
    switch: s.switch, fromX, fromD, fromY, spinError, flipError, pitchError
  });
  s.timeSinceLand = 0;
  if (grade === 'crash') {
    crash(s, s.surface === 'rock' ? 'rock' : s.grabMix > .62 ? 'grab'
      : abs(spinError) > .78 || abs(flipError) > .72 ? 'off-axis'
      : abs(pitchError) > .83 ? 'balance' : 'impact');
    return;
  }
  s.compression = clamp(impact / (12 - 3 * s.depth) + s.maxHeight * .03);
  s.spray = clamp(.18 + .9 * s.compression);
  if (grade === 'back-seat') s.wobble = .93;
  if (grade === 'heavy') s.wobble = max(s.wobble, .31);
  const loss = grade === 'stomped' ? .02 : grade === 'heavy' ? .11 : .23;
  s.speed = max(2, sqrt(max(0, s.speed * s.speed - impact * impact)) * (1 - loss));
  if (s.board) {
    s.flex = max(s.flex, s.compression);
    s.skid = spinError;
    s.speed *= 1 - .14 * spinError * spinError;
  }
  s.pitch = pitch;
  setVelocity(s, s.speed * cos(pitch), s.speed * sin(pitch));
  s.spin = s.flip = s.spinRate = s.flipRate = 0;
  s.grab = s._best = s.trick = '';
  s.grabTime = s.grabMix = s._hold = s.airTime = s.maxHeight = 0;
  s.grabs = [];
}

function fly(s, input, pop, dt) {
  if (pop && !s._popped && s.airTime < .16) {
    s.vy += pop;
    s._popped = true;
  }
  s.airTime += dt;
  tricks(s, input, dt);
  const drag = 1 - .0017 * s.speed * dt;
  s.vx *= drag;
  s.vd *= drag;
  s.vy *= drag;
  ballistic(s, dt);
  const horizontal = Math.hypot(s.vx, s.vd);
  s.speed = Math.hypot(horizontal, s.vy);
  const g = sense(s);
  s.maxHeight = max(s.maxHeight, s.height);
  const velocityPitch = Math.atan2(s.vy, horizontal);
  const align = clamp((s.airTime - .07) * 4) * clamp(1 - s.height / 5);
  const target = velocityPitch + (surfacePitch(g, s.heading) - velocityPitch) * align;
  s.pitch = approach(s.pitch, target - .12 * s.lean, 7 + 9 * align, dt);
  s.edge = approach(s.edge, 0, 6, dt);
  s.skid = approach(s.skid, 0, 9, dt);
  s.spray = approach(s.spray, 0, 13, dt);
  s.chatter = approach(s.chatter, 0, 20, dt);
  if (s.y <= g.y) land(s, g);
}

// The ideal edge radius shrinks with cos(edge). At speed, cap the lateral
// force instead of letting that relationship turn the skier on a dime.
export function turnRate(speed, edge, surface, lean = 0, brake = 0, wobble = 0) {
  const grip = snow[surface].grip;
  const rate = min(1.55, 26 / max(1, speed), speed / (22 * cos(edge)) + .46);
  return edge * (rate * grip + .30 * brake)
    * (1 + .10 * lean) * (1 - .55 * wobble);
}

// Regular stance: left foot leads, toes face right. Switching feet swaps
// edge mechanics but never reverses the player's steering.
const toeSide = (s, edge) => (edge > 0) !== s.switch;

export function carveRate(s, edge = s.edge) {
  if (!s.board) return turnRate(s.speed, edge, s.surface, s.lean, s.brake, s.wobble);
  // Rolling the broad base over takes time, then pressure bends the board
  // into a tighter arc. Ankles give a toe-side carve more leverage.
  const leverage = toeSide(s, edge) ? 1.035 : .955;
  const radius = (19 - 2.5 * s.flex) * cos(edge);
  const rate = min(1.4 + .55 * s.flex, (26.1 + 6.6 * s.flex) / max(1, s.speed),
    s.speed / radius + .32);
  const grip = snow[s.surface].grip;
  return edge * (rate * grip * leverage + .24 * s.brake)
    * (1 + .13 * s.lean) * (1 - .60 * s.wobble);
}

function rollBoard(s, steer, grip, dt) {
  // A loaded edge rebounds quickly when unweighted. The new edge takes
  // longer to bite as the board rolls across its base.
  const toe = toeSide(s, steer || s.edge);
  const rebound = (steer - s.edge) * s.edge < 0 ? 1.3 + .78 * s.flex : 1;
  const response = (toe ? 10.8 : 9.4) * grip + 1;
  const limit = (toe ? 8.9 : 7.9) * (.48 + .52 * grip);
  s.edge += dt * rebound * clamp((steer - s.edge) * response, -limit, limit);
}

function boardFlex(s, dt) {
  // Bend the tail before an ollie, or load the sidecut through a carve.
  // Once airborne the stored load unwinds quickly.
  const load = s.grounded ? clamp(s.compression + (.80 - .16 * s.lean) * s.crouch
    + .55 * s.edge * s.edge * clamp(s.speed / 18) * (1 - .62 * s.brake)) : 0;
  s.flex = approach(s.flex, load, s.grounded ? 14 : 19, dt);
}

function acceleration(s, mat, edge, pitch) {
  // A push or a shift of weight starts the run and frees a rider in a trough.
  const push = clamp((4.5 - s.speed) / 2.5) * (1 - s.brake);
  const gravity = -G * sin(pitch);
  const drive = max(gravity, 0) + min(gravity, 0) * (1 - push);
  if (!s.board) {
    const tuck = .22 * s.lean + .09 * s.crouch;
    const friction = mat.drag + .9 * edge * edge + .9 * s.wobble
      + s.brake * (6 + 11 * mat.grip) + (s.switch ? .32 : 0);
    const drag = (mat.aero + .0044 * s.depth)
      * (1 - tuck + .28 * edge * edge) * s.speed * s.speed;
    return drive + 4 * push - drag - friction;
  }
  // A wider base planes higher in powder. The broad tail scrubs speed
  // sharply in a slash, with more wash and chatter on the heel side.
  const heel = !toeSide(s, s.edge);
  const carve = edge * edge * (heel ? 1.02 : .82);
  const rub = mat.drag + carve + .95 * s.wobble + (s.switch ? .10 : 0)
    + s.brake * (6.75 + 11.75 * mat.grip);
  const tuck = (.23 - .08 * s.depth) * s.lean + .08 * s.crouch;
  const drag = (1.045 * mat.aero + .0028 * s.depth)
    * (1 - tuck + .23 * carve) * s.speed * s.speed;
  return drive + 3.6 * push - (drag + rub);
}

function clearsLip(s, carry, rise, dt) {
  // A smoothed wall normal can arrive before its geometric edge. Test the
  // first 50 ms of flight to avoid catching a tip on the takeoff itself.
  const vx = carry * sin(s.heading), vd = carry * cos(s.heading);
  for (let t = dt; t < .051; t += dt) {
    if (s.y + (rise - .5 * G * t) * t <= height(s.x + vx * t, s.d + vd * t) + .001)
      return false;
  }
  return true;
}

function glide(s, input, pop, dt) {
  const steer = axis(input.steer);
  const mat = snow[s.surface];
  if (s.board) rollBoard(s, steer, mat.grip, dt);
  else s.edge = approach(s.edge, steer, 12 * mat.grip + 1.8, dt);
  if (abs(s.edge) > .2) s._side = sign(s.edge);
  const edge = abs(s.edge);
  const downhill = Math.atan2(-s.dx, max(.08, -s.dd));
  const steering = carveRate(s);
  const recenter = .38 + .9 * (1 - mat.grip) + 1.25 * clamp((6 - s.speed) / 5);
  // A skier can resist a cross-slope pull on engaged edges. On ice the
  // line of steepest descent exerts far more influence on the trajectory.
  const drift = (downhill * (1 - .45 * mat.grip) - s.heading) * recenter * (1 - .69 * edge);
  const boundary = -sign(s.x) * 2.6 * clamp((abs(s.x) - HALF_WIDTH + 60) / 47);
  s.heading = clamp(s.heading + (steering + drift + boundary
    + .80 * s.wobble * sin(s.t * 15)) * dt, -1.46, 1.46);
  const smear = s._side * s.brake * ((s.board ? 1.45 : 1.28) - .3 * edge);
  const slip = s.board ? (toeSide(s, s.edge) ? .09 : .16) + .18 * max(0, -s.lean) : .06;
  const yaw = clamp(s.heading + smear + s.edge * (slip + .5 * (1 - mat.grip)), -1.62, 1.62);
  s.skid = approach(s.skid, yaw - s.heading, s.board ? 7.5 : 9, dt);
  const pitch = surfacePitch(s._ground, s.heading);
  s.speed = clamp(s.speed + acceleration(s, mat, edge, pitch) * dt, 0, 36);
  const flat = s.speed * cos(pitch);
  setVelocity(s, flat, s.speed * sin(pitch));
  const oldY = s.y;
  // Pressure remains on the tail as the shovel crests a lip. The centred
  // normal includes the wall below the drop, so it must not tip the ski into
  // a dive while the rear half is still supported.
  if (!s._probeGap) {
    const tail = height(s.x - sin(s.heading), s.d - cos(s.heading));
    const launch = max(pitch, atan(s.y - tail));
    s._probeV = s.speed * sin(launch);
    s._probeCos = cos(launch);
    s._probeFlat = s.speed * s._probeCos;
  }
  if (pop && s.speed > 1.5) {
    // Use the same tail support for a deliberate jump. Taking the
    // wall normal here can drive the ski back into the lip for one tick.
    // Transfer only direction, preserving speed lost to braking.
    const angle = max(pitch, Math.atan2(s._probeV, s._probeFlat));
    setVelocity(s, s.speed * cos(angle), s.speed * sin(angle));
    takeoff(s, pop);
    fly(s, input, 0, dt);
    return;
  }
  s.x = clamp(s.x + s.vx * dt, -HALF_WIDTH, HALF_WIDTH);
  s.d += s.vd * dt;
  const g = sense(s);
  s.y = g.y;
  s.height = 0;
  s.pitch = approach(s.pitch, surfacePitch(g, s.heading), 25, dt);
  s.chatter = mat.shake * clamp(s.speed / 18);
  s.spray = clamp(mat.spray * (.06 + .85 * edge + 1.3 * s.brake)
    * clamp(s.speed / 13) + s.compression * .76);
  if (s.board) {
    s.chatter *= .86 + (toeSide(s, s.edge) ? .12 : .26) * edge;
    s.spray = clamp(s.spray * (1 + .21 * edge));
  }

  // A ballistic probe tracks the path a freely moving ski would take from
  // its last point of contact. Knees can extend through small undulations,
  // and a deliberate crouch lets the rider absorb even larger convexities.
  // Compare at the same point along the slope. The airborne trajectory
  // covers the projected distance sooner when the snow falls away.
  const flight = dt * cos(pitch) / s._probeCos;
  s._probeGap = max(0, s._probeGap + (s._probeV - .5 * G * flight) * flight + oldY - g.y);
  s._probeV -= G * flight;
  const reach = g.surface === 'rock' ? .105 : .15 + .35 * s.crouch;
  const rise = s._probeV - 1.55 * s.crouch;
  const carry = s._probeFlat * (1 - .04 * s.crouch);
  if (s._probeGap > reach && s.speed > 3.5 &&
      rise > carry * (g.dx * sin(s.heading) + g.dd * cos(s.heading)) + .25 &&
      clearsLip(s, carry, rise, dt)) {
    setVelocity(s, carry, rise);
    takeoff(s, 0);
    return;
  }
  s._rock = g.surface === 'rock' ? s._rock + dt : 0;
  if (s._rock > .10) crash(s, 'rock');
}

// Loose snow moves independently. Each packet samples a new surface normal
// at 15 Hz and extrapolates the local tangent between samples. It accelerates
// downhill, sheds momentum against the walls and goes ballistic off drops.
function sluff(s, dt) {
  const packets = s.sluff;
  const strength = s.grounded && !s.crashed && s.speed > 6 && s.spray > .12
    ? s.spray * s.depth * clamp(s.speed / 15) : 0;
  if (packets.length < PACKET_LIMIT) s._loose += strength * dt;
  if (s._loose > .09) {
    s._loose -= .09;
    const side = -s._side;
    const x = s.x + side * cos(s.heading) * .48 - sin(s.heading) * 1.25;
    const d = s.d - side * sin(s.heading) * .48 - cos(s.heading) * 1.25;
    packets.push({ x, d, y: height(x, d), vx: s.vx * .25 + side,
      vd: max(1, s.vd * .35), vy: s.vy * .35, mass: .34 + strength, age: 0,
      radius: .55, _sample: 0, _g: {} });
  }
  let count = 0, danger = 0, hit = 0, bias = 0;
  for (const p of packets) {
    p.age += dt;
    if (p.age > 8) continue;
    p._sample -= dt;
    if (p._sample <= 0) {
      sample(p.x, p.d, p._g);
      p._sample += 1 / 15;
    }
    const g = p._g;
    if (p.y <= g.y + .055) {
      const pull = G / (1 + g.dx ** 2 + g.dd ** 2);
      p.vx -= dt * (g.dx * pull + p.vx * .53);
      p.vd = max(0, p.vd - dt * (g.dd * pull + .013 * p.vd * p.vd + .32));
      const tangent = p.vx * g.dx + p.vd * g.dd;
      p.vy = max(p.vy, tangent);
      p.y = max(p.y, g.y);
    }
    p.x += p.vx * dt;
    p.d += p.vd * dt;
    p.y += (p.vy - .5 * G * dt) * dt;
    p.vy -= G * dt;
    g.y += (p.vx * g.dx + p.vd * g.dd) * dt;
    p.y = max(p.y, g.y);
    p.radius = (p.slab ? 1.16 : .55) + .31 * p.age;
    if (p.age < .85 || p.age > 6.5) p.mass *= 1 - dt * (p.age < .85 ? .25 : 1.3);
    packets[count++] = p;
    if (p.age < .42 || p.vd < 3 || p.d > s.d + 2) continue;
    const dx = p.x - s.x, dd = p.d - s.d, dy = p.y - s.y;
    const separation = sqrt(dx * dx + dd * dd + dy * dy);
    const closing = clamp((p.vd - s.vd + 1) / 7);
    const offset = dx + .36 * (p.vx - s.vx);
    const lateral = clamp(1 - abs(offset) / (3.5 + p.radius));
    const threat = p.mass * lateral * clamp(closing + .5 * s.brake) * clamp(1 - separation / 14);
    danger += threat;
    bias -= threat * axis(offset / (p.radius + .65));
    if (s.grounded && p.age > .74 && separation < p.radius + .65) hit += p.mass * closing;
  }
  packets.length = count;
  s.sluffDanger = clamp(danger);
  // Point away from the projected centre of the approaching snow. Filter
  // the cue and require a stronger signal to change sides mid-warning.
  s._sluffBias = approach(s._sluffBias, danger > .1 ? bias / danger : 0, 12, dt);
  if (danger < .28 || s.crashed) s.sluffCut = 0;
  else if (danger > .43 && abs(s._sluffBias) > (s.sluffCut ? .55 : .12))
    s.sluffCut = sign(s._sluffBias);
  s._under = max(0, s._under + dt * (hit > .12 ? hit * 1.4 : -.55));
  if (s.crashed || hit <= .12) return;
  if (s._nextHit < s.t) {
    emit(s, 'sluff', { mass: hit });
    s._nextHit = s.t + .52;
    s.wobble = max(s.wobble, clamp(.28 + hit * .5));
    s.speed += min(3, hit * 2);
  }
  if (s._under > 1.9 && s.speed < 8) crash(s, 'sluff');
}

// Dwarf pines bend and dump snow when brushed. On the ground their
// branches snag the skis. In flight the rider can clear the crown.
function brush(s) {
  if (s.t < s._nextBrush || s.crashed) return;
  const contact = brushContact(s);
  if (!contact) return;
  emit(s, 'brush', contact);
  s._nextBrush = s.t + .63;
  if (s.grounded) {
    const keep = .92 - .18 * contact.hit;
    s.speed *= keep;
    s.vx *= keep;
    s.vd *= keep;
    s.vy *= keep;
    s.wobble = max(s.wobble, .21 + .48 * contact.hit);
  }
  s.compression = max(s.compression, .47 + .41 * contact.hit);
  s.spray = 1;
}

export function step(s, input = {}, dt = STEP) {
  s.events.length = 0;
  s.t += dt;
  s.timeSinceLand += dt;
  if (s.crashed) {
    tumble(s, dt);
  } else {
    s.lean = approach(s.lean, axis(input.lean), s.board ? 6.1 : 7, dt);
    s.brake = approach(s.brake, clamp(input.brake || 0), s.board ? 10.8 : 12, dt);
    s.compression = approach(s.compression, 0, 5, dt);
    s.wobble = max(0, s.wobble - dt * (.66 + .38 * s.lean));
    let pop = 0;
    if (!input.jump && s._jump) {
      const charge = clamp(s._jump / .48);
      pop = s.board ? 2.18 + charge * (2.38 + .78 * s.flex - .26 * s.lean) : 2.5 + 2.5 * charge;
    }
    s._jump = input.jump ? s._jump + dt : 0;
    s.crouch = approach(s.crouch, input.jump ? 1 : 0, input.jump ? 6 : 18, dt);
    if (s.grounded) glide(s, input, pop, dt);
    else fly(s, input, pop, dt);
    if (s.board) boardFlex(s, dt);
    if(stoneHeight(s.x,s.d,s.y)>s.y+.28)crash(s,'rock');
    brush(s);
  }
  const slabEvent = updateSlab(s, dt);
  if (slabEvent) emit(s, slabEvent);
  sluff(s, dt);
  s.finishSide = checkCorral(s, input, dt);
  return s;
}
