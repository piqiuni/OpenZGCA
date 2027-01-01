import * as T from 'three'

export const WEATHER_TYPES = ['clear', 'cloudy', 'mist', 'rain', 'storm', 'snow']
export const WEATHER_INFO = {
  clear:  { label: '晴朗', icon: 'sun',        rain: 0,    snow: 0,    wetness: 0,    fogMul: 1.0,  sunMul: 1.0,  exposureMul: 1.0,  lampBoost: 0 },
  cloudy: { label: '多云', icon: 'cloud',      rain: 0,    snow: 0,    wetness: 0.08, fogMul: 1.25, sunMul: 0.68, exposureMul: 0.96, lampBoost: 0 },
  mist:   { label: '轻雾', icon: 'cloud-fog',  rain: 0,    snow: 0,    wetness: 0.16, fogMul: 4.8,  sunMul: 0.56, exposureMul: 0.98, lampBoost: 14 },
  rain:   { label: '小雨', icon: 'cloud-rain', rain: 0.72, snow: 0,    wetness: 0.85, fogMul: 2.35, sunMul: 0.44, exposureMul: 0.95, lampBoost: 24 },
  storm:  { label: '雷阵雨', icon: 'cloud-lightning', rain: 1.0, snow: 0, wetness: 1.0, fogMul: 3.4, sunMul: 0.28, exposureMul: 0.92, lampBoost: 42 },
  snow:   { label: '飘雪', icon: 'snowflake',  rain: 0,    snow: 0.9,  wetness: 0.25, fogMul: 2.8,  sunMul: 0.62, exposureMul: 1.02, lampBoost: 12 },
}

const TRANSITIONS = {
  clear:  [['clear', 0.35], ['cloudy', 0.38], ['mist', 0.12], ['rain', 0.1], ['snow', 0.05]],
  cloudy: [['clear', 0.3],  ['cloudy', 0.2],  ['mist', 0.15], ['rain', 0.24], ['storm', 0.06], ['snow', 0.05]],
  mist:   [['clear', 0.3],  ['cloudy', 0.42], ['rain', 0.18], ['snow', 0.1]],
  rain:   [['cloudy', 0.42],['storm', 0.2],   ['mist', 0.2],  ['clear', 0.18]],
  storm:  [['rain', 0.65],  ['cloudy', 0.25], ['mist', 0.1]],
  snow:   [['cloudy', 0.42],['clear', 0.35],  ['mist', 0.23]],
}

function createPrecipitationMesh(count, isSnow) {
  const geo = isSnow
    ? new T.PlaneGeometry(0.085, 0.085)
    : new T.PlaneGeometry(0.022, 0.82)
  const seeds = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = Math.random() * 24
    seeds[i * 4 + 1] = Math.random() * 16
    seeds[i * 4 + 2] = Math.random() * 24
    seeds[i * 4 + 3] = 0.7 + Math.random() * 0.6
  }
  geo.setAttribute('aSeed', new T.InstancedBufferAttribute(seeds, 4))
  const uniforms = {
    uCenter: { value: new T.Vector3() },
    uTime: { value: 0 },
    uIntensity: { value: 0 },
  }
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    uniforms,
    vertexShader: `
      attribute vec4 aSeed;
      uniform vec3 uCenter;
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        vec3 box = vec3(24., 16., 24.);
        float speed = ${isSnow ? '1.35' : '15.5'} * aSeed.w;
        float driftX = ${isSnow ? 'sin(uTime * 0.9 + aSeed.x) * 1.4 + uTime * 0.35' : 'uTime * 1.6'};
        float driftZ = ${isSnow ? 'cos(uTime * 0.7 + aSeed.z) * 1.1' : 'uTime * 0.4'};
        vec3 offset = vec3(
          mod(aSeed.x + driftX - uCenter.x, box.x),
          mod(aSeed.y - uTime * speed - uCenter.y, box.y),
          mod(aSeed.z + driftZ - uCenter.z, box.z)
        ) - box * 0.5;
        vec3 world = uCenter + offset + vec3(0., 3.5, 0.);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 up = ${isSnow ? 'vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1])' : 'normalize(vec3(-0.08, 1.0, -0.02))'};
        vec3 pos = world + right * position.x + up * position.y;
        float edge = max(abs(offset.x) / 12., abs(offset.z) / 12.);
        vFade = (1. - smoothstep(0.65, 1., edge)) * uIntensity;
        gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vFade;
      void main() {
        ${isSnow
          ? 'float d = length(vUv - 0.5); float a = (1. - smoothstep(0.18, 0.5, d)) * vFade * 0.85; vec3 col = vec3(0.94, 0.97, 1.0);'
          : 'float a = sin(vUv.y * 3.14159) * (1. - abs(vUv.x - 0.5) * 1.8) * vFade * 0.42; vec3 col = vec3(0.76, 0.84, 0.92);'}
        if (a <= 0.01) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  })
  const mesh = new T.InstancedMesh(geo, mat, count)
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  mesh.visible = false
  mesh.name = isSnow ? 'WalkSnowParticles' : 'WalkRainParticles'
  return { mesh, uniforms, geo, mat }
}

export function createWalkWeather({ scene, terrain, camera, renderer = null, compact = false, onChange }) {
  const rainFx = createPrecipitationMesh(compact ? 550 : 1100, false)
  const snowFx = createPrecipitationMesh(compact ? 400 : 800, true)
  scene.add(rainFx.mesh, snowFx.mesh)
  // Reuse velocity-raked Rain shader from src/games/engines/drive/rain.js when running in browser
  let driveRain = null
  let driveRainLoading = false
  let disposed = false
  const zeroVel = new T.Vector3()
  if (typeof document !== 'undefined' && renderer && typeof renderer.getSize === 'function') {
    driveRainLoading = true
    import('../games/engines/drive/rain.js').then(({ Rain }) => {
      if (disposed) return
      driveRain = new Rain(scene, renderer, compact ? 1800 : 3800)
      rainFx.mesh.visible = false
      driveRainLoading = false
    }).catch(() => { driveRainLoading = false })
  }

  let autoRandom = true
  let currentId = 'clear'
  let targetId = 'clear'
  let dwellTimer = 95 + Math.random() * 55
  let time = 0
  let lightningTimer = 7 + Math.random() * 7
  let lightningFlash = 0
  const values = { ...WEATHER_INFO.clear }

  function pickNextWeather() {
    const list = TRANSITIONS[targetId] || TRANSITIONS.clear
    let r = Math.random()
    for (const [id, w] of list) {
      r -= w
      if (r <= 0) return id
    }
    return list[0][0]
  }

  function setWeather(id, instant = false) {
    if (!WEATHER_INFO[id]) return currentId
    targetId = id
    currentId = id
    dwellTimer = 95 + Math.random() * 85
    if (instant) {
      Object.assign(values, WEATHER_INFO[id])
      lightningFlash = 0
    }
    onChange?.({ id: currentId, label: WEATHER_INFO[currentId].label, autoRandom })
    return currentId
  }

  function randomizeNow(instant = false) {
    const choices = WEATHER_TYPES.filter(id => id !== currentId)
    const next = choices[Math.floor(Math.random() * choices.length)]
    return setWeather(next, instant)
  }

  function update(dt, playerPos = null, velocity = null) {
    time += dt
    if (autoRandom) {
      dwellTimer -= dt
      if (dwellTimer <= 0) {
        setWeather(pickNextWeather(), false)
      }
    }
    const target = WEATHER_INFO[targetId]
    const blend = 1 - Math.exp(-dt * 0.45)
    for (const k of ['rain', 'snow', 'wetness', 'fogMul', 'sunMul', 'exposureMul', 'lampBoost']) {
      values[k] += (target[k] - values[k]) * blend
      if (Math.abs(target[k] - values[k]) < 0.002) values[k] = target[k]
    }
    if (targetId === 'storm' && values.rain > 0.5) {
      lightningTimer -= dt
      if (lightningTimer <= 0) {
        lightningFlash = 1
        lightningTimer = 7 + Math.random() * 9
      }
    }
    lightningFlash = Math.max(0, lightningFlash - dt * 3.8)

    const indoors = Boolean(
      terrain?.indoors?.({ x: camera.position.x, y: camera.position.y, z: camera.position.z }) ||
      (playerPos && terrain?.indoors?.(playerPos))
    )
    const showRain = !indoors && values.rain > 0.02
    if (driveRain) {
      rainFx.mesh.visible = false
      driveRain.setActive(showRain)
      if (showRain) {
        driveRain.mat.uniforms.uOpacity.value = Math.min(1, values.rain * 1.1)
        driveRain.update(dt, camera, velocity || zeroVel)
      }
    } else {
      rainFx.mesh.visible = showRain
      if (rainFx.mesh.visible) {
        rainFx.uniforms.uCenter.value.copy(camera.position)
        rainFx.uniforms.uTime.value = time
        rainFx.uniforms.uIntensity.value = values.rain
      }
    }
    snowFx.mesh.visible = !indoors && values.snow > 0.02
    if (snowFx.mesh.visible) {
      snowFx.uniforms.uCenter.value.copy(camera.position)
      snowFx.uniforms.uTime.value = time
      snowFx.uniforms.uIntensity.value = values.snow
    }
    return {
      ...values,
      id: currentId,
      label: WEATHER_INFO[currentId].label,
      lightning: lightningFlash,
      indoors,
      time,
      usingDriveRain: Boolean(driveRain && showRain),
      busy: showRain || snowFx.mesh.visible || lightningFlash > 0 || driveRainLoading ||
        Math.abs(target.rain - values.rain) > 0.002 || Math.abs(target.wetness - values.wetness) > 0.002 ||
        Math.abs(target.fogMul - values.fogMul) > 0.002,
    }
  }

  function dispose() {
    disposed = true
    if (driveRain) {
      driveRain.mesh.removeFromParent()
      driveRain.mesh.geometry?.dispose?.()
      driveRain.mat.uniforms?.uTex?.value?.dispose?.()
      driveRain.mat.dispose?.()
      driveRain = null
    }
    rainFx.mesh.removeFromParent()
    rainFx.geo.dispose()
    rainFx.mat.dispose()
    snowFx.mesh.removeFromParent()
    snowFx.geo.dispose()
    snowFx.mat.dispose()
  }

  return {
    update,
    setWeather,
    randomizeNow,
    setAutoRandom(on) {
      autoRandom = Boolean(on)
      onChange?.({ id: currentId, label: WEATHER_INFO[currentId].label, autoRandom })
    },
    get state() {
      return { id: currentId, label: WEATHER_INFO[currentId].label, icon: WEATHER_INFO[currentId].icon, autoRandom, ...values }
    },
    dispose,
  }
}
