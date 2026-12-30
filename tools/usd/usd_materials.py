"""Pure UsdPreviewSurface material & texture pipeline for OpenZGCA OpenUSD exports.

Strict rules enforced:
- Only UsdPreviewSurface connected solely to outputs:surface (no OmniPBR / MDL).
- UV primvar strictly named `st`.
- Textures stored under ./textures/ with relative POSIX paths (PNG/JPG only, zero .webp).
- Max texture edge <= 2048 px.
- sourceColorSpace: sRGB for diffuse/emissive, raw for roughness/metallic/normal.
- OpenGL normal maps set inputs:scale=(2,2,2,1) and inputs:bias=(-1,-1,-1,0).
"""

from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdShade

from glb_reader import GltfMaterialData


def sanitize_prim_name(name: str, fallback: str = "Item") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_]", "_", str(name or ""))
    cleaned = re.sub(r"_+", "_", cleaned).strip("_")
    if not cleaned:
        cleaned = fallback
    if cleaned[0].isdigit():
        cleaned = f"N_{cleaned}"
    return cleaned


def _linear_to_srgb_vec3(rgb: Tuple[float, float, float]) -> Tuple[float, float, float]:
    out = []
    for c in rgb:
        c = max(0.0, min(1.0, float(c)))
        out.append(12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055)
    return tuple(out)


def _resize_if_needed(img: Image.Image, max_edge: int = 2048) -> Image.Image:
    w, h = img.size
    if max(w, h) <= max_edge:
        return img
    scale = max_edge / float(max(w, h))
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    return img.resize((nw, nh), Image.Resampling.LANCZOS)


def _has_meaningful_alpha(img: Image.Image) -> bool:
    if img.mode not in ("RGBA", "LA", "PA") and "transparency" not in img.info:
        return False
    rgba = img.convert("RGBA")
    alpha = np.asarray(rgba, dtype=np.uint8)[:, :, 3]
    return bool(np.any(alpha < 250))


class TextureStore:
    """Content-deduplicated PNG/JPG texture repository rooted at <bundle>/textures/."""

    def __init__(self, bundle_dir: Path, max_edge: int = 2048, jpg_quality: int = 90):
        self.bundle_dir = bundle_dir
        self.tex_dir = bundle_dir / "textures"
        self.tex_dir.mkdir(parents=True, exist_ok=True)
        self.max_edge = max_edge
        self.jpg_quality = jpg_quality
        self._hash_to_rel: Dict[str, str] = {}
        self._file_stats: Dict[str, dict] = {}
        self.saved_count = 0
        self.dedup_hits = 0

    def _encode_image(self, img: Image.Image, force_png: bool, is_data: bool) -> Tuple[bytes, str, bool]:
        img = _resize_if_needed(img, self.max_edge)
        has_alpha = False if is_data else _has_meaningful_alpha(img)
        use_png = force_png or is_data or has_alpha
        buf = io.BytesIO()
        if use_png:
            if is_data:
                if img.mode == "L":
                    out_img = img
                else:
                    out_img = img.convert("RGB")
            elif has_alpha:
                out_img = img.convert("RGBA")
            else:
                out_img = img.convert("RGB")
            out_img.save(buf, format="PNG", compress_level=6)
            ext = "png"
        else:
            out_img = img.convert("RGB")
            out_img.save(buf, format="JPEG", quality=self.jpg_quality)
            ext = "jpg"
        return buf.getvalue(), ext, has_alpha

    def register_image(
        self,
        img: Image.Image,
        hint: str,
        *,
        force_png: bool = False,
        is_data: bool = False,
        role: str = "diffuse",
    ) -> Tuple[str, bool, Tuple[int, int]]:
        """Save image under ./textures/ and return (relative_posix_path, has_alpha, (w, h))."""
        data, ext, has_alpha = self._encode_image(img, force_png=force_png, is_data=is_data)
        digest = hashlib.sha256(data).hexdigest()
        if digest in self._hash_to_rel:
            self.dedup_hits += 1
            rel = self._hash_to_rel[digest]
            info = self._file_stats[rel]
            return rel, info["has_alpha"], (info["width"], info["height"])

        safe_hint = sanitize_prim_name(hint, "tex")[:40].lower()
        filename = f"{safe_hint}_{digest[:10]}.{ext}"
        abs_path = self.tex_dir / filename
        abs_path.write_bytes(data)
        # Re-read size after resize
        w, h = _resize_if_needed(img, self.max_edge).size
        rel = f"textures/{filename}"
        self._hash_to_rel[digest] = rel
        self._file_stats[rel] = {
            "path": rel,
            "sha256": digest,
            "bytes": len(data),
            "width": w,
            "height": h,
            "format": ext,
            "role": role,
            "has_alpha": has_alpha,
        }
        self.saved_count += 1
        return rel, has_alpha, (w, h)

    def register_file(
        self,
        src_path: Path,
        hint: str,
        *,
        force_png: bool = False,
        is_data: bool = False,
        role: str = "diffuse",
    ) -> Tuple[str, bool, Tuple[int, int]]:
        with Image.open(src_path) as im:
            im.load()
            return self.register_image(im, hint, force_png=force_png, is_data=is_data, role=role)

    def split_metallic_roughness(
        self,
        mr_img: Image.Image,
        roughness_factor: float,
        metallic_factor: float,
        hint: str,
    ) -> Tuple[Optional[str], float, Optional[str], float]:
        """Split glTF metallicRoughness (G=roughness, B=metallic) into standalone raw PNG maps.

        Constant-value channels (max - min <= 2) collapse to scalar floats instead of uniform PNGs.
        """
        rgb = np.asarray(_resize_if_needed(mr_img.convert("RGB"), self.max_edge), dtype=np.float32) / 255.0
        rough_arr = np.clip(rgb[:, :, 1] * float(roughness_factor) * 255.0, 0.0, 255.0).astype(np.uint8)
        metal_arr = np.clip(rgb[:, :, 2] * float(metallic_factor) * 255.0, 0.0, 255.0).astype(np.uint8)
        if int(rough_arr.max()) - int(rough_arr.min()) <= 2:
            r_rel: Optional[str] = None
            r_scalar = round(float(rough_arr.mean()) / 255.0, 4)
        else:
            r_rel, _, _ = self.register_image(Image.fromarray(rough_arr, mode="L"), f"{hint}_rough", is_data=True, role="roughness")
            r_scalar = float(roughness_factor)
        if int(metal_arr.max()) - int(metal_arr.min()) <= 2:
            m_rel: Optional[str] = None
            m_scalar = round(float(metal_arr.mean()) / 255.0, 4)
        else:
            m_rel, _, _ = self.register_image(Image.fromarray(metal_arr, mode="L"), f"{hint}_metal", is_data=True, role="metallic")
            m_scalar = float(metallic_factor)
        return r_rel, r_scalar, m_rel, m_scalar

    def summary(self) -> dict:
        total_bytes = sum(v["bytes"] for v in self._file_stats.values())
        return {
            "count": len(self._file_stats),
            "dedup_hits": self.dedup_hits,
            "total_bytes": total_bytes,
            "files": sorted(self._file_stats.values(), key=lambda x: x["path"]),
        }


def _relative_from_layer(layer_path: Path, bundle_dir: Path, tex_rel: str) -> str:
    """Compute relative POSIX asset path from a USD layer file to bundle_dir/<tex_rel>."""
    import os
    target = bundle_dir / tex_rel
    rel = os.path.relpath(target, start=layer_path.parent)
    rel_posix = rel.replace("\\", "/")
    if not rel_posix.startswith("."):
        rel_posix = "./" + rel_posix
    return rel_posix


def _create_st_reader(stage: Usd.Stage, mat_path: Sdf.Path) -> UsdShade.Shader:
    reader = UsdShade.Shader.Define(stage, mat_path.AppendChild("STReader"))
    reader.CreateIdAttr("UsdPrimvarReader_float2")
    reader.CreateInput("varname", Sdf.ValueTypeNames.Token).Set("st")
    reader.CreateOutput("result", Sdf.ValueTypeNames.Float2)
    return reader


def _create_uv_texture(
    stage: Usd.Stage,
    mat_path: Sdf.Path,
    node_name: str,
    asset_rel: str,
    st_reader: UsdShade.Shader,
    *,
    color_space: str,
    wrap_repeat: bool = True,
    scale: Optional[Tuple[float, float, float, float]] = None,
    bias: Optional[Tuple[float, float, float, float]] = None,
    is_normal: bool = False,
) -> UsdShade.Shader:
    tex = UsdShade.Shader.Define(stage, mat_path.AppendChild(node_name))
    tex.CreateIdAttr("UsdUVTexture")
    tex.CreateInput("file", Sdf.ValueTypeNames.Asset).Set(Sdf.AssetPath(asset_rel))
    tex.CreateInput("sourceColorSpace", Sdf.ValueTypeNames.Token).Set(color_space)
    wrap_mode = "repeat" if wrap_repeat else "clamp"
    tex.CreateInput("wrapS", Sdf.ValueTypeNames.Token).Set(wrap_mode)
    tex.CreateInput("wrapT", Sdf.ValueTypeNames.Token).Set(wrap_mode)
    tex.CreateInput("st", Sdf.ValueTypeNames.Float2).ConnectToSource(st_reader.ConnectableAPI(), "result")
    if is_normal:
        # Strict OpenGL normal map decoding convention for Isaac Sim 5.1 & Hydra.
        tex.CreateInput("scale", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(2.0, 2.0, 2.0, 1.0))
        tex.CreateInput("bias", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(-1.0, -1.0, -1.0, 0.0))
    else:
        if scale is not None:
            tex.CreateInput("scale", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(*scale))
        if bias is not None:
            tex.CreateInput("bias", Sdf.ValueTypeNames.Float4).Set(Gf.Vec4f(*bias))
    tex.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)
    tex.CreateOutput("r", Sdf.ValueTypeNames.Float)
    tex.CreateOutput("a", Sdf.ValueTypeNames.Float)
    return tex


# Physical PBR defaults for OpenZGCA procedural material kinds.
PROCEDURAL_PBR_DEFAULTS = {
    "solid": (0.72, 0.05, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "glass": (0.08, 0.15, 0.35, 1.52, (0.0, 0.0, 0.0)),
    "loungeGlass": (0.12, 0.10, 0.45, 1.52, (0.0, 0.0, 0.0)),
    "rail": (0.10, 0.05, 0.25, 1.52, (0.0, 0.0, 0.0)),
    "poolWater": (0.06, 0.0, 0.85, 1.33, (0.0, 0.0, 0.0)),
    "road": (0.86, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "pave": (0.78, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "roof": (0.82, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "lawn": (0.94, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "leaf": (0.82, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "willow": (0.82, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "rubber": (0.85, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "planks": (0.72, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "pickets": (0.42, 0.65, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "lit": (0.35, 0.0, 1.0, 1.5, (0.65, 0.62, 0.55)),
    "c2lit": (0.25, 0.0, 1.0, 1.5, (0.95, 0.92, 0.85)),
    "c2steel": (0.32, 0.85, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "c2tile": (0.40, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "c2oak": (0.62, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "c2plank": (0.65, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "c2paint": (0.78, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "C7-oak": (0.60, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "C7-carpet": (0.95, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "C7-strip": (0.25, 0.0, 1.0, 1.5, (0.85, 0.82, 0.72)),
    "far": (0.80, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "outerContext": (0.85, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "outerGround": (0.94, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "regionGround": (0.92, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "line": (0.84, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
    "signStone": (0.74, 0.0, 1.0, 1.5, (0.0, 0.0, 0.0)),
}


class StageMaterialBuilder:
    """Creates deduplicated pure UsdPreviewSurface materials inside one USD stage."""

    def __init__(self, stage: Usd.Stage, layer_path: Path, bundle_dir: Path, tex_store: TextureStore, looks_path: Sdf.Path):
        self.stage = stage
        self.layer_path = layer_path
        self.bundle_dir = bundle_dir
        self.tex_store = tex_store
        self.looks_path = looks_path
        self.stage.DefinePrim(looks_path, "Scope")
        self._cache: Dict[str, UsdShade.Material] = {}
        self._used_names: Dict[str, int] = {}

    def _unique_mat_path(self, base_name: str) -> Sdf.Path:
        clean = sanitize_prim_name(base_name, "Mat")
        idx = self._used_names.get(clean, 0)
        self._used_names[clean] = idx + 1
        name = clean if idx == 0 else f"{clean}_{idx}"
        return self.looks_path.AppendChild(name)

    def _define_surface(self, mat_path: Sdf.Path) -> Tuple[UsdShade.Material, UsdShade.Shader]:
        mat = UsdShade.Material.Define(self.stage, mat_path)
        shader = UsdShade.Shader.Define(self.stage, mat_path.AppendChild("PreviewSurface"))
        shader.CreateIdAttr("UsdPreviewSurface")
        out_surf = shader.CreateOutput("surface", Sdf.ValueTypeNames.Token)
        mat.CreateSurfaceOutput().ConnectToSource(out_surf)
        return mat, shader

    def get_procedural_material(
        self,
        kind: str,
        mat_meta: dict,
        tex_rel: Optional[str],
        tint_linear: Optional[Tuple[float, float, float]] = None,
    ) -> UsdShade.Material:
        rough, metal, opacity, ior, emissive = PROCEDURAL_PBR_DEFAULTS.get(
            kind, (0.76, 0.0, float(mat_meta.get("opacity", 1.0)), 1.5, tuple(mat_meta.get("emissive", (0.0, 0.0, 0.0))))
        )
        if kind == "glass" and mat_meta.get("transparent"):
            opacity = float(mat_meta.get("opacity", 0.35))
        use_tex = tex_rel is not None
        alpha_test = float(mat_meta.get("alphaTest", 0.0))
        has_alpha = bool(mat_meta.get("hasAlpha", False)) or alpha_test > 0.0
        use_vcolor = bool(mat_meta.get("vertexColors", True)) and (not use_tex)
        tint_key = tuple(round(float(x), 3) for x in tint_linear) if (use_tex and tint_linear is not None) else None

        sig = f"proc|{kind}|{tex_rel or ''}|{tint_key}|{round(rough,3)}|{round(metal,3)}|{round(opacity,3)}|{round(alpha_test,3)}|{has_alpha}|{use_vcolor}"
        if sig in self._cache:
            return self._cache[sig]

        suffix = ""
        if tint_key is not None and tint_key != (1.0, 1.0, 1.0):
            suffix = f"_t{int(tint_key[0]*255):02x}{int(tint_key[1]*255):02x}{int(tint_key[2]*255):02x}"
        mat_path = self._unique_mat_path(f"M_{kind}{suffix}")
        mat, shader = self._define_surface(mat_path)

        shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(float(rough))
        shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(float(metal))
        shader.CreateInput("ior", Sdf.ValueTypeNames.Float).Set(float(ior))

        if use_tex:
            st_reader = _create_st_reader(self.stage, mat_path)
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, tex_rel)
            scale4 = None
            if tint_key is not None and tint_key != (1.0, 1.0, 1.0):
                scale4 = (tint_key[0], tint_key[1], tint_key[2], 1.0)
            uv_tex = _create_uv_texture(
                self.stage,
                mat_path,
                "DiffuseTex",
                asset_rel,
                st_reader,
                color_space="sRGB",
                wrap_repeat=bool(mat_meta.get("wrapRepeat", False)),
                scale=scale4,
            )
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(uv_tex.ConnectableAPI(), "rgb")
            if mat_meta.get("isSignOrDecal") and not any(emissive):
                # Mild emissive readability for backlit campus signs / hall screens.
                if any(tok in kind for tok in ("screen", "Screen", "assembly", "education", "convocation", "welcome", "exhibits")):
                    em_tex = uv_tex
                    shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(em_tex.ConnectableAPI(), "rgb")
            if has_alpha:
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).ConnectToSource(uv_tex.ConnectableAPI(), "a")
                if alpha_test > 0.0:
                    shader.CreateInput("opacityThreshold", Sdf.ValueTypeNames.Float).Set(float(alpha_test))
            elif opacity < 0.999:
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(float(opacity))
        elif use_vcolor:
            vc_reader = UsdShade.Shader.Define(self.stage, mat_path.AppendChild("DisplayColorReader"))
            vc_reader.CreateIdAttr("UsdPrimvarReader_float3")
            vc_reader.CreateInput("varname", Sdf.ValueTypeNames.Token).Set("displayColor")
            vc_reader.CreateInput("fallback", Sdf.ValueTypeNames.Float3).Set(Gf.Vec3f(0.8, 0.8, 0.8))
            vc_out = vc_reader.CreateOutput("result", Sdf.ValueTypeNames.Float3)
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(vc_out)
            if kind in ("lit", "c2lit", "C7-strip"):
                shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(vc_out)
            elif any(emissive):
                shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*emissive))
            if opacity < 0.999:
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(float(opacity))
        else:
            col = tint_linear or tuple(mat_meta.get("color", (0.8, 0.8, 0.8)))
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*col[:3]))
            if any(emissive):
                shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(*emissive))
            if opacity < 0.999:
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(float(opacity))

        self._cache[sig] = mat
        return mat

    def get_gltf_material(self, gm: Optional[GltfMaterialData], hint_prefix: str = "gltf") -> UsdShade.Material:
        if gm is None:
            sig = "gltf|default"
            if sig in self._cache:
                return self._cache[sig]
            mat_path = self._unique_mat_path("M_Default")
            mat, shader = self._define_surface(mat_path)
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(0.75, 0.75, 0.75))
            shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(0.72)
            shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(0.0)
            self._cache[sig] = mat
            return mat

        bc_rel = None
        bc_has_alpha = False
        if gm.base_color_image is not None:
            bc_rel, bc_has_alpha, _ = self.tex_store.register_image(
                gm.base_color_image, f"{hint_prefix}_{gm.name}_diff",
                force_png=(gm.alpha_mode == "MASK"), role="diffuse",
            )
        norm_rel = None
        if gm.normal_image is not None:
            norm_rel, _, _ = self.tex_store.register_image(
                gm.normal_image, f"{hint_prefix}_{gm.name}_norm", is_data=True, role="normal",
            )
        rough_rel = None
        metal_rel = None
        rough_scalar = float(gm.roughness_factor)
        metal_scalar = float(gm.metallic_factor)
        if gm.metallic_roughness_image is not None:
            rough_rel, rough_scalar, metal_rel, metal_scalar = self.tex_store.split_metallic_roughness(
                gm.metallic_roughness_image, gm.roughness_factor, gm.metallic_factor,
                f"{hint_prefix}_{gm.name}",
            )
        em_rel = None
        if gm.emissive_image is not None:
            em_rel, _, _ = self.tex_store.register_image(
                gm.emissive_image, f"{hint_prefix}_{gm.name}_em", role="emissive",
            )

        sig = (
            f"gltf|{tuple(round(x,3) for x in gm.base_color_factor)}|{round(metal_scalar,3)}|"
            f"{round(rough_scalar,3)}|{tuple(round(x,3) for x in gm.emissive_factor)}|"
            f"{round(gm.emissive_strength,3)}|{gm.alpha_mode}|{round(gm.alpha_cutoff,3)}|"
            f"{bc_rel}|{norm_rel}|{rough_rel}|{metal_rel}|{em_rel}|{gm.wrap_s_repeat and gm.wrap_t_repeat}"
        )
        if sig in self._cache:
            return self._cache[sig]

        mat_path = self._unique_mat_path(f"M_{gm.name}")
        mat, shader = self._define_surface(mat_path)
        wrap_repeat = gm.wrap_s_repeat and gm.wrap_t_repeat
        st_reader = _create_st_reader(self.stage, mat_path) if any([bc_rel, norm_rel, rough_rel, metal_rel, em_rel]) else None

        r, g, b, a = gm.base_color_factor
        if bc_rel:
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, bc_rel)
            scale4 = (r, g, b, a) if (abs(r - 1.0) > 0.01 or abs(g - 1.0) > 0.01 or abs(b - 1.0) > 0.01 or abs(a - 1.0) > 0.01) else None
            tex = _create_uv_texture(self.stage, mat_path, "DiffuseTex", asset_rel, st_reader,
                                     color_space="sRGB", wrap_repeat=wrap_repeat, scale=scale4)
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(tex.ConnectableAPI(), "rgb")
            if gm.alpha_mode == "MASK":
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).ConnectToSource(tex.ConnectableAPI(), "a")
                shader.CreateInput("opacityThreshold", Sdf.ValueTypeNames.Float).Set(float(gm.alpha_cutoff))
            elif gm.alpha_mode == "BLEND":
                if bc_has_alpha:
                    shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).ConnectToSource(tex.ConnectableAPI(), "a")
                else:
                    shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(float(a))
        else:
            # glTF baseColorFactor is linear; UsdPreviewSurface diffuseColor is linear RGB.
            shader.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).Set(Gf.Vec3f(r, g, b))
            if gm.alpha_mode == "BLEND" and a < 0.999:
                shader.CreateInput("opacity", Sdf.ValueTypeNames.Float).Set(float(a))

        if rough_rel:
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, rough_rel)
            tex = _create_uv_texture(self.stage, mat_path, "RoughnessTex", asset_rel, st_reader,
                                     color_space="raw", wrap_repeat=wrap_repeat)
            shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).ConnectToSource(tex.ConnectableAPI(), "r")
        else:
            shader.CreateInput("roughness", Sdf.ValueTypeNames.Float).Set(float(rough_scalar))

        if metal_rel:
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, metal_rel)
            tex = _create_uv_texture(self.stage, mat_path, "MetallicTex", asset_rel, st_reader,
                                     color_space="raw", wrap_repeat=wrap_repeat)
            shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).ConnectToSource(tex.ConnectableAPI(), "r")
        else:
            shader.CreateInput("metallic", Sdf.ValueTypeNames.Float).Set(float(metal_scalar))

        if norm_rel:
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, norm_rel)
            tex = _create_uv_texture(self.stage, mat_path, "NormalTex", asset_rel, st_reader,
                                     color_space="raw", wrap_repeat=wrap_repeat, is_normal=True)
            shader.CreateInput("normal", Sdf.ValueTypeNames.Normal3f).ConnectToSource(tex.ConnectableAPI(), "rgb")

        er, eg, eb = gm.emissive_factor
        es = gm.emissive_strength
        if em_rel:
            asset_rel = _relative_from_layer(self.layer_path, self.bundle_dir, em_rel)
            scale4 = (er * es, eg * es, eb * es, 1.0) if (abs(es - 1.0) > 0.01 or (er, eg, eb) != (1.0, 1.0, 1.0)) else None
            tex = _create_uv_texture(self.stage, mat_path, "EmissiveTex", asset_rel, st_reader,
                                     color_space="sRGB", wrap_repeat=wrap_repeat, scale=scale4)
            shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(tex.ConnectableAPI(), "rgb")
        elif er > 0 or eg > 0 or eb > 0:
            shader.CreateInput("emissiveColor", Sdf.ValueTypeNames.Color3f).Set(
                Gf.Vec3f(er * es, eg * es, eb * es)
            )

        shader.CreateInput("ior", Sdf.ValueTypeNames.Float).Set(float(gm.ior))
        self._cache[sig] = mat
        return mat
