import {registered} from './registration.js'
// Overview pixel coordinates from the local registration, not geodetic measurements.
const a=.142222157769694,b=.6191187223264325,k=a*a+b*b
export const northAzimuth=Math.atan2(-b,a)
// Verified SIFT similarity transforms for Tiandiwang 2610 imagery:
// 07 (1200x1200 overview clean) & 08 (1527x1149 campus detail).
export const MAP_EAST_ANGLE=Math.atan2(3.0280517614981424,0.6953506009358892)
export function tdCleanPoint([u,v]){
  return [
    +(0.6953506009358892*u-3.0280517614981424*v+1229.9791689313952).toFixed(3),
    +(3.0280517614981424*u+0.6953506009358892*v-1765.4189949944493).toFixed(3),
  ]
}
export function tdCleanUv([x,z]){
  const px=0.07203757388769808*x+0.31370290355844316*z+465.2123494647625
  const py=-0.31370290355844316*x+0.07203757388769808*z+513.0245379048379
  return [px/1200,1-py/1200]
}
export function tdDetailPoint([u,v]){
  return [
    +(0.23378964832564064*u-1.0140816420740257*v+518.0060540550818).toFixed(3),
    +(1.014081642074026*u+0.23378964832564064*v-474.37605862954064).toFixed(3),
  ]
}
export const worldBoundary=[[0,0],[1200,0],[1200,1200],[0,1200]].map(tdCleanPoint)
export const detailBoundary=[[0,0],[1527,0],[1527,1149],[0,1149]].map(tdDetailPoint)
// Inverse similarity fit for the annotated 2000 x 1069 campus view.
export function sketchPoint([u,v]){
  const x=u-799,z=v-513,c=.793,s=.132
  return [(x*c+z*s)/(c*c+s*s),(z*c-x*s)/(c*c+s*s)].map(n=>+n.toFixed(3))
}
export const canalAxis=[[97,96],[176,116],[220,123],[286,143],[348,159],[479,182],[578,210],[665,232],[714,250],[793,282],[883,315],[1004,351],[1092,383],[1177,405],[1212,415],[1247,418],[1247,386],[1254,372],[1288,350],[1339,315],[1363,289],[1375,280],[1406,272]].map(sketchPoint)
export const shoreRoad=[[1917,232],[1909,250],[1882,287],[1868,329],[1859,390],[1852,435],[1842,481],[1841,540],[1852,594],[1870,638],[1887,670],[1914,707],[1949,749]]
function water(id,name,pixels,center){
  return {id,name,polygon:pixels.map(sketchPoint),center:sketchPoint(center),color:'629eae',height:0,kind:'area',water:true}
}
export function campusPoint([u,v]) {
  const x=u-408.55001797893806,y=v-908.4326094906137
  return [(a*x-b*y)/k,(b*x+a*y)/k].map(n=>+n.toFixed(3))
}
export const boundary=[[186,12],[320,8],[480,10],[650,12],[749,36],[797,77],[800,150],[790,256],[808,280],[801,480],[807,635],[795,825],[810,1018],[800,1178],[814,1320],[785,1389],[665,1431],[510,1474],[340,1505],[165,1515],[13,1504],[2,1464],[20,1372],[70,1250],[118,1138],[161,1022],[186,900],[191,740],[190,582],[190,430],[196,275],[186,120]].map(campusPoint)
function feature(id,name,pixels,color,height=0,anchor) {
  const polygon=pixels.map(p=>registered(id,campusPoint(p)))
  const center=anchor?campusPoint(anchor):[0,1].map(k=>polygon.reduce((s,p)=>s+p[k],0)/polygon.length)
  return {id,name,polygon,center,color,height,kind:height?'building':'area'}
}
function tdFeature(id,name,pixels,color,height=0,anchor) {
  const polygon=pixels.map(tdCleanPoint)
  const center=anchor?tdCleanPoint(anchor):[0,1].map(k=>polygon.reduce((s,p)=>s+p[k],0)/polygon.length)
  return {id,name,polygon,center,color,height,kind:height?'building':'area'}
}
export const regionFeatures=[
  water('north-river','北侧河道',[[1914,164],...shoreRoad,[1927,875],[1916,830],[1838,758],[1772,684],[1727,579],[1718,494],[1746,384],[1791,277],[1837,185]],[1780,490]),
  water('north-wood','北侧湿地水面',[[1247,418],[1247,386],[1254,372],[1288,350],[1339,315],[1363,289],[1375,280],[1406,272],[1410,296],[1426,341],[1463,404],[1494,463],[1518,516],[1531,581],[1545,657],[1551,717],[1554,765],[1560,779],[1551,794],[1533,795],[1493,740],[1466,691],[1408,585],[1367,543],[1320,483],[1273,425]],[1420,460]),
  feature('expressway','快速路走廊',[[191,558],[280,555],[405,550],[510,545],[630,541],[700,537],[744,531],[803,516],[803,536],[744,551],[700,557],[630,561],[510,565],[405,570],[280,575],[191,578]],'97aa83'),
  tdFeature('palace-north','故宫北院（待核验）',[[459,191],[495,191],[503,189],[511,191],[546,191],[546,212],[459,212]],'cfa04a',24,[502.5,201.5]),
  tdFeature('north-a','北院西侧 A',[[380,174],[395,174],[395,195],[405,196],[405,217],[394,217],[394,209],[380,209]],'e8e5de',15,[388,193]),
  tdFeature('north-b','北院西侧 B',[[401,179],[412,169],[431,174],[443,179],[442,188],[424,195],[410,198],[401,189]],'54585c',10,[420,183]),
  tdFeature('north-c','北院西侧 C',[[376,227],[395,227],[395,247],[376,247]],'eceae4',12,[385.5,237]),
  tdFeature('north-east','北院东侧建筑',[[602,171],[647,171],[647,208],[602,208]],'dfe3e6',11,[624.5,189.5]),
  feature('tennis','网球场（估）',[[140,1281],[150,1289],[132,1312],[122,1305]],'509f91'),
  feature('badminton','羽毛球场（估）',[[150,1289],[158,1296],[140,1319],[132,1312]],'5bab97'),
  ...[
    [[626,1359],[676,1340],[680,1350],[630,1369]],[[616,1336],[664,1313],[674,1335],[625,1355]],
    [[639,1284],[650,1282],[655,1307],[644,1309]],[[685,1264],[705,1257],[708,1266],[688,1273]],
    [[630,1245],[670,1236],[677,1257],[636,1268]],[[673,1231],[709,1218],[717,1241],[680,1253]],
    [[746,1189],[760,1179],[780,1206],[765,1216]],[[550,1321],[598,1293],[613,1320],[566,1347]],
    [[501,1375],[559,1348],[581,1397],[524,1424]],[[431,1401],[480,1390],[489,1428],[439,1440]],
    [[687,1211],[712,1200],[769,1327],[744,1338]],[[734,1219],[754,1210],[800,1314],[780,1323]],
  ].map((p,i)=>feature(`se-${i+1}`,`东南建筑 ${i+1}`,p,i<6?'b97661':i===6?'7694ae':'c4c4bb',i<6?10:15)),
]
