"""Build the local cutaway demo from the private, furnished master, without saving it.

NOTE: Indoor models (including this dorm cutaway GLB) are for internal/local
demonstration only and are NOT open-sourced or bundled in public releases.
Before exporting any indoor scene (dorm, workstation, lab), ensure all people,
private items, screen/whiteboard contents, and readable text/labels on objects
are removed or randomly redrawn.

blender -b --factory-startup -Y <source.blend> --python-exit-code 1 -P tools/export_dorm.py
Append `-- --draft` for a small lighting proof, or `-- --render-only` to skip GLB.
"""

import json
import struct
import sys
from collections import defaultdict
from pathlib import Path

import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parents[1] / "public" / "dorm"
OUT.mkdir(parents=True, exist_ok=True)
SCENE = bpy.context.scene
DRAFT = "--draft" in sys.argv
TARGET = Vector((3.6, -1.2875, 1.11))
DIRECTION = Vector((-0.45, -1.0, 1.05))


def section(name):
    if name == "Ceiling":
        return "CutawayRoof"
    if name.startswith(("Wall_South", "Skirt_South", "BathTile_S_", "Towel_",
                        "BathPlumbing_", "BathHead_", "BathU_", "BathCurtain_")) or name in {
        "Socket7.001", "Socket7.002", "Socket7", "Socket6"
    }:
        return "CutawayFront"
    if name.startswith(("Partition_Bath_N", "DoorBath_")) or name in {
        "Socket7.003", "Socket7.004", "Switch4"
    }:
        return "CutawayInner"
    if name.startswith(("Kitchen_", "Induction", "Microwave", "Cooking", "AirFryer")):
        return "Kitchen"
    if name.startswith(("Wardrobe", "Bed_", "Desk", "Monitor")):
        return "Bedroom"
    if name.startswith(("Bath", "Toilet")):
        return "Bathroom"
    if name.startswith(("Wall_", "Partition_", "Skirt_", "DoorMain_")) or name == "Floor":
        return "Structure"
    return "Furnishings"


def setup_floor():
    # The source shaders use object coordinates. Generate glTF-compatible UVs.
    mesh = SCENE.objects["Floor"].data
    uv = mesh.uv_layers.new(name="UVMap")
    for face in mesh.polygons:
        for index in face.loop_indices:
            x, y, z = mesh.vertices[mesh.loops[index].vertex_index].co
            uv.data[index].uv = (-y / 1.8, x / 1.8) if abs(face.normal.z) > .5 else (x + y, z)
    for material in mesh.materials:
        tree = material.node_tree
        shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        for node in tree.nodes:
            if node.type == "TEX_IMAGE":
                node.projection = "FLAT"
                tree.links.remove(node.inputs["Vector"].links[0])
                if "_Color" in node.image.name:
                    tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])


def build_sections():
    wall = bpy.data.materials["Cutaway_Wall"].node_tree
    next(n for n in wall.nodes if n.type == "BSDF_PRINCIPLED").inputs["Alpha"].default_value = 1
    setup_floor()
    groups = defaultdict(list)
    deps = bpy.context.evaluated_depsgraph_get()
    for obj in list(SCENE.objects):
        if obj.type not in {"MESH", "CURVE"} or obj.name == "Preview_Ground":
            continue
        if obj.hide_render and obj.name != "Ceiling":
            continue
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(deps), depsgraph=deps)
        mesh.transform(obj.matrix_world)
        groups[section(obj.name)].append(mesh)
        obj.hide_render = True
    # Bake each section into world space. Only neutral group names and material
    # attributes are exported, with no source object metadata or custom extras.
    bpy.ops.object.select_all(action="DESELECT")
    result = []
    for name, meshes in groups.items():
        for mesh in meshes:
            part = bpy.data.objects.new("Part", mesh)
            SCENE.collection.objects.link(part)
            part.select_set(True)
        bpy.context.view_layer.objects.active = part
        if len(meshes) > 1:
            bpy.ops.object.join()
        part.name = part.data.name = name
        if part.data.uv_layers:
            part.data.uv_layers.active_index = 0
            part.data.uv_layers[0].active_render = True
        result.append(part)
        part.select_set(False)
    return result


def export(parts):
    for part in parts:
        part.select_set(True)
    path = OUT / "room.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, use_active_scene=True, export_yup=True,
        export_extras=False, export_cameras=False, export_lights=False, export_animations=False,
    )
    data = path.read_bytes()
    assert struct.unpack_from("<4sII", data) == (b"glTF", 2, len(data))
    meta = json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]])
    names = {node["name"] for node in meta["nodes"]}
    assert len(meta["scenes"]) == 1 and names == {part.name for part in parts}
    assert {"CutawayFront", "CutawayRoof", "CutawayInner", "Bedroom", "Kitchen"} <= names
    # Verify only neutral English group names are exported (no room/person identifiers).
    assert all(name.isascii() and name.replace("_", "").isalnum() for name in names)
    assert not any("uri" in image for image in meta.get("images", []))
    assert len(meta["materials"]) > 10 and len(meta.get("images", [])) >= 2
    assert '"texCoord": -1' not in json.dumps(meta)
    primitives = [p for mesh in meta["meshes"] for p in mesh["primitives"]]
    triangles = sum(meta["accessors"][p["indices"]]["count"] // 3 for p in primitives)
    assert triangles > 10000
    print("GLB:", len(data), "bytes,", triangles, "triangles,", len(meta["materials"]), "materials")


def point_at(obj, location):
    obj.location = location
    obj.rotation_euler = (TARGET - obj.location).to_track_quat("-Z", "Y").to_euler()


def render(parts):
    for part in parts:
        part.hide_render = part.name.startswith("Cutaway")
    for obj in SCENE.objects:
        if obj.type == "LIGHT":
            obj.hide_render = True
    for location, size, energy, color in (
        ((1, -5, 8), 5.0, 940, (1.0, .91, .80)),
        ((8, -2, 6), 4.0, 430, (.84, .92, 1.0)),
        ((4, 3, 5), 5.0, 610, (1.0, .96, .91)),
    ):
        light = bpy.data.lights.new("Softbox", "AREA")
        light.energy, light.size, light.color = energy, size, color
        obj = bpy.data.objects.new("Softbox", light)
        SCENE.collection.objects.link(obj)
        point_at(obj, location)
    background = next(n for n in SCENE.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Strength"].default_value = .42
    background.inputs["Color"].default_value = (.83, .90, 1.0, 1.0)
    camera = SCENE.camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 9.15
    camera.data.shift_x = camera.data.shift_y = 0
    point_at(camera, TARGET + DIRECTION * 9)
    settings = SCENE.render
    settings.engine = "CYCLES"
    settings.use_compositing = False
    settings.film_transparent = False
    settings.resolution_x, settings.resolution_y = 1680, 1200
    settings.resolution_percentage = 40 if DRAFT else 100
    settings.image_settings.file_format = "WEBP"
    settings.image_settings.color_mode = "RGB"
    settings.image_settings.quality = 94
    settings.use_stamp = False
    settings.filepath = str(OUT / "render.webp")
    SCENE.cycles.device = "CPU"
    SCENE.cycles.samples = 3 if DRAFT else 32
    SCENE.cycles.use_denoising = True
    SCENE.cycles.max_bounces = 5
    SCENE.cycles.use_adaptive_sampling = True
    SCENE.cycles.adaptive_threshold = .035
    bpy.ops.render.render(write_still=True)


parts = build_sections()
if "--render-only" not in sys.argv:
    export(parts)
render(parts)
