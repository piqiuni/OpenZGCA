"""Extract the standalone C8 4F meeting room template from the reviewed local model."""
import argparse
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE_BLEND = ROOT / '.local' / 'community' / 'files' / 'fcd1ea1a-021b-47ff-a368-fbbb5293b1d9' / '868b8d49-e5e3-43c1-91c1-cff6dfce81bc'
PUBLIC_TEMPLATES = ROOT / 'public' / 'templates'
PREVIEW_WEBP = ROOT / 'src' / 'examples' / 'meeting-c8-preview.webp'
SCRIPTS = (
    'contribute.py', 'prepare.py', 'reference.py', 'review.py',
    'camera_solver.py', 'verify_views.py', 'spatial_validate.py', 'project_state.py',
)

BLENDER_SCRIPT = r"""
import os
from pathlib import Path
import bpy
from mathutils import Vector

source = os.environ['OZ_SOURCE_BLEND']
out_blend = os.environ['OZ_OUT_BLEND']
out_glb = os.environ['OZ_OUT_GLB']
out_png = os.environ['OZ_OUT_PNG']

KEEP_ENV = {
    'Carpet', 'DisplayWall', 'Return', 'WindowSill', 'NightPane', 'Blind',
    'Mullion', 'CrossRail', 'Ceiling', 'Recess', 'Panel', 'Pier', 'PierTrim',
    'Skirt', 'Planter', 'Bin', 'Socket', 'Contact', 'DoorPivot', 'Switch',
    'Controls', 'InnerPanel', 'Fascia', 'Jamb', 'Header', 'BaseTrim',
    'Partition', 'Soffit', 'Lintel', 'Seal', 'MullionGlass', 'Glazing',
    'Marker', 'Booking', 'Interface', 'StatusBar', 'Calendar',
}

bpy.ops.wm.open_mainfile(filepath=source)
scene = bpy.context.scene

keep = set()

def keep_tree(obj):
    if obj in keep:
        return
    keep.add(obj)
    for child in obj.children:
        keep_tree(child)

for col_name in ('Movable', 'Equipment'):
    col = bpy.data.collections.get(col_name)
    if col:
        for obj in list(col.objects):
            if obj.parent is None:
                keep_tree(obj)

env = bpy.data.collections.get('Environment')
if env:
    for obj in list(env.objects):
        if obj.parent is None and obj.name.split('.')[0] in KEEP_ENV:
            keep_tree(obj)

lighting = bpy.data.collections.get('Lighting')
if lighting:
    for obj in list(lighting.objects):
        if obj.parent is not None:
            continue
        p = obj.matrix_world.translation
        # glTF (x, z) corresponds to Blender (x, -y).
        if -2.5 <= p.x <= 2.5 and -3.7 <= -p.y <= 3.7:
            keep_tree(obj)

cameras = bpy.data.collections.get('Cameras')
if cameras:
    for obj in list(cameras.objects):
        if obj.name == 'Camera':
            keep_tree(obj)

for obj in list(bpy.data.objects):
    if obj not in keep:
        bpy.data.objects.remove(obj, do_unlink=True)

bpy.context.view_layer.update()

# Remove any custom properties that could carry source identifiers.
for holder in [scene, *bpy.data.objects, *bpy.data.meshes, *bpy.data.materials, *bpy.data.images]:
    for key in list(holder.keys()):
        if '8406' in str(key) or '8406' in str(holder.get(key, '')):
            del holder[key]
        if key == 'note' or key == 'description':
            text = str(holder.get(key, ''))
            if '8406' in text:
                del holder[key]

for img in bpy.data.images:
    base = Path(img.name).stem
    img.filepath = f'//{base}.png'
    img.filepath_raw = f'//{base}.png'

for _ in range(3):
    bpy.ops.outliner.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)

# Clean library/file metadata and orient camera on the room.
cam = bpy.data.objects.get('Camera')
if cam is None:
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.name = 'Camera'
    if cameras:
        cameras.objects.link(cam)
cam.location = Vector((5.4, -5.8, 5.2))
target = Vector((-0.2, 0.1, 1.0))
cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
cam.data.type = 'PERSP'
cam.data.lens = 35
scene.camera = cam

# Save editable template first (with ceiling/lights intact). Writing only the
# scene data-block strips UI/file-browser defaults that embed local user paths.
scene.render.filepath = '//render.png'
bpy.data.libraries.write(out_blend, {scene}, path_remap='RELATIVE', compress=False)
bpy.ops.export_scene.gltf(filepath=out_glb, export_format='GLB', export_yup=True)

mesh_count = sum(1 for o in bpy.data.objects if o.type == 'MESH')
poly_count = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
print(f'EXTRACTED meshes={mesh_count} polys={poly_count} images={[i.name for i in bpy.data.images]}')

# Hide ceiling slabs temporarily only for the cutaway preview thumbnail,
# using a fresh camera so no source shift/parent/rotation_mode interferes.
for o in bpy.data.objects:
    if o.name.split('.')[0] in ('Ceiling', 'Recess', 'Panel'):
        o.hide_render = True

preview_cam_data = bpy.data.cameras.new('PreviewCamera')
preview_cam = bpy.data.objects.new('PreviewCamera', preview_cam_data)
scene.collection.objects.link(preview_cam)
preview_cam_data.type = 'ORTHO'
preview_cam_data.ortho_scale = 10.6
preview_cam_data.clip_start = 0.1
preview_cam_data.clip_end = 200
preview_cam.location = Vector((5.8, -6.2, 9.5))
preview_target = Vector((0.0, 0.0, 0.85))
preview_cam.rotation_euler = (preview_target - preview_cam.location).to_track_quat('-Z', 'Y').to_euler()
scene.camera = preview_cam
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.light = 'STUDIO'
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = 'BOTH'
scene.display.shading.show_object_outline = True
scene.display.shading.object_outline_color = (0.28, 0.31, 0.33)
scene.render.resolution_x = 960
scene.render.resolution_y = 720
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.world = scene.world or bpy.data.worlds.new('PreviewWorld')
scene.world.color = (0.89, 0.92, 0.93)
scene.render.filepath = out_png
bpy.ops.render.render(write_still=True)
"""


def find_blender():
    env_path = os.environ.get('OPENZGCA_BLENDER')
    if env_path:
        return env_path
    default = Path(r'C:\Programs\Blender Foundation\Blender 5.2\blender.exe')
    if default.exists():
        return str(default)
    found = shutil.which('blender')
    if found:
        return found
    raise SystemExit('Blender executable not found. Set OPENZGCA_BLENDER.')


def check_glb(path: Path):
    import json
    raw = path.read_bytes()
    if len(raw) > 32 * 1024 * 1024:
        raise SystemExit(f'GLB too large: {len(raw)} bytes')
    if raw[:4] != b'glTF' or struct.unpack_from('<I', raw, 4)[0] != 2:
        raise SystemExit('Invalid glTF 2.0 header')
    declared = struct.unpack_from('<I', raw, 8)[0]
    if declared != len(raw):
        raise SystemExit('GLB length mismatch')
    json_len, json_type = struct.unpack_from('<II', raw, 12)
    if json_type != 0x4E4F534A:
        raise SystemExit('GLB missing JSON chunk')
    doc = json.loads(raw[20:20 + json_len].decode('utf-8'))
    tris = 0
    for mesh in doc.get('meshes', []):
        for prim in mesh.get('primitives', []):
            mode = prim.get('mode', 4)
            if mode not in (4, 5, 6):
                continue
            acc_idx = prim.get('indices', prim.get('attributes', {}).get('POSITION'))
            count = doc['accessors'][acc_idx]['count']
            tris += count // 3 if mode == 4 else max(0, count - 2)
    if tris <= 0 or tris > 500000:
        raise SystemExit(f'Unexpected triangle count: {tris}')
    print(f'GLB check OK: {len(raw)} bytes, {len(doc.get("meshes", []))} meshes, {tris} tris')
    def has_room_id(node):
        if isinstance(node, str):
            return '8406' in node
        if isinstance(node, dict):
            return any(has_room_id(k) or has_room_id(v) for k, v in node.items())
        if isinstance(node, list):
            return any(has_room_id(v) for v in node)
        return False
    if has_room_id(doc):
        raise SystemExit('GLB JSON contains room identifier 8406')


def check_blend(path: Path):
    import re
    import zlib
    data = path.read_bytes()
    # Blender compressed files use zstd or gzip depending on version.
    # Always inspect raw bytes too, and decompress gzip if present.
    blobs = [data]
    if data[:2] == b'\x1f\x8b':
        blobs.append(zlib.decompress(data, 16 + zlib.MAX_WBITS))
    else:
        assert data.startswith(b'BLENDER') or data.startswith(b'(\xb5/\xfd'), 'Unexpected blend header'
    for blob in blobs:
        lower = blob.lower()
        for needle in (b'users\\', b'c:\\projects\\', b'c:\\ldl\\'):
            if needle in lower:
                raise SystemExit(f'Blend contains forbidden bytes: {needle!r}')
        if re.search(rb'(?<!\d)8406(?!\d)', blob):
            raise SystemExit('Blend contains room identifier 8406')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=SOURCE_BLEND)
    args = parser.parse_args()
    if not args.source.exists():
        raise SystemExit(f'Source blend not found: {args.source}')

    blender = find_blender()
    PUBLIC_TEMPLATES.mkdir(parents=True, exist_ok=True)
    PREVIEW_WEBP.parent.mkdir(parents=True, exist_ok=True)

    out_glb = PUBLIC_TEMPLATES / 'meeting-c8.glb'
    out_zip = PUBLIC_TEMPLATES / 'meeting-c8.zip'

    with tempfile.TemporaryDirectory(prefix='oz-meeting-c8-') as tmp:
        tmp_dir = Path(tmp)
        script_file = tmp_dir / 'extract.py'
        script_file.write_text(BLENDER_SCRIPT, encoding='utf-8')
        out_blend = tmp_dir / 'template.blend'
        out_png = tmp_dir / 'preview.png'
        env = {
            **os.environ,
            'OZ_SOURCE_BLEND': str(args.source.resolve()),
            'OZ_OUT_BLEND': str(out_blend),
            'OZ_OUT_GLB': str(out_glb),
            'OZ_OUT_PNG': str(out_png),
        }
        proc = subprocess.run(
            [blender, '-b', '-Y', '--factory-startup', '--python-exit-code', '1', '-P', str(script_file)],
            env=env, capture_output=True, text=True, encoding='utf-8', errors='replace',
        )
        print(proc.stdout)
        if proc.returncode != 0:
            print(proc.stderr)
            raise SystemExit(proc.returncode)

        # Verify GLB and blend cleanliness.
        check_glb(out_glb)
        check_blend(out_blend)

        # Convert preview to WebP via Pillow.
        from PIL import Image
        with Image.open(out_png) as img:
            img.save(PREVIEW_WEBP, 'WEBP', quality=88, method=6)
        print(f'Preview saved: {PREVIEW_WEBP} ({PREVIEW_WEBP.stat().st_size} bytes)')

        # Package ZIP using standard kit scripts from asset-v1.zip.
        with zipfile.ZipFile(PUBLIC_TEMPLATES / 'asset-v1.zip') as generic:
            tools = {
                name: generic.read(name) for name in generic.namelist()
                if name in SCRIPTS or name.startswith(('alignment.', 'alignment-', 'licenses/'))
            }
            instructions = generic.read('README.md').decode('utf-8')

        guide = """# OpenZGCA C8 四楼会议室模板

将本包解压到新的共建子目录。把 `editable/template.blend` 复制到本包根目录，命名为 `work.blend`。仅编辑副本，保留原有的文件夹结构和模板。已有工程请先备份。

本模板由 C8 四楼会议室独立拆出，移除了门外走廊、工位与设备吊顶管线，仅保留会议室本体：
- `MeetingTable`：会议长桌（木纹饰面、桌腿与走线盖板）
- `ConferenceSeat`（×11）：会议座椅，可独立移动与旋转
- `MeetingDisplay`：壁挂展示屏组件
- 四面围墙与门窗（`DisplayWall`、`Return`、`WindowSill`/`NightPane`/`Mullion`/`CrossRail`/`Blind`、玻璃隔断 `Partition`/`Glazing`/`DoorPivot`/`Booking`）以及地板 `Carpet` 与吊顶 `Ceiling`

用于 3D 打印时可隐藏吊顶 `Ceiling`/`Recess`/`Panel`，保留四面墙体与门窗。在 `contribute.py` 旁新建 `asset.json`，从 `{"kind":"房间","spaceId":"","reference":"","note":""}` 开始。只填写本次共建的位置和编号，未知留空。先按下文说明在本机准备和预览，经用户明确同意后才上传。

"""
        guide += instructions.replace('工具包只含说明及脚本。', '')
        blend_bytes = out_blend.read_bytes()
        with zipfile.ZipFile(out_zip, 'w') as output:
            for name, content in {'README.md': guide.encode('utf-8'), 'editable/template.blend': blend_bytes, **tools}.items():
                output.writestr(zipfile.ZipInfo(name), content, compress_type=zipfile.ZIP_DEFLATED)
        print(f'ZIP saved: {out_zip} ({out_zip.stat().st_size} bytes)')


if __name__ == '__main__':
    main()
