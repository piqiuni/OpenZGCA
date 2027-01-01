import * as T from 'three'
import tileColor from './concrete_tiles_02_diff_1k.jpg'
import tileNormal from './concrete_tiles_02_nor_gl_1k.jpg'
import tileArm from './concrete_tiles_02_arm_1k.jpg'
import asphalt from './asphalt_02_diff_1k.jpg'
import asphaltNormal from './asphalt_02_nor_gl_1k.jpg'
import asphaltArm from './asphalt_02_arm_1k.jpg'
import { cladding, windows, wallMaps } from './walk-facades.js'
import { createWalkDetails } from './walk-details.js'
import { createWalkContact } from './walk-contact.js'
import { createWalkTiles } from './walk-tiles.js'
import grass from '../maps/zgca/model/src/lawn.webp'

// Start the image downloads alongside campus construction on direct links.
// TextureLoader reuses the browser's image cache, not a second GPU texture.
export function preloadWalkTextures() {
  for (const src of [tileColor,tileNormal,tileArm,asphalt,asphaltNormal,asphaltArm,grass,...wallMaps]) {
    const image=new Image()
    image.crossOrigin='anonymous'
    image.src=src
  }
}

// The overview intentionally drops UV buffers. Project in world metres instead
// of generating a second set of attributes for every merged campus mesh.
function groundMaterial(options, metres, shadows, weatherUniforms) {
  const m = new T.MeshStandardMaterial({vertexColors:true,...options})
  m.customProgramCacheKey = () => `walk-ground-${metres}`
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,shadows.uniforms,weatherUniforms)
    shader.vertexShader = 'varying vec3 walkPoint;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
      walkPoint = (modelMatrix * vec4(position,1.)).xyz;
      vec2 groundUV = walkPoint.xz * vec2(1.,-1.) / ${metres.toFixed(3)};
      vMapUv = groundUV;
      #ifdef USE_NORMALMAP
        vNormalMapUv = groundUV;
        vRoughnessMapUv = groundUV;
        vAoMapUv = groundUV;
      #endif
    `)
    shader.fragmentShader = `
      varying vec3 walkPoint;
      uniform sampler2D silhouettes;
      uniform vec3 shadowOrigin;
      uniform float shadowStrength;
      uniform float uWetness;
      uniform float uRain;
      uniform float uWeatherTime;
      float puddleHash(vec2 p){
        vec3 h = fract(p.xyx * vec3(.1031,.1030,.0973));
        h += dot(h, h.yzx + 33.33);
        return fract((h.x + h.y) * h.z);
      }
      float puddleNoise(vec2 p){
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(
          mix(puddleHash(i), puddleHash(i + vec2(1.,0.)), f.x),
          mix(puddleHash(i + vec2(0.,1.)), puddleHash(i + vec2(1.,1.)), f.x),
          f.y
        );
      }
    ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      float pMask = 0.;
      if (uWetness > 0.01) {
        float pn = puddleNoise(walkPoint.xz * .21) * .65 + puddleNoise(walkPoint.xz * .58 + 4.3) * .35;
        pMask = smoothstep(.52 - uWetness * .28, .72 - uWetness * .12, pn) * uWetness;
        float ripple = uRain > 0.05 ? (.04 * sin(length(fract(walkPoint.xz * 1.1) - .5) * 34. - uWeatherTime * 11.) * pMask * uRain) : 0.;
        roughnessFactor = clamp(mix(roughnessFactor, mix(roughnessFactor * .45, .07, pMask), uWetness) + ripple, .04, 1.);
      }
    `).replace('#include <opaque_fragment>',`
      vec2 delta = walkPoint.xz - shadowOrigin.xz;
      vec2 shadowUv = .5 + delta * vec2(1.,-1.) / 32.;
      float fade = 1. - smoothstep(13.,15.9,max(abs(delta.x),abs(delta.y)));
      fade *= 1. - smoothstep(.3,1.,abs(walkPoint.y - shadowOrigin.y));
      float cover = texture2D(silhouettes,shadowUv).r * fade * shadowStrength;
      float weather = texture2D(map, walkPoint.xz * .057 + .21).g;
      outgoingLight *= clamp(.87 + .86 * weather, .83, 1.16);
      if (uWetness > 0.01) {
        float wn = puddleNoise(walkPoint.xz * .21) * .65 + puddleNoise(walkPoint.xz * .58 + 4.3) * .35;
        float puddle = smoothstep(.52 - uWetness * .28, .72 - uWetness * .12, wn) * uWetness;
        outgoingLight *= mix(1., .64, uWetness * .55 + puddle * .45);
      }
      outgoingLight -= reflectedLight.directDiffuse * cover * .93;
      outgoingLight *= 1. - .22 * cover;
      #include <opaque_fragment>
    `)
  }
  return m
}

// Project only the skinned pedestrians into a small overhead mask. This keeps
// their shadows animated without redrawing the entire district's depth map.
function pedestrianShadows(renderer,terrain,camera,compact) {
  const size = compact ? 512 : 768
  const target = new T.WebGLRenderTarget(size,size,{format:T.RedFormat,depthBuffer:false})
  const origin = new T.Vector3()
  const uniforms = {
    silhouettes:{value:target.texture}, shadowOrigin:{value:origin}, shadowStrength:{value:0},
  }
  const group = new T.Scene()
  group.background = new T.Color(0)
  const overhead = new T.OrthographicCamera(-16,16,16,-16,.1,80)
  overhead.rotation.x = -Math.PI/2
  const material = new T.MeshBasicMaterial({side:T.DoubleSide,depthTest:false,depthWrite:false})
  material.onBeforeCompile = shader => {
    shader.uniforms.sunDir = {value:terrain.walkSun.direction}
    shader.uniforms.shadowOrigin = uniforms.shadowOrigin
    shader.vertexShader = 'uniform vec3 sunDir, shadowOrigin;\n' + shader.vertexShader.replace('#include <project_vertex>',`
      vec4 world = modelMatrix * vec4(transformed,1.);
      world.xz -= sunDir.xz / sunDir.y * max(0.,world.y-shadowOrigin.y);
      vec4 mvPosition = viewMatrix * world;
      gl_Position = projectionMatrix * mvPosition;
    `)
  }
  group.overrideMaterial = material
  return {
    uniforms,
    render() {
      const people = terrain.scene.children.filter(o=>o.userData.pedestrian && o.visible &&
        o.position.distanceToSquared(camera.position) < 19**2)
      const time = terrain.getLighting().time
      uniforms.shadowStrength.value = people.length && time !== 2 ? .86 : 0
      if (!uniforms.shadowStrength.value) return
      origin.copy(camera.position)
      origin.y = people[0].position.y
      overhead.position.copy(origin)
      overhead.position.y += 30
      // Only the GLB, not the contact decal. The roots stay in their original
      // scene so the skeleton's world matrices match the beauty pass.
      for (const root of people) {
        root.updateMatrixWorld(true)
        group.children.push(root.children[0])
      }
      const saved = renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(target)
        renderer.render(group,overhead)
      } finally {
        group.children.length = 0
        renderer.setRenderTarget(saved)
      }
    },
    dispose() { target.dispose(); material.dispose() },
  }
}

export function createWalkLighting({renderer,terrain,camera,redraw,lowPowerDevice}) {
  const {scene, source, walkSun, lite} = terrain
  const sun = walkSun.light
  const compact = lowPowerDevice || matchMedia('(pointer:coarse)').matches
  const previous = {
    environment:scene.environment ?? null, intensity:scene.environmentIntensity ?? 1,
    tone:renderer.toneMapping, exposure:renderer.toneMappingExposure,
    shadows:renderer.shadowMap.enabled, shadow:sun.shadow, cast:sun.castShadow,
    target:sun.target.position.clone(), position:sun.position.clone(),
    sunIntensity:sun.intensity,
    fogDensity:scene.fog?.density ?? .0016,
  }
  const weatherUniforms = {
    uWetness:{value:0}, uRain:{value:0}, uWeatherTime:{value:0},
  }
  let weatherState = {
    wetness:0, rain:0, fogMul:1, sunMul:1, exposureMul:1, lampBoost:0, lightning:0, time:0,
  }
  let baseSunIntensity = sun.intensity
  let baseFogDensity = scene.fog?.density ?? .0016
  let baseExposure = [1.12,1.08,1.28][terrain.getLighting().time]
  let baseLampIntensity = [0,19,68][terrain.getLighting().time]
  const originals = new Map(), textures = [], loader = new T.TextureLoader()
  let disposed = false, count = -1, lightKey = '', dirty = true, pending = 0
  function texture(url, color = false) {
    pending++
    function ready() {
      pending--
      if (!disposed && !pending) { dirty = true; redraw() }
    }
    const map = loader.load(url,ready,undefined,ready)
    if (color) map.colorSpace = T.SRGBColorSpace
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.anisotropy = Math.min(compact ? 2 : 4,renderer.capabilities.getMaxAnisotropy())
    textures.push(map)
    return map
  }
  const arm = texture(tileArm)
  const roadArm = texture(asphaltArm)
  const details = createWalkDetails({terrain,camera,compact})
  // Match the two pairs of luminaires in site.js. Keep the lighting rig out
  // of daytime shaders, where even a zero-intensity light has a GPU cost.
  const lamps = new T.Group()
  lamps.name = 'Walk entrance lights'
  for (const [x,y,z] of [[-6.32,3.7,4.51],[6.32,3.7,4.51],[-14.5,4.6,16.58],[16.9,4.6,16.58]]) {
    const lamp = new T.PointLight(0xffdfb4,0,22,2)
    lamp.position.set(x,y,z)
    lamps.add(lamp)
  }
  scene.add(lamps)
  const contact = compact ? null : createWalkContact(renderer,camera)
  const shadows = pedestrianShadows(renderer,terrain,camera,compact)
  const tiles = createWalkTiles()
  const surfaces = {
    pave:groundMaterial({
      map:texture(tileColor,true),normalMap:texture(tileNormal),normalScale:new T.Vector2(.65,.65),
      roughnessMap:arm,aoMap:arm,aoMapIntensity:.7,
    },2.35,shadows,weatherUniforms),
    road:groundMaterial({map:texture(asphalt,true),normalMap:texture(asphaltNormal),
      normalScale:new T.Vector2(.72,.72),roughnessMap:roadArm,aoMap:roadArm,aoMapIntensity:.47},4.7,shadows,weatherUniforms),
    lawn:groundMaterial({map:texture(grass,true),roughness:1},3.8,shadows,weatherUniforms),
    solid:cladding(texture),
  }
  if (lite) {
    // Keep the overview light and its shadow map intact for the shared canvas.
    sun.shadow = previous.shadow.clone()
    sun.shadow.mapSize.setScalar(Math.min(compact ? 1024 : 2048,renderer.capabilities.maxTextureSize))
    sun.shadow.normalBias = .022
    sun.shadow.bias = renderer.capabilities.reversedDepthBuffer ? .000065 : -.000065
    sun.castShadow = true
  }
  const center = new T.Vector3(Infinity,Infinity,Infinity)
  const probeCenter = center.clone()
  const cube = new T.WebGLCubeRenderTarget(compact ? 128 : 256, {
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,
    type:renderer.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType,
  })
  const evening = {value:0}
  surfaces.glass = windows(cube.texture,evening,walkSun.direction)
  const canopy = source.children.find(mesh=>mesh.userData.kind==='leaf')
  if (canopy) {
    const leaf = surfaces.leaf = canopy.material.clone()
    leaf.customProgramCacheKey = ()=>'walk-canopy'
    leaf.onBeforeCompile = s=>{
      s.uniforms.keyDir = {value:walkSun.direction}
      s.uniforms.evening = evening
      s.fragmentShader = 'uniform vec3 keyDir; uniform float evening;\n'+s.fragmentShader
        .replace('#include <normal_fragment_begin>',`
          #include <normal_fragment_begin>
          normal=normalize(vNormal);
        `).replace('#include <opaque_fragment>',`
          vec3 lightDir=mat3(viewMatrix)*keyDir;
          float through=pow(max(0.,dot(-normalize(vViewPosition),lightDir)),3.);
          outgoingLight+=diffuseColor.rgb*vec3(.85,1.,.72)*(.21+.64*through)*(1.-.86*evening);
          outgoingLight=mix(outgoingLight,vec3(dot(outgoingLight,vec3(.21,.72,.07))),.14);
          #include <opaque_fragment>
        `)
    }
  }
  // The campus sky dome is 1500 m from each probe camera.
  const probe = new T.CubeCamera(.35,1800,cube)
  probe.coordinateSystem=renderer.coordinateSystem
  probe.updateCoordinateSystem()
  let face = 6
  renderer.toneMapping = T.NeutralToneMapping
  renderer.shadowMap.enabled = true

  function applyWeatherLighting() {
    const w = weatherState
    weatherUniforms.uWetness.value = w.wetness
    weatherUniforms.uRain.value = w.rain
    weatherUniforms.uWeatherTime.value = w.time
    sun.intensity = baseSunIntensity * w.sunMul + w.lightning * 2.8
    if (scene.fog) scene.fog.density = baseFogDensity * w.fogMul
    renderer.toneMappingExposure = baseExposure * w.exposureMul + w.lightning * 0.16
    const lampVal = Math.max(baseLampIntensity, w.lampBoost)
    for (const lamp of lamps.children) lamp.intensity = lampVal
  }
  function updateMaterials(firstProbe = false) {
    const {time,season} = terrain.getLighting()
    const key = `${time}:${season}`
    if (key !== lightKey) {
      lightKey = key
      dirty = true
      baseExposure = [1.12,1.08,1.28][time]
      baseSunIntensity = [3.42,2.73,0.35][time]
      baseFogDensity = [0.00158,0.00188,0.00225][time]
      baseLampIntensity = [0,19,68][time]
      scene.environmentIntensity = [.44,.38,.28][time]
      surfaces.pave.color.setRGB(2.85,3.14,3.46)
      surfaces.road.color.setScalar(1.94)
      surfaces.lawn.color.setScalar(3.4)
      evening.value = [0,.4,1][time]
    }
    applyWeatherLighting()
    if (count === source.children.length && !dirty && !firstProbe) return
    count = source.children.length
    for (const mesh of source.children) {
      const kind = mesh.userData.kind
      const material = surfaces[kind]
      if (!material || !mesh.isMesh || mesh.material.clippingPlanes?.length) continue
      if (!originals.has(mesh)) originals.set(mesh,mesh.material)
      mesh.material = (season === 2 && kind !== 'glass') || !Number.isFinite(probeCenter.x) ||
        (season === 1 && (kind === 'leaf' || kind === 'lawn'))
        ? originals.get(mesh) : material
      tiles.sync(mesh)
    }
    dirty = true
  }

  function updateShadow() {
    if (!lite || (!dirty && center.distanceToSquared(camera.position) < 14**2)) return
    const extent = compact ? 44 : 68
    center.copy(camera.position)
    const target = sun.target.position.copy(center)
    const direction = walkSun.direction
    const right = new T.Vector3(direction.z,0,-direction.x).normalize()
    const up = new T.Vector3().crossVectors(direction,right)
    const texel = 2*extent/sun.shadow.mapSize.x
    for (const axis of [right,up]) {
      const d = target.dot(axis)
      target.addScaledVector(axis,Math.round(d/texel)*texel-d)
    }
    sun.position.copy(target).addScaledVector(direction,180)
    const cam = sun.shadow.camera
    cam._reversedDepth = renderer.capabilities.reversedDepthBuffer
    Object.assign(cam,{left:-extent,right:extent,bottom:-extent,top:extent,near:1,far:355})
    cam.updateProjectionMatrix()
    renderer.shadowMap.needsUpdate = true
  }

  // Capture static surroundings, not pedestrians or the glass that will
  // sample the result. Three prefilters the cube for roughness-dependent IBL.
  function capture() {
    if (dirty || (face===6 && probeCenter.distanceToSquared(camera.position)>36**2)) {
      face=0
      probe.position.copy(camera.position)
      probe.updateMatrixWorld()
    }
    if (face===6) return
    const hidden = []
    for (const mesh of [...source.children,...scene.children]) {
      if (mesh.visible && (mesh.userData.kind === 'glass' || mesh.userData.pedestrian)) {
        mesh.visible = false
        hidden.push(mesh)
      }
    }
    scene.environment = null
    const saved=renderer.getRenderTarget()
    try {
      cube.texture.generateMipmaps=face===5
      renderer.setRenderTarget(cube,face)
      renderer.render(scene,probe.children[face])
      if (++face===6) {
        cube.texture.needsPMREMUpdate=true
        const first=!Number.isFinite(probeCenter.x)
        probeCenter.copy(probe.position)
        if (first) updateMaterials(true)
      } else redraw()
    } finally {
      renderer.setRenderTarget(saved)
      for (const mesh of hidden) mesh.visible = true
      if (Number.isFinite(probeCenter.x)) scene.environment = cube.texture
      else scene.environment = previous.environment
    }
  }
  // CPU submission time misses GPU stalls. Use sustained frame intervals,
  // excluding idle tabs, shader warm-up and the six probe capture frames.
  const scales = [1,.86,.72]
  let tier=0, last=0, slow=0, fast=0
  return {
    get scale() { return scales[tier] },
    setWeather(next = {}) {
      Object.assign(weatherState, next)
      applyWeatherLighting()
    },
    sampleFrame(now) {
      const dt=now-last
      last=now
      if (dirty || pending || face!==6 || !(dt>0 && dt<200)) {
        slow=fast=0
        return
      }
      slow=dt>26 ? slow+1 : Math.max(0,slow-1)
      fast=dt<19 ? fast+1 : Math.max(0,fast-5)
      if (slow>=9 && tier<scales.length-1) {
        tier++
        slow=fast=0
      } else if (fast>=240 && tier>0) {
        tier--
        slow=fast=0
      }
    },
    render() {
      updateMaterials()
      tiles.update(camera.position)
      details.update()
      lamps.visible = (evening.value > 0 || weatherState.lampBoost > 0) && camera.position.distanceToSquared(lamps.position)<90**2
      updateShadow()
      shadows.render()
      if (!pending) capture()
      dirty = false
      if (contact) contact.render(scene)
      else renderer.render(scene,camera)
    },
    dispose() {
      disposed = true
      tiles.dispose()
      for (const [mesh,material] of originals) mesh.material = material
      for (const m of Object.values(surfaces)) m.dispose()
      for (const map of textures) map.dispose()
      scene.environment = previous.environment ?? null
      scene.environmentIntensity = previous.intensity ?? 1
      cube.dispose()
      details.dispose()
      lamps.removeFromParent()
      contact?.dispose()
      shadows.dispose()
      if (lite) {
        sun.shadow.dispose()
        sun.shadow = previous.shadow
        sun.castShadow = previous.cast
        sun.target.position.copy(previous.target)
        sun.position.copy(previous.position)
      }
      renderer.toneMapping = previous.tone
      renderer.toneMappingExposure = previous.exposure
      sun.intensity = previous.sunIntensity
      if (scene.fog) scene.fog.density = previous.fogDensity
      renderer.shadowMap.enabled = previous.shadows
      renderer.shadowMap.needsUpdate = true
    },
  }
}
