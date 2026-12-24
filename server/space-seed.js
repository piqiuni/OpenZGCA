import { c8Plan, c8Center } from '../src/maps/zgca/model/src/c8-plan.js'
import { c5RoofOutline } from '../src/maps/zgca/model/src/c5-plan.js'
import { regionFeatures } from '../src/maps/zgca/model/src/region-plan.js'
import { stops } from '../src/maps/zgca/model/src/sky-plan.js'
import { registerSpace } from '../src/maps/zgca/model/src/registration.js'
// Snapshot of src/maps/zgca/model, in campus [x,z] metres, not geographic coordinates.
// All outlines and labels are pending verification. Reference = model geometry;
// template = repeated or inferred layout. Neither is an as-built survey.
const round = value => Math.round(value * 1e5) / 1e5
const point = (x, z) => [round(x), round(z)]

function frame(x, z, angle) {
  const c = Math.cos(angle), s = Math.sin(angle)
  return ([u, v]) => point(x + u*c - v*s, z + u*s + v*c)
}

function rectangle(w, d) {
  return [[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]]
}

function zone(id, name) {
  return { id, parentId:null, name, kind:'zone', source:'reference', indoor:false }
}

function building(parentId, id, name, center, polygon) {
  return { id, parentId, name, kind:'building', source:'reference', indoor:false,
    center, ...(polygon && { polygon }) }
}

function area(parentId, id, name, center, polygon, elevation = 0) {
  return { id, parentId, name, kind:'area', source:'reference', indoor:false,
    center, ...(polygon && { polygon }), elevation }
}

// north.js, courtWings.js and buildings.js. Use interior label points for
// concave outlines; averaging their corners can put the label in a courtyard.
const cZone = 'zone-c', dZone = 'zone-d', nearby = 'zone-nearby'
// The Blender sample is a reusable footprint, not a surveyed C3 room.
export const dormTemplate = {
  id:'c3-dorm-v1', buildingId:'c3', name:'C3 宿舍模板', preview:'/dorm/render.webp',
  length:7.68, width:3.06, height:2.74,
}
const c2Outline = [
  [130.8,-142.3],[189,-133.4],[182.4,-90.3],[152.9,-95.5],[154.3,-104],
  [166.6,-102.2],[167.9,-119.3],[145,-122.7],[141,-98.5],[97.6,-81.1],
  [80.9,-124.1],[106,-133.1],[109.5,-123.4],[100.6,-119.5],[106.8,-104.1],[125.4,-111.6],
]
const c5 = frame(12, 0, -.128), c9 = frame(-12, 0, .128)
const tea = frame(76.9, 23.614, Math.atan2(10.286, 40.2))
const cSpaces = [
  zone(cZone, 'C 区'),
  building(cZone, 'c1', 'C1', [217,-86], [
    [211.7,-129.8],[256.7,-123.1],[252.1,-96.3],[242.1,-97.6],[243.6,-107.6],
    [227.8,-109.6],[224.3,-90.6],[248.6,-70.2],[212,-25.2],[176.7,-52.7],
    [193.8,-73.9],[202,-67.2],[195.2,-58.7],[207.3,-48.9],[222.6,-68],[205,-82],
  ]),
  building(cZone, 'c2', 'C2 学生公寓', [135,-114], c2Outline),
  building(cZone, 'c3', 'C3', [148,-21], [
    [142.4,-72.4],[160.9,-28.8],[144.9,-9],[162.6,6.4],[172.9,-6.1],
    [163.9,-13.8],[170.7,-21.8],[192.3,-3.6],[163.6,32.5],[116.3,-7.4],
    [135.8,-31.5],[128.9,-48.2],[115.8,-43],[119.8,-33.4],[110.4,-29.7],[100.8,-56.8],
  ]),
  // tea.js models the storefront, not a complete C4 building perimeter.
  building(cZone, 'tea', 'C4 桥下茶舍', tea([4,-10])),
  // C-zone roof trace preserves the visible north-west inset.
  building(cZone, 'c5', 'C5', c5([30,-17]), c5RoofOutline.map(c5)),
  building(cZone, 'c7', 'C7', [8,-94], [
    [-15.5,-104.7],[32.5,-107.4],[51.6,-73.7],[25.6,-61.3],[14.9,-80.4],[-9.9,-76],
  ]),
  building(cZone, 'c8', 'C8', c8Center, c8Plan),
  building(cZone, 'c9', 'C9', c9([-30,-17]), [
    [-60,-34],[0,-34],[0,0],[-69.46,0],[-69.46,-24.4],[-60,-24.4],
  ].map(c9)),
  // site.js, courtPlan.js, westField.js and lowerNorth.js.
  area(cZone, 'gate', '学院入口', [0,-2.86]),
  area(cZone, 'plaza', 'C5 下沉广场', [-9,-57], [[-54,-84],[36,-84],[36,-30],[-54,-30]], -5.24),
  area(cZone, 'court', '西侧足球场', [-57.5,-165.61], rectangle(34.8,23.7).map(frame(-57.5,-165.61,-.14))),
  area(cZone, 'gardens', '公寓阶梯花园', [166,-75], [
    [180.6,-88.3],[187.13,-68.7],[175.3,-54.1],[157.5,-51.6],
    [150.11,-54.23],[142.4,-72.4],[150.73,-83.64],[150.86,-90.02],
  ], -4.65),
]

// dzone.js uses the unnormalised survey basis for grid points, but the
// rotation of the pavilions is a unit rotation about each transformed centre.
const dAngle = Math.atan2(.971,.24)
function dPoint([u,v]) {
  const a = (u - 1246.64) * .45685, b = (v - 20.55) * .45685
  return [.24*a - .971*b, .971*a + .24*b]
}
const gridPoint = pair => point(...dPoint(pair))
function pavilion(id, u, v, angle, width, depth) {
  const toWorld = frame(...dPoint([u,v]), dAngle + angle)
  return building(dZone, id, id.toUpperCase(), toWorld([0,0]), rectangle(width,depth).map(toWorld))
}
const d5 = frame(...dPoint([871,631]), dAngle - .471)
const dSpaces = [
  zone(dZone, 'D 区'),
  pavilion('d1', 1056,448,Math.PI/2,55.5,34),
  building(dZone, 'd2', 'D2', gridPoint([883,418]), [
    [816,444],[911,351],[950,391],[897,452],[914,491],[854,520],
  ].map(gridPoint)),
  building(dZone, 'd3', 'D3', gridPoint([686,584]), [
    [648,535],[724,507],[752,556],[724,572],[724,633],[648,633],
  ].map(gridPoint)),
  pavilion('d4', 686,713,0,34,46.5),
  // The glass atrium projects 0.7 m past both wings on each end.
  building(dZone, 'd5', 'D5', d5([0,0]), [
    [-43.76,-29.8],[-10.7,-29.8],[-10.7,-30.5],[10.7,-30.5],[10.7,-29.8],[43.76,-29.8],
    [43.76,29.8],[10.7,29.8],[10.7,30.5],[-10.7,30.5],[-10.7,29.8],[-43.76,29.8],
  ].map(d5)),
  pavilion('d6', 1056,599,Math.PI/2,55.5,34),
  pavilion('d7', 1056,750,Math.PI/2,55.5,34),
  building(dZone, 'd8', 'D8', gridPoint([880,827]), [
    [838,765],[904,732],[932,792],[904,878],[850,862],[836,844],[843,798],
  ].map(gridPoint)),
  pavilion('d9', 755,864,-.47,34.2,60.5),
]

// surround.js samples each rounded pavilion corner as a quadratic curve.
function rounded(vertices, radius) {
  return vertices.flatMap(([x,z],i) => {
    function offset([u,v]) {
      const ratio = radius / Math.hypot(u-x,v-z)
      return [(u-x)*ratio,(v-z)*ratio]
    }
    const [a,b] = offset(vertices.at(i-1))
    const [c,d] = offset(vertices[(i+1) % vertices.length])
    return Array.from({length:9}, (_,j) => {
      const t = j/8, s = 1-t
      return [x + a*s*s + c*t*t, z + b*s*s + d*t*t]
    })
  })
}

// joyPlan.js uses the centre of the incoming bridge as its local origin.
const joy = frame(244.2,114.9,Math.atan2(114.9 - 56.62,244.2 - 167.9))
const westPavilion = frame(14.8,-26.62,-Math.atan(.8))
const joyOpening = [[44,-51.7],[83,-51.7],[85.6,-48],[85.6,-26]]
for (let i = 1; i <= 6; i++) {
  const angle = i*Math.PI/12
  joyOpening.push([80.6 + 5*Math.cos(angle),-26 + 5*Math.sin(angle)])
}
joyOpening.push([44,-21])
const nearbySpaces = [
  zone(nearby, '周边'),
  building(nearby, 'mall', '海淀大悦城', [366,114], [
    [309,3],[374,57],[453.5,51.4],[456.6,97.6],[459.2,137.1],[462.5,186.7],[379,190],
    [343,238],[293,200],[340.7,135.8],[359.1,132.2],[357.5,116.1],[337.4,113],[270.2,60],
  ]),
  building(nearby, 'mall-huawei', '大悦城华为门店', joy([55,6]), rounded([
    [35.4,3.42],[53.1,-11.7],[71.14,1.21],[70.18,20.25],[49.4,18.43],
  ],3.8).map(joy)),
  building(nearby, 'mall-west', '大悦城西侧附楼', joy([14.8,-26.62]),
    rounded(rectangle(23.04,20.24),4.91).map(westPavilion).map(joy)),
  area(nearby, 'shop', '商场下沉庭院', joy([64.8,-36.35]), joyOpening.map(joy), -5.28),
  area(nearby, 'mall-lawn', '微风草坪', [428.4,220]),
  zone('skyway','空中天桥'),
  ...stops.map(s=>({...area('skyway',s.id,s.name,s.center,null,s.elevation),source:'template'})),
  ...regionFeatures.map(({id,name,kind,center,polygon})=>({id,name,kind,center,polygon,parentId:nearby,source:'unknown',indoor:false})),
]

// c2/build.js + upper.js + rooms.js: corridor start/end in each wing's
// local frame, count, depth, then optional non-uniform bay widths.
const A = frame(130.8,-142.3,.15175), B = frame(80.9,-124.1,1.2)
const rows = [
  [B,7.76,-7.39,7.76,-22.17,5,6.38,[1,1,1,1,1.4]],
  [B,37.91,-7.39,7.76,-7.39,11,6.35],
  [B,9.96,-9.55,28.23,-9.55,6,6.17],
  [B,35.73,-17.22,35.73,-34.46,6,6.45],
  [B,37.91,-42.43,37.91,-7.39,12,6.71,[1.6,1,1,1,1,1,1,1,1,1,1,1.34]],
  [A,9.63,17.37,9.63,37.39,7,6.17],
  [A,7.45,31.33,7.45,7.56,8,6.63,[1,1,1,1,1,1,1,1.55]],
  [A,7.45,7.56,49,7.56,14,6.62,[1.42,1.54]],
  [A,41.76,9.72,17.21,9.72,8,6.38],
  [A,51.19,7.56,51.19,37.23,10,6.58,[1.54,1,1,1,1,1,1,1,1,1.35]],
  [A,49,35.07,49,17.24,6,6.46],
  [A,51.19,37.23,33.06,37.23,6,5.24,[1.3,1,1,1,1,1.25]],
]

function roomRow([wing,x,z,u,v,count,depth,weights = []]) {
  const length = Math.hypot(u-x,v-z), dx = (u-x)/length, dz = (v-z)/length
  const widths = Array.from({length:count}, (_,i) => weights[i] ?? 1)
  const pitch = length / widths.reduce((a,b) => a+b)
  const at = (s,t) => wing([x + dx*s - dz*t, z + dz*s + dx*t])
  let edge = 0
  return widths.map(weight => {
    const start = edge
    edge += pitch * weight
    return { center:at((start+edge)/2,-depth/2),
      polygon:[at(start,-depth),at(edge,-depth),at(edge,0),at(start,0)] }
  })
}

function floorSpaces(level) {
  const id = `c2-f${level}`
  const elevation = level === 1 ? .082 : round(4.6 + (level-2)*3.66)
  const common = { source:'template', indoor:true, level, elevation }
  // Floor outline = exterior shell only, not a claim about walkable area.
  const floor = { id, parentId:'c2', name:`${level} 层`, kind:'floor', ...common,
    polygon:c2Outline.map(p => [...p]), center:A([8.55,15.91]) }
  if (level === 1) return [floor]
  return [floor, ...rows.flatMap(roomRow).map((geometry,i) => {
    // Ordinals follow model generation order, not actual door numbers.
    const key = String(i+1).padStart(3,'0')
    return { id:`${id}-r${key}`, parentId:id, name:`匿名单元 ${key}`, kind:'room', ...common, ...geometry }
  })]
}

export const storeys = { c1:6, c2:6, c3:6, c5:4, c7:4, c8:4, c9:4 }
// Only the exterior footprint and the number of storeys are known.
export const floorShells = cSpaces.flatMap(building =>
  Array.from({length:storeys[building.id] || 0}, (_,i) => ({
    id:`${building.id}-f${i+1}`, parentId:building.id, kind:'floor', name:`${i+1} 层`,
    level:i+1, indoor:true, source:'unknown', shell:true, center:building.center,
    polygon:building.polygon,
  }))).map(registerSpace)

export const seedSpaces = [
  ...cSpaces.map(registerSpace), ...dSpaces.map(registerSpace), ...nearbySpaces.map(s=>s.id==='mall-west'?registerSpace(s):s),
  ...floorShells.filter(s => s.parentId !== 'c2'),
  ...[1,2,3,4,5,6].flatMap(floorSpaces).map(registerSpace),
]
