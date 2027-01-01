// 4-Motor Independent Harmonic FPV Quadcopter Web Audio Synth + BLHeli_32 Startup Chime
export class FpvAudio {
  constructor() {
    this.ctx = null
    this.started = false
    this.muted = false
    this.motors = []
    this.wind = null
    this.wash = null
  }

  start() {
    if (this.started || this.muted || typeof window === 'undefined') return
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    this.started = true
    const ac = (this.ctx = new AC())
    this.master = ac.createGain()
    this.master.gain.value = 0.28
    this.master.connect(ac.destination)

    // Shared noise buffer for wind & prop-wash flutter
    const buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1

    const detune = [0.985, 1.012, 0.996, 1.024]
    for (let i = 0; i < 4; i++) {
      const osc = ac.createOscillator()
      const harm = ac.createOscillator()
      osc.type = 'sawtooth'
      harm.type = 'triangle'
      const bp = ac.createBiquadFilter()
      bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 1.8
      const g = ac.createGain(); g.gain.value = 0.0001
      osc.connect(bp); harm.connect(bp); bp.connect(g).connect(this.master)
      osc.start(); harm.start()
      this.motors.push({ osc, harm, bp, g, detune: detune[i] })
    }

    const mkNoise = (type, freq, q) => {
      const src = ac.createBufferSource(); src.buffer = buf; src.loop = true
      const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q
      const g = ac.createGain(); g.gain.value = 0.0001
      src.connect(f); f.connect(g); g.connect(this.master)
      src.start()
      return { f, g, src }
    }
    this.wind = mkNoise('bandpass', 520, 0.8)
    this.wash = mkNoise('bandpass', 240, 2.2)

    // Classic BLHeli_32 ESC arming chime (do-re-mi-beeeep!)
    this.armingChime()
  }

  armingChime() {
    if (!this.ctx || this.muted) return
    const ac = this.ctx, now = ac.currentTime
    const notes = [[1046, 0.09], [1175, 0.09], [1318, 0.09], [1568, 0.16], [2093, 0.24]]
    let t = now + 0.04
    for (const [f, dur] of notes) {
      const o = ac.createOscillator(), g = ac.createGain()
      o.type = 'square'; o.frequency.setValueAtTime(f, t)
      g.gain.setValueAtTime(0.08, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.connect(g).connect(this.master)
      o.start(t); o.stop(t + dur + 0.01)
      t += dur + 0.025
    }
  }

  gateChime(n = 1) {
    if (!this.ctx || this.muted) return
    const ac = this.ctx, now = ac.currentTime
    const f = 580 + Math.min(600, n * 65)
    const o = ac.createOscillator(), g = ac.createGain()
    o.type = 'triangle'; o.frequency.setValueAtTime(f, now)
    o.frequency.exponentialRampToValueAtTime(f * 1.45, now + 0.13)
    g.gain.setValueAtTime(0.18, now); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14)
    o.connect(g).connect(this.master); o.start(now); o.stop(now + 0.16)
  }

  update(motors, speed, propWash) {
    if (!this.started || !this.ctx || this.ctx.state !== 'running') return
    const t = this.ctx.currentTime
    for (let i = 0; i < 4; i++) {
      const m = this.motors[i], r = motors[i] || 0.15
      const f = (125 + r * 390 + speed * 5.5) * m.detune
      m.osc.frequency.setTargetAtTime(f, t, 0.025)
      m.harm.frequency.setTargetAtTime(f * 2.01, t, 0.025)
      m.bp.frequency.setTargetAtTime(320 + f * 2.2, t, 0.04)
      m.g.gain.setTargetAtTime(this.muted ? 0.0001 : 0.022 + r * 0.055, t, 0.04)
    }
    this.wind.f.frequency.setTargetAtTime(350 + speed * 38, t, 0.05)
    this.wind.g.gain.setTargetAtTime(this.muted ? 0.0001 : Math.min(0.24, speed * 0.007), t, 0.05)
    this.wash.g.gain.setTargetAtTime(this.muted ? 0.0001 : propWash * 0.22, t, 0.04)
  }

  setMuted(v) {
    this.muted = !!v
    if (this.ctx) {
      if (this.muted && this.ctx.state === 'running') this.ctx.suspend().catch(() => {})
      else if (!this.muted && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
    }
  }

  dispose() {
    if (this.ctx && this.ctx.state !== 'closed') this.ctx.close().catch(() => {})
    this.ctx = null; this.started = false; this.motors = []
  }
}
