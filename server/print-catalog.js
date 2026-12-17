// Shared by the viewer, public host and release packager. No directory listings.
export const printCatalog = {
  'zone-c': 'C 区 · 建筑沙盘',
  'zone-d': 'D 区 · 建筑沙盘',
  'c3-dorm': 'C3 宿舍 · 脱敏剖面',
  ...Object.fromEntries(['c1','c2','c3','c5','c7','c8','c9','d1','d2','d3','d4','d5','d6','d7','d8','d9']
    .map(id => [id, `${id.toUpperCase()} · 建筑外景`])),
  mall: '海淀大悦城 · 建筑外景',
}

export const printFiles = Object.keys(printCatalog).map(id => `print/${id}.stl`)
