"""Run multi-round OpenZGCA OpenUSD export & optimization (Round 0 -> Round 3).

Generates:
- .local/usd-export/openzgca_usd/       (final optimized Round 3 bundle)
- .local/usd-export/optimization_report.json
- .local/usd-export/qa_contact_textures.png
- .local/usd-export/qa_plan_alignment.png
"""

from __future__ import annotations

import json
import math
import shutil
import sys
import tempfile
from pathlib import Path
from typing import List

import numpy as np
from PIL import Image, ImageDraw
from pxr import Usd, UsdGeom

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from export_usd import _run_playwright_extractor, export_all
from validate_usd import validate_bundle


def generate_qa_contact_sheet(bundle_dir: Path, out_png: Path):
    """Build a visual contact sheet of key baked Canvas/decal/ground/sign textures."""
    tex_dir = bundle_dir / "textures"
    all_imgs = sorted(p for p in tex_dir.glob("*") if p.suffix.lower() in (".png", ".jpg", ".jpeg"))
    # Prioritize decals, signs, screens, regionGround, road, lawn, leaf, plus sample GLB textures
    def priority(p: Path) -> tuple:
        n = p.name.lower()
        if "decalatlas" in n:
            return (0, n)
        if any(k in n for k in ("regionground", "exhibits", "welcome", "assembly", "education", "convocation", "wayfinding", "screen")):
            return (1, n)
        if any(k in n for k in ("road", "lawn", "pave", "roof", "leaf", "c2print")):
            return (2, n)
        if "norm" in n or "rough" in n:
            return (4, n)
        return (3, n)

    selected = sorted(all_imgs, key=priority)[:24]
    if not selected:
        return
    cols = 6
    rows = math.ceil(len(selected) / cols)
    cell_w, cell_h, pad, label_h = 300, 220, 12, 28
    sheet = Image.new("RGB", (cols * (cell_w + pad) + pad, rows * (cell_h + label_h + pad) + pad), (28, 32, 38))
    draw = ImageDraw.Draw(sheet)

    for idx, p in enumerate(selected):
        r, c = divmod(idx, cols)
        x0 = pad + c * (cell_w + pad)
        y0 = pad + r * (cell_h + label_h + pad)
        # Dark checkerboard behind RGBA so transparent text/leaves are clearly visible
        draw.rectangle([x0, y0, x0 + cell_w, y0 + cell_h], fill=(56, 62, 70))
        with Image.open(p) as im:
            im.load()
            scale = min(cell_w / max(1, im.width), cell_h / max(1, im.height))
            nw, nh = max(1, int(im.width * scale)), max(1, int(im.height * scale))
            thumb = im.convert("RGBA").resize((nw, nh), Image.Resampling.LANCZOS)
            ox = x0 + (cell_w - nw) // 2
            oy = y0 + (cell_h - nh) // 2
            sheet.paste(thumb, (ox, oy), thumb)
            info = f"{p.name[:24]} ({im.width}x{im.height})"
        draw.text((x0 + 2, y0 + cell_h + 6), info, fill=(230, 236, 242))

    out_png.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_png)
    print(f"[qa] Saved {out_png} ({len(selected)} textures)")


def generate_qa_plan_alignment(bundle_dir: Path, out_png: Path):
    """Render top-down XY plan overlay of ground cutouts, C-zone colliders, C8 exterior, and C8-4F indoor payload."""
    tmp_ctx = None
    try:
        if not str(bundle_dir.resolve()).isascii():
            tmp_ctx = tempfile.TemporaryDirectory(prefix="oz_usd_qa_")
            open_dir = Path(tmp_ctx.name) / "bundle"
            shutil.copytree(bundle_dir, open_dir)
            campus_rel = (open_dir / "campus.usda").as_posix()
        else:
            campus_rel = f"{bundle_dir.as_posix()}/campus.usda"
        _render_qa_plan_alignment(campus_rel, bundle_dir, out_png)
    finally:
        if tmp_ctx is not None:
            tmp_ctx.cleanup()


def _render_qa_plan_alignment(campus_rel: str, bundle_dir: Path, out_png: Path):
    stage = Usd.Stage.Open(campus_rel, Usd.Stage.LoadAll)
    sm = json.loads((bundle_dir / "scene_meta.json").read_text(encoding="utf-8"))

    w_img, h_img = 1600, 1200
    canvas = Image.new("RGB", (w_img, h_img), (242, 245, 247))
    draw = ImageDraw.Draw(canvas)

    def make_proj(x0, x1, y0, y1, margin=48):
        scale = min((w_img - 2 * margin) / (x1 - x0), (h_img - 2 * margin) / (y1 - y0))
        ox = (w_img - (x1 - x0) * scale) / 2
        oy = (h_img - (y1 - y0) * scale) / 2
        def proj(x, y):
            return (ox + (x - x0) * scale, oy + (y1 - y) * scale)
        return proj

    # Left half: C-zone & D-zone campus overview; Right half: zoomed C8 + C8-4F alignment!
    def draw_panel(box, title, xlim, ylim, draw_c8_detail=False):
        bx0, by0, bx1, by1 = box
        pw, ph = bx1 - bx0, by1 - by0
        panel = Image.new("RGB", (pw, ph), (250, 252, 253))
        pdraw = ImageDraw.Draw(panel)
        margin = 40
        scale = min((pw - 2 * margin) / (xlim[1] - xlim[0]), (ph - 2 * margin) / (ylim[1] - ylim[0]))
        ox = (pw - (xlim[1] - xlim[0]) * scale) / 2
        oy = (ph - (ylim[1] - ylim[0]) * scale) / 2 + 10
        def p2(x, y):
            return (ox + (x - xlim[0]) * scale, oy + (ylim[1] - y) * scale)

        xc = UsdGeom.XformCache()

        # Draw sunken courtyard ground colliders in teal/blue
        for prim in stage.Traverse():
            ppath = str(prim.GetPath())
            if ppath.startswith("/ZGCA/Colliders/Ground/Sunken_") and prim.GetTypeName() == "Mesh":
                m = UsdGeom.Mesh(prim)
                pts = np.asarray(m.GetPointsAttr().Get() or [], dtype=np.float32)
                if len(pts) == 0:
                    continue
                idx = np.asarray(m.GetFaceVertexIndicesAttr().Get() or [], dtype=np.int32).reshape(-1, 3)
                top_z = pts[:, 2].max() - 0.05
                for tri in idx:
                    if np.all(pts[tri, 2] >= top_z):
                        poly = [p2(float(pts[k, 0]), float(pts[k, 1])) for k in tri]
                        pdraw.polygon(poly, fill=(190, 224, 232))

        # Draw Outdoor_Buildings colliders in slate gray
        for prim in stage.Traverse():
            ppath = str(prim.GetPath())
            if ppath.startswith("/ZGCA/Colliders/Outdoor_Buildings/") and prim.GetTypeName() == "Cube":
                xf = xc.GetLocalToWorldTransform(prim)
                corners = [xf.Transform(Gf.Vec3d(sx, sy, 0.0)) for sx, sy in [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]]
                pdraw.polygon([p2(c[0], c[1]) for c in corners], fill=(214, 220, 226), outline=(120, 134, 148))

        # Highlight C8 exterior visual mesh vertices (top-down footprint)
        c8_ext_pts = []
        c8_ind_pts = []
        for prim in stage.Traverse():
            ppath = str(prim.GetPath())
            if prim.GetTypeName() != "Mesh":
                continue
            if "C8" in ppath and ppath.startswith("/ZGCA/Visual/Exterior/"):
                xf = xc.GetLocalToWorldTransform(prim)
                pts = np.asarray(UsdGeom.Mesh(prim).GetPointsAttr().Get() or [], dtype=np.float32)
                if len(pts):
                    step = max(1, len(pts) // 300)
                    for v in pts[::step]:
                        wv = xf.Transform(Gf.Vec3d(float(v[0]), float(v[1]), float(v[2])))
                        c8_ext_pts.append((wv[0], wv[1]))
            elif ppath.startswith("/ZGCA/Visual/Indoor/C8_4F/"):
                xf = xc.GetLocalToWorldTransform(prim)
                pts = np.asarray(UsdGeom.Mesh(prim).GetPointsAttr().Get() or [], dtype=np.float32)
                if len(pts):
                    step = max(1, len(pts) // (120 if draw_c8_detail else 400))
                    for v in pts[::step]:
                        wv = xf.Transform(Gf.Vec3d(float(v[0]), float(v[1]), float(v[2])))
                        c8_ind_pts.append((wv[0], wv[1]))

        if draw_c8_detail:
            for x, y in c8_ext_pts:
                u, v = p2(x, y)
                pdraw.rectangle([u - 1, v - 1, u + 1, v + 1], fill=(52, 118, 196))
        for x, y in c8_ind_pts:
            u, v = p2(x, y)
            r = 2 if draw_c8_detail else 1
            pdraw.rectangle([u - r, v - r, u + r, v + r], fill=(235, 92, 32))

        # Mark entrances
        if not draw_c8_detail:
            for e in sm.get("entrances", []):
                sp = e.get("spawn_usd") or e.get("target_usd")
                if not sp:
                    continue
                if xlim[0] <= sp[0] <= xlim[1] and ylim[0] <= sp[1] <= ylim[1]:
                    u, v = p2(sp[0], sp[1])
                    pdraw.ellipse([u - 4, v - 4, u + 4, v + 4], fill=(16, 150, 96), outline=(255, 255, 255))

        # Origin crosshair
        if xlim[0] <= 0 <= xlim[1] and ylim[0] <= 0 <= ylim[1]:
            u, v = p2(0, 0)
            pdraw.line([u - 8, v, u + 8, v], fill=(220, 30, 30), width=2)
            pdraw.line([u, v - 8, u, v + 8], fill=(220, 30, 30), width=2)
            pdraw.text((u + 8, v - 14), "(0,0)", fill=(200, 30, 30))

        # Draw title bar & border last so it stays crisp and unoccluded.
        pdraw.rectangle([0, 0, pw - 1, 28], fill=(242, 246, 249))
        pdraw.text((12, 8), title, fill=(25, 35, 45))
        pdraw.rectangle([0, 0, pw - 1, ph - 1], outline=(180, 190, 200), width=2)
        canvas.paste(panel, (bx0, by0))

    from pxr import Gf
    draw_panel((16, 16, 940, 1184), "Overview XY Plan (Z-up) | Cyan=Sunken Courtyards, Gray=Building Colliders, Orange=C8-4F, Green=Entrances", (-440, 540), (-260, 260), False)
    draw_panel((960, 16, 1584, 620), "Zoom: C8 Exterior (Blue) vs C8-4F Indoor Payload (Orange)", (-105, -15), (42, 116), True)

    # Legend / metrics card in bottom-right
    draw.rectangle((960, 640, 1584, 1184), fill=(250, 252, 253), outline=(180, 190, 200), width=2)
    lines = [
        "OpenZGCA OpenUSD QA Summary",
        f"upAxis: {sm['up_axis']} | metersPerUnit: {sm['meters_per_unit']}",
        f"defaultPrim: /{sm['default_prim']}",
        f"mode: {sm['mode']} | optimize_level: {sm['optimize_level']}",
        f"campus_walkable_ground top Z: {sm['colliders']['ground_top_z']:.4f} m",
        f"outdoor obstacles: {sm['colliders']['outdoor_obstacles_raw']} -> {sm['colliders']['outdoor_obstacles_kept']} (-{sm['colliders']['outdoor_obstacles_dropped']})",
        f"c2 obstacles: {sm['colliders']['c2_obstacles_raw']} -> {sm['colliders']['c2_obstacles_kept']} (-{sm['colliders']['c2_obstacles_dropped']})",
        f"paths/ramps: {sm['colliders']['paths_count']} (-{sm['colliders']['paths_dropped']})",
        f"c8_4f colliders: {sm['colliders']['c8_colliders']}",
        f"textures: {sm['textures']['count']} ({sm['textures']['total_bytes']/1e6:.2f} MB, dedup={sm['textures']['dedup_hits']})",
        f"AABB C+D size: {sm['aabb_usd']['campus_core_c_d']['size']}",
        f"AABB Full size: {sm['aabb_usd']['full_scene']['size']}",
    ]
    y = 668
    for i, line in enumerate(lines):
        draw.text((988, y), line, fill=(20, 30, 42) if i == 0 else (55, 68, 82))
        y += 38 if i == 0 else 34

    out_png.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_png)
    print(f"[qa] Saved {out_png}")


def main():
    base_root = Path(".local/usd-export")
    base_root.mkdir(parents=True, exist_ok=True)
    rounds = []

    with tempfile.TemporaryDirectory(prefix="oz_usd_shared_") as shared_tmp_s:
        shared_staging = Path(shared_tmp_s)
        print("\n==================== Shared Playwright Canvas Bake ====================")
        _run_playwright_extractor(shared_staging)

        for level, label in [
            (0, "Round 0 - Baseline Full Export"),
            (1, "Round 1 - Geometry & Hierarchy Optimization"),
            (2, "Round 2 - Material & Texture Optimization"),
            (3, "Round 3 - Collider & Simulation Performance"),
        ]:
            print(f"\n==================== {label} ====================")
            target = ".local/usd-export/openzgca_usd" if level == 3 else f".local/usd-export/_round_{level}"
            sm = export_all(output_dir=target, skip_canvas=False, optimize_level=level, reuse_staging=shared_staging)
            val = validate_bundle(target)
            print(f"  Validate: {val['status']} | errors={len(val['errors'])} | warnings={len(val['warnings'])}")
            rounds.append({
                "round": level,
                "label": label,
                "validation_status": val["status"],
                "errors": val["errors"],
                "warnings": val["warnings"],
                "stats": val["stats"],
                "colliders": sm["colliders"],
                "export_seconds": sm["export_seconds"],
            })
            if level != 3:
                shutil.rmtree(Path(target), ignore_errors=True)

    final_bundle = Path(".local/usd-export/openzgca_usd")
    generate_qa_contact_sheet(final_bundle, base_root / "qa_contact_textures.png")
    generate_qa_plan_alignment(final_bundle, base_root / "qa_plan_alignment.png")

    report = {"rounds": rounds}
    rep_path = base_root / "optimization_report.json"
    rep_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\n==================== OPTIMIZATION COMPARISON ====================")
    print(f"{'Round':<8} {'Status':<6} {'Meshes':>7} {'Verts':>10} {'Tris':>10} {'Degen':>6} {'Colls':>6} {'TexMB':>7} {'TotMB':>7} {'LoadN':>7} {'LoadP':>7}")
    for r in rounds:
        s = r["stats"]
        print(
            f"R{r['round']:<7} {r['validation_status']:<6} {s['visual_meshes']:>7} {s['visual_vertices']:>10} "
            f"{s['visual_triangles']:>10} {s['degenerate_triangles']:>6} {s['collider_count']:>6} "
            f"{s['texture_bytes']/1e6:>7.2f} {s['total_bytes']/1e6:>7.2f} {s['load_none_ms']:>6.0f}m {s['load_payloads_ms']:>6.0f}m"
        )
    print(f"\nSaved report: {rep_path}")


if __name__ == "__main__":
    main()
