"""Bake approved parcel vectors with live street profiles (Shapely >=2.1)."""
import json, subprocess, sys
from pathlib import Path
import numpy as np
sys.path.insert(0,'.local/geo')
import shapely as sh

folder=Path('.local/registration')
mesh=json.loads((folder/'region-review/mesh.js').read_text().removeprefix('window.mesh='))
cal=json.loads((folder/'north-pixel-measurements.json').read_text())
inverse=np.linalg.inv(cal['transform_model_to_overview'])
def world(p):return np.array(p)@inverse[:2,:2].T+inverse[:2,2]
boundary=sh.Polygon(world(cal['red_boundary_overview_pixels']))
def roads(*args):
    return json.loads(subprocess.check_output(['node','tools/outdoor_surfaces.js','--audit','--levels',*args]))
def polygon(row):return sh.Polygon(np.reshape(row[:6],(3,2)))
by_level={}
source=roads('--raw')
voids=sh.union_all([sh.Polygon(p) for p in source['voids']]).buffer(.25)
for batch in source['roads'].values():
    for row in batch:by_level.setdefault(round(row[-1],5),[]).append(polygon(row))
# Fill the outside wedge at shared bends where two flat-ended runs meet.
ends={}
for run in source['avenues']:
    for p in (run['route'][0],run['route'][-1]):ends.setdefault(tuple(p),[]).append(run['width'])
for p,widths in ends.items():
    if len(widths)>1:by_level[.09].append(sh.Point(p).buffer(min(widths)/2))
layers=[]
def bake(name,color,y,g):
    faces=sh.get_parts(sh.constrained_delaunay_triangles(g))
    coords=sh.get_coordinates(faces).reshape(-1,4,2)[:,:3]
    ccw=sh.is_ccw(sh.get_exterior_ring(faces))
    coords[ccw]=coords[ccw,::-1]
    layers.append([name,color,y,coords.round(5).ravel().tolist()])
covered=sh.Polygon()
for y,group in sorted(by_level.items(),reverse=True):
    shape=sh.set_precision(sh.union_all(group)&boundary,.0001)
    bake('road','a6a6aa' if y<.1 else '909698',y,shape-covered)
    covered=covered|shape
water=sh.union_all([sh.Polygon(p) for p in source['waters']]+[sh.LineString(source['canalAxis']).buffer(8.5)])&boundary
bake('water','629eae',-.02,water-covered)
# The eastern bank was previously part of the estimated water mask, so
# it has no underlying land classification in the original review mesh.
old_water=next(layer for layer in mesh if layer['name']=='water-estimate')
bank=sh.union_all(sh.polygons(world(old_water['triangles'])),grid_size=.01)-water-covered
bake('bank','b4c396',-.04,bank)
palette={'vegetation':('vegetation','87a86e'),'bright-surface':('hard','cccac1'),
         'warm-ground-candidate':('soil','c7b494')}
for layer in mesh:
    if layer['name'] not in palette:continue
    g=sh.union_all(sh.polygons(world(layer['triangles'])),grid_size=.01)
    bake(*palette[layer['name']],-.035,g.simplify(.2)-covered-voids-water)
Path('src/maps/zgca/model/src/registered-ground.json').write_text(json.dumps(layers,separators=(',',':')))
actual=[polygon(r) for rows in roads()['roads'].values() for r in rows]
surface=sh.union_all(actual)
overlap=sum(p.area for p in actual)-surface.area
print('triangles',len(actual),'overlap m2',overlap,'missing/excess m2',surface.symmetric_difference(covered).area)
assert overlap<.01 and surface.symmetric_difference(covered).area<.5
# Only the boundary-to-boundary shore road is separate from the campus network.
assert len(sh.get_parts(surface.buffer(.001)))==2
for avenue in source['avenues']:
    assert sh.LineString(avenue['route']).is_simple
