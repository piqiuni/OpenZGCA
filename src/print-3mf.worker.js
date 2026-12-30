import { encode3mf } from './print-3mf.js'

self.onmessage = ({data}) => {
  try {
    const archive = encode3mf(data.points,data.colors)
    self.postMessage({archive},[archive.buffer])
  } catch (error) {
    self.postMessage({error:error.message})
  }
}
