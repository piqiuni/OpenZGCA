import * as T from 'three'

const OVERLAY_SELECTOR = '#atlas:not([hidden]),#featurePage:not([hidden]),#deskStudio[open],#localAlignment[open],#examplesDialog[open],#printDialog[open]'
const occluded = () => typeof document === 'undefined' || document.hidden ||
  !!document.querySelector?.(OVERLAY_SELECTOR)

// The C3 export is batched by room and material. Keep the original meshes intact;
// the overlays below use the same metre-based coordinates as the furnished GLB.
export function createSmartScene(scene,redraw) {
  const layer = new T.Group()
  layer.name = 'SmartHome'
  layer.visible = false
  scene.add(layer)
  const daylight = scene.children.filter(o => o.isDirectionalLight || o.isHemisphereLight)
    .map(light => [light, light.intensity])
  const anchors = {
    main: new T.Vector3(1.86, 2.45, 1.42),
    hall: new T.Vector3(5.04, 2.45, .94),
    desk: new T.Vector3(1.95, 1.29, .28),
    speaker: new T.Vector3(2.82, .96, .48),
    purifier: new T.Vector3(3.17, .79, .31),
    ac: new T.Vector3(.46, 2.28, .98),
    heater: new T.Vector3(5.65, 2.35, 2),
    plug: new T.Vector3(5.63, 1.3, .06),
    door: new T.Vector3(7.19, 1.85, .42),
    curtain: new T.Vector3(.06, 1.57, 1.59),
    climate: new T.Vector3(3.45, 1.51, .03),
  }
  const white = new T.MeshStandardMaterial({color:0xfafaf6})
  const charcoal = new T.MeshStandardMaterial({color:0x32424b})
  const cube = new T.BoxGeometry()
  const drum = new T.CylinderGeometry(.5, .5, 1, 40)
  function part(geometry, material, x, y, z, w, h, d, parent = layer) {
    const obj = new T.Mesh(geometry, material)
    obj.position.set(x, y, z)
    obj.scale.set(w, h, d)
    parent.add(obj)
    return obj
  }
  const indicators = []
  function led(id, color, off = 0x657077) {
    const material = new T.MeshBasicMaterial()
    indicators.push({material, id, color:new T.Color(color), off:new T.Color(off)})
    return material
  }
  const lamps = []
  function lamp(id, position, color, power, range) {
    const light = new T.PointLight(color, 0, range)
    light.position.copy(position)
    layer.add(light)
    lamps.push({id, light, power})
  }
  for (const id of ['main', 'hall']) {
    const {x,y,z} = anchors[id]
    const size = id === 'main' ? .5 : .31
    part(drum, white, x,y+.025,z, size,.04,size).userData.action = id
    part(drum, led(id, 0xffe6a3, 0xa2adb3), x,y,z, size+.004,.04,size+.004).userData.action = id
    lamp(id, new T.Vector3(x,2.14,z), 0xffe2ad, id === 'main' ? 8 : 4.5, 3.25)
  }
  lamp('desk', new T.Vector3(1.99,1.14,.36), 0xffedc4, .58, 1.16)
  part(cube, led('desk', 0xffe9ad, 0xc3c8c9), 2.01,1.244,.28, .206,.013,.047)

  // Desk speaker, wall sensor and plug. The other appliances already exist.
  part(drum, charcoal, 2.82,.864,.48, .132,.148,.132).userData.action = 'speaker'
  part(drum, led('speaker', 0x4fe9ff), 2.82,.939,.48, .133,.014,.133)
  part(drum, charcoal, 2.82,.948,.48, .112,.006,.112)
  part(cube, white, 3.45,1.51,.018, .112,.084,.032)
  part(cube, charcoal, 3.45,1.51,.035, .091,.063,.004)
  part(cube, white, 5.63,1.3,.037, .081,.085,.064).userData.action = 'plug'
  for (const x of [5.616,5.644]) part(cube, charcoal, x,1.296,.07, .006,.018,.004)
  part(cube, led('plug', 0x63ffb9), 5.63,1.33,.07, .035,.006,.004)
  part(drum, led('purifier', 0x46edbf), 3.17,.799,.31, .224,.012,.224)
  part(drum, charcoal, 3.17,.807,.31, .192,.008,.192)
  part(cube, led('ac', 0x50d7ff), .461,2.206,.98, .008,.022,.78)
  part(cube, led('heater', 0xff864a), 5.621,2.348,2, .009,.035,.28)

  // The mesh contains a door frame only. Hinge the leaf on the bathroom side.
  const hinge = new T.Group()
  hinge.name = 'DoorLeafPivot'
  hinge.position.set(7.24,0,1.207)
  layer.add(hinge)
  const oak = new T.MeshStandardMaterial({color:0xb9906d})
  part(cube, oak, 0,1.033,-.397, .045,2.026,.79,hinge).userData.action = 'door'
  part(cube, charcoal, -.04,1.03,-.703, .045,.21,.048,hinge)
  part(cube, charcoal, -.075,1.06,-.655, .032,.027,.15,hinge)
  part(cube, charcoal, .04,1.075,-.703, .04,.32,.074,hinge)
  part(cube, charcoal, .082,1.06,-.64, .05,.035,.185,hinge)
  part(cube, led('door',0xffae51,0x59dabb), .062,1.19,-.703,.006,.012,.044,hinge)
  const sensor = new T.Group()
  sensor.name = 'DoorSensor'
  sensor.position.set(-.043,1.85,-.766)
  hinge.add(sensor)
  part(cube, white, 0,0,0, .042,.106,.036,sensor)
  part(cube, led('door', 0xffae51, 0x59dabb), -.027,0,0, .007,.064,.021,sensor).name = 'DoorSensorLed'
  for (const obj of hinge.children) obj.userData.action = 'door'
  const doorSensorLocal = sensor.position.clone()
  hinge.updateMatrixWorld(true)
  anchors.door.copy(doorSensorLocal).applyMatrix4(hinge.matrixWorld)
  part(cube,white,4.46,1.24,1.268,.175,.115,.022)
  for (const [id,x] of [['main',4.50],['hall',4.42]]) {
    part(cube,charcoal,x,1.24,1.25,.076,.1,.018).userData.action = id
    part(cube,led(id,0x51ebbf),x,1.207,1.24,.035,.005,.003).userData.action = id
  }

  // Pleated fabric retracts to both jambs without intersecting the AC above.
  part(cube, charcoal, .058,2.114,.934, .045,.027,1.634)
  const fabric = new T.MeshStandardMaterial({color:0x89abae, side:T.DoubleSide})
  const cloth = new T.PlaneGeometry(.809,1.206,32,1)
  const pos = cloth.attributes.position
  for (let i=0; i<pos.count; i++) pos.setZ(i, .027*Math.cos((i%33)*Math.PI/2))
  cloth.computeVertexNormals()
  const curtains = [-1,1].map(side => {
    const mesh = new T.Mesh(cloth, fabric)
    mesh.rotation.y = Math.PI/2
    mesh.userData.action = 'curtain'
    layer.add(mesh)
    return {mesh, side}
  })

  // Move a short visible section along each fixed path without rebuilding geometry.
  const streams = []
  function stream(id,points,phase,color) {
    const curve = new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
    const geometry = new T.TubeGeometry(curve,80,id==='ac' ? .016 : .011,6,false)
    const material = new T.MeshBasicMaterial({color,transparent:true,depthWrite:false})
    const mesh = new T.Mesh(geometry,material)
    mesh.raycast = ()=>{}
    layer.add(mesh)
    streams.push({mesh,id,phase})
  }
  for (let i=-2;i<=2;i++) {
    stream('ac',[[.46,2.19,.98+i*.15],[.91,2.07,.98+i*.19],
      [1.53,1.75,1.03+i*.24],[2.32,1.58,1.1+i*.31]],(i+2)*.37,0x48d6ff)
  }
  for (let i=-1;i<=1;i++) {
    stream('purifier',[[3.17+i*.063,.81,.31],[3.14+i*.088,1.09,.34],
      [3.21+i*.11,1.35,.36],[3.18+i*.14,1.61,.42]],(i+1)/3,0x50e9ba)
  }
  const vane = part(cube,white,.466,2.172,.98,.085,.012,.77)
  vane.userData.action = 'ac'
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const duration = {curtain:1650,main:900,hall:740,desk:620,door:540,ac:660,purifier:500}
  const values = {}
  const transitions = new Map()
  let state, frame, last = 0, lastShadow = 0, shadowStart = false
  function paint(now) {
    const forceShadow = shadowStart
    shadowStart = false
    let shadows = forceShadow, shadowEnd = false
    for (const [id,{from,to,start,ms}] of transitions) {
      const t = reduced.matches ? 1 : T.MathUtils.smoothstep(now-start,0,ms)
      const before = values[id]
      values[id] = T.MathUtils.lerp(from,to,t)
      if ((id==='door' || id==='curtain') && values[id] !== before) shadows = true
      if ((id==='door' || id==='curtain') && t===1) shadowEnd = true
      if (t===1) transitions.delete(id)
    }
    for (const [light, original] of daylight) {
      light.intensity = original * (.32+.26*values.curtain)
    }
    for (const {id, light, power} of lamps) light.intensity = values[id]*power*(state.walking ? .42 : 1)
    for (const {id, material, color, off} of indicators) material.color.lerpColors(off,color,values[id] ?? Number(state[id]))
    hinge.rotation.y = values.door*1.48
    hinge.updateMatrixWorld()
    anchors.door.copy(doorSensorLocal).applyMatrix4(hinge.matrixWorld)
    for (const {mesh, side} of curtains) {
      mesh.scale.x = 1-.84*values.curtain
      mesh.position.set(.058,1.5,.934 + side*(.809 - .4045*mesh.scale.x))
    }
    vane.rotation.z = -1.48+values.ac*(1.12+(reduced.matches?0:.14*Math.sin(now*.0018)))
    for (const {mesh,id,phase} of streams) {
      mesh.visible = values[id]>0
      if (!mesh.visible) continue
      const t = reduced.matches ? .45 : (now/(id==='ac'?1750:1450)+phase)%1
      const head = Math.floor(106*t)
      const tail = Math.max(0,head-26)
      mesh.geometry.setDrawRange(tail*36,(Math.min(80,head)-tail)*36)
      mesh.material.opacity = values[id]*.83*Math.sin(Math.PI*t)
    }
    const renderShadows = shadows &&
      (forceShadow || shadowEnd || !lastShadow || now-lastShadow >= 150)
    if (renderShadows) lastShadow = now
    redraw(renderShadows)
  }
  function tick(now) {
    frame = null
    if (!state || occluded() || !document.body.classList.contains('room')) return
    if (transitions.size || now-last>=40) {
      last = now
      paint(now)
    }
    if (transitions.size || (!reduced.matches && (state.ac || state.purifier))) frame = requestAnimationFrame(tick)
  }
  function update(next) {
    cancelAnimationFrame(frame)
    const wasVisible = layer.visible
    const visible = !!next
    layer.visible = visible
    if (!next) {
      transitions.clear()
      state = null
      lastShadow = 0
      shadowStart = false
      for (const [light,original] of daylight) light.intensity = original
      if (wasVisible) redraw(true)
      return
    }
    const now = performance.now()
    let shadows = wasVisible !== visible
    for (const [id,ms] of Object.entries(duration)) {
      const to = Number(next[id])
      if (!state) {
        if ((id==='door' || id==='curtain') && values[id] !== to) shadows = true
        values[id] = to
      }
      else if (next[id]!==state[id]) {
        transitions.set(id,{from:values[id],to,start:now,ms})
        if (id==='door' || id==='curtain') shadowStart = true
      }
    }
    state = next
    last = now-50
    if (shadows) {
      lastShadow = now
      redraw(true)
    }
    tick(now)
  }
  const resume = ()=>{
    if (!state || occluded()) return
    if (transitions.size || (!reduced.matches && (state.ac || state.purifier))) update(state)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange',resume)
    document.addEventListener('openzgca-visibility',resume)
  }
  reduced.addEventListener('change',resume)
  return {update, anchors, get doorProgress(){ return values.door }}
}
