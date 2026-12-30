// Lazy-loaded exterior Stage 224 upgrade bundle (Surround_Aligned, Yuhu, Surround_Ground_Details,
// Rooftop_Details, JoyTerraceGarden, Shopfront116, SouthParkSpring, SkywalkPlanters).
// Kept outside the initial campus critical path so first-paint JS budget stays unchanged.

let loaderPromise = null
let activePromise = null
let mountedGroup = null

const SURROUND_URL = '/surroundings/zgca-exterior-s224.glb'

async function loadGltfDeps() {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ])
  await MeshoptDecoder.ready
  return { GLTFLoader, MeshoptDecoder }
}

export function loadSurroundExternal(scene, { lite = false, renderer = null, onLoaded = null } = {}) {
  if (mountedGroup) return Promise.resolve(mountedGroup)
  if (activePromise) return activePromise
  activePromise = (async () => {
    const [{ GLTFLoader, MeshoptDecoder }, bytes] = await Promise.all([
      loaderPromise ??= loadGltfDeps(),
      fetch(SURROUND_URL, { credentials: 'same-origin' }).then(res => {
        if (!res.ok) throw new Error(`Surround GLB HTTP ${res.status}`)
        return res.arrayBuffer()
      }),
    ])
    const loader = new GLTFLoader()
    loader.setMeshoptDecoder(MeshoptDecoder)
    const gltf = await loader.parseAsync(bytes, '/surroundings/')
    const root = gltf.scene
    root.name = 'ZGCA_Exterior_S224'
    const maxAniso = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 1)
    root.traverse(obj => {
      if (!obj.isMesh) return
      obj.frustumCulled = true
      obj.castShadow = false
      obj.receiveShadow = !lite
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) {
        if (!m) continue
        if (m.map) {
          m.map.anisotropy = maxAniso
        }
        if (m.transparent && m.opacity < 0.99 && !m.alphaTest) {
          m.depthWrite = false
        }
      }
    })
    scene.add(root)
    mountedGroup = root
    onLoaded?.(root)
    return root
  })().catch(error => {
    activePromise = null
    console.warn('Stage 224 exterior GLB failed to load; falling back to base surroundings', error)
    return null
  })
  return activePromise
}
