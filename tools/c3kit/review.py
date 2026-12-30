"""Render the two saved deliverables in a fresh Blender process."""
import argparse
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector


parser = argparse.ArgumentParser()
parser.add_argument('output', type=Path)
parser.add_argument('--asset', action='store_true')
parser.add_argument('--draft', action='store_true')
parser.add_argument('--base', type=Path)
parser.add_argument('--cameras', type=Path)
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:])
out = args.output.resolve()
report = dict(draft=args.draft, views={}, warnings=[], blankViews=[])


def environment(obj):
    roles = {'Environment'} if args.asset else {'Environment', 'Shell', 'Openings'}
    if not args.asset and obj.name.startswith(('BathTile_S_', 'BathTile_W_')):
        return True
    while obj:
        if obj.name in roles or any(c.name in roles for c in obj.users_collection):
            return True
        obj = obj.parent
    return False


def inventory(scene, record):
    bpy.context.view_layer.update()
    objects = [o for o in scene.objects if o.type == 'MESH' and not o.hide_render]
    if not objects:
        raise ValueError('The exported scene contains no visible mesh')
    materials = {slot.material for o in objects for slot in o.material_slots if slot.material}
    textures = {n.image for m in materials if m.node_tree for n in m.node_tree.nodes
                if n.type == 'TEX_IMAGE' and n.image}
    record.update(meshes=len(objects), materials=len(materials), textures=len(textures),
                  environmentCount=sum(environment(o) for o in objects),
                  lights=sum(o.type == 'LIGHT' for o in scene.objects))
    return objects


def bounds(objects):
    corners = [o.matrix_world @ Vector(p) for o in objects for p in o.bound_box]
    low, high = (Vector([op(p[i] for p in corners) for i in range(3)]) for op in (min, max))
    return (low+high)*.5, max(.05, (high-low).length), corners


def configure(scene):
    scene.render.engine = 'CYCLES'
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.max_bounces = 6
    scene.cycles.transparent_max_bounces = 32
    scene.render.use_persistent_data = True
    scene.render.resolution_percentage = 100
    scene.render.resolution_x, scene.render.resolution_y = (480, 270) if args.draft else (1920, 1080)
    scene.render.image_settings.file_format = 'PNG'
    scene.render.use_stamp = False
    if not scene.world:
        scene.world = bpy.data.worlds.new('Review')
    scene.world.color = (.50, .54, .60)


def aim(obj, position, target):
    obj.location = Vector(position)
    obj.rotation_euler = (target-obj.location).to_track_quat('-Z', 'Y').to_euler()


def camera_for(scene, objects, direction, ortho=False):
    center, size, points = bounds(objects)
    data = bpy.data.cameras.new('Review')
    camera = bpy.data.objects.new('Review', data)
    scene.collection.objects.link(camera)
    data.clip_start, data.clip_end = max(.0001, size*.0001), max(1000, 10*size)
    data.lens = 42
    direction = Vector(direction).normalized()
    aim(camera, center+direction*size, center)
    inverse = camera.rotation_euler.to_matrix().transposed()
    # Fit each corner in camera space, including depth for perspective shots.
    local = [inverse @ (p-center) for p in points]
    widths = [max(abs(p.x), abs(p.y)*16/9)*2.24 for p in local]
    if ortho:
        data.type = 'ORTHO'
        data.ortho_scale = max(.01, max(widths))
    else:
        distance = max(w*data.lens/data.sensor_width+p.z for w, p in zip(widths, local))
        camera.location = center+direction*max(distance, .05)
    return camera


def sees_subject(scene, camera, subjects):
    if not camera or camera.type != 'CAMERA' or camera.data.type != 'PERSP':
        return False
    frame = camera.data.view_frame(scene=scene)
    matrix = camera.matrix_world.normalized()
    deps = bpy.context.evaluated_depsgraph_get()
    for i in range(1, 10):
        a = frame[0].lerp(frame[1], i/10)
        b = frame[3].lerp(frame[2], i/10)
        for j in range(1, 10):
            local = a.lerp(b, j/10)
            ray = matrix.to_3x3() @ (local/abs(local.z))
            start = matrix.translation + ray*camera.data.clip_start
            distance = ray.length*(camera.data.clip_end-camera.data.clip_start)
            hit = scene.ray_cast(deps, start, ray.normalized(), distance=distance)
            if hit[0] and hit[4].original in subjects:
                return True
    return False


def lighting(scene, subjects):
    lights = [o for o in scene.objects if o.type == 'LIGHT' and o.data.energy > 0 and not o.hide_render]
    if lights:
        return lights
    center, size, _ = bounds(subjects)
    positions = [(center+Vector(offset)*size, power*size*size, size*.65)
                 for offset, power in [((-.45, -.65, .80), 17), ((.59, .38, .58), 8)]]
    if not args.asset:
        positions = [((1.65, -1.3, 2.36), 66, 1.65), ((5.2, -1.3, 2.36), 74, 1.65)]
    for pos, power, width in positions:
        data = bpy.data.lights.new('Review', 'AREA')
        data.energy, data.size = power, width
        lamp = bpy.data.objects.new('Review', data)
        scene.collection.objects.link(lamp)
        aim(lamp, pos, center if args.asset else Vector(pos)-Vector((0, 0, 1)))
        lights.append(lamp)
    return lights


def render(scene, camera, name, source='model.blend'):
    hero = name in ('hero.png', 'web.png')
    r = scene.render
    if not args.draft:
        r.resolution_x, r.resolution_y = (1920, 1080) if hero else (1280, 720)
    c = scene.cycles
    c.samples = 3 if args.draft else (128 if hero else 32)
    c.adaptive_threshold = .045 if hero else .075
    c.time_limit = 0 if args.draft else (65 if hero else 20)
    scene.camera = camera
    r.filepath = str(out/name)
    bpy.context.view_layer.update()
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(r.filepath, check_existing=False)
    try:
        pixels = np.empty(image.size[0]*image.size[1]*4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        if np.std(pixels.reshape(-1, 4)[:, :3].mean(axis=1)) < .003:
            report['blankViews'].append(name)
            report['warnings'].append(f'{name}: low contrast or blank. Check the camera and lighting.')
    finally:
        bpy.data.images.remove(image)
    report['views'][name] = dict(source=source, width=r.resolution_x, height=r.resolution_y,
                                 samples=c.samples, camera='original' if hero and report['originalCamera'] else 'auto',
                                 projection=camera.data.type, position=list(camera.matrix_world.translation),
                                 rotation=list(camera.matrix_world.to_euler()), lens=camera.data.lens,
                                 hiddenMeshes=sum(o.hide_render for o in scene.objects if o.type == 'MESH'))


def cutaway(meshes, subjects):
    center, _, _ = bounds(subjects)
    for obj in meshes:
        if not args.asset:
            obj.hide_render = obj.name.startswith(('Ceiling', 'Wall_South', 'Partition_Bath_N',
                                                   'DoorBath_', 'BathTile_S_'))
        elif environment(obj):
            p, _, _ = bounds([obj])
            obj.hide_render = p.z > center.z and obj.dimensions.z < min(obj.dimensions.xy)*.25
            if p.y < center.y and obj.dimensions.z > obj.dimensions.y*3:
                obj.hide_render = True
    if all(o.hide_render for o in meshes):
        for obj in meshes:
            obj.hide_render = False


def enhance_foliage_materials():
    for mat in bpy.data.materials:
        if not mat or not mat.node_tree:
            continue
        tree = mat.node_tree
        is_foliage = mat.name.startswith(('Mat_leaf', 'Mat_willow')) or any(
            n.type == 'TEX_IMAGE' and n.image and n.image.name.startswith(('OZ_PUBLIC_BASE_leaf', 'OZ_PUBLIC_BASE_willow'))
            for n in tree.nodes
        )
        if not is_foliage:
            continue
        mat.use_backface_culling = False
        if any(n.type == 'BSDF_TRANSLUCENT' for n in tree.nodes):
            continue
        principled = next((n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        output = next((n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None) or next((n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        if not principled or not output or not principled.inputs['Alpha'].is_linked:
            continue
        alpha_link = principled.inputs['Alpha'].links[0]
        alpha_socket = alpha_link.from_socket
        base_color_inp = principled.inputs['Base Color']
        base_color_socket = base_color_inp.links[0].from_socket if base_color_inp.is_linked else None
        tree.links.remove(alpha_link)
        principled.inputs['Alpha'].default_value = 1.0
        translucent = tree.nodes.new('ShaderNodeBsdfTranslucent')
        translucent.location = (principled.location.x, principled.location.y - 260)
        if base_color_socket is not None:
            tree.links.new(base_color_socket, translucent.inputs['Color'])
        else:
            translucent.inputs['Color'].default_value = base_color_inp.default_value
        mix_leaf = tree.nodes.new('ShaderNodeMixShader')
        mix_leaf.location = (principled.location.x + 280, principled.location.y)
        mix_leaf.inputs['Fac'].default_value = 0.24
        tree.links.new(principled.outputs['BSDF'], mix_leaf.inputs[1])
        tree.links.new(translucent.outputs['BSDF'], mix_leaf.inputs[2])
        transparent = tree.nodes.new('ShaderNodeBsdfTransparent')
        transparent.location = (principled.location.x + 280, principled.location.y - 180)
        mix_alpha = tree.nodes.new('ShaderNodeMixShader')
        mix_alpha.location = (principled.location.x + 480, principled.location.y)
        tree.links.new(alpha_socket, mix_alpha.inputs['Fac'])
        tree.links.new(transparent.outputs['BSDF'], mix_alpha.inputs[1])
        tree.links.new(mix_leaf.outputs['Shader'], mix_alpha.inputs[2])
        tree.links.new(mix_alpha.outputs['Shader'], output.inputs['Surface'])


bpy.ops.wm.open_mainfile(filepath=str(out/'model.blend'), load_ui=False, use_scripts=False)
scene = bpy.context.scene
configure(scene)
# Optionally load read-only base scene for review rendering without modifying model.glb.
if args.base and args.base.is_file():
    before_objs = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(args.base.resolve()))
    bg_col = bpy.data.collections.new('Environment')
    scene.collection.children.link(bg_col)
    for o in list(bpy.data.objects):
        if o not in before_objs:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            bg_col.objects.link(o)
enhance_foliage_materials()
meshes = inventory(scene, report)
subjects = [o for o in meshes if not environment(o)]
if not subjects:
    report['warnings'].append('All geometry is Environment. No separable subject was found.')
    subjects = meshes
lights = lighting(scene, subjects)
# Prefer calibrated OZ_CAM_* cameras from model.blend or cameras.json before falling back to auto framing.
preferred_cam = scene.camera if (scene.camera and scene.camera.name.startswith('OZ_CAM_')) else None
if not preferred_cam:
    oz_cams = sorted([o for o in scene.objects if o.type == 'CAMERA' and o.name.startswith('OZ_CAM_')], key=lambda o: o.name)
    if oz_cams:
        preferred_cam = oz_cams[0]
if not preferred_cam and args.cameras and args.cameras.is_file():
    cam_doc = json.loads(args.cameras.read_text(encoding='utf-8'))
    first_view = (cam_doc.get('views') or [None])[0]
    if first_view:
        from mathutils import Euler
        cd = bpy.data.cameras.new(f"OZ_CAM_{first_view['viewId']}")
        cd.lens = float(first_view.get('focalMm', 26.0))
        cd.sensor_width = float(first_view.get('sensorWidthMm', 36.0))
        co = bpy.data.objects.new(cd.name, cd)
        co.location = Vector(first_view['location'])
        co.rotation_euler = Euler(first_view['rotationEuler'], 'XYZ')
        scene.collection.objects.link(co)
        preferred_cam = co
report['originalCamera'] = bool(preferred_cam) or sees_subject(scene, scene.camera, set(subjects))
if preferred_cam:
    hero = preferred_cam
    report['cameraSource'] = preferred_cam.name
elif report['originalCamera']:
    hero = scene.camera
    report['cameraSource'] = hero.name
else:
    report['warnings'].append('No usable reference camera. Inspect the automatic perspective framing.')
    hero = camera_for(scene, subjects, (.43, -1, .38))
    if args.asset:
        cutaway(meshes, subjects)
    else:
        hero.data.lens = 19
        aim(hero, (.23, -.64, 1.53), Vector((2.45, -1.43, .90)))
render(scene, hero, 'hero.png')

# Keep a local copy of the comparison rig. The GLB intentionally has no cameras or lights.
def snapshot(obj, props):
    return (obj.matrix_world.copy(), obj.data.type, {
        key:tuple(obj.data.color) if key == 'color' else getattr(obj.data, key)
        for key in props.split() if hasattr(obj.data, key)})


shot = snapshot(hero, 'lens sensor_width sensor_height sensor_fit shift_x shift_y clip_start clip_end')
rig = [snapshot(o, 'energy color shape size size_y angle shadow_soft_size spot_size spot_blend use_shadow') for o in lights]
hidden = {o.name for o in meshes if o.hide_render}
cutaway(meshes, subjects)
visible = [o for o in meshes if not o.hide_render] or meshes
render(scene, camera_for(scene, visible, (-.42, -1, 1.08), True), 'preview.png')
render(scene, camera_for(scene, visible, (0, 0, 1), True), 'plan.png')
render(scene, camera_for(scene, subjects, (-.55, -1, .55)), 'angle.png')
for o in meshes:
    o.hide_render = o not in subjects
render(scene, camera_for(scene, subjects, (.5, -1, .6)), 'subject.png')
focus = max(subjects, key=lambda o: (any(m and m.node_tree and any(n.type == 'TEX_IMAGE' for n in m.node_tree.nodes)
                                          for m in o.data.materials), o.dimensions.length))
detail = camera_for(scene, [focus], (-.4, -1, .8))
detail.data.lens = 65
render(scene, detail, 'detail.png')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(out/'model.glb'))
scene = bpy.context.scene
configure(scene)
enhance_foliage_materials()
report['glb'] = {}
meshes = inventory(scene, report['glb'])
for obj in meshes:
    obj.hide_render = obj.name in hidden
for key in ('meshes', 'materials', 'textures', 'environmentCount'):
    if report['glb'][key] != report[key]:
        report['warnings'].append(f'{key} differs between Blender and GLB. Inspect the two renders.')
for matrix, kind, props in [shot, *rig]:
    data = bpy.data.cameras.new('Review') if kind == 'PERSP' else bpy.data.lights.new('Review', kind)
    for key, value in props.items():
        setattr(data, key, value)
    obj = bpy.data.objects.new('Review', data)
    scene.collection.objects.link(obj)
    obj.matrix_world = matrix
    if obj.type == 'CAMERA':
        web_camera = obj
render(scene, web_camera, 'web.png', 'model.glb')
(out/'render.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
