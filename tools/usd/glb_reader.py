"""Pure Python glTF 2.0 binary (.glb) reader preserving materials, textures, and hierarchy.

Supports extensionless community files (e.g. .local/community/files/<task>/<uuid>),
all standard accessor component types, bufferView byteStride, node TRS/matrix trees,
and converts geometry to OpenUSD Z-up right-handed coordinates with V-flipped UVs.
"""

from __future__ import annotations

import io
import json
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
from PIL import Image


COMPONENT_DTYPES = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}

TYPE_COUNTS = {
    "SCALAR": 1,
    "VEC2": 2,
    "VEC3": 3,
    "VEC4": 4,
    "MAT2": 4,
    "MAT3": 9,
    "MAT4": 16,
}

# Three.js / glTF Y-up -> OpenUSD Z-up: (x, y, z) -> (x, -z, y)
YUP_TO_ZUP_MAT = np.array([
    [1.0,  0.0, 0.0, 0.0],
    [0.0,  0.0, -1.0, 0.0],
    [0.0,  1.0, 0.0, 0.0],
    [0.0,  0.0, 0.0, 1.0],
], dtype=np.float64)


@dataclass
class GltfMaterialData:
    index: int
    name: str
    base_color_factor: Tuple[float, float, float, float] = (1.0, 1.0, 1.0, 1.0)
    metallic_factor: float = 1.0
    roughness_factor: float = 1.0
    emissive_factor: Tuple[float, float, float] = (0.0, 0.0, 0.0)
    emissive_strength: float = 1.0
    alpha_mode: str = "OPAQUE"  # OPAQUE, MASK, BLEND
    alpha_cutoff: float = 0.5
    double_sided: bool = False
    ior: float = 1.5
    normal_scale: float = 1.0
    base_color_image: Optional[Image.Image] = None
    normal_image: Optional[Image.Image] = None
    metallic_roughness_image: Optional[Image.Image] = None
    emissive_image: Optional[Image.Image] = None
    wrap_s_repeat: bool = True
    wrap_t_repeat: bool = True


@dataclass
class GltfPrimitiveData:
    node_name: str
    mesh_name: str
    material_index: Optional[int]
    positions: np.ndarray        # (N, 3) float32, Z-up world or local
    normals: Optional[np.ndarray]  # (N, 3) float32, Z-up
    uvs: Optional[np.ndarray]      # (N, 2) float32, V flipped for USD
    colors: Optional[np.ndarray]   # (N, 3) float32 linear RGB
    indices: np.ndarray          # (M,) uint32
    world_matrix_zup: np.ndarray = field(default_factory=lambda: np.eye(4, dtype=np.float64))


@dataclass
class GltfAsset:
    path: Path
    materials: List[GltfMaterialData]
    primitives: List[GltfPrimitiveData]


def _read_glb_chunks(path: Path) -> Tuple[dict, bytes]:
    data = path.read_bytes()
    if len(data) < 20:
        raise ValueError(f"GLB too short: {path}")
    magic, version, total_len = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError(f"Not a glTF 2.0 binary file: {path}")
    offset = 12
    gltf_json = None
    bin_chunk = b""
    while offset < min(total_len, len(data)):
        if offset + 8 > len(data):
            break
        chunk_len, chunk_type = struct.unpack_from("<II", data, offset)
        offset += 8
        chunk_data = data[offset:offset + chunk_len]
        offset += chunk_len
        if chunk_type == 0x4E4F534A:  # JSON
            gltf_json = json.loads(chunk_data.decode("utf-8"))
        elif chunk_type == 0x004E4942:  # BIN
            bin_chunk = chunk_data
    if gltf_json is None:
        raise ValueError(f"Missing JSON chunk in GLB: {path}")
    return gltf_json, bin_chunk


def _read_accessor(doc: dict, bin_chunk: bytes, acc_idx: int) -> np.ndarray:
    acc = doc["accessors"][acc_idx]
    comp_type = acc["componentType"]
    dtype = COMPONENT_DTYPES[comp_type]
    count = acc["count"]
    n_comp = TYPE_COUNTS[acc["type"]]
    bv_idx = acc.get("bufferView")
    if bv_idx is None:
        return np.zeros((count, n_comp) if n_comp > 1 else (count,), dtype=dtype)
    bv = doc["bufferViews"][bv_idx]
    bv_offset = bv.get("byteOffset", 0)
    acc_offset = acc.get("byteOffset", 0)
    start = bv_offset + acc_offset
    item_size = np.dtype(dtype).itemsize
    elem_bytes = item_size * n_comp
    stride = bv.get("byteStride", elem_bytes)

    if stride == elem_bytes:
        raw = np.frombuffer(bin_chunk, dtype=dtype, count=count * n_comp, offset=start)
        arr = raw.reshape((count, n_comp)) if n_comp > 1 else raw.copy()
    else:
        buf = np.frombuffer(bin_chunk, dtype=np.uint8)
        rows = np.empty((count, elem_bytes), dtype=np.uint8)
        for i in range(count):
            pos = start + i * stride
            rows[i] = buf[pos:pos + elem_bytes]
        arr = np.frombuffer(rows.tobytes(), dtype=dtype).reshape((count, n_comp) if n_comp > 1 else (count,))

    if acc.get("normalized") and comp_type in (5120, 5121, 5122, 5123):
        info = np.iinfo(dtype)
        if np.issubdtype(dtype, np.signedinteger):
            arr = np.maximum(arr.astype(np.float32) / float(info.max), -1.0)
        else:
            arr = arr.astype(np.float32) / float(info.max)
    return arr


def _decode_image(doc: dict, bin_chunk: bytes, img_idx: int) -> Optional[Image.Image]:
    images = doc.get("images", [])
    if img_idx < 0 or img_idx >= len(images):
        return None
    img_def = images[img_idx]
    bv_idx = img_def.get("bufferView")
    if bv_idx is None:
        return None
    bv = doc["bufferViews"][bv_idx]
    start = bv.get("byteOffset", 0)
    length = bv["byteLength"]
    raw = bin_chunk[start:start + length]
    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
        return im
    except Exception:
        return None


def _sampler_repeat(doc: dict, tex_idx: int) -> Tuple[bool, bool]:
    textures = doc.get("textures", [])
    if tex_idx < 0 or tex_idx >= len(textures):
        return True, True
    samp_idx = textures[tex_idx].get("sampler")
    if samp_idx is None:
        return True, True
    samplers = doc.get("samplers", [])
    if samp_idx < 0 or samp_idx >= len(samplers):
        return True, True
    samp = samplers[samp_idx]
    # glTF: 33071 CLAMP_TO_EDGE, 10497 REPEAT, 33648 MIRRORED_REPEAT
    ws = samp.get("wrapS", 10497)
    wt = samp.get("wrapT", 10497)
    return ws != 33071, wt != 33071


def _node_local_matrix(node: dict) -> np.ndarray:
    if "matrix" in node:
        # glTF stores column-major 4x4 matrix
        return np.array(node["matrix"], dtype=np.float64).reshape((4, 4), order="F")
    m = np.eye(4, dtype=np.float64)
    if "scale" in node:
        sx, sy, sz = node["scale"]
        s = np.diag([sx, sy, sz, 1.0])
        m = s @ m
    if "rotation" in node:
        x, y, z, w = node["rotation"]
        r = np.array([
            [1 - 2*(y*y + z*z), 2*(x*y - z*w),     2*(x*z + y*w),     0.0],
            [2*(x*y + z*w),     1 - 2*(x*x + z*z), 2*(y*z - x*w),     0.0],
            [2*(x*z - y*w),     2*(y*z + x*w),     1 - 2*(x*x + y*y), 0.0],
            [0.0,               0.0,               0.0,               1.0],
        ], dtype=np.float64)
        m = r @ m
    if "translation" in node:
        tx, ty, tz = node["translation"]
        t = np.eye(4, dtype=np.float64)
        t[:3, 3] = [tx, ty, tz]
        m = t @ m
    return m


def _compute_normals(positions: np.ndarray, indices: np.ndarray) -> np.ndarray:
    normals = np.zeros_like(positions, dtype=np.float32)
    tris = indices.reshape(-1, 3)
    v0 = positions[tris[:, 0]]
    v1 = positions[tris[:, 1]]
    v2 = positions[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    np.add.at(normals, tris[:, 0], fn)
    np.add.at(normals, tris[:, 1], fn)
    np.add.at(normals, tris[:, 2], fn)
    lens = np.linalg.norm(normals, axis=1, keepdims=True)
    bad = (lens[:, 0] < 1e-8) | (~np.isfinite(lens[:, 0]))
    lens[bad] = 1.0
    normals = normals / lens
    normals[bad] = [0.0, 0.0, 1.0]
    return normals


def read_glb(path: Path, bake_world_zup: bool = True) -> GltfAsset:
    """Read a GLB file into Z-up geometry primitives and decoded material data."""
    doc, bin_chunk = _read_glb_chunks(path)
    textures = doc.get("textures", [])
    image_cache: Dict[int, Optional[Image.Image]] = {}

    def tex_image(tex_info: Optional[dict]) -> Tuple[Optional[Image.Image], bool, bool]:
        if not tex_info:
            return None, True, True
        tex_idx = tex_info.get("index")
        if tex_idx is None or tex_idx < 0 or tex_idx >= len(textures):
            return None, True, True
        src = textures[tex_idx].get("source")
        if src is None:
            return None, True, True
        if src not in image_cache:
            image_cache[src] = _decode_image(doc, bin_chunk, src)
        ws, wt = _sampler_repeat(doc, tex_idx)
        return image_cache[src], ws, wt

    materials: List[GltfMaterialData] = []
    for idx, m in enumerate(doc.get("materials", [])):
        pbr = m.get("pbrMetallicRoughness", {})
        exts = m.get("extensions", {})
        bc_img, ws, wt = tex_image(pbr.get("baseColorTexture"))
        n_img, _, _ = tex_image(m.get("normalTexture"))
        mr_img, _, _ = tex_image(pbr.get("metallicRoughnessTexture"))
        em_img, _, _ = tex_image(m.get("emissiveTexture"))
        bc_fac = pbr.get("baseColorFactor", [1.0, 1.0, 1.0, 1.0])
        em_fac = m.get("emissiveFactor", [0.0, 0.0, 0.0])
        em_str = float(exts.get("KHR_materials_emissive_strength", {}).get("emissiveStrength", 1.0))
        ior = float(exts.get("KHR_materials_ior", {}).get("ior", 1.5))
        n_scale = float((m.get("normalTexture") or {}).get("scale", 1.0))
        materials.append(GltfMaterialData(
            index=idx,
            name=m.get("name") or f"mat_{idx}",
            base_color_factor=tuple(float(x) for x in bc_fac[:4]),
            metallic_factor=float(pbr.get("metallicFactor", 1.0)),
            roughness_factor=float(pbr.get("roughnessFactor", 1.0)),
            emissive_factor=tuple(float(x) for x in em_fac[:3]),
            emissive_strength=em_str,
            alpha_mode=m.get("alphaMode", "OPAQUE"),
            alpha_cutoff=float(m.get("alphaCutoff", 0.5)),
            double_sided=bool(m.get("doubleSided", False)),
            ior=ior,
            normal_scale=n_scale,
            base_color_image=bc_img,
            normal_image=n_img,
            metallic_roughness_image=mr_img,
            emissive_image=em_img,
            wrap_s_repeat=ws,
            wrap_t_repeat=wt,
        ))

    nodes = doc.get("nodes", [])
    meshes = doc.get("meshes", [])
    scene_idx = doc.get("scene", 0)
    scenes = doc.get("scenes", [])
    root_nodes = scenes[scene_idx].get("nodes", []) if scenes else list(range(len(nodes)))

    primitives: List[GltfPrimitiveData] = []

    def visit(node_idx: int, parent_mat: np.ndarray):
        node = nodes[node_idx]
        world = parent_mat @ _node_local_matrix(node)
        node_name = node.get("name") or f"node_{node_idx}"
        mesh_idx = node.get("mesh")
        if mesh_idx is not None and 0 <= mesh_idx < len(meshes):
            mesh = meshes[mesh_idx]
            mesh_name = mesh.get("name") or f"mesh_{mesh_idx}"
            full_mat = YUP_TO_ZUP_MAT @ world
            rot_mat = full_mat[:3, :3]
            try:
                norm_mat = np.linalg.inv(rot_mat).T
            except np.linalg.LinAlgError:
                norm_mat = np.eye(3, dtype=np.float64)
            for p_idx, prim in enumerate(mesh.get("primitives", [])):
                if prim.get("mode", 4) != 4:  # TRIANGLES only
                    continue
                attrs = prim.get("attributes", {})
                if "POSITION" not in attrs:
                    continue
                pos = _read_accessor(doc, bin_chunk, attrs["POSITION"]).astype(np.float32)
                if pos.ndim != 2 or pos.shape[1] != 3 or len(pos) == 0:
                    continue
                if "indices" in prim:
                    idx_arr = _read_accessor(doc, bin_chunk, prim["indices"]).astype(np.uint32).reshape(-1)
                else:
                    idx_arr = np.arange(len(pos), dtype=np.uint32)
                tri_count = len(idx_arr) // 3
                if tri_count == 0:
                    continue
                idx_arr = idx_arr[:tri_count * 3]

                if bake_world_zup:
                    pos_h = pos.astype(np.float64) @ full_mat[:3, :3].T + full_mat[:3, 3]
                    pos = pos_h.astype(np.float32)

                normals = None
                if "NORMAL" in attrs:
                    n_raw = _read_accessor(doc, bin_chunk, attrs["NORMAL"]).astype(np.float32)
                    if n_raw.shape == pos.shape:
                        if bake_world_zup:
                            n_raw = (n_raw.astype(np.float64) @ norm_mat.T).astype(np.float32)
                        n_len = np.linalg.norm(n_raw, axis=1, keepdims=True)
                        bad = (n_len[:, 0] < 1e-8) | (~np.isfinite(n_len[:, 0]))
                        n_len[bad] = 1.0
                        normals = n_raw / n_len
                        normals[bad] = [0.0, 0.0, 1.0]
                if normals is None:
                    normals = _compute_normals(pos, idx_arr)

                uvs = None
                if "TEXCOORD_0" in attrs:
                    u_raw = _read_accessor(doc, bin_chunk, attrs["TEXCOORD_0"]).astype(np.float32)
                    if u_raw.ndim == 2 and u_raw.shape[0] == pos.shape[0] and u_raw.shape[1] >= 2:
                        uvs = u_raw[:, :2].copy()
                        # Flip V from glTF top-left origin to OpenUSD bottom-left origin.
                        uvs[:, 1] = 1.0 - uvs[:, 1]

                colors = None
                if "COLOR_0" in attrs:
                    c_raw = _read_accessor(doc, bin_chunk, attrs["COLOR_0"]).astype(np.float32)
                    if c_raw.ndim == 2 and c_raw.shape[0] == pos.shape[0] and c_raw.shape[1] >= 3:
                        colors = np.clip(c_raw[:, :3], 0.0, 1.0)

                primitives.append(GltfPrimitiveData(
                    node_name=node_name if len(mesh.get("primitives", [])) == 1 else f"{node_name}_p{p_idx}",
                    mesh_name=mesh_name,
                    material_index=prim.get("material"),
                    positions=pos,
                    normals=normals,
                    uvs=uvs,
                    colors=colors,
                    indices=idx_arr,
                    world_matrix_zup=full_mat,
                ))
        for child_idx in node.get("children", []):
            visit(child_idx, world)

    for root_idx in root_nodes:
        visit(root_idx, np.eye(4, dtype=np.float64))

    return GltfAsset(path=path, materials=materials, primitives=primitives)
