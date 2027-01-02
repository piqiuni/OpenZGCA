"""Automated spatial, layer-integrity, functional-clearance, seam-blending, and patch-ID checks."""
import argparse
import difflib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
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


INSPECT_SCRIPT = r"""
import json, sys
from pathlib import Path
import bpy
from mathutils import Vector

out_json = Path(sys.argv[sys.argv.index('--') + 1])
scene = bpy.context.scene
bpy.context.view_layer.update()

def role_of(obj):
    roles = {'Original', 'Context', 'Added', 'Modified', 'Removed', 'Reference', 'Structure', 'Movable', 'Equipment', 'Environment'}
    cur = obj
    while cur:
        for c in cur.users_collection:
            if c.name in roles:
                return c.name
        if cur.name in roles:
            return cur.name
        cur = cur.parent
    return 'Unassigned'

objects = []
for obj in scene.objects:
    if obj.type != 'MESH':
        continue
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    lo = [min(p[i] for p in corners) for i in range(3)]
    hi = [max(p[i] for p in corners) for i in range(3)]
    mats = [s.material for s in obj.material_slots if s.material]
    has_tex = any(
        m.node_tree and any(n.type == 'TEX_IMAGE' and n.image for n in m.node_tree.nodes)
        for m in mats
    )
    has_uv = bool(obj.data and obj.data.uv_layers and len(obj.data.uv_layers) > 0)
    objects.append({
        'name': obj.name,
        'role': role_of(obj),
        'parent': obj.parent.name if obj.parent else None,
        'semanticId': str(obj.get('semanticId') or '') or None,
        'bounds': [round(v, 4) for v in (*lo, *hi)],
        'materials': len(mats),
        'hasTexture': has_tex,
        'hasUV': has_uv,
    })

out_json.write_text(json.dumps({'objects': objects}, ensure_ascii=False, indent=2), encoding='utf-8')
"""


def point_in_tri_2d(px, pz, tri):
    x1, z1, x2, z2, x3, z3 = tri[:6]
    d1 = (px - x2) * (z1 - z2) - (x1 - x2) * (pz - z2)
    d2 = (px - x3) * (z2 - z3) - (x2 - x3) * (pz - z3)
    d3 = (px - x1) * (z3 - z1) - (x3 - x1) * (pz - z1)
    has_neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    has_pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (has_neg and has_pos)


def aabb_overlap(a, b, tol=0.02):
    return (
        a[0] < b[3] - tol and a[3] > b[0] + tol and
        a[1] < b[4] - tol and a[4] > b[1] + tol and
        a[2] < b[5] - tol and a[5] > b[2] + tol
    )


def inspect_glb(glb_path):
    data = Path(glb_path).read_bytes()
    if len(data) < 20 or data[:4] != b'glTF':
        return {'ok': False, 'error': 'Invalid GLB header'}
    length = int.from_bytes(data[12:16], 'little')
    doc = json.loads(data[20:20 + length].decode('utf-8'))
    nodes = [n.get('name', '') for n in doc.get('nodes', [])]
    meshes = doc.get('meshes', [])
    images = doc.get('images', [])
    has_uv = any('TEXCOORD_0' in p.get('attributes', {}) for m in meshes for p in m.get('primitives', []))
    return {
        'ok': True,
        'nodes': nodes,
        'meshCount': len(meshes),
        'materialCount': len(doc.get('materials', [])),
        'imageCount': len(images),
        'hasUV': has_uv,
    }


def blender_bounds_to_three(b):
    # Blender (x, y, z) -> Three.js (x, z, -y)
    return [b[0], b[2], -b[4], b[3], b[5], -b[1]]


def xz_overlap_area(a, b):
    ox = max(0.0, min(a[3], b[3]) - max(a[0], b[0]))
    oz = max(0.0, min(a[5], b[5]) - max(a[2], b[2]))
    return ox * oz


PATCH_OP_ALIASES = {
    'REMOVE': 'REMOVE', 'DELETE': 'REMOVE', 'HIDE': 'REMOVE',
    'REPLACE': 'REPLACE', 'CUTOUT': 'REPLACE',
    'TRANSFORM': 'TRANSFORM', 'MOVE': 'TRANSFORM',
    'UPDATE_MATERIAL': 'UPDATE_MATERIAL', 'MATERIAL': 'UPDATE_MATERIAL',
    'UPDATE_GEOMETRY': 'UPDATE_GEOMETRY', 'MODIFY': 'UPDATE_GEOMETRY',
}


def _poly_xz(poly):
    pts = []
    for p in poly:
        if isinstance(p, dict):
            pts.append((float(p['x']), float(p['z'])))
        elif len(p) >= 3:
            pts.append((float(p[0]), float(p[2])))
        else:
            pts.append((float(p[0]), float(p[1])))
    return pts


def expand_patch_targets(patch, manifest):
    raw_ids = set()
    cutout_bounds = []
    for op in (patch or {}).get('ops') or []:
        kind = PATCH_OP_ALIASES.get(str(op.get('op') or op.get('action') or '').strip().upper())
        if kind not in ('REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY'):
            continue
        sid = op.get('targetSemanticId') or op.get('semanticId') or op.get('targetId')
        if sid:
            raw_ids.add(sid)
        for item in (op.get('targetSemanticIds') or op.get('semanticIds') or op.get('targetIds') or []):
            raw_ids.add(item)
        tbounds = op.get('targetBounds') or op.get('bounds')
        tpoly = op.get('targetPolygon') or op.get('polygon') or op.get('cutoutPolygon')
        if tbounds:
            cutout_bounds.append(tbounds)
        elif tpoly:
            xz = _poly_xz(tpoly)
            if xz:
                xs = [p[0] for p in xz]
                zs = [p[1] for p in xz]
                cutout_bounds.append([min(xs), -5.0, min(zs), max(xs), 5.0, max(zs)])
    patched_ids = set(raw_ids)
    patched_nodes = set()
    if manifest:
        groups = {g['semanticId']: g for g in (manifest.get('semanticGroups') or [])}
        objs_by_id = {}
        for o in manifest.get('objects') or []:
            objs_by_id.setdefault(o['semanticId'], []).append(o)
        stack = list(raw_ids)
        seen = set()
        while stack:
            sid = stack.pop()
            if sid in seen:
                continue
            seen.add(sid)
            patched_ids.add(sid)
            for o in objs_by_id.get(sid, []):
                if o.get('nodeName'):
                    patched_nodes.add(o['nodeName'])
            g = groups.get(sid)
            if g:
                patched_nodes.update(g.get('nodeNames') or [])
                stack.extend(g.get('leafIds') or [])
                stack.extend(g.get('children') or [])
    return raw_ids, patched_ids, patched_nodes, cutout_bounds


def validate(args):
    blender = find_blender(args.blender)
    with tempfile.NamedTemporaryFile('w', suffix='.py', delete=False, encoding='utf-8') as sf, \
         tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as jf:
        sf.write(INSPECT_SCRIPT)
        script_path, json_path = Path(sf.name), Path(jf.name)
    try:
        subprocess.run([
            blender, '-b', '--factory-startup', '-Y', str(args.blend.resolve()),
            '--python-exit-code', '1', '-P', str(script_path), '--', str(json_path),
        ], check=True)
        scene_data = json.loads(json_path.read_text(encoding='utf-8'))
    finally:
        script_path.unlink(missing_ok=True)
        json_path.unlink(missing_ok=True)

    objs = scene_data['objects']
    errors, warnings = [], []
    added = [o for o in objs if o['role'] in ('Added', 'Modified')]
    originals = [o for o in objs if o['role'] == 'Original']
    context_objs = [o for o in objs if o['role'] in ('Context', 'Reference')]

    manifest = json.loads(args.base_manifest.read_text(encoding='utf-8')) if args.base_manifest and args.base_manifest.is_file() else None
    patch = json.loads(args.patch.read_text(encoding='utf-8')) if args.patch and args.patch.is_file() else None
    asset = json.loads(args.asset.read_text(encoding='utf-8-sig')) if args.asset and args.asset.is_file() else None
    placement = json.loads(args.placement.read_text(encoding='utf-8-sig')) if args.placement and args.placement.is_file() else None

    # 1. Incremental GLB purity & texture integrity.
    glb_info = None
    if args.glb and args.glb.is_file():
        glb_info = inspect_glb(args.glb)
        if not glb_info.get('ok'):
            errors.append(f"GLB 校验失败: {glb_info.get('error')}")
        else:
            leaked = [
                o['name'] for o in (originals + context_objs)
                if o['name'] in set(glb_info['nodes'])
            ]
            if leaked and added:
                errors.append(f"增量 GLB 混入了只读底模/上下文对象: {leaked[:8]}")
            if any(o['hasTexture'] for o in (added or objs)) and glb_info['imageCount'] == 0:
                errors.append('源工程含贴图，但导出的 GLB 丢失了全部贴图')
            if not glb_info['hasUV']:
                warnings.append('导出的 GLB 缺少 TEXCOORD_0 UV 坐标')

    # 1b. Guard against repackaging bulk original base-scene vegetation into Added/Modified.
    bulk_veg_sids = set()
    if manifest:
        for o in manifest.get('objects') or []:
            sid = str(o.get('semanticId') or '')
            if (o.get('layer') == 'Landscape' and o.get('kind') in ('leaf', 'willow', 'bark', 'shade')
                    and any(tok in sid for tok in ('|leaf', '|bark', '|willow', '|shade'))):
                bulk_veg_sids.add(sid)
    raw_patch_ids, patched_ids, patched_nodes, cutout_bounds = expand_patch_targets(patch, manifest)
    repackaged_veg = []
    for o in added:
        sid = str(o.get('semanticId') or '')
        if re.match(r'^(Original|Context)__.*_(leaf|bark|willow|shade)$', o['name']) or \
                re.search(r'\|(leaf|bark|willow|shade)$', sid) or \
                (sid and sid in bulk_veg_sids and sid not in raw_patch_ids):
            repackaged_veg.append(o['name'])
    if repackaged_veg:
        errors.append(
            "检测到整片原始底模植被被放入 Added/Modified："
            "原站已有树木的材质恢复仅用于 Original/Context 本地审核渲染，"
            "严禁将整片原始树木重新打包上传覆盖线上高质量植被"
            f"（仅实际新增或单株调整的行道树/绿篱/灌木放入 Added/Modified）: {repackaged_veg[:8]}"
        )
    untextured_foliage = [
        o['name'] for o in added
        if re.search(r'(leaf|canopy|foliage|crown|shrub|hedge)', o['name'], re.I) and not o.get('hasTexture')
    ]
    if untextured_foliage:
        warnings.append(
            "检测到新增/修改的树冠或灌木缺少贴图，建议直接复用底模 Mat_leaf（OZ_PUBLIC_BASE_leaf）与 Color 顶点色以保留透明镂空: "
            f"{untextured_foliage[:8]}"
        )

    # 2. World coordinate & baseVersion validation.
    coord_check = {'coordinateSpace': None, 'ok': True, 'baseVersionMatch': None}
    if manifest:
        coord_space = (placement or {}).get('coordinateSpace') or (asset or {}).get('coordinateSpace') or 'world'
        coord_check['coordinateSpace'] = coord_space
        declared_base = (placement or {}).get('baseVersion') or (asset or {}).get('baseVersion') or (patch or {}).get('baseVersion')
        if declared_base:
            match = declared_base == manifest.get('baseVersion')
            coord_check['baseVersionMatch'] = match
            if not match:
                warnings.append(f"声明的 baseVersion ({declared_base}) 与当前底模 ({manifest.get('baseVersion')}) 不一致，请复核语义 ID 与接缝")
        if (coord_space == 'world' or originals) and added and manifest.get('contextBounds'):
            cb = manifest['contextBounds']
            eb = manifest.get('editBounds') or cb
            all_b = [blender_bounds_to_three(o['bounds']) for o in added]
            lo = [min(b[i] for b in all_b) for i in range(3)]
            hi = [max(b[i] for b in all_b) for i in range(3)]
            out_of_ctx = hi[0] < cb[0] or lo[0] > cb[3] or hi[2] < cb[2] or lo[2] > cb[5]
            near_origin = abs((lo[0] + hi[0]) * 0.5) < 1.5 and abs((lo[2] + hi[2]) * 0.5) < 1.5
            edit_has_origin = eb[0] <= 0 <= eb[3] and eb[2] <= 0 <= eb[5]
            if out_of_ctx:
                coord_check['ok'] = False
                errors.append(f"world 坐标下新增/修改对象超出 contextBounds {cb}: 实测 {lo + hi}")
            elif near_origin and not edit_has_origin:
                coord_check['ok'] = False
                errors.append('新增/修改对象似乎被移回世界原点 [0,0,0]，但 editBounds 不包含原点；请保持底模世界坐标')

    # 3. Patch schema & semantic ID validation.
    invalid_patch_ids = []
    raw_patch_ids, patched_ids, patched_nodes, cutout_bounds = expand_patch_targets(patch, manifest)
    if patch:
        valid_ops = {'ADD', 'REMOVE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY',
                     'CREATE', 'INSERT', 'HIDE', 'DELETE', 'CUTOUT', 'CLIP', 'MODIFY', 'BLEND'}
        valid_conn_kinds = {
            'sidewalk', 'sidewalk-curb', 'footway', 'walkway', 'pave', 'paving', 'plaza', 'pedestrian',
            'curb', 'kerb', 'curb-ramp', 'kerb-extension', 'ramp', 'apron-ramp',
            'road', 'street', 'asphalt', 'crossing', 'zebra', 'driveway', 'traffic-circle', 'circle', 'lane', 'carriageway',
            'stair', 'stair-apron', 'apron', 'landing', 'steps', 'skywalk', 'escalator',
            'roof', 'roof-structure', 'pergola', 'beam', 'beams', 'canopy', 'parapet', 'coping',
            'facade', 'wall', 'gate', 'gate-entrance', 'pillar', 'pillars', 'bollard', 'bollards', 'structure', 'building', 'entrance',
            'landscape', 'lawn', 'planter', 'garden', 'bed', 'hedge', 'tree', 'vegetation', 'green',
            'other', 'seam', 'transition', 'connection', 'elevation', 'material', 'geometry', 'blend',
        }
        if patch.get('schemaVersion') not in (None, 1) or not isinstance(patch.get('ops'), list):
            errors.append('patch.json 结构无效：schemaVersion 必须为 1（或省略）且 ops 必须是数组')
        else:
            for idx, op in enumerate(patch.get('ops') or []):
                if not isinstance(op, dict):
                    errors.append(f'patch.json ops[{idx}] 必须是对象')
                    continue
                op_name = str(op.get('op') or '').strip().upper()
                if op_name not in valid_ops:
                    errors.append(f"patch.json ops[{idx}].op \"{op.get('op')}\" 不受支持")
                poly = op.get('targetPolygon') or op.get('polygon') or op.get('cutoutPolygon')
                if poly is not None and (not isinstance(poly, list) or len(poly) < 3):
                    errors.append(f'patch.json ops[{idx}].targetPolygon 至少需要 3 个顶点')
                has_target = any(op.get(k) for k in (
                    'targetSemanticId', 'semanticId', 'targetId',
                    'targetSemanticIds', 'semanticIds', 'targetIds',
                    'targetPart', 'part', 'targetBounds', 'bounds',
                    'targetPolygon', 'polygon', 'cutoutPolygon',
                ))
                if op_name in ('REMOVE', 'HIDE', 'DELETE', 'REPLACE', 'TRANSFORM', 'UPDATE_MATERIAL', 'UPDATE_GEOMETRY', 'CUTOUT', 'CLIP', 'MODIFY') and not has_target:
                    errors.append(f'patch.json ops[{idx}] ({op_name}) 缺少目标字段')
            raw_conns = patch.get('blendedConnections')
            if isinstance(raw_conns, list):
                for idx, conn in enumerate(raw_conns):
                    if not isinstance(conn, dict):
                        continue
                    rk = conn.get('kind') or conn.get('role') or conn.get('type')
                    if isinstance(rk, str) and rk.strip() and rk.strip().lower() not in valid_conn_kinds:
                        errors.append(f"patch.json blendedConnections[{idx}].kind \"{rk}\" 不受支持")
        if patch.get('schemaVersion') in (None, 1) and isinstance(patch.get('ops'), list) and manifest:
            valid_ids = {o['semanticId'] for o in (manifest.get('objects') or [])} | \
                {g['semanticId'] for g in (manifest.get('semanticGroups') or [])}
            for sid in sorted(raw_patch_ids):
                if sid not in valid_ids:
                    suggestions = difflib.get_close_matches(sid, sorted(valid_ids), n=3, cutoff=0.4)
                    invalid_patch_ids.append({'id': sid, 'suggestions': suggestions})
            if invalid_patch_ids:
                errors.append(f"patch.json 存在无效语义 ID（请先运行 contribute.py list-ids）: {invalid_patch_ids}")

    # 4. Functional occupancy & floating check against base-manifest.json (Blender XY -> Three XZ: z_three = -y_blender).
    road_intrusions = []
    floating = []
    if manifest:
        road_tris = (manifest.get('zones') or {}).get('road') or []
        pave_tris = (manifest.get('zones') or {}).get('pave') or []
        for obj in added:
            lo_x, lo_y, lo_z, hi_x, hi_y, hi_z = obj['bounds']
            cx, cz = (lo_x + hi_x) * 0.5, -((lo_y + hi_y) * 0.5)
            height = hi_z - lo_z
            if height >= 0.25 and any(point_in_tri_2d(cx, cz, tri) for tri in road_tris):
                road_intrusions.append(obj['name'])
            ground_candidates = [tri[6] for tri in (*road_tris, *pave_tris) if len(tri) >= 7 and point_in_tri_2d(cx, cz, tri)]
            if ground_candidates:
                support = max(ground_candidates)
                if lo_z - support > 0.08:
                    floating.append({'name': obj['name'], 'gapMeters': round(lo_z - support, 3)})
        if road_intrusions:
            errors.append(f"静态对象侵占机动车道: {road_intrusions}")
        if floating:
            warnings.append(f"检测到悬空对象（>8cm）: {floating}")

    # 5. Unpatched interpenetration & coplanar Z-fighting check between Added/Modified and Original meshes.
    node_to_sid = {o['nodeName']: o['semanticId'] for o in ((manifest or {}).get('objects') or []) if o.get('nodeName')}
    def is_orig_patched(orig):
        if orig['name'] in patched_nodes:
            return True
        sid = orig.get('semanticId') or node_to_sid.get(orig['name'])
        if sid and sid in patched_ids:
            return True
        return any(orig['name'].endswith('__' + pid) for pid in patched_ids)

    overlaps = []
    z_fighting = []
    for a in added:
        ab = blender_bounds_to_three(a['bounds'])
        ah = ab[4] - ab[1]
        for b in originals:
            if is_orig_patched(b):
                continue
            bb = blender_bounds_to_three(b['bounds'])
            bh = bb[4] - bb[1]
            orig_sid = b.get('semanticId') or node_to_sid.get(b['name']) or b['name']
            covered_by_cut = any(xz_overlap_area(ab, cb) > 0.1 and aabb_overlap(ab, cb, tol=0.0) for cb in cutout_bounds)
            if ah < 0.35 and bh < 0.35 and abs(ab[4] - bb[4]) < 0.015:
                area = xz_overlap_area(ab, bb)
                if area > 0.1 and not covered_by_cut:
                    z_fighting.append({'added': a['name'], 'originalSemanticId': orig_sid, 'overlapSqM': round(area, 2), 'topDeltaM': round(abs(ab[4] - bb[4]), 4)})
                continue
            if ah < 0.15 or bh < 0.15:
                continue
            if aabb_overlap(a['bounds'], b['bounds'], tol=0.05) and not covered_by_cut:
                overlaps.append({'added': a['name'], 'original': b['name'], 'originalSemanticId': orig_sid})
    if overlaps:
        warnings.append(f"新增对象与未被 patch 替换的底模存在重叠，请补充 patch.json 语义 ID 或复核穿插: {overlaps[:8]}")
    if z_fighting:
        warnings.append(f"检测到共面 Z-fighting 风险（需用 targetPolygon 切洞或替换语义 ID）: {z_fighting[:8]}")

    # 6. Connection-zone / seam continuity check against base-manifest.json connectionZones.
    step_discontinuities = []
    checked_connections = 0
    if manifest and manifest.get('connectionZones'):
        flat_added = [o for o in added if (o['bounds'][5] - o['bounds'][2]) < 0.65]
        for cz in manifest['connectionZones']:
            cb = cz.get('bounds')
            if not cb or cz['semanticId'] in patched_ids:
                continue
            c_top = (cz.get('elevation') or {}).get('maxY', cb[4])
            for o in flat_added:
                ab = blender_bounds_to_three(o['bounds'])
                pad_cb = [cb[0] - 0.35, cb[1] - 0.5, cb[2] - 0.35, cb[3] + 0.35, cb[4] + 0.5, cb[5] + 0.35]
                if not aabb_overlap(ab, pad_cb, tol=-0.01):
                    continue
                checked_connections += 1
                step = abs(ab[4] - c_top)
                if 0.05 < step <= 0.45 and cz.get('role') in ('sidewalk-curb', 'road', 'stair-apron'):
                    step_discontinuities.append({
                        'added': o['name'],
                        'connectionSemanticId': cz['semanticId'],
                        'role': cz.get('role'),
                        'stepMeters': round(step, 3),
                    })
        if step_discontinuities:
            warnings.append(f"连接区存在 >5cm 高差台阶，请在上传前于 blendBounds 内过渡融合: {step_discontinuities[:8]}")

    seam_checks = {
        'checkedConnections': checked_connections,
        'zFightingRisks': z_fighting[:12],
        'stepDiscontinuities': step_discontinuities[:12],
        'patchedSemanticIds': sorted(patched_ids)[:64],
        'invalidPatchIds': invalid_patch_ids,
        'coordinateSpaceCheck': coord_check,
    }

    # 7. Inventory coverage and low-confidence report.
    inventory_report = None
    if args.inventory and args.inventory.is_file():
        inv = json.loads(args.inventory.read_text(encoding='utf-8'))
        items = inv.get('items') or []
        required_cats = {'building', 'road', 'sign', 'circulation', 'vegetation'}
        seen_cats = {i.get('category') for i in items if isinstance(i, dict)}
        missing_cats = sorted(required_cats - seen_cats)
        low_conf = [i.get('id') or i.get('name') for i in items if i.get('confidence') in ('estimated', 'unknown')]
        inventory_report = {'total': len(items), 'missingCategories': missing_cats, 'lowConfidence': low_conf}
        if missing_cats:
            warnings.append(f"现场要素清单缺少类别: {missing_cats}")

    # 8. Movable/interactive object hierarchy check.
    if args.interaction and args.interaction.is_file():
        inter = json.loads(args.interaction.read_text(encoding='utf-8'))
        by_name = {o['name']: o for o in objs}
        for spec in (inter if isinstance(inter, list) else (inter.get('objects') or [])):
            node = spec.get('nodeName') or spec.get('name') or spec.get('object')
            if node not in by_name:
                errors.append(f"interaction.json 声明的可动对象不存在: {node}")

    geom_status = 'fail' if errors else ('warn' if warnings else 'pass')
    file_status = 'fail' if (glb_info and not glb_info.get('ok')) or any('GLB' in e for e in errors) else 'pass'
    report = {
        'schemaVersion': 1,
        'checks': {
            'geometry': 'pass' if not errors else 'fail',
            'file': file_status,
            'visual': 'pending_visual_review',
            'human': 'pending',
        },
        'geometryDetailStatus': geom_status,
        'objectCount': len(objs),
        'addedCount': len(added),
        'originalCount': len(originals),
        'roadIntrusions': road_intrusions,
        'floatingObjects': floating,
        'overlaps': overlaps[:12],
        'seamChecks': seam_checks,
        'glb': glb_info,
        'inventory': inventory_report,
        'errors': errors,
        'warnings': warnings,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'ok': len(errors) == 0, 'errors': errors, 'warnings': warnings, 'seamChecks': seam_checks, 'out': str(args.out)}, ensure_ascii=False))
    if errors:
        raise SystemExit(1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--blend', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--base-manifest', type=Path)
    parser.add_argument('--glb', type=Path)
    parser.add_argument('--inventory', type=Path)
    parser.add_argument('--interaction', type=Path)
    parser.add_argument('--patch', type=Path)
    parser.add_argument('--asset', type=Path)
    parser.add_argument('--placement', type=Path)
    parser.add_argument('--blender')
    validate(parser.parse_args())
