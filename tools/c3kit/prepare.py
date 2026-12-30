"""Blender background export. Rebuild geometry in a clean scene before sharing."""
import re
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix


args = sys.argv[sys.argv.index("--") + 1:]
out = Path(args[0]).resolve()
seed = "--template" in args
generic = "--asset" in args
incremental = "--incremental" in args
out.mkdir(exist_ok=True, parents=True)
scene = bpy.context.scene
parts = []
rig = []
transforms = {}
finishes = {}
textures = {}
deps = bpy.context.evaluated_depsgraph_get()
groups = {
    "Shell": ("Floor", "Wall_", "Ceiling", "Beam_", "Partition_", "Skirt_"),
    "Openings": ("Win_", "DoorMain_", "DoorBath_"),
    "Kitchen": ("Kitchen_",),
    "Bathroom": ("BathVanity_", "Toilet_", "BathMirror_", "BathTile_"),
    "Furniture": ("Bed_", "Wardrobe_", "Chair"),
}
roles = ("Structure", "Movable", "Equipment", "Environment", "Original", "Context", "Added", "Modified", "Removed", "Reference")
readonly_roles = {"Original", "Context", "Removed", "Reference"}
environment = {"Environment", "Shell", "Openings"}
categories = {}
render_collections = set()


def index_collections(collection, inherited=None):
    if collection.hide_render:
        return
    render_collections.add(collection)
    role = collection.name if collection.name in (*roles, *groups) else inherited
    if role:
        categories[collection] = role
    for child in collection.children:
        index_collections(child, role)


index_collections(scene.collection)


def category(obj):
    while obj:
        explicit = {categories[c] for c in obj.users_collection if c in categories}
        if len(explicit) > 1:
            raise ValueError("Place each object in only one semantic collection")
        if explicit:
            return explicit.pop()
        if obj.type == 'EMPTY' and obj.name in roles:
            return obj.name
        obj = obj.parent
    return "Structure"


def remember(obj, group):
    key = obj.as_pointer()
    if key in transforms:
        return key
    parent = obj.parent
    parent_key = None
    if parent and not seed and parent.type in {'EMPTY', 'MESH', 'CURVE'}:
        parent_group = category(parent)
        # Keep the environment detachable even if it shared a root with furniture.
        if (group in environment) == (parent_group in environment):
            parent_key = remember(parent, parent_group)
    matrix = obj.evaluated_get(deps).matrix_world.copy()
    name = obj.name if render_collections.intersection(obj.users_collection) and re.fullmatch(
        r"[A-Za-z][A-Za-z0-9_.-]{0,62}", obj.name
    ) else "Assembly"
    transforms[key] = group, name, parent_key, matrix
    return key


def color_for(name):
    if name == "Floor":
        return (.54, .35, .21)
    if name.startswith(("Bed_duvet", "Bed_pillow", "Bed_mattress")):
        return (.47, .63, .68) if "duvet" in name else (.88, .86, .83)
    if name.startswith(("Bed_", "Wardrobe_", "Door", "Chair", "Kitchen_TallOpen")):
        return (.59, .39, .23)
    if re.search("jamb|[Pp]ull|[Ff]aucet|Sink|[Rr]ail|Mirror|Win_", name):
        return (.23, .31, .33)
    if name.startswith(("Wall", "Partition", "Ceiling", "Beam")):
        return (.84, .81, .76)
    return (.74, .77, .74)


def channels(sockets):
    result = {}
    for i, socket in enumerate(sockets):
        if socket.type in {"VALUE", "INT", "BOOLEAN", "VECTOR", "RGBA", "ROTATION"} and hasattr(socket, "default_value"):
            v = socket.default_value
            result[i] = v if isinstance(v, (int, float)) else tuple(v)
    return result


def capture_material(mat):
    if not mat:
        return None
    key = mat.as_pointer()
    if key in finishes:
        return key
    nodes, links = [], []
    tree = mat.node_tree
    if tree:
        allowed = {"OUTPUT_MATERIAL", "BSDF_PRINCIPLED", "TEX_COORD", "MAPPING", "TEX_NOISE", "TEX_WAVE",
                   "TEX_VORONOI", "TEX_BRICK", "MATH", "VECT_MATH", "BUMP", "NORMAL_MAP", "VALTORGB",
                   "MIX", "MIX_RGB", "SEPARATE_COLOR", "COMBINE_COLOR", "SEPARATE_XYZ", "COMBINE_XYZ",
                   "TEX_IMAGE", "VALUE", "RGB", "FRESNEL", "LAYER_WEIGHT", "MIX_SHADER", "BSDF_GLASS",
                   "BSDF_TRANSPARENT", "BSDF_TRANSLUCENT", "EMISSION", "GAMMA", "HUE_SAT", "MAP_RANGE",
                   "BEVEL", "VERTEX_COLOR", "ATTRIBUTE"}
        ids = {}
        for node in tree.nodes:
            if node.type not in allowed:
                if any(o.is_linked for o in node.outputs):
                    raise ValueError(f"Unsupported {node.type}: bake to an approved packed texture first")
                continue
            settings = {p: getattr(node, p) for p in (
                "data_type", "blend_type", "operation", "use_clamp", "clamp_factor", "clamp_result",
                "noise_dimensions", "noise_type", "normalize", "wave_type", "bands_direction", "rings_direction",
                "wave_profile", "voronoi_dimensions", "distance", "feature", "vector_type", "interpolation",
                "projection", "extension", "space", "mode", "distribution", "mute", "invert",
                "layer_name", "attribute_name", "attribute_type") if hasattr(node, p)}
            image_key = ramp = None
            if node.type == "TEX_IMAGE":
                image = node.image
                if not image or not image.name.startswith("OZ_PUBLIC_") or not image.packed_file or image.source != 'FILE':
                    raise ValueError("Use reviewed, packed OZ_PUBLIC_ texture images only. Never embed reference photos.")
                image_key = image.as_pointer()
                if image_key not in textures:
                    w, h = image.size
                    if not w or not h or max(w,h)>4096 or len(textures)>=64 or w*h+sum(a*b for a,b,*_ in textures.values())>32*1024**2:
                        raise ValueError("Texture budget exceeded")
                    pixels = np.empty(w*h*4, dtype=np.float32)
                    image.pixels.foreach_get(pixels)
                    textures[image_key] = (w,h,image.colorspace_settings.name,pixels)
            if node.type == "VALTORGB":
                cr = node.color_ramp
                ramp = (cr.interpolation, [(e.position,tuple(e.color)) for e in cr.elements])
            ids[node] = len(nodes)
            nodes.append((node.bl_idname,tuple(node.location),settings,channels(node.inputs),channels(node.outputs),image_key,ramp))
        for link in tree.links:
            if link.from_node in ids and link.to_node in ids:
                links.append((ids[link.from_node],list(link.from_node.outputs).index(link.from_socket),
                              ids[link.to_node],list(link.to_node.inputs).index(link.to_socket)))
    finishes[key] = (tuple(mat.diffuse_color),mat.metallic,mat.roughness,bool(mat.use_backface_culling),nodes,links)
    return key


def capture_rig(obj):
    data = obj.data
    if obj.type == 'CAMERA':
        props = ('type','lens','sensor_width','sensor_height','sensor_fit','shift_x','shift_y','ortho_scale','clip_start','clip_end')
    else:
        props = ('energy','color','shape','size','size_y','angle','shadow_soft_size','spot_size','spot_blend','use_shadow')
    settings = {p:tuple(data.color) if p=='color' else getattr(data,p) for p in props if hasattr(data,p)}
    rig.append((obj.type,data.type,settings,remember(obj, 'Cameras' if obj.type=='CAMERA' else 'Lighting'),obj==scene.camera))


if not seed and any(instance.is_instance and instance.show_self and instance.object.type in {'MESH', 'CURVE'}
                    for instance in deps.object_instances):
    raise ValueError("Make instances real or use Realize Instances in a work copy before export")

has_layered_edits = any(
    c.name in {"Added", "Modified"} and len(c.all_objects) > 0
    for c in bpy.data.collections
)
skip_readonly = incremental or has_layered_edits

for obj in scene.objects:
    if not render_collections.intersection(obj.users_collection):
        continue
    if not seed and obj.type in {'LIGHT','CAMERA'} and not obj.hide_render:
        capture_rig(obj)
        continue
    if obj.type not in {"MESH", "CURVE"} or (obj.hide_render and (generic or obj.name != "Ceiling")):
        continue
    name = obj.name
    if seed:
        group = next((key for key, prefixes in groups.items() if name.startswith(prefixes)), None)
        if not group or name.startswith(("Wardrobe_Garment", "Wardrobe_Folded", "Wardrobe_Hanger")):
            continue
    else:
        group = category(obj)
        if skip_readonly and group in readonly_roles:
            continue
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]{0,62}", name):
            raise ValueError("Give all objects short, anonymous English names")
    evaluated = obj.evaluated_get(deps)
    mesh = evaluated.to_mesh()
    if mesh.polygons:
        node = remember(obj, group)
        coords = [tuple(v.co) for v in mesh.vertices]
        keys = [] if seed else [capture_material(slot.material) for slot in evaluated.material_slots]
        polygons = [(tuple(p.vertices), keys[p.material_index] if p.material_index<len(keys) else None,
                     p.use_smooth) for p in mesh.polygons]
        uv = mesh.uv_layers.active
        uvs = [tuple(v.uv) for v in uv.data] if not seed and uv else []
        vcols = None
        if not seed and mesh.color_attributes:
            ca = mesh.color_attributes.active_color or mesh.color_attributes[0]
            if ca.domain == 'CORNER':
                vcols = (ca.name, [tuple(ca.data[li].color) for li in range(len(mesh.loops))])
            elif ca.domain == 'POINT':
                vcols = (ca.name, [tuple(ca.data[lp.vertex_index].color) for lp in mesh.loops])
        shared = (obj.data.as_pointer(), tuple(keys)) if (
            not seed and obj.type == 'MESH' and not obj.modifiers and not obj.data.shape_keys
        ) else node
        parts.append((node, shared, coords, polygons, uvs, vcols))
    evaluated.to_mesh_clear()

if not parts or len(parts) > 1500 or sum(len(face)-2 for *_, faces, uv, _ in parts for face, _, _ in faces) > 500000:
    raise ValueError("Check the geometry and triangle budget")

# Recreate data blocks from numeric values. No source paths, drivers, scripts or linked libraries.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
bpy.context.preferences.filepaths.save_version = 0
materials = {}
collections = {}
images = {}


def link(obj, group):
    if group not in collections:
        collections[group] = bpy.data.collections.new(group)
        scene.collection.children.link(collections[group])
    collections[group].objects.link(obj)


def packed_image(key, w, h, space, pixels):
    image = bpy.data.images.new(f"OZ_PUBLIC_{len(images):03d}", width=w, height=h, alpha=True)
    image.colorspace_settings.name = space or 'sRGB'
    image.pixels.foreach_set(pixels)
    image.update()
    image.file_format = 'PNG'
    image.pack()
    image.filepath_raw = f"//{image.name}.png"
    images[key] = image


for key, values in textures.items():
    packed_image(key,*values)
textures.clear()


def finish(key):
    mat = bpy.data.materials.new("Finish")
    mat.use_nodes = True
    tree = mat.node_tree
    if key in finishes:
        color, metal, rough, backface_cull, nodes, links = finishes[key]
        mat.diffuse_color,mat.metallic,mat.roughness = color,metal,rough
        mat.use_backface_culling = backface_cull
        if nodes:
            tree.nodes.clear()
            built = []
            for kind, location, props, inputs, outputs, image, ramp in nodes:
                node = tree.nodes.new(kind)
                node.location = location
                for prop,value in props.items():
                    setattr(node,prop,value)
                if image is not None:
                    node.image = images[image]
                if ramp:
                    node.color_ramp.interpolation, stops = ramp
                    elements = node.color_ramp.elements
                    elements.remove(elements[1])
                    for i,(position,rgba) in enumerate(stops):
                        stop = elements.new(position) if i else elements[0]
                        stop.position,stop.color = position,rgba
                for sockets,values in [(node.inputs,inputs),(node.outputs,outputs)]:
                    for i,value in values.items():
                        sockets[i].default_value = value
                built.append(node)
            for a,b,c,d in links:
                tree.links.new(built[a].outputs[b],built[c].inputs[d])
            return mat
    else:
        color,metal,rough = key
        mat.diffuse_color = color
    shader = next(n for n in tree.nodes if n.type=="BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = color
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    if seed and tuple(color[:3]) in {(.54,.35,.21),(.59,.39,.23),(.47,.63,.68),(.88,.86,.83)}:
        # Seamless grain/weave with no dependency on the private source images.
        y,x = np.mgrid[:512,:512] * (2*np.pi/512)
        wood = color[0] in (.54,.59)
        grain = np.sin(y*41+3*np.sin(3*x+2*np.sin(y))+3*np.sin(8*y+x))
        variation = .86 + (.11*grain+.06*np.cos(y*13+np.sin(x)) if wood else .06*np.sin(153*x)*np.cos(153*y))
        variation += np.random.default_rng(38).normal(0,.025,(512,512))
        pixels = np.ones((512,512,4),dtype=np.float32)
        pixels[:,:,:3] = np.clip(variation[:,:,None]*color[:3],0,1)
        packed_image(key,512,512,'sRGB',pixels.ravel())
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image,tex.location = images[key],(-660,300)
        tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
        bump = tree.nodes.new('ShaderNodeBump')
        bump.location = (-360,-160)
        bump.inputs['Strength'].default_value = .20
        bump.inputs['Distance'].default_value = .002
        tree.links.new(tex.outputs['Color'],bump.inputs['Height'])
        tree.links.new(bump.outputs['Normal'],shader.inputs['Normal'])
    return mat


objects = {}
meshes = {}
for node, shared, coords, polygons, uvs, vcols in parts:
    group, name, _, _ = transforms[node]
    if shared in meshes:
        objects[node] = bpy.data.objects.new(name, meshes[shared])
        continue
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(coords, [], [face for face, _, _ in polygons])
    mesh.update()
    meshes[shared] = mesh
    objects[node] = bpy.data.objects.new(name, mesh)
    slots = {}
    uv = mesh.uv_layers.new(name='UVMap') if uvs or seed else None
    for face, (_, key, smooth) in zip(mesh.polygons, polygons):
        if key is None:
            rgb = color_for(name) if seed else (.8,.8,.8)
            metal = .78 if rgb==(.23,.31,.33) else 0
            key = ((*rgb,1),metal,.26 if metal else .72 if name.startswith("Bed_") else .46)
        if key not in materials:
            materials[key] = finish(key)
        if key not in slots:
            slots[key] = len(mesh.materials)
            mesh.materials.append(materials[key])
        face.material_index = slots[key]
        face.use_smooth = smooth
        if uv:
            axes = sorted(range(3), key=lambda i:abs(face.normal[i]))[:2]
            for i in face.loop_indices:
                pos = coords[mesh.loops[i].vertex_index]
                uv.data[i].uv = uvs[i] if uvs else (pos[axes[0]]/1.8,pos[axes[1]]/.85)
    if vcols:
        ca_name, loop_rgba = vcols
        if len(loop_rgba) == len(mesh.loops):
            dst_ca = mesh.color_attributes.new(name=ca_name or 'Color', type='BYTE_COLOR', domain='CORNER')
            mesh.color_attributes.active_color = dst_ca
            flat = np.asarray(loop_rgba, dtype=np.float32).ravel()
            dst_ca.data.foreach_set('color', flat)

for kind,subtype,props,node,active in rig:
    data = bpy.data.cameras.new("Camera") if kind=='CAMERA' else bpy.data.lights.new("Light", subtype)
    for prop,value in props.items():
        setattr(data,prop,value)
    obj = objects[node] = bpy.data.objects.new(data.name,data)
    if active:
        scene.camera = obj

# Only transforms of necessary ancestors survive. Never copy source custom properties.
for node, (group, name, parent, world) in transforms.items():
    if node not in objects:
        objects[node] = bpy.data.objects.new(name, None)
    obj = objects[node]
    link(obj, group)
    if parent is not None:
        obj.parent = objects[parent]
        world = transforms[parent][3].inverted() @ world
    obj.rotation_mode = 'QUATERNION'
    obj.matrix_basis = world
    if not np.allclose(obj.matrix_basis, world, atol=1e-5):
        # A GLB node supports TRS, not shear. Factor this local transform into two TRS nodes.
        left, scale, right = np.linalg.svd(np.asarray(world.to_3x3()))
        helper = bpy.data.objects.new("Transform", None)
        link(helper, group)
        helper.parent = obj.parent
        helper.matrix_basis = Matrix.Translation(world.translation) @ Matrix(left @ np.diag(scale)).to_4x4()
        obj.parent = helper
        obj.matrix_basis = Matrix(right).to_4x4()

bpy.context.view_layer.update()
if any(not np.allclose(objects[key].matrix_world, transform[3], atol=1e-4)
       for key, transform in transforms.items()):
    raise ValueError("An object changed position during export. Check object transforms and parent scales.")

assert not bpy.data.texts and not bpy.data.libraries and all(i.packed_file for i in bpy.data.images)


def glb_normals(tree):
    # A scalar Bump height image is not a tangent-space glTF normal map.
    for bump in [n for n in tree.nodes if n.type == 'BUMP' and n.outputs[0].is_linked]:
        height = bump.inputs['Height']
        src = height.links[0].from_node if height.is_linked else None
        if (not src or src.type != 'TEX_IMAGE' or height.links[0].from_socket.name != 'Color'
                or any(bump.inputs[k].is_linked for k in ('Normal', 'Strength', 'Distance'))):
            print('GLB warning: bake procedural bump to a tangent normal map for web detail.')
            tree.nodes.remove(bump)
            continue
        w,h = src.image.size
        pixels = np.empty((h,w,4), dtype=np.float32)
        src.image.pixels.foreach_get(pixels.ravel())
        value = pixels[:,:,:3] @ np.array([.2126,.7152,.0722], dtype=np.float32)
        scale = bump.inputs['Strength'].default_value * bump.inputs['Distance'].default_value
        if bump.invert:
            scale = -scale
        # Periodic central differences, approximating a one-metre UV tile.
        for axis, length, channel in [(1,w,0),(0,h,1)]:
            pixels[:,:,channel] = (np.roll(value,1,axis)-np.roll(value,-1,axis)) * (.5*scale*length)
        pixels[:,:,2:] = 1
        rgb = pixels[:,:,:3]
        rgb /= np.linalg.norm(rgb,axis=2,keepdims=True)
        rgb[:] = rgb*.5+.5
        key = ('normal',bump.as_pointer())
        packed_image(key,w,h,'Non-Color',pixels.ravel())
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.image = images[key]
        tex.extension,tex.interpolation = src.extension,src.interpolation
        if src.inputs['Vector'].is_linked:
            tree.links.new(src.inputs['Vector'].links[0].from_socket,tex.inputs['Vector'])
        normal = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(tex.outputs['Color'],normal.inputs['Color'])
        for link in list(bump.outputs[0].links):
            tree.links.new(normal.outputs[0],link.to_socket)
        tree.nodes.remove(bump)


scene.render.engine = "CYCLES"
scene.cycles.samples = 32
scene.cycles.use_denoising = True
scene.render.filepath = '//'
# Exclude workspaces and file browser history, including stale path buffers.
blend_path = out/("template.blend" if seed else "model.blend")
bpy.data.libraries.write(str(blend_path), {scene}, fake_user=True, compress=False)
binary = blend_path.read_bytes().lower()
if any(s in binary for s in (b"users\\", b"/users/", b"/home/", b"3d_house", b"documents\\")):
    raise ValueError("Unexpected local path in exported scene")
if seed:
    assert {"Floor", "Bed_frame", "Wall_North"} <= set(scene.objects.keys())
    print("Editable template objects:", len(parts))
else:
    for mat in materials.values():
        glb_normals(mat.node_tree)
    # glTF does not encode Blender collections. Give each assembly a portable group root.
    roots = {}
    for obj in list(scene.objects):
        if obj.parent or obj.type in {'CAMERA','LIGHT'}:
            continue
        group = obj.users_collection[0].name
        role = "Environment" if group in environment else group if group in roles else "Structure"
        if role not in roots:
            if role in bpy.data.objects:
                bpy.data.objects[role].name = role + "_Assembly"
            roots[role] = bpy.data.objects.new(role, None)
            scene.collection.objects.link(roots[role])
        obj.parent = roots[role]
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(filepath=str(out/"model.glb"), export_format="GLB", export_extras=False,
                              export_cameras=False, export_lights=False, export_animations=False,
                              export_yup=True, use_active_scene=True)
    if (out/"model.glb").stat().st_size > 32 * 1024**2:
        raise ValueError("GLB exceeds 32 MiB")

