"""Deterministic 2-panel (unmodeled/align) & 3-panel (modeled/review) view verifier + visibility gate."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def find_blender(explicit=None):
    if explicit:
        return str(explicit)
    found = shutil.which('blender')
    if found:
        return found
    for root in [os.getenv('ProgramFiles', ''), 'C:/Programs']:
        matches = sorted(Path(root).glob('Blender Foundation/Blender */blender.exe'))
        if matches:
            return str(matches[-1])
    raise SystemExit('Blender missing. Pass --blender PATH.')


BLENDER_SCRIPT = r"""
import argparse, json, math, sys
from pathlib import Path
import bpy
from mathutils import Vector, Euler
from bpy_extras.object_utils import world_to_camera_view

parser = argparse.ArgumentParser()
parser.add_argument('--cameras', required=True)
parser.add_argument('--out', required=True)
parser.add_argument('--stage', choices=('align', 'review'), required=True)
parser.add_argument('--base')
parser.add_argument('--patch')
parser.add_argument('--base-manifest')
parser.add_argument('--changes')
parser.add_argument('--width', type=int, default=960)
parser.add_argument('--height', type=int, default=540)
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])

out = Path(args.out).resolve()
out.mkdir(parents=True, exist_ok=True)
cam_spec = json.loads(Path(args.cameras).read_text(encoding='utf-8'))
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.cycles.transparent_max_bounces = 32
scene.render.resolution_x = args.width
scene.render.resolution_y = args.height
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
if not scene.world:
    scene.world = bpy.data.worlds.new('VerifyWorld')
scene.world.color = (0.58, 0.64, 0.72)

def ensure_light():
    if any(o.type == 'LIGHT' and not o.hide_render for o in scene.objects):
        return
    data = bpy.data.lights.new('VerifySun', 'SUN')
    data.energy = 2.6
    obj = bpy.data.objects.new('VerifySun', data)
    obj.rotation_euler = Euler((math.radians(52), 0.0, math.radians(38)), 'XYZ')
    scene.collection.objects.link(obj)

ensure_light()

def coll_names(obj):
    return {c.name for c in obj.users_collection}

def has_role(obj, roles):
    cur = obj
    while cur:
        if cur.name in roles or coll_names(cur).intersection(roles):
            return True
        cur = cur.parent
    return False

# Optionally import read-only base scene into Original_External for comparison without polluting work.blend.
if args.base and Path(args.base).is_file():
    existing = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(Path(args.base).resolve()))
    base_col = bpy.data.collections.new('__OZ_BASE_IMPORT__')
    scene.collection.children.link(base_col)
    for o in list(bpy.data.objects):
        if o not in existing:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            base_col.objects.link(o)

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

enhance_foliage_materials()

all_meshes = [o for o in scene.objects if o.type == 'MESH']
base_roles = {'Original', 'Context', '__OZ_BASE_IMPORT__', 'Shell', 'Openings'}
mod_roles = {'Added', 'Modified'}
removed_roles = {'Removed'}

has_layered = any(has_role(o, {'Original', 'Added', 'Modified'}) for o in all_meshes)
change_names = set()
if args.changes and Path(args.changes).is_file():
    ch = json.loads(Path(args.changes).read_text(encoding='utf-8'))
    change_names = set(ch.get('modifiedObjects') or [])

# Expand Scene Patch semantic IDs via base-manifest.json so AFTER renders hide replaced Original objects.
patched_node_names = set()
patched_semantic_ids = set()
if args.patch and Path(args.patch).is_file():
    patch_doc = json.loads(Path(args.patch).read_text(encoding='utf-8'))
    raw_ids = set()
    patch_op_aliases = {
        'REMOVE': 'REMOVE', 'DELETE': 'REMOVE', 'HIDE': 'REMOVE',
        'REPLACE': 'REPLACE', 'CUTOUT': 'REPLACE',
        'UPDATE_GEOMETRY': 'UPDATE_GEOMETRY', 'MODIFY': 'UPDATE_GEOMETRY',
    }
    for op in patch_doc.get('ops') or []:
        kind = patch_op_aliases.get(str(op.get('op') or op.get('action') or '').strip().upper())
        if kind not in ('REMOVE', 'REPLACE', 'UPDATE_GEOMETRY'):
            continue
        # Local polygon cutouts clip only a sub-region in Three.js; do not hide the whole mesh here.
        if op.get('targetPolygon') or op.get('polygon') or op.get('cutoutPolygon'):
            continue
        sid = op.get('targetSemanticId') or op.get('semanticId') or op.get('targetId')
        if sid:
            raw_ids.add(sid)
        for item in (op.get('targetSemanticIds') or op.get('semanticIds') or op.get('targetIds') or []):
            raw_ids.add(item)
    patched_semantic_ids.update(raw_ids)
    if args.base_manifest and Path(args.base_manifest).is_file():
        bm = json.loads(Path(args.base_manifest).read_text(encoding='utf-8'))
        groups = {g['semanticId']: g for g in (bm.get('semanticGroups') or [])}
        objs_by_id = {}
        for o in bm.get('objects') or []:
            objs_by_id.setdefault(o['semanticId'], []).append(o)
        stack = list(raw_ids)
        seen = set()
        while stack:
            sid = stack.pop()
            if sid in seen:
                continue
            seen.add(sid)
            patched_semantic_ids.add(sid)
            for o in objs_by_id.get(sid, []):
                if o.get('nodeName'):
                    patched_node_names.add(o['nodeName'])
            g = groups.get(sid)
            if g:
                patched_node_names.update(g.get('nodeNames') or [])
                stack.extend(g.get('leafIds') or [])
                stack.extend(g.get('children') or [])

def is_patched_original(obj):
    if obj.name in patched_node_names:
        return True
    sid = obj.get('semanticId')
    if sid and sid in patched_semantic_ids:
        return True
    for key in patched_semantic_ids:
        if obj.name.endswith('__' + key) or obj.name == key:
            return True
    return False

if has_layered:
    base_objs = [o for o in all_meshes if has_role(o, base_roles) or (has_role(o, removed_roles) and not has_role(o, mod_roles))]
    mod_objs = [o for o in all_meshes if has_role(o, mod_roles) or (o.name in change_names)]
    after_objs = [o for o in all_meshes if not has_role(o, removed_roles) and not (has_role(o, base_roles) and is_patched_original(o))]
else:
    base_objs = [o for o in all_meshes if o.name not in change_names]
    mod_objs = [o for o in all_meshes if o.name in change_names] or all_meshes
    after_objs = [o for o in all_meshes if not is_patched_original(o)]

def set_visible_set(visible_set):
    for o in all_meshes:
        o.hide_render = o not in visible_set

def make_cam(view):
    data = bpy.data.cameras.new(f"OZ_VERIFY_{view['viewId']}")
    data.type = 'PERSP'
    data.lens = float(view.get('focalMm', 26.0))
    data.sensor_width = float(view.get('sensorWidthMm', 36.0))
    data.clip_start = 0.05
    data.clip_end = 4000.0
    obj = bpy.data.objects.new(data.name, data)
    obj.location = Vector(view['location'])
    obj.rotation_euler = Euler(view['rotationEuler'], 'XYZ')
    scene.collection.objects.link(obj)
    return obj

def visibility_stats(cam, target_objs):
    if not target_objs:
        return dict(inFrustum=False, projectedAreaRatio=0.0, visibleRatio=0.0, occludedRatio=0.0, clipped=False, bbox2d=None)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    xs, ys = [], []
    clipped = False
    visible = total_pts = 0
    for obj in target_objs:
        corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        center = sum(corners, Vector()) / 8.0
        for pt in [*corners, center]:
            ndc = world_to_camera_view(scene, cam, pt)
            if ndc.z <= 0:
                clipped = True
                continue
            xs.append(ndc.x)
            ys.append(ndc.y)
            if ndc.x < 0 or ndc.x > 1 or ndc.y < 0 or ndc.y > 1:
                clipped = True
            total_pts += 1
            direction = pt - cam.matrix_world.translation
            dist = direction.length
            if dist <= 1e-4:
                continue
            hit = scene.ray_cast(deps, cam.matrix_world.translation, direction.normalized(), distance=max(0.01, dist - 0.05))
            if (not hit[0]) or hit[4].original == obj or hit[4].original in target_objs:
                visible += 1
    if not xs:
        return dict(inFrustum=False, projectedAreaRatio=0.0, visibleRatio=0.0, occludedRatio=1.0, clipped=True, bbox2d=None)
    x0, x1 = max(0.0, min(xs)), min(1.0, max(xs))
    y0, y1 = max(0.0, min(ys)), min(1.0, max(ys))
    area = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    in_frustum = area > 0.0
    vis_ratio = visible / total_pts if total_pts else 0.0
    bbox2d = [round(x0, 4), round(1.0 - y1, 4), round(x1, 4), round(1.0 - y0, 4)] if in_frustum else None
    return dict(
        inFrustum=in_frustum,
        projectedAreaRatio=round(area, 4),
        visibleRatio=round(vis_ratio, 4),
        occludedRatio=round(max(0.0, 1.0 - vis_ratio), 4),
        clipped=clipped,
        bbox2d=bbox2d,
    )

def bounds_of(objs):
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    if not pts:
        return Vector((0, 0, 0)), Vector((10, 10, 10))
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    return lo, hi

results = []
visible_targets_seen = set()

for view in cam_spec.get('views', []):
    cam = make_cam(view)
    scene.camera = cam
    target_ids = set(view.get('targetIds') or [])
    candidate_mods = [o for o in mod_objs if not target_ids or o.name in target_ids]
    set_visible_set(set(after_objs))
    stats = visibility_stats(cam, candidate_mods)
    mode = '2-panel'
    is_seam = view.get('role') == 'seam'
    min_area = 0.005 if is_seam else 0.015
    if args.stage == 'review' and stats['inFrustum'] and (stats['projectedAreaRatio'] >= min_area or is_seam):
        mode = '3-panel'
        if stats['visibleRatio'] >= 0.25:
            for o in candidate_mods:
                visible_targets_seen.add(o.name)

    base_png = out / f"{view['viewId']}__base.png"
    set_visible_set(set(base_objs))
    scene.render.filepath = str(base_png)
    bpy.ops.render.render(write_still=True)

    after_png = None
    if mode == '3-panel':
        after_png = out / f"{view['viewId']}__after.png"
        set_visible_set(set(after_objs))
        scene.render.filepath = str(after_png)
        bpy.ops.render.render(write_still=True)

    results.append({
        'viewId': view['viewId'],
        'role': view.get('role', 'target'),
        'framePath': view.get('framePath'),
        'frameIndex': view.get('frameIndex'),
        'timestampSec': view.get('timestampSec'),
        'focalMm': view.get('focalMm', 26.0),
        'reprojectionErrorPx': view.get('reprojectionErrorPx'),
        'mode': mode,
        'visibility': stats,
        'baseRender': str(base_png),
        'afterRender': str(after_png) if after_png else None,
        'targetNames': [o.name for o in candidate_mods],
    })

visibility_failures = []
auxiliary_renders = []
if args.stage == 'review' and mod_objs:
    unseen = [o for o in mod_objs if o.name not in visible_targets_seen]
    if unseen:
        visibility_failures = [o.name for o in unseen]
        lo, hi = bounds_of(unseen)
        center = (lo + hi) * 0.5
        span = max(2.0, (hi - lo).length)
        aux_data = bpy.data.cameras.new('OZ_AUX_CAM')
        aux_data.lens = 35.0
        aux_cam = bpy.data.objects.new('OZ_AUX_CAM', aux_data)
        aux_cam.location = center + Vector((span * 1.15, -span * 1.45, span * 0.9))
        aux_cam.rotation_euler = (center - aux_cam.location).to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(aux_cam)
        scene.camera = aux_cam
        set_visible_set(set(after_objs))
        aux_path = out / 'auxiliary__unseen_targets.png'
        scene.render.filepath = str(aux_path)
        bpy.ops.render.render(write_still=True)
        auxiliary_renders.append({'type': 'AUXILIARY', 'targets': visibility_failures, 'image': str(aux_path)})

# Render top-down orthographic overview for scene scope and relative object placement.
lo, hi = bounds_of(after_objs or all_meshes)
center = (lo + hi) * 0.5
extent = max(8.0, (hi.x - lo.x) * 1.25, (hi.y - lo.y) * 1.25 * (args.width / max(1, args.height)))
plan_data = bpy.data.cameras.new('OZ_OVERVIEW_PLAN')
plan_data.type = 'ORTHO'
plan_data.ortho_scale = extent
plan_data.clip_start = 0.1
plan_data.clip_end = 4000.0
plan_cam = bpy.data.objects.new('OZ_OVERVIEW_PLAN', plan_data)
plan_cam.location = Vector((center.x, center.y, hi.z + 80.0))
plan_cam.rotation_euler = Euler((0.0, 0.0, 0.0), 'XYZ')
scene.collection.objects.link(plan_cam)
scene.camera = plan_cam
set_visible_set(set(after_objs))
plan_path = out / 'overview-plan-raw.png'
scene.render.filepath = str(plan_path)
bpy.ops.render.render(write_still=True)

meta = {
    'stage': args.stage,
    'hasLayeredCollections': has_layered,
    'views': results,
    'visibilityFailures': visibility_failures,
    'auxiliaryRenders': auxiliary_renders,
    'overviewRaw': str(plan_path),
    'overviewOrthoScale': round(float(extent), 3),
    'overviewCenter': [round(float(center.x), 3), round(float(center.y), 3)],
    'modifiedObjects': [
        {'name': o.name, 'center': [
            round(float(sum((o.matrix_world @ Vector(c)).x for c in o.bound_box) / 8.0), 3),
            round(float(sum((o.matrix_world @ Vector(c)).y for c in o.bound_box) / 8.0), 3),
        ]}
        for o in mod_objs[:30]
    ],
}
(out / '_blender_verify.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding='utf-8')
"""


def compose_panels(out_dir, meta, cameras_dir, prev_dir=None, version_label='dev'):
    import cv2
    import numpy as np

    def read_img(p):
        if not p or not Path(p).is_file():
            return None
        return cv2.imdecode(np.fromfile(str(p), dtype=np.uint8), cv2.IMREAD_COLOR)

    def save_img(p, img):
        ok, data = cv2.imencode(Path(p).suffix, img)
        if ok:
            data.tofile(str(p))

    def make_tile(img, w, h, label):
        canvas = np.full((h + 40, w, 3), 26, dtype=np.uint8)
        if img is None:
            cv2.putText(canvas, 'MISSING IMAGE', (20, h // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (80, 120, 230), 2, cv2.LINE_AA)
        else:
            ih, iw = img.shape[:2]
            scale = min(w / iw, h / ih)
            nw, nh = max(1, round(iw * scale)), max(1, round(ih * scale))
            x, y = (w - nw) // 2, (h - nh) // 2
            canvas[y:y + nh, x:x + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
        cv2.putText(canvas, label[:96], (10, h + 27), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (235, 235, 235), 1, cv2.LINE_AA)
        return canvas

    def resolve_frame(frame_path):
        if not frame_path:
            return None
        fp = Path(frame_path)
        if fp.is_file():
            return fp
        rel = cameras_dir / frame_path
        return rel if rel.is_file() else None

    pack_dir = out_dir / 'verifier-pack'
    pack_dir.mkdir(parents=True, exist_ok=True)
    panel_records = []
    regressed_views = []

    for view in meta['views']:
        vid = view['viewId']
        mode = view['mode']
        real_path = resolve_frame(view.get('framePath'))
        real_img = read_img(real_path)
        base_img = read_img(view.get('baseRender'))
        after_img = read_img(view.get('afterRender'))
        stamp = f"#{view.get('frameIndex', '?')} {view.get('timestampSec', '?')}s {view.get('focalMm', '?')}mm err={view.get('reprojectionErrorPx', '?')}px"

        if mode == '3-panel':
            role_tag = 'SEAM | ' if view.get('role') == 'seam' else ''
            strip = np.hstack([
                make_tile(real_img, 640, 360, f"{vid} | {role_tag}REAL FRAME | {stamp}"),
                make_tile(base_img, 640, 360, f"{vid} | {role_tag}BEFORE (ORIGINAL BASE)"),
                make_tile(after_img, 640, 360, f"{vid} | {role_tag}AFTER ({version_label})"),
            ])
            panel_path = out_dir / f"{vid}-3panel.png"
            save_img(panel_path, strip)
            # Pack a <=1280px-wide JPEG copy to keep subagent context small.
            pw = min(1280, strip.shape[1])
            ph = round(strip.shape[0] * pw / strip.shape[1])
            save_img(pack_dir / f"{vid}-3panel.jpg", cv2.resize(strip, (pw, ph), interpolation=cv2.INTER_AREA))

            # Optional ROI zoom 3-panel when bbox2d is available.
            zoom_path = None
            bbox = (view.get('visibility') or {}).get('bbox2d')
            if bbox and real_img is not None and base_img is not None and after_img is not None:
                def crop(im):
                    h, w = im.shape[:2]
                    x0, y0 = max(0, int((bbox[0] - 0.05) * w)), max(0, int((bbox[1] - 0.05) * h))
                    x1, y1 = min(w, int((bbox[2] + 0.05) * w)), min(h, int((bbox[3] + 0.05) * h))
                    return im[y0:max(y0 + 16, y1), x0:max(x0 + 16, x1)]
                zoom = np.hstack([
                    make_tile(crop(real_img), 420, 320, f"{vid} ROI | REAL"),
                    make_tile(crop(base_img), 420, 320, f"{vid} ROI | BEFORE"),
                    make_tile(crop(after_img), 420, 320, f"{vid} ROI | AFTER"),
                ])
                zoom_path = str(out_dir / f"{vid}-roi-3panel.png")
                save_img(zoom_path, zoom)
        else:
            strip = np.hstack([
                make_tile(real_img, 640, 360, f"{vid} | REAL FRAME | {stamp}"),
                make_tile(base_img, 640, 360, f"{vid} | ORIGINAL BASE (2-PANEL ALIGN)"),
            ])
            panel_path = out_dir / f"{vid}-2panel.png"
            save_img(panel_path, strip)
            pw = min(1280, strip.shape[1])
            ph = round(strip.shape[0] * pw / strip.shape[1])
            save_img(pack_dir / f"{vid}-2panel.jpg", cv2.resize(strip, (pw, ph), interpolation=cv2.INTER_AREA))
            zoom_path = None

        regression_path = None
        if prev_dir and after_img is not None:
            prev_path = Path(prev_dir) / f"{vid}__after.png"
            if not prev_path.is_file():
                prev_path = Path(prev_dir) / f"{vid}__base.png"
            prev_img = read_img(prev_path)
            if prev_img is not None:
                reg = np.hstack([
                    make_tile(real_img, 640, 360, f"{vid} | REAL FRAME"),
                    make_tile(prev_img, 640, 360, f"{vid} | PREVIOUS"),
                    make_tile(after_img, 640, 360, f"{vid} | CURRENT ({version_label})"),
                ])
                regression_path = str(out_dir / f"{vid}-regression-3panel.png")
                save_img(regression_path, reg)
                if real_img is not None:
                    r_small = cv2.resize(real_img, (320, 180)).astype(np.float32)
                    p_diff = float(np.abs(cv2.resize(prev_img, (320, 180)).astype(np.float32) - r_small).mean())
                    c_diff = float(np.abs(cv2.resize(after_img, (320, 180)).astype(np.float32) - r_small).mean())
                    if c_diff > p_diff + 1.5:
                        regressed_views.append({'viewId': vid, 'prevDiff': round(p_diff, 2), 'currDiff': round(c_diff, 2)})

        panel_records.append({
            **view,
            'panelImage': str(panel_path),
            'roiZoomImage': zoom_path,
            'regressionImage': regression_path,
        })

    # Annotate top-down overview plan with north arrow, scale bar, and numbered object markers.
    plan = read_img(meta.get('overviewRaw'))
    plan_out = out_dir / 'overview-plan.png'
    if plan is not None:
        h, w = plan.shape[:2]
        # North arrow
        cv2.arrowedLine(plan, (w - 54, 88), (w - 54, 30), (20, 200, 160), 3, tipLength=0.35)
        cv2.putText(plan, 'N', (w - 62, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (20, 200, 160), 2, cv2.LINE_AA)
        # Scale bar
        ortho = float(meta.get('overviewOrthoScale') or 20.0)
        px_per_m = w / max(1.0, ortho)
        bar_m = 5 if ortho < 40 else (10 if ortho < 90 else 20)
        bar_px = max(30, min(w // 3, int(bar_m * px_per_m)))
        cv2.line(plan, (24, h - 28), (24 + bar_px, h - 28), (255, 255, 255), 4)
        cv2.putText(plan, f'{bar_m} m', (24, h - 38), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2, cv2.LINE_AA)
        cx, cy = meta.get('overviewCenter', [0.0, 0.0])
        for idx, obj in enumerate(meta.get('modifiedObjects') or [], 1):
            ox, oy = obj['center']
            u = int(w * 0.5 + (ox - cx) * px_per_m)
            v = int(h * 0.5 - (oy - cy) * px_per_m)
            if 10 <= u < w - 10 and 10 <= v < h - 10:
                cv2.circle(plan, (u, v), 11, (20, 90, 240), -1)
                cv2.putText(plan, str(idx), (u - 5, v + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
        save_img(plan_out, plan)
        save_img(pack_dir / 'overview-plan.jpg', cv2.resize(plan, (min(1280, w), round(h * min(1280, w) / w)), interpolation=cv2.INTER_AREA))

    prompt_lines = [
        '# 独立视觉核验任务（只读盲审）',
        '',
        '你是一个独立于建模者的评审员。仅依据以下拼图、俯视图和客观指标逐机位打 PASS / WARN / FAIL：',
        '- **2-panel（未建模区域/对齐门禁）**：左=实景高清原帧，右=线上原始底模同机位。重点检查地平线、建筑竖向边缘透视、固定锚点对齐、焦距一致性和底模贴图完整性。',
        '- **3-panel（已建模区域）**：左=实景高清原帧，中=原始底模改前，右=修改后模型。重点检查对象身份区分、朝向与左右/前后关系、与原几何平行贴合、车道/人行道占道、是否退化以及估测部分标注。',
        '- 如无法读取图片像素，必须将 `checks.visual` 设为 `pending_visual_review`，严禁凭数值指标判通过。',
        '',
        '输出 JSON 到 `qa-report.json`，字段包含：`schemaVersion: 1`, `verifierMode: "subagent"|"self"`, `checks: {geometry, file, visual, human}`, `alignmentViews`, `reviewViews`, `blockers`, `warnings`, `summary`。',
        '',
        f"本轮阶段: `{meta['stage']}` | 机位数: `{len(panel_records)}` | 可见性失败目标: `{meta.get('visibilityFailures', [])}` | 退化机位: `{[r['viewId'] for r in regressed_views]}`",
    ]
    (pack_dir / 'verifier-prompt.md').write_text('\n'.join(prompt_lines) + '\n', encoding='utf-8')

    report = {
        'schemaVersion': 1,
        'stage': meta['stage'],
        'hasLayeredCollections': meta['hasLayeredCollections'],
        'views': panel_records,
        'visibilityFailures': meta.get('visibilityFailures', []),
        'auxiliaryRenders': meta.get('auxiliaryRenders', []),
        'regressedViews': regressed_views,
        'overviewPlan': str(plan_out) if plan is not None else None,
        'verifierPack': str(pack_dir),
        'gateStatus': 'FAIL_VISIBILITY' if meta.get('visibilityFailures') else 'READY_FOR_VERIFIER',
    }
    (out_dir / 'view-verify.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    return report


def run(args):
    blender = find_blender(args.blender)
    out_dir = args.out.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', suffix='.py', delete=False, encoding='utf-8') as tf:
        tf.write(BLENDER_SCRIPT)
        script_path = Path(tf.name)
    try:
        cmd = [
            blender, '-b', '--factory-startup', '-Y', str(args.blend.resolve()),
            '--python-exit-code', '1', '-P', str(script_path), '--',
            '--cameras', str(args.cameras.resolve()),
            '--out', str(out_dir),
            '--stage', args.stage,
            '--width', str(args.width),
            '--height', str(args.height),
        ]
        if args.base:
            cmd.extend(['--base', str(args.base.resolve())])
        if args.patch:
            cmd.extend(['--patch', str(args.patch.resolve())])
        if args.base_manifest:
            cmd.extend(['--base-manifest', str(args.base_manifest.resolve())])
        if args.changes:
            cmd.extend(['--changes', str(args.changes.resolve())])
        subprocess.run(cmd, check=True)
    finally:
        script_path.unlink(missing_ok=True)
    meta = json.loads((out_dir / '_blender_verify.json').read_text(encoding='utf-8'))
    report = compose_panels(out_dir, meta, args.cameras.resolve().parent, args.prev, args.version_label)
    print(json.dumps({
        'ok': True,
        'stage': report['stage'],
        'gateStatus': report['gateStatus'],
        'views': [(v['viewId'], v['mode']) for v in report['views']],
        'visibilityFailures': report['visibilityFailures'],
        'overviewPlan': report['overviewPlan'],
        'verifierPack': report['verifierPack'],
    }, ensure_ascii=False))
    if report['visibilityFailures']:
        raise SystemExit(2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage', choices=('align', 'review'), required=True)
    parser.add_argument('--cameras', type=Path, required=True)
    parser.add_argument('--blend', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--base', type=Path)
    parser.add_argument('--patch', type=Path)
    parser.add_argument('--base-manifest', type=Path)
    parser.add_argument('--prev', type=Path)
    parser.add_argument('--changes', type=Path)
    parser.add_argument('--blender')
    parser.add_argument('--width', type=int, default=960)
    parser.add_argument('--height', type=int, default=540)
    parser.add_argument('--version-label', default='dev')
    run(parser.parse_args())
