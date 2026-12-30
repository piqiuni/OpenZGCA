import { createServices } from './services.js'

// Timers track active wall time. Physics steps are capped separately after a slow frame.
export function createClock(now = () => performance.now(), request = requestAnimationFrame, cancel = cancelAnimationFrame) {
  const frames = new Set(), timers = new Set()
  let pending = null, stopped = false, pausedAt = null, offset = 0, last = now()
  const time = () => (pausedAt ?? now()) - offset
  function schedule() {
    if (!stopped && pausedAt === null && pending === null && (frames.size || timers.size)) pending = request(tick)
  }
  function tick() {
    pending = null
    const current = time(), dt = Math.min(.05, Math.max(0, (current - last) / 1000))
    last = current
    for (const t of timers) {
      if (pausedAt !== null || current < t.due) continue
      if (t.period) t.due += t.period * (1 + Math.floor((current - t.due) / t.period))
      else timers.delete(t)
      t.fn()
    }
    for (const fn of frames) if (pausedAt === null) fn(dt)
    schedule()
  }
  function timer(ms, fn, repeat) {
    if (!Number.isFinite(ms) || ms < 0 || (repeat && !ms)) throw new RangeError('Invalid timer interval')
    const t = { fn, due: time() + ms, period: repeat ? ms : 0 }
    timers.add(t)
    schedule()
    return () => timers.delete(t)
  }
  return {
    time,
    after: (ms, fn) => timer(ms, fn, false), every: (ms, fn) => timer(ms, fn, true),
    frame(fn) {
      if (!frames.size) last = time()
      frames.add(fn)
      schedule()
      return () => frames.delete(fn)
    },
    pause() {
      if (pausedAt !== null) return
      pausedAt = now()
      if (pending !== null) cancel(pending)
      pending = null
    },
    resume() {
      if (pausedAt === null) return
      offset += now() - pausedAt
      pausedAt = null
      last = time()
      schedule()
    },
    stop() {
      stopped = true
      if (pending !== null) cancel(pending)
      timers.clear()
      frames.clear()
    },
  }
}

export function mountGame(container, { id, load }, host = {}) {
  let current, destroyed = false
  function restart() {
    if (destroyed) return
    current?.destroy()
    const root = document.createElement('div')
    root.className = 'game-root'
    root.dataset.game = id
    container.replaceChildren(root)
    const controller = new AbortController(), { signal } = controller
    const clock = createClock(), disposers = []
    let state = 'loading', manual = false
    const status = text => { if (!signal.aborted && state !== 'finished') host.onStatus?.(String(text)) }
    function cleanup(fn) {
      if (signal.aborted) fn()
      else disposers.push(fn)
    }
    function on(target, type, fn, options) {
      const handler = e => {
        if (state === 'running' || ['blur', 'keyup', 'pointercancel', 'pointerup', 'resize'].includes(type)) fn(e)
      }
      target.addEventListener(type, handler, options)
      const off = () => target.removeEventListener(type, handler, options)
      cleanup(off)
      return off
    }
    function action(map, fn) {
      return on(window, 'keydown', e => {
        if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.target?.isContentEditable ||
          e.target?.closest?.('input,textarea,select,[role="textbox"]') ||
          (e.target?.closest?.('button,a') && ['Space','Enter'].includes(e.code))) return
        if (!Object.hasOwn(map, e.code)) return
        e.preventDefault()
        if (!e.repeat) fn(map[e.code], e)
      })
    }
    const services = createServices(id, { root, signal, cleanup, clock })
    function transition(next) {
      state = next
      root.inert = next === 'paused' || next === 'finished'
      root.dataset.state = next
      host.onState?.(state)
    }
    function sync() {
      if (!['running','paused'].includes(state)) return
      const paused = manual || document.hidden
      if (paused === (state === 'paused')) return
      if (paused) clock.pause()
      else clock.resume()
      transition(paused ? 'paused' : 'running')
      services.events.emit(state)
    }
    function finish(message) {
      if (signal.aborted || state === 'finished') return
      status(message)
      clock.stop()
      transition('finished')
      services.events.emit('finished', message)
    }
    document.addEventListener('visibilitychange', sync, { signal })
    current = {
      pause(value) { manual = value; sync() },
      destroy() {
        if (signal.aborted) return
        controller.abort()
        clock.stop()
        for (const dispose of disposers.reverse()) {
          try { dispose() } catch (error) { console.error(error) }
        }
        root.remove()
      },
    }
    transition('loading')
    status('加载中…')
    async function start() {
      try {
        const game = await load()
        if (signal.aborted) return
        status('')
        transition('running')
        sync()
        const release = await game.setup({ ...services, root, signal, status, finish, on, cleanup, action,
          frame: clock.frame, after: clock.after, every: clock.every, time: clock.time, landmarks: host.landmarks || [] })
        if (typeof release === 'function') cleanup(release)
      } catch (error) {
        if (signal.aborted) return
        current.destroy()
        host.onState?.('error')
        host.onStatus?.('加载失败，请重新开始')
        console.error(error)
      }
    }
    void start()
  }
  restart()
  return { restart, pause: () => current.pause(true), resume: () => current.pause(false),
    destroy() { if (!destroyed) current.destroy(); destroyed = true } }
}
