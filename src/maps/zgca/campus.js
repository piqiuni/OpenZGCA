import * as T from 'three'

export function bindCampus({
  light: { renderer, scene, cam, materials, light, prepareReflections, region, surfacesReady, loadDetailSurfaces, hydrateDetailTextures, setStageVisual, lite, walkSun },
  geometry: { model, finish, setViewerLite },
  site: { campusSteps, wind },
  context: { districtSteps, deferredDistrictSteps, loadDeferredDistrictSteps },
  indirect: { bakeCourts },
  marks: { loadMarks },
  garden: { leafMap },
  grandStair: { escalator },
  walking: { ground, hit },
  viewerGeometry: { prepareViewer },
  whiteMassing: { buildWhiteMassing, disposeWhiteMassing } = {},
}) {
  let creating
  return function createScene(map, onStage = () => {}) {
    if (creating) return creating
    creating = (async () => {
      const yieldFrame = () => new Promise(r => setTimeout(r, 0))
      const mark = name => performance.mark?.(`openzgca:campus:${name}`)
      const emitStage = async (stage, label, extra = {}) => {
        mark(`stage:${stage}`)
        if (typeof onStage === 'function') await onStage({ stage, label, scene, ...extra })
      }
      mark('create-start')
      let lastYield = performance.now()
      async function runSteps(steps, phase, beforeStep) {
        let index = 0
        for (const step of steps) {
          if (beforeStep) await beforeStep(index)
          const key = `step:${phase}:${index++}`
          mark(`${key}:start`)
          step()
          mark(`${key}:end`)
          if (performance.now() - lastYield > 40) {
            await yieldFrame()
            lastYield = performance.now()
          }
        }
      }
      let whiteMassing = null
      let detailClayMat = null
      let stageHidden = []
      let lighting = { time: 0, season: 0 }
      let animations = () => ({ cloth: false, treads: false })
      try {
        setViewerLite?.(lite)
        const marksReady = loadMarks()
        const detailSurfacesReady = !lite ? loadDetailSurfaces() : null
        // Stage 1: White architectural massing model
        if (buildWhiteMassing) {
          whiteMassing = buildWhiteMassing()
          scene.add(whiteMassing)
        }
        setStageVisual?.('white')
        await emitStage('white', '白模', { shadows: false })
        mark('assets-ready')
        materials(leafMap(), null, !lite)
        mark('materials-ready')
        await runSteps(campusSteps, 'core', async index => { if (index === 2) await marksReady })
        mark('campus-steps-ready')
        await runSteps(districtSteps(), 'district')
        mark('district-steps-ready')
        finish({ merge: true, lite })
        mark('merged')
        animations = prepareViewer(model, renderer.getContext())
        mark('viewer-ready')

        // Stage 2: Detailed architectural clay model (vegetation, decals & flags hidden)
        if (whiteMassing) {
          disposeWhiteMassing?.(whiteMassing)
          whiteMassing = null
        }
        detailClayMat = new T.MeshLambertMaterial({ color: 0xe7ecf1 })
        stageHidden = model.children.filter(m => m.visible && (
          ['bark', 'leaf', 'shade'].includes(m.userData.kind) ||
          m.name.startsWith('Flag ') ||
          m.userData.kind?.startsWith('decalAtlas')
        ))
        for (const m of stageHidden) m.visible = false
        scene.overrideMaterial = detailClayMat
        setStageVisual?.('detail')
        await emitStage('detail', '精密模型', { shadows: false })
        if (!lite) {
          await detailSurfacesReady
          await hydrateDetailTextures?.()
        } else {
          await Promise.race([surfacesReady, new Promise(r => setTimeout(r, 120))])
        }

        // Stage 3: Trees, greenery, decals, flags, and surface textures.
        // Skip an unshadowed full-PBR WebGL render here so WebGL compiles the full PBR shader set
        // only once (with shadow maps enabled) on the first home frame instead of twice.
        scene.overrideMaterial = null
        detailClayMat.dispose()
        detailClayMat = null
        for (const m of stageHidden) m.visible = true
        stageHidden = []
        setStageVisual?.('material')
        await emitStage('material', '树木材质', { shadows: false, skipRender: true })
        if (!lite) {
          bakeCourts(model)
        }

        // Stage 4: Full sky, lighting, shadows, and gleaming analytic glass (cubemap probes run right after)
        setStageVisual?.('lighting')
        light(lighting.time, lighting.season, true)
        mark('create-end')
        await emitStage('lighting', '光影', { shadows: !lite, skipRender: true })
      } finally {
        if (whiteMassing) {
          disposeWhiteMassing?.(whiteMassing)
          whiteMassing = null
        }
        if (detailClayMat) {
          if (scene.overrideMaterial === detailClayMat) scene.overrideMaterial = null
          detailClayMat.dispose()
          detailClayMat = null
        }
        for (const m of stageHidden) m.visible = true
        stageHidden = []
        setStageVisual?.('lighting')
      }
      const flagAnchor = new T.Vector3(0, 8, 12)
      let campusDetailLoading, campusDetailsReady = false
      let deferredLoading, fullDistrictReady = !(deferredDistrictSteps || loadDeferredDistrictSteps)
      const terrain = {
        scene,
        walkSun,
        source: model,
        prepare: prepareReflections,
        far: 6800,
        lite,
        get fullDistrictReady() { return campusDetailsReady && fullDistrictReady },
        get campusDetailsReady() { return campusDetailsReady },
        getLighting() { return { ...lighting } },
        setLighting(timeIdx, seasonIdx) {
          const t = Math.max(0, Math.min(2, Number(timeIdx) || 0))
          const s = Math.max(0, Math.min(2, Number(seasonIdx) || 0))
          lighting = { time: t, season: s }
          light(t, s, true)
          terrain.redraw?.(true)
          if (!lite) {
            prepareReflections({ onPrimaryReady: () => terrain.redraw?.(true) })
              .then(() => terrain.redraw?.(true))
              .catch(error => console.warn('校园反射更新失败', error))
          }
          return { ...lighting }
        },
        ensureFullDistrict() {
          if (fullDistrictReady) return terrain.ensureCampusDetails()
          if (deferredLoading) return deferredLoading
          deferredLoading = (async () => {
            await terrain.ensureCampusDetails()
            // Start streaming lightweight Stage 224 exterior upgrades in parallel with deferred district
            // geometry so network transfer overlaps CPU build without touching critical first-paint timing.
            const externalTask = import('./model/src/surroundExternal.js')
              .then(({ loadSurroundExternal }) => loadSurroundExternal(scene, {
                lite,
                renderer,
                onLoaded: () => terrain.redraw?.(true),
              }))
              .catch(error => console.warn('External Stage 224 surroundings import failed', error))
            const steps = loadDeferredDistrictSteps ? await loadDeferredDistrictSteps() : deferredDistrictSteps()
            lastYield = performance.now()
            await runSteps(steps, 'surroundings')
            await yieldFrame()
            finish({ merge: true, lite })
            await yieldFrame()
            animations = prepareViewer(model, renderer.getContext())
            terrain.onGeometryUpdated?.()
            if (typeof renderer?.compileAsync === 'function') {
              try { await renderer.compileAsync(scene, cam) } catch {}
            }
            fullDistrictReady = true
            terrain.redraw?.(true)
            void externalTask
          })().catch(error => {
            console.warn('Deferred district hydration failed', error)
          }).finally(() => {
            deferredLoading = null
          })
          return deferredLoading
        },
        ensureCampusDetails() {
          if (campusDetailsReady) return Promise.resolve()
          if (campusDetailLoading) return campusDetailLoading
          campusDetailLoading = (async () => {
            const { campusDetailSteps } = await import('./model/src/siteDetails.js').catch(error => {
              // Only retry before any geometry has been appended.
              campusDetailLoading = null
              throw error
            })
            lastYield = performance.now()
            await runSteps(campusDetailSteps, 'details')
            await yieldFrame()
            finish({ merge: true, lite })
            await yieldFrame()
            if (!lite) {
              bakeCourts(model)
              await yieldFrame()
            }
            animations = prepareViewer(model, renderer.getContext())
            campusDetailsReady = true
            terrain.onGeometryUpdated?.()
            mark('campus-details-ready')
            terrain.redraw?.(true)
          })()
          return campusDetailLoading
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
      surfacesReady.then(() => terrain.redraw?.())
      return terrain
    })().catch(error => {
      creating = null
      throw error
    })
    return creating
  }
}
