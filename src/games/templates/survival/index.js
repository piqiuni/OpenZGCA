import { defineTemplate } from '../shared/define.js'
import { mountCampus3D, bindVirtualStick } from '../../campus/runtime3d.js'
import { TextureLib } from '../../engines/survival/render/textures.ts'
import { Materials } from '../../engines/survival/render/materials.ts'
import { ZombieModels, BONE } from '../../engines/survival/enemies/ZombieModel.ts'
import { Effects } from '../../engines/survival/fx/Effects.ts'
import { AudioEngine } from '../../engines/survival/audio/Audio.ts'
import { Helicopter } from '../../engines/survival/mission/Helicopter.ts'
import config from './config.json' with { type: 'json' }
export { config }

// Real ZGCA landmark coordinates for Safe House Shelter (strictly clear of planters & hedges!) & 8 Grounded Scavenging POIs
const BASE_POS = { x: 25.5, z: 16.5, name: 'C5-1 广场临时庇护所' }

// Module-level singleton cache for procedural PBR textures & zombie meshes (0 ms on restart!)
let _sharedAssets = null
function getSharedSurvivalAssets() {
  if (_sharedAssets) return _sharedAssets
  const texLib = new TextureLib()
  texLib.build()
  const M = new Materials(texLib)
  const zombieModels = new ZombieModels(texLib)
  _sharedAssets = { texLib, M, zombieModels }
  return _sharedAssets
}

// Accurate ZGCA C-Zone architectural footprints for the real campus minimap
const MAP_BUILDINGS = [
  { name: 'C5', x0: 12, z0: -34, x1: 72, z1: 0 },
  { name: 'C9', x0: -72, z0: -34, x1: -12, z1: 0 },
  { name: 'C8', x0: -87, z0: -100, x1: -25, z1: -69 },
  { name: '茶舍', x0: 76, z0: -12, x1: 112, z1: 26 },
  { name: 'C2', x0: 74, z0: -108, x1: 118, z1: -64 },
]
const MAP_B1_PLAZA = { x0: -54, z0: -84, x1: 36, z1: -30 }
const SCAVENGE_POIS = [
  { id: 'c5', name: 'C5 一楼茶水间', x: 6, z: -22, risk: 0, loot: { food: 4, wood: 1, battery: 1, med: 1 } },
  { id: 'gate', name: '东门值班室', x: 34, z: 30, risk: 0, loot: { food: 2, wood: 3, battery: 1, med: 0 } },
  { id: 'c9', name: 'C9 工程杂物间', x: -34, z: -22, risk: 1, loot: { food: 1, wood: 5, battery: 2, med: 0 } },
  { id: 'b1', name: '下沉广场商铺', x: 4, z: -56, risk: 1, loot: { food: 5, wood: 2, battery: 2, med: 1 } },
  { id: 'tea', name: '桥下茶舍后厨', x: 92, z: 18, risk: 1, loot: { food: 5, wood: 2, battery: 1, med: 1 } },
  { id: 'c8', name: 'C8 实验楼器材库', x: -46, z: -68, risk: 2, loot: { food: 2, wood: 3, battery: 4, med: 2 } },
  { id: 'north', name: 'C2 公寓储藏间', x: 92, z: -76, risk: 1, loot: { food: 4, wood: 3, battery: 2, med: 2 } },
  { id: 'court', name: '西侧球场应急箱', x: -48, z: -136, risk: 2, loot: { food: 4, wood: 5, battery: 3, med: 2 } },
]

const BAG_TIERS = [
  { cap: 10, label: '帆布背包 (10格)', costWood: 0, costBat: 0 },
  { cap: 18, label: '登山大包 (18格)', costWood: 4, costBat: 1 },
  { cap: 28, label: '平板推车 (28格)', costWood: 6, costBat: 2 },
]

function animateZombieSkeleton(z, t) {
  const b = z.bones
  if (z.fleeing) {
    const ph = t * 9.2 + z.phase
    b[BONE.hips].position.y = 0.95 + Math.abs(Math.sin(ph)) * 0.06
    b[BONE.spine].rotation.x = 0.25
    b[BONE.armL].rotation.x = -0.55 + Math.sin(ph) * 0.5
    b[BONE.armR].rotation.x = -0.55 - Math.sin(ph) * 0.5
    b[BONE.thighL].rotation.x = Math.sin(ph) * 0.72
    b[BONE.thighR].rotation.x = -Math.sin(ph) * 0.72
    return
  }
  const stride = z.alert ? (z.kind === 'runner' ? 10.8 : 7.0) : 3.8
  const ph = t * stride + z.phase
  const swing = z.alert ? (z.kind === 'runner' ? 0.8 : 0.54) : 0.32
  b[BONE.hips].position.y = 0.95 + Math.abs(Math.sin(ph)) * 0.05
  b[BONE.hips].rotation.z = Math.sin(ph) * 0.07
  b[BONE.spine].rotation.x = z.alert ? 0.26 : 0.14
  b[BONE.chest].rotation.y = Math.sin(ph) * 0.1
  b[BONE.head].rotation.x = -0.08 + Math.sin(ph * 0.5) * 0.12
  b[BONE.jaw].rotation.x = 0.1 + Math.max(0, Math.sin(ph * 1.4)) * 0.22
  const lunge = z.atkAnim > 0 ? Math.sin(z.atkAnim * Math.PI) * 0.85 : 0
  b[BONE.armL].rotation.x = -1.15 - lunge + Math.sin(ph) * 0.22
  b[BONE.armR].rotation.x = -1.10 - lunge - Math.sin(ph) * 0.22
  b[BONE.foreL].rotation.x = -0.32
  b[BONE.foreR].rotation.x = -0.32
  b[BONE.thighL].rotation.x = Math.sin(ph) * swing
  b[BONE.shinL].rotation.x = Math.max(0, -Math.sin(ph) * 0.68)
  b[BONE.thighR].rotation.x = -Math.sin(ph) * swing
  b[BONE.shinR].rotation.x = Math.max(0, Math.sin(ph) * 0.68)
}

export async function mountCampusSurvival(ctx, settings) {
  return mountCampus3D(ctx, {
    name: 'ZGCA Realistic Scavenge & Hoard',
    lighting: { time: 1, season: 0 }, // Moody golden-grey dusk right away!
    fov: 54,
    near: 0.12,
    fullDistrict: false, // Keep GPU focused cleanly on C-zone core & courtyards
  }, ({ hud, scene, camera, campus, keys, banner, T, ground, hit, canvas, stage, signal }) => {
    const targetNights = Math.max(2, Math.min(8, Number(settings.nights) || 4))
    const dayLen = Math.max(20, Math.min(90, Number(settings.daySeconds) || 44))
    const nightLen = Math.max(16, Math.min(90, Number(settings.nightSeconds) || 28))
    const diffMul = settings.difficulty === 'hard' ? 1.3 : settings.difficulty === 'easy' ? 0.75 : 1

    // Grounded atmospheric haze (post-outbreak overcast dusk -> dark stormy night)
    function applyMood(phase) {
      if (phase === 'night') {
        campus.setLighting?.(2, 0)
        if (campus.scene.fog) { campus.scene.fog.color.setHex(0x101824); campus.scene.fog.density = 0.0082 }
      } else {
        campus.setLighting?.(1, 0)
        if (campus.scene.fog) { campus.scene.fog.color.setHex(0x8c96a2); campus.scene.fog.density = 0.0038 }
      }
    }
    applyMood('day')

    // Cached procedural PBR TextureLib, Materials & 14-bone ZombieModels (instant startup!)
    const { texLib, M, zombieModels } = getSharedSurvivalAssets()
    const fx = new Effects(texLib)
    fx.setScale(stage.clientHeight || 720, camera.fov)
    scene.add(fx.group)

    const audio = new AudioEngine()
    let audioInit = false, muted = false
    const wakeAudio = () => {
      if (audioInit || muted) return
      audioInit = true
      audio.init()
      audio.setVolume(0.62)
    }
    ctx.on(window, 'keydown', wakeAudio)
    ctx.on(canvas, 'pointerdown', wakeAudio)
    ctx.events.on('paused', () => audio.suspend())
    ctx.events.on('running', () => { if (!muted) audio.resume() })
    ctx.cleanup(() => {
      audio.suspend()
      fx.reset()
    })

    // Realistic muted industrial materials (ZERO neon / toy colors!)
    const jerryMat = new T.MeshStandardMaterial({ color: 0x38463a, roughness: 0.62, metalness: 0.25 })
    const waterDrumMat = new T.MeshStandardMaterial({ color: 0x2d4a5e, roughness: 0.52, metalness: 0.12 })
    const medCaseMat = new T.MeshStandardMaterial({ color: 0x7c2d2d, roughness: 0.58, metalness: 0.15 })
    const wireSteelMat = new T.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.55, metalness: 0.78 })
    const flareMat = new T.MeshStandardMaterial({ color: 0x8b1e1e, emissive: 0xdc2626, emissiveIntensity: 1.6, roughness: 0.45 })

    const baseY = ground(BASE_POS.x, BASE_POS.z, 2)
    const heli = new Helicopter(M, BASE_POS.x - 10, BASE_POS.z + 6)
    heli.group.position.y = baseY + 60
    heli.group.visible = false
    scene.add(heli.group)

    // Realistic Field Shelter at C5-1 Plaza (weathered tarp lean-to + sandbag breastwork + warm halogen work-lamp — NO neon ring!)
    const baseGroup = new T.Group()
    baseGroup.position.set(BASE_POS.x, baseY, BASE_POS.z)
    const palletFloor = new T.Mesh(new T.BoxGeometry(5.6, 0.12, 4.2), M.wood)
    palletFloor.position.set(0, 0.06, 0); palletFloor.receiveShadow = true
    const canopy = new T.Mesh(new T.BoxGeometry(5.4, 0.09, 3.8), M.tarp)
    canopy.position.set(0, 2.72, 0); canopy.rotation.x = 0.09; canopy.castShadow = true
    const postGeo = new T.CylinderGeometry(0.055, 0.06, 2.8, 7)
    for (const [px, pz, h] of [[-2.5, -1.7, 2.88], [2.5, -1.7, 2.88], [-2.5, 1.7, 2.55], [2.5, 1.7, 2.55]]) {
      const post = new T.Mesh(postGeo, M.rust)
      post.position.set(px, h * 0.5, pz); baseGroup.add(post)
    }
    // Curved weathered sandbag perimeter along shelter back/sides
    const bagGeo = new T.BoxGeometry(0.95, 0.34, 0.48)
    for (let i = 0; i < 6; i++) {
      const bx = -2.2 + i * 0.88
      const b1 = new T.Mesh(bagGeo, M.sandbag); b1.position.set(bx, 0.17, -2.05)
      const b2 = new T.Mesh(bagGeo, M.sandbag); b2.position.set(bx + (i % 2 ? 0.12 : -0.12), 0.50, -2.05)
      baseGroup.add(b1, b2)
    }
    // Portable generator + industrial tripod work lamp (warm incandescent glow!)
    const genBox = new T.Mesh(new T.BoxGeometry(0.95, 0.62, 0.58), M.hazardStripe)
    genBox.position.set(-2.1, 0.42, 1.2)
    const lampStand = new T.Mesh(new T.CylinderGeometry(0.035, 0.045, 2.1, 6), M.steel)
    lampStand.position.set(2.15, 1.05, 1.45)
    const lampHead = new T.Mesh(new T.BoxGeometry(0.32, 0.22, 0.16), new T.MeshStandardMaterial({ color: 0x22262a, emissive: 0xffd28a, emissiveIntensity: 1.4 }))
    lampHead.position.set(2.15, 2.12, 1.45)
    const baseLight = new T.PointLight(0xffbe73, 4.5, 22, 1.6)
    baseLight.position.set(2.0, 2.35, 1.35)
    baseGroup.add(palletFloor, canopy, genBox, lampStand, lampHead, baseLight)
    scene.add(baseGroup)

    // Physically growing realistic Hoard Stockpile inside the shelter (strapped timber crates, olive rations, jerrycans, water drums, med trunks)
    const hoardVisual = new T.Group()
    hoardVisual.position.set(BASE_POS.x - 1.6, baseY + 0.12, BASE_POS.z - 1.2)
    scene.add(hoardVisual)
    const crateGeo = new T.BoxGeometry(0.76, 0.48, 0.62)
    const rationGeo = new T.BoxGeometry(0.58, 0.42, 0.46)
    const drumGeo = new T.CylinderGeometry(0.24, 0.24, 0.58, 10)
    const jerryGeo = new T.BoxGeometry(0.22, 0.44, 0.36)
    const medGeo = new T.BoxGeometry(0.48, 0.32, 0.34)
    let hoardMeshes = 0
    function syncHoardVisual(stock) {
      const total = stock.food + stock.wood + stock.battery + stock.med * 2
      const target = Math.min(34, Math.floor(total / 2))
      while (hoardMeshes < target) {
        const i = hoardMeshes++
        const col = i % 5
        const row = Math.floor((i % 15) / 5)
        const tier = Math.floor(i / 15)
        const kind = i % 5
        let mesh
        if (kind === 0) mesh = new T.Mesh(crateGeo, M.wood)
        else if (kind === 1) mesh = new T.Mesh(rationGeo, M.olive)
        else if (kind === 2) mesh = new T.Mesh(drumGeo, waterDrumMat)
        else if (kind === 3) mesh = new T.Mesh(jerryGeo, jerryMat)
        else mesh = new T.Mesh(medGeo, medCaseMat)
        mesh.position.set(col * 0.78 + (tier % 2) * 0.08, 0.26 + tier * 0.48, row * 0.72)
        mesh.rotation.y = ((i * 37) % 11 - 5) * 0.04
        hoardVisual.add(mesh)
      }
    }

    // Realistic Rigged Human Survivor loaded from OpenZGCA's real /walk-people/hiker.glb!
    const playerMesh = new T.Group()
    const fallbackGroup = new T.Group()
    const fbTorso = new T.Mesh(new T.CapsuleGeometry(0.22, 0.58, 6, 10), new T.MeshStandardMaterial({ color: 0x36424a, roughness: 0.85 }))
    fbTorso.position.y = 1.02
    const fbHead = new T.Mesh(new T.SphereGeometry(0.16, 10, 8), new T.MeshStandardMaterial({ color: 0xc9a88c, roughness: 0.7 }))
    fbHead.position.y = 1.56
    fallbackGroup.add(fbTorso, fbHead)
    playerMesh.add(fallbackGroup)

    const pPack = new T.Mesh(new T.BoxGeometry(0.32, 0.44, 0.18), M.olive)
    pPack.position.set(0, 1.18, -0.22)
    playerMesh.add(pPack)

    const flashLight = new T.SpotLight(0xfff1d0, 0, 38, 0.52, 0.55, 1.4)
    flashLight.position.set(0.18, 1.45, 0.18)
    flashLight.target.position.set(0.18, 0.2, 16)
    playerMesh.add(flashLight, flashLight.target)
    scene.add(playerMesh)

    // Async load real animated /walk-people/hiker.glb!
    let hikerMixer = null, walkAct = null, idleAct = null, hikerRoot = null
    import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => {
      if (signal.aborted) return
      new GLTFLoader().load('/walk-people/hiker.glb', gltf => {
        if (signal.aborted) return
        const root = gltf.scene
        root.traverse(n => {
          if (n.isMesh) {
            n.castShadow = true
            n.receiveShadow = true
            if (n.material) { n.material.roughness = Math.max(0.55, n.material.roughness ?? 0.7) }
          }
        })
        const box = new T.Box3().setFromObject(root)
        const h = Math.max(0.5, box.max.y - box.min.y)
        const s = 1.72 / h
        root.scale.setScalar(s)
        root.position.y = -box.min.y * s
        hikerRoot = root
        playerMesh.add(root)
        fallbackGroup.visible = false
        pPack.visible = false
        if (gltf.animations?.length) {
          hikerMixer = new T.AnimationMixer(root)
          const walkClip = gltf.animations.find(c => /walk|run/i.test(c.name)) || gltf.animations[0]
          const idleClip = gltf.animations.find(c => /idle|stand/i.test(c.name))
          walkAct = hikerMixer.clipAction(walkClip)
          walkAct.play()
          walkAct.setEffectiveWeight(0)
          if (idleClip && idleClip !== walkClip) {
            idleAct = hikerMixer.clipAction(idleClip)
            idleAct.play()
            idleAct.setEffectiveWeight(1)
          }
        }
      }, undefined, () => {})
    }).catch(() => {})

    const containers = []
    const structures = []
    const zombies = []
    const flares = []

    // Grounded weathered loot props (NO neon floor rings, NO laser pillars!)
    const mainBoxGeo = new T.BoxGeometry(1.04, 0.66, 0.76)
    const lidGeo = new T.BoxGeometry(1.08, 0.09, 0.80)
    const sideCrateGeo = new T.BoxGeometry(0.52, 0.42, 0.44)
    function spawnScavengeWave() {
      for (const c of containers) c.mesh.removeFromParent()
      containers.length = 0
      const kinds = [
        { label: '军绿口粮箱', mat: M.olive },
        { label: '木质建材箱', mat: M.wood },
        { label: '工业电池箱', mat: M.hazardStripe },
        { label: '应急医疗箱', mat: medCaseMat },
      ]
      for (const poi of SCAVENGE_POIS) {
        for (let k = 0; k < 2; k++) {
          let ox = poi.x + (k === 0 ? -3.4 : 3.8)
          let oz = poi.z + (k === 0 ? 2.8 : -3.2)
          let oy = ground(ox, oz, 2)
          // Anti-clipping placement: spiral outward until strictly clear of walls/planters/trees!
          for (let tries = 0; tries < 16; tries++) {
            if (!hit(ox, oz, oy + 0.5) && !hit(ox + 0.7, oz, oy + 0.5) && !hit(ox - 0.7, oz, oy + 0.5) &&
                !hit(ox, oz + 0.7, oy + 0.5) && !hit(ox, oz - 0.7, oy + 0.5)) break
            const a = tries * 1.1, r = 1.6 + tries * 0.65
            ox = poi.x + Math.cos(a) * r
            oz = poi.z + Math.sin(a) * r
            oy = ground(ox, oz, 2)
          }
          const mk = kinds[(SCAVENGE_POIS.indexOf(poi) + k) % kinds.length]
          const g = new T.Group()
          g.position.set(ox, oy, oz)
          g.rotation.y = ((SCAVENGE_POIS.indexOf(poi) * 19 + k * 7) % 10) * 0.62
          const box = new T.Mesh(mainBoxGeo, mk.mat)
          box.position.y = 0.33; box.receiveShadow = true
          const lid = new T.Mesh(lidGeo, M.steel)
          lid.position.y = 0.69
          const side = new T.Mesh(sideCrateGeo, k === 0 ? jerryMat : M.sandbag)
          side.position.set(0.72, 0.21, 0.14); side.rotation.y = 0.35
          g.add(box, lid, side)
          scene.add(g)
          containers.push({
            x: ox, y: oy, z: oz, poi: poi.name, label: mk.label,
            loot: {
              food: Math.max(0, Math.round(poi.loot.food * (k === 0 ? 0.65 : 0.45))),
              wood: Math.max(0, Math.round(poi.loot.wood * (k === 0 ? 0.45 : 0.7))),
              battery: Math.max(0, Math.round(poi.loot.battery * (k === 1 ? 0.7 : 0.4))),
              med: k === 1 ? poi.loot.med : Math.min(1, poi.loot.med),
            },
            mesh: g, lid, searched: false, progress: 0,
          })
        }
      }
    }

    function spawnZombieAt(x, z, kind = 'shambler', homeX = x, homeZ = z, isNightSiege = false) {
      const y = ground(x, z, 2)
      const speed = kind === 'runner' ? 6.1 : kind === 'armored' ? 3.1 : 3.8
      const list = zombieModels.variants[kind] || zombieModels.variants.shambler
      const variant = list[Math.floor(Math.random() * list.length)]
      const { mesh, bones } = zombieModels.instantiate(variant)
      const root = new T.Group()
      root.add(mesh)
      root.position.set(x, y, z)
      scene.add(root)
      zombies.push({
        kind, x, y, z, speed: speed * (0.9 + 0.1 * diffMul),
        homeX, homeZ, isNightSiege, alert: isNightSiege, fleeing: false, fleeT: 0,
        hp: kind === 'armored' ? 140 : 70,
        root, mesh, bones, atkCd: 0, atkAnim: 0, phase: Math.random() * 6.28,
        wanderAng: Math.random() * Math.PI * 2, wanderT: 2 + Math.random() * 3,
      })
    }

    function spawnDayPatrols() {
      for (const poi of SCAVENGE_POIS) {
        if (poi.risk === 0) continue
        for (let i = 0; i < poi.risk; i++) {
          const ang = (i / poi.risk) * Math.PI * 2 + Math.random()
          spawnZombieAt(poi.x + Math.cos(ang) * 9, poi.z + Math.sin(ang) * 9, poi.risk >= 2 && i === 0 ? 'runner' : 'shambler', poi.x, poi.z, false)
        }
      }
    }

    const st = {
      phase: 'day',
      night: 1,
      timer: dayLen,
      hp: 100, maxHp: 100,
      stamina: 100,
      baseHp: 280, maxBaseHp: 280,
      px: BASE_POS.x + 0.5, py: baseY, pz: BASE_POS.z + 5.2,
      vx: 0, vz: 0, yaw: Math.PI,
      // Grounded cinematic over-the-shoulder camera (NOT zoomed-out toy RTS view!)
      camYaw: 0.06, camPitch: 0.24, camDist: 5.8,
      sneaking: false,
      bagTier: 0,
      stock: { food: 6, wood: 8, battery: 4, med: 2 },
      bag: { food: 0, wood: 0, battery: 0, med: 0, count: 0 },
      totalHoarded: 20,
      boxesLooted: 0,
      flareCd: 0, spawnCd: 0,
      extracting: false, extractT: 0, over: false,
      time: 0,
    }
    const bagCap = () => BAG_TIERS[st.bagTier].cap
    const HOARD_GOAL = 95

    function placeStructure(type) {
      wakeAudio()
      const costs = {
        wall: { wood: 3, battery: 0, label: '沙袋木障', hp: 185 },
        wire: { wood: 2, battery: 2, label: '铁丝阻绝网', hp: 145 },
        siren: { wood: 3, battery: 3, label: '强光警报驱离架', hp: 165 },
      }
      const c = costs[type]
      if (st.stock.wood < c.wood || st.stock.battery < c.battery) {
        banner(`⚠ 仓库物资不足：需建材 ${c.wood}${c.battery ? ` + 电力 ${c.battery}` : ''}`, 2.0)
        return
      }
      st.stock.wood -= c.wood
      st.stock.battery -= c.battery
      const sx = st.px + Math.sin(st.yaw) * 2.4
      const sz = st.pz + Math.cos(st.yaw) * 2.4
      const sy = ground(sx, sz, st.py + 1.5)
      const g = new T.Group()
      g.position.set(sx, sy, sz)
      g.rotation.y = st.yaw
      let spot = null
      if (type === 'wall') {
        for (let r = 0; r < 2; r++) {
          for (let i = -1; i <= 1; i++) {
            const b = new T.Mesh(bagGeo, M.sandbag)
            b.position.set(i * 0.96 + (r ? 0.14 : 0), 0.18 + r * 0.34, 0)
            g.add(b)
          }
        }
        const plank = new T.Mesh(new T.BoxGeometry(3.1, 0.56, 0.14), M.wood)
        plank.position.set(0, 1.0, 0.12)
        g.add(plank)
      } else if (type === 'wire') {
        for (const x of [-1.45, 0, 1.45]) {
          const p1 = new T.Mesh(new T.BoxGeometry(0.08, 1.25, 0.08), M.rust); p1.position.set(x, 0.55, 0); p1.rotation.x = 0.42
          const p2 = new T.Mesh(new T.BoxGeometry(0.08, 1.25, 0.08), M.rust); p2.position.set(x, 0.55, 0); p2.rotation.x = -0.42
          g.add(p1, p2)
        }
        for (let i = -5; i <= 5; i++) {
          const ring = new T.Mesh(new T.TorusGeometry(0.42, 0.018, 5, 12), wireSteelMat)
          ring.position.set(i * 0.28, 0.48, 0); ring.rotation.y = Math.PI / 2 + 0.2
          g.add(ring)
        }
      } else {
        // Realistic steel tripod + dual acoustic megaphone horns + warm halogen floodlight!
        const pole = new T.Mesh(new T.CylinderGeometry(0.045, 0.065, 2.35, 8), M.steel); pole.position.y = 1.18
        for (let i = 0; i < 3; i++) {
          const leg = new T.Mesh(new T.CylinderGeometry(0.028, 0.032, 1.1, 6), M.rust)
          const a = (i / 3) * Math.PI * 2
          leg.position.set(Math.cos(a) * 0.34, 0.46, Math.sin(a) * 0.34)
          leg.rotation.z = Math.cos(a) * 0.52; leg.rotation.x = -Math.sin(a) * 0.52
          g.add(leg)
        }
        for (const sgn of [-1, 1]) {
          const horn = new T.Mesh(new T.ConeGeometry(0.18, 0.36, 10, 1, true), M.steel)
          horn.position.set(sgn * 0.24, 2.28, 0.08); horn.rotation.z = -sgn * 0.9
          g.add(horn)
        }
        const lamp = new T.Mesh(new T.BoxGeometry(0.36, 0.24, 0.16), new T.MeshStandardMaterial({ color: 0x22262a, emissive: 0xffe4b5, emissiveIntensity: 1.5 }))
        lamp.position.set(0, 2.48, 0.06)
        spot = new T.PointLight(0xffe0a6, 0, 18, 1.6)
        spot.position.set(0, 2.45, 0.2)
        g.add(pole, lamp, spot)
      }
      scene.add(g)
      structures.push({ type, x: sx, y: sy, z: sz, hp: c.hp, maxHp: c.hp, mesh: g, cd: 0, spot, flashT: 0 })
      audio.plate('done')
      banner(`🛠 已架设【${c.label}】`, 1.7)
    }

    function upgradeBag() {
      wakeAudio()
      if (st.bagTier >= BAG_TIERS.length - 1) { banner('🛒 已升级至【平板推车 (28格)】', 1.6); return }
      const next = BAG_TIERS[st.bagTier + 1]
      if (st.stock.wood < next.costWood || st.stock.battery < next.costBat) {
        banner(`⚠ 升级【${next.label}】需建材 ${next.costWood} + 电力 ${next.costBat}`, 2.0)
        return
      }
      st.stock.wood -= next.costWood; st.stock.battery -= next.costBat; st.bagTier++
      pPack.scale.setScalar(1 + st.bagTier * 0.18)
      audio.plate('done')
      banner(`🎒 已换装【${next.label}】`, 2.2)
    }

    function restAndRepair() {
      wakeAudio()
      if (st.stock.food < 2 && st.stock.med < 1) { banner('⚠ 需粮水 2 或医疗包 1 才能休整修复', 1.8); return }
      if (st.stock.med >= 1) st.stock.med -= 1
      if (st.stock.food >= 2) st.stock.food -= 2
      st.hp = Math.min(st.maxHp, st.hp + 45)
      st.stamina = 100
      st.baseHp = Math.min(st.maxBaseHp, st.baseHp + 90)
      for (const s of structures) s.hp = Math.min(s.maxHp, s.hp + 85)
      audio.plate('done')
      banner('🩹 已补给休整并加固庇护所防线', 1.8)
    }

    function throwFlare() {
      wakeAudio()
      if (st.flareCd > 0) return
      if (st.stock.battery < 1) { banner('⚠ 投掷信号诱饵弹需消耗 1 电力', 1.6); return }
      st.stock.battery -= 1; st.flareCd = 2.0
      const g = new T.Group()
      const cyl = new T.Mesh(new T.CylinderGeometry(0.04, 0.04, 0.24, 8), flareMat)
      cyl.rotation.z = Math.PI / 2
      const pt = new T.PointLight(0xff3b2f, 5.5, 16, 1.8)
      pt.position.y = 0.2
      g.add(cyl, pt)
      const dx = st.px + Math.sin(st.yaw) * 0.9, dz = st.pz + Math.cos(st.yaw) * 0.9
      g.position.set(dx, st.py + 1.35, dz)
      scene.add(g)
      flares.push({ x: dx, y: st.py + 1.35, z: dz, vx: Math.sin(st.yaw) * 13, vy: 5.0, vz: Math.cos(st.yaw) * 13, life: 8.5, landed: false, mesh: g, pt, smokeCd: 0 })
      banner('🔥 已投出红色信号诱饵弹，引开附近感染者 8 秒！', 1.8)
    }

    // Minimal grounded HUD (clean telemetry + diegetic search prompt)
    const top = document.createElement('div')
    top.className = 'zg3d-top'
    top.innerHTML = `<div class="zg3d-card">
      <div class="zg3d-stat"><small data-phase>🌆 黄昏搜刮 · 第 1/${targetNights} 天</small><strong data-timer class="accent">${dayLen}s</strong></div>
      <div class="zg3d-stat"><small>生命 / 庇护所</small><strong data-hp>100 / 280</strong></div>
      <div class="zg3d-stat"><small>仓储 (粮/木/电/医)</small><strong data-stock class="warn">6 / 8 / 4 / 2</strong></div>
      <div class="zg3d-stat"><small data-bag-lbl>帆布背包</small><strong data-bag>0 / 10</strong></div>
      <div class="zg3d-stat"><small>战略囤积</small><strong data-goal class="accent">20 / ${HOARD_GOAL}</strong></div>
    </div>
    <div class="zg3d-tools">
      <button type="button" class="zg3d-btn" data-b="wall">[1] 沙袋木障</button>
      <button type="button" class="zg3d-btn" data-b="wire">[2] 铁丝网</button>
      <button type="button" class="zg3d-btn" data-b="siren">[3] 强光警报架</button>
      <button type="button" class="zg3d-btn active" data-bagup>[4] 扩容背包</button>
      <button type="button" class="zg3d-btn" data-heal>[5] 休整修墙</button>
      <button type="button" class="zg3d-btn warn" data-flare>信号诱饵 (G)</button>
      <button type="button" class="zg3d-btn" data-sneak>静步潜行 (C)</button>
      <button type="button" class="zg3d-btn" data-mute>🔊</button>
    </div>`

    // Diegetic world-projected prompt over nearby loot crate
    const promptEl = document.createElement('div')
    promptEl.style.cssText = 'position:absolute;left:50%;bottom:98px;transform:translateX(-50%);padding:9px 16px;border-radius:10px;background:rgba(12,16,22,0.86);border:1px solid rgba(255,255,255,0.18);color:#f1f5f9;font:600 13px/1.35 system-ui,sans-serif;display:none;flex-direction:column;gap:6px;min-width:210px;text-align:center;pointer-events:none;backdrop-filter:blur(8px);'
    promptEl.innerHTML = `<div data-p-title>按 E 翻找物资箱</div><div style="height:5px;border-radius:99px;background:rgba(255,255,255,0.14);overflow:hidden"><div data-p-bar style="height:100%;width:0%;background:#38bdf8"></div></div>`

    const bottom = document.createElement('div')
    bottom.className = 'zg3d-bottom'
    bottom.innerHTML = `<div style="display:flex;gap:10px;align-items:flex-end">
        <div class="zg3d-pad" aria-label="移动摇杆"><i></i></div>
        <canvas class="zg3d-radar" width="156" height="156" style="width:156px;height:156px;border-radius:14px" aria-label="中关村学院建筑地图与雷达"></canvas>
      </div>
      <div class="zg3d-hint">WASD 移动 · 鼠标拖拽/Q/E 转视角 · 滚轮拉近拉远 · 靠近物资箱按 E 翻找 · Shift 冲刺 · C 潜行 · G 抛信号诱饵 · 1-5 建防线与扩容</div>
      <div class="zg3d-touch-actions">
        <button type="button" class="zg3d-btn" data-t-sprint>冲刺</button>
        <button type="button" class="zg3d-btn active" data-t-search>翻找 (E)</button>
      </div>`
    hud.append(top, promptEl, bottom)

    const phaseEl = top.querySelector('[data-phase]')
    const timerEl = top.querySelector('[data-timer]')
    const hpEl = top.querySelector('[data-hp]')
    const stockEl = top.querySelector('[data-stock]')
    const bagEl = top.querySelector('[data-bag]')
    const bagLblEl = top.querySelector('[data-bag-lbl]')
    const goalEl = top.querySelector('[data-goal]')
    const sneakBtn = top.querySelector('[data-sneak]')
    const promptTitleEl = promptEl.querySelector('[data-p-title]')
    const promptBarEl = promptEl.querySelector('[data-p-bar]')
    const radarCtx = bottom.querySelector('.zg3d-radar').getContext('2d')
    const stick = bindVirtualStick(ctx, bottom.querySelector('.zg3d-pad'))
    let touchSprint = false, touchSearch = false
    const hold = (el, f) => {
      ctx.on(el, 'pointerdown', () => { wakeAudio(); f(true) })
      ctx.on(el, 'pointerup', () => f(false))
      ctx.on(el, 'pointercancel', () => f(false))
    }
    hold(bottom.querySelector('[data-t-sprint]'), v => { touchSprint = v })
    hold(bottom.querySelector('[data-t-search]'), v => { touchSearch = v })

    // Smooth over-the-shoulder mouse orbit & zoom
    let draggingCam = false, lastMouseX = 0, lastMouseY = 0
    ctx.on(canvas, 'pointerdown', e => {
      if (e.button === 0 || e.button === 2) { draggingCam = true; lastMouseX = e.clientX; lastMouseY = e.clientY }
    })
    ctx.on(window, 'pointermove', e => {
      if (!draggingCam) return
      const dx = e.clientX - lastMouseX, dy = e.clientY - lastMouseY
      lastMouseX = e.clientX; lastMouseY = e.clientY
      st.camYaw -= dx * 0.006
      st.camPitch = T.MathUtils.clamp(st.camPitch + dy * 0.004, 0.08, 0.85)
    })
    ctx.on(window, 'pointerup', () => { draggingCam = false })
    ctx.on(canvas, 'contextmenu', e => e.preventDefault())
    ctx.on(canvas, 'wheel', e => {
      e.preventDefault()
      st.camDist = T.MathUtils.clamp(st.camDist + e.deltaY * 0.008, 4.0, 13.0)
    }, { passive: false })

    for (const b of top.querySelectorAll('[data-b]')) ctx.on(b, 'click', () => placeStructure(b.dataset.b))
    ctx.on(top.querySelector('[data-bagup]'), 'click', upgradeBag)
    ctx.on(top.querySelector('[data-heal]'), 'click', restAndRepair)
    ctx.on(top.querySelector('[data-flare]'), 'click', throwFlare)
    const toggleSneak = () => {
      st.sneaking = !st.sneaking
      sneakBtn.textContent = st.sneaking ? '静步潜行: 开' : '静步潜行 (C)'
      sneakBtn.classList.toggle('active', st.sneaking)
    }
    ctx.on(sneakBtn, 'click', toggleSneak)
    const muteBtn = top.querySelector('[data-mute]')
    ctx.on(muteBtn, 'click', () => {
      muted = !muted
      muteBtn.textContent = muted ? '🔇' : '🔊'
      if (muted) audio.suspend(); else { wakeAudio(); audio.resume() }
    })
    ctx.action({
      Digit1: 'wall', Digit2: 'wire', Digit3: 'siren', Digit4: 'bagup', Digit5: 'heal',
      KeyG: 'flare', KeyC: 'sneak',
    }, act => {
      if (act === 'wall' || act === 'wire' || act === 'siren') placeStructure(act)
      else if (act === 'bagup') upgradeBag()
      else if (act === 'heal') restAndRepair()
      else if (act === 'flare') throwFlare()
      else if (act === 'sneak') toggleSneak()
    })

    spawnScavengeWave()
    spawnDayPatrols()
    syncHoardVisual(st.stock)
    banner('🌆 黄昏搜刮开始：前往 C5/C9/下沉广场/茶舍翻找物资箱，天黑前运回 C5-1 庇护所囤积！', 3.4)

    // Cylinder radius collision helper (prevents character/zombie corner clipping!)
    function hitsBody(x, z, y, r = 0.44) {
      return hit(x, z, y) || hit(x + r, z, y) || hit(x - r, z, y) || hit(x, z + r, y) || hit(x, z - r, y)
    }

    // Real ZGCA Campus Architectural Minimap (accurate buildings, B1 Sunken Plaza, roads, compass N, FOV cone!)
    function drawRadar() {
      const r = radarCtx
      const W = 156, H = 156, cx = 78, cy = 78, scale = 0.58
      r.clearRect(0, 0, W, H)
      r.fillStyle = 'rgba(11,17,26,0.90)'
      r.fillRect(0, 0, W, H)

      const cos = Math.cos(st.camYaw), sin = Math.sin(st.camYaw)
      // Camera forward = (-sin, -cos), Camera right = (cos, -sin)
      const toR = (wx, wz) => {
        const dx = (wx - st.px) * scale, dz = (wz - st.pz) * scale
        return [cx + dx * cos - dz * sin, cy + dx * sin + dz * cos]
      }
      const drawRect = (x0, z0, x1, z1, fill, stroke, label) => {
        const p0 = toR(x0, z0), p1 = toR(x1, z0), p2 = toR(x1, z1), p3 = toR(x0, z1)
        r.beginPath()
        r.moveTo(p0[0], p0[1]); r.lineTo(p1[0], p1[1]); r.lineTo(p2[0], p2[1]); r.lineTo(p3[0], p3[1])
        r.closePath()
        if (fill) { r.fillStyle = fill; r.fill() }
        if (stroke) { r.strokeStyle = stroke; r.lineWidth = 1; r.stroke() }
        if (label) {
          const mx = (p0[0] + p2[0]) * 0.5, my = (p0[1] + p2[1]) * 0.5
          if (mx > 8 && mx < W - 8 && my > 8 && my < H - 8) {
            r.fillStyle = 'rgba(203,213,225,0.85)'
            r.font = 'bold 9px system-ui,sans-serif'
            r.textAlign = 'center'; r.textBaseline = 'middle'
            r.fillText(label, mx, my)
          }
        }
      }

      // Draw main South Campus Road & B1 Underground Sunken Plaza & Real Buildings
      drawRect(-140, 44, 180, 62, 'rgba(71,85,105,0.42)', null, null)
      drawRect(MAP_B1_PLAZA.x0, MAP_B1_PLAZA.z0, MAP_B1_PLAZA.x1, MAP_B1_PLAZA.z1, 'rgba(30,64,95,0.42)', 'rgba(56,189,248,0.45)', 'B1')
      for (const b of MAP_BUILDINGS) {
        drawRect(b.x0, b.z0, b.x1, b.z1, 'rgba(51,65,85,0.82)', 'rgba(148,163,184,0.55)', b.name)
      }

      // Camera FOV cone pointing straight UP
      r.fillStyle = 'rgba(226,232,240,0.11)'
      r.beginPath(); r.moveTo(cx, cy); r.arc(cx, cy, 46, -Math.PI * 0.72, -Math.PI * 0.28); r.closePath(); r.fill()

      // Safe House HQ marker (green house square)
      const [bx, bz] = toR(BASE_POS.x, BASE_POS.z)
      r.fillStyle = '#10b981'; r.beginPath(); r.arc(bx, bz, 5.2, 0, Math.PI * 2); r.fill()
      r.strokeStyle = '#ecfdf5'; r.lineWidth = 1.4; r.stroke()

      // Unsearched loot crates (amber squares)
      r.fillStyle = '#fbbf24'
      for (const c of containers) { if (!c.searched) { const [x, y] = toR(c.x, c.z); r.fillRect(x - 2.4, y - 2.4, 4.8, 4.8) } }
      // Defenses
      r.fillStyle = '#38bdf8'
      for (const s of structures) { const [x, y] = toR(s.x, s.z); r.fillRect(x - 2, y - 2, 4, 4) }
      // Active flares
      r.fillStyle = '#fb923c'
      for (const f of flares) { const [x, y] = toR(f.x, f.z); r.beginPath(); r.arc(x, y, 3, 0, Math.PI * 2); r.fill() }
      // Zombies
      r.fillStyle = '#ef4444'
      for (const z of zombies) { const [x, y] = toR(z.x, z.z); r.beginPath(); r.arc(x, y, z.alert ? 2.8 : 2.0, 0, Math.PI * 2); r.fill() }

      // Player arrow pointing UP
      r.fillStyle = '#ffffff'
      r.beginPath(); r.moveTo(cx, cy - 5.5); r.lineTo(cx - 3.8, cy + 4); r.lineTo(cx + 3.8, cy + 4); r.closePath(); r.fill()

      // Live rotating North 'N' indicator on perimeter
      const nx = cx - Math.sin(st.camYaw) * 66
      const ny = cy - Math.cos(st.camYaw) * 66
      r.fillStyle = 'rgba(239,68,68,0.92)'
      r.beginPath(); r.arc(nx, ny, 7.5, 0, Math.PI * 2); r.fill()
      r.fillStyle = '#ffffff'; r.font = 'bold 9px system-ui,sans-serif'; r.textAlign = 'center'; r.textBaseline = 'middle'
      r.fillText('N', nx, ny + 0.5)
    }

    // Zero-allocation scratch vectors & timers
    const camPos = new T.Vector3()
    const camLook = new T.Vector3()
    const wantCamPos = new T.Vector3()
    const wantCamLook = new T.Vector3()
    let camInit = false, radarTimer = 0.08, hudTimer = 0.08

    return {
      tick(dt) {
        if (st.over) return
        st.time += dt
        if (st.flareCd > 0) st.flareCd -= dt
        // Subtle warm work-lamp flicker at shelter
        baseLight.intensity = (st.phase === 'night' ? 9.5 : 4.2) + Math.sin(st.time * 9.3) * 0.35

        if (st.extracting) {
          st.extractT += dt
          const a = Math.min(1, st.extractT / 7.0)
          heli.group.visible = true
          heli.updateApproach(a, true, st.time, dt)
          heli.group.position.y += baseY
          if (a > 0.65) fx.downwash(BASE_POS.x - 10, BASE_POS.z + 6, a)
          if (st.extractT >= 7.6) {
            st.over = true
            const best = Math.max(st.totalHoarded, ctx.store.get('bestHoard', 0))
            ctx.store.set('bestHoard', best)
            ctx.finish(`🚁 救援直升机降落庇护所！累计囤积 ${st.totalHoarded} 份物资（搜刮 ${st.boxesLooted} 箱 · 最高 ${best}）`)
            return
          }
        } else {
          st.timer -= dt
          if (st.timer <= 0) {
            if (st.phase === 'day') {
              st.phase = 'night'
              st.timer = nightLen
              applyMood('night')
              flashLight.intensity = 34
              audio.zombieVoice({ x: st.px, z: st.pz }, 'groan')
              banner(`🌙 第 ${st.night} 夜降临！打开手电退回 C5-1 庇护所防线！`, 3.0)
            } else {
              for (let i = zombies.length - 1; i >= 0; i--) {
                if (zombies[i].isNightSiege) { zombies[i].root.removeFromParent(); zombies.splice(i, 1) }
              }
              if (st.night >= targetNights) {
                st.extracting = true; st.extractT = 0
                applyMood('day'); flashLight.intensity = 0
                banner('🚁 黎明破晓！救援直升机已飞抵中关村学院撤离点！', 4)
              } else {
                st.night++; st.phase = 'day'; st.timer = dayLen
                applyMood('day'); flashLight.intensity = 0
                if (st.stock.food >= 2) {
                  st.stock.food -= 2; st.hp = Math.min(st.maxHp, st.hp + 20)
                  banner(`🌆 第 ${st.night} 天：校园 8 大搜刮点已刷新新物资！`, 2.8)
                } else {
                  st.hp = Math.max(15, st.hp - 16)
                  banner('⚠ 庇护所断粮！生命 -16，速去外出搜刮！', 2.8)
                }
                spawnScavengeWave()
              }
            }
          } else if (st.phase === 'day' && st.timer < 8 && st.timer + dt >= 8) {
            banner('⚠ 天色将暗！8 秒后入夜，请运回背包物资！', 2.4)
          }
        }

        // Camera orbit via Q/E
        const camOrbit = keys.axis(['KeyE'], ['KeyQ'])
        if (camOrbit !== 0) st.camYaw += camOrbit * 2.1 * dt

        // Silky camera-relative movement + smooth acceleration + wall sliding
        const inRight = Math.max(-1, Math.min(1, keys.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + stick.x))
        const inFwd = Math.max(-1, Math.min(1, keys.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) - stick.y))
        const mLen = Math.hypot(inRight, inFwd)
        const sprinting = (keys.down('ShiftLeft', 'ShiftRight') || touchSprint) && !st.sneaking && st.stamina > 6 && mLen > 0.1
        if (sprinting) st.stamina = Math.max(0, st.stamina - 22 * dt)
        else st.stamina = Math.min(100, st.stamina + (mLen < 0.1 ? 26 : 14) * dt)

        const heavyFactor = st.bag.count >= bagCap() * 0.8 ? 0.84 : 1.0
        const maxSpd = (st.sneaking ? 4.4 : sprinting ? 11.4 : 7.8) * heavyFactor
        let wantVx = 0, wantVz = 0
        if (mLen > 0.05) {
          const fX = -Math.sin(st.camYaw), fZ = -Math.cos(st.camYaw)
          const rX = Math.cos(st.camYaw), rZ = -Math.sin(st.camYaw)
          const dx = (fX * inFwd + rX * inRight) / Math.max(1, mLen)
          const dz = (fZ * inFwd + rZ * inRight) / Math.max(1, mLen)
          wantVx = dx * maxSpd; wantVz = dz * maxSpd
        }
        st.vx = T.MathUtils.damp(st.vx, wantVx, mLen > 0.05 ? 14 : 16, dt)
        st.vz = T.MathUtils.damp(st.vz, wantVz, mLen > 0.05 ? 14 : 16, dt)

        const spdNow = Math.hypot(st.vx, st.vz)
        if (spdNow > 0.05) {
          const subDt = dt * 0.5
          for (let k = 0; k < 2; k++) {
            const nx = st.px + st.vx * subDt, nz = st.pz + st.vz * subDt
            const tryY = ground(nx, nz, st.py + 1.2)
            if (!hitsBody(nx, st.pz, tryY + 0.55, 0.44)) st.px = Math.max(-210, Math.min(240, nx))
            else st.vx *= 0.15
            if (!hitsBody(st.px, nz, tryY + 0.55, 0.44)) st.pz = Math.max(-200, Math.min(140, nz))
            else st.vz *= 0.15
          }
          st.py = T.MathUtils.damp(st.py, ground(st.px, st.pz, st.py + 1.2), 18, dt)
          const targetYaw = Math.atan2(st.vx, st.vz)
          let dy = targetYaw - st.yaw
          while (dy > Math.PI) dy -= Math.PI * 2
          while (dy < -Math.PI) dy += Math.PI * 2
          st.yaw += dy * (1 - Math.exp(-dt * 14))
        }

        // Update real rigged hiker GLB animation smoothly with walk speed!
        if (hikerMixer) {
          const wWeight = T.MathUtils.clamp(spdNow / 3.5, 0, 1)
          walkAct?.setEffectiveWeight(wWeight)
          walkAct?.setEffectiveTimeScale(0.75 + spdNow * 0.14)
          idleAct?.setEffectiveWeight(1 - wWeight)
          hikerMixer.update(dt)
        }
        if (hikerRoot) hikerRoot.scale.y = st.sneaking ? hikerRoot.scale.x * 0.84 : hikerRoot.scale.x
        playerMesh.position.set(st.px, st.py, st.pz)
        playerMesh.rotation.y = st.yaw
        audio.setListener(st.px, st.py + 1.6, st.pz, st.yaw)
        audio.heartbeat(dt, st.hp < 35 ? (35 - st.hp) / 35 : 0)

        // Interactive grounded container searching (close range or hold E/Space)
        let activeBox = null, bestDist = 3.0
        for (const c of containers) {
          if (c.searched) continue
          const d = Math.hypot(c.x - st.px, c.z - st.pz)
          if (d < bestDist) { bestDist = d; activeBox = c }
        }
        if (activeBox) {
          const cap = bagCap()
          if (st.bag.count >= cap) {
            promptEl.style.display = 'flex'
            promptTitleEl.textContent = `背包已满 (${st.bag.count}/${cap}) · 运回 C5-1 庇护所入库`
            promptBarEl.style.width = '100%'
          } else {
            const boost = (keys.down('KeyE', 'Space') || touchSearch) ? 1.6 : 0.95
            activeBox.progress = Math.min(1, activeBox.progress + dt * 0.9 * boost)
            promptEl.style.display = 'flex'
            promptTitleEl.textContent = `翻找 ${activeBox.poi} · ${activeBox.label} (${Math.round(activeBox.progress * 100)}%)`
            promptBarEl.style.width = `${Math.round(activeBox.progress * 100)}%`
            if (activeBox.progress >= 1) {
              activeBox.searched = true
              activeBox.lid.position.y = 0.86; activeBox.lid.rotation.x = -0.95
              const L = activeBox.loot, spaceLeft = cap - st.bag.count
              const addFood = Math.min(spaceLeft, L.food)
              const addWood = Math.min(Math.max(0, spaceLeft - addFood), L.wood)
              const addBat = Math.min(Math.max(0, spaceLeft - addFood - addWood), L.battery)
              const addMed = Math.min(Math.max(0, spaceLeft - addFood - addWood - addBat), L.med)
              st.bag.food += addFood; st.bag.wood += addWood; st.bag.battery += addBat; st.bag.med += addMed
              st.bag.count += addFood + addWood + addBat + addMed
              st.boxesLooted++
              audio.plate('done')
              const parts = []
              if (addFood) parts.push(`粮水+${addFood}`)
              if (addWood) parts.push(`建材+${addWood}`)
              if (addBat) parts.push(`电力+${addBat}`)
              if (addMed) parts.push(`医疗+${addMed}`)
              banner(`📦 搜得 ${parts.join(' · ')}（背包 ${st.bag.count}/${cap}）`, 2.2)
            }
          }
        } else {
          promptEl.style.display = 'none'
          for (const c of containers) if (!c.searched && c.progress > 0) c.progress = Math.max(0, c.progress - dt * 0.6)
        }

        // Auto-deposit hoard at C5-1 Shelter
        if (Math.hypot(st.px - BASE_POS.x, st.pz - BASE_POS.z) < 5.6 && st.bag.count > 0) {
          const added = st.bag.count
          st.stock.food += st.bag.food; st.stock.wood += st.bag.wood; st.stock.battery += st.bag.battery; st.stock.med += st.bag.med
          st.totalHoarded += added
          st.bag = { food: 0, wood: 0, battery: 0, med: 0, count: 0 }
          st.hp = Math.min(st.maxHp, st.hp + 12)
          syncHoardVisual(st.stock)
          audio.plate('done')
          banner(`🏠 已将 ${added} 份物资囤积入庇护所！（战略储备 ${st.totalHoarded}/${HOARD_GOAL}）`, 2.4)
          if (!st.extracting && st.totalHoarded >= HOARD_GOAL) {
            st.extracting = true; st.extractT = 0; applyMood('day')
            banner('🎉 庇护所储备达标！救援直升机正飞抵中关村学院！', 4.0)
          }
        }

        // Burning road flare decoys (sparks + red smoke + flickering red light)
        for (let i = flares.length - 1; i >= 0; i--) {
          const f = flares[i]
          f.life -= dt
          if (!f.landed) {
            f.vy -= 17 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt
            const gy = ground(f.x, f.z, f.y + 0.5)
            if (f.y <= gy + 0.08) { f.y = gy + 0.08; f.landed = true; f.vx = f.vy = f.vz = 0 }
            f.mesh.position.set(f.x, f.y, f.z)
          }
          f.pt.intensity = 4.5 + Math.sin(st.time * 28 + i) * 1.4
          f.smokeCd -= dt
          if (f.smokeCd <= 0) {
            f.smokeCd = 0.22
            fx.sparkBurst(f.x, f.y + 0.12, f.z, 3, [1.0, 0.28, 0.18])
          }
          if (f.life <= 0) { f.mesh.removeFromParent(); flares.splice(i, 1) }
        }

        // Night siege spawning
        if (st.phase === 'night' && !st.extracting) {
          st.spawnCd -= dt
          const maxZ = Math.min(20, Math.round((7 + st.night * 3) * diffMul))
          const nightCount = zombies.filter(z => z.isNightSiege).length
          if (st.spawnCd <= 0 && nightCount < maxZ) {
            const ang = Math.random() * Math.PI * 2, dist = 34 + Math.random() * 16
            const kind = st.night >= 2 && Math.random() < 0.28 ? 'runner' : st.night >= 3 && Math.random() > 0.8 ? 'armored' : 'shambler'
            spawnZombieAt(BASE_POS.x + Math.cos(ang) * dist, BASE_POS.z + Math.sin(ang) * dist, kind, BASE_POS.x, BASE_POS.z, true)
            st.spawnCd = Math.max(0.95, (2.4 - st.night * 0.22) / diffMul)
          }
        }

        // Acoustic Siren & Halogen Floodlight Tripods (repel zombies non-lethally)
        for (const s of structures) {
          if (s.type !== 'siren') continue
          s.cd -= dt
          if (s.flashT > 0) { s.flashT -= dt; if (s.spot) s.spot.intensity = (s.flashT / 0.5) * 14 }
          else if (s.spot) s.spot.intensity = st.phase === 'night' ? 3.5 : 0
          if (s.cd <= 0) {
            let hitAny = false
            for (const z of zombies) {
              if (Math.hypot(z.x - s.x, z.z - s.z) < 15) {
                hitAny = true
                const ang = Math.atan2(z.x - s.x, z.z - s.z)
                z.x += Math.sin(ang) * 4.2; z.z += Math.cos(ang) * 4.2
                z.fleeing = true; z.fleeT = 2.6; z.hp -= 26
              }
            }
            if (hitAny) { s.cd = 1.9; s.flashT = 0.5; audio.plate('done') }
          }
        }

        // Zombie AI
        const detectRange = st.sneaking ? 7.0 : sprinting ? 22 : 14
        for (let i = zombies.length - 1; i >= 0; i--) {
          const z = zombies[i]
          if (z.hp <= 0) { z.root.removeFromParent(); zombies.splice(i, 1); continue }
          if (z.atkCd > 0) z.atkCd -= dt
          if (z.atkAnim > 0) z.atkAnim = Math.max(0, z.atkAnim - dt * 2.5)
          if (z.fleeT > 0) { z.fleeT -= dt; if (z.fleeT <= 0) z.fleeing = false }

          let lure = null
          for (const fl of flares) { if (Math.hypot(fl.x - z.x, fl.z - z.z) < 26) { lure = fl; break } }
          const dPlayer = Math.hypot(st.px - z.x, st.pz - z.z)
          const dBase = Math.hypot(BASE_POS.x - z.x, BASE_POS.z - z.z)
          let tx = z.homeX, tz = z.homeZ, spd = z.speed * 0.42
          if (z.fleeing) {
            const away = Math.atan2(z.x - BASE_POS.x, z.z - BASE_POS.z)
            tx = z.x + Math.sin(away) * 12; tz = z.z + Math.cos(away) * 12; spd = z.speed * 1.1
          } else if (lure) { z.alert = true; tx = lure.x; tz = lure.z; spd = z.speed * 0.92 }
          else if (dPlayer < detectRange) { z.alert = true; tx = st.px; tz = st.pz; spd = z.speed }
          else if (z.isNightSiege) { z.alert = true; tx = BASE_POS.x; tz = BASE_POS.z; spd = z.speed * 0.9 }
          else {
            z.alert = false; z.wanderT -= dt
            if (z.wanderT <= 0) { z.wanderAng += (Math.random() - 0.5) * 2.4; z.wanderT = 2 + Math.random() * 3 }
            tx = z.homeX + Math.cos(z.wanderAng) * 6; tz = z.homeZ + Math.sin(z.wanderAng) * 6
          }

          let blockedBy = null
          for (const s of structures) {
            const ds = Math.hypot(s.x - z.x, s.z - z.z)
            if (s.type === 'wire' && ds < 2.8) { spd *= 0.25; z.hp -= 16 * dt }
            else if (ds < 2.2) { blockedBy = s; break }
          }
          const ang = Math.atan2(tx - z.x, tz - z.z)
          z.root.rotation.y = ang
          if (blockedBy) {
            if (z.atkCd <= 0) {
              blockedBy.hp -= 11 * diffMul; z.atkCd = 1.05; z.atkAnim = 1
              if (blockedBy.hp <= 0) { blockedBy.mesh.removeFromParent(); structures.splice(structures.indexOf(blockedBy), 1); banner('⚠ 一处防线被冲垮！', 1.8) }
            }
          } else if (dPlayer < 1.5 && !z.fleeing && !lure) {
            if (z.atkCd <= 0) {
              st.hp = Math.max(0, st.hp - 12 * diffMul); z.atkCd = 1.1; z.atkAnim = 1; audio.damage(1)
              if (st.hp <= 0) { st.over = true; ctx.finish(`☠ 搜刮途中遇险 · 累计囤货 ${st.totalHoarded} 份（已搜刮 ${st.boxesLooted} 箱）`); return }
            }
          } else if (z.isNightSiege && dBase < 4.2 && !z.fleeing && !lure) {
            if (z.atkCd <= 0) {
              st.baseHp = Math.max(0, st.baseHp - 10 * diffMul); z.atkCd = 1.1; z.atkAnim = 1
              if (st.baseHp <= 0) { st.over = true; ctx.finish(`🏚 庇护所失守 · 累计囤货 ${st.totalHoarded} 份（第 ${st.night} 夜）`); return }
            }
          } else {
            const nx = z.x + Math.sin(ang) * spd * dt, nz = z.z + Math.cos(ang) * spd * dt
            const zy = ground(nx, nz, z.y + 1.2)
            if (!hitsBody(nx, z.z, zy + 0.55, 0.38)) z.x = nx
            if (!hitsBody(z.x, nz, zy + 0.55, 0.38)) z.z = nz
            z.y = ground(z.x, z.z, z.y + 1.2)
            z.root.position.set(z.x, z.y, z.z)
          }
          animateZombieSkeleton(z, st.time)
        }

        fx.update(dt)

        // Cinematic Over-the-Shoulder Camera with wall-pullback anti-clipping (never clips inside buildings!)
        const horiz = Math.cos(st.camPitch) * st.camDist
        const vert = Math.sin(st.camPitch) * st.camDist + 1.55
        const shX = Math.cos(st.camYaw) * 0.45, shZ = -Math.sin(st.camYaw) * 0.45
        const headX = st.px + shX * 0.4, headY = st.py + 1.55, headZ = st.pz + shZ * 0.4
        const rawX = st.px + Math.sin(st.camYaw) * horiz + shX
        const rawY = st.py + vert
        const rawZ = st.pz + Math.cos(st.camYaw) * horiz + shZ
        let safeT = 1.0
        for (let i = 1; i <= 6; i++) {
          const t = i / 6
          const px = headX + (rawX - headX) * t
          const py = headY + (rawY - headY) * t
          const pz = headZ + (rawZ - headZ) * t
          if (hit(px, pz, py)) { safeT = Math.max(0.22, (i - 1) / 6); break }
        }
        wantCamPos.set(headX + (rawX - headX) * safeT, headY + (rawY - headY) * safeT, headZ + (rawZ - headZ) * safeT)
        wantCamLook.set(st.px - Math.sin(st.camYaw) * 3.5 + shX * 0.5, st.py + 1.48, st.pz - Math.cos(st.camYaw) * 3.5 + shZ * 0.5)
        if (!camInit) { camPos.copy(wantCamPos); camLook.copy(wantCamLook); camInit = true }
        else {
          camPos.lerp(wantCamPos, 1 - Math.exp(-dt * 11))
          camLook.lerp(wantCamLook, 1 - Math.exp(-dt * 14))
        }
        camera.position.copy(camPos)
        camera.lookAt(camLook)

        // Throttled 15 Hz radar & 12 Hz DOM HUD updates
        radarTimer += dt
        if (radarTimer >= 0.066) { radarTimer = 0; drawRadar() }
        hudTimer += dt
        if (hudTimer >= 0.08) {
          hudTimer = 0
          const cap = bagCap()
          phaseEl.textContent = st.extracting ? '🚁 救援直升机降落中' : (st.phase === 'day' ? `🌆 黄昏搜刮 · 第 ${st.night}/${targetNights} 天` : `🌙 黑夜守屋 · 第 ${st.night}/${targetNights} 夜`)
          timerEl.textContent = st.extracting ? `${Math.max(0, 7.6 - st.extractT).toFixed(1)}s` : `${Math.ceil(st.timer)}s`
          hpEl.textContent = `${Math.round(st.hp)} / ${Math.round(st.baseHp)}`
          stockEl.textContent = `${st.stock.food} / ${st.stock.wood} / ${st.stock.battery} / ${st.stock.med}`
          bagLblEl.textContent = st.bag.count >= cap * 0.8 ? `${BAG_TIERS[st.bagTier].label} · 偏重` : BAG_TIERS[st.bagTier].label
          bagEl.textContent = `${st.bag.count} / ${cap}`
          goalEl.textContent = `${st.totalHoarded} / ${HOARD_GOAL}`
          ctx.status(`${st.phase === 'day' ? '黄昏搜刮' : '黑夜守屋'} D${st.night} · 囤货 ${st.totalHoarded}/${HOARD_GOAL} · 背包 ${st.bag.count}/${cap}`)
        }
      },
    }
  })
}

export default defineTemplate(config, {
  category: '三维搜刮囤货',
  tagline: '写实过肩视角纯搜刮囤货生存！真人徒步角色探索学院 8 大物资点、黄昏薄雾与真实庇护所堆叠囤货、信号诱饵与沙袋铁丝网防线。',
  controls: 'WASD 移动 · 鼠标拖拽/Q/E 视角 · 滚轮缩放 · E 翻找 · Shift 冲刺 · C 潜行 · G 信号诱饵 · 1-5 建防线与扩容',
  setup: mountCampusSurvival,
})
