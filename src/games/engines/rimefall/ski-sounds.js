// Contact sounds are built from impacts at unequal distances along a ski.
// All distances are encoded at a reference speed of 20 metres per second.
import { stream } from './noise.js';

const { PI, exp, sin, cos, sqrt, abs, min, max, round } = Math;
const tau = 2 * PI;

// An impulse sets one resonant mode ringing. Advance by recurrence to
// keep generation of many hundreds of separate fragments inexpensive.
function mode(rate, frequency, damping) {
  const phase = tau * frequency / rate, r = exp(-damping / rate);
  const a = 2 * r * cos(phase), b = r * r;
  let y = 0, z = -sin(phase) / r;
  return () => {
    const value = a*y - b*z;
    z = y;
    return y = value;
  };
}

// Wrap each impact through the end of the recording. This lets a single
// piece of crust ring over the loop point without repeating its attack.
function* trail(ctx, rate, duration, populate) {
  const n = round(rate * duration);
  const tube = ctx.createBuffer(2, n, rate);
  const L = tube.getChannelData(0), R = tube.getChannelData(1);
  yield* populate((at, length, gain, side, wave) => {
    const a = gain * sqrt(1 - side), b = gain * sqrt(1 + side);
    const start = round(at * rate), size = round(length * rate);
    for (let j = 0; j < size; ++j) {
      const k = (start + j) % n;
      const value = wave(j / rate) * min(1, j / 7, (size - j) / 36);
      L[k] += a * value;
      R[k] += b * value;
    }
  });
  let peak = 0;
  for (let j = 0; j < n; ++j) peak = max(peak, abs(L[j]), abs(R[j]));
  for (let j = 0; j < n; ++j) {
    L[j] /= peak;
    R[j] /= peak;
  }
  return tube;
}

function strike(ctx, duration, wave) {
  const rate = 24000, n = round(duration * rate);
  const sound = ctx.createBuffer(1, n, rate);
  const samples = sound.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    samples[i] = wave(i / rate) * min(1, i / 13, (n - i) / 300);
    peak = max(peak, abs(samples[i]));
  }
  for (let i = 0; i < n; i++) samples[i] *= .94 / peak;
  return sound;
}

export function* makeSkiSounds(ctx, bank) {
  const rand = stream(52413), white = () => 2 * rand() - 1;

  // A hard skin breaks in successive small bursts. Mids come from flexing
  // the shell, highs from little fragments scattering on the base.
  bank.crust = yield* trail(ctx, 24000, 3.29, function* (chip) {
    let groups = 0;
    for (let at = .01; at < 3.29; at += .022 + .059 * rand()) {
      if (++groups % 23 === 0) yield;
      const count = 5 + 9 * rand(), side = white() * .71;
      const load = .23 + .77 * rand(), pitch = 1620 + 1420 * rand();
      for (let i = 0; i < count; ++i) {
        const f = 3300 + 3800 * rand(), decay = 136 + 248 * rand();
        const snap = mode(24000, f, decay), bend = mode(24000, pitch, 119);
        const damping = exp(-decay / 24000);
        let old = 0, envelope = .49;
        chip(at + .032 * rand(), .042, load * (.34 + .66 * rand()), side + white() * .21, () => {
          const noise = white(), grit = noise - old;
          old = noise;
          return (envelope *= damping) * grit + .6 * snap() + .35 * bend();
        });
      }
    }
  });
  yield;

  // Crossing earlier tracks produces pairs of low bumps and a shorter,
  // brighter binding knock. The second groove is 18–54 cm behind the first.
  bank.grooves = yield* trail(ctx, 16000, 3.67, function* (bump) {
    let groups = 0;
    for (let at = 0; at < 3.67; at += .031 + .104 * rand()) {
      if (++groups % 28 === 0) yield;
      const side = .72 * white(), gap = .009 + rand() * .018;
      const force = .29 + .71 * rand();
      for (const i of [0, 1]) {
        const pitch = 94 + 74 * rand(), g = 412 + 230 * rand();
        const body = mode(16000, pitch, 41), heel = mode(16000, g, 76);
        const damping = exp(-53 / 16000);
        let bed = 0, envelope = 1;
        bump(at + i * gap, .126, force * (.61 + .39 * rand()), side * (1 - i * 1.46), () => {
          bed += .226 * (white() - bed);
          return body() + .46 * heel() + bed * (envelope *= damping);
        });
      }
    }
  });
  yield;

  // A powder fan hits the sides of the skis, then the cuffs and knees.
  // The grains are initially close together and fairly central. Spread
  // the last few almost to the sides as the snow clears the rider.
  const grains=stream(68540),grainNoise=()=>2*grains()-1;
  bank.fan = yield* trail(ctx, 24000, .73, function* (flick) {
    for(let i=0;i<312;i++) {
      if(i%104===103)yield;
      const u=grains(), at=.64*u*u;
      const side=grainNoise()*(.42+.55*u);
      const decay=78+164*grains(),damping=exp(-decay/24000);
      const soft=mode(24000, 420+810*grains(), decay);
      const tick=mode(24000, 1800+2720*grains(), decay*1.56);
      const power=(.28+.72*grains())*(1-.76*u*u);
      let bed=0, envelope=0, tail=1;
      flick(at,.071,power,side,()=>{
        const n=grainNoise();
        bed+=.41*(n-bed);
        envelope+=.022*(1-envelope);
        tail*=damping;
        return envelope*(soft()+.53*tick()+tail*(2.2*bed+.39*n));
      });
    }
  });
  yield;
  // A blade skips across a hard patch. The contact pressure builds before
  // a tiny breakaway. Excite two narrow bands, with no sustained tone.
  let wobble=0, ring=0, lower=0, skin=0;
  bank.peel = strike(ctx,.276,t=>{
    const n=grainNoise();
    wobble+=.008*(n-wobble);
    const catchPoint=sin(tau*57*t+1.1*sin(101*t));
    const friction=.13+max(0,catchPoint+3.1*wobble);
    ring+=tau/24000*(2680+470*sin(29*t)+wobble*1740);
    lower+=tau/24000*(1170+311*sin(t*54+.73)+wobble*960);
    skin+=.43*(n-skin);
    return friction*(n-skin+.58*sin(lower)+.35*sin(ring))*exp(-13*t);
  });
  yield;

  // Short mechanical transients. The tip sinking into soft snow damps
  // the last mode of the pole. A loose pole rings on for much longer.
  bank.shaft = strike(ctx, .45, t => {
    const x = tau*t;
    return (.67*white() + .77*sin(x*641)) * exp(-207*t)
      + .51*sin(x*338) * exp(-65*t) + .32*sin(x*1634) * exp(-33*t)
      + .13*sin(x*3576) * exp(-16*t);
  });
  // A taut membrane gives the downbeat a short pitched attack that is
  // distinct from the longer, noisy compression of a landing.
  bank.drum = strike(ctx, .40, t => {
    const phase = tau * (79*t + 1.25*(1-exp(-43*t)));
    return sin(phase)*exp(-14*t) + .27*sin(1.584*phase)*exp(-26*t)
      + .28*white()*exp(-97*t);
  });
  yield;
  // Cues sit above the score. The first few partials are deliberately
  // inharmonic and vanish before the tuned part of the chime.
  bank.chime = strike(ctx, 1.42, t => {
    const x = tau*587.33*t;
    return min(1,t*320) * (sin(x)*exp(-4.3*t)
      + .36*sin(x*2.018)*exp(-9*t) + .23*sin(x*3.87)*exp(-19*t)
      + .12*sin(x*5.17)*exp(-49*t));
  });
}
