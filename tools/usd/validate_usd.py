"""Strict automated validator for OpenZGCA OpenUSD export bundles.

Returns exit code 0 on 100% PASS, non-zero on any spec violation.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, List

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdLux, UsdPhysics, UsdShade


def _to_rel_posix(target: Path, base: Path = Path(".")) -> str:
    try:
        rel = os.path.relpath(target, start=base)
    except ValueError:
        rel = str(target)
    return rel.replace("\\", "/")


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def validate_bundle(bundle_dir_str: str) -> dict:
    errors: List[str] = []
    warnings: List[str] = []

    bundle_rel = _to_rel_posix(Path(bundle_dir_str), Path("."))
    orig_bundle = Path(bundle_rel)
    if not (orig_bundle / "campus.usda").exists():
        raise FileNotFoundError(f"Missing campus.usda in {bundle_rel}")

    # Copy into an ASCII temp directory if the absolute path contains non-ASCII chars (Windows pxr limit).
    tmp_ctx = None
    try:
        orig_abs = str(orig_bundle.resolve())
        if not orig_abs.isascii():
            tmp_ctx = tempfile.TemporaryDirectory(prefix="oz_usd_val_")
            bundle = Path(tmp_ctx.name) / "bundle"
            shutil.copytree(orig_bundle, bundle)
            campus_rel = (bundle / "campus.usda").as_posix()
        else:
            bundle = orig_bundle
            campus_rel = f"{bundle_rel}/campus.usda"
        return _validate_bundle_inner(bundle_rel, orig_bundle, bundle, campus_rel)
    finally:
        if tmp_ctx is not None:
            tmp_ctx.cleanup()


def _validate_bundle_inner(bundle_rel: str, orig_bundle: Path, bundle: Path, campus_rel: str) -> dict:
    errors: List[str] = []
    warnings: List[str] = []

    # 1. Timing LoadNone (main layer + colliders) vs LoadAll
    t0 = time.perf_counter()
    stage_none = Usd.Stage.Open(campus_rel, Usd.Stage.LoadNone)
    load_none_ms = (time.perf_counter() - t0) * 1000.0

    # Stage metadata checks
    up_axis = UsdGeom.GetStageUpAxis(stage_none)
    mpu = UsdGeom.GetStageMetersPerUnit(stage_none)
    default_prim = stage_none.GetDefaultPrim()
    if up_axis != UsdGeom.Tokens.z:
        errors.append(f"upAxis is {up_axis}, expected Z")
    if abs(mpu - 1.0) > 1e-6:
        errors.append(f"metersPerUnit is {mpu}, expected 1.0")
    if not default_prim or default_prim.GetName() != "ZGCA":
        errors.append(f"defaultPrim is {default_prim.GetName() if default_prim else None}, expected ZGCA")

    t1 = time.perf_counter()
    stage_none.Load()
    load_payloads_ms = (time.perf_counter() - t1) * 1000.0
    load_all_ms = load_none_ms + load_payloads_ms
    stage = stage_none

    # 2. Traverse full stage: forbidden prims, materials, meshes, colliders
    prim_count = 0
    visual_meshes = 0
    visual_verts = 0
    visual_tris = 0
    degen_tris = 0
    collider_count = 0
    ground_top_z = None
    materials_checked = 0
    normal_maps_checked = 0
    tex_refs_seen = set()

    for prim in stage.Traverse():
        prim_count += 1
        ptype = prim.GetTypeName()
        ppath = str(prim.GetPath())
        lname = prim.GetName().lower()

        if ptype == "PhysicsScene":
            errors.append(f"Forbidden PhysicsScene prim: {ppath}")
        if prim.IsA(UsdLux.LightAPI) or "Light" in ptype and ptype.endswith("Light"):
            errors.append(f"Forbidden Light prim: {ppath} ({ptype})")
        if ptype == "Camera":
            errors.append(f"Forbidden Camera prim: {ppath}")
        if ppath.startswith("/ZGCA/Visual") and any(
            seg.lower() in ("sky", "skydome", "sky_dome", "hill", "hills") for seg in ppath.split("/")
        ):
            warnings.append(f"Suspicious sky/hill naming under Visual: {ppath}")

        is_under_colliders = ppath.startswith("/ZGCA/Colliders/")
        is_under_visual = ppath.startswith("/ZGCA/Visual/")

        if is_under_visual and prim.HasAPI(UsdPhysics.CollisionAPI):
            errors.append(f"Visual prim must NOT have CollisionAPI: {ppath}")

        if is_under_colliders and ptype in ("Cube", "Mesh", "Cylinder", "Sphere", "Capsule"):
            collider_count += 1
            img = UsdGeom.Imageable(prim)
            purpose = img.GetPurposeAttr().Get()
            vis = img.GetVisibilityAttr().Get()
            if purpose != UsdGeom.Tokens.guide:
                errors.append(f"Collider {ppath} purpose={purpose}, expected 'guide'")
            if vis != UsdGeom.Tokens.invisible:
                errors.append(f"Collider {ppath} visibility={vis}, expected 'invisible'")
            if not prim.HasAPI(UsdPhysics.CollisionAPI):
                errors.append(f"Collider {ppath} missing UsdPhysics.CollisionAPI")
            if ppath == "/ZGCA/Colliders/Ground/Campus_Walkable_Ground":
                pts = UsdGeom.Mesh(prim).GetPointsAttr().Get()
                if pts:
                    ground_top_z = float(max(p[2] for p in pts))
                    if abs(ground_top_z - 0.0) > 1e-4:
                        errors.append(f"Campus_Walkable_Ground top Z={ground_top_z}, expected 0.0")

        if ptype == "Material":
            materials_checked += 1
            mat = UsdShade.Material(prim)
            surf_out = mat.GetSurfaceOutput()
            if not surf_out or not surf_out.HasConnectedSource():
                errors.append(f"Material {ppath} missing outputs:surface connection")
            else:
                src_api, src_name, _ = surf_out.GetConnectedSource()
                src_shader = UsdShade.Shader(src_api.GetPrim())
                sid = src_shader.GetIdAttr().Get()
                if sid != "UsdPreviewSurface":
                    errors.append(f"Material {ppath} shader id={sid}, expected UsdPreviewSurface")
            # Reject OmniPBR / MDL outputs
            for out in mat.GetOutputs():
                if out.GetBaseName() != "surface" and out.HasConnectedSource():
                    errors.append(f"Material {ppath} has non-surface output connected: {out.GetName()}")
            # Validate texture shaders inside this Material
            for child in prim.GetAllChildren():
                if child.GetTypeName() != "Shader":
                    continue
                sh = UsdShade.Shader(child)
                sid = sh.GetIdAttr().Get() or ""
                if "mdl" in sid.lower() or "omnipbr" in sid.lower():
                    errors.append(f"Forbidden MDL/OmniPBR shader {child.GetPath()} ({sid})")
                if sid == "UsdPrimvarReader_float2":
                    vn = sh.GetInput("varname").Get()
                    if vn != "st":
                        errors.append(f"UV primvar reader {child.GetPath()} uses varname={vn}, expected 'st'")
                if sid == "UsdUVTexture":
                    ap = sh.GetInput("file").Get()
                    if not ap or not ap.path:
                        errors.append(f"Texture shader {child.GetPath()} has empty file path")
                        continue
                    raw_p = ap.path.replace("\\", "/")
                    if os.path.isabs(raw_p) or ":" in raw_p:
                        errors.append(f"Texture path must be relative: {child.GetPath()} -> {raw_p}")
                    if raw_p.lower().endswith(".webp"):
                        errors.append(f"Forbidden .webp texture: {child.GetPath()} -> {raw_p}")
                    if not (raw_p.lower().endswith(".png") or raw_p.lower().endswith(".jpg") or raw_p.lower().endswith(".jpeg")):
                        errors.append(f"Texture must be PNG/JPG: {child.GetPath()} -> {raw_p}")
                    # Resolve relative to defining layer or bundle
                    resolved = None
                    for layer in stage.GetUsedLayers():
                        pass
                    # Direct resolve from shader prim's attribute asset resolvedPath
                    resolved_str = ap.resolvedPath
                    if resolved_str:
                        resolved = Path(resolved_str)
                    else:
                        candidate = bundle / raw_p.lstrip("./")
                        if candidate.exists():
                            resolved = candidate
                    if not resolved or not resolved.exists():
                        errors.append(f"Unresolved texture file for {child.GetPath()}: {raw_p}")
                    else:
                        tex_refs_seen.add(resolved.resolve())
                    cs = sh.GetInput("sourceColorSpace").Get()
                    cname = child.GetName().lower()
                    if "norm" in cname:
                        normal_maps_checked += 1
                        if cs != "raw":
                            errors.append(f"Normal map {child.GetPath()} colorSpace={cs}, expected 'raw'")
                        sc = sh.GetInput("scale").Get()
                        bi = sh.GetInput("bias").Get()
                        if sc is None or not all(abs(a - b) < 1e-4 for a, b in zip(sc, (2.0, 2.0, 2.0, 1.0))):
                            errors.append(f"Normal map {child.GetPath()} scale={sc}, expected (2,2,2,1)")
                        if bi is None or not all(abs(a - b) < 1e-4 for a, b in zip(bi, (-1.0, -1.0, -1.0, 0.0))):
                            errors.append(f"Normal map {child.GetPath()} bias={bi}, expected (-1,-1,-1,0)")
                    elif "rough" in cname or "metal" in cname:
                        if cs != "raw":
                            errors.append(f"Data map {child.GetPath()} colorSpace={cs}, expected 'raw'")
                    elif "diffuse" in cname or "emissive" in cname:
                        if cs != "sRGB":
                            errors.append(f"Color map {child.GetPath()} colorSpace={cs}, expected 'sRGB'")

        if is_under_visual and ptype == "Mesh":
            visual_meshes += 1
            mesh = UsdGeom.Mesh(prim)
            if mesh.GetSubdivisionSchemeAttr().Get() != UsdGeom.Tokens.none:
                errors.append(f"Mesh {ppath} subdivisionScheme is not 'none'")
            ext = mesh.GetExtentAttr().Get()
            if not ext or len(ext) != 2:
                errors.append(f"Mesh {ppath} missing extent")
            pts = np.asarray(mesh.GetPointsAttr().Get() or [], dtype=np.float32)
            idx = np.asarray(mesh.GetFaceVertexIndicesAttr().Get() or [], dtype=np.int32)
            if len(pts) == 0 or len(idx) < 3:
                errors.append(f"Mesh {ppath} empty geometry")
                continue
            if not np.all(np.isfinite(pts)):
                errors.append(f"Mesh {ppath} contains NaN/Inf vertices")
            nrms = mesh.GetNormalsAttr().Get()
            if nrms is not None:
                n_arr = np.asarray(nrms, dtype=np.float32)
                if not np.all(np.isfinite(n_arr)):
                    errors.append(f"Mesh {ppath} contains NaN/Inf normals")
            visual_verts += len(pts)
            tris = idx.reshape(-1, 3)
            visual_tris += len(tris)
            v0, v1, v2 = pts[tris[:, 0]], pts[tris[:, 1]], pts[tris[:, 2]]
            areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
            degen_tris += int((areas <= 1e-8).sum())

            # Ensure meshes bound to textured materials have `st` primvar
            binding = UsdShade.MaterialBindingAPI(prim)
            mat, _ = binding.ComputeBoundMaterial()
            if mat:
                uses_tex = any(
                    UsdShade.Shader(c).GetIdAttr().Get() == "UsdUVTexture"
                    for c in mat.GetPrim().GetAllChildren()
                    if c.GetTypeName() == "Shader"
                )
                if uses_tex:
                    pv = UsdGeom.PrimvarsAPI(prim).GetPrimvar("st")
                    if not pv or not pv.HasValue():
                        errors.append(f"Textured mesh {ppath} missing primvars:st")

    # 3. Validate ./textures/ files (PNG/JPG only, <= 2048 px, non-blank)
    tex_dir = bundle / "textures"
    tex_files = sorted(tex_dir.glob("*")) if tex_dir.exists() else []
    tex_total_bytes = 0
    for tf in tex_files:
        if not tf.is_file():
            continue
        tex_total_bytes += tf.stat().st_size
        if tf.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            errors.append(f"Invalid texture extension: {tf.name}")
            continue
        with Image.open(tf) as im:
            im.load()
            w, h = im.size
            if max(w, h) > 2048:
                errors.append(f"Texture exceeds 2048 px: {tf.name} ({w}x{h})")
            arr = np.asarray(im.convert("RGB"), dtype=np.float32)
            if float(arr.std()) < 1e-4:
                warnings.append(f"Constant-color texture: {tf.name} ({w}x{h})")

    # 4. Validate scene_meta.json and manifest.json SHA-256
    sm_path = bundle / "scene_meta.json"
    mf_path = bundle / "manifest.json"
    if not sm_path.exists():
        errors.append("Missing scene_meta.json")
    else:
        sm = json.loads(sm_path.read_text(encoding="utf-8"))
        if sm.get("up_axis") != "Z" or sm.get("meters_per_unit") != 1.0 or not sm.get("entrances"):
            errors.append("scene_meta.json missing required fields")
    if not mf_path.exists():
        errors.append("Missing manifest.json")
    else:
        mf = json.loads(mf_path.read_text(encoding="utf-8"))
        for entry in mf.get("files", []):
            fp = bundle / entry["path"]
            if not fp.exists():
                errors.append(f"Manifest file missing: {entry['path']}")
            elif _sha256(fp) != entry["sha256"]:
                errors.append(f"Manifest SHA-256 mismatch: {entry['path']}")

    if collider_count == 0:
        errors.append("No colliders found under /ZGCA/Colliders/")
    if ground_top_z is None:
        errors.append("Missing /ZGCA/Colliders/Ground/Campus_Walkable_Ground")

    total_bytes = sum(f.stat().st_size for f in bundle.rglob("*") if f.is_file())
    report = {
        "bundle": bundle_rel,
        "status": "PASS" if not errors else "FAIL",
        "errors": errors,
        "warnings": warnings,
        "stats": {
            "load_none_ms": round(load_none_ms, 1),
            "load_payloads_ms": round(load_payloads_ms, 1),
            "load_all_ms": round(load_all_ms, 1),
            "prim_count": prim_count,
            "visual_meshes": visual_meshes,
            "visual_vertices": visual_verts,
            "visual_triangles": visual_tris,
            "degenerate_triangles": degen_tris,
            "materials_checked": materials_checked,
            "normal_maps_checked": normal_maps_checked,
            "texture_files": len(tex_files),
            "texture_bytes": tex_total_bytes,
            "collider_count": collider_count,
            "ground_top_z": ground_top_z,
            "total_bytes": total_bytes,
        },
    }
    return report


def main():
    parser = argparse.ArgumentParser(description="Validate an OpenZGCA OpenUSD bundle.")
    parser.add_argument("bundle", nargs="?", default=".local/usd-export/openzgca_usd", help="Path to bundle directory.")
    parser.add_argument("--json-out", default="", help="Optional path to write JSON validation report.")
    args = parser.parse_args()
    report = validate_bundle(args.bundle)
    if args.json_out:
        Path(args.json_out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json_out).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    s = report["stats"]
    print(f"[validate_usd] {report['status']} | {report['bundle']}")
    print(f"  LoadNone={s['load_none_ms']} ms | LoadPayloads={s['load_payloads_ms']} ms | LoadAll={s['load_all_ms']} ms | size={s['total_bytes']/1e6:.2f} MB")
    print(f"  prims={s['prim_count']} | visual_meshes={s['visual_meshes']} | verts={s['visual_vertices']} | tris={s['visual_triangles']} (degen={s['degenerate_triangles']})")
    print(f"  mats={s['materials_checked']} | normal_maps={s['normal_maps_checked']} | textures={s['texture_files']} ({s['texture_bytes']/1e6:.2f} MB)")
    print(f"  colliders={s['collider_count']} | ground_top_z={s['ground_top_z']}")
    if report["warnings"]:
        print(f"  WARNINGS ({len(report['warnings'])}):")
        for w in report["warnings"][:15]:
            print(f"    - {w}")
    if report["errors"]:
        print(f"  ERRORS ({len(report['errors'])}):")
        for e in report["errors"][:30]:
            print(f"    - {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
