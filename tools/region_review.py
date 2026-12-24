"""Build a private, image-space candidate. Run from project root; requires Shapely >=2.1."""
import json, sys, subprocess
from pathlib import Path
import numpy as np
import cv2 as cv
from build_outline_review import spaces, read_image, align_d_to_c, affine3
sys.path.insert(0, '.local/geo')
import shapely as sh
from shapely.affinity import translate

out = Path('.local/registration/region-review')
out.mkdir(exist_ok=True, parents=True)
cal = json.loads((out.parent/'north-pixel-measurements.json').read_text())
M = np.array(cal['transform_model_to_overview'])
scale = np.linalg.norm(M[0,:2])
boundary = sh.Polygon(cal['red_boundary_overview_pixels'])
src = Path.home()/'.paseo/paseo-attachments'
images = [read_image(next(src.glob(prefix+'*.png'))) for prefix in ['5f18c14a','2e99a439','a436f531','0edeff2a']]
cv.setRNGSeed(42)
transforms = [np.eye(3)]
stats = {}
for name, im in zip(['mall','C','D'],images[1:]):
    mat, stats[name] = align_d_to_c(im,images[0])
    transforms.append(affine3(mat))
    stats[name]['to_overview'] = mat.tolist()
raw = subprocess.check_output(['node','tools/outdoor_surfaces.js','--audit'])
(out/'original.json').write_bytes(raw)
old = json.loads(raw)
def project(x, m=M):
    return np.asarray(x) @ m[:2,:2].T + m[:2,2]
def footprint(x):
    return sh.Polygon(project(x)).buffer(0)
def parts(g):
    if g.is_empty: return
    if g.geom_type=='Polygon': yield g
    elif hasattr(g,'geoms'):
        for sub in g.geoms: yield from parts(sub)
def area(g): return round(g.area/scale**2,2)
def paint(img,g,color,line=0,zoom=2):
    for poly in parts(g):
        loops = [np.rint(np.array(r.coords)*zoom).astype('int32') for r in [poly.exterior,*poly.interiors]]
        if line: cv.polylines(img,loops,True,color,line,cv.LINE_AA)
        else: cv.fillPoly(img,loops,color)
def save(name, im): cv.imencode('.png',im)[1].tofile(out/(name+'.png'))
blue,green,red,yellow = (255,170,40),(88,235,71),(60,43,255),(48,213,255)
base = cv.resize(images[0],None,fx=2,fy=2)
dim = (base*.55).astype('uint8')
before, conflicts, roofs, network = [dim.copy() for _ in range(4)]
tri = {k:[footprint(np.reshape(t,(3,2))) for t in rows] for k,rows in old['roads'].items()}
all_tri = sum(tri.values(),[])
old_road = sh.union_all(all_tri)&boundary
tree = sh.STRtree(all_tri)
double = sh.union_all([a & all_tri[j] for i,a in enumerate(all_tri) for j in tree.query(a) if j>i]) & boundary
paint(before,old_road,red,2)
paint(conflicts,double,red)
paint(network,old_road,red)

# Align rigid footprints only when multiple sides support the same shift.
edges = []
for im in images:
    grey = cv.GaussianBlur(cv.cvtColor(im,cv.COLOR_BGR2GRAY),(5,5),1)
    edges.append(cv.magnitude(*[cv.Sobel(grey,cv.CV_32F,*d) for d in [(1,0),(0,1)]]).clip(0,240))
def align(key,p):
    idx = 1 if key.startswith('mall') else 2 if key.startswith('c') else 3 if key.startswith('d') else 0
    e = edges[idx]
    m = np.linalg.inv(transforms[idx])
    pts = project(p.exterior.coords,m)
    r = 9 if idx else 4
    if np.any(pts<r+2) or np.any(pts>np.array(e.shape[::-1])-r-2): return p,{'status':'outside-detail'}
    offsets = np.arange(-r,r+1)
    scores=[]
    for a,b in zip(pts,pts[1:]):
        n = int(np.linalg.norm(a-b))
        if n<6: continue
        x,y = np.rint(np.linspace(a,b,n)[1:-1]).astype(int).T
        scores.append(e[y[:,None,None]+offsets[:,None],x[:,None,None]+offsets].mean(axis=0))
    if len(scores)<3:return p,{'status':'short-edges'}
    s = np.array(scores)
    total = s.mean(axis=0)
    y,x = np.unravel_index((total-1.3*np.hypot(offsets[:,None],offsets)).argmax(),total.shape)
    delta = transforms[idx][:2,:2] @ [x-r,y-r]
    accept = (key!='c8' and max(abs(x-r),abs(y-r))<r and total[y,x]>total[r,r]*1.23
              and (s[:,y,x]>s[:,r,r]+9).sum()>=max(3,len(scores)*.5))
    return (translate(p,*delta) if accept else p),dict(status='proposed' if accept else 'hold',image=idx+1,
        best_px=[int(x-r),int(y-r)],edge_before=round(float(total[r,r]),1),edge_best=round(float(total[y,x]),1),
        applied_xz_m=(np.linalg.solve(M[:2,:2],delta) if accept else np.zeros(2)).round(3).tolist())
plans = {s['id']:footprint(s['polygon']) for s in spaces()}
buildings = {s['id']:plans[s['id']] for s in spaces() if s['kind']=='building'}
for i,points in enumerate(old['footprints']):
    p = footprint(points)
    paint(before,p,red,2)
    if area(p)>300 and all((p & q).area < p.area*.25 for q in buildings.values()): buildings[f'local-{i}']=p
original = sh.union_all(list(buildings.values()))
report, models = {},{}
for key,p in buildings.items():
    q, rec = align(key,p)
    if q!=p and (q & sh.union_all([v for k,v in buildings.items() if k!=key])).area>1:
        q=p;rec.update(status='collision',applied_xz_m=[0,0])
    rec['overview'] = np.array(q.exterior.coords).round(3).tolist()
    report[key]=rec
    models[key]=q
    paint(roofs,p,red,3)
    paint(roofs,q,green if q!=p else yellow,2)
    paint(conflicts,p.symmetric_difference(q),yellow)
    buildings[key]=q
blocks = sh.union_all(list(models.values()))
paint(conflicts,original & old_road,(220,63,245))
for idx,name in enumerate(['mall','C','D'],1):
    detail = images[idx].copy()
    for key,rec in report.items():
        if rec.get('image')!=idx+1:continue
        for p,c,w in [(plans[key],red,3),(models[key],green if rec['status']=='proposed' else yellow,1)]:
            paint(detail,sh.Polygon(project(p.exterior.coords,np.linalg.inv(transforms[idx]))),c,w,1)
    save(name,detail)

# Replace the duplicated eastbound tail, not the local approach or the skywalk.
def strip(coords,width): return sh.LineString(coords).buffer(width/2,quad_segs=3)
road_parts = [t for key,l in tri.items() if key!='District streets' and 'expressway' not in key for t in l]
for i,item in enumerate(old['avenues']):
    line = project(item['route'])
    if i==0: line=np.vstack([line[line[:,1]>640],[368,641],[393,583],[404,560]])
    if i==5: line=np.vstack([line[line[:,1]>700],[636,690],[635,635],[631,551]])
    road_parts.append(strip(line,item['width']*scale))
road_parts.append(strip([[188,568],[280,565],[405,560],[510,555],[630,551],[700,547],[744,541],[805,526]],20))
road_parts.append(strip([[253,1264],[275,1313],[293,1354],[315,1401],[339,1450],[366,1506]],9))
road = (sh.union_all(road_parts).simplify(.08) & boundary) - blocks.buffer(.45)
walk = sh.union_all([strip(project(a['points']),a['width']*scale) for a in old['routes']])
paint(network,road,green);paint(network,walk,blue)
for p in models.values():paint(network,p,(213,215,216),1)

# Coarse spectral classes. No inference of use from a bright roof or a shadow.
land = dim.copy()
b,g,r = cv.split(cv.GaussianBlur(images[0].astype('float32'),(9,9),2))
def patches(mask):
    smooth=cv.morphologyEx(mask.astype('uint8'),cv.MORPH_CLOSE,np.ones((5,5),np.uint8))
    contours,h=cv.findContours(smooth,cv.RETR_CCOMP,cv.CHAIN_APPROX_SIMPLE)
    def loop(c):return cv.approxPolyDP(c,1.6,True).reshape(-1,2)
    polys=[]
    for i,c in enumerate(contours):
        if h[0,i,3]>=0 or cv.contourArea(c)<65 or len(loop(c))<3:continue
        holes=[loop(contours[j]) for j in np.flatnonzero(h[0,:,3]==i) if len(loop(contours[j]))>=3]
        polys.append(sh.Polygon(loop(c),holes).buffer(0))
    return sh.union_all(polys)
free=boundary-(blocks|road)
surfaces={}
def add(name,shape,color):
    global free
    piece=free & shape
    surfaces[name]=(piece,color)
    free=free-piece
    paint(land,piece,color)
add('sport',plans['tennis']|plans['badminton']|plans['court'],(189,172,54))
add('water-estimate',sh.Polygon([[187,12],[200,74],[270,115],[352,155],[438,183],[505,180],[590,149],[652,101],[712,43],[750,27],[650,12]]),(194,138,75))
add('vegetation',patches((g>r+6)&(g>b+3)),(89,155,85))
add('warm-ground-candidate',patches((r>g+6)&(g>b+5)&(r<175)),(123,172,203))
add('bright-surface',patches((g>127)&(abs(r-b)<22)),(190,188,186))
add('unknown',free,(88,82,75))
paint(land,road,(47,52,58));paint(land,blocks,(215,223,235))
for i,pic in enumerate([before,conflicts,roofs,network,land],1):
    paint(pic,boundary,(240,238,232),2);save(str(i),pic)
mesh=[]
def emit(name,shape,color,height=0):
    faces=sh.get_parts(sh.constrained_delaunay_triangles(shape))
    points=sh.get_coordinates(faces).reshape(-1,4,2)[:,:3]
    mesh.append(dict(name=name,color='#%02x%02x%02x'%color[::-1],height=height,triangles=points.round(5).tolist(),
        walls=[list(p.exterior.coords) for p in parts(shape)] if height else []))
    return faces
for name,(shape,color) in surfaces.items():emit(name,shape,color)
faces=emit('road',road,(96,92,87))
assert abs(sum(sh.area(faces))-road.area)<1e-5 and sh.union_all(faces).symmetric_difference(road).area<1e-5
for key,p in models.items():emit(key,p,(211,224,232),28.8 if key=='mall' else 22 if key in ('c1','c2','c3') else 15)
emit('skyway',walk,(73,157,233),9.32)
(out/'mesh.js').write_text('window.mesh='+json.dumps(mesh,separators=(',',':')),encoding='utf8')
tiles=[]
for y in range(0,1523,160):
    for x in range(0,837,160):
        cell=sh.box(x,y,x+160,y+160)&boundary
        if cell.area:tiles.append(dict(x=x,y=y,unknown_m2=area(cell&surfaces['unknown'][0]),area_m2=area(cell)))
summary=dict(duplicate_projection_m2=area(double),road_building_m2=area(original&old_road),
    expressway_overlap_m2=area(sh.union_all(tri['District streets'])&sh.union_all(next(l for k,l in tri.items() if 'expressway' in k))&boundary),
    road_faces=len(faces),buildings=len(models),proposed=[k for k,r in report.items() if r['status']=='proposed'],
    unknown_percent=round(surfaces['unknown'][0].area/boundary.area*100,1),tiles=len(tiles))
print(summary)
(out/'audit.json').write_text(json.dumps(dict(summary=summary,images=stats,buildings=report,tiles=tiles),indent=2),encoding='utf8')
