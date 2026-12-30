// Baked lettering and flag textures for the campus model. Marks belong to their respective institutions.
const sources = {
  plaque: new URL('./mark-plaque.webp', import.meta.url).href,
  academy: new URL('./mark-academy.webp', import.meta.url).href,
  a: new URL('./mark-a.webp', import.meta.url).href,
  i: new URL('./mark-i.webp', import.meta.url).href,
}
export const marks = {}
let ready
export const loadMarks = () => {
  if (typeof Image === 'undefined') return Promise.resolve()
  return ready ??= Promise.all(Object.entries(sources).map(async ([k, src]) => {
    if (marks[k]) return
    const im = new Image()
    im.decoding = 'async'
    im.src = src
    await im.decode()
    marks[k] = im
  })).catch(err => {
    ready = null
    throw err
  })
}
