import skyUrl from './sky.webp'
import roadUrl from './road.webp'
import lawnUrl from './lawn.webp'
import regionColorUrl from './region-color.webp'
export const decoded = {}
function decodeImage(name, src) {
  if (decoded[name] || typeof Image === 'undefined') return Promise.resolve()
  const img = new Image()
  img.decoding = 'async'
  img.src = src
  return img.decode().then(() => { decoded[name] = img }).catch(() => {})
}
export const surfacesReady = Promise.all([
  decodeImage('sky', skyUrl),
  decodeImage('regionColor', regionColorUrl),
])
let detailPromise
export function loadDetailSurfaces() {
  return detailPromise ??= Promise.all([
    surfacesReady,
    decodeImage('road', roadUrl),
    decodeImage('lawn', lawnUrl),
  ])
}
