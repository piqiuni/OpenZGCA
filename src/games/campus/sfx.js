// Procedural Web Audio synthesizer shared by 3D campus games. Zero external audio assets.
export function createSfx(ctx) {
  let ac = null
  let noiseBuf = null
  let muted = false
  const loops = new Set()

  function ensure() {
    if (muted || typeof window === 'undefined') return null
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    if (!ac) {
      ac = new AC()
      const len = ac.sampleRate * 2
      noiseBuf = ac.createBuffer(1, len, ac.sampleRate)
      const data = noiseBuf.getChannelData(0)
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {})
    return ac
  }

  function tone(freq, dur = 0.12, { type = 'triangle', gain = 0.09, slideTo = null } = {}) {
    const a = ensure()
    if (!a) return
    const now = a.currentTime
    const osc = a.createOscillator()
    const g = a.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(30, freq), now)
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), now + dur)
    g.gain.setValueAtTime(gain, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    osc.connect(g).connect(a.destination)
    osc.start(now)
    osc.stop(now + dur + 0.02)
  }

  function burst(dur = 0.14, { freq = 1100, q = 1.2, gain = 0.12, filterType = 'bandpass' } = {}) {
    const a = ensure()
    if (!a || !noiseBuf) return
    const now = a.currentTime
    const src = a.createBufferSource()
    src.buffer = noiseBuf
    const filter = a.createBiquadFilter()
    filter.type = filterType
    filter.frequency.setValueAtTime(freq, now)
    filter.Q.value = q
    const g = a.createGain()
    g.gain.setValueAtTime(gain, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    src.connect(filter).connect(g).connect(a.destination)
    src.start(now, Math.random() * 1.2, dur + 0.02)
  }

  function createContinuous(setup) {
    let handle = null
    return {
      update(...args) {
        if (muted) {
          if (handle?.mute) handle.mute()
          return
        }
        const a = ensure()
        if (!a) return
        if (!handle) {
          handle = setup(a, noiseBuf)
          loops.add(handle)
        }
        handle.update(...args)
      },
      stop() {
        if (!handle) return
        try { handle.stop?.() } catch {}
        loops.delete(handle)
        handle = null
      },
    }
  }

  function pauseAll() {
    if (ac && ac.state === 'running') ac.suspend().catch(() => {})
  }
  function resumeAll() {
    if (!muted && ac && ac.state === 'suspended') ac.resume().catch(() => {})
  }
  function dispose() {
    for (const loop of loops) { try { loop.stop?.() } catch {} }
    loops.clear()
    if (ac) { ac.close().catch(() => {}); ac = null; noiseBuf = null }
  }

  ctx?.events?.on('paused', pauseAll)
  ctx?.events?.on('running', resumeAll)
  ctx?.events?.on('finished', pauseAll)
  ctx?.cleanup?.(dispose)

  return {
    tone,
    burst,
    createContinuous,
    get muted() { return muted },
    toggleMute() {
      muted = !muted
      if (muted) pauseAll()
      else resumeAll()
      return muted
    },
    chime(combo = 1) {
      const f = 480 + Math.min(480, combo * 70)
      tone(f, 0.14, { type: 'triangle', gain: 0.09, slideTo: f * 1.35 })
    },
    shot(heavy = false) {
      burst(heavy ? 0.16 : 0.09, { freq: heavy ? 620 : 1400, q: 0.9, gain: heavy ? 0.18 : 0.13, filterType: 'lowpass' })
      tone(heavy ? 120 : 210, 0.08, { type: 'sawtooth', gain: 0.11, slideTo: 45 })
    },
    impact() {
      burst(0.18, { freq: 380, q: 0.8, gain: 0.14, filterType: 'lowpass' })
      tone(95, 0.12, { type: 'sine', gain: 0.12, slideTo: 38 })
    },
    build() {
      tone(290, 0.07, { type: 'square', gain: 0.07, slideTo: 440 })
      burst(0.06, { freq: 1800, q: 2, gain: 0.07 })
    },
    alarm() {
      tone(540, 0.28, { type: 'sawtooth', gain: 0.07, slideTo: 410 })
    },
  }
}
