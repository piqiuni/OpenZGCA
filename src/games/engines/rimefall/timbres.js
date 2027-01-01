// Short, deterministic excitations for the Web Audio graph. Low-frequency
// sources can run at a much lower sample rate than the final output.
import { stream } from './noise.js';

const { PI, sin, cos, exp, min, max, abs, sqrt } = Math;
const tau = 2 * PI;
const clamp = x => min(1, max(0, x));

function lowpass(rate, cutoff) {
  const k = 1 - exp(-tau * cutoff / rate);
  let value = 0;
  return x => value += (x - value) * k;
}

// A damped resonator. Its bandwidth determines how long a short impulse rings.
function band(rate, centre, width) {
  const w = tau * centre / rate, r = exp(-PI * width / rate);
  const a = 2 * r * cos(w), b = r * r, scale = (1 - b) * sin(w);
  let y = 0, z = 0;
  return x => {
    const next = a * y - b * z + scale * x;
    z = y;
    return y = next;
  };
}

// Crossfade a short overrun into the head of each continuous texture. This
// preserves the filter state across the seam and avoids a periodic click.
function make(ctx, seconds, rate, fill, loop = false, channels = 1) {
  const n = Math.round(seconds * rate), extra = loop ? Math.round(.078 * rate) : 0;
  const buffer = ctx.createBuffer(channels, n, rate);
  let peak = 1e-8, energy = 0;
  for (let k = 0; k < channels; k++) {
    const out = buffer.getChannelData(k);
    const a = loop ? new Float32Array(n + extra) : out;
    fill(a, rate, k);
    for (let i = 0; i < n; i++) {
      let v = a[i];
      if (i < extra) {
        const x = i / extra;
        v = v * sqrt(x) + a[n + i] * sqrt(1 - x);
      }
      if (!loop) v *= min(1, i / (.0012 * rate), (n - i - 1) / (.015 * rate));
      peak = max(peak, abs(v));
      energy += v * v;
      out[i] = v;
    }
  }
  const gain = loop ? min(.22 / sqrt(energy / (channels * n)), 1.15 / peak) : .95 / peak;
  for (let k = 0; k < channels; k++) {
    const data = buffer.getChannelData(k);
    for (let i = 0; i < n; i++) data[i] *= gain;
  }
  return buffer;
}

// Layer independent glottal pulse trains with wandering pitch and two vowel
// formants. The same spectator reaches the ears at slightly different levels
// and times. Distant diffuse voices and handclaps fill in the spaces.
function* spectators(ctx, random) {
  const rate = 16000, n = 5 * rate;
  const left = new Float32Array(n), right = new Float32Array(n);
  const vowels = [[570, 920], [430, 1080], [830, 1410], [690, 1210], [480, 1830]];
  for (let voice = 0; voice < 66; voice++) {
    if (voice % 8 === 0) yield;
    const start = Math.floor(random() * n), length = Math.floor((.45 + random() * 1.3) * rate);
    const pan = random() * 1.7 - .85, power = .4 + random() * .9;
    const a = power * sqrt(1 - pan), b = power * sqrt(1 + pan);
    const delay = Math.round(8 * pan);
    const [f1, f2] = vowels[voice % vowels.length];
    const size = .85 + random() * .36;
    const lower = band(rate, f1 * size, 104), upper = band(rate, f2 * size, 160);
    const root = (112 + random() * 215) / rate;
    const lift = .1 + .5 * random();
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const x = i / length, arch = 4 * x * (1 - x);
      phase += root * (.89 + lift * arch + .03 * sin(.0019 * i) + .06 * random());
      const pulse = phase > 1 ? 1 : 0;
      phase -= pulse;
      const source = pulse + .055 * (random() - .5);
      const v = arch * (lower(source) + .67 * upper(source));
      left[(i + start) % n] += v * a;
      right[(i + start + n - delay) % n] += v * b;
    }
  }
  return make(ctx, 5, rate, (data, sr, channel) => {
    const calls = channel ? right : left;
    const body = band(sr, 910, 690), c = band(sr, 1810, 720);
    let clap = 0;
    for (let i = 0; i < data.length; i++) {
      if (random() < .0028) clap = .7 + random();
      clap *= .992;
      const hiss = random() - .5;
      data[i] = calls[i % n] + .41 * body(hiss) + c(hiss) * (.11 + clap);
    }
  }, true, 2);
}

// Yield between layers so the realtime engine can prepare them at idle.
export function* makeTimbres(ctx, sound) {
  const random = stream(708391), white = () => 2 * random() - 1;

  // Wind above the ridge and the deeper, irregular buffeting of a helmet.
  sound.wind = make(ctx, 4.4, 18000, (a,r) => {
    const low = lowpass(r, 82), body = lowpass(r, 1160), gust = lowpass(r, 2.6);
    const air = band(r, 2250, 1820);
    for (let i = 0; i < a.length; i++) {
      const n = white();
      a[i] = (.83 + 13 * gust(n)) * (body(n) - low(n) + .18 * air(n));
    }
  }, true, 2);
  yield;
  sound.rush = make(ctx, 3.7, 12000, (a,r) => {
    const high = lowpass(r, 370), low = lowpass(r, 24), puff = lowpass(r, 4);
    const boom = band(r, 95, 85);
    for (let i = 0; i < a.length; i++) {
      const n = white();
      a[i] = (high(n) - low(n) + .68 * boom(n)) * (.62 + 14 * abs(puff(n)));
    }
  }, true);
  yield;

  // Air pockets collapsing under the skis, the rasp of a loaded edge, and
  // uneven snow striking the base at intervals set by the playback speed.
  sound.powder = make(ctx, 2.8, 24000, (a,r) => {
    const fine = band(r, 3100, 3400), soft = band(r, 790, 810);
    const lumps = lowpass(r, 17);
    let grain = 0;
    for (let i = 0; i < a.length; i++) {
      const n = white();
      if (random() < .006) grain += .6 * random();
      grain *= .988;
      a[i] = (.86 + 8 * lumps(n) + grain) * (1.7 * soft(n) + .7 * fine(n));
    }
  }, true, 2);
  yield;
  sound.edge = make(ctx, 2.3, 26000, (a,r) => {
    const bite = band(r, 2460, 1720), grit = band(r, 4950, 2800);
    const ring = band(r, 1280, 140), chatter = lowpass(r, 32);
    for (let i = 0; i < a.length; i++) {
      const n = white();
      a[i] = (bite(n) + 1.35 * ring(n) + .56 * grit(n)) * (.73 + 8.4 * abs(chatter(n)));
    }
  }, true);
  yield;
  sound.rattle = make(ctx, 3.1, 22000, (a,r) => {
    const thud = band(r, 145, 74), crack = band(r, 1480, 1130), buzz = band(r, 370, 83);
    let trigger = 0, gain = 0, decay = 0;
    for (let i = 0; i < a.length; i++) {
      if (--trigger <= 0) {
        trigger = (.013 + .052 * random()) * r;
        decay = .985 + random() * .013;
        gain = .21 + .79 * random();
      }
      const n = white() * (gain *= decay);
      a[i] = thud(n) * 3 + buzz(n) * 1.6 + crack(n) * .55;
    }
  }, true);
  yield;
  sound.sluff = make(ctx, 3.5, 14000, (a,r) => {
    const slide = band(r, 112, 73), roll = band(r, 440, 315), rub = band(r, 1450, 810);
    let gain = 0;
    for (let i = 0; i < a.length; i++) {
      const n = white();
      if (random() < .003) gain += random();
      gain *= .997;
      a[i] = slide(n) * 4 + (.42 + gain) * (roll(n) + rub(n) * .21);
    }
  }, true);
  yield;

  // Three blades at roughly 5.9 revolutions per second, with a lower
  // engine note and a thin whine above the pressure pulses.
  sound.rotor = make(ctx, 3.23, 16000, (a,r) => {
    const low = band(r, 126, 100), hiss = lowpass(r, 900);
    let phase = 0;
    for (let i = 0; i < a.length; i++) {
      const t = i / r, n = white();
      phase += 17.7 / r * (1 + .005 * sin(2.13 * t));
      const x = phase % 1;
      const pulse = exp(-6.8 * x) * min(1, x * 30);
      const chop = .45 * sin(tau * x * 4) + 1.5 * low(n) + .4 * hiss(n);
      const engine = .038 * sin(tau * 197 * t + .42 * sin(61 * t))
        + .013 * sin(tau * 838 * t + .95 * sin(18 * t));
      a[i] = chop * (.15 + pulse) + engine;
    }
  }, true);
  sound.crowd = yield* spectators(ctx, random);
  yield;

  sound.impact = make(ctx, .74, 24000, (a,r) => {
    const body = band(r, 152, 119), snow = band(r, 700, 861);
    let angle = 0;
    for (let i = 0; i < a.length; i++) {
      const t = i / r, n = white();
      angle += tau / r * (43 + 110 * exp(-52 * t));
      a[i] = (sin(angle) * .69 + 2.6 * body(n)) * exp(-12 * t)
        + .64 * snow(n) * exp(-6.2 * t);
    }
  });
  sound.breath = make(ctx, 1.9, 18000, (a,r) => {
    const throat = band(r, 588, 260), mouth = band(r, 1190, 320);
    const teeth = band(r, 2800, 1400), turbulence = lowpass(r, 15);
    for (let i = 0; i < a.length; i++) {
      const t = i / r, n = white();
      const out = clamp(t * 24) * exp(-4 * t);
      const inhale = clamp((t - .63) * 4) * clamp((1.7 - t) * 1.7);
      const pressure = 1 + 8 * turbulence(n);
      a[i] = pressure * (throat(n) * (1.9 * out + .48 * inhale)
        + mouth(n) * (.67 * out + .39 * inhale) + teeth(n) * (.24 * out + .23 * inhale));
    }
  });
  yield;
  sound.horn = make(ctx, 1.24, 20000, (a,r) => {
    // Two reeds, a fifth apart, opening under pressure.
    for (const k of [1, 1.497]) {
      let phase = 0;
      const start = k === 1 ? 0 : .036;
      for (let i = Math.round(start * r); i < a.length; i++) {
        const t = i / r - start;
        const pressure = clamp(t * 26) * clamp((1.05 - t) * 7);
        phase += tau / r * 293.66 * k * (.95 + .05 * pressure + .002 * sin(87 * t));
        a[i] += pressure * (.65 * sin(phase) + .49 * sin(2 * phase)
          + pressure * (.32 * sin(3 * phase) + .16 * sin(4 * phase) + .043 * white()));
      }
    }
  });

  // The rhythm section, glass mallets and a bowed, slightly detuned pad.
  sound.tap = make(ctx, .19, 24000, (a,r) => {
    const snap = band(r, 2400, 1590);
    for (let i = 0; i < a.length; i++) {
      const t = i / r;
      a[i] = snap(white()) * exp(-120 * t) + .26 * sin(tau * 641 * t) * exp(-50 * t)
        + .14 * sin(tau * 1478 * t) * exp(-61 * t);
    }
  });
  yield;
  sound.bass = make(ctx, 1.1, 16000, (a,r) => {
    for (let i = 0; i < a.length; i++) {
      const t = i / r, x = tau * 73.416 * t;
      a[i] = clamp(t * 49) * exp(-4.1 * t) *
        (sin(x) + .36 * sin(2 * x) + .21 * sin(3 * x) * exp(-8 * t));
    }
  });
  sound.glass = make(ctx, 2.6, 24000, (a,r) => {
    for (let i = 0; i < a.length; i++) {
      const t = i / r, x = tau * 293.66 * t;
      a[i] = clamp(t * 140) * exp(-2.37 * t) *
        (sin(x) + .41 * sin(2.003 * x) * exp(-1.1 * t)
          + .29 * sin(3.021 * x) * exp(-4.5 * t) + .23 * sin(5.24 * x) * exp(-16 * t));
    }
  });
  yield;
  sound.bow = make(ctx, 4.8, 12000, (a,r) => {
    for (let i = 0; i < a.length; i++) {
      const t = i / r, x = tau * 293.66 * t;
      a[i] = .66 * sin(x + .57 * sin(4.12 * t)) + .36 * sin(x * .9982)
        + .21 * sin(2.002 * x + sin(3.9 * t)) + .095 * sin(2.998 * x);
    }
  });
  return sound;
}

// A short stereo impulse with a few identifiable wall reflections, followed
// by increasingly diffuse echoes. Unit energy keeps the send predictable.
export function valleyResponse(ctx) {
  const random = stream(4389);
  const r = ctx.sampleRate, b = ctx.createBuffer(2, Math.round(1.67 * r), r);
  for (let k = 0; k < 2; k++) {
    const air = lowpass(r, 4300), out = b.getChannelData(k);
    let energy = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / r;
      const reflections = exp(-abs(t - .083 - .013 * k) * 600)
        + .6 * exp(-abs(t - .194 + .027 * k) * 340);
      const diffuse = .21 * clamp((t - .065) * 13) * exp(-3.3 * t);
      out[i] = air(2 * random() - 1) * (reflections + diffuse);
      energy += out[i] * out[i];
    }
    for (let i = 0; i < out.length; i++) out[i] /= sqrt(energy);
  }
  return b;
}
