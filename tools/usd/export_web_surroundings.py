"""Export lightweight, web-compressed GLB of Stage 224 exterior upgrades for OpenZGCA Web.

Reads .local/usd-export/remote_zgca_v2_s224/campus_merged_s224.usda (already merged with
local C-zone Gate V6 pruning) and exports only the curated exterior upgrades that are
absent from OpenZGCA's procedural web geometry:
  - Surround_Aligned (1,360 satellite/OSM aligned surrounding buildings)
  - Yuhu (lake, boardwalks, covered bridge, island, beach, wetlands)
  - Surround_Ground_Details (Palace North east gallery, Beijing guardrails, bus stops,
    street signs, granite curbs with East Gate overlap already pruned; skips 37 km WesternHillsHorizon)
  - Rooftop_Details, JoyTerraceGarden, Shopfront116, SouthParkSpring, SkywalkPlanters,
    WetlandPaving152, WetlandRoad153

Web light-weighting optimizations:
  1. Converts USD Z-up (x, y, z) -> glTF/Three.js Y-up (x, z, -y) with V-flipped UVs.
  2. Thins ultra-dense foliage/reed/planter leaf meshes (>18k tris) evenly by face clusters
     while keeping 100% of buildings, bridges, curbs, signs, roofs, and landmarks lossless.
  3. Merges static meshes by deduplicated PBR material (reduces 300+ meshes to ~60-90 draw calls).
  4. Resizes diffuse textures (<=768 px for Macro facades/signs, <=512 px for general terrain),
     encodes opaque textures as JPEG q=78, alpha textures as PNG, and omits heavy normal maps
     for distant exterior meshes to save VRAM and shader compilation spikes.
  5. Writes quantized/indexed GLB + precompressed .glb.br (Brotli) and .glb.gz (Gzip)
     for direct zero-CPU streaming by server/static.js.
  6. Emits compact src/maps/zgca/model/src/surround-pruned.json (pruned_detail_aabbs in
     Three.js XZ coords) so OpenZGCA's procedural detailDistrict.js skips replaced buildings.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image
from pxr import Gf, Usd, UsdGeom, UsdShade


DEFAULT_USD_DIR = Path(".local/usd-export/remote_zgca_v2_s224")
DEFAULT_OUT_GLB = Path("public/surroundings/zgca-exterior-s224.glb")
DEFAULT_PRUNED_JSON = Path("src/maps/zgca/model/src/surround-pruned.json")

TARGET_BRANCHES = [
    "/ZGCA/Visual/Exterior/Surround_Aligned",
    "/ZGCA/Visual/Exterior/Yuhu",
    "/ZGCA/Visual/Exterior/Surround_Ground_Details",
    "/ZGCA/Visual/Exterior/Rooftop_Details",
    "/ZGCA/Visual/Exterior/JoyTerraceGarden",
    "/ZGCA/Visual/Exterior/Shopfront116",
    "/ZGCA/Visual/Exterior/SouthParkSpring",
    "/ZGCA/Visual/Exterior/SkywalkPlanters",
    "/ZGCA/Visual/Exterior/WetlandPaving152",
    "/ZGCA/Visual/Exterior/WetlandRoad153",
]

# Skip 37 km distant horizon ring (clipped by OpenZGCA's far=6800 camera; OpenZGCA has its own 3.2 km skyline)
SKIP_PATH_SUBSTRINGS = ("WesternHillsHorizon",)

# Foliage / dense micro-leaf & pebble keywords eligible for uniform cluster thinning when tri count is huge
FOLIAGE_THIN_TOKENS = (
    "littoral", "acorus", "lythrum", "herbs", "planting", "grove", "fresh", "habitat", "outershore73",
    "islandbanks", "meadow", "canopy", "foliage", "reed", "shrub", "bush",
    "sedge", "rush", "dry", "riverstone", "shingle", "pebble", "gravel",
    "skywalkplanters/sage", "skywalkplanters/green", "skywalkplanters/tip",
    "joyterracegarden/leaf", "joyterracegarden/dark", "joyterracegarden/tips",
    "southparkspring/vergedetails/ivory", "southparkspring/vergedetails/pink",
    "southparkspring/vergedetails/grass", "roofdetails/roll",
)


def _zup_to_yup_pos(pts: np.ndarray) -> np.ndarray:
    out = np.empty_like(pts, dtype=np.float32)
    out[:, 0] = pts[:, 0]
    out[:, 1] = pts[:, 2]
    out[:, 2] = -pts[:, 1]
    return out


def _zup_to_yup_nrm(nrms: np.ndarray) -> np.ndarray:
    out = np.empty_like(nrms, dtype=np.float32)
    out[:, 0] = nrms[:, 0]
    out[:, 1] = nrms[:, 2]
    out[:, 2] = -nrms[:, 1]
    lens = np.linalg.norm(out, axis=1, keepdims=True)
    bad = lens[:, 0] < 1e-6
    lens[bad] = 1.0
    out /= lens
    out[bad] = [0.0, 1.0, 0.0]
    return out


def _compute_vertex_normals(pts: np.ndarray, tris: np.ndarray) -> np.ndarray:
    nrm = np.zeros_like(pts, dtype=np.float32)
    fn = np.cross(pts[tris[:, 1]] - pts[tris[:, 0]], pts[tris[:, 2]] - pts[tris[:, 0]])
    np.add.at(nrm, tris[:, 0], fn)
    np.add.at(nrm, tris[:, 1], fn)
    np.add.at(nrm, tris[:, 2], fn)
    lens = np.linalg.norm(nrm, axis=1, keepdims=True)
    bad = lens[:, 0] < 1e-8
    lens[bad] = 1.0
    nrm /= lens
    nrm[bad] = [0.0, 1.0, 0.0]
    return nrm


def _thin_dense_mesh(
    pts: np.ndarray,
    uvs: Optional[np.ndarray],
    tris: np.ndarray,
    keep_ratio: float,
) -> Tuple[np.ndarray, Optional[np.ndarray], np.ndarray]:
    """Uniformly thin a high-poly foliage/leaf mesh by triangle-pair / small spatial cells."""
    n = len(tris)
    if n == 0 or keep_ratio >= 0.99:
        return pts, uvs, tris
    # Group consecutive quads (pairs of tris) so rectangular leaf cards stay intact
    stride = max(2, int(round(1.0 / keep_ratio)))
    pair_idx = np.arange(n) // 2
    keep = (pair_idx % stride) == 0
    kept_tris = tris[keep]
    if len(kept_tris) == 0:
        kept_tris = tris[:2]
    used, inv = np.unique(kept_tris.reshape(-1), return_inverse=True)
    new_pts = pts[used]
    new_uvs = uvs[used] if uvs is not None else None
    return new_pts, new_uvs, inv.reshape(-1, 3).astype(np.int32)


def _extract_material_spec(prim: Usd.Prim) -> dict:
    """Extract simplified PBR parameters & diffuse texture path from bound UsdPreviewSurface."""
    binding = UsdShade.MaterialBindingAPI(prim)
    mat, _ = binding.ComputeBoundMaterial()
    spec = {
        "name": "default",
        "baseColor": [0.75, 0.75, 0.75, 1.0],
        "roughness": 0.8,
        "metallic": 0.0,
        "emissive": [0.0, 0.0, 0.0],
        "alphaMode": "OPAQUE",
        "alphaCutoff": 0.5,
        "doubleSided": False,
        "texPath": None,
        "wrapRepeat": True,
    }
    if UsdGeom.Mesh(prim).GetDoubleSidedAttr().Get():
        spec["doubleSided"] = True

    if not mat:
        return spec
    spec["name"] = mat.GetPrim().GetName()
    surf_out = mat.GetSurfaceOutput()
    if not surf_out or not surf_out.HasConnectedSource():
        return spec
    src_api, _, _ = surf_out.GetConnectedSource()
    sh = UsdShade.Shader(src_api.GetPrim())

    def _const_float(name: str, default: float) -> float:
        inp = sh.GetInput(name)
        if inp and not inp.HasConnectedSource():
            v = inp.Get()
            if v is not None:
                return float(v)
        return default

    def _const_vec3(name: str, default: List[float]) -> List[float]:
        inp = sh.GetInput(name)
        if inp and not inp.HasConnectedSource():
            v = inp.Get()
            if v is not None:
                return [round(float(v[0]), 4), round(float(v[1]), 4), round(float(v[2]), 4)]
        return default

    spec["roughness"] = round(max(0.05, min(1.0, _const_float("roughness", 0.8))), 3)
    spec["metallic"] = round(max(0.0, min(1.0, _const_float("metallic", 0.0))), 3)
    spec["emissive"] = _const_vec3("emissiveColor", [0.0, 0.0, 0.0])

    opacity_val = _const_float("opacity", 1.0)
    op_thresh = _const_float("opacityThreshold", 0.0)
    op_inp = sh.GetInput("opacity")
    op_connected = bool(op_inp and op_inp.HasConnectedSource())

    dc_inp = sh.GetInput("diffuseColor")
    if dc_inp and dc_inp.HasConnectedSource():
        d_api, _, _ = dc_inp.GetConnectedSource()
        d_sh = UsdShade.Shader(d_api.GetPrim())
        if d_sh.GetIdAttr().Get() == "UsdUVTexture":
            ap = d_sh.GetInput("file").Get()
            if ap and ap.resolvedPath and Path(ap.resolvedPath).is_file():
                spec["texPath"] = str(Path(ap.resolvedPath).resolve())
            sc = d_sh.GetInput("scale").Get()
            if sc is not None:
                spec["baseColor"] = [
                    round(max(0.0, min(1.0, float(sc[0]))), 4),
                    round(max(0.0, min(1.0, float(sc[1]))), 4),
                    round(max(0.0, min(1.0, float(sc[2]))), 4),
                    round(max(0.0, min(1.0, opacity_val)), 4),
                ]
            ws = d_sh.GetInput("wrapS").Get()
            spec["wrapRepeat"] = (ws != "clamp")
        else:
            # Primvar reader fallback (displayColor handled via vertex color or neutral tint)
            spec["baseColor"] = [0.85, 0.85, 0.85, round(opacity_val, 4)]
    else:
        rgb = _const_vec3("diffuseColor", [0.75, 0.75, 0.75])
        spec["baseColor"] = [rgb[0], rgb[1], rgb[2], round(opacity_val, 4)]

    if op_thresh > 0.0:
        spec["alphaMode"] = "MASK"
        spec["alphaCutoff"] = round(op_thresh, 3)
        spec["doubleSided"] = True
    elif op_connected or opacity_val < 0.98:
        spec["alphaMode"] = "BLEND"
    return spec


class WebImagePool:
    def __init__(self, jpg_quality: int = 78):
        self.jpg_quality = jpg_quality
        self._key_to_idx: Dict[str, int] = {}
        self.blobs: List[Tuple[bytes, str]] = []  # (bytes, mimeType)

    def add_texture(self, path_str: str, needs_alpha: bool) -> int:
        p = Path(path_str)
        lname = p.name.lower()
        # Keep Macro architectural facades & signs crisp at 768 px; other terrain/ground at 512 px.
        max_edge = 768 if any(k in lname for k in ("macro", "sign", "gantry", "bus_stop", "palace")) else 512
        key = f"{path_str}|{needs_alpha}|{max_edge}"
        if key in self._key_to_idx:
            return self._key_to_idx[key]

        with Image.open(p) as im:
            im.load()
            w, h = im.size
            if max(w, h) > max_edge:
                scale = max_edge / float(max(w, h))
                im = im.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.Resampling.LANCZOS)
            has_alpha = False
            if needs_alpha and (im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info):
                rgba = im.convert("RGBA")
                alpha = np.asarray(rgba, dtype=np.uint8)[:, :, 3]
                has_alpha = bool(np.any(alpha < 250))
            buf = io.BytesIO()
            if has_alpha:
                im.convert("RGBA").save(buf, format="PNG", optimize=True, compress_level=9)
                mime = "image/png"
            else:
                im.convert("RGB").save(buf, format="JPEG", quality=self.jpg_quality, optimize=True)
                mime = "image/jpeg"
            raw = buf.getvalue()

        digest = hashlib.sha256(raw).hexdigest()
        if digest in self._key_to_idx:
            idx = self._key_to_idx[digest]
            self._key_to_idx[key] = idx
            return idx
        idx = len(self.blobs)
        self.blobs.append((raw, mime))
        self._key_to_idx[key] = idx
        self._key_to_idx[digest] = idx
        return idx


def _build_glb(
    merged_groups: List[Tuple[dict, np.ndarray, np.ndarray, Optional[np.ndarray], Optional[np.ndarray], np.ndarray]],
    img_pool: WebImagePool,
    out_path: Path,
) -> dict:
    """Pack merged static mesh groups into a clean glTF 2.0 binary (.glb)."""
    bin_chunks: List[bytes] = []
    bin_offset = 0

    def append_bin(data: bytes) -> Tuple[int, int]:
        nonlocal bin_offset
        pad = (4 - (len(data) % 4)) % 4
        if pad:
            data = data + (b"\x00" * pad)
        off = bin_offset
        bin_chunks.append(data)
        bin_offset += len(data)
        return off, len(data) - pad

    buffer_views = []
    accessors = []
    images = []
    textures = []
    samplers = [
        {"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497},  # REPEAT
        {"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071},  # CLAMP
    ]
    materials = []

    for blob, mime in img_pool.blobs:
        off, length = append_bin(blob)
        bv_idx = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": off, "byteLength": length})
        images.append({"bufferView": bv_idx, "mimeType": mime})

    tex_cache: Dict[Tuple[int, int], int] = {}

    def get_tex_idx(img_idx: int, wrap_repeat: bool) -> int:
        samp = 0 if wrap_repeat else 1
        k = (img_idx, samp)
        if k not in tex_cache:
            tex_cache[k] = len(textures)
            textures.append({"sampler": samp, "source": img_idx})
        return tex_cache[k]

    def add_accessor(arr: np.ndarray, target: Optional[int], acc_type: str, comp_type: int, with_minmax: bool = False) -> int:
        raw = np.ascontiguousarray(arr).tobytes()
        off, length = append_bin(raw)
        bv_idx = len(buffer_views)
        bv = {"buffer": 0, "byteOffset": off, "byteLength": length}
        if target is not None:
            bv["target"] = target
        buffer_views.append(bv)
        acc = {
            "bufferView": bv_idx,
            "componentType": comp_type,
            "count": int(arr.shape[0]),
            "type": acc_type,
        }
        if with_minmax and len(arr) > 0:
            acc["min"] = [float(x) for x in arr.min(axis=0)]
            acc["max"] = [float(x) for x in arr.max(axis=0)]
        acc_idx = len(accessors)
        accessors.append(acc)
        return acc_idx

    nodes = []
    meshes_gltf = []
    child_indices = []
    total_verts = 0
    total_tris = 0

    for g_idx, (spec, pos, nrm, uv, col, idx) in enumerate(merged_groups):
        if len(pos) == 0 or len(idx) < 3:
            continue
        pbr = {
            "baseColorFactor": spec["baseColor"],
            "metallicFactor": spec["metallic"],
            "roughnessFactor": spec["roughness"],
        }
        if spec.get("imgIdx") is not None:
            pbr["baseColorTexture"] = {"index": get_tex_idx(spec["imgIdx"], spec["wrapRepeat"])}

        mat_def = {
            "name": spec["name"],
            "pbrMetallicRoughness": pbr,
            "doubleSided": bool(spec["doubleSided"]),
        }
        if spec["alphaMode"] == "MASK":
            mat_def["alphaMode"] = "MASK"
            mat_def["alphaCutoff"] = spec["alphaCutoff"]
        elif spec["alphaMode"] == "BLEND":
            mat_def["alphaMode"] = "BLEND"
        if any(v > 1e-4 for v in spec["emissive"]):
            mat_def["emissiveFactor"] = spec["emissive"]

        mat_idx = len(materials)
        materials.append(mat_def)

        # Quantize POSITION per-group to signed int16 normalized ([-32767, 32767]) using node TRS
        p_lo = pos.min(axis=0).astype(np.float64)
        p_hi = pos.max(axis=0).astype(np.float64)
        p_center = 0.5 * (p_lo + p_hi)
        p_half = np.maximum(0.5 * (p_hi - p_lo), 1e-3)
        pos_q = np.clip(np.round(((pos.astype(np.float64) - p_center) / p_half) * 32767.0), -32767, 32767).astype(np.int16)
        pos_pad = np.zeros((len(pos_q), 4), dtype=np.int16)
        pos_pad[:, :3] = pos_q
        off_p, len_p = append_bin(np.ascontiguousarray(pos_pad).tobytes())
        bv_p = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": off_p, "byteLength": len_p, "byteStride": 8, "target": 34962})
        acc_p = len(accessors)
        accessors.append({
            "bufferView": bv_p,
            "componentType": 5122,
            "normalized": True,
            "count": int(len(pos_q)),
            "type": "VEC3",
            "min": [int(x) for x in pos_q.min(axis=0)],
            "max": [int(x) for x in pos_q.max(axis=0)],
        })
        attrs = {"POSITION": acc_p}
        # Quantize normals to signed int8 normalized (4 bytes/vert padded vs 12 bytes float32 = -67%)
        nrm_i8 = np.clip(np.round(nrm * 127.0), -127, 127).astype(np.int8)
        nrm_padded = np.zeros((len(nrm_i8), 4), dtype=np.int8)
        nrm_padded[:, :3] = nrm_i8
        off_n, len_n = append_bin(np.ascontiguousarray(nrm_padded).tobytes())
        bv_n = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": off_n, "byteLength": len_n, "byteStride": 4, "target": 34962})
        acc_n = len(accessors)
        accessors.append({
            "bufferView": bv_n,
            "componentType": 5120,
            "normalized": True,
            "count": int(len(nrm_i8)),
            "type": "VEC3",
        })
        attrs["NORMAL"] = acc_n
        if uv is not None:
            attrs["TEXCOORD_0"] = add_accessor(uv.astype(np.float32), 34962, "VEC2", 5126)
        if col is not None:
            # Store vertex colors as normalized UNSIGNED_BYTE (4x smaller than float32!)
            col_u8 = np.clip(np.round(col * 255.0), 0, 255).astype(np.uint8)
            col_pad = np.zeros((len(col_u8), 4), dtype=np.uint8)
            col_pad[:, :3] = col_u8
            off, length = append_bin(np.ascontiguousarray(col_pad).tobytes())
            bv_idx = len(buffer_views)
            buffer_views.append({"buffer": 0, "byteOffset": off, "byteLength": length, "byteStride": 4, "target": 34962})
            acc_idx = len(accessors)
            accessors.append({
                "bufferView": bv_idx,
                "componentType": 5121,
                "normalized": True,
                "count": int(col_u8.shape[0]),
                "type": "VEC3",
            })
            attrs["COLOR_0"] = acc_idx

        if len(pos) < 65536:
            idx_acc = add_accessor(idx.astype(np.uint16), 34963, "SCALAR", 5123)
        else:
            idx_acc = add_accessor(idx.astype(np.uint32), 34963, "SCALAR", 5125)

        mesh_i = len(meshes_gltf)
        meshes_gltf.append({
            "name": f"M_{g_idx}_{spec['name']}",
            "primitives": [{
                "attributes": attrs,
                "indices": idx_acc,
                "material": mat_idx,
                "mode": 4,
            }],
        })
        node_i = len(nodes) + 1  # reserve node 0 as root
        nodes.append({
            "name": f"N_{g_idx}_{spec['name']}",
            "mesh": mesh_i,
            "translation": [round(float(v), 5) for v in p_center],
            "scale": [round(float(v), 5) for v in p_half],
        })
        child_indices.append(node_i)
        total_verts += len(pos)
        total_tris += len(idx) // 3

    bin_data = b"".join(bin_chunks)
    all_nodes = [{"name": "ZGCA_Exterior_S224", "children": child_indices}] + nodes
    gltf = {
        "asset": {"version": "2.0", "generator": "OpenZGCA export_web_surroundings.py"},
        "extensionsUsed": ["KHR_mesh_quantization"],
        "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0,
        "scenes": [{"name": "ZGCA_Exterior_S224", "nodes": [0]}],
        "nodes": all_nodes,
        "meshes": meshes_gltf,
        "materials": materials,
        "textures": textures,
        "images": images,
        "samplers": samplers,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_data)}],
    }

    json_bytes = json.dumps(gltf, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    jpad = (4 - (len(json_bytes) % 4)) % 4
    if jpad:
        json_bytes += b" " * jpad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_data)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_data), 0x004E4942))
        f.write(bin_data)

    return {
        "primitives": len(meshes_gltf),
        "materials": len(materials),
        "images": len(images),
        "vertices": total_verts,
        "triangles": total_tris,
        "glb_bytes": out_path.stat().st_size,
    }


def _emit_pruned_detail_json(usd_dir: Path, out_json: Path) -> int:
    """Convert surround_align_report.json pruned_detail_aabbs (USD XY) to compact Three.js XZ array."""
    rep_path = usd_dir / "surround_align_report.json"
    if not rep_path.is_file():
        return 0
    rep = json.loads(rep_path.read_text(encoding="utf-8"))
    aabbs = rep.get("pruned_detail_aabbs", [])
    # Deduplicate overlapping boxes (solid + glass pairs share nearly identical footprints)
    unique = []
    seen = set()
    for x0, y0, x1, y1 in aabbs:
        # USD (x, y) -> Three.js (x, z = -y) => z_min = -y1, z_max = -y0
        rx0, rz0, rx1, rz1 = round(x0, 1), round(-y1, 1), round(x1, 1), round(-y0, 1)
        key = (round(rx0), round(rz0), round(rx1), round(rz1))
        if key in seen:
            continue
        seen.add(key)
        unique.append([rx0, rz0, rx1, rz1])
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps({"prunedDetailXZ": unique}, separators=(",", ":")), encoding="utf-8")
    return len(unique)


def export_web_surroundings(usd_dir: Path, out_glb: Path, pruned_json: Path) -> dict:
    t0 = time.perf_counter()
    link = Path(tempfile.gettempdir()) / f"oz_web_exp_{os.getpid()}"
    if link.exists() or link.is_symlink():
        subprocess.run(["cmd", "/c", "rmdir", str(link)], check=False)
    subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(usd_dir.resolve())], check=True, capture_output=True)

    try:
        stage = Usd.Stage.Open((link / "campus_merged_s224.usda").as_posix(), Usd.Stage.LoadAll)
        xc = UsdGeom.XformCache()
        img_pool = WebImagePool(jpg_quality=78)

        # Buckets keyed by deduplicated material + attribute signature
        buckets: Dict[tuple, dict] = {}
        raw_tris_total = 0
        kept_tris_total = 0
        thinned_meshes = 0
        skipped_meshes = 0

        for branch in TARGET_BRANCHES:
            root_prim = stage.GetPrimAtPath(branch)
            if not root_prim.IsValid():
                continue
            for prim in Usd.PrimRange(root_prim):
                if prim.GetTypeName() != "Mesh":
                    continue
                pstr = str(prim.GetPath())
                if any(tok in pstr for tok in SKIP_PATH_SUBSTRINGS):
                    skipped_meshes += 1
                    continue
                if UsdGeom.Imageable(prim).ComputeVisibility() == UsdGeom.Tokens.invisible:
                    skipped_meshes += 1
                    continue

                mesh = UsdGeom.Mesh(prim)
                pts_raw = np.asarray(mesh.GetPointsAttr().Get() or [], dtype=np.float32)
                fvc = np.asarray(mesh.GetFaceVertexCountsAttr().Get() or [], dtype=np.int32)
                fvi = np.asarray(mesh.GetFaceVertexIndicesAttr().Get() or [], dtype=np.int32)
                if len(pts_raw) == 0 or len(fvc) == 0:
                    continue

                # Transform to world Z-up, then convert to Three.js Y-up
                xf = xc.GetLocalToWorldTransform(prim)
                mat = np.array([[xf[r][c] for c in range(4)] for r in range(4)], dtype=np.float64)
                hom = np.hstack([pts_raw.astype(np.float64), np.ones((len(pts_raw), 1), dtype=np.float64)])
                pts_z = (hom @ mat)[:, :3].astype(np.float32)
                pts_y = _zup_to_yup_pos(pts_z)

                # Read UVs (handle vertex or faceVarying)
                pv_api = UsdGeom.PrimvarsAPI(prim)
                st_pv = pv_api.GetPrimvar("st")
                st_raw = np.asarray(st_pv.Get(), dtype=np.float32) if (st_pv and st_pv.HasValue()) else None
                st_fv = bool(st_raw is not None and (st_pv.GetInterpolation() == UsdGeom.Tokens.faceVarying or len(st_raw) == len(fvi)))

                dc_pv = pv_api.GetPrimvar("displayColor")
                dc_raw = np.asarray(dc_pv.Get(), dtype=np.float32) if (dc_pv and dc_pv.HasValue()) else None
                dc_ok = bool(dc_raw is not None and len(dc_raw) == len(pts_raw))

                # Triangulate fan-wise, unrolling if UVs are faceVarying
                if st_fv and st_raw is not None:
                    out_p, out_u, out_c, out_t = [], [], [], []
                    off = 0
                    vcnt = 0
                    for c in fvc:
                        c_int = int(c)
                        if c_int >= 3:
                            for k in range(1, c_int - 1):
                                i0, i1, i2 = int(fvi[off]), int(fvi[off + k]), int(fvi[off + k + 1])
                                out_p.extend((pts_y[i0], pts_y[i1], pts_y[i2]))
                                out_u.extend((st_raw[off], st_raw[off + k], st_raw[off + k + 1]))
                                if dc_ok:
                                    out_c.extend((dc_raw[i0], dc_raw[i1], dc_raw[i2]))
                                out_t.append((vcnt, vcnt + 1, vcnt + 2))
                                vcnt += 3
                        off += c_int
                    if not out_t:
                        continue
                    pts_y = np.asarray(out_p, dtype=np.float32)
                    uvs = np.asarray(out_u, dtype=np.float32)
                    uvs[:, 1] = 1.0 - uvs[:, 1]  # USD bottom-left -> glTF top-left
                    cols = np.asarray(out_c, dtype=np.float32) if dc_ok else None
                    tris = np.asarray(out_t, dtype=np.int32)
                else:
                    tlist = []
                    off = 0
                    for c in fvc:
                        c_int = int(c)
                        if c_int >= 3:
                            v0 = int(fvi[off])
                            for k in range(1, c_int - 1):
                                tlist.append((v0, int(fvi[off + k]), int(fvi[off + k + 1])))
                        off += c_int
                    if not tlist:
                        continue
                    tris = np.asarray(tlist, dtype=np.int32)
                    if st_raw is not None and len(st_raw) == len(pts_y):
                        uvs = st_raw.copy()
                        uvs[:, 1] = 1.0 - uvs[:, 1]
                    else:
                        uvs = None
                    cols = dc_raw if dc_ok else None

                # Remove degenerate / non-finite triangles
                finite = np.all(np.isfinite(pts_y), axis=1)
                if not np.all(finite):
                    tris = tris[np.all(finite[tris], axis=1)]
                if len(tris) == 0:
                    continue
                v0, v1, v2 = pts_y[tris[:, 0]], pts_y[tris[:, 1]], pts_y[tris[:, 2]]
                areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
                tris = tris[areas > 1e-8]
                if len(tris) == 0:
                    continue

                raw_tris_total += len(tris)

                # Thin ultra-dense foliage/reed/planter leaf meshes while keeping all structures 100% lossless
                lp = pstr.lower()
                if len(tris) > 3000 and any(tok in lp for tok in FOLIAGE_THIN_TOKENS):
                    keep_ratio = 0.16 if len(tris) > 35000 else (0.22 if len(tris) > 12000 else 0.35)
                    pts_y, uvs, tris = _thin_dense_mesh(pts_y, uvs, tris, keep_ratio)
                    cols = None
                    thinned_meshes += 1

                # Compact & weld duplicate vertices (eliminates faceVarying 3x vertex bloat)
                used, inv = np.unique(tris.reshape(-1), return_inverse=True)
                pts_y = pts_y[used]
                tris = inv.reshape(-1, 3).astype(np.int32)
                uvs = uvs[used] if uvs is not None else None
                cols = cols[used] if cols is not None else None
                nrms = _compute_vertex_normals(pts_y, tris)

                weld_cols = [np.round(pts_y * 500.0).astype(np.int32), np.round(nrms * 20.0).astype(np.int32)]
                if uvs is not None:
                    weld_cols.append(np.round(uvs * 500.0).astype(np.int32))
                if cols is not None:
                    weld_cols.append(np.round(cols * 64.0).astype(np.int32))
                wkey = np.ascontiguousarray(np.hstack(weld_cols))
                wview = wkey.view(np.dtype((np.void, wkey.dtype.itemsize * wkey.shape[1]))).ravel()
                _, wfirst, winv = np.unique(wview, return_index=True, return_inverse=True)
                if len(wfirst) < len(pts_y):
                    pts_y = pts_y[wfirst]
                    nrms = nrms[wfirst]
                    uvs = uvs[wfirst] if uvs is not None else None
                    cols = cols[wfirst] if cols is not None else None
                    tris = winv[tris].astype(np.int32)

                spec = _extract_material_spec(prim)
                img_idx = None
                if spec["texPath"]:
                    img_idx = img_pool.add_texture(spec["texPath"], needs_alpha=(spec["alphaMode"] != "OPAQUE"))
                spec["imgIdx"] = img_idx

                has_uv = bool(img_idx is not None and uvs is not None)
                if img_idx is not None and uvs is None:
                    uvs = np.zeros((len(pts_y), 2), dtype=np.float32)
                    has_uv = True
                if not has_uv:
                    uvs = None
                has_col = bool(img_idx is None and cols is not None)
                if not has_col:
                    cols = None

                mat_key = (
                    tuple(spec["baseColor"]),
                    spec["roughness"],
                    spec["metallic"],
                    tuple(spec["emissive"]),
                    spec["alphaMode"],
                    spec["alphaCutoff"],
                    spec["doubleSided"],
                    img_idx,
                    spec["wrapRepeat"],
                    has_uv,
                    has_col,
                )
                b = buckets.get(mat_key)
                if b is None:
                    b = {"spec": spec, "pos": [], "nrm": [], "uv": [], "col": [], "idx": [], "voff": 0}
                    buckets[mat_key] = b
                b["pos"].append(pts_y)
                b["nrm"].append(nrms)
                if has_uv:
                    b["uv"].append(uvs)
                if has_col:
                    b["col"].append(cols)
                b["idx"].append(tris.reshape(-1).astype(np.int64) + b["voff"])
                b["voff"] += len(pts_y)
                kept_tris_total += len(tris)

        merged_groups = []
        for b in buckets.values():
            pos = np.vstack(b["pos"])
            nrm = np.vstack(b["nrm"])
            uv = np.vstack(b["uv"]) if b["uv"] else None
            col = np.vstack(b["col"]) if b["col"] else None
            idx = np.concatenate(b["idx"])
            merged_groups.append((b["spec"], pos, nrm, uv, col, idx))

        stats = _build_glb(merged_groups, img_pool, out_glb)

        # Apply EXT_meshopt_compression + vertex/index reordering + .glb.gz / .glb.br
        meshopt_script = Path(__file__).resolve().parent / "compress_glb_meshopt.mjs"
        if meshopt_script.exists():
            subprocess.run(["node", str(meshopt_script), str(out_glb)], check=True)
            stats["glb_bytes"] = out_glb.stat().st_size
            gz_bytes_len = Path(str(out_glb) + ".gz").stat().st_size
            br_bytes = Path(str(out_glb) + ".br").stat().st_size
        else:
            raw_bytes = out_glb.read_bytes()
            gz_path = Path(str(out_glb) + ".gz")
            gz_bytes = gzip.compress(raw_bytes, compresslevel=9)
            gz_path.write_bytes(gz_bytes)
            gz_bytes_len = len(gz_bytes)

            br_path = Path(str(out_glb) + ".br")
            node_br = (
                "const fs=require('node:fs'),z=require('node:zlib');"
                f"const raw=fs.readFileSync({str(out_glb)!r});"
                "const br=z.brotliCompressSync(raw,{params:{[z.constants.BROTLI_PARAM_QUALITY]:7}});"
                f"fs.writeFileSync({str(br_path)!r},br);"
            )
            subprocess.run(["node", "-e", node_br], check=True)
            br_bytes = br_path.stat().st_size

        pruned_count = _emit_pruned_detail_json(usd_dir, pruned_json)

        result = {
            **stats,
            "raw_tris_before_thin": raw_tris_total,
            "kept_tris": kept_tris_total,
            "thinned_meshes": thinned_meshes,
            "skipped_meshes": skipped_meshes,
            "gz_bytes": gz_bytes_len,
            "br_bytes": br_bytes,
            "pruned_detail_aabbs": pruned_count,
            "elapsed_s": round(time.perf_counter() - t0, 2),
        }
        print(
            f"[export_web_surroundings] DONE in {result['elapsed_s']}s\n"
            f"  tris: {raw_tris_total:,} -> {kept_tris_total:,} (thinned {thinned_meshes} foliage meshes, skipped {skipped_meshes})\n"
            f"  draw calls (primitives): {result['primitives']} | materials: {result['materials']} | images: {result['images']}\n"
            f"  size: GLB={result['glb_bytes']/1e6:.2f} MB | GZIP={result['gz_bytes']/1e6:.2f} MB | BROTLI={result['br_bytes']/1e6:.2f} MB\n"
            f"  pruned_detail_aabbs exported: {pruned_count} -> {pruned_json}"
        )
        return result
    finally:
        subprocess.run(["cmd", "/c", "rmdir", str(link)], check=False)


def main():
    parser = argparse.ArgumentParser(description="Export lightweight exterior GLB from merged Stage 224 USD.")
    parser.add_argument("--usd-dir", type=Path, default=DEFAULT_USD_DIR)
    parser.add_argument("--out-glb", type=Path, default=DEFAULT_OUT_GLB)
    parser.add_argument("--pruned-json", type=Path, default=DEFAULT_PRUNED_JSON)
    args = parser.parse_args()
    export_web_surroundings(args.usd_dir, args.out_glb, args.pruned_json)


if __name__ == "__main__":
    main()
