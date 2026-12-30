"""Low-poly physics collider generator for OpenZGCA OpenUSD exports.

Every collider lives strictly under /ZGCA/Colliders/ with:
- purpose = "guide"
- visibility = "invisible"
- UsdPhysics.CollisionAPI applied
No visual mesh under /ZGCA/Visual ever receives CollisionAPI.
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence, Tuple

import manifold3d as md
import numpy as np
from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, Vt

from glb_reader import GltfAsset


def _tag_collider(prim: Usd.Prim, geom: UsdGeom.Imageable):
    geom.CreatePurposeAttr(UsdGeom.Tokens.guide)
    geom.CreateVisibilityAttr(UsdGeom.Tokens.invisible)
    UsdPhysics.CollisionAPI.Apply(prim)


def _polygon_to_ccw_usd(poly_xz: Sequence[Sequence[float]]) -> List[List[float]]:
    """Convert Three.js [x, z] polygon to USD [x, -z] CCW 2D loop."""
    pts = [[float(p[0]), -float(p[1])] for p in poly_xz]
    if len(pts) < 3:
        return pts
    area2 = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        area2 += x1 * y2 - x2 * y1
    if area2 < 0:
        pts.reverse()
    return pts


def _make_prism_from_cross_section(
    cs: md.CrossSection,
    z_top: float,
    thickness: float,
) -> Optional[Tuple[np.ndarray, np.ndarray]]:
    """Extrude a 2D manifold3d CrossSection downward from z_top by thickness."""
    if cs.is_empty():
        return None
    solid = cs.extrude(thickness).translate([0.0, 0.0, z_top - thickness])
    mesh = solid.to_mesh()
    verts = np.asarray(mesh.vert_properties[:, :3], dtype=np.float32)
    faces = np.asarray(mesh.tri_verts, dtype=np.int32)
    if len(verts) == 0 or len(faces) == 0:
        return None
    # Guard exact top elevation against float rounding.
    max_z = float(verts[:, 2].max())
    if abs(max_z - z_top) > 1e-6:
        verts[:, 2] += (z_top - max_z)
    # Remove strictly degenerate triangles.
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    areas = 0.5 * np.linalg.norm(np.cross(v1 - v0, v2 - v0), axis=1)
    keep = areas > 1e-8
    faces = faces[keep]
    if len(faces) == 0:
        return None
    return verts, faces


def _define_collider_mesh(
    stage: Usd.Stage,
    path: Sdf.Path,
    verts: np.ndarray,
    faces: np.ndarray,
) -> UsdGeom.Mesh:
    mesh = UsdGeom.Mesh.Define(stage, path)
    mesh.CreateSubdivisionSchemeAttr(UsdGeom.Tokens.none)
    mesh.CreateOrientationAttr(UsdGeom.Tokens.rightHanded)
    mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(verts.astype(np.float32)))
    mesh.CreateFaceVertexCountsAttr(Vt.IntArray([3] * len(faces)))
    mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(faces.reshape(-1).astype(np.int32)))
    lo = verts.min(axis=0).tolist()
    hi = verts.max(axis=0).tolist()
    mesh.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(*lo), Gf.Vec3f(*hi)]))
    _tag_collider(mesh.GetPrim(), mesh)
    return mesh


def _define_collider_cube(
    stage: Usd.Stage,
    path: Sdf.Path,
    center: Tuple[float, float, float],
    size: Tuple[float, float, float],
    rot_z_deg: float = 0.0,
    rot_y_deg: float = 0.0,
    top_tangent_offset: float = 0.0,
) -> UsdGeom.Cube:
    cube = UsdGeom.Cube.Define(stage, path)
    cube.CreateSizeAttr(1.0)
    cube.CreateExtentAttr(Vt.Vec3fArray([Gf.Vec3f(-0.5, -0.5, -0.5), Gf.Vec3f(0.5, 0.5, 0.5)]))
    xf = UsdGeom.Xformable(cube.GetPrim())
    xf.AddTranslateOp().Set(Gf.Vec3d(*center))
    if abs(rot_z_deg) > 1e-4:
        xf.AddRotateZOp().Set(float(rot_z_deg))
    if abs(rot_y_deg) > 1e-4:
        xf.AddRotateYOp().Set(float(rot_y_deg))
    if abs(top_tangent_offset) > 1e-6:
        xf.AddTranslateOp(opSuffix="topOffset").Set(Gf.Vec3d(0.0, 0.0, top_tangent_offset))
    xf.AddScaleOp().Set(Gf.Vec3f(*size))
    _tag_collider(cube.GetPrim(), cube)
    return cube


def _obb_corners_xz(o: dict) -> List[Tuple[float, float]]:
    ox, oz = float(o["x"]), float(o["z"])
    c, s = float(o.get("c", 1.0)), float(o.get("s", 0.0))
    w, d = float(o["w"]), float(o["d"])
    return [
        (ox + c * sx * w - s * sz * d, oz + s * sx * w + c * sz * d)
        for sx, sz in ((-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0))
    ]


def _merge_collinear_boxes(boxes: List[dict], *, is_path: bool = False) -> Tuple[List[dict], int]:
    """Merge collinear adjacent/overlapping boxes sharing orientation, elevation, and cross-width."""
    if not boxes:
        return [], 0
    buckets: Dict[tuple, List[dict]] = {}
    passthrough: List[dict] = []

    for b in boxes:
        if b.get("polygon"):
            passthrough.append(b)
            continue
        if is_path and abs(float(b.get("end", 0.0)) - float(b.get("y", 0.0))) > 1e-3:
            passthrough.append(b)
            continue
        c, s = float(b.get("c", 1.0)), float(b.get("s", 0.0))
        ang = math.atan2(s, c)
        # Canonicalize into [0, pi) so antiparallel edges share the same axis.
        if ang < 0:
            ang += math.pi
        if ang >= math.pi - 1e-4:
            ang = 0.0
        ang_deg_bin = int(round(math.degrees(ang))) % 180
        base_z = float(b["y"] if is_path else b["base"])
        top_z = float(b["y"] if is_path else b["top"])
        w, d = float(b["w"]), float(b["d"])
        # Rotate 90° so the long axis aligns canonically; keep both axes mergeable by running two passes.
        key = (ang_deg_bin, round(base_z / 0.02), round(top_z / 0.02))
        buckets.setdefault(key, []).append(dict(b))

    merged_all: List[dict] = []
    removed = 0
    for key, group in buckets.items():
        if len(group) == 1:
            merged_all.append(group[0])
            continue
        ang_rad = math.radians(key[0])
        ca, sa = math.cos(ang_rad), math.sin(ang_rad)
        # Two merge passes: first along local U (matching V & d), then along local V (matching U & w).
        cur = group
        for axis in (0, 1):
            sub_buckets: Dict[tuple, List[tuple]] = {}
            for o in cur:
                oc, os_ = float(o.get("c", 1.0)), float(o.get("s", 0.0))
                # Determine whether box local X matches ca,sa or is rotated 90 deg
                dot = oc * ca + os_ * sa
                if abs(dot) >= 0.99:
                    hw, hd = float(o["w"]), float(o["d"])
                elif abs(dot) <= 0.02:
                    hw, hd = float(o["d"]), float(o["w"])
                else:
                    merged_all.append(o)
                    continue
                ox, oz = float(o["x"]), float(o["z"])
                u = ox * ca + oz * sa
                v = -ox * sa + oz * ca
                if axis == 0:
                    skey = (round(v / 0.02), round(hd / 0.02))
                    sub_buckets.setdefault(skey, []).append((u - hw, u + hw, v, hd, o))
                else:
                    skey = (round(u / 0.02), round(hw / 0.02))
                    sub_buckets.setdefault(skey, []).append((v - hd, v + hd, u, hw, o))
            next_cur = []
            for skey, intervals in sub_buckets.items():
                intervals.sort(key=lambda x: x[0])
                a0, a1, fixed_pos, fixed_half, ref_o = intervals[0]
                for lo, hi, fpos, fhalf, cur_o in intervals[1:]:
                    if lo <= a1 + 0.05:
                        a1 = max(a1, hi)
                        removed += 1
                    else:
                        mid_a = 0.5 * (a0 + a1)
                        half_a = 0.5 * (a1 - a0)
                        if axis == 0:
                            u_m, v_m, hw_m, hd_m = mid_a, fixed_pos, half_a, fixed_half
                        else:
                            u_m, v_m, hw_m, hd_m = fixed_pos, mid_a, fixed_half, half_a
                        nx = u_m * ca - v_m * sa
                        nz = u_m * sa + v_m * ca
                        out_o = {**ref_o, "x": nx, "z": nz, "c": ca, "s": sa, "w": hw_m, "d": hd_m}
                        next_cur.append(out_o)
                        a0, a1, fixed_pos, fixed_half, ref_o = lo, hi, fpos, fhalf, cur_o
                mid_a = 0.5 * (a0 + a1)
                half_a = 0.5 * (a1 - a0)
                if axis == 0:
                    u_m, v_m, hw_m, hd_m = mid_a, fixed_pos, half_a, fixed_half
                else:
                    u_m, v_m, hw_m, hd_m = fixed_pos, mid_a, fixed_half, half_a
                nx = u_m * ca - v_m * sa
                nz = u_m * sa + v_m * ca
                next_cur.append({**ref_o, "x": nx, "z": nz, "c": ca, "s": sa, "w": hw_m, "d": hd_m})
            cur = next_cur
        merged_all.extend(cur)

    return merged_all + passthrough, removed


def _dedup_and_prune_obstacles(obstacles: List[dict], optimize_level: int) -> Tuple[List[dict], int]:
    """Filter degenerate/duplicate obstacles and (at level>=3) drop OBB-contained smaller boxes & merge collinear segments."""
    cleaned = []
    dropped = 0
    seen_keys = set()
    for o in obstacles:
        top = float(o.get("top", 0.0))
        base = float(o.get("base", 0.0))
        h = top - base
        if h < 0.05:
            dropped += 1
            continue
        if o.get("polygon"):
            poly = o["polygon"]
            if len(poly) < 3:
                dropped += 1
                continue
            key = ("poly", len(poly), round(float(o["x"]), 2), round(float(o["z"]), 2), round(base, 2), round(top, 2))
            if optimize_level >= 3 and key in seen_keys:
                dropped += 1
                continue
            seen_keys.add(key)
            cleaned.append(o)
            continue

        w = float(o.get("w", 0.0)) * 2.0
        d = float(o.get("d", 0.0)) * 2.0
        if w < 0.02 or d < 0.02:
            dropped += 1
            continue
        if optimize_level >= 3:
            key = (
                "box",
                round(float(o["x"]), 2), round(float(o["z"]), 2),
                round(w, 2), round(d, 2),
                round(base, 2), round(top, 2),
                round(float(o.get("c", 1.0)), 3), round(float(o.get("s", 0.0)), 3),
            )
            if key in seen_keys:
                dropped += 1
                continue
            seen_keys.add(key)
        cleaned.append(o)

    if optimize_level >= 3:
        # Remove smaller obstacles whose 4 XZ corners are strictly contained inside a larger rotated OBB building.
        big_boxes = []
        for idx, o in enumerate(cleaned):
            if o.get("polygon"):
                continue
            w = float(o["w"])
            d = float(o["d"])
            if w * d >= 6.0 and (float(o["top"]) - float(o["base"])) >= 1.0:
                c, s = float(o.get("c", 1.0)), float(o.get("s", 0.0))
                rad = math.hypot(w, d)
                big_boxes.append((idx, float(o["x"]), float(o["z"]), c, s, w, d, rad, float(o["base"]), float(o["top"])))

        kept = []
        for idx, o in enumerate(cleaned):
            if o.get("polygon"):
                kept.append(o)
                continue
            ox, oz, ow, od = float(o["x"]), float(o["z"]), float(o["w"]), float(o["d"])
            ob, ot = float(o["base"]), float(o["top"])
            oarea = ow * od
            corners = _obb_corners_xz(o)
            contained = False
            for bidx, bx, bz, bc, bs, bw, bd, brad, bb, bt in big_boxes:
                if bidx == idx or oarea >= bw * bd * 0.9:
                    continue
                if abs(ox - bx) > brad + 0.5 or abs(oz - bz) > brad + 0.5:
                    continue
                if ob < bb - 0.02 or ot > bt + 0.02:
                    continue
                inside_all = True
                for px, pz in corners:
                    dx, dz = px - bx, pz - bz
                    u = dx * bc + dz * bs
                    v = -dx * bs + dz * bc
                    if abs(u) > bw + 0.02 or abs(v) > bd + 0.02:
                        inside_all = False
                        break
                if inside_all:
                    contained = True
                    break
            if contained:
                dropped += 1
            else:
                kept.append(o)

        merged, merge_dropped = _merge_collinear_boxes(kept, is_path=False)
        dropped += merge_dropped
        cleaned = merged

    return cleaned, dropped


def _merge_coplanar_paths(paths: List[dict], optimize_level: int) -> Tuple[List[dict], int]:
    """Drop zero-size / duplicate ramps and (at level>=3) merge collinear adjacent flat path tiles."""
    dropped = 0
    valid = []
    seen = set()
    for p in paths:
        w = float(p.get("w", 0.0)) * 2.0
        d = float(p.get("d", 0.0)) * 2.0
        if w < 0.05 or d < 0.05:
            dropped += 1
            continue
        if optimize_level >= 3:
            key = (
                round(float(p["x"]), 2), round(float(p["z"]), 2),
                round(w, 2), round(d, 2),
                round(float(p["y"]), 3), round(float(p["end"]), 3),
                round(float(p.get("c", 1.0)), 3), round(float(p.get("s", 0.0)), 3),
            )
            if key in seen:
                dropped += 1
                continue
            seen.add(key)
        valid.append(p)
    if optimize_level >= 3:
        valid, merge_dropped = _merge_collinear_boxes(valid, is_path=True)
        dropped += merge_dropped
    return valid, dropped


def build_colliders(
    stage: Usd.Stage,
    root_path: Sdf.Path,
    meta: dict,
    c8_asset: Optional[GltfAsset],
    c8_pose: Optional[dict],
    optimize_level: int = 3,
) -> dict:
    """Populate /ZGCA/Colliders with ground slabs (exact courtyard holes), ramps, buildings, and C8-4F proxies."""
    col_root = root_path.AppendChild("Colliders")
    stage.DefinePrim(col_root, "Scope")

    stats = {
        "ground_meshes": 0,
        "ground_top_z": 0.0,
        "paths_count": 0,
        "paths_dropped": 0,
        "outdoor_obstacles_raw": len(meta["outdoorObstacles"]),
        "outdoor_obstacles_kept": 0,
        "outdoor_obstacles_dropped": 0,
        "c2_obstacles_raw": len(meta["c2Obstacles"]),
        "c2_obstacles_kept": 0,
        "c2_obstacles_dropped": 0,
        "c8_colliders": 0,
    }

    # --- 1. Ground slab at EXACT z = 0.0 with sunken courtyard cutouts ---
    ground_scope = col_root.AppendChild("Ground")
    stage.DefinePrim(ground_scope, "Scope")

    voids = meta["voids"]
    campus_rect = _polygon_to_ccw_usd([
        [35.0 - 198.0, -52.0 - 113.0],
        [35.0 + 198.0, -52.0 - 113.0],
        [35.0 + 198.0, -52.0 + 113.0],
        [35.0 - 198.0, -52.0 + 113.0],
    ])
    campus_cs = md.CrossSection([campus_rect])

    world_boundary = _polygon_to_ccw_usd(meta["worldBoundary"])
    world_cs = md.CrossSection([world_boundary])

    hole_entries = []
    hole_entries.append(("Sunken_C5_Basement", voids["basement"]["polygon"], float(voids["basement"]["floorY"])))
    hole_entries.append(("Sunken_North_Court", voids["northVoid"]["polygon"], float(voids["northVoid"]["floorY"])))
    for i, dv in enumerate(voids["dVoids"]):
        hole_entries.append((f"Sunken_D_{i}", dv["polygon"], float(dv["floorY"])))
    hole_entries.append(("Sunken_Joy_Court", voids["joyVoid"]["polygon"], float(voids["joyVoid"]["floorY"])))

    for _, poly, _ in hole_entries:
        hole_cs = md.CrossSection([_polygon_to_ccw_usd(poly)])
        campus_cs = campus_cs - hole_cs
        world_cs = world_cs - hole_cs

    # Main walkable campus slab: top STRICTLY at z = 0.0, thickness 1.0 m.
    main_ground = _make_prism_from_cross_section(campus_cs, z_top=0.0, thickness=1.0)
    if main_ground is not None:
        v, f = main_ground
        _define_collider_mesh(stage, ground_scope.AppendChild("Campus_Walkable_Ground"), v, f)
        stats["ground_meshes"] += 1
        stats["ground_top_z"] = float(v[:, 2].max())

    # Outer region apron (surrounding campus outside campus_rect, flush at z = -0.078 m).
    outer_cs = world_cs - md.CrossSection([campus_rect])
    outer_ground = _make_prism_from_cross_section(outer_cs, z_top=-0.078, thickness=1.0)
    if outer_ground is not None:
        v, f = outer_ground
        _define_collider_mesh(stage, ground_scope.AppendChild("Region_Outer_Ground"), v, f)
        stats["ground_meshes"] += 1

    # Sunken courtyard floor slabs (each exact negative elevation, 1.0 m thick).
    for name, poly, z_floor in hole_entries:
        cs = md.CrossSection([_polygon_to_ccw_usd(poly)])
        res = _make_prism_from_cross_section(cs, z_top=z_floor, thickness=1.0)
        if res is not None:
            v, f = res
            _define_collider_mesh(stage, ground_scope.AppendChild(name), v, f)
            stats["ground_meshes"] += 1

    # --- 2. Paths & ramps (outdoor + C2) ---
    paths_scope = col_root.AppendChild("Paths_Ramps")
    stage.DefinePrim(paths_scope, "Scope")
    all_paths, dropped_p = _merge_coplanar_paths(
        list(meta["outdoorPaths"]) + list(meta["c2Paths"]), optimize_level
    )
    stats["paths_dropped"] = dropped_p
    thickness = 0.25
    for idx, p in enumerate(all_paths):
        w = float(p["w"]) * 2.0
        d = float(p["d"]) * 2.0
        y0 = float(p["y"])
        y1 = float(p["end"])
        dy = y1 - y0
        slope_len = math.hypot(w, dy)
        c, s = float(p.get("c", 1.0)), float(p.get("s", 0.0))
        rot_z = -math.degrees(math.atan2(s, c))
        rot_y = -math.degrees(math.atan2(dy, w)) if abs(dy) > 1e-4 else 0.0
        cx, cy, cz = float(p["x"]), -float(p["z"]), 0.5 * (y0 + y1)
        _define_collider_cube(
            stage,
            paths_scope.AppendChild(f"Path_{idx:04d}"),
            center=(cx, cy, cz),
            size=(slope_len, d, thickness),
            rot_z_deg=rot_z,
            rot_y_deg=rot_y,
            top_tangent_offset=-0.5 * thickness,
        )
        stats["paths_count"] += 1

    # --- 3. Outdoor obstacles (buildings vs low walls/props) ---
    bld_scope = col_root.AppendChild("Outdoor_Buildings")
    obs_scope = col_root.AppendChild("Outdoor_Obstacles")
    stage.DefinePrim(bld_scope, "Scope")
    stage.DefinePrim(obs_scope, "Scope")
    outdoor_obs, dropped_out = _dedup_and_prune_obstacles(meta["outdoorObstacles"], optimize_level)
    stats["outdoor_obstacles_kept"] = len(outdoor_obs)
    stats["outdoor_obstacles_dropped"] = dropped_out

    for idx, o in enumerate(outdoor_obs):
        base = float(o.get("base", 0.0))
        top = float(o.get("top", 0.0))
        h = top - base
        if o.get("polygon"):
            cs = md.CrossSection([_polygon_to_ccw_usd(o["polygon"])])
            res = _make_prism_from_cross_section(cs, z_top=top, thickness=h)
            if res is not None:
                v, f = res
                scope = bld_scope if (h >= 3.0 and (v[:, 0].max() - v[:, 0].min()) > 3.0) else obs_scope
                _define_collider_mesh(stage, scope.AppendChild(f"Poly_{idx:04d}"), v, f)
            continue
        w = float(o["w"]) * 2.0
        d = float(o["d"]) * 2.0
        c, s = float(o.get("c", 1.0)), float(o.get("s", 0.0))
        rot_z = -math.degrees(math.atan2(s, c))
        scope = bld_scope if (h >= 3.0 and max(w, d) >= 3.0) else obs_scope
        _define_collider_cube(
            stage,
            scope.AppendChild(f"Box_{idx:04d}"),
            center=(float(o["x"]), -float(o["z"]), 0.5 * (base + top)),
            size=(w, d, h),
            rot_z_deg=rot_z,
        )

    # --- 4. C2 procedural interior obstacles ---
    c2_scope = col_root.AppendChild("Indoor_C2")
    stage.DefinePrim(c2_scope, "Scope")
    c2_obs, dropped_c2 = _dedup_and_prune_obstacles(meta["c2Obstacles"], optimize_level)
    stats["c2_obstacles_kept"] = len(c2_obs)
    stats["c2_obstacles_dropped"] = dropped_c2
    for idx, o in enumerate(c2_obs):
        base = float(o.get("base", 0.0))
        top = float(o.get("top", 0.0))
        h = top - base
        if o.get("polygon"):
            cs = md.CrossSection([_polygon_to_ccw_usd(o["polygon"])])
            res = _make_prism_from_cross_section(cs, z_top=top, thickness=h)
            if res is not None:
                _define_collider_mesh(stage, c2_scope.AppendChild(f"Poly_{idx:04d}"), res[0], res[1])
            continue
        w = float(o["w"]) * 2.0
        d = float(o["d"]) * 2.0
        c, s = float(o.get("c", 1.0)), float(o.get("s", 0.0))
        rot_z = -math.degrees(math.atan2(s, c))
        _define_collider_cube(
            stage,
            c2_scope.AppendChild(f"Box_{idx:04d}"),
            center=(float(o["x"]), -float(o["z"]), 0.5 * (base + top)),
            size=(w, d, h),
            rot_z_deg=rot_z,
        )

    # --- 5. C8-4F structural colliders (compact OBB/AABB cubes mounted at C8-4F campus pose) ---
    if c8_asset is not None and c8_pose is not None:
        c8_scope = col_root.AppendChild("Indoor_C8_4F")
        xf_root = UsdGeom.Xform.Define(stage, c8_scope)
        pt = c8_pose["point"]
        elev = float(c8_pose["elevation"])
        yaw = float(c8_pose["yaw"])
        xf_root.AddTranslateOp().Set(Gf.Vec3d(float(pt[0]), -float(pt[1]), elev))
        xf_root.AddRotateZOp().Set(yaw)

        struct_tokens = (
            "floorslab", "wall", "partition", "door", "plinth", "desktop",
            "cabinet", "counter", "displaywall", "return", "paving", "carpet",
            "column", "pillar", "window", "mullion", "bench", "table", "meeting",
            "lift", "elevator", "sofa", "shelf", "rack", "stair",
        )
        max_boxes = 160 if optimize_level >= 3 else 400
        candidates = []
        for p in c8_asset.primitives:
            lname = f"{p.node_name} {p.mesh_name}".lower()
            if not any(tok in lname for tok in struct_tokens):
                continue
            lo = p.positions.min(axis=0)
            hi = p.positions.max(axis=0)
            ext = hi - lo
            vol = float(ext[0] * ext[1] * ext[2])
            if ext.max() < 0.2 or (ext[0] < 0.01 and ext[1] < 0.01) or ext[2] < 0.01:
                continue
            candidates.append((vol, lo, hi, ext))
        candidates.sort(key=lambda x: -x[0])

        kept_c8 = []
        for vol, lo, hi, ext in candidates:
            if len(kept_c8) >= max_boxes:
                break
            # Enforce minimum slab thickness so PhysX doesn't tunnel through 0-thickness carpets/floors.
            adj_lo = lo.copy()
            adj_hi = hi.copy()
            for ax in range(3):
                if adj_hi[ax] - adj_lo[ax] < 0.04:
                    mid = 0.5 * (adj_lo[ax] + adj_hi[ax])
                    adj_lo[ax] = mid - 0.02
                    adj_hi[ax] = mid + 0.02
            if optimize_level >= 3:
                dup = False
                for klo, khi in kept_c8:
                    if np.all(np.abs(adj_lo - klo) < 0.08) and np.all(np.abs(adj_hi - khi) < 0.08):
                        dup = True
                        break
                if dup:
                    continue
            kept_c8.append((adj_lo, adj_hi))

        for idx, (lo, hi) in enumerate(kept_c8):
            center = 0.5 * (lo + hi)
            size = np.maximum(hi - lo, 0.04)
            _define_collider_cube(
                stage,
                c8_scope.AppendChild(f"Struct_{idx:03d}"),
                center=(float(center[0]), float(center[1]), float(center[2])),
                size=(float(size[0]), float(size[1]), float(size[2])),
            )
            stats["c8_colliders"] += 1

    return stats
