import terrain from './registered-ground.json' with { type: 'json' }
import { splitGroundLayers } from './ground-split.js'

let cached = null
export function loadGroundDeferred() {
  return (cached ??= splitGroundLayers(terrain).deferred)
}
