export const RADIO_CHANNELS = [
  { id: 'off', label: '关闭电台', desc: '仅保留环境音效' },
  { id: 'lofi', label: '静谧 Lo-Fi', desc: '中关村午后电钢琴' },
  { id: 'synth', label: '中关村夜航', desc: '复古城市合成器' },
  { id: 'rain-cafe', label: '雨夜咖啡', desc: '温暖氛围和弦' },
]

const CHORDS = {
  lofi: [[261.63, 329.63, 392.0, 493.88], [220.0, 261.63, 329.63, 392.0], [174.61, 220.0, 261.63, 329.63], [196.0, 246.94, 293.66, 392.0]],
  synth: [[220.0, 261.63, 329.63], [174.61, 220.0, 261.63], [261.63, 329.63, 392.0], [196.0, 246.94, 293.66]],
  'rain-cafe': [[196.0, 246.94, 293.66, 369.99], [164.81, 196.0, 246.94, 329.63], [130.81, 196.0, 246.94, 329.63], [146.83, 220.0, 293.66, 369.99]],
}

export function createWalkAudio() {
  let ctx = null
  let master = null
  let muted = false
  let radioId = 'off'
  let rainGain = null
  let rainSource = null
  let engineOsc = null
  let engineGain = null
  let noiseBuf = null
  let chordStep = 0
  let chordTimer = 0
  let stepToggle = false
  let driveCarAudio = null
  let driveCarAudioLoading = false
  let driveCarAudioFailed = false
  let lastCarSpeed = 0

  const DRIVE_AUDIO_SPEC = {
    audio: { cyl: 6, turbo: false, gearbox: 'pdk', tone: 1500, rasp: 0.55, pops: 0.55, intake: 0.7, sub: 0.1 },
    engine: { idle: 900, redline: 9000 },
    engine_model: {
      cyl: 6, intakeLen: 85, exhaustLen: 48, extractorLen: 52,
      straightPipeLen: 58, mufflerElements: [5, 8, 11, 14], mufflerAction: 0.12,
      ignitionTime: 0.008, intakeOpen: 0.22, intakeClosed: 0.9,
      exhaustOpen: 0.22, exhaustClosed: 0.95,
      outletGain: 1.0, intakeMix: 0.8, blockMix: 0.55, decelPops: 0.3, level: 0.5,
    },
  }

  function ensureDriveCarAudio() {
    if (muted || typeof window === 'undefined' || driveCarAudio || driveCarAudioLoading || driveCarAudioFailed) return
    driveCarAudioLoading = true
    import('../games/engines/drive/audio.js').then(({ CarAudio }) => {
      if (muted) { driveCarAudioLoading = false; return }
      const ca = new CarAudio()
      ca.start()
      ca.setEngine?.(DRIVE_AUDIO_SPEC)
      driveCarAudio = ca
      driveCarAudioLoading = false
    }).catch(() => {
      driveCarAudioFailed = true
      driveCarAudioLoading = false
    })
  }

  function ensureCtx() {
    if (muted) return null
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      return ctx
    }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AC) return null
    try {
      ctx = new AC()
      master = ctx.createGain()
      master.gain.value = 0.55
      master.connect(ctx.destination)

      // Reusable 2s filtered white/pink noise buffer for rain, footsteps, tire drift
      const len = ctx.sampleRate * 2
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate)
      const data = noiseBuf.getChannelData(0)
      let b0 = 0, b1 = 0, b2 = 0
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1
        b0 = 0.997 * b0 + white * 0.029
        b1 = 0.985 * b1 + white * 0.032
        b2 = 0.950 * b2 + white * 0.048
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.18) * 1.5))
      }

      // Looping rain bed
      rainSource = ctx.createBufferSource()
      rainSource.buffer = noiseBuf
      rainSource.loop = true
      const rainFilter = ctx.createBiquadFilter()
      rainFilter.type = 'bandpass'
      rainFilter.frequency.value = 1150
      rainFilter.Q.value = 0.55
      rainGain = ctx.createGain()
      rainGain.gain.value = 0
      rainSource.connect(rainFilter).connect(rainGain).connect(master)
      rainSource.start()

      // Soft EV / coupe hum oscillator
      engineOsc = ctx.createOscillator()
      engineOsc.type = 'triangle'
      engineOsc.frequency.value = 55
      const engFilter = ctx.createBiquadFilter()
      engFilter.type = 'lowpass'
      engFilter.frequency.value = 260
      engineGain = ctx.createGain()
      engineGain.gain.value = 0
      engineOsc.connect(engFilter).connect(engineGain).connect(master)
      engineOsc.start()
      return ctx
    } catch {
      ctx = null
      return null
    }
  }

  function unlock() {
    ensureCtx()
  }

  function playTone(freq, dur, type = 'sine', vol = 0.08, delay = 0, endFreq = null) {
    const c = ensureCtx()
    if (!c || !master) return
    const now = c.currentTime + delay
    const osc = c.createOscillator()
    const g = c.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freq, now)
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur)
    g.gain.setValueAtTime(0.0001, now)
    g.gain.linearRampToValueAtTime(vol, now + 0.015)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    osc.connect(g).connect(master)
    osc.start(now)
    osc.stop(now + dur + 0.02)
  }

  function playNoiseBurst(dur, freq, q, vol) {
    const c = ensureCtx()
    if (!c || !master || !noiseBuf) return
    const now = c.currentTime
    const src = c.createBufferSource()
    src.buffer = noiseBuf
    const filter = c.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = freq
    filter.Q.value = q
    const g = c.createGain()
    g.gain.setValueAtTime(vol, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    src.connect(filter).connect(g).connect(master)
    src.start(now, Math.random() * 1.4, dur)
  }

  function playFootstep(surface = 'pave', wet = false) {
    if (muted || !ctx || ctx.state !== 'running') return
    stepToggle = !stepToggle
    const base = surface === 'road' ? 240 : 420
    playNoiseBurst(0.06, base + (stepToggle ? 55 : -45), 2.2, 0.08)
    if (wet) playNoiseBurst(0.08, 2200, 1.4, 0.045)
  }

  function playJump() {
    playTone(150, 0.16, 'sine', 0.07, 0, 290)
  }

  function playLand() {
    playNoiseBurst(0.11, 180, 1.2, 0.14)
  }

  function playHorn(type = 'car') {
    if (type === 'bike') {
      playTone(1680, 0.28, 'sine', 0.1, 0, 1580)
      playTone(2520, 0.22, 'sine', 0.05, 0.02, 2400)
    } else if (type === 'shuttle') {
      playTone(440, 0.14, 'triangle', 0.08, 0)
      playTone(554.37, 0.16, 'triangle', 0.08, 0.15)
    } else if (type === 'robotaxi') {
      playTone(587.33, 0.18, 'sine', 0.08, 0)
      playTone(880, 0.24, 'sine', 0.07, 0.12)
    } else {
      playTone(349.23, 0.24, 'sawtooth', 0.05, 0)
      playTone(440, 0.24, 'sawtooth', 0.04, 0)
    }
  }

  function playGateChime() {
    playTone(523.25, 0.16, 'sine', 0.065, 0)
    playTone(783.99, 0.24, 'sine', 0.065, 0.12)
  }

  function playTeleport() {
    playTone(392, 0.14, 'sine', 0.06, 0, 784)
    playTone(587.33, 0.22, 'triangle', 0.055, 0.07, 1174.66)
  }

  function playDoorLatch() {
    playNoiseBurst(0.06, 1400, 3.0, 0.09)
    playTone(210, 0.05, 'triangle', 0.06, 0.02, 130)
  }

  function playDoorClose() {
    playNoiseBurst(0.11, 220, 1.3, 0.16)
    playTone(95, 0.1, 'sine', 0.09, 0, 52)
  }

  function playButtonBeep() {
    playTone(1046.5, 0.08, 'sine', 0.055, 0)
  }

  function playMissionComplete() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => playTone(f, 0.36, 'triangle', 0.085, i * 0.09))
  }

  function playNotification() {
    playTone(880, 0.12, 'sine', 0.05, 0)
    playTone(1174.66, 0.18, 'sine', 0.045, 0.08)
  }

  function playPhonePull(opening = true) {
    playNoiseBurst(0.09, opening ? 920 : 620, 1.8, 0.045)
    if (opening) playTone(980, 0.07, 'sine', 0.025, 0.14, 1320)
    else playTone(760, 0.06, 'sine', 0.02, 0.02, 480)
  }

  function updateAmbience({ rain = 0, indoors = false, vehicleSpeed = 0, vehicleType = null, drifting = false, dt = 0.016 }) {
    if (muted || !ctx || ctx.state !== 'running') return
    const now = ctx.currentTime
    if (rainGain) {
      const targetRain = rain * (indoors ? 0.025 : 0.11)
      rainGain.gain.setTargetAtTime(targetRain, now, 0.25)
    }
    if (engineGain && engineOsc) {
      const spd = Math.abs(vehicleSpeed)
      if (vehicleType === 'car') {
        ensureDriveCarAudio()
        if (driveCarAudio) {
          // Use waveguide CarAudio synth for Porsche/Elantra driving
          engineGain.gain.setTargetAtTime(0, now, 0.12)
          const accel = (spd - lastCarSpeed) / Math.max(0.016, dt)
          const gear = spd < 6 ? 1 : spd < 11 ? 2 : spd < 16 ? 3 : spd < 21 ? 4 : 5
          const gearTop = [0, 8, 13, 18, 23, 30][gear]
          const gearLow = [0, 0, 5, 9, 14, 19][gear]
          const frac = Math.max(0, Math.min(1, (spd - gearLow) / Math.max(1, gearTop - gearLow)))
          const rpm = 950 + frac * 6600
          const thr = Math.max(0, Math.min(1, accel > 0.35 ? 0.9 : spd > 0.8 ? 0.35 : 0))
          const brk = accel < -1.5 ? 0.85 : 0
          try {
            driveCarAudio.update?.({
              spec: DRIVE_AUDIO_SPEC,
              rpm, speed: spd, gear,
              onTrack: true, surf: 0, tcCut: 0, scrape: 0, landImpact: 0,
              ctrl: { throttle: thr, brake: brk },
              wheels: [{ contact: true, slipAngle: drifting ? 0.22 : 0.01, slipRatio: drifting ? 0.12 : 0, surf: 0 }],
              airborne: false,
            }, dt)
          } catch {}
        } else {
          engineOsc.frequency.setTargetAtTime(54 + spd * 7.5, now, 0.12)
          engineGain.gain.setTargetAtTime(0.018 + Math.min(0.06, spd * 0.004), now, 0.12)
        }
      } else if (vehicleType && vehicleType !== 'bike') {
        if (driveCarAudio?.engineGain) driveCarAudio.engineGain.gain.setTargetAtTime(0, now, 0.1)
        const pitch = vehicleType === 'robotaxi' ? 95 + spd * 11 : 72 + spd * 8
        engineOsc.frequency.setTargetAtTime(pitch, now, 0.12)
        engineGain.gain.setTargetAtTime(0.018 + Math.min(0.06, spd * 0.004), now, 0.12)
      } else {
        if (driveCarAudio?.engineGain) driveCarAudio.engineGain.gain.setTargetAtTime(0, now, 0.1)
        engineGain.gain.setTargetAtTime(0, now, 0.15)
      }
      lastCarSpeed = spd
    }
    if (drifting && Math.random() < dt * 10) {
      playNoiseBurst(0.11, 1650, 5.5, 0.065)
    }
    if (radioId !== 'off' && CHORDS[radioId]) {
      chordTimer -= dt
      if (chordTimer <= 0) {
        const prog = CHORDS[radioId]
        const chord = prog[chordStep % prog.length]
        chordStep++
        chordTimer = radioId === 'synth' ? 2.2 : 3.2
        const type = radioId === 'synth' ? 'triangle' : 'sine'
        chord.forEach((f, idx) => playTone(f, chordTimer * 0.92, type, 0.024, radioId === 'synth' ? idx * 0.14 : 0))
      }
    }
  }

  function dispose() {
    try {
      driveCarAudio?.dispose?.()
      rainSource?.stop()
      engineOsc?.stop()
      ctx?.close?.()
    } catch {}
    driveCarAudio = null
    ctx = null
    master = rainGain = rainSource = engineOsc = engineGain = null
  }

  return {
    unlock,
    get muted() { return muted },
    setMuted(next) {
      muted = Boolean(next)
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.55, ctx.currentTime, 0.05)
      if (driveCarAudio?.master && driveCarAudio.ctx) {
        driveCarAudio.master.gain.setTargetAtTime(muted ? 0 : 0.45, driveCarAudio.ctx.currentTime, 0.05)
      }
    },
    get radio() { return radioId },
    setRadio(id) {
      if (!RADIO_CHANNELS.some(c => c.id === id)) return
      radioId = id
      chordTimer = 0.05
      if (id !== 'off') ensureCtx()
    },
    playFootstep,
    playJump,
    playLand,
    playHorn,
    playGateChime,
    playTeleport,
    playDoorLatch,
    playDoorClose,
    playButtonBeep,
    playMissionComplete,
    playNotification,
    playPhonePull,
    updateAmbience,
    dispose,
  }
}
