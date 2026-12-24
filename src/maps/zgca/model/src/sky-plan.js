import { c8Point } from './c8-plan.js'
import { registered } from './registration.js'
import { joyPoint } from './joyPlan.js'
import { courtLevels } from './court-levels.js'

export const deck = courtLevels[2]
export function grid(u,v) {
  const a=(u-1246.64)*.45685,b=(v-20.55)*.45685
  return [.24*a-.971*b,.971*a+.24*b]
}
export const westWalk = [[918,331],[893,345],[813,425],[790,446],[770,461],[752,469],
  [695,487],[663,499],[645,507],[636,518],[633,534],[631,627],[630,715],[629,737],
  [631,753],[636,772],[647,793],[710,900]].map(p=>grid(...p))
export const hallWalk=[westWalk[3],grid(811,462),grid(819,477)]
const southGate=[-94.8,-101.5], c2=[62.6,-79.6], stairJoin=[67.99403,-67.997015]
const c5=[88.5,-23.4],fork=[117.1,33.9]
export const spine=[westWalk[0],[-146.2,-94.4],[-137.2,-88.85],[-130.6,-87.92],[-120.5,-90.13],
  southGate,[-77.5,-103.55],[-26.1,-110],[23.5,-115.4],[36.6,-117.3],[42,-116.1],[46.42,-111.5],
  c2,stairJoin,[76.5,-49.7],c5,fork,[147.5,44.9],[157.7,48.7],[167.9,56.62],joyPoint(0,0)]
export const mallSpans=[[[0,0],[29,0],[47,-14],[54,-15.5],[66,-13.6],[89.8,-13.6]],
  [[6,0],[48.8,-35],[48.8,-53.5]],[[26,-53.5],[73,-53.5],[99,-54.46]]]
  .map((line,i)=>({points:line.map(p=>joyPoint(...p)),width:i===2?4.14:7.5}))

// Estimated access axes, terminating at the exterior, not surveyed indoor routes.
export const c5Door=registered('c5',[73.04391,-21.37281])
export const c5Angle=-Math.PI/2-Math.atan2(3.96,25.48)
export const cLinks=[
  {id:'c5',points:[c5,c5Door],w:6.45},
  {id:'c7',points:[[7.9,-113.7],[8.35,-106.04]],w:4.6},
  {id:'c8',points:[[-57.7,-106.04],c8Point(-.95,-15.2845)],w:4.6},
]
export const cBranches=[
  {points:[southGate,[-93.5,-77],[-93.5,-69.5],[-94.5,-65.3],[-98.4,-64.37]],w:5.2,foot:[-120.4,-69.17]},
  {points:[c2,[74.2,-81.8],[82,-78.1]],w:5.64,foot:[102.28,-68.48]},
  {points:[stairJoin,[51,-59.5]],w:13.2,foot:[30,-49]},
  {points:[fork,[76.9,23.614]],w:12,foot:[53.2,17.55],head:[76.565,14.754]},...cLinks,
]
export const dLinks=[
  {id:'d2',points:[[-205,-134.76],[-209.5,-128.8]]},
  {id:'d3',points:[[-313,-211.88],[-311.30875,-204.83542]]},
  {id:'d4',points:[[-363,-200.38],[-360.98795,-192.18123]]},
  {id:'d9',points:[[-430,-160.18],[-421.98746,-153.45127]]},
  {id:'d5',points:[[-343,-205],[-341,-190],[-334,-157],[-330.95804,-141.15151]],end:8.6},
].map(link=>({...link,points:[...link.points.slice(0,-1),registered(link.id,link.points.at(-1))],w:4.2}))
export const stops=[{id:'mall',points:mallSpans[0].points},...cLinks,...dLinks].map(({id,points,end})=>({
  id:'sky-'+id, name:(id==='mall'?'大悦城 2F':id.toUpperCase()+' 3F')+' · 天桥'+(end||id.startsWith('d')||['c7','c8'].includes(id)?'（估）':''),
  center:points.at(-1),elevation:end??deck,
}))
export const routes=[{points:spine,width:7.5},{points:westWalk,width:7.5},{points:hallWalk,width:5.2},
  ...cBranches.concat(dLinks).map(({points,w})=>({points,width:w})),...mallSpans]
