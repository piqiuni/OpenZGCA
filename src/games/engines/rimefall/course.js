// ZGCA Campus blizzard freeride & slalom routes in Rimefall world coordinates (x, y, -d),
// where d = -z_world runs north from C5/C9 5-story rooftop snowdrift (x=54, d=0) across
// Skywalk / C5 Plaza / C8 Flank / West Football Field to the north finish corral (x=-44, d=320).
function route(id, name, zh, colour, points) {
  const features = points.map(([fname, fzh, kind, x, d, width, drop = 0], i) => ({
    id: `${id}-${i}`, route: id, index: i, name: fname, zh: fzh, kind, x, d, width, drop,
  }))
  return lineThrough(id, name, zh, colour, features)
}

export function lineThrough(id, name, zh, colour, features) {
  const knots = [{ x: 54, d: 0 }, ...features, { x: -44, d: 300 }, { x: -44, d: 320 }]
  for (let i = 0; i < knots.length; i++) {
    const k = knots[i], l = knots[i - 1], r = knots[i + 1]
    const a = l ? (k.x - l.x) / (k.d - l.d) : 0
    const b = r ? (r.x - k.x) / (r.d - k.d) : 0
    k.slope = i === 0 ? b * 0.75 : !r || a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  return { id, name, zh, colour, features, knots }
}

export const lines = [
  route(0, 'C5 Blizzard Main', '五楼暴雪主道', '#5eead4', [
    ['Roof Drop', '五楼檐口台', 'lip', 42, 48, 26, 2.2],
    ['Skywalk Flight', '空中连廊飞跃', 'lip', 18, 106, 28, 3.1],
    ['Plaza Powder Bowl', '下沉广场粉雪碗', 'bowl', -4, 158, 34, 0],
    ['C8 Side Kicker', 'C8 侧翼大跳台', 'pillow', -26, 206, 26, 3.0],
    ['Football Field Runout', '足球场极速雪原', 'lip', -40, 262, 30, 1.8],
  ]),
  route(1, 'Slalom Express', '红蓝旗门竞速线', '#60a5fa', [
    ['East Carve', '东侧急弯', 'lip', 48, 52, 24, 1.4],
    ['Bridge Sweeper', '连廊大弯', 'spine', 26, 112, 24, 0],
    ['Center Chute', '中庭速降道', 'bowl', 4, 166, 28, 0],
    ['West Arc', '西翼切弯', 'pillow', -22, 222, 26, 1.6],
    ['Finish Sprint', '终点冲刺', 'lip', -42, 272, 28, 1.0],
  ]),
  route(2, 'Freestyle Park', '腾空特技公园', '#fb923c', [
    ['Eave Launch', '屋檐起跳台', 'cliff', 36, 56, 24, 3.6],
    ['Skywalk Gap', '连廊超级跳台', 'cliff', 12, 118, 26, 4.4],
    ['C8 Quarter', 'C8 侧壁跳枕', 'pillow', -16, 174, 24, 3.4],
    ['Stadium Big Air', '球场巨型跳台', 'cliff', -34, 228, 26, 4.0],
    ['Final Hit', '终场飞跃', 'lip', -44, 276, 26, 2.2],
  ]),
]

export const features = lines.flatMap(l => l.features)

export function lineX(line, d) {
  if (typeof line === 'number') line = lines[line]
  const k = line.knots
  if (d <= 0) return k[0].x
  if (d >= k[k.length - 1].d) return k[k.length - 1].x
  let i = 1
  while (i < k.length - 1 && k[i].d < d) i++
  const a = k[i - 1], b = k[i], h = Math.max(1e-4, b.d - a.d), u = (d - a.d) / h
  return a.x + (b.x - a.x) * u * u * (3 - 2 * u) + u * (1 - u) * h * (a.slope * (1 - u) - b.slope * u)
}

export function lineHeading(line, d) {
  return Math.atan((lineX(line, d + 1) - lineX(line, d - 1)) * 0.5)
}
