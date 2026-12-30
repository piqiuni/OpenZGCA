export function gameStore(id, storage = () => localStorage) {
  const prefix = `openzgca.game.${id}:`
  return {
    get(key, fallback = null) {
      try { return JSON.parse(storage().getItem(prefix + key)) ?? fallback } catch { return fallback }
    },
    set(key, value) {
      try { storage().setItem(prefix + key, JSON.stringify(value)); return true } catch { return false }
    },
    remove(key) { try { storage().removeItem(prefix + key); return true } catch { return false } },
  }
}

export function createServices(id, { root, signal, cleanup, clock }) {
  const bus = new EventTarget(), cache = new Map(), sounds = new Set()
  const events = {
    on(name, fn) {
      const listener = event => fn(event.detail)
      bus.addEventListener(name, listener, { signal })
      return () => bus.removeEventListener(name, listener)
    },
    emit(name, detail) { bus.dispatchEvent(new CustomEvent(name, { detail })) },
  }
  function asset(path) {
    const url = new URL(path, document.baseURI)
    if (url.origin !== location.origin && url.protocol !== 'data:') throw Error('Only local game assets are supported')
    return url.href
  }
  function cached(key, load) {
    if (!cache.has(key)) cache.set(key, load().catch(error => { cache.delete(key); throw error }))
    return cache.get(key)
  }
  const assets = {
    image: path => cached('image:' + path, async () => {
      const image = new Image()
      image.src = asset(path)
      await image.decode()
      signal.throwIfAborted()
      return image
    }),
    bytes: path => cached('bytes:' + path, async () => {
      const res = await fetch(asset(path), { signal, redirect: 'error' })
      if (!res.ok) throw Error(`Asset ${res.status}`)
      return res.arrayBuffer()
    }),
  }
  const playing = new Set()
  events.on('paused', () => {
    for (const sound of sounds) if (!sound.paused) { playing.add(sound); sound.pause() }
  })
  events.on('running', () => {
    for (const sound of playing) sound.play().catch(() => {})
    playing.clear()
  })
  const stopAudio = () => {
    for (const sound of sounds) { sound.pause(); sound.removeAttribute('src'); sound.load() }
    sounds.clear()
    playing.clear()
  }
  events.on('finished', stopAudio)
  cleanup(stopAudio)
  function audio(path, { loop = false, volume = 1 } = {}) {
    signal.throwIfAborted()
    const sound = new Audio(asset(path))
    sound.loop = loop
    sound.volume = volume
    sounds.add(sound)
    return sound
  }
  function toast(text, ms = 1800) {
    const el = document.createElement('output')
    el.className = 'game-toast'
    el.textContent = text
    root.append(el)
    clock.after(ms, () => el.remove())
  }
  return { store: gameStore(id), events, assets, audio, toast }
}
