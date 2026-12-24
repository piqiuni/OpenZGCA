import welcome from './welcome.wav'
import sleep from './sleep.wav'

const OVERLAY_SELECTOR = '#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],#printDialog[open]'
const occluded = () => typeof document !== 'undefined' && (document.hidden ||
  !!document.querySelector?.(OVERLAY_SELECTOR))

// Root, third, fifth and colour tone for each bar, in MIDI pitches.
const songs = [
  { beat:.84, chords:[[48,52,55,59],[45,48,52,55],[41,45,48,52],[43,47,50,57]], melody:[2,3,1,2, 3,2,1,0] },
  { beat:.96, chords:[[50,53,57,60],[43,47,50,55],[48,52,55,59],[45,48,52,55]], melody:[1,2,3,2, 0,1,2,1] },
  { beat:.76, chords:[[41,45,48,52],[48,52,55,59],[43,47,50,57],[45,48,52,55]], melody:[3,2,0,1, 2,1,3,2] },
]

export function roomAudio() {
  let ctx, bus, timer, voice, lastSong, playing = false
  function volume() {
    if (bus) bus.gain.setTargetAtTime(voice ? .18 : .8,ctx.currentTime,.12)
  }
  function playVoice(clip) {
    if (clip !== voice || occluded()) return
    clip.play().catch(()=>{
      if (voice === clip) {
        voice = null
        volume()
      }
    })
  }
  function speak(src) {
    voice?.pause()
    voice = null
    if (src) {
      const clip = voice = new Audio(src)
      clip.onended = () => {
        if (voice === clip) { voice = null; volume() }
      }
      playVoice(clip)
    }
    volume()
  }
  function note(pitch,time,level) {
    const tone = ctx.createOscillator()
    const envelope = ctx.createGain()
    tone.frequency.value = 440 * 2 ** ((pitch-69)/12)
    envelope.gain.setValueAtTime(0,time)
    envelope.gain.linearRampToValueAtTime(level,time+.035)
    envelope.gain.exponentialRampToValueAtTime(.0001,time+2.8)
    tone.connect(envelope).connect(bus)
    tone.start(time)
    tone.stop(time+2.85)
  }
  function resume() {
    if (occluded() || ctx?.state !== 'suspended') return
    const pending = ctx.resume()
    pending?.catch?.(()=>{})
  }
  function start() {
    if (occluded()) return
    ctx ??= new AudioContext()
    resume()
    bus = ctx.createGain()
    bus.connect(ctx.destination)
    bus.gain.value = 0
    volume()
    let bar = 0, time = ctx.currentTime+.04
    function schedule() {
      if (bar%16===0) {
        const choices = songs.filter(song=>song!==lastSong)
        lastSong = choices[Math.floor(Math.random()*choices.length)]
      }
      const {beat,chords,melody} = lastSong
      const chord = chords[bar%4]
      time = Math.max(time,ctx.currentTime)
      note(chord[0]-12,time,.09)
      ;[0,2,1,3,2,1].forEach((degree,i)=>note(chord[degree],time+i*beat/2,.048))
      note(chord[melody[bar%8]]+12,time+beat*.5,.082)
      note(chord[melody[(bar+1)%8]]+12,time+beat*2.5,.062)
      bar++
      time += beat*4
      timer = setTimeout(schedule,Math.max(200,(time-ctx.currentTime-.35)*1000))
    }
    schedule()
  }
  function stop() {
    clearTimeout(timer)
    timer = null
    if (bus) {
      const old = bus
      bus = null
      old.gain.setTargetAtTime(0,ctx.currentTime,.045)
      setTimeout(()=>old.disconnect(),300)
    }
    if (ctx?.state === 'running') {
      const suspended = ctx.suspend()
      suspended?.catch?.(()=>{})
    }
  }
  function syncAudio() {
    if (occluded()) {
      if (bus) stop()
      voice?.pause()
      return
    }
    if (playing) {
      if (!bus && window.AudioContext) start()
      else resume()
    }
    if (voice?.paused) playVoice(voice)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange',syncAudio)
    document.addEventListener('openzgca-visibility',syncAudio)
  }
  return {
    update(action,state,{arrival=false}={}) {
      playing = !!state.speaker
      if (arrival) speak(welcome)
      else if (action==='sleep') speak(sleep)
      else if (['away','reset','wake'].includes(action) || (action==='press' && state.autoAway)) speak()
      else if (!state.speaker && action==='speaker') speak()
      if (occluded()) {
        if (bus) stop()
        voice?.pause()
        return
      }
      if (!state.speaker) stop()
      else if (!bus && window.AudioContext) start()
      else resume()
      if (voice?.paused) playVoice(voice)
    },
    close() {
      playing = false
      speak()
      stop()
    },
  }
}
