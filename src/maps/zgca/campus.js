import * as T from 'three'

export function bindCampus({
  light: { renderer, scene, materials, light, prepareReflections, region, surfacesReady, loadDetailSurfaces, lite },
  geometry: { model, finish, setViewerLite },
  site: { campusSteps, wind },
  context: { districtSteps, deferredDistrictSteps, loadDeferredDistrictSteps },
  indirect: { bakeCourts },
  marks: { loadMarks },
  garden: { leafMap },
  grandStair: { escalator },
  walking: { ground, hit },
  viewerGeometry: { prepareViewer },
}) {
  let creating
  return function createScene(map, progress = () => {}) {
    if (creating) return creating
    creating = (async () => {
      const yieldFrame = () => new Promise(r => setTimeout(r, 0))
      let lastYield = performance.now()
      async function runSteps(steps) {
        for (const step of steps) {
          step()
          if (performance.now() - lastYield > 45) {
            await yieldFrame()
            lastYield = performance.now()
          }
        }
      }
      setViewerLite?.(lite)
      const marksReady = loadMarks()
      if (lite) await marksReady
      else await Promise.all([loadDetailSurfaces(), marksReady])
      materials(leafMap())
      await progress('正在搭建教学楼和庭院')
      await runSteps(campusSteps)
      await progress('正在生成周边街区')
      await runSteps(districtSteps())
      await progress('正在处理材质和植被')
      finish({ merge: true, lite })
      if (!lite) bakeCourts(model)
      let animations = prepareViewer(model, renderer.getContext())
      await progress('正在计算光照和玻璃反射')
      let lighting = { time: 0, season: 1 }
      light(lighting.time, lighting.season, true)
      const flagAnchor = new T.Vector3(0, 8, 12)
      let deferredLoading, fullDistrictReady = !(deferredDistrictSteps || loadDeferredDistrictSteps)
      const terrain = {
        scene,
        source: model,
        prepare: prepareReflections,
        far: 6800,
        lite,
        get fullDistrictReady() { return fullDistrictReady },
        getLighting() { return { ...lighting } },
        setLighting(timeIdx, seasonIdx) {
          const t = Math.max(0, Math.min(2, Number(timeIdx) || 0))
          const s = Math.max(0, Math.min(2, Number(seasonIdx) || 0))
          lighting = { time: t, season: s }
          light(t, s, true)
          terrain.redraw?.()
          return { ...lighting }
        },
        ensureFullDistrict() {
          if (fullDistrictReady) return Promise.resolve()
          if (deferredLoading) return deferredLoading
          deferredLoading = (async () => {
            const steps = loadDeferredDistrictSteps ? await loadDeferredDistrictSteps() : deferredDistrictSteps()
            lastYield = performance.now()
            await runSteps(steps)
            finish({ merge: true, lite })
            animations = prepareViewer(model, renderer.getContext())
            fullDistrictReady = true
            terrain.redraw?.()
          })().catch(error => {
            console.warn('Deferred district hydration failed', error)
          }).finally(() => {
            deferredLoading = null
          })
          return deferredLoading
        },
        height: (x, z) => ground(x, z, 0),
        groundAt: (x, z, feet = 0) => ground(x, z, feet),
        walk(x, z, previous = 0) {
          if (x < -2400 || x > 2050 || z < -1750 || z > 2650) return null
          const h = ground(x, z, previous)
          return hit(x, z, h + 1.69) ? null : h
        },
        update(time, camera) {
          if (camera.position.y > 160) {
            region(camera)
            return
          }
          const anim = animations(camera, false, false, false)
          if (anim.cloth && camera.position.distanceToSquared(flagAnchor) < 180 * 180) wind(time)
          if (anim.treads) escalator(time)
          region(camera)
        },
      }
      if (lite) surfacesReady.then(() => terrain.redraw?.())
      if (!fullDistrictReady) setTimeout(() => terrain.ensureFullDistrict(), 80)
      return terrain
    })().catch(error => {
      creating = null
      throw error
    })
    return creating
  }
}
