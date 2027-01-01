import { FINISH } from './terrain.js';
import { stream } from './noise.js';
import { makeTimbres, valleyResponse } from './timbres.js';
import { createMusic, transpose } from './music.js';
import { makeSkiSounds } from './ski-sounds.js';

const { abs, min, max, sin, cos, hypot } = Math;
const clamp = (x, lo = 0, hi = 1) => min(hi, max(lo, x));
const db = x => Math.round(200 * Math.log10(max(.000001, x))) / 10;

function* prepareBank(ctx, bank) {
  yield* makeTimbres(ctx, bank);
  yield;
  yield* makeSkiSounds(ctx, bank);
}

// Relative distance between the skier and each camera's microphone.
const perspective = {helmet:0, pole:.08, chase:.16, spill:.21, drone:.5, judges:1};

// Follow the hand stroke in rider.js, including the reversed grip when
// riding switch. The last quarter of a full stroke pushes the tip into snow.
function planted(s) {
  const speed = clamp((s.speed || 0) / 18), t = s.t;
  if (s.board || !t || speed < .25 || s.timeSinceLand < .23) return 0;
  const sign = s.switch ? -1 : 1, heading = s.heading || 0;
  const cadence = t*2.47 + (s.d||0)*.041 + .52*sin(t*.96) + heading*.51;
  const drive = clamp(.54*Math.tanh((s.edge||0)*3.35) + .32*Math.tanh((s.skid||0)*5)
    + .28*Math.tanh(1.89*heading), -1, 1) * (.27+.73*speed) * sign;
  for (let side = -1; side <= 1; side += 2) {
    const beat = cadence + .33*side + .25*drive;
    const swing = side*sin(beat)*.81 + .19*sin(1.63*beat+side);
    const u = clamp((swing+.45)*.8), stroke = u*u*(3-2*u);
    const reach = .262 + max(.943*drive*side, -.24*drive*side) + .81*(1-speed) + .67*(s.brake||0);
    if (stroke*stroke*clamp(reach) > .72) return side*sign;
  }
  return 0;
}

// The real-time graph and the offline diagnostic share a clocked mixer.
// Every time passed to the graph is measured in audio seconds.
function mixer(ctx, sounds) {
  const random = stream(43142);
  const texture = stream(89134);
  const target = new WeakMap();
  function fade(param, value, t, smooth = .06, threshold = .00015) {
    const old = target.get(param);
    if (old !== undefined && (value === old || (value && abs(value - old) < threshold))) return;
    target.set(param, value);
    param.setTargetAtTime(value, t, smooth);
  }
  function bus(destination, level = 1) {
    const gain = ctx.createGain();
    gain.gain.value = level;
    gain.connect(destination);
    return gain;
  }
  function filter(destination, type, cutoff) {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = cutoff;
    node.Q.value = -.8;
    node.connect(destination);
    return node;
  }
  function stereo(destination, pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(destination);
    return p;
  }

  // Reading a single analyser downmixes stereo. Split the ears before
  // metering so a loud pass on just one side is visible in the debug stats.
  const split = ctx.createChannelSplitter(2), output = ctx.createChannelMerger(2);
  const meters = [0,1].map(i => {
    const meter = ctx.createAnalyser();
    meter.fftSize = 2048;
    split.connect(meter, i);
    meter.connect(output, 0, i);
    return meter;
  });
  output.connect(ctx.destination);
  const master = bus(split, 0);
  const limit = ctx.createWaveShaper();
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++)
    curve[i] = .94 * Math.tanh((i / 2048 - 1) / .4);
  limit.curve = curve;
  limit.connect(master);
  const mix = bus(filter(limit, 'highpass', 26), .4);
  const airLoss = filter(mix, 'lowpass', min(19000, ctx.sampleRate * .45));
  const field = bus(airLoss), action = bus(field, 0), surfaces = bus(field), ui = bus(mix);
  const music = bus(mix, 0), pulse = bus(music, 0);
  const echo = ctx.createConvolver();
  echo.normalize = false;
  echo.buffer = valleyResponse(ctx);
  echo.connect(mix);
  music.connect(bus(echo, .34));
  action.connect(bus(echo, .17));
  ui.connect(bus(echo, .24));
  const reflections = bus(echo, 0);
  airLoss.connect(reflections);

  // Running sources have independent playback heads. Varying speed changes
  // the spacing of vibration and granular events as well as their pitch.
  const layers = {};
  for (const name of ['wind','rush','powder','edge','rattle','sluff','rotor','crowd','crust','grooves']) {
    const source = ctx.createBufferSource();
    source.buffer = sounds[name];
    source.loop = true;
    const local = name === 'wind' || name === 'rotor' || name === 'crowd';
    const volume = bus(local ? mix : surfaces, 0);
    const pan = stereo(volume, 0);
    const tone = filter(pan, 'lowpass', 6000);
    source.connect(tone);
    source.start(0, random() * source.buffer.duration);
    layers[name] = { source, volume, pan, tone };
  }
  function layer(name, t, gain, pitch, cutoff, pan = 0, smooth = .06) {
    const l = layers[name];
    fade(l.volume.gain, gain, t, smooth);
    if (gain < .0001) return;
    fade(l.source.playbackRate, pitch, t, .048, .001);
    fade(l.pan.pan, clamp(pan, -1, 1), t, .073, .005);
    fade(l.tone.frequency, min(cutoff, ctx.sampleRate * .47), t, .064, 8);
  }

  // Short voices are scheduled once, then released automatically. The
  // envelope also windows arbitrary slices of the continuous textures.
  const voices = new Map();
  let scheduled = 0;
  const player = destination => (name, at, gain, rate = 1, {
    pan = 0, offset = 0, duration = Infinity, attack = .004, release = .024
  } = {}) => {
    const source = ctx.createBufferSource();
    source.buffer = sounds[name];
    source.playbackRate.value = rate;
    const length = min(duration, (source.buffer.duration - offset) / rate);
    const end = at + length;
    const p = stereo(destination, pan), env = bus(p, 0);
    env.gain.setValueAtTime(0, at);
    const peak = at + min(length * .4, attack);
    env.gain.linearRampToValueAtTime(gain, peak);
    if (end - release > peak) env.gain.setValueAtTime(gain, end - release);
    env.gain.linearRampToValueAtTime(0, end);
    source.connect(env);
    source.start(at, offset);
    if (duration < (source.buffer.duration - offset) / rate) source.stop(end);
    voices.set(source, {name, destination, at, end, gain:env.gain});
    scheduled++;
    source.onended = () => {
      source.onended = null;
      voices.delete(source);
      source.disconnect();
      env.disconnect();
      p.disconnect();
    };
  };
  // Stop future notes and ramp down playing voices individually. This
  // prevents a quick unmute or replay seek from reopening an old breath.
  function release(source, voice, at) {
    if (voice.end <= at || voice.retiring) return;
    voice.retiring = true;
    if (voice.at >= at) source.stop(at);
    else if (voice.end > at + .04) {
      if (voice.gain.cancelAndHoldAtTime) {
        voice.gain.cancelAndHoldAtTime(at);
        voice.gain.linearRampToValueAtTime(0, at + .038);
        source.stop(at + .04);
      } else source.stop(min(voice.end, at + .16));
    }
  }
  const fx = player(action), notify = player(ui);
  const lead = player(music), rhythm = player(pulse);
  const score = createMusic((name, t, gain, rate, options) => {
    // The lower mallet notes ring for twice as long in the second phrase.
    // Balance their energy and keep the sustained chord off centre.
    const velocity = name === 'glass' ? clamp(Math.sqrt(rate), .73, 1.34) : 1;
    lead(name, t, gain * velocity, rate, {...options, pan:1.52*options.pan});
  }, (name, t, gain, rate, options) => {
    // Give each brushed offbeat a slightly different grain and accent.
    if (name === 'edge') {
      const accent = sin(t*4.81);
      rhythm(name, t, gain*(2.26 + .25*accent), rate*(1 + .041*accent),
        {...options, offset:options.offset + .17*(1+sin(t*1.73))});
    } else rhythm(name === 'impact' ? 'drum' : name, t, gain, rate, options);
  });
  const counts = {}, lastCue = {};
  let muted = false, wasActive = false, wasPlaying = false;
  let lastCamera, lastDistance, oldBrake = 0, lastSlash = -1;
  let oldSurface, lastCrossing = -1, loadedEdge = 0, lastFan = -1;
  let lastPlant = -1, contactSide = 0, warningEnd = -1, accentEnd = -1;
  let lastTime, lastView, justFlying = false;

  function cue(name, t) {
    if (muted || t - (lastCue[name] ?? -10) < (name === 'finish' ? 1.5 : .055)) return;
    lastCue[name] = t;
    const n = counts[name] = (counts[name] || 0) + 1;
    const bell = (semi, delay, gain, length) =>
      notify('glass', t + delay, gain, transpose(semi), {duration:length, release:.14});
    switch (name) {
      case 'select':
        notify('tap', t, .102, 1.01 + .12 * random(), {duration:.081});
        break;
      case 'confirm':
        notify('tap', t, .12, .91);
        bell(7, 0, .097, .31);
        bell(14, .067, .068, .36);
        break;
      case 'beat':
        notify('tap', t, .14, .78);
        bell(0, 0, .134, .22);
        break;
      case 'start':
        notify('rattle', t, .39, 1.27, {offset:.15, duration:.23, release:.14});
        notify('shaft', t, .17, .86, {attack:.001,pan:-.43});
        notify('shaft', t + .038, .14, 1.06, {attack:.001,pan:.54});
        notify('chime', t + .012, .148, 1, {duration:.82});
        break;
      case 'boardStart':
        notify('edge',t,.21,.71,{duration:.28,attack:.021,release:.17,pan:-.24});
        notify('chime',t+.012,.148,1,{duration:.82});
        break;
      case 'feature': {
        // The same physics tick often records both a feature and its landing.
        const at = t + (justFlying ? .143 : .021);
        notify('chime', at, .143, transpose([0,7,12,7][(n-1) % 4]), {duration:.62,release:.28});
        notify('tap', at, .084, 1.48);
        break;
      }
      case 'medal':
        [0,7,14,12].forEach((note,i) => bell(note, i * .115, .159, 1.18));
        break;
      case 'finish':
        notify('horn', t, .276);
        notify('crowd', t + .087, .38, 1.05, {attack:.19, duration:3.7, release:2.3});
        break;
    }
  }

  function impact(e, s, t, pitch) {
    counts[e.type] = (counts[e.type] || 0) + 1;
    const scatter = .96 + .08 * random();
    const pan = clamp((s.edge || 0) * -.44, -.56, .56);
    const pitchScale = pitch * scatter;
    if (e.type === 'takeoff' && e.pop > 0) {
      const spring = clamp(e.pop / 5);
      fx('rattle', t, .15 + .17*spring, pitchScale * 1.36, {duration:.15, release:.1, pan});
      fx('powder', t, .12 + .13*spring, pitchScale * 1.14, {offset:random(), duration:.21, release:.17});
    } else if (e.type === 'land' && e.airTime > .08) {
      const force = clamp(.07 + e.impact / 13), soft = s.depth ?? .5;
      const tail = e.grade === 'back-seat', hard = e.grade === 'heavy';
      // The crash has its own body impact. Leave the brief double contact
      // of the skis underneath it without doubling the breath and low end.
      const drop = force * (e.grade === 'crash' ? .27 : 1);
      const side = Math.sign(pan - .54*(e.spinError || 0) || scatter - 1);
      fx('impact', t, (tail ? .63 : .78)*drop, pitchScale * (1.19 - .38 * soft),
        {pan:tail ? -.31*side : pan});
      fx('powder', t + .018, drop * (.15 + .56 * soft), pitchScale * (.86 - .18*soft),
        {offset:random(), attack:.036 + .035*soft, duration:.32 + .48 * soft, release:.66});
      fx('rattle', t + .033, drop * (.59 - .32 * soft), pitchScale * 1.22,
        {offset:random(), duration:.28, release:.22, pan:-pan});
      // The first contact is vertical. The sound that follows depends on
      // the surface the ski is sliding across as the rider compresses.
      if (s.surface === 'powder') {
        fx('fan', t + .071, drop * (.21 + .36 * soft), pitchScale * (.86 + .22*scatter),
          {attack:.032, pan:.24*side});
      } else if (s.surface === 'tracked') {
        fx('grooves', t + .026, drop * .43, 1.15*pitchScale,
          {duration:.34, release:.26, pan:.36*side});
      } else if (s.surface === 'ice' || s.surface === 'crust') {
        const frozen = s.surface === 'ice';
        fx('peel', t + .007, drop * (frozen ? .49 : .32), pitchScale * (frozen ? 1.33 : 1.09),
          {attack:.002, pan:.43*side});
        // On ice the edge skates out after the initial catch. On crust
        // the ski instead punches through and breaks the brittle skin.
        if (frozen) {
          fx('edge', t + .014, drop * .43, 1.54*pitchScale,
            {offset:.61*texture(), attack:.004, duration:.215, release:.195, pan:-.38*side});
        } else {
          fx('crust', t + .019, drop * .84, 1.23*pitchScale,
            {duration:.34, release:.24, pan:-.37*side});
        }
      }
      if (tail) {
        // A back-seat landing slaps down twice. The second ski chatters
        // sideways as the tips come back onto the snow.
        fx('impact', t + .112, .38*force, 1.28*pitchScale, {pan:.53*side});
        fx('edge', t + .084, .21*force, .78*pitchScale,
          {duration:.37, attack:.032, release:.27, pan:.64*side});
        fx('grooves', t + .23, .31*force, .86*pitchScale,
          {offset:random(), duration:.33, release:.25, pan:-.49*side});
      } else if (hard && !s.board) {
        fx('shaft', t + .015, .31*force, .76*pitchScale, {attack:.001,pan:.33*side});
      }
      if (hard || tail || (e.impact > 10.5 && e.grade !== 'crash'))
        fx('breath', t + (tail ? .31 : .16), hard ? .55 : .42, scatter*(tail ? 1.1 : .97));
    } else if (e.type === 'sluff') {
      const load = .68 + .46*clamp(e.mass ?? .63);
      fx('sluff', t, .46*load, .75*pitchScale,
        {offset:random(), duration:.74, attack:.045, release:.57, pan});
      fx('powder', t, .22*load, .64*pitchScale, {offset:random(),duration:.58,release:.48});
    } else if (e.type === 'slab-warning') {
      // A descending tritone stands apart from the score and feature cues.
      fx('chime', t, .208, transpose(10), {duration:.24, release:.14});
      fx('chime', t + .19, .212, transpose(4), {duration:.44, release:.28});
    } else if (e.type === 'slab') {
      // The first fracture travels across the slope. The moving packets
      // supply the sustained roar and its direction as they close in.
      fx('impact', t, .62, .66 * pitchScale);
      for (const side of [-1, 1]) {
        fx('tap', t + .04 + side * .024, .39, (.77 + .15 * side) * pitchScale,
          {pan:side * .58, attack:.001});
        fx('rattle', t + .076 + side * .032, .46, (.87 - side * .13) * pitchScale,
          {pan:side * .82, offset:random(), duration:.44, release:.27});
      }
      fx('sluff', t + .072, .56, .62 * pitchScale, {duration:1.86, attack:.17, release:1.28});
      fx('powder', t + .13, .34, .77 * pitchScale, {duration:1.3, attack:.21, release:.92});
    } else if (e.type === 'brush') {
      // Brittle twig snaps precede snow unloading from the bough.
      const side = .68 * e.side, force = .44 + .56 * e.hit;
      fx('tap', t, .32 * force, .73 * pitchScale, {pan:side, attack:.001});
      fx('tap', t + .031 + .022 * random(), .21 * force, 1.29 * pitchScale,
        {pan:side, attack:.001});
      fx('rattle', t + .01, .33 * force, 1.43 * pitchScale,
        {offset:random(), duration:.17, release:.12, pan:side});
      fx('powder', t + .04, .46 * force, .78 * pitchScale,
        {offset:random(), duration:.53, attack:.042, release:.43, pan:side * .67});
    } else if (e.type === 'crash') {
      const loose = Math.sign(s.crashStart?.edge || scatter - 1);
      for (const [delay, level, rate, side] of [[0,.73,.87,0],[.23,.44,1.23,-.48],[.55,.32,.91,.46],[.92,.17,1.3,-.39]])
        fx('impact', t + delay, level, rate * pitchScale, {pan:side*loose});
      fx('sluff', t, .59, .76*pitchScale, {duration:1.47, attack:.068, release:1.26});
      fx('powder', t, .42, .85*pitchScale, {offset:random(), duration:1.21, release:1.02, pan:-pan});
      fx('rattle', t + .065, .64, 1.56*pitchScale, {duration:.47, release:.24, pan:.68*loose});
      if (s.board) {
        fx('edge', t + .132, .32, .68*pitchScale, {duration:.41,release:.25,pan:.46*loose});
      } else {
        fx('shaft', t + .132, .36, 1.06*pitchScale, {attack:.001,pan:.48*loose});
        fx('shaft', t + .47, .21, .85*pitchScale, {attack:.001,pan:.78*loose});
      }
      fx('breath', t + .82, .52, .89*scatter);
    }
  }

  function update(s, dt, options, now) {
    const {view = 'title', weather = 'day', volume = 1, sound = true, music: musicOn = true,
      events = [], rate = 1, camera = 'helmet', clock = s.t ?? now, heli} = options;
    const wasMuted = muted;
    muted = !sound || volume <= 0;
    const run = view === 'run' || view === 'replay' || view === 'lesson';
    const pause = view === 'paused' || view === 'settings' || view === 'controls'
      || view === 'bindings' || view === 'weather' || view === 'chapters' || (view === 'replay' && rate === 0);
    const crash = view === 'crash' || (run && s.crashed);
    const active = (run || crash) && rate > 0;
    const jumped = active && wasActive && (s.t < lastTime || s.t - lastTime > .58);
    const leavingResults = lastView === 'results' && view !== 'results';
    lastView = view;
    lastTime = s.t;
    const riding = active && !crash;
    justFlying = riding && (!s.grounded || s.timeSinceLand < .08);
    const slow = view === 'replay' ? clamp(.47 + .53 * rate, .48, 1.32) : 1;
    const near = riding && s.grounded ? 1 : 0;
    const speed = riding ? clamp((s.speed || 0) / 23, 0, 1.44) : 0;
    const airborne = riding && !s.grounded ? clamp(((s.airTime || 0) - .04) * 5) : 0;
    const edge = s.edge || 0, brake = s.brake || 0;
    const depth = s.depth ?? .5, spray = s.spray || 0;
    const replay = view === 'replay' ? .77 : 1;
    const storm = weather === 'storm';
    const world = pause ? .09 : view === 'title' ? .27 : view === 'inspect' ? .48 : 1;
    // The wind falls away after release. A short rush off the approaching
    // surface helps time the absorption on the far side of a drop.
    const approach = airborne * clamp(((s.airTime || 0)-.36)*3) *
      clamp(1-(s.height ?? 4)/2.5) * clamp(-(s.vy || 0)/17);
    const hush = (1 - .9 * airborne + .14*approach) * replay;
    const rotation = airborne * sin(s.spin || 0) * clamp(abs(s.spinRate || 0)/5);
    // Briefly clear space under an urgent cue. Preserve the response from
    // the snow itself through the quieter parts of a turn.
    if (!active || muted || jumped) warningEnd = accentEnd = -1;
    if (active && !muted) for (const e of events) {
      if (e.type === 'slab-warning') warningEnd = now + .46;
      if (e.type === 'slab' || (e.type === 'land' && e.impact > 6)) accentEnd = now + .29;
    }
    const warning = now < warningEnd;
    const duck = warning ? .41 : now < accentEnd ? .62 : now < (lastCue.finish ?? -2) + 1.04 ? .56
      : now < (lastCue.feature ?? -1) + .35 ? .78 : 1;
    fade(surfaces.gain, warning ? .64 : 1, now, warning ? .031 : .16);
    // A cut to the long lens loses close detail and leaves more valley echo.
    // The air around the observer stays local, as do the score and cues.
    const far = active ? (perspective[camera] || 0) : 0;
    fade(field.gain, 1 - .76 * far, now, .076);
    fade(airLoss.frequency, min(ctx.sampleRate * .45, 19000 * .073 ** far), now, .083);
    fade(reflections.gain, .53 * far, now, .079);
    fade(master.gain, muted ? 0 : clamp(volume), now, .017);
    fade(action.gain, active ? replay : 0, now, .021);
    const musicLevel = pause ? .26 : crash ? .09 : view === 'title' ? .58 : view === 'gate' ? .44
      : view === 'results' ? .85 : .70;
    fade(music.gain, musicOn && !muted ? musicLevel * duck * (1 - .84 * airborne) : 0,
      now, !musicOn || duck < 1 ? .044 : airborne ? .078 : .21);
    fade(pulse.gain, riding ? clamp(speed * 1.4 - .2) : 0, now, .33);
    const playing = musicOn && !muted;
    if (jumped || leavingResults || (muted && !wasMuted) || (wasActive && !active) || (wasPlaying && !playing)) {
      for (const [source, voice] of voices) {
        const to = voice.destination;
        if (muted || ((!active || jumped) && to === action) ||
            (!playing && (to === music || to === pulse)) ||
            (leavingResults && (voice.name === 'crowd' || voice.name === 'horn')))
          release(source, voice, now);
      }
    }
    wasActive = active;
    wasPlaying = playing;
    score(now, playing, riding);

    // Same gust and crosswind that push loose snow over the lip in weather.js.
    const c = cos(s.heading || 0), h = sin(s.heading || 0);
    const wx = 5.1 + 2.304*cos(.72*clock) + 1.144*cos(1.76*clock-1.3);
    const wz = -1.38 + 1.07*cos(.5*clock+1.91) + .7896*cos(1.88*clock);
    const gust = clamp((wx - 1.65) / 6.9);
    const cross = (c * wx + h * wz) * .12;
    const tailwind = (h * wx - c * wz) * .1;
    const airflow = speed * (1 - .115 * tailwind - .19 * (s.crouch || 0));
    const breeze = (storm ? .192 : weather === 'dawn' ? .076 : .09) * (.73 + .57 * gust);
    const close = airflow * (1 - far);
    // The quiet glide between powder turns ends as a fresh edge loads up.
    const float = near * clamp(2*(depth-.25)) * clamp(1 - spray - .54*brake - .15*abs(edge));
    layer('wind', now, world * hush * (breeze + .081 * close) * (warning ? .73 : 1) * (1 - .09*float),
      .63 + .21 * gust + .27 * close + (storm ? .21 : 0),
      1070 + 770 * gust + close * 2140, -.13 * edge - .095 * cross + .41 * rotation);
    layer('rush', now, airflow * airflow * .243 * hush * (1 - .23*float),
      slow * (.72 + .38 * speed), 410 + speed * 470, -.15 * edge - .11 * cross);
    const ice = s.surface === 'ice', tracked = s.surface === 'tracked', crust = s.surface === 'crust';
    const contact = near * min(speed * 1.52, 1) * replay;
    const grain = slow * (.51 + speed * .55) * (s.board ? .88 : 1);
    const pressure = abs(edge) * .66 + brake * .96 + abs(s.skid || 0) * .23;
    // Pressure loads the outside ski. The tip's metallic rasp sits just
    // outside the wider, softer sound of the snow displaced by both skis.
    const wobble = (s.wobble || 0) * sin(clock * 18);
    const bias = -.47 * edge - .33 * Math.tanh(2.45*edge)
      + .1 * clamp(s.skid || 0, -1, 1) + .25 * wobble;
    layer('powder', now, contact * (.036 + .135 * depth + .14 * spray) * (1 - .16*float),
      grain, 5250 - 1650 * depth - 1170*float, .57 * bias, .038);
    const bite = ice ? .227 : tracked ? .018 : .073 * (1 - depth);
    layer('edge', now, contact * (.03 + pressure * (.19 - .05 * depth) + bite + .11 * abs(wobble)),
      grain * (ice ? 1.21 + .074 * pressure : 1), ice ? 8400 : tracked ? 2140 : 5560 - 2680 * depth,
      bias, .032);
    layer('rattle', now, contact * (s.chatter || 0) * ((tracked ? .16 : .32) + .09 * pressure),
      grain * (tracked ? .73 : ice ? 1.3 : 1), tracked ? 1220 : 4770, .28 * bias, .038);
    const travel = slow * clamp(.14 + 1.01 * speed, .38, 1.45);
    layer('crust', now, crust ? contact * (.39 + .086 * pressure) : 0,
      travel, 7280, .41 * bias, .024);
    layer('grooves', now, tracked ? contact * (.267 + .065 * pressure) : 0,
      travel * (1+.08*abs(edge)), 1420, .59 * bias, .026);

    let loose = 0, side = 0;
    if (riding && s.sluff?.length) {
      for (const p of s.sluff) {
        const dx = p.x - s.x, dd = p.d - s.d;
        const dist = hypot(dx, dd, p.y - s.y);
        const audible = p.mass * clamp(1 - dist / 29) * clamp(p.age * 1.6);
        loose += audible;
        side += audible * .87 * (c * dx - h * dd) / max(6, dist + 2.7);
      }
    }
    const load = riding ? min(.55, .063 * loose + .16 * (s.sluffDanger || 0)) : 0;
    layer('sluff', now, load * hush, slow * (.82 + .5 * load), 820 + 2100 * load,
      side / (loose + .1), .09);

    const distance = heli?.distance ?? 999;
    // A camera cut is not a burst of supersonic motion.
    const radial = !jumped && camera === lastCamera ? (distance - lastDistance) / max(.005, dt) : 0;
    lastCamera = camera;
    lastDistance = distance;
    const flyby = heli ? world * hush * .194 / (1 + (distance / 57) ** 2) : 0;
    layer('rotor', now, flyby, slow * clamp(1 - radial / 340, .91, 1.09),
      700 + 1350 * clamp(1 - distance / 160), heli?.pan || 0, .18);
    const crowdDistance = hypot(s.x || 0, FINISH - (s.d || 0));
    const fans = view === 'results' ? .13 : riding ? .41 / (1 + (crowdDistance / 45) ** 2) : 0;
    const fanSide = riding ? -.64 * (c*(s.x||0) + h*(FINISH-(s.d||0))) / (crowdDistance+14) : 0;
    layer('crowd', now, fans * hush, slow, 980 + 4100 * clamp(fans * 2.8), fanSide, .19);

    const plant = near ? planted(s) : 0;
    if (!near || abs(edge) < .16 || jumped) loadedEdge = 0;
    if (active && !muted) {
      for (const event of events) impact(event, s, now, slow);
      // A ski crosses a patch of exposed ice in a fraction of a second.
      // Its first bite must be heard before the continuous rasp has faded in.
      if (!jumped && near && oldSurface && oldSurface !== s.surface &&
          speed > .38 && now-lastCrossing > .15 && (s.timeSinceLand ?? 1) > .27) {
        lastCrossing = now;
        const tap = clamp(speed)*(.73+.31*pressure);
        const pan = clamp(bias + .23*(2*texture()-1), -1, 1);
        const pitch = travel*(.89+.22*texture());
        if (ice || crust) {
          const name = ice ? 'iceBite' : 'crustSnap';
          counts[name] = (counts[name] || 0) + 1;
          fx(ice ? 'peel' : 'crust', now, tap*(ice ? .34 : .51), pitch*(ice ? 1.26 : 1.14),
            {attack:.002, pan, duration:.21, release:.13});
        } else if (tracked) {
          fx('grooves', now, .25*tap, pitch, {duration:.21, release:.14, pan:.7*pan});
        } else if (s.surface === 'powder') {
          fx('fan', now, .19*tap, pitch, {pan:.53*pan, attack:.014, duration:.42, release:.29});
        }
      }
      // One burst on loading a fresh edge. Require a release before firing
      // on that side again, even if the turn is held for several seconds.
      if (!jumped && near && s.surface === 'powder' && speed > .37 && spray > .24 &&
          abs(edge) > .25 && loadedEdge !== Math.sign(edge) && brake < .6 &&
          (s.timeSinceLand ?? 1) > .35 && now-lastFan > .49 && now-lastCrossing > .32) {
        lastFan = now;
        loadedEdge = Math.sign(edge);
        counts.fan = (counts.fan || 0) + 1;
        fx('fan', now, .16+.19*depth, travel*(.89+.24*texture()),
          {pan:.64*bias, offset:.019*texture(), attack:.044, duration:.54, release:.32});
      }
      if (!jumped && plant && plant !== contactSide && now - lastPlant > .32) {
        counts.plant = (counts.plant || 0) + 1;
        lastPlant = now;
        const pan = .64 * plant;
        fx('shaft', now, .19 - .11 * depth, slow * (1.03 + .18 * random()),
          {attack:.001, duration:.19 - .12*depth, release:.082, pan});
        fx('powder', now + .006, .087 + .091 * depth, .76 * slow,
          {offset:random(), attack:.009, duration:.15, release:.12, pan});
      }
      if (!jumped && near && speed > .43 && brake > .63 && oldBrake <= .63 && now - lastSlash > .45) {
        lastSlash = now;
        fx('powder', now, .29 + .15 * depth, .86 * slow,
          {duration:.56, release:.39, pan:-.63 * edge, attack:.054});
        fx('rattle', now, .25, 1.36 * slow, {offset:random(), duration:.28, release:.17});
      }
    }
    contactSide = plant;
    oldBrake = brake;
    oldSurface = near ? s.surface : undefined;
  }

  const samples = meters.map(m => new Float32Array(m.fftSize));
  function stats() {
    const [left,right] = samples;
    meters[0].getFloatTimeDomainData(left);
    meters[1].getFloatTimeDomainData(right);
    let L = 0, R = 0, cross = 0, peak = 0;
    for (let i = 0; i < left.length; i++) {
      const x = left[i], y = right[i];
      peak = max(peak, abs(x), abs(y));
      L += x*x;
      R += y*y;
      cross += x*y;
    }
    return {
      state: ctx.state, sampleRate: ctx.sampleRate, peakDB:db(peak),
      rmsDB:db(Math.sqrt((L+R)/(2*left.length))), balanceDB:db(Math.sqrt((R+1e-12)/(L+1e-12))),
      correlation:Math.round(100*cross/(Math.sqrt(L*R)||1))/100,
      voices:voices.size, scheduled, counts:{...counts}, layers:Object.fromEntries(
        Object.entries(layers).map(([k,l]) => [k, Math.round(l.volume.gain.value * 1000) / 1000])
      )
    };
  }
  function dispose() {
    // Closing the device ends rendering, but release the graph references too.
    master.disconnect();
    split.disconnect();
    for (const meter of meters) meter.disconnect();
    output.disconnect();
    for (const l of Object.values(layers)) {
      l.source.stop();
      l.source.disconnect();
    }
    for (const source of voices.keys()) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    voices.clear();
    echo.disconnect();
  }
  return { update, cue, stats, dispose };
}

// Generate textures in short idle slices, without opening a device. Calling
// start synchronously from a gesture can unlock a suspended audio context
// even if some textures are still being generated.
function prepare(bank, stopped) {
  return new Promise((resolve, reject) => {
    const memory = { createBuffer: (numberOfChannels, length, sampleRate) =>
      new AudioBuffer({numberOfChannels, length, sampleRate}) };
    const it = prepareBank(memory, bank);
    function slice(deadline) {
      try {
        // A still menu can offer long idle periods. Only take an extra
        // layer when there is room for a full filter and noise pass.
        do {
          if (stopped() || it.next().done) return resolve();
        } while (deadline?.timeRemaining() > 14);
        schedule();
      } catch (error) {
        reject(error);
      }
    }
    function schedule() {
      if (globalThis.requestIdleCallback) requestIdleCallback(slice, {timeout:45});
      else setTimeout(slice, 1);
    }
    schedule();
  });
}

export function createAudio() {
  let ctx, graph, disposed = false, error = '', queued;
  const bank = {};
  const AudioDevice = globalThis.AudioContext;
  const failure = e => {
    error = String(e);
    return false;
  };
  const ready = AudioDevice ? prepare(bank, () => disposed).catch(failure) : null;
  // A backgrounded page may stop receiving display frames immediately.
  // Mute on the visibility event itself, then let the next frame resume.
  function quiet() {
    if (globalThis.document?.hidden && graph) {
      queued = null;
      graph.update({}, 1/60, {sound:false}, ctx.currentTime);
    }
  }
  globalThis.document?.addEventListener('visibilitychange', quiet);
  function start() {
    if (!ready || disposed) return Promise.resolve(false);
    if (graph && ctx.state === 'running') return Promise.resolve(true);
    try {
      ctx ??= new AudioDevice({latencyHint:'interactive'});
      const resume = ctx.state === 'running' ? true : ctx.resume();
      return Promise.all([resume, ready]).then(([,prepared]) => {
        if (disposed || prepared === false) return false;
        graph ??= mixer(ctx, bank);
        return ctx.state === 'running';
      }).catch(failure);
    } catch (e) {
      return Promise.resolve(failure(e));
    }
  }
  function update(s, dt, options = {}) {
    if (!graph || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    graph.update(s ?? {}, dt || 1/60, options, t);
    if (queued) {
      if (t - queued.t < .5) graph.cue(queued.name, t);
      queued = null;
    }
  }
  function cue(name) {
    if (disposed || !ctx) return;
    if (graph && ctx.state === 'running') graph.cue(name, ctx.currentTime);
    else queued = {name, t:ctx.currentTime};
  }
  function destroy() {
    if (disposed) return;
    disposed = true;
    globalThis.document?.removeEventListener('visibilitychange', quiet);
    graph?.dispose();
    graph = null;
    if (ctx && ctx.state !== 'closed') ctx.close().catch(failure);
    ctx = null;
    queued = null;
    for (const name of Object.keys(bank)) delete bank[name];
  }
  return { start, update, cue, destroy, stats: () => ({
    ready:!!graph, state:disposed ? 'closed' : ctx?.state ?? 'idle', error, ...graph?.stats()
  }) };
}

// Development hook. Each frame supplies {at, state, context, cues}. All
// automation runs against the same graph as the game, with an offline clock.
export async function renderAudioProbe(frames, {duration, sampleRate = 48000}) {
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  const bank = {};
  for (const _ of prepareBank(ctx, bank)) { /* consume without idle waits */ }
  const graph = mixer(ctx, bank);
  let last = 0;
  for (const {at, state, context, cues = []} of frames) {
    graph.update(state ?? {}, at - last || 1/60, context ?? {}, at);
    for (const name of cues) graph.cue(name, at);
    last = at;
  }
  const buffer = await ctx.startRendering();
  return { buffer, stats:graph.stats() };
}
