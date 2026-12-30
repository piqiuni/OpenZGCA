"""Merge remote zgca Stage 224 photorealism USD scene with local OpenZGCA C-zone updates.

Non-destructive layered composition:
- Keeps every original remote Stage 224 file untouched so campus_stage224_realism.usda
  continues working as before and all 29 remote C-zone refinement layers + s224 PBR
  material overrides remain intact.
- Exports local C-zone Gate V6 (AS-51796306) as ./merged_c_zone/c_zone_gate_v6.usdc
  (pure UsdPreviewSurface, Z-up, Boom_C5/Boom_C9 kept as distinct Xforms, +3mm z-lift
  on thin ground-coplanar decals/edging to eliminate z-fighting).
- Exports local C8 meeting room template (public/templates/meeting-c8.glb) as
  ./merged_c_zone/meeting_c8.usdc + catalog_assets_local_additions.usda.
- Authors ./merged_c_zone/c_zone_merge_override.usda to:
  * Mount /ZGCA/Visual/Exterior/C_Zone_Gate_V6 payload
  * Precisely prune base-model overlapping geometry per AS-51796306 scenePatch.ops
    (op-1 C5-C9 pergola cross-beams, op-2 east_gate_bollards, op-3 entrance_curb_east_south,
     op-4 crossing_east_gate, op-5 approach_road_3 markings, op-6 campus_paving_base cutout)
    plus overlapping GraniteCurbs segments in the East Gate apron
  * Add low-poly physics colliders under /ZGCA/Colliders/C_Zone_Gate_V6
- Emits two root entrypoints:
  * campus_merged_s224.usda       (full photoreal + local C-zone Gate V6)
  * campus_merged_s224_sim.usda   (same, with review cameras & photo-reference boards deactivated)
- Writes merged_c_zone/merge_report.json and merged_c_zone/merge_manifest.json (SHA-256 list)
  for clean incremental SSH push to zgca.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import manifold3d as md
import numpy as np
from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, UsdShade, Vt

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from glb_reader import GltfAsset, read_glb
from usd_materials import StageMaterialBuilder, TextureStore, sanitize_prim_name


DEFAULT_REMOTE_DIR = Path(".local/usd-export/remote_zgca_v2_s224")
DEFAULT_GATE_GLB = Path(".local/community/files/d0848cde-cfdd-4edb-8d9e-870f4cd70339/251d0c75-f424-421b-915d-0c491d1cff74")
DEFAULT_MEETING_GLB = Path("public/templates/meeting-c8.glb")
DEFAULT_TASKS_JSON = Path(".local/community/tasks.json")

# Three.js buildings.js: export const ang = .128
CAMPUS_ANG = 0.128

# op-6 campus_paving_base cutout polygon in Three.js [x, z] -> USD [x, -z]
OP6_CUTOUT_THREE_XZ = [
    [5.463, 36.0291],
    [11.2982, 38.7301],
    [12.0123, 37.1873],
    [6.1771, 34.4863],
]

# approach.js roads[3] polyline in Three.js [x, z]
APPROACH_ROAD_3_XZ = [
    (27.3, 8.28),
    (23.6, 18.0),
    (20.8, 29.0),
    (15.05, 43.0),
    (12.5, 51.6),
]

# Thin ground-coplanar nodes in AS-51796306 that need +3 mm z-lift to prevent z-fighting
THIN_Z_LIFT_M = 0.003


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _create_stage(path: Path, root_name: str = "ZGCA") -> Tuple[Usd.Stage, Sdf.Path]:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    stage = Usd.Stage.CreateNew(path.as_posix())
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
    UsdGeom.SetStageMetersPerUnit(stage, 1.0)
    root_path = Sdf.Path(f"/{root_name}")
    root_xf = UsdGeom.Xform.Define(stage, root_path)
    stage.SetDefaultPrim(root_xf.GetPrim())
    return stage, root_path


def _clean_geometry(
    positions: np.ndarray,
    normals: Optional[np.ndarray],
    uvs: Optional[np.ndarray],
    colors: Optional[np.ndarray],
    indices: np.ndarray,
) -> Tuple[np.ndarray, Optional[np.ndarray], Optional[np.ndarray], Optional[np.ndarray], np.ndarray, int]:
    tris = indices.reshape(-1, 3).astype(np.int64)
    if len(tris) == 0 or len(positions) == 0:
        return positions[:0], None, None, None, np.zeros((0,), dtype=np.int32), 0
    n_verts = len(positions)
    tris = tris[np.all((tris >= 0) & (tris < n_verts), axis=1)]
    finite_v = np.all(np.isfinite(positions), axis=1)
    if not np.all(finite_v):
        positions = np.where(np.isfinite(positions), positions, 0.0).astype(np.float32)
        tris = tris[np.all(finite_v[tris], axis=1)]
    degen = 0
    if len(tris) > 0:
        v0, v1, v2 = positions[tris[:, 0]], positions[tris[:, 1]], positions[tris[:, 2]]
        areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
        keep = areas > 1e-8
        degen = int((~keep).sum())
        tris = tris[keep]
    if len(tris) == 0:
        return positions[:0], None, None, None, np.zeros((0,), dtype=np.int32), degen

    if normals is not None and len(normals) == n_verts:
        normals = np.where(np.isfinite(normals), normals, 0.0).astype(np.float32)
        lens = np.linalg.norm(normals, axis=1, keepdims=True)
        bad = lens[:, 0] < 1e-6
        lens[bad] = 1.0
        normals = normals / lens
        normals[bad] = [0.0, 0.0, 1.0]
    else:
        normals = np.zeros_like(positions, dtype=np.float32)
        fn = np.cross(positions[tris[:, 1]] - positions[tris[:, 0]], positions[tris[:, 2]] - positions[tris[:, 0]])
        np.add.at(normals, tris[:, 0], fn)
        np.add.at(normals, tris[:, 1], fn)
        np.add.at(normals, tris[:, 2], fn)
        lens = np.linalg.norm(normals, axis=1, keepdims=True)
        bad = lens[:, 0] < 1e-8
        lens[bad] = 1.0
        normals = normals / lens
        normals[bad] = [0.0, 0.0, 1.0]

    used_idx, inverse = np.unique(tris.reshape(-1), return_inverse=True)
    positions = positions[used_idx]
    normals = normals[used_idx]
    uvs = np.where(np.isfinite(uvs), uvs, 0.0).astype(np.float32)[used_idx] if (uvs is not None and len(uvs) == n_verts) else None
    colors = np.clip(np.where(np.isfinite(colors), colors, 1.0), 0.0, 1.0).astype(np.float32)[used_idx] if (colors is not None and len(colors) == n_verts) else None
    return positions, normals, uvs, colors, inverse.astype(np.int32), degen


def _write_mesh(
    stage: Usd.Stage,
    prim_path: Sdf.Path,
    positions: np.ndarray,
    normals: Optional[np.ndarray],
    uvs: Optional[np.ndarray],
    colors: Optional[np.ndarray],
    indices: np.ndarray,
    material: Optional[UsdShade.Material],
    *,
    display_name: str = "",
    double_sided: bool = False,
    write_display_color: bool = False,
) -> Optional[UsdGeom.Mesh]:
    if len(positions) == 0 or len(indices) < 3:
        return None
    mesh = UsdGeom.Mesh.Define(stage, prim_path)
    prim = mesh.GetPrim()
    if display_name:
        prim.SetCustomDataByKey("displayName", display_name)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreateOrientationAttr(UsdGeom.Tokens.rightHanded)
    if double_sided:
        mesh.CreateDoubleSidedAttr(True)
    mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(positions.astype(np.float32)))
    tri_count = len(indices) // 3
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray([3] * tri_count))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(indices[: tri_count * 3].astype(np.int32)))
    if normals is not None and len(normals) == len(positions):
        mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(normals.astype(np.float32)))
        mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    pv = UsdGeom.PrimvarsAPI(prim)
    if uvs is not None and len(uvs) == len(positions):
        st = pv.CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex)
        st.Set(Vt.Vec2fArray.FromNumpy(uvs.astype(np.float32)))
    if write_display_color and colors is not None and len(colors) == len(positions):
        dc = pv.CreatePrimvar("displayColor", Sdf.ValueTypeNames.Color3fArray, UsdGeom.Tokens.vertex)
        dc.Set(Vt.Vec3fArray.FromNumpy(colors.astype(np.float32)))
    lo = positions.min(axis=0).tolist()
    hi = positions.max(axis=0).tolist()
    mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*lo), Gf.Vec3f(*hi)]))
    if material is not None:
        UsdShade.MaterialBindingAPI.Apply(prim).Bind(material)
    return mesh


def _export_gate_v6_payload(
    out_usdc: Path,
    bundle_root: Path,
    asset: GltfAsset,
    tex_store: TextureStore,
    interaction_schema: Optional[dict] = None,
) -> dict:
    """Export AS-51796306 GLB preserving Boom_C5/Boom_C9 sub-Xforms and lifting thin ground overlays."""
    stage, root_path = _create_stage(out_usdc, root_name="CZoneGateV6")
    looks_path = root_path.AppendChild("Looks")
    mat_builder = StageMaterialBuilder(stage, out_usdc, bundle_root, tex_store, looks_path)
    geom_root = root_path.AppendChild("Geometry")
    stage.DefinePrim(geom_root, "Scope")

    # Separate interactive barrier arms from static geometry so Isaac Sim can rig joints cleanly.
    boom_scopes: Dict[str, Sdf.Path] = {}
    for bname in ("Boom_C5", "Boom_C9"):
        bp = geom_root.AppendChild(bname)
        xf = UsdGeom.Xform.Define(stage, bp)
        xf.GetPrim().SetCustomDataByKey("displayName", f"East Gate Barrier {bname}")
        if interaction_schema:
            for obj in interaction_schema.get("objects", []):
                if obj.get("nodeName") == bname:
                    piv = obj["pivot"]  # Three.js Y-up -> USD Z-up: (x, -z, y)
                    xf.GetPrim().SetCustomDataByKey("zgca:jointType", obj.get("jointType", "hinge"))
                    xf.GetPrim().SetCustomDataByKey("zgca:pivotUsd", Gf.Vec3d(round(piv[0], 4), round(-piv[2], 4), round(piv[1], 4)))
                    xf.GetPrim().SetCustomDataByKey("zgca:axisUsd", Gf.Vec3d(0.0, 0.0, 1.0))
                    lims = obj.get("limits", [-83, 0])
                    xf.GetPrim().SetCustomDataByKey("zgca:limitsDeg", Gf.Vec2d(float(lims[0]), float(lims[1])))
        boom_scopes[bname] = bp

    mat_by_idx: Dict[Optional[int], Tuple[UsdShade.Material, bool, bool]] = {}
    for p in asset.primitives:
        midx = p.material_index
        if midx not in mat_by_idx:
            gm = asset.materials[midx] if (midx is not None and midx < len(asset.materials)) else None
            mat = mat_builder.get_gltf_material(gm, hint_prefix="gatev6")
            has_tex = bool(gm and (gm.base_color_image is not None or gm.normal_image is not None or gm.metallic_roughness_image is not None or gm.emissive_image is not None))
            ds = bool(gm.double_sided) if gm else False
            mat_by_idx[midx] = (mat, has_tex, ds)

    stats = {
        "meshes": 0,
        "vertices": 0,
        "triangles": 0,
        "degen_removed": 0,
        "thin_lifted_primitives": 0,
        "materials": 0,
        "bounds_min": [float("inf")] * 3,
        "bounds_max": [float("-inf")] * 3,
        "collider_boxes": [],
    }

    # Group static primitives by logical object prefix (strip _pN) + material so node semantics stay readable.
    used_names: Dict[Tuple[str, str], int] = {}
    collider_groups: Dict[str, List[np.ndarray]] = defaultdict(list)
    collider_prefixes = (
        "SecurityKiosk", "Drive_C5", "Drive_C9", "CollegeSign",
        "ParkingSign", "PedestrianRail", "TreeSeat",
    )

    for p in asset.primitives:
        mat, has_tex, ds = mat_by_idx[p.material_index]
        pos = p.positions.copy()
        lo_raw = pos.min(axis=0)
        hi_raw = pos.max(axis=0)
        h_raw = float(hi_raw[2] - lo_raw[2])
        # Lift thin ground-coplanar overlays by +3 mm to eliminate z-fighting against campus paving/asphalt.
        if h_raw < 0.04 and -0.05 <= float(lo_raw[2]) <= 0.35:
            pos[:, 2] += THIN_Z_LIFT_M
            stats["thin_lifted_primitives"] += 1

        uvs = p.uvs if p.uvs is not None else (np.zeros((len(pos), 2), dtype=np.float32) if has_tex else None)
        cp, cn, cu, cc, ci, deg = _clean_geometry(pos, p.normals, uvs, p.colors, p.indices)
        stats["degen_removed"] += deg
        if len(cp) == 0 or len(ci) < 3:
            continue

        parent = geom_root
        for bname, bpath in boom_scopes.items():
            if p.node_name.startswith(bname):
                parent = bpath
                break

        for pref in collider_prefixes:
            if p.node_name.startswith(pref):
                collider_groups[pref].append(cp)
                break

        base = sanitize_prim_name(p.node_name, "Mesh")
        key = (str(parent), base)
        cnt = used_names.get(key, 0)
        used_names[key] = cnt + 1
        mname = base if cnt == 0 else f"{base}_{cnt}"
        _write_mesh(
            stage,
            parent.AppendChild(mname),
            cp, cn, cu, cc, ci,
            mat,
            display_name=p.node_name,
            double_sided=ds,
            write_display_color=(not has_tex and cc is not None),
        )
        stats["meshes"] += 1
        stats["vertices"] += len(cp)
        stats["triangles"] += len(ci) // 3
        lo, hi = cp.min(axis=0), cp.max(axis=0)
        for ax in range(3):
            stats["bounds_min"][ax] = min(stats["bounds_min"][ax], float(lo[ax]))
            stats["bounds_max"][ax] = max(stats["bounds_max"][ax], float(hi[ax]))

    for cname, arrs in sorted(collider_groups.items()):
        pts = np.vstack(arrs)
        lo = pts.min(axis=0)
        hi = pts.max(axis=0)
        center = (0.5 * (lo + hi)).tolist()
        size = np.maximum(hi - lo, 0.08).tolist()
        stats["collider_boxes"].append({
            "name": cname,
            "center": [round(v, 4) for v in center],
            "size": [round(v, 4) for v in size],
        })

    stats["materials"] = len(mat_builder._cache)
    if stats["meshes"] > 0:
        UsdGeom.ModelAPI.Apply(stage.GetDefaultPrim()).SetExtentsHint(
            Vt.Vec3fArray([Gf.Vec3f(*stats["bounds_min"]), Gf.Vec3f(*stats["bounds_max"])])
        )
    stage.GetRootLayer().Save()
    return stats


def _export_generic_glb_payload(
    out_usdc: Path,
    bundle_root: Path,
    asset: GltfAsset,
    tex_store: TextureStore,
    root_name: str,
    hint_prefix: str,
) -> dict:
    stage, root_path = _create_stage(out_usdc, root_name=root_name)
    looks_path = root_path.AppendChild("Looks")
    mat_builder = StageMaterialBuilder(stage, out_usdc, bundle_root, tex_store, looks_path)
    geom_root = root_path.AppendChild("Geometry")
    stage.DefinePrim(geom_root, "Scope")

    mat_by_idx: Dict[Optional[int], Tuple[UsdShade.Material, bool, bool]] = {}
    groups: Dict[Tuple[str, bool, bool, bool], list] = defaultdict(list)
    for p in asset.primitives:
        midx = p.material_index
        if midx not in mat_by_idx:
            gm = asset.materials[midx] if (midx is not None and midx < len(asset.materials)) else None
            mat = mat_builder.get_gltf_material(gm, hint_prefix=hint_prefix)
            has_tex = bool(gm and (gm.base_color_image is not None or gm.normal_image is not None or gm.metallic_roughness_image is not None or gm.emissive_image is not None))
            ds = bool(gm.double_sided) if gm else False
            mat_by_idx[midx] = (mat, has_tex, ds)
        mat, has_tex, ds = mat_by_idx[midx]
        groups[(str(mat.GetPath()), ds, p.uvs is not None, p.colors is not None)].append((p, mat, has_tex, ds))

    stats = {"meshes": 0, "vertices": 0, "triangles": 0, "degen_removed": 0, "materials": 0}
    used_names: Dict[str, int] = {}
    bmin = [float("inf")] * 3
    bmax = [float("-inf")] * 3
    for (mat_path_str, ds, has_uv, has_col), items in sorted(groups.items()):
        mat = items[0][1]
        has_tex = any(it[2] for it in items)
        pos_l, nrm_l, uv_l, col_l, idx_l = [], [], [], [], []
        v_off = 0
        for p, _, _, _ in items:
            pos_l.append(p.positions)
            nrm_l.append(p.normals if p.normals is not None else np.tile([0.0, 0.0, 1.0], (len(p.positions), 1)).astype(np.float32))
            if has_uv:
                uv_l.append(p.uvs if p.uvs is not None else np.zeros((len(p.positions), 2), dtype=np.float32))
            if has_col:
                col_l.append(p.colors if p.colors is not None else np.ones((len(p.positions), 3), dtype=np.float32))
            idx_l.append(p.indices.astype(np.int64) + v_off)
            v_off += len(p.positions)
        merged_pos = np.vstack(pos_l)
        merged_nrm = np.vstack(nrm_l)
        merged_uv = (np.vstack(uv_l) if has_uv else np.zeros((len(merged_pos), 2), dtype=np.float32)) if has_tex else None
        merged_col = np.vstack(col_l) if has_col else None
        merged_idx = np.concatenate(idx_l)
        cp, cn, cu, cc, ci, deg = _clean_geometry(merged_pos, merged_nrm, merged_uv, merged_col, merged_idx)
        stats["degen_removed"] += deg
        if len(cp) == 0 or len(ci) < 3:
            continue
        base = sanitize_prim_name(Sdf.Path(mat_path_str).name.removeprefix("M_") + "_Mesh", "Mesh")
        cnt = used_names.get(base, 0)
        used_names[base] = cnt + 1
        mname = base if cnt == 0 else f"{base}_{cnt}"
        _write_mesh(
            stage, geom_root.AppendChild(mname), cp, cn, cu, cc, ci, mat,
            display_name=mname, double_sided=ds, write_display_color=(not has_tex and cc is not None),
        )
        stats["meshes"] += 1
        stats["vertices"] += len(cp)
        stats["triangles"] += len(ci) // 3
        lo, hi = cp.min(axis=0), cp.max(axis=0)
        for ax in range(3):
            bmin[ax] = min(bmin[ax], float(lo[ax]))
            bmax[ax] = max(bmax[ax], float(hi[ax]))

    stats["materials"] = len(mat_builder._cache)
    if stats["meshes"] > 0:
        UsdGeom.ModelAPI.Apply(stage.GetDefaultPrim()).SetExtentsHint(
            Vt.Vec3fArray([Gf.Vec3f(*bmin), Gf.Vec3f(*bmax)])
        )
    stage.GetRootLayer().Save()
    return stats


def _read_mesh_arrays(prim: Usd.Prim):
    """Read a UsdGeom.Mesh and triangulate if needed, preserving vertex normals, UVs, and displayColor."""
    mesh = UsdGeom.Mesh(prim)
    pts = np.asarray(mesh.GetPointsAttr().Get() or [], dtype=np.float32)
    fvc = np.asarray(mesh.GetFaceVertexCountsAttr().Get() or [], dtype=np.int32)
    fvi = np.asarray(mesh.GetFaceVertexIndicesAttr().Get() or [], dtype=np.int32)
    nrms_raw = mesh.GetNormalsAttr().Get()
    nrms = np.asarray(nrms_raw, dtype=np.float32) if nrms_raw is not None else None
    nrm_interp = mesh.GetNormalsInterpolation()

    pv_api = UsdGeom.PrimvarsAPI(prim)
    st_pv = pv_api.GetPrimvar("st")
    st = np.asarray(st_pv.Get(), dtype=np.float32) if (st_pv and st_pv.HasValue()) else None
    st_interp = st_pv.GetInterpolation() if st_pv else None

    dc_pv = pv_api.GetPrimvar("displayColor")
    dc = np.asarray(dc_pv.Get(), dtype=np.float32) if (dc_pv and dc_pv.HasValue()) else None
    dc_interp = dc_pv.GetInterpolation() if dc_pv else None

    # Expand to face list (handle both triangles and quads cleanly)
    faces = []
    off = 0
    for c in fvc:
        faces.append(fvi[off : off + c])
        off += c
    return {
        "pts": pts,
        "fvc": fvc,
        "fvi": fvi,
        "faces": faces,
        "nrms": nrms,
        "nrm_interp": nrm_interp,
        "st": st,
        "st_interp": st_interp,
        "dc": dc,
        "dc_interp": dc_interp,
    }


def _connected_face_components(pts: np.ndarray, faces: List[np.ndarray]) -> List[List[int]]:
    """Group mesh faces into welded connected components (1 mm weld tolerance)."""
    n_verts = len(pts)
    parent = list(range(n_verts))

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a: int, b: int):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    q = np.round(pts.astype(np.float64) * 1000.0).astype(np.int64)
    first: Dict[Tuple[int, int, int], int] = {}
    for i, k in enumerate(map(tuple, q)):
        if k in first:
            union(first[k], i)
        else:
            first[k] = i
    for face in faces:
        if len(face) >= 2:
            v0 = int(face[0])
            for v in face[1:]:
                union(v0, int(v))

    comp_map: Dict[int, List[int]] = defaultdict(list)
    for fi, face in enumerate(faces):
        if len(face) > 0:
            comp_map[find(int(face[0]))].append(fi)
    return list(comp_map.values())


def _author_filtered_mesh_override(
    override_stage: Usd.Stage,
    prim_path_str: str,
    data: dict,
    keep_face_mask: np.ndarray,
) -> dict:
    """Author a non-destructive mesh geometry override keeping only faces where keep_face_mask is True."""
    faces = data["faces"]
    kept_indices_per_face = [faces[i] for i in range(len(faces)) if keep_face_mask[i]]
    n_before = len(faces)
    n_after = len(kept_indices_per_face)
    if n_after == n_before:
        return {"prim": prim_path_str, "faces_before": n_before, "faces_after": n_after, "faces_removed": 0}

    # Build face-varying index mapping if any attribute is faceVarying
    fv_keep_idx = []
    off = 0
    for i, c in enumerate(data["fvc"]):
        if keep_face_mask[i]:
            fv_keep_idx.extend(range(off, off + int(c)))
        off += int(c)
    fv_keep_arr = np.asarray(fv_keep_idx, dtype=np.int64)

    flat_old_vi = np.concatenate(kept_indices_per_face).astype(np.int64) if kept_indices_per_face else np.zeros((0,), dtype=np.int64)
    used_v, inv_v = np.unique(flat_old_vi, return_inverse=True) if len(flat_old_vi) else (np.zeros((0,), dtype=np.int64), np.zeros((0,), dtype=np.int32))
    new_pts = data["pts"][used_v] if len(used_v) else np.zeros((0, 3), dtype=np.float32)
    new_fvc = np.asarray([len(f) for f in kept_indices_per_face], dtype=np.int32)
    new_fvi = inv_v.astype(np.int32)

    over_prim = override_stage.OverridePrim(prim_path_str)
    mesh = UsdGeom.Mesh(over_prim)
    mesh.CreatePointsAttr().Set(Vt.Vec3fArray.FromNumpy(new_pts.astype(np.float32)))
    mesh.CreateFaceVertexCountsAttr().Set(Vt.IntArray.FromNumpy(new_fvc))
    mesh.CreateFaceVertexIndicesAttr().Set(Vt.IntArray.FromNumpy(new_fvi))
    if len(new_pts) > 0:
        lo = new_pts.min(axis=0).tolist()
        hi = new_pts.max(axis=0).tolist()
        mesh.CreateExtentAttr().Set(Vt.Vec3fArray([Gf.Vec3f(*lo), Gf.Vec3f(*hi)]))

    def _slice_attr(arr: np.ndarray, interp):
        if interp == UsdGeom.Tokens.faceVarying or len(arr) == len(data["fvi"]):
            return arr[fv_keep_arr]
        if interp == UsdGeom.Tokens.uniform or (len(arr) == len(data["faces"]) and len(arr) != len(data["pts"])):
            return arr[keep_face_mask]
        if interp == UsdGeom.Tokens.constant or len(arr) == 1:
            return arr
        if len(arr) == len(data["pts"]):
            return arr[used_v]
        return None

    if data["nrms"] is not None:
        new_n = _slice_attr(data["nrms"], data["nrm_interp"])
        if new_n is not None:
            mesh.CreateNormalsAttr().Set(Vt.Vec3fArray.FromNumpy(new_n.astype(np.float32)))
            mesh.SetNormalsInterpolation(data["nrm_interp"])
        elif len(new_pts) > 0:
            # Recompute clean vertex normals when base mesh had mismatched normal array length.
            acc = np.zeros_like(new_pts, dtype=np.float32)
            foff = 0
            for c in new_fvc:
                fv = new_fvi[foff : foff + int(c)]
                foff += int(c)
                if len(fv) >= 3:
                    fn = np.cross(new_pts[fv[1]] - new_pts[fv[0]], new_pts[fv[2]] - new_pts[fv[0]])
                    for vi in fv:
                        acc[vi] += fn
            lens = np.linalg.norm(acc, axis=1, keepdims=True)
            bad = lens[:, 0] < 1e-8
            lens[bad] = 1.0
            acc = acc / lens
            acc[bad] = [0.0, 0.0, 1.0]
            mesh.CreateNormalsAttr().Set(Vt.Vec3fArray.FromNumpy(acc))
            mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)

    pv_api = UsdGeom.PrimvarsAPI(over_prim)
    if data["st"] is not None:
        new_st = _slice_attr(data["st"], data["st_interp"])
        if new_st is not None:
            st_pv = pv_api.CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, data["st_interp"])
            st_pv.Set(Vt.Vec2fArray.FromNumpy(new_st.astype(np.float32)))

    if data["dc"] is not None:
        new_dc = _slice_attr(data["dc"], data["dc_interp"])
        if new_dc is not None:
            dc_pv = pv_api.CreatePrimvar("displayColor", Sdf.ValueTypeNames.Color3fArray, data["dc_interp"])
            dc_pv.Set(Vt.Vec3fArray.FromNumpy(new_dc.astype(np.float32)))

    return {
        "prim": prim_path_str,
        "faces_before": n_before,
        "faces_after": n_after,
        "faces_removed": n_before - n_after,
    }


def _to_local_three(x_usd: float, y_usd: float, fx: float, fz: float, angle: float) -> Tuple[float, float]:
    """Inverse of Three.js geometry.js at(fx, fz, angle) from USD (x, y) where z_three = -y_usd."""
    wx = x_usd
    wz = -y_usd
    dx = wx - fx
    dz = wz - fz
    ca, sa = math.cos(angle), math.sin(angle)
    lx = dx * ca + dz * sa
    lz = -dx * sa + dz * ca
    return lx, lz


def _dist_to_polyline_2d(px: float, py: float, poly: Sequence[Tuple[float, float]]) -> float:
    best = float("inf")
    for (x1, y1), (x2, y2) in zip(poly, poly[1:]):
        vx, vy = x2 - x1, y2 - y1
        l2 = vx * vx + vy * vy
        t = 0.0 if l2 < 1e-9 else max(0.0, min(1.0, ((px - x1) * vx + (py - y1) * vy) / l2))
        qx, qy = x1 + t * vx, y1 + t * vy
        d = math.hypot(px - qx, py - qy)
        if d < best:
            best = d
    return best


def _polygon_to_ccw_usd(poly_xz: Sequence[Sequence[float]]) -> List[List[float]]:
    pts = [[float(p[0]), -float(p[1])] for p in poly_xz]
    area2 = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))
    if area2 < 0:
        pts.reverse()
    return pts


def _author_paving_cutout_override(override_stage: Usd.Stage, base_stage: Usd.Stage, prim_path_str: str) -> dict:
    """Cut op-6 quadrilateral hole out of Streets_Roads/Geometry/Paving/pave using manifold3d."""
    prim = base_stage.GetPrimAtPath(prim_path_str)
    data = _read_mesh_arrays(prim)
    pts = data["pts"]
    faces = data["faces"]
    # Paving/pave is a planar z=0.0 mesh with 26 triangles; compute its 2D cross section directly from triangle loops.
    tri_polys = []
    for f in faces:
        if len(f) == 3:
            tri = [[float(pts[k, 0]), float(pts[k, 1])] for k in f]
            area2 = (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])
            if abs(area2) > 1e-6:
                if area2 < 0:
                    tri.reverse()
                tri_polys.append(tri)
    base_cs = md.CrossSection(tri_polys)
    hole_cs = md.CrossSection([_polygon_to_ccw_usd(OP6_CUTOUT_THREE_XZ)])
    cut_cs = base_cs - hole_cs

    # Extrude ultra-thin and take top z=0 face triangles cleanly.
    solid = cut_cs.extrude(0.1).translate([0.0, 0.0, -0.1])
    m = solid.to_mesh()
    v3 = np.asarray(m.vert_properties[:, :3], dtype=np.float32)
    t3 = np.asarray(m.tri_verts, dtype=np.int32)
    top_mask = np.all(np.abs(v3[t3, 2]) < 1e-3, axis=1)
    top_tris = t3[top_mask]
    # Ensure upward +Z winding
    v0, v1, v2 = v3[top_tris[:, 0]], v3[top_tris[:, 1]], v3[top_tris[:, 2]]
    nz = np.cross(v1 - v0, v2 - v0)[:, 2]
    flip = nz < 0
    if np.any(flip):
        top_tris[flip] = top_tris[flip][:, [0, 2, 1]]
    used, inv = np.unique(top_tris.reshape(-1), return_inverse=True)
    new_pts = v3[used].copy()
    new_pts[:, 2] = 0.0
    new_fvi = inv.astype(np.int32)
    new_fvc = np.full((len(top_tris),), 3, dtype=np.int32)
    new_nrms = np.tile(np.array([0.0, 0.0, 1.0], dtype=np.float32), (len(new_pts), 1))

    # Fit affine UV mapping from original Paving/pave (paving tiles are linear in XY)
    new_st = None
    if data["st"] is not None and len(data["st"]) == len(pts):
        A = np.hstack([pts[:, :2].astype(np.float64), np.ones((len(pts), 1))])
        coef_u, *_ = np.linalg.lstsq(A, data["st"][:, 0].astype(np.float64), rcond=None)
        coef_v, *_ = np.linalg.lstsq(A, data["st"][:, 1].astype(np.float64), rcond=None)
        A_new = np.hstack([new_pts[:, :2].astype(np.float64), np.ones((len(new_pts), 1))])
        new_st = np.column_stack([A_new @ coef_u, A_new @ coef_v]).astype(np.float32)

    over_prim = override_stage.OverridePrim(prim_path_str)
    mesh = UsdGeom.Mesh(over_prim)
    mesh.CreatePointsAttr().Set(Vt.Vec3fArray.FromNumpy(new_pts))
    mesh.CreateFaceVertexCountsAttr().Set(Vt.IntArray.FromNumpy(new_fvc))
    mesh.CreateFaceVertexIndicesAttr().Set(Vt.IntArray.FromNumpy(new_fvi))
    mesh.CreateNormalsAttr().Set(Vt.Vec3fArray.FromNumpy(new_nrms))
    mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)
    lo, hi = new_pts.min(axis=0).tolist(), new_pts.max(axis=0).tolist()
    mesh.CreateExtentAttr().Set(Vt.Vec3fArray([Gf.Vec3f(*lo), Gf.Vec3f(*hi)]))
    if new_st is not None:
        st_pv = UsdGeom.PrimvarsAPI(over_prim).CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex)
        st_pv.Set(Vt.Vec2fArray.FromNumpy(new_st))

    return {
        "prim": prim_path_str,
        "faces_before": len(faces),
        "faces_after": len(top_tris),
        "cutout_area_m2": round(float(base_cs.area() - cut_cs.area()), 3),
    }


def _define_collider_cube(stage: Usd.Stage, path: Sdf.Path, center: Sequence[float], size: Sequence[float]):
    cube = UsdGeom.Cube.Define(stage, path)
    cube.CreateSizeAttr(1.0)
    cube.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(-0.5, -0.5, -0.5), Gf.Vec3f(0.5, 0.5, 0.5)]))
    xf = UsdGeom.Xformable(cube.GetPrim())
    xf.AddTranslateOp().Set(Gf.Vec3d(*[float(v) for v in center]))
    xf.AddScaleOp().Set(Gf.Vec3f(*[float(v) for v in size]))
    cube.CreatePurposeAttr(UsdGeom.Tokens.guide)
    cube.CreateVisibilityAttr(UsdGeom.Tokens.invisible)
    UsdPhysics.CollisionAPI.Apply(cube.GetPrim())


def run_merge(remote_dir: Path, gate_glb: Path, meeting_glb: Path, tasks_json: Path) -> dict:
    t0 = time.perf_counter()
    if not (remote_dir / "campus_stage224_realism.usda").is_file():
        raise FileNotFoundError(f"Remote Stage 224 entrypoint not found in {remote_dir}")
    if not gate_glb.is_file():
        raise FileNotFoundError(f"Local Gate V6 GLB not found: {gate_glb}")

    # Load AS-51796306 interactionSchema from tasks.json
    interaction_schema = None
    if tasks_json.is_file():
        tasks = json.loads(tasks_json.read_text(encoding="utf-8"))
        for t in tasks:
            if str(t.get("id", "")).startswith("d0848cde"):
                interaction_schema = t.get("interactionSchema")
                break

    # Create an ASCII junction to remote_dir for read-only stage open, and a real ASCII temp dir
    # for pxr write outputs (TfSafeOutputFile resolves junctions back to the Unicode target path).
    link_dir = Path(tempfile.gettempdir()) / f"oz_merge_s224_{os.getpid()}"
    if link_dir.exists() or link_dir.is_symlink():
        subprocess.run(["cmd", "/c", "rmdir", str(link_dir)], check=False)
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link_dir), str(remote_dir.resolve())], check=True, capture_output=True)

    try:
      with tempfile.TemporaryDirectory(prefix="oz_merge_out_") as out_tmp_s:
        out_root = Path(out_tmp_s)
        merged_dir = out_root / "merged_c_zone"
        merged_dir.mkdir(parents=True, exist_ok=True)
        tex_store = TextureStore(merged_dir, max_edge=2048, jpg_quality=90)

        # 1. Export local AS-51796306 (C-zone Gate V6) payload
        print("[merge] Reading local AS-51796306 GLB (C-zone Gate V6)...")
        gate_asset = read_glb(gate_glb, bake_world_zup=True)
        gate_usdc = merged_dir / "c_zone_gate_v6.usdc"
        gate_stats = _export_gate_v6_payload(gate_usdc, merged_dir, gate_asset, tex_store, interaction_schema)
        print(f"  -> c_zone_gate_v6.usdc: {gate_stats['meshes']} meshes, {gate_stats['triangles']} tris, {gate_stats['materials']} mats (thin lifted={gate_stats['thin_lifted_primitives']})")

        # 2. Export local C8 meeting room template payload + catalog
        meeting_stats = None
        if meeting_glb.is_file():
            print("[merge] Reading local meeting-c8.glb...")
            meeting_asset = read_glb(meeting_glb, bake_world_zup=True)
            meeting_usdc = merged_dir / "meeting_c8.usdc"
            meeting_stats = _export_generic_glb_payload(
                meeting_usdc, merged_dir, meeting_asset, tex_store, root_name="Meeting_C8", hint_prefix="meeting_c8",
            )
            cat_usda = merged_dir / "catalog_assets_local_additions.usda"
            cat_stage, cat_root = _create_stage(cat_usda, root_name="ZGCA_Local_Assets")
            cat_stage.SetMetadata("comment", "Standalone local OpenZGCA asset additions (meeting-c8, Z-up, meters).")
            xf = UsdGeom.Xform.Define(cat_stage, cat_root.AppendChild("Meeting_C8"))
            xf.GetPrim().SetCustomDataByKey("displayName", "C8 会议室精细模型（本地新增）")
            xf.GetPrim().GetPayloads().AddPayload(Sdf.Payload("./meeting_c8.usdc"))
            cat_stage.GetRootLayer().Save()
            print(f"  -> meeting_c8.usdc: {meeting_stats['meshes']} meshes, {meeting_stats['triangles']} tris, {meeting_stats['materials']} mats")

        # 3. Open remote Stage 224 (read-only) and compute exact non-destructive geometry pruning
        print("[merge] Opening remote campus_stage224_realism.usda to compute exact scenePatch pruning...")
        base_stage = Usd.Stage.Open((link_dir / "campus_stage224_realism.usda").as_posix(), Usd.Stage.LoadAll)

        override_usda = merged_dir / "c_zone_merge_override.usda"
        if override_usda.exists():
            override_usda.unlink()
        ov_stage = Usd.Stage.CreateNew(override_usda.as_posix())
        UsdGeom.SetStageUpAxis(ov_stage, UsdGeom.Tokens.z)
        UsdGeom.SetStageMetersPerUnit(ov_stage, 1.0)
        ov_root = ov_stage.OverridePrim("/ZGCA")
        ov_stage.SetDefaultPrim(ov_root)
        ov_stage.SetMetadata(
            "comment",
            "Local OpenZGCA C-zone Gate V6 (AS-51796306) non-destructive merge layer over Stage 224.",
        )

        # Mount C_Zone_Gate_V6 payload under /ZGCA/Visual/Exterior
        gate_mount = UsdGeom.Xform.Define(ov_stage, "/ZGCA/Visual/Exterior/C_Zone_Gate_V6")
        gate_mount.GetPrim().SetCustomDataByKey("displayName", "C 区东门入口 V6 精模（AS-51796306，含可动双道闸与格栅廊架）")
        gate_mount.GetPrim().GetPayloads().AddPayload(Sdf.Payload("./c_zone_gate_v6.usdc"))

        pruning_report = {}

        # --- op-1: C5_pergola/solid -> remove 22 cross-beams & end caps, keep 4 longitudinal side beams ---
        p_perg = "/ZGCA/Visual/Exterior/Campus_C/Geometry/C5_pergola/solid"
        d_perg = _read_mesh_arrays(base_stage.GetPrimAtPath(p_perg))
        keep_perg = np.ones(len(d_perg["faces"]), dtype=bool)
        perg_removed_comps = 0
        perg_kept_comps = 0
        for comp in _connected_face_components(d_perg["pts"], d_perg["faces"]):
            vidx = np.concatenate([d_perg["faces"][i] for i in comp])
            sub = d_perg["pts"][vidx]
            dy = float(sub[:, 1].max() - sub[:, 1].min())
            if dy < 25.0:
                keep_perg[comp] = False
                perg_removed_comps += 1
            else:
                perg_kept_comps += 1
        pruning_report["op1_c5_pergola"] = {
            **_author_filtered_mesh_override(ov_stage, p_perg, d_perg, keep_perg),
            "components_kept": perg_kept_comps,
            "components_removed": perg_removed_comps,
        }

        # --- op-2 (east_gate_bollards), op-4 (crossing_east_gate), op-5 (approach_road_3 markings) ---
        p_csf = "/ZGCA/Visual/Exterior/Surround_Context/Geometry/C_Streets_and_forecourt/solid"
        d_csf = _read_mesh_arrays(base_stage.GetPrimAtPath(p_csf))
        keep_csf = np.ones(len(d_csf["faces"]), dtype=bool)
        csf_counts = {"bollards": 0, "crossing_east_gate": 0, "approach_road_3_markings": 0}
        for comp in _connected_face_components(d_csf["pts"], d_csf["faces"]):
            vidx = np.concatenate([d_csf["faces"][i] for i in comp])
            sub = d_csf["pts"][vidx]
            lo = sub.min(axis=0)
            hi = sub.max(axis=0)
            ctr = 0.5 * (lo + hi)
            dx, dy, dz = float(hi[0] - lo[0]), float(hi[1] - lo[1]), float(hi[2] - lo[2])

            # op-2: east_gate_bollards -> 6 bollards at(19.5, 32.3, 0.344), local x=±1.28..±3.84, z=2.69, y in [0.06, 0.80]
            lx, lz = _to_local_three(float(ctr[0]), float(ctr[1]), 19.5, 32.3, 0.344)
            if abs(lx) <= 4.3 and 2.3 <= lz <= 3.1 and lo[2] >= 0.04 and hi[2] <= 0.85 and max(dx, dy) < 0.35:
                keep_csf[comp] = False
                csf_counts["bollards"] += 1
                continue

            # op-4: crossing_east_gate -> crossing(24, 17, PI/2 + 0.31) => USD (24, -17), z ~ 0.08
            if math.hypot(float(ctr[0]) - 24.0, float(ctr[1]) - (-17.0)) <= 4.8 and 0.070 <= lo[2] <= 0.090 and dz < 0.02:
                keep_csf[comp] = False
                csf_counts["crossing_east_gate"] += 1
                continue

            # op-5: approach_road_3 markings -> flat strips along roads[3], z ~ 0.054 + 0.004..0.005
            if 0.050 <= lo[2] <= 0.066 and dz < 0.02:
                # Check all vertices of this strip lie close to roads[3]
                d_ctr = _dist_to_polyline_2d(float(ctr[0]), float(-ctr[1]), APPROACH_ROAD_3_XZ)
                if d_ctr <= 5.1:
                    keep_csf[comp] = False
                    csf_counts["approach_road_3_markings"] += 1
                    continue

        pruning_report["op2_op4_op5_c_streets_forecourt"] = {
            **_author_filtered_mesh_override(ov_stage, p_csf, d_csf, keep_csf),
            "removed_components_by_kind": csf_counts,
        }

        # --- op-3: Streets_Roads/Geometry/Paving/solid -> entrance_curb_east_south (west & east of gate) ---
        p_psol = "/ZGCA/Visual/Exterior/Streets_Roads/Geometry/Paving/solid"
        d_psol = _read_mesh_arrays(base_stage.GetPrimAtPath(p_psol))
        keep_psol = np.ones(len(d_psol["faces"]), dtype=bool)
        psol_removed_comps = 0
        for comp in _connected_face_components(d_psol["pts"], d_psol["faces"]):
            vidx = np.concatenate([d_psol["faces"][i] for i in comp])
            sub = d_psol["pts"][vidx]
            lo, hi = sub.min(axis=0), sub.max(axis=0)
            ctr = 0.5 * (lo + hi)
            # siteCore.js: at(12, 0, -ang): z in [13.9, 15.3], x in [-1.5, 56.5], height < 0.25
            lx, lz = _to_local_three(float(ctr[0]), float(ctr[1]), 12.0, 0.0, -CAMPUS_ANG)
            if (-1.6 <= lx <= 4.8 or 16.2 <= lx <= 56.5) and 13.9 <= lz <= 15.35 and lo[2] >= 0.0 and hi[2] <= 0.25:
                keep_psol[comp] = False
                psol_removed_comps += 1
        pruning_report["op3_entrance_curb_east_south"] = {
            **_author_filtered_mesh_override(ov_stage, p_psol, d_psol, keep_psol),
            "components_removed": psol_removed_comps,
        }

        # --- op-6: Streets_Roads/Geometry/Paving/pave -> west gate cutout polygon ---
        p_ppave = "/ZGCA/Visual/Exterior/Streets_Roads/Geometry/Paving/pave"
        pruning_report["op6_campus_paving_cutout"] = _author_paving_cutout_override(ov_stage, base_stage, p_ppave)

        # --- Remote GraniteCurbs overlap cleanup strictly inside East Gate apron X in [8, 25], Y in [-48, -39] ---
        p_gcurb = "/ZGCA/Visual/Exterior/Surround_Ground_Details/Geometry/GraniteCurbs"
        d_gcurb = _read_mesh_arrays(base_stage.GetPrimAtPath(p_gcurb))
        keep_gcurb = np.ones(len(d_gcurb["faces"]), dtype=bool)
        gcurb_removed = 0
        for fi, face in enumerate(d_gcurb["faces"]):
            sub = d_gcurb["pts"][face]
            ctr = sub.mean(axis=0)
            if 8.0 <= ctr[0] <= 25.0 and -48.0 <= ctr[1] <= -39.0:
                keep_gcurb[fi] = False
                gcurb_removed += 1
        pruning_report["remote_granite_curbs_gate_apron"] = _author_filtered_mesh_override(ov_stage, p_gcurb, d_gcurb, keep_gcurb)

        # --- Colliders for AS-51796306 fixed structures (SecurityKiosk, Drive_C5/C9, CollegeSign, ParkingSign, Rail, TreeSeat) ---
        col_scope = Sdf.Path("/ZGCA/Colliders/C_Zone_Gate_V6")
        ov_stage.DefinePrim(col_scope, "Scope")
        for box in gate_stats["collider_boxes"]:
            _define_collider_cube(ov_stage, col_scope.AppendChild(box["name"]), box["center"], box["size"])

        ov_stage.GetRootLayer().Save()

        # 4. Write top-level entrypoints in ASCII temp dir, then copy all generated files into remote_dir
        merged_entry_tmp = out_root / "campus_merged_s224.usda"
        m_stage = Usd.Stage.CreateNew(merged_entry_tmp.as_posix())
        UsdGeom.SetStageUpAxis(m_stage, UsdGeom.Tokens.z)
        UsdGeom.SetStageMetersPerUnit(m_stage, 1.0)
        m_stage.SetDefaultPrim(m_stage.OverridePrim("/ZGCA"))
        m_stage.SetMetadata(
            "documentation",
            "ZGCA Merged Master Stage: Remote Stage 224 Photorealism & Surroundings + Local OpenZGCA C-Zone Gate V6 (AS-51796306) with exact scenePatch pruning.",
        )
        m_stage.GetRootLayer().subLayerPaths = [
            "./merged_c_zone/c_zone_merge_override.usda",
            "./campus_stage224_realism.usda",
        ]
        m_stage.GetRootLayer().Save()

        sim_entry_tmp = out_root / "campus_merged_s224_sim.usda"
        s_stage = Usd.Stage.CreateNew(sim_entry_tmp.as_posix())
        UsdGeom.SetStageUpAxis(s_stage, UsdGeom.Tokens.z)
        UsdGeom.SetStageMetersPerUnit(s_stage, 1.0)
        s_stage.SetDefaultPrim(s_stage.OverridePrim("/ZGCA"))
        s_stage.SetMetadata(
            "documentation",
            "ZGCA Merged Simulation Stage (Isaac Sim 5.1 + PhysX): campus_merged_s224 with review cameras and photo reference boards deactivated.",
        )
        s_stage.GetRootLayer().subLayerPaths = ["./campus_merged_s224.usda"]
        for review_prim in ("/ZGCA/GroundReview", "/ZGCA/PhotoReferences94", "/ZGCA/PhotoReferences97", "/ZGCA/PhotoReferences98", "/ZGCA/RoofReview99"):
            s_stage.OverridePrim(review_prim).SetActive(False)
        s_stage.GetRootLayer().Save()

        # Copy all newly authored files into remote_dir (non-destructive to existing Stage 224 files)
        dst_merged_dir = remote_dir / "merged_c_zone"
        if dst_merged_dir.exists():
            shutil.rmtree(dst_merged_dir)
        shutil.copytree(merged_dir, dst_merged_dir)
        shutil.copy2(merged_entry_tmp, remote_dir / "campus_merged_s224.usda")
        shutil.copy2(sim_entry_tmp, remote_dir / "campus_merged_s224_sim.usda")

        # 5. Verify composed merged stage loads cleanly via ASCII junction
        merged_entry = link_dir / "campus_merged_s224.usda"
        sim_entry = link_dir / "campus_merged_s224_sim.usda"
        print("[merge] Verifying composed campus_merged_s224.usda & campus_merged_s224_sim.usda...")
        v_stage = Usd.Stage.Open(merged_entry.as_posix(), Usd.Stage.LoadAll)
        v_prims = 0
        v_gate_meshes = 0
        v_gate_tris = 0
        v_colliders = 0
        v_gate_colliders = 0
        for p in v_stage.Traverse():
            v_prims += 1
            ps = str(p.GetPath())
            if ps.startswith("/ZGCA/Visual/Exterior/C_Zone_Gate_V6/") and p.GetTypeName() == "Mesh":
                v_gate_meshes += 1
                fvc = UsdGeom.Mesh(p).GetFaceVertexCountsAttr().Get() or []
                v_gate_tris += sum(max(0, c - 2) for c in fvc)
            if ps.startswith("/ZGCA/Colliders/") and p.HasAPI(UsdPhysics.CollisionAPI):
                v_colliders += 1
                if ps.startswith("/ZGCA/Colliders/C_Zone_Gate_V6/"):
                    v_gate_colliders += 1

        sim_stage_chk = Usd.Stage.Open(sim_entry.as_posix(), Usd.Stage.LoadAll)
        sim_cameras = sum(1 for p in sim_stage_chk.Traverse() if p.GetTypeName() == "Camera")

        report = {
            "schema": "openzgca-merge-report/1",
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "base_stage": "campus_stage224_realism.usda",
            "merged_entrypoints": ["campus_merged_s224.usda", "campus_merged_s224_sim.usda"],
            "gate_v6_payload": gate_stats,
            "meeting_c8_payload": meeting_stats,
            "textures_added": tex_store.summary()["count"],
            "textures_added_bytes": tex_store.summary()["total_bytes"],
            "pruning": pruning_report,
            "verification": {
                "composed_prims": v_prims,
                "gate_v6_meshes_mounted": v_gate_meshes,
                "gate_v6_tris_mounted": v_gate_tris,
                "total_colliders": v_colliders,
                "gate_v6_colliders_added": v_gate_colliders,
                "sim_stage_cameras": sim_cameras,
            },
            "elapsed_seconds": round(time.perf_counter() - t0, 2),
        }
        (dst_merged_dir / "merge_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        # 6. Build incremental manifest of ONLY newly created merge files for fast SSH push to zgca
        delta_files = [
            remote_dir / "campus_merged_s224.usda",
            remote_dir / "campus_merged_s224_sim.usda",
        ] + sorted(p for p in dst_merged_dir.rglob("*") if p.is_file() and p.name != "merge_manifest.json")
        manifest_entries = []
        for fp in delta_files:
            rel = fp.relative_to(remote_dir).as_posix()
            manifest_entries.append({
                "path": rel,
                "bytes": fp.stat().st_size,
                "sha256": _sha256_file(fp),
            })
        manifest = {
            "schema": "openzgca-merge-delta-manifest/1",
            "created_at": report["created_at"],
            "total_files": len(manifest_entries),
            "total_bytes": sum(e["bytes"] for e in manifest_entries),
            "files": manifest_entries,
        }
        (dst_merged_dir / "merge_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"[merge] DONE in {report['elapsed_seconds']}s | delta_files={manifest['total_files']} ({manifest['total_bytes']/1e6:.2f} MB) | prims={v_prims} | colliders={v_colliders}")
        return report
    finally:
        subprocess.run(["cmd", "/c", "rmdir", str(link_dir)], check=False)


def main():
    parser = argparse.ArgumentParser(description="Merge remote zgca Stage 224 USD with local OpenZGCA C-zone updates.")
    parser.add_argument("--remote-dir", type=Path, default=DEFAULT_REMOTE_DIR)
    parser.add_argument("--gate-glb", type=Path, default=DEFAULT_GATE_GLB)
    parser.add_argument("--meeting-glb", type=Path, default=DEFAULT_MEETING_GLB)
    parser.add_argument("--tasks-json", type=Path, default=DEFAULT_TASKS_JSON)
    args = parser.parse_args()
    run_merge(args.remote_dir, args.gate_glb, args.meeting_glb, args.tasks_json)


if __name__ == "__main__":
    main()
