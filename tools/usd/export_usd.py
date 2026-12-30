"""OpenZGCA -> OpenUSD (.usdc / .usda) complete export pipeline.

Satisfies Isaac Sim 5.1 + PhysX + Blender Cycles conventions:
- upAxis="Z", metersPerUnit=1.0, defaultPrim="ZGCA", ground top strictly z=0.0
- No PhysicsScene, no sky dome, no global lights, no cameras
- Pure UsdPreviewSurface materials (outputs:surface only), UV primvar `st`
- Relative PNG/JPG textures under ./textures/ (zero .webp, max 2048 px)
- OpenGL normal maps with scale=(2,2,2,1), bias=(-1,-1,-1,0)
- Low-poly colliders under /ZGCA/Colliders with purpose="guide", visibility="invisible", UsdPhysics.CollisionAPI
- Heavy visual geometry split into Payload .usdc files; colliders kept in main layer
- Playwright headless Chrome Canvas baking by default (--skip-canvas for quick debugging)
- Writes scene_meta.json and manifest.json (with SHA-256 checksums for SSH bidirectional sync)

Run from OpenZGCA root so pxr receives relative paths cleanly on Windows Unicode workspaces.
"""

from __future__ import annotations

import argparse
import hashlib
import http.server
import json
import math
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, Vt

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from glb_reader import GltfAsset, read_glb
from usd_colliders import build_colliders
from usd_materials import StageMaterialBuilder, TextureStore, sanitize_prim_name


DEFAULT_OUT = ".local/usd-export/openzgca_usd"


def _to_rel_posix(target: Path, base: Path = Path(".")) -> str:
    try:
        rel = os.path.relpath(target, start=base)
    except ValueError:
        rel = str(target)
    return rel.replace("\\", "/")


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _create_stage(rel_path: str, root_name: str = "ZGCA") -> Tuple[Usd.Stage, Sdf.Path]:
    p = Path(rel_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists():
        p.unlink()
    stage = Usd.Stage.CreateNew(rel_path)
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
    optimize_level: int,
) -> Tuple[np.ndarray, Optional[np.ndarray], Optional[np.ndarray], Optional[np.ndarray], np.ndarray, int]:
    """Filter non-finite / degenerate triangles, fix normals, and optionally weld duplicate vertices."""
    tris = indices.reshape(-1, 3).astype(np.int64)
    if len(tris) == 0 or len(positions) == 0:
        return positions[:0], None, None, None, np.zeros((0,), dtype=np.int32), 0

    # Filter out-of-range indices
    n_verts = len(positions)
    valid = np.all((tris >= 0) & (tris < n_verts), axis=1)
    tris = tris[valid]

    # Filter NaN/Inf positions
    finite_v = np.all(np.isfinite(positions), axis=1)
    if not np.all(finite_v):
        positions = np.where(np.isfinite(positions), positions, 0.0).astype(np.float32)
        valid_f = np.all(finite_v[tris], axis=1)
        tris = tris[valid_f]

    degen_removed = 0
    if len(tris) > 0:
        v0 = positions[tris[:, 0]]
        v1 = positions[tris[:, 1]]
        v2 = positions[tris[:, 2]]
        areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
        if optimize_level >= 1:
            keep = areas > 1e-8
            degen_removed = int((~keep).sum())
            tris = tris[keep]

    if len(tris) == 0:
        return positions[:0], None, None, None, np.zeros((0,), dtype=np.int32), degen_removed

    # Sanitize normals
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

    # Compact to referenced vertices first
    used_idx, inverse = np.unique(tris.reshape(-1), return_inverse=True)
    positions = positions[used_idx]
    normals = normals[used_idx]
    if uvs is not None and len(uvs) == n_verts:
        uvs = np.where(np.isfinite(uvs), uvs, 0.0).astype(np.float32)[used_idx]
    else:
        uvs = None
    if colors is not None and len(colors) == n_verts:
        colors = np.clip(np.where(np.isfinite(colors), colors, 1.0), 0.0, 1.0).astype(np.float32)[used_idx]
    else:
        colors = None
    flat_idx = inverse.astype(np.int32)

    # Quantized vertex welding (preserves hard normals, UVs, and vertex colors)
    if optimize_level >= 1 and len(positions) > 0:
        cols = [np.round(positions * 10000.0).astype(np.int32)]
        cols.append(np.round(normals * 1000.0).astype(np.int32))
        if uvs is not None:
            cols.append(np.round(uvs * 10000.0).astype(np.int32))
        if colors is not None:
            cols.append(np.round(colors * 255.0).astype(np.int32))
        key = np.ascontiguousarray(np.hstack(cols))
        key_view = key.view(np.dtype((np.void, key.dtype.itemsize * key.shape[1]))).ravel()
        _, first_idx, inv_weld = np.unique(key_view, return_index=True, return_inverse=True)
        if len(first_idx) < len(positions):
            positions = positions[first_idx]
            normals = normals[first_idx]
            if uvs is not None:
                uvs = uvs[first_idx]
            if colors is not None:
                colors = colors[first_idx]
            flat_idx = inv_weld[flat_idx].astype(np.int32)

        # Re-prune any triangle collapsed by vertex welding so degenerate count is strictly 0.
        wtris = flat_idx.reshape(-1, 3)
        if len(wtris) > 0:
            v0 = positions[wtris[:, 0]]
            v1 = positions[wtris[:, 1]]
            v2 = positions[wtris[:, 2]]
            areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
            keep = areas > 1e-8
            if not np.all(keep):
                degen_removed += int((~keep).sum())
                wtris = wtris[keep]
                if len(wtris) == 0:
                    return positions[:0], None, None, None, np.zeros((0,), dtype=np.int32), degen_removed
                used2, inv2 = np.unique(wtris.reshape(-1), return_inverse=True)
                positions = positions[used2]
                normals = normals[used2]
                if uvs is not None:
                    uvs = uvs[used2]
                if colors is not None:
                    colors = colors[used2]
                flat_idx = inv2.astype(np.int32)

    return positions, normals, uvs, colors, flat_idx, degen_removed


def _write_usd_mesh(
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
    write_display_color_primvar: bool = False,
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
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(indices[:tri_count * 3].astype(np.int32)))

    if normals is not None and len(normals) == len(positions):
        mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(normals.astype(np.float32)))
        mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)

    pv_api = UsdGeom.PrimvarsAPI(prim)
    if uvs is not None and len(uvs) == len(positions):
        st = pv_api.CreatePrimvar("st", Sdf.ValueTypeNames.TexCoord2fArray, UsdGeom.Tokens.vertex)
        st.Set(Vt.Vec2fArray.FromNumpy(uvs.astype(np.float32)))

    if write_display_color_primvar and colors is not None and len(colors) == len(positions):
        dc = pv_api.CreatePrimvar("displayColor", Sdf.ValueTypeNames.Color3fArray, UsdGeom.Tokens.vertex)
        dc.Set(Vt.Vec3fArray.FromNumpy(colors.astype(np.float32)))

    lo = positions.min(axis=0).tolist()
    hi = positions.max(axis=0).tolist()
    mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*lo), Gf.Vec3f(*hi)]))

    if material is not None:
        UsdShade.MaterialBindingAPI.Apply(prim).Bind(material)
    return mesh


def _run_playwright_extractor(staging_dir: Path) -> dict:
    """Serve repo over Vite on loopback with same-origin /__export/* ingest and bake Canvas textures in headless Chrome."""
    (staging_dir / "batches").mkdir(parents=True, exist_ok=True)
    (staging_dir / "textures").mkdir(parents=True, exist_ok=True)

    vite_port = 4199 + (os.getpid() % 50)
    vite_env = os.environ.copy()
    vite_env["OPENZGCA_EXPORT_PORT"] = str(vite_port)
    vite_env["OPENZGCA_EXPORT_STAGE"] = str(staging_dir.resolve())
    vite_cmd = [
        "npx.cmd" if os.name == "nt" else "npx",
        "vite",
        "--config", "tools/usd/vite.export.config.mjs",
        "--port", str(vite_port),
        "--strictPort",
    ]
    vite_proc = subprocess.Popen(
        vite_cmd,
        env=vite_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )

    try:
        import urllib.request
        url = f"http://127.0.0.1:{vite_port}/tools/usd/harness.html?quality=high"
        ready = False
        for _ in range(80):
            if vite_proc.poll() is not None:
                out = vite_proc.stdout.read() if vite_proc.stdout else ""
                raise RuntimeError(f"Vite exited early:\n{out}")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{vite_port}/tools/usd/harness.html", timeout=1) as r:
                    if r.status == 200:
                        ready = True
                        break
            except Exception:
                time.sleep(0.25)
        if not ready:
            raise RuntimeError("Timed out waiting for Vite export server")

        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(
                    channel="chrome",
                    headless=True,
                    args=["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
                )
            except Exception:
                browser = pw.chromium.launch(
                    headless=True,
                    args=["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
                )
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.on("console", lambda m: print(f"  [browser:{m.type}] {m.text}") if m.type in ("error", "warning") else None)
            page.on("pageerror", lambda e: print(f"  [browser:pageerror] {e}"))
            page.set_default_timeout(180000)
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_function("() => window.__EXPORT_DONE__ === true || Boolean(window.__EXPORT_ERROR__)", timeout=180000)
            browser.close()

        done_path = staging_dir / "done.json"
        meta_path = staging_dir / "meta.json"
        done_result = json.loads(done_path.read_text(encoding="utf-8")) if done_path.exists() else {"ok": False, "error": "missing done.json"}
        if not done_result.get("ok") or not meta_path.exists():
            raise RuntimeError(f"Playwright harness failed: {done_result}")
        return json.loads(meta_path.read_text(encoding="utf-8"))
    finally:
        vite_proc.terminate()
        try:
            vite_proc.wait(timeout=5)
        except Exception:
            vite_proc.kill()


def _run_node_extractor(staging_dir: Path) -> dict:
    cmd = ["node", "tools/usd/extract_node.mjs", str(staging_dir)]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"extract_node.mjs failed:\n{res.stdout}\n{res.stderr}")
    if res.stdout.strip():
        print(" ", res.stdout.strip())
    return json.loads((staging_dir / "meta.json").read_text(encoding="utf-8"))


def _load_batch_bin(path: Path, entry: dict):
    """Read packed binary batch and convert positions & normals from Three.js Y-up to OpenUSD Z-up."""
    raw = path.read_bytes()
    vc = int(entry["vertexCount"])
    uc = int(entry["uvCount"])
    ic = int(entry["indexCount"])
    off = 0

    def take_f32(count: int) -> np.ndarray:
        nonlocal off
        arr = np.frombuffer(raw, dtype=np.float32, count=count, offset=off).copy()
        off += count * 4
        return arr

    p_raw = take_f32(vc * 3).reshape(vc, 3)
    n_raw = take_f32(vc * 3).reshape(vc, 3)
    u_raw = take_f32(uc * 2).reshape(uc, 2) if uc > 0 else None
    c_raw = take_f32(vc * 3).reshape(vc, 3) if entry.get("hasColors") else None
    i_raw = np.frombuffer(raw, dtype=np.uint32, count=ic, offset=off).copy()

    # Three.js Y-up -> OpenUSD Z-up: (x, y, z) -> (x, -z, y). Determinant = +1, winding preserved.
    p_z = np.empty_like(p_raw)
    p_z[:, 0] = p_raw[:, 0]
    p_z[:, 1] = -p_raw[:, 2]
    p_z[:, 2] = p_raw[:, 1]

    n_z = np.empty_like(n_raw)
    n_z[:, 0] = n_raw[:, 0]
    n_z[:, 1] = -n_raw[:, 2]
    n_z[:, 2] = n_raw[:, 1]

    uvs = u_raw if (u_raw is not None and len(u_raw) == vc) else None
    return p_z, n_z, uvs, c_raw, i_raw


def _bucket_textured_vertex_colors(
    positions: np.ndarray,
    normals: np.ndarray,
    uvs: Optional[np.ndarray],
    colors: Optional[np.ndarray],
    indices: np.ndarray,
    step: float = 1.0 / 16.0,
) -> List[Tuple[Tuple[float, float, float], np.ndarray, np.ndarray, Optional[np.ndarray], np.ndarray]]:
    """Split a textured mesh with linear vertex colors into uniform-tint sub-meshes for UsdUVTexture.inputs:scale."""
    tris = indices.reshape(-1, 3)
    if colors is None or len(colors) != len(positions) or len(tris) == 0:
        return [((1.0, 1.0, 1.0), positions, normals, uvs, indices)]
    if float(np.max(np.abs(colors - 1.0))) < 0.02:
        return [((1.0, 1.0, 1.0), positions, normals, uvs, indices)]

    tri_col = (colors[tris[:, 0]] + colors[tris[:, 1]] + colors[tris[:, 2]]) / 3.0
    quant = np.clip(np.round(tri_col / step) * step, 0.0, 2.0)
    keys = np.round(quant / step).astype(np.int32)
    buckets: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    for fi, k in enumerate(map(tuple, keys)):
        buckets[k].append(fi)

    out = []
    for k, face_list in sorted(buckets.items()):
        sub_tris = tris[face_list]
        used, inv = np.unique(sub_tris.reshape(-1), return_inverse=True)
        tint = (
            min(1.0, max(0.0, k[0] * step)),
            min(1.0, max(0.0, k[1] * step)),
            min(1.0, max(0.0, k[2] * step)),
        )
        out.append((
            tint,
            positions[used],
            normals[used],
            uvs[used] if uvs is not None else None,
            inv.astype(np.int32),
        ))
    return out


def _export_procedural_payload(
    rel_usdc: str,
    bundle_dir: Path,
    entries: List[dict],
    staging_dir: Path,
    mat_meta_map: dict,
    tex_store: TextureStore,
    registered_proc_tex: Dict[str, Tuple[str, bool]],
    optimize_level: int,
    root_name: str = "Asset",
) -> dict:
    stage, root_path = _create_stage(rel_usdc, root_name=root_name)
    layer_path = Path(rel_usdc)
    looks_path = root_path.AppendChild("Looks")
    mat_builder = StageMaterialBuilder(stage, layer_path, bundle_dir, tex_store, looks_path)

    geom_root = root_path.AppendChild("Geometry")
    stage.DefinePrim(geom_root, "Scope")

    part_scopes: Dict[str, Sdf.Path] = {}
    used_part_names: Dict[str, int] = {}
    used_mesh_names: Dict[Tuple[str, str], int] = {}

    stats = {
        "meshes": 0,
        "vertices": 0,
        "triangles": 0,
        "degen_removed": 0,
        "materials": 0,
        "bounds_min": [float("inf")] * 3,
        "bounds_max": [float("-inf")] * 3,
    }

    for entry in entries:
        part = entry["part"]
        kind = entry["k"]
        m_meta = mat_meta_map.get(kind, {})
        if part not in part_scopes:
            base = sanitize_prim_name(part, "Part")
            cnt = used_part_names.get(base, 0)
            used_part_names[base] = cnt + 1
            sname = base if cnt == 0 else f"{base}_{cnt}"
            sp = geom_root.AppendChild(sname)
            xf = UsdGeom.Xform.Define(stage, sp)
            xf.GetPrim().SetCustomDataByKey("displayName", part)
            part_scopes[part] = sp
        sp = part_scopes[part]

        pos, nrm, uvs, cols, idx = _load_batch_bin(staging_dir / "batches" / f"{entry['id']}.bin", entry)
        tex_info = registered_proc_tex.get(kind)
        tex_rel = tex_info[0] if tex_info else None
        if tex_rel is not None:
            m_meta = {**m_meta, "hasAlpha": m_meta.get("hasAlpha") or tex_info[1]}
            # Ensure textured meshes always have an `st` primvar.
            if uvs is None:
                uvs = np.zeros((len(pos), 2), dtype=np.float32)
        elif optimize_level >= 1:
            # Drop unused quad UVs on untextured procedural batches (cuts payload bytes ~20%).
            uvs = None

        if tex_rel is not None and m_meta.get("vertexColors", True) and cols is not None:
            sub_meshes = _bucket_textured_vertex_colors(pos, nrm, uvs, cols, idx)
        else:
            sub_meshes = [(None, pos, nrm, uvs, idx)]

        for s_idx, (tint, sp_pos, sp_nrm, sp_uvs, sp_idx) in enumerate(sub_meshes):
            cp, cn, cu, cc, ci, deg = _clean_geometry(
                sp_pos, sp_nrm, sp_uvs, None if tint is not None else cols if len(sub_meshes) == 1 else None,
                sp_idx, optimize_level,
            )
            stats["degen_removed"] += deg
            if len(cp) == 0 or len(ci) < 3:
                continue

            mat = mat_builder.get_procedural_material(kind, m_meta, tex_rel, tint_linear=tint)
            mesh_base = sanitize_prim_name(kind, "Mesh")
            if len(sub_meshes) > 1:
                mesh_base = f"{mesh_base}_v{s_idx}"
            key = (str(sp), mesh_base)
            mcnt = used_mesh_names.get(key, 0)
            used_mesh_names[key] = mcnt + 1
            mname = mesh_base if mcnt == 0 else f"{mesh_base}_{mcnt}"

            write_dc = (tex_rel is None) and bool(m_meta.get("vertexColors", True)) and (cc is not None)
            _write_usd_mesh(
                stage,
                sp.AppendChild(mname),
                cp, cn, cu, cc, ci,
                mat,
                display_name=f"{part} | {kind}",
                double_sided=bool(m_meta.get("doubleSided", False)),
                write_display_color_primvar=write_dc,
            )
            stats["meshes"] += 1
            stats["vertices"] += len(cp)
            stats["triangles"] += len(ci) // 3
            lo = cp.min(axis=0)
            hi = cp.max(axis=0)
            for ax in range(3):
                stats["bounds_min"][ax] = min(stats["bounds_min"][ax], float(lo[ax]))
                stats["bounds_max"][ax] = max(stats["bounds_max"][ax], float(hi[ax]))

    stats["materials"] = len(mat_builder._cache)
    if stats["meshes"] > 0:
        bmin = Gf.Vec3f(*stats["bounds_min"])
        bmax = Gf.Vec3f(*stats["bounds_max"])
        UsdGeom.ModelAPI.Apply(stage.GetDefaultPrim()).SetExtentsHint(Vt.Vec3fArray([bmin, bmax]))
    stage.GetRootLayer().Save()
    if stats["meshes"] == 0:
        stats["bounds_min"] = [0.0, 0.0, 0.0]
        stats["bounds_max"] = [0.0, 0.0, 0.0]
    return stats


def _export_glb_payload(
    rel_usdc: str,
    bundle_dir: Path,
    asset: GltfAsset,
    tex_store: TextureStore,
    optimize_level: int,
    root_name: str = "Asset",
    hint_prefix: str = "asset",
) -> dict:
    """Export a GLB asset to a clean .usdc Payload; at optimize_level>=1 merge same-material static primitives."""
    stage, root_path = _create_stage(rel_usdc, root_name=root_name)
    layer_path = Path(rel_usdc)
    looks_path = root_path.AppendChild("Looks")
    mat_builder = StageMaterialBuilder(stage, layer_path, bundle_dir, tex_store, looks_path)

    geom_root = root_path.AppendChild("Geometry")
    stage.DefinePrim(geom_root, "Scope")

    stats = {
        "meshes": 0,
        "vertices": 0,
        "triangles": 0,
        "degen_removed": 0,
        "materials": 0,
        "raw_primitives": len(asset.primitives),
        "bounds_min": [float("inf")] * 3,
        "bounds_max": [float("-inf")] * 3,
    }

    # Pre-resolve materials once per unique glTF material index so textures are encoded only once per asset.
    mat_by_index: Dict[Optional[int], Tuple[UsdShade.Material, bool, bool]] = {}
    prim_items = []
    for p in asset.primitives:
        midx = p.material_index
        if midx not in mat_by_index:
            gm = asset.materials[midx] if (midx is not None and midx < len(asset.materials)) else None
            mat = mat_builder.get_gltf_material(gm, hint_prefix=hint_prefix)
            has_tex = bool(gm and (gm.base_color_image is not None or gm.normal_image is not None or gm.metallic_roughness_image is not None or gm.emissive_image is not None))
            double_sided = bool(gm.double_sided) if gm else False
            mat_by_index[midx] = (mat, has_tex, double_sided)
        mat, has_tex, double_sided = mat_by_index[midx]
        prim_items.append((p, mat, has_tex, double_sided))

    if optimize_level >= 1:
        # Round 1 optimization: merge fragmented same-material static sub-meshes into compact meshes.
        groups: Dict[Tuple[str, bool, bool, bool], list] = defaultdict(list)
        for p, mat, has_tex, ds in prim_items:
            key = (str(mat.GetPath()), ds, p.uvs is not None, p.colors is not None)
            groups[key].append((p, mat, has_tex, ds))

        used_names: Dict[str, int] = {}
        for (mat_path_str, ds, has_uv, has_col), items in sorted(groups.items()):
            mat = items[0][1]
            has_tex = any(it[2] for it in items)
            pos_list, nrm_list, uv_list, col_list, idx_list = [], [], [], [], []
            v_off = 0
            for p, _, _, _ in items:
                pos_list.append(p.positions)
                nrm_list.append(p.normals if p.normals is not None else np.tile([0.0, 0.0, 1.0], (len(p.positions), 1)).astype(np.float32))
                if has_uv:
                    uv_list.append(p.uvs if p.uvs is not None else np.zeros((len(p.positions), 2), dtype=np.float32))
                if has_col:
                    col_list.append(p.colors if p.colors is not None else np.ones((len(p.positions), 3), dtype=np.float32))
                idx_list.append(p.indices.astype(np.int64) + v_off)
                v_off += len(p.positions)

            merged_pos = np.vstack(pos_list)
            merged_nrm = np.vstack(nrm_list)
            merged_uv = (np.vstack(uv_list) if has_uv else np.zeros((len(merged_pos), 2), dtype=np.float32)) if has_tex else None
            merged_col = np.vstack(col_list) if has_col else None
            merged_idx = np.concatenate(idx_list)

            cp, cn, cu, cc, ci, deg = _clean_geometry(merged_pos, merged_nrm, merged_uv, merged_col, merged_idx, optimize_level)
            stats["degen_removed"] += deg
            if len(cp) == 0 or len(ci) < 3:
                continue

            base_name = sanitize_prim_name(Sdf.Path(mat_path_str).name.removeprefix("M_") + "_Mesh", "Mesh")
            cnt = used_names.get(base_name, 0)
            used_names[base_name] = cnt + 1
            mname = base_name if cnt == 0 else f"{base_name}_{cnt}"
            _write_usd_mesh(
                stage,
                geom_root.AppendChild(mname),
                cp, cn, cu, cc, ci,
                mat,
                display_name=mname,
                double_sided=ds,
                write_display_color_primvar=(not has_tex and cc is not None),
            )
            stats["meshes"] += 1
            stats["vertices"] += len(cp)
            stats["triangles"] += len(ci) // 3
            lo, hi = cp.min(axis=0), cp.max(axis=0)
            for ax in range(3):
                stats["bounds_min"][ax] = min(stats["bounds_min"][ax], float(lo[ax]))
                stats["bounds_max"][ax] = max(stats["bounds_max"][ax], float(hi[ax]))
    else:
        used_names: Dict[str, int] = {}
        for p, mat, has_tex, ds in prim_items:
            uvs = p.uvs if p.uvs is not None else (np.zeros((len(p.positions), 2), dtype=np.float32) if has_tex else None)
            cp, cn, cu, cc, ci, deg = _clean_geometry(p.positions, p.normals, uvs, p.colors, p.indices, optimize_level=0)
            stats["degen_removed"] += deg
            if len(cp) == 0 or len(ci) < 3:
                continue
            base = sanitize_prim_name(p.node_name, "Mesh")
            cnt = used_names.get(base, 0)
            used_names[base] = cnt + 1
            mname = base if cnt == 0 else f"{base}_{cnt}"
            _write_usd_mesh(
                stage,
                geom_root.AppendChild(mname),
                cp, cn, cu, cc, ci,
                mat,
                display_name=p.node_name,
                double_sided=ds,
                write_display_color_primvar=(not has_tex and cc is not None),
            )
            stats["meshes"] += 1
            stats["vertices"] += len(cp)
            stats["triangles"] += len(ci) // 3
            lo, hi = cp.min(axis=0), cp.max(axis=0)
            for ax in range(3):
                stats["bounds_min"][ax] = min(stats["bounds_min"][ax], float(lo[ax]))
                stats["bounds_max"][ax] = max(stats["bounds_max"][ax], float(hi[ax]))

    stats["materials"] = len(mat_builder._cache)
    if stats["meshes"] > 0:
        UsdGeom.ModelAPI.Apply(stage.GetDefaultPrim()).SetExtentsHint(
            Vt.Vec3fArray([Gf.Vec3f(*stats["bounds_min"]), Gf.Vec3f(*stats["bounds_max"])])
        )
    else:
        stats["bounds_min"] = [0.0, 0.0, 0.0]
        stats["bounds_max"] = [0.0, 0.0, 0.0]
    stage.GetRootLayer().Save()
    return stats


def _add_payload_ref(stage: Usd.Stage, path: Sdf.Path, rel_asset: str, *, translate=None, rotate_z=None, scale=None, display_name: str = "") -> Usd.Prim:
    xf = UsdGeom.Xform.Define(stage, path)
    prim = xf.GetPrim()
    if display_name:
        prim.SetCustomDataByKey("displayName", display_name)
    if translate is not None:
        xf.AddTranslateOp().Set(Gf.Vec3d(*[float(v) for v in translate]))
    if rotate_z is not None and abs(float(rotate_z)) > 1e-4:
        xf.AddRotateZOp().Set(float(rotate_z))
    if scale is not None and tuple(float(v) for v in scale) != (1.0, 1.0, 1.0):
        xf.AddScaleOp().Set(Gf.Vec3f(*[float(v) for v in scale]))
    prim.GetPayloads().AddPayload(Sdf.Payload(rel_asset))
    return prim


def _combine_bounds(items: List[dict]) -> dict:
    lo = [float("inf")] * 3
    hi = [float("-inf")] * 3
    for s in items:
        if not s or s.get("meshes", 0) == 0:
            continue
        for ax in range(3):
            lo[ax] = min(lo[ax], float(s["bounds_min"][ax]))
            hi[ax] = max(hi[ax], float(s["bounds_max"][ax]))
    if lo[0] == float("inf"):
        return {"min": [0.0, 0.0, 0.0], "max": [0.0, 0.0, 0.0], "size": [0.0, 0.0, 0.0]}
    return {
        "min": [round(v, 3) for v in lo],
        "max": [round(v, 3) for v in hi],
        "size": [round(hi[i] - lo[i], 3) for i in range(3)],
    }


def _collect_entrances(map_json_path: Path) -> List[dict]:
    data = json.loads(map_json_path.read_text(encoding="utf-8"))
    out = []
    for p in data.get("places", []):
        tgt = p.get("target", [0, 0, 0])
        entry = {
            "id": p["id"],
            "name": p["name"],
            "target_usd": [round(float(tgt[0]), 3), round(-float(tgt[2]), 3), round(float(tgt[1]), 3)],
        }
        walk = p.get("walk")
        if walk and len(walk) >= 3:
            wx, wz, wyaw = float(walk[0]), float(walk[1]), float(walk[2])
            wy = float(walk[3]) if len(walk) >= 4 else 0.0
            # Three.js walk pose yaw=0 looks along -Z (= +Y_usd); positive yaw rotates around +Y_three (= +Z_usd).
            entry["spawn_usd"] = [round(wx, 3), round(-wz, 3), round(wy, 3)]
            entry["yaw_deg_usd"] = round(math.degrees(wyaw), 2)
        out.append(entry)
    return out


def _build_community_furniture_sources() -> List[Tuple[str, str, str]]:
    """Return list of (slug, display_name, rel_path) for approved non-interior community models."""
    tasks_path = Path(".local/community/tasks.json")
    if not tasks_path.exists():
        return []
    slug_map = {
        "53cf474a-e19d-4900-91df-c36610d2a246": "meeting_tv",
        "0cdd33a4-9caa-4040-95db-a71c6b379943": "meeting_chair",
        "7861191e-14be-4ad2-aa13-ca31a7558672": "monitor_vertical_silver",
        "785b9ea1-d2ec-4736-a14c-d07b06551ccb": "monitor_landscape_black",
        "7fce2f0f-86bc-4d93-a83a-bac1dd23cc09": "drawer_cabinet_3",
        "d8dd9709-e1b4-4ca7-84ca-a6a4307c1ec9": "office_chair_mesh",
    }
    tasks = json.loads(tasks_path.read_text(encoding="utf-8"))
    results = []
    for t in tasks:
        if t.get("status") != "done" or t.get("scope") == "interior" or not t.get("modelUrl"):
            continue
        tid = t["id"]
        if tid not in slug_map:
            continue  # desk_single / desk_row3 already exported from public/templates/*.glb
        rel = ".local/community/" + t["modelUrl"].removeprefix("/api/")
        if Path(rel).exists():
            results.append((slug_map[tid], t.get("title", tid), rel))
    return results


def _copy_reference_images(out_path: Path) -> List[Path]:
    """Copy original satellite/reference imagery and emit pixel->Three.js/USD registration metadata."""
    src_dir = Path("reference-images")
    if not src_dir.is_dir():
        return []
    dst_dir = out_path / "reference-images"
    dst_dir.mkdir(parents=True, exist_ok=True)
    copied: List[Path] = []
    for f in sorted(src_dir.iterdir()):
        if not f.is_file():
            continue
        dst = dst_dir / f.name
        shutil.copy2(f, dst)
        copied.append(dst)

    # Registration transforms mirrored from src/maps/zgca/model/src/region-plan.js
    a, b = 0.142222157769694, 0.6191187223264325
    k = a * a + b * b
    u0, v0 = 408.55001797893806, 908.4326094906137

    def campus_pt(u: float, v: float) -> Tuple[float, float]:
        x, y = u - u0, v - v0
        return (round((a * x - b * y) / k, 3), round((b * x + a * y) / k, 3))

    def sketch_pt(u: float, v: float) -> Tuple[float, float]:
        x, z = u - 799.0, v - 513.0
        c, s = 0.793, 0.132
        d = c * c + s * s
        return (round((x * c + z * s) / d, 3), round((z * c - x * s) / d, 3))

    def td_clean_pt(u: float, v: float) -> Tuple[float, float]:
        return (
            round(0.6953506009358892 * u - 3.0280517614981424 * v + 1229.9791689313952, 3),
            round(3.0280517614981424 * u + 0.6953506009358892 * v - 1765.4189949944493, 3),
        )

    def td_detail_pt(u: float, v: float) -> Tuple[float, float]:
        return (
            round(0.23378964832564064 * u - 1.0140816420740257 * v + 518.0060540550818, 3),
            round(1.014081642074026 * u + 0.23378964832564064 * v - 474.37605862954064, 3),
        )

    def corners_entry(w: int, h: int, fn):
        pix = [(0, 0), (w, 0), (w, h), (0, h)]
        xz = [fn(u, v) for u, v in pix]
        return {
            "corners_px_tl_tr_br_bl": [list(p) for p in pix],
            "corners_threejs_xz": [list(p) for p in xz],
            "corners_usd_xy": [[p[0], round(-p[1], 3)] for p in xz],
        }

    reg = {
        "schema": "openzgca-reference-registration/1",
        "source_module": "src/maps/zgca/model/src/region-plan.js",
        "coordinate_convention": {
            "pixel_origin": "top-left (u right, v down)",
            "threejs_to_usd_xy": "[x_usd, y_usd] = [x_three, -z_three]",
            "north_azimuth_rad": round(math.atan2(-b, a), 12),
            "map_east_angle_rad": round(math.atan2(3.0280517614981424, 0.6953506009358892), 12),
        },
        "images": {
            "01-google-maps-2601-overview-satellite.png": {
                "size_px": [837, 1523],
                "transform": "campusPoint: x=u-408.55001797893806, y=v-908.4326094906137; [xt, zt] = [(a*x-b*y)/(a^2+b^2), (b*x+a*y)/(a^2+b^2)]",
                "params": {"a": a, "b": b, "k": k, "u0": u0, "v0": v0},
                **corners_entry(837, 1523, campus_pt),
            },
            "02-google-maps-2601-joycity-mall-detail.png": {
                "size_px": [849, 1096],
                "transform": None,
                "note": "Unregistered local detail crop (Joy City mall)",
            },
            "03-google-maps-2601-zone-c-detail.png": {
                "size_px": [853, 1163],
                "transform": None,
                "note": "Unregistered local detail crop (Zone C)",
            },
            "04-google-maps-2601-zone-d-detail.png": {
                "size_px": [847, 1253],
                "transform": None,
                "note": "Unregistered local detail crop (Zone D)",
            },
            "05-road-annotation.png": {
                "size_px": [2000, 1069],
                "transform": "sketchPoint: x=u-799, z=v-513; [xt, zt] = [(x*c+z*s)/(c^2+s^2), (z*c-x*s)/(c^2+s^2)]",
                "params": {"u0": 799.0, "v0": 513.0, "c": 0.793, "s": 0.132},
                **corners_entry(2000, 1069, sketch_pt),
            },
            "06-tiandiwang-2610-overview-labeled.jpg": {
                "size_px": [1200, 1200],
                "transform": "tdCleanPoint (same pixel grid as 07-tiandiwang-2610-overview-clean.jpg)",
                "params": {
                    "m_x": [0.6953506009358892, -3.0280517614981424, 1229.9791689313952],
                    "m_z": [3.0280517614981424, 0.6953506009358892, -1765.4189949944493],
                },
                **corners_entry(1200, 1200, td_clean_pt),
            },
            "07-tiandiwang-2610-overview-clean.jpg": {
                "size_px": [1200, 1200],
                "transform": "tdCleanPoint: [xt, zt] = [m_x·(u,v,1), m_z·(u,v,1)]",
                "params": {
                    "m_x": [0.6953506009358892, -3.0280517614981424, 1229.9791689313952],
                    "m_z": [3.0280517614981424, 0.6953506009358892, -1765.4189949944493],
                    "inv_u": [0.07203757388769808, 0.31370290355844316, 465.2123494647625],
                    "inv_v": [-0.31370290355844316, 0.07203757388769808, 513.0245379048379],
                },
                **corners_entry(1200, 1200, td_clean_pt),
            },
            "08-tiandiwang-2610-campus-detail.jpg": {
                "size_px": [1527, 1149],
                "transform": "tdDetailPoint: [xt, zt] = [m_x·(u,v,1), m_z·(u,v,1)]",
                "params": {
                    "m_x": [0.23378964832564064, -1.0140816420740257, 518.0060540550818],
                    "m_z": [1.014081642074026, 0.23378964832564064, -474.37605862954064],
                },
                **corners_entry(1527, 1149, td_detail_pt),
            },
        },
    }
    reg_path = dst_dir / "registration.json"
    reg_path.write_text(json.dumps(reg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    copied.append(reg_path)
    return copied


def export_all(
    output_dir: str = DEFAULT_OUT,
    skip_canvas: bool = False,
    optimize_level: int = 3,
    include_private_media: bool = False,
    reuse_staging: Optional[Path] = None,
) -> dict:
    t0 = time.perf_counter()
    final_rel = _to_rel_posix(Path(output_dir), Path("."))
    final_path = Path(final_rel)
    if final_path.exists():
        shutil.rmtree(final_path)
    final_path.parent.mkdir(parents=True, exist_ok=True)

    # pxr C++ layer IO on Windows fails on non-ASCII codepage paths; build inside an ASCII temp dir,
    # keeping all internal asset references strictly relative POSIX paths, then copy to final_path.
    with tempfile.TemporaryDirectory(prefix="oz_usd_bundle_") as usd_tmp_s, \
            tempfile.TemporaryDirectory(prefix="oz_usd_stage_") as tmp_s:
        out_path = Path(usd_tmp_s) / "bundle"
        out_rel = out_path.as_posix()
        out_path.mkdir(parents=True, exist_ok=True)
        (out_path / "payloads" / "exterior").mkdir(parents=True, exist_ok=True)
        (out_path / "payloads" / "indoor").mkdir(parents=True, exist_ok=True)
        (out_path / "payloads" / "furniture").mkdir(parents=True, exist_ok=True)
        (out_path / "layers").mkdir(parents=True, exist_ok=True)

        max_edge = 4096 if optimize_level < 2 else 2048
        tex_store = TextureStore(out_path, max_edge=max_edge, jpg_quality=90)

        print(f"[export_usd] Mode={'skip-canvas' if skip_canvas else 'playwright-canvas-bake'} | optimize_level={optimize_level} | out={final_rel}")
        if reuse_staging is not None:
            staging_dir = Path(reuse_staging)
            meta = json.loads((staging_dir / "meta.json").read_text(encoding="utf-8"))
        else:
            staging_dir = Path(tmp_s)
            meta = _run_node_extractor(staging_dir) if skip_canvas else _run_playwright_extractor(staging_dir)

        # Register all procedural textures into ./textures/ (PNG/JPG only, zero .webp).
        registered_proc_tex: Dict[str, Tuple[str, bool]] = {}
        for kind, info in meta["materials"].items():
            tfile = info.get("textureFile")
            if not info.get("hasMap") or not tfile:
                continue
            src = staging_dir / "textures" / tfile
            if not src.exists():
                continue
            force_png = bool(info.get("isSignOrDecal")) or bool(info.get("hasAlpha")) or float(info.get("alphaTest", 0.0)) > 0.0
            rel_tex, has_alpha, _ = tex_store.register_file(
                src, f"proc_{kind}", force_png=force_png, is_data=False, role="diffuse",
            )
            registered_proc_tex[kind] = (rel_tex, has_alpha)

        # Group procedural batches by Payload target
        grouped_batches: Dict[str, List[dict]] = defaultdict(list)
        for entry in meta["batches"]:
            grouped_batches[entry["group"]].append(entry)

        payload_specs = [
            ("exterior", "campus_c", "Visual/Exterior/Campus_C", "C 区建筑、下沉广场、茶舍、连廊"),
            ("exterior", "campus_d", "Visual/Exterior/Campus_D", "D 区建筑、广场与西操场"),
            ("exterior", "joy_city", "Visual/Exterior/Joy_City", "海淀大悦城及商场下沉庭院"),
            ("exterior", "streets_roads", "Visual/Exterior/Streets_Roads", "道路、铺装与标线"),
            ("exterior", "vegetation", "Visual/Exterior/Vegetation", "树木、绿篱与灌木（纯视觉）"),
            ("exterior", "surround_context", "Visual/Exterior/Surround_Context", "周边街区、故宫北院与外围底图"),
            ("indoor", "c2_interior", "Visual/Indoor/C2_Interior", "C2 公寓 1-6F 程序化室内"),
            ("indoor", "procedural_halls", "Visual/Indoor/Procedural_Halls", "C5-5301、C7、C8展厅、D3、D5 程序化大厅"),
        ]
        payload_stats: Dict[str, dict] = {}
        for folder, slug, mount_path, label in payload_specs:
            entries = grouped_batches.get(slug, [])
            if not entries:
                continue
            rel_usdc = f"{out_rel}/payloads/{folder}/{slug}.usdc"
            st = _export_procedural_payload(
                rel_usdc, out_path, entries, staging_dir, meta["materials"],
                tex_store, registered_proc_tex, optimize_level, root_name=sanitize_prim_name(slug.title(), "Asset"),
            )
            payload_stats[f"payloads/{folder}/{slug}.usdc"] = {
                "mount": f"/ZGCA/{mount_path}",
                "displayName": label,
                "layer": "layer0_procedural",
                "owner": "web",
                "privacy": "public",
                **st,
            }
            print(f"  -> {slug}.usdc: {st['meshes']} meshes, {st['triangles']} tris, {st['materials']} mats (degen -{st['degen_removed']})")

        # Export GLB indoor assets
        c8_asset = None
        c8_pose = None
        c8_glb = Path(".local/merge-c8f4-door/C8-4F.glb")
        merge_report_path = Path(".local/merge-c8f4-door/merge-report.json")
        if c8_glb.exists() and merge_report_path.exists():
            rep = json.loads(merge_report_path.read_text(encoding="utf-8"))
            c8_elev = float(meta["courtLevels"][3]) + float(rep["campus"].get("height", 0.0))
            c8_pose = {
                "point": rep["campus"]["point"],
                "yaw": float(rep["campus"]["yaw"]),
                "scale": float(rep["campus"].get("scale", 1.0)),
                "elevation": c8_elev,
            }
            c8_asset = read_glb(c8_glb, bake_world_zup=True)
            rel_c8 = f"{out_rel}/payloads/indoor/c8_f4.usdc"
            st = _export_glb_payload(rel_c8, out_path, c8_asset, tex_store, optimize_level, root_name="C8_4F", hint_prefix="c8f4")
            payload_stats["payloads/indoor/c8_f4.usdc"] = {
                "mount": "/ZGCA/Visual/Indoor/C8_4F",
                "displayName": "C8 四层室内合并模型（private）",
                "layer": "layer1_private_indoor",
                "owner": "shared",
                "privacy": "private",
                "pose_usd": {
                    "translate": [float(c8_pose["point"][0]), -float(c8_pose["point"][1]), c8_elev],
                    "rotate_z_deg": c8_pose["yaw"],
                    "scale": [c8_pose["scale"]] * 3,
                },
                **st,
            }
            print(f"  -> c8_f4.usdc: {st['raw_primitives']} raw -> {st['meshes']} meshes, {st['triangles']} tris, {st['materials']} mats (degen -{st['degen_removed']})")

        # Standalone catalog payloads (not placed at campus origin)
        catalog_items = []
        standalone_indoor = [
            ("c3_dorm_room", "C3 宿舍完整交互模型（private）", "public/dorm/room.glb", "private"),
            ("c3_dorm_template", "C3 宿舍脱敏通用模板", "public/dorm/c3-public.glb", "public"),
        ]
        for slug, label, src_p, privacy in standalone_indoor:
            p = Path(src_p)
            if not p.exists():
                continue
            asset = read_glb(p, bake_world_zup=True)
            rel_u = f"{out_rel}/payloads/indoor/{slug}.usdc"
            st = _export_glb_payload(rel_u, out_path, asset, tex_store, optimize_level, root_name=sanitize_prim_name(slug, "Asset"), hint_prefix=slug)
            info = {"mount": None, "displayName": label, "layer": f"layer1_{privacy}_indoor", "owner": "shared", "privacy": privacy, **st}
            payload_stats[f"payloads/indoor/{slug}.usdc"] = info
            catalog_items.append((slug, label, f"./payloads/indoor/{slug}.usdc"))
            print(f"  -> {slug}.usdc: {st['raw_primitives']} raw -> {st['meshes']} meshes, {st['triangles']} tris")

        furniture_sources = [
            ("desk_single", "单工位模板（双屏与可调椅）", "public/templates/desk-single.glb"),
            ("desk_row3", "三联排工位模板（双屏与可调椅）", "public/templates/desk-row3.glb"),
        ] + _build_community_furniture_sources()
        for gp in sorted(Path("public/desk-assets").glob("*.glb")):
            furniture_sources.append((f"prop_{sanitize_prim_name(gp.stem, 'prop').lower()}", f"桌面摆件 {gp.stem}", _to_rel_posix(gp)))

        for slug, label, src_p in furniture_sources:
            p = Path(src_p)
            if not p.exists():
                continue
            asset = read_glb(p, bake_world_zup=True)
            rel_u = f"{out_rel}/payloads/furniture/{slug}.usdc"
            st = _export_glb_payload(rel_u, out_path, asset, tex_store, optimize_level, root_name=sanitize_prim_name(slug, "Asset"), hint_prefix=slug)
            info = {"mount": None, "displayName": label, "layer": "layer1_furniture", "owner": "shared", "privacy": "public", **st}
            payload_stats[f"payloads/furniture/{slug}.usdc"] = info
            catalog_items.append((slug, label, f"./payloads/furniture/{slug}.usdc"))

        print(f"  -> Exported {len(furniture_sources)} furniture/prop payloads. Textures: {tex_store.saved_count} saved, {tex_store.dedup_hits} dedup hits.")

        # Build main assembled campus.usda (colliders live directly in main layer; visuals are Payloads!)
        campus_rel = f"{out_rel}/campus.usda"
        campus_stage, root_path = _create_stage(campus_rel, root_name="ZGCA")
        campus_stage.SetMetadata("comment", "OpenZGCA master OpenUSD assembly (Z-up, meters, pure UsdPreviewSurface, no PhysicsScene/lights/sky).")

        visual_root = root_path.AppendChild("Visual")
        ext_root = visual_root.AppendChild("Exterior")
        ind_root = visual_root.AppendChild("Indoor")
        campus_stage.DefinePrim(visual_root, "Scope")
        campus_stage.DefinePrim(ext_root, "Scope")
        campus_stage.DefinePrim(ind_root, "Scope")

        for rel_payload, pinfo in payload_stats.items():
            mount = pinfo.get("mount")
            if not mount:
                continue
            pose = pinfo.get("pose_usd") or {}
            _add_payload_ref(
                campus_stage,
                Sdf.Path(mount),
                f"./{rel_payload}",
                translate=pose.get("translate"),
                rotate_z=pose.get("rotate_z_deg"),
                scale=pose.get("scale"),
                display_name=pinfo["displayName"],
            )

        # Colliders live directly in the main layer so physics loads even with LoadNone!
        col_stats = build_colliders(campus_stage, root_path, meta, c8_asset, c8_pose, optimize_level=optimize_level)
        campus_stage.GetRootLayer().Save()

        # Standalone asset catalog stage (convenience index for Isaac Sim / Blender asset browsing)
        cat_rel = f"{out_rel}/catalog_assets.usda"
        cat_stage, cat_root = _create_stage(cat_rel, root_name="ZGCA_Assets")
        cat_stage.SetMetadata("comment", "Unmounted standalone indoor & furniture asset prototypes (Z-up, meters).")
        x_cursor = 0.0
        for slug, label, rel_p in catalog_items:
            _add_payload_ref(cat_stage, cat_root.AppendChild(sanitize_prim_name(slug, "Asset")), rel_p, translate=(x_cursor, 0.0, 0.0), display_name=label)
            x_cursor += 8.0
        cat_stage.GetRootLayer().Save()

        # Empty academic simulation override layer (protected from overwrite on bidirectional sync!)
        sim_ov_rel = f"{out_rel}/layers/sim_overrides.usda"
        sim_ov_stage, _ = _create_stage(sim_ov_rel, root_name="ZGCA")
        sim_ov_stage.SetMetadata("comment", "Academic simulation override layer (Isaac Sim 5.1 physics/articulations/semantics). NEVER overwritten by Web export.")
        sim_ov_stage.GetRootLayer().Save()

        # Compute scene_meta.json
        core_keys = ["payloads/exterior/campus_c.usdc", "payloads/exterior/campus_d.usdc"]
        joy_keys = core_keys + ["payloads/exterior/joy_city.usdc", "payloads/exterior/streets_roads.usdc"]
        all_mounted_keys = [k for k, v in payload_stats.items() if v.get("mount")]
        tex_summary = tex_store.summary()

        scene_meta = {
            "schema": "openzgca-scene-meta/1",
            "mode": "skip-canvas" if skip_canvas else "playwright-canvas-bake",
            "optimize_level": optimize_level,
            "up_axis": "Z",
            "meters_per_unit": 1.0,
            "default_prim": "ZGCA",
            "root_stage": "campus.usda",
            "catalog_stage": "catalog_assets.usda",
            "origin": {
                "description": "OpenZGCA local campus datum in meters; main walkable ground paving top aligns strictly to z=0.0",
                "transform_from_threejs": "(x, y, z)_three -> (x, -z, y)_usd",
                "north_azimuth_rad": float(meta["northAzimuthRad"]),
                "map_east_angle_rad": float(meta["mapEastAngleRad"]),
            },
            "elevations_m": {
                "campus_walkable_ground": 0.0,
                "outer_region_ground": -0.078,
                "sunken_c5_basement": float(meta["voids"]["basement"]["floorY"]),
                "sunken_north_court": float(meta["voids"]["northVoid"]["floorY"]),
                "sunken_d_basement": float(meta["voids"]["dVoids"][0]["floorY"]) if meta["voids"]["dVoids"] else -4.78,
                "sunken_joy_court": float(meta["voids"]["joyVoid"]["floorY"]),
                "c_zone_court_levels": [float(x) for x in meta["courtLevels"]],
            },
            "aabb_usd": {
                "campus_core_c_d": _combine_bounds([payload_stats.get(k) for k in core_keys]),
                "campus_with_joycity": _combine_bounds([payload_stats.get(k) for k in joy_keys]),
                "full_scene": _combine_bounds([payload_stats.get(k) for k in all_mounted_keys]),
            },
            "entrances": _collect_entrances(Path("src/maps/zgca/map.json")),
            "colliders": col_stats,
            "textures": {
                "count": tex_summary["count"],
                "dedup_hits": tex_summary["dedup_hits"],
                "total_bytes": tex_summary["total_bytes"],
                "max_edge": max_edge,
            },
            "payloads": {
                k: {kk: vv for kk, vv in v.items() if kk not in ("bounds_min", "bounds_max")}
                for k, v in payload_stats.items()
            },
            "export_seconds": round(time.perf_counter() - t0, 2),
        }
        (out_path / "scene_meta.json").write_text(json.dumps(scene_meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

        # Copy original satellite/reference imagery and registration metadata.
        _copy_reference_images(out_path)

        # Build manifest.json (SHA-256 inventory for bidirectional SSH sync)
        files_manifest = []
        for fpath in sorted(out_path.rglob("*")):
            if not fpath.is_file():
                continue
            rel_f = _to_rel_posix(fpath, out_path)
            if rel_f == "manifest.json":
                continue
            privacy = "private" if ("c8_f4" in rel_f or "c3_dorm_room" in rel_f) else "public"
            layer = "layer3_academic_only" if rel_f == "layers/sim_overrides.usda" else (
                "reference_images" if rel_f.startswith("reference-images/") else (
                    "layer0_procedural" if ("exterior/" in rel_f or "c2_interior" in rel_f or "procedural_halls" in rel_f) else (
                        "textures" if rel_f.startswith("textures/") else "layer1_or_meta"
                    )
                )
            )
            files_manifest.append({
                "path": rel_f,
                "bytes": fpath.stat().st_size,
                "sha256": _sha256_file(fpath),
                "layer": layer,
                "privacy": privacy,
            })
        manifest = {
            "schema": "openzgca-usd-manifest/1",
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "optimize_level": optimize_level,
            "mode": scene_meta["mode"],
            "privacy_excluded": ["accounts.json", "claims.json", "desks.json", "desk-designs/"] + ([] if include_private_media else ["capture-01.mp4"]),
            "total_files": len(files_manifest),
            "total_bytes": sum(f["bytes"] for f in files_manifest),
            "files": files_manifest,
        }
        (out_path / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        shutil.copytree(out_path, final_path)

    print(f"[export_usd] DONE in {scene_meta['export_seconds']}s | files={manifest['total_files']} | size={manifest['total_bytes']/1e6:.2f} MB")
    return scene_meta


def main():
    parser = argparse.ArgumentParser(description="Export OpenZGCA campus, interiors, and assets to OpenUSD.")
    parser.add_argument("--output", default=DEFAULT_OUT, help="Output bundle directory (relative to OpenZGCA root).")
    parser.add_argument("--skip-canvas", action="store_true", help="Fast debug mode: skip Playwright Canvas texture baking.")
    parser.add_argument("--optimize-level", type=int, default=3, choices=[0, 1, 2, 3], help="Optimization level (0=baseline, 3=full).")
    parser.add_argument("--include-private-media", action="store_true", help="Acknowledge private media flag (raw video still excluded by default).")
    args = parser.parse_args()
    export_all(
        output_dir=args.output,
        skip_canvas=args.skip_canvas,
        optimize_level=args.optimize_level,
        include_private_media=args.include_private_media,
    )


if __name__ == "__main__":
    main()
