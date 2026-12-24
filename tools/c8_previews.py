"""Validate and split the reviewed C8 merge without republishing standalone drafts."""
import io, json, struct, hashlib, sys
from pathlib import Path
import trimesh
import cv2
import numpy as np
from floor_preview import preview

out=Path('.local/merge-c8f4-door')
root=Path('.local/community')
raw=(out/'C8-4F.glb').read_bytes()
n=int.from_bytes(raw[12:16],'little')
tasks=json.loads((root/'tasks.json').read_text(encoding='utf8'))
floors=[]
targets=[]
for key,prefix in [('AS-89619628','34c51d9029a16774'),('AS-56207218','d230942969144786')]:
    task=next(t for t in tasks if (t.get('asset') or {}).get('id')==key)
    assert task['status']=='done' and task['privacyConfirmed'] and task['spaceId']=='c8-f4'
    version=f"{task['spaceId']}:{task['asset']['revision']}:{task['modelUrl']}"
    target=root/'floor-previews'/(hashlib.sha256(version.encode()).hexdigest()+'.glb')
    assert target.name.startswith(prefix)
    backup=out/('before-'+target.name)
    if not backup.exists():
        backup.write_bytes(target.read_bytes())
    doc=json.loads(raw[20:20+n])
    i=next(i for i in doc['scenes'][0]['nodes'] if doc['nodes'][i]['name']==key)
    doc['scenes'][0]['nodes']=[i]
    offset=np.array(doc['nodes'][i].pop('translation',[0,0,0]))
    encoded=json.dumps(doc,separators=(',',':')).encode()
    encoded+=b' '*(-len(encoded)%4)
    buf=raw[:8]+struct.pack('<II',len(raw)+len(encoded)-n,len(encoded))+raw[16:20]+encoded+raw[20+n:]
    data=preview(io.BytesIO(buf))
    mesh=next(iter(trimesh.load_scene(io.BytesIO(data),file_type='glb',process=False).geometry.values()))
    mesh.apply_translation(offset)
    triangles=mesh.triangles
    mask=np.max(abs(triangles[:,:,1]),axis=1)<.0005
    mask &= mesh.face_normals[:,1]>.99
    floors.append(np.ascontiguousarray(np.rint(triangles[mask][:,:,[0,2]]*1000),dtype=np.float32))
    colors=mesh.visual.vertex_attributes['color']
    print(key,len(data),mesh.bounds,len(floors[-1]),np.unique(colors[mesh.faces[mask,0]],axis=0)[:12])
    assert mesh.bounds[1,1]>=3.06 and len(floors[-1])
    targets.append((target,backup,data))
    (out/target.name).write_bytes(data)

# Intersect projected triangles, not bounding boxes: touching edges are valid.
other=floors[1]
low,high=other.min(1),other.max(1)
area=0
for tri in floors[0]:
    for candidate in other[np.all((high>tri.min(0)) & (low<tri.max(0)),axis=1)]:
        area+=max(0,cv2.intersectConvexConvex(tri,candidate)[0])/1e6
print('Coplanar floor overlap (m2)',area)
if area>.0001:
    raise ValueError('Overlapping floor faces')
if '--publish' in sys.argv:
    for path,backup,data in targets:
        if path.read_bytes() not in (backup.read_bytes(),data):
            raise ValueError('Preview changed since backup')
    for path,backup,data in targets:
        temp=path.with_suffix('.stage')
        temp.write_bytes(data)
        temp.replace(path)
