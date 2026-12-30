import { bindCampus } from './campus.js'
import { A, B, local } from './model/c2/build.js'
import * as light from './model/src/light.js'
import * as geometry from './model/src/geometry.js'
import * as site from './model/src/siteCore.js'
import * as context from './model/src/contextCore.js'
import * as indirect from './model/src/indirect.js'
import * as marks from './model/src/marks.js'
import * as garden from './model/src/garden.js'
import * as grandStair from './model/src/grandStair.js'
import * as walking from './model/src/walking.js'
import * as viewerGeometry from './model/src/viewerGeometry.js'
import * as whiteMassing from './model/src/whiteMassing.js'

const createCampus = bindCampus({
  light,
  geometry,
  site,
  context,
  indirect,
  marks,
  garden,
  grandStair,
  walking,
  viewerGeometry,
  whiteMassing,
})

function inC2({ x, z, y }) {
  if (x < 80 || x > 190 || z < -144 || z > -80 || y > 23.2 || y < 0) return false
  const [u, v] = local(A, x, z),
    [p, q] = local(B, x, z)
  return (
    (u > 0.05 &&
      u < 58.65 &&
      v > 0 &&
      v < 43.5 &&
      (v < 17.76 || u < 17.4 || u > 41.7 || (u > 29 && v > 34.28))) ||
    (p > 0 && p < 45.9 && q < 0 && q > -43 && (q > -17.34 || p > 28.37 || (p < 10.28 && q > -26.57)))
  )
}

export async function createScene(map, progress) {
  const terrain = await createCampus(map, progress)
  let c2Installed = false,
    c2Loading,
    seminarInstalled = false,
    seminarLoading
  const update = terrain.update,
    walk = terrain.walk
  function ensureSeminar() {
    if (seminarInstalled || seminarLoading) return seminarLoading
    seminarLoading = import('./model/src/seminar.js')
      .then(({ seminar }) => {
        seminar()
        geometry.finish({ merge: true, lite: light.lite })
        viewerGeometry.prepareViewer(geometry.model, light.renderer?.getContext())
        terrain.onGeometryUpdated?.()
        seminarInstalled = true
        terrain.redraw?.()
      })
      .catch((error) => console.warn('Seminar scene failed to load', error))
      .finally(() => {
        seminarLoading = null
      })
    return seminarLoading
  }
  function ensureC2() {
    if (c2Installed) return Promise.resolve()
    if (c2Loading) return c2Loading
    c2Loading = import('./model/interior.js')
      .then(({ install }) => {
        const lazyUpdate = terrain.update,
          lazyWalk = terrain.walk
        terrain.update = update
        terrain.walk = walk
        try {
          install(terrain)
        } catch (error) {
          terrain.update = lazyUpdate
          terrain.walk = lazyWalk
          throw error
        }
        c2Installed = true
        terrain.onC2Ready?.()
        terrain.redraw?.()
      })
      .finally(() => {
        c2Loading = null
      })
    return c2Loading
  }
  terrain.update = (time, camera) => {
    const { x, y, z } = camera.position
    if (!seminarInstalled && x > -65 && x < 95 && z > -145 && z < -15 && y < 26) {
      ensureSeminar()
    }
    if (!c2Installed && x > 55 && x < 215 && z > -172 && z < -60 && y < 34) {
      ensureC2().catch((error) => console.warn('C2 scene failed to load', error))
    }
    return update(time, camera)
  }
  terrain.walk = (x, z, previous = 0) => {
    if (!seminarInstalled && x > -65 && x < 95 && z > -145 && z < -15) {
      ensureSeminar()
    }
    if (!c2Installed && x > 78 && x < 194 && z > -145 && z < -79) {
      ensureC2().catch((error) => console.warn('C2 scene failed to load', error))
    }
    return walk(x, z, previous)
  }
  terrain.hidePin = (item, pose) =>
    item.id?.startsWith('c2-') || (item.id === 'c2' && pose.mode === 'walk')
  terrain.indoors = inC2
  terrain.walkIn = (place) => place.id === 'c2' || place.id?.startsWith('c2-')
  terrain.preparePlace = async (place) => {
    if (place?.id && place.id !== 'home' && (!place.directWalk || ['shop','mall'].includes(place.id))) await terrain.ensureFullDistrict?.()
    if (place?.id === 'c2' || place?.id?.startsWith('c2-')) await ensureC2()
  }
  return terrain
}
