"""Run from OpenZGCA with Blender -b -Y --factory-startup -P tools/merge_c8f4_blue.py."""
from pathlib import Path
import bpy, json, urllib.request, math
from mathutils import Vector

out=Path('.local/merge-c8f4-door').resolve()
out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
scene.unit_settings.system='METRIC'
removed,trimmed=[],[]

def load(key,source,size):
    path=out.with_name('merge-c8f4-blue')/(key+'.glb')
    if not path.exists():
        urllib.request.urlretrieve('http://127.0.0.1:4188/api/community/files/'+source,path)
    assert path.stat().st_size==size
    before=set(scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    objects=set(scene.objects)-before
    root=bpy.data.objects.new(key,None)
    scene.collection.objects.link(root)
    for obj in objects:
        if obj.parent is None: obj.parent=root
    bpy.context.view_layer.update()
    return root,[o for o in objects if o.type=='MESH']

def bounds(o):
    points=[o.matrix_world@Vector(v) for v in o.bound_box]
    return min(p.x for p in points),max(p.x for p in points),min(-p.y for p in points),max(-p.y for p in points)

def resize(o,axis,lo,hi):
    a,b,c,d=bounds(o)
    u,v=(a,b) if axis==0 else (c,d)
    assert v>u and hi>lo
    mat=o.matrix_world.copy()
    inv=mat.inverted()
    o.data=o.data.copy()
    sign=1 if axis==0 else -1
    for vert in o.data.vertices:
        p=mat@vert.co
        p[axis]=sign*(lo+(sign*p[axis]-u)*(hi-lo)/(v-u))
        vert.co=inv@p
    o.data.update()
    trimmed.append(o.name)

old,meshes=load('AS-89619628','1fd6ecb8-e25f-436f-9d47-1ea60ace65d2/4f35325b-f203-4f18-81e0-3af89ff2b76b',12213456)
blue,room=load('AS-56207218','fcd1ea1a-021b-47ff-a368-fbbb5293b1d9/811ffdba-ce39-4803-8d10-29604333b090',11526004)
# Local glTF X,Z -> Blender X,-Y. Align door axis and glass plane at unit scale.
dx,dz=-7.195,7.565
blue.location=(dx,-dz,0)
bpy.context.view_layer.update()
join=dz-5.1
extension=.89
mat=next(o.active_material for o in meshes if o.name.startswith('TessellatedCarpet'))
for o in room:
    name=o.name.split('.')[0]
    a,b,c,d=bounds(o)
    if name in ('Carpet','Ceiling','Return','DisplayWall','Skirt') and a<dx-2.3:
        resize(o,0,a-extension,b)
    elif name in ('WindowSill','NightPane','Mullion','CrossRail','Blind') and b<dx-2:
        resize(o,0,a-extension,b-extension)
    elif name in ('Hall','Office'):
        o.data=o.data.copy()
        o.active_material=mat
wall=dx+6.05
start=bounds(next(o for o in room if o.name=='HallWall'))[3]
stop=bounds(next(o for o in room if o.name=='HallReturn'))[2]
def jamb(z):
    return start+(z-4.259)*(stop-start)/(5.841-4.259)
for o in meshes:
    a,b,c,d=bounds(o)
    x,z=(a+b)/2,(c+d)/2
    name=o.name.split('.')[0]
    if d<=join or a>-.5 or b<-9.7: continue
    if name in ('DoorOak','TransomOak','RevealOak','Pull','PullStud','Lintel','ExitGlow'):
        if 4.2<c<5.9 and -1.6<x<-.5:
            # The blue header replaces the old lintel and transom.
            if name in ('Lintel','TransomOak'):
                removed.append(o.name)
                bpy.data.objects.remove(o,do_unlink=True)
                continue
            resize(o,1,max(start,jamb(c)),min(stop,jamb(d)))
            if name!='ExitGlow':
                for v in o.data.vertices:
                    p=o.matrix_world@v.co
                    p.z*=2.299/2.36
                    v.co=o.matrix_world.inverted()@p
                o.data.update()
        continue
    # Keep the elevator corridor. Its tiling is divided at the new office boundary.
    if name in ('Paving','Grout','HallFloorSlab','TimberBaffles','SlatBacking') and c<0:
        if name in ('Paving','Grout','HallFloorSlab'):
            end=o.copy()
            o.users_collection[0].objects.link(end)
            end.name='OfficeReturn_'+name
            bpy.context.view_layer.update()
            resize(end,1,dz+3.62,d)
            resize(end,0,dx+6.397,b)
            resize(o,1,c,dz+3.62)
        resize(o,0,wall,b)
        continue
    if name in ('PassageA','PassageB','UpperPartition','UpperEntry','Plinth') and -1.41<x<-1.2:
        if c<join:
            resize(o,1,c,join)
            continue
    if x>=-1.22: continue
    if c<join-.001:
        if name in ('MeetingPartition','Plinth') and x<-4.7:
            resize(o,1,c,join)
        elif name in ('TessellatedCarpet','OfficeFloorSlab','Soffit','WallSoffit','Trunk','Pipe'):
            resize(o,1,c,join)
        elif z<join:
            continue
        else:
            removed.append(o.name)
            bpy.data.objects.remove(o,do_unlink=True)
        continue
    removed.append(o.name)
    bpy.data.objects.remove(o,do_unlink=True)

# Bridge the narrow return at the end of the old office wall.
def fill(name,x1,x2,z1,z2,h1,h2,material):
    bpy.ops.mesh.primitive_cube_add(size=1,location=((x1+x2)/2,-(z1+z2)/2,(h1+h2)/2))
    o=bpy.context.object
    o.name=name
    o.dimensions=(x2-x1,z2-z1,h2-h1)
    o.parent=old
    if material: o.data.materials.append(material)

fill('FloorReturn',-4.825,-4.785,join,dz-3.62,-.072,0,mat)
fill('FloorTransition',-1.385,wall,join-.24,join,-.072,0,mat)
bpy.context.view_layer.update()
remaining=[o for o in old.children_recursive if o.type=='MESH']
assert sorted(n for n in removed if n.startswith('Desktop'))==['Desktop.018','Desktop.019','Desktop.020']
assert len([o for o in remaining if o.name.startswith('Desktop')])==21
assert len([o for o in room if o.name.startswith('Desktop')])==3
assert not any(o.name.startswith('MeetingGlass') for o in remaining)
for o in remaining:
    if o.name.startswith(('DoorOak','RevealOak')):
        a,b,c,d=bounds(o)
        if 4<c<6 and -1.6<a<-.5:
            assert c>=start-.0001 and d<=stop+.0001, o.name
report=dict(authority=blue.name,reference=old.name,offsetXZ=[dx,dz],floorY=0,windowExtension=extension,
            campus=dict(point=[-53.121,-80.776],yaw=96.76,scale=1,height=0),
            removed=sorted(removed),trimmed=sorted(trimmed),blueMeshes=len(room),retainedMeshes=len(remaining))
(out/'merge-report.json').write_text(json.dumps(report,indent=2),encoding='utf8')
print('MERGE',len(removed),trimmed,len(room),len(remaining))
bpy.ops.wm.save_as_mainfile(filepath=str(out/'C8-4F.blend'))
bpy.ops.export_scene.gltf(filepath=str(out/'C8-4F.glb'),export_format='GLB',export_yup=True)

# Inspect a cutaway of the exported model, never the working copy.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(out/'C8-4F.glb'))
scene=bpy.context.scene
import bmesh
for o in list(scene.objects):
    if o.type!='MESH': continue
    low,high=min((o.matrix_world@Vector(p)).z for p in o.bound_box),max((o.matrix_world@Vector(p)).z for p in o.bound_box)
    if low>=2.1: o.hide_render=True
    elif high>2.1:
        o.data=o.data.copy()
        bm=bmesh.new()
        bm.from_mesh(o.data)
        bm.transform(o.matrix_world)
        bmesh.ops.bisect_plane(bm,geom=bm.verts[:]+bm.edges[:]+bm.faces[:],plane_co=(0,0,2.1),plane_no=(0,0,1),clear_outer=True)
        bm.transform(o.matrix_world.inverted())
        bm.to_mesh(o.data)
        bm.free()
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.color_type='MATERIAL'
scene.display.shading.show_cavity=True
scene.display.shading.cavity_type='BOTH'
scene.render.resolution_x=1200
scene.render.resolution_y=960
scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('White')
scene.world.color=(.82,.86,.88)
bpy.ops.object.camera_add()
cam=scene.camera=bpy.context.object
cam.data.type='ORTHO'
for name,center,offset,scale in [('overview',(0,1.6,0),(0,0,55),42),('join',(-4.8,-8,.6),(0,0,40),17),('detail',(-4.8,-8,.6),(11,-15,22),19)]:
    cam.location=Vector(center)+Vector(offset)
    cam.rotation_euler=(-Vector(offset)).to_track_quat('-Z','Y').to_euler()
    cam.data.ortho_scale=scale
    scene.render.filepath=str(out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
