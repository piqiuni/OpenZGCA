"""Fast automated unit & contract tests for OpenZGCA OpenUSD pipeline tools."""

from __future__ import annotations

import math
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdPhysics, UsdShade

USD_DIR = Path(__file__).resolve().parent
if str(USD_DIR) not in sys.path:
    sys.path.insert(0, str(USD_DIR))

from glb_reader import GltfMaterialData
import sync_usd_ssh
import usd_colliders
import usd_materials


class TestUsdMaterials(unittest.TestCase):
    def test_constant_metallic_roughness_collapses_to_scalar(self):
        with tempfile.TemporaryDirectory(prefix="oz_usd_test_mat_") as tmp:
            bundle = Path(tmp)
            layer = bundle / "campus.usda"
            store = usd_materials.TextureStore(bundle)
            stage = Usd.Stage.CreateNew(layer.as_posix())
            builder = usd_materials.StageMaterialBuilder(stage, layer, bundle, store, Sdf.Path("/ZGCA/Looks"))

            # Uniform G=180 (~0.706 roughness), uniform B=76 (~0.298 metallic)
            arr = np.full((64, 64, 3), [0, 180, 76], dtype=np.uint8)
            gm = GltfMaterialData(
                index=0,
                name="ConstMR",
                metallic_roughness_image=Image.fromarray(arr, mode="RGB"),
                roughness_factor=1.0,
                metallic_factor=1.0,
            )
            mat = builder.get_gltf_material(gm, hint_prefix="test")
            self.assertEqual(store.summary()["count"], 0)
            self.assertEqual(len(list((bundle / "textures").glob("*"))), 0)

            surf = mat.GetSurfaceOutput()
            src_api, _, _ = surf.GetConnectedSource()
            sh = UsdShade.Shader(src_api.GetPrim())
            self.assertEqual(sh.GetIdAttr().Get(), "UsdPreviewSurface")
            self.assertFalse(sh.GetInput("roughness").HasConnectedSource())
            self.assertFalse(sh.GetInput("metallic").HasConnectedSource())
            self.assertAlmostEqual(sh.GetInput("roughness").Get(), 180.0 / 255.0, places=3)
            self.assertAlmostEqual(sh.GetInput("metallic").Get(), 76.0 / 255.0, places=3)
            # No textures -> STReader omitted
            children = [c.GetName() for c in mat.GetPrim().GetAllChildren()]
            self.assertNotIn("STReader", children)

    def test_varying_mr_and_normal_contract(self):
        with tempfile.TemporaryDirectory(prefix="oz_usd_test_norm_") as tmp:
            bundle = Path(tmp)
            layer = bundle / "payloads" / "sub.usdc"
            layer.parent.mkdir(parents=True, exist_ok=True)
            store = usd_materials.TextureStore(bundle)
            stage = Usd.Stage.CreateNew(layer.as_posix())
            builder = usd_materials.StageMaterialBuilder(stage, layer, bundle, store, Sdf.Path("/ZGCA/Looks"))

            # Roughness varies (0..255), metallic constant (0)
            mr = np.zeros((64, 64, 3), dtype=np.uint8)
            mr[:, :, 1] = np.linspace(0, 255, 64, dtype=np.uint8)[None, :]
            norm = np.full((64, 64, 3), [128, 128, 255], dtype=np.uint8)
            norm[:, 32:, 0] = 160
            diff = np.full((64, 64, 3), [200, 120, 80], dtype=np.uint8)

            gm = GltfMaterialData(
                index=1,
                name="PbrVary",
                base_color_image=Image.fromarray(diff, mode="RGB"),
                normal_image=Image.fromarray(norm, mode="RGB"),
                metallic_roughness_image=Image.fromarray(mr, mode="RGB"),
                roughness_factor=1.0,
                metallic_factor=1.0,
            )
            mat = builder.get_gltf_material(gm, hint_prefix="prop")
            # Only diffuse (jpg) + rough (png) + norm (png) -> 3 files, zero constant metal map
            files = store.summary()["files"]
            self.assertEqual(len(files), 3)
            for f in files:
                self.assertIn(f["format"], ("png", "jpg"))
                self.assertLessEqual(max(f["width"], f["height"]), 2048)

            st_reader = UsdShade.Shader(mat.GetPrim().GetChild("STReader"))
            self.assertEqual(st_reader.GetInput("varname").Get(), "st")

            norm_sh = UsdShade.Shader(mat.GetPrim().GetChild("NormalTex"))
            self.assertEqual(norm_sh.GetInput("sourceColorSpace").Get(), "raw")
            sc = norm_sh.GetInput("scale").Get()
            bi = norm_sh.GetInput("bias").Get()
            self.assertEqual(tuple(round(x, 3) for x in sc), (2.0, 2.0, 2.0, 1.0))
            self.assertEqual(tuple(round(x, 3) for x in bi), (-1.0, -1.0, -1.0, 0.0))
            self.assertTrue(norm_sh.GetInput("file").Get().path.startswith("../textures/"))

            diff_sh = UsdShade.Shader(mat.GetPrim().GetChild("DiffuseTex"))
            self.assertEqual(diff_sh.GetInput("sourceColorSpace").Get(), "sRGB")
            rough_sh = UsdShade.Shader(mat.GetPrim().GetChild("RoughnessTex"))
            self.assertEqual(rough_sh.GetInput("sourceColorSpace").Get(), "raw")

            # Only outputs:surface connected
            for out in mat.GetOutputs():
                if out.GetBaseName() != "surface":
                    self.assertFalse(out.HasConnectedSource())

            # Metallic collapsed to 0.0 scalar
            surf = UsdShade.Shader(mat.GetSurfaceOutput().GetConnectedSource()[0].GetPrim())
            self.assertFalse(surf.GetInput("metallic").HasConnectedSource())
            self.assertAlmostEqual(surf.GetInput("metallic").Get(), 0.0, places=4)


class TestUsdColliders(unittest.TestCase):
    def test_obb_containment_pruning_and_collinear_merge(self):
        ang = math.radians(30.0)
        ca, sa = math.cos(ang), math.sin(ang)
        big = {"x": 0.0, "z": 0.0, "c": ca, "s": sa, "w": 10.0, "d": 5.0, "base": 0.0, "top": 12.0}
        # Small box strictly inside rotated big box
        inner = {"x": 2.0 * ca, "z": 2.0 * sa, "c": ca, "s": sa, "w": 1.0, "d": 1.0, "base": 0.0, "top": 4.0}
        kept, dropped = usd_colliders._dedup_and_prune_obstacles([big, inner], optimize_level=3)
        self.assertEqual(len(kept), 1)
        self.assertEqual(dropped, 1)

        # Two collinear touching boxes along X merge into one
        b1 = {"x": 0.0, "z": 0.0, "c": 1.0, "s": 0.0, "w": 2.0, "d": 1.0, "base": 0.0, "top": 3.0}
        b2 = {"x": 4.0, "z": 0.0, "c": 1.0, "s": 0.0, "w": 2.0, "d": 1.0, "base": 0.0, "top": 3.0}
        merged, removed = usd_colliders._merge_collinear_boxes([b1, b2], is_path=False)
        self.assertEqual(len(merged), 1)
        self.assertEqual(removed, 1)
        self.assertAlmostEqual(merged[0]["w"], 4.0, places=3)
        self.assertAlmostEqual(merged[0]["x"], 2.0, places=3)

    def test_ground_slab_top_zero_and_collider_tags(self):
        with tempfile.TemporaryDirectory(prefix="oz_usd_test_col_") as tmp:
            stage_path = Path(tmp) / "col.usda"
            stage = Usd.Stage.CreateNew(stage_path.as_posix())
            UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.z)
            UsdGeom.SetStageMetersPerUnit(stage, 1.0)
            root = UsdGeom.Xform.Define(stage, Sdf.Path("/ZGCA"))
            stage.SetDefaultPrim(root.GetPrim())

            meta = {
                "worldBoundary": [[-50, -50], [50, -50], [50, 50], [-50, 50]],
                "voids": {
                    "basement": {"polygon": [[-10, -10], [10, -10], [10, 10], [-10, 10]], "floorY": -5.24},
                    "northVoid": {"polygon": [[20, -10], [30, -10], [30, 0], [20, 0]], "floorY": -4.65},
                    "dVoids": [],
                    "joyVoid": {"polygon": [[40, -10], [45, -10], [45, -5], [40, -5]], "floorY": -5.28},
                },
                "outdoorPaths": [],
                "c2Paths": [],
                "outdoorObstacles": [],
                "c2Obstacles": [],
            }
            stats = usd_colliders.build_colliders(stage, Sdf.Path("/ZGCA"), meta, None, None, optimize_level=3)
            self.assertAlmostEqual(stats["ground_top_z"], 0.0, places=4)
            g_prim = stage.GetPrimAtPath("/ZGCA/Colliders/Ground/Campus_Walkable_Ground")
            self.assertTrue(g_prim.IsValid())
            self.assertEqual(UsdGeom.Imageable(g_prim).GetPurposeAttr().Get(), UsdGeom.Tokens.guide)
            self.assertEqual(UsdGeom.Imageable(g_prim).GetVisibilityAttr().Get(), UsdGeom.Tokens.invisible)
            self.assertTrue(g_prim.HasAPI(UsdPhysics.CollisionAPI))
            pts = UsdGeom.Mesh(g_prim).GetPointsAttr().Get()
            self.assertAlmostEqual(max(p[2] for p in pts), 0.0, places=4)


class TestSyncUsdSsh(unittest.TestCase):
    def test_three_way_conflict_and_protected_override(self):
        base = {
            "campus.usda": "b1",
            "layers/sim_overrides.usda": "s0",
            "payloads/a.usdc": "a0",
            "payloads/b.usdc": "b0",
        }
        local = {
            "campus.usda": "l1",  # modified both sides -> conflict
            "layers/sim_overrides.usda": "s_local",  # protected on push
            "payloads/a.usdc": "a1",  # local only change -> transfer
            "payloads/b.usdc": "b0",  # remote only change -> skip on push
        }
        remote = {
            "campus.usda": "r1",
            "layers/sim_overrides.usda": "s_remote",
            "payloads/a.usdc": "a0",
            "payloads/b.usdc": "b1",
        }
        to_push, skipped, conflicts = sync_usd_ssh._plan_sync(local, remote, base, "push")
        self.assertEqual(to_push, ["payloads/a.usdc"])
        self.assertEqual(skipped, ["layers/sim_overrides.usda"])
        self.assertEqual(conflicts, ["campus.usda"])

        local_pull = {**local, "layers/sim_overrides.usda": "s0"}
        to_pull, skipped_p, conflicts_p = sync_usd_ssh._plan_sync(local_pull, remote, base, "pull")
        self.assertEqual(sorted(to_pull), ["layers/sim_overrides.usda", "payloads/b.usdc"])
        self.assertEqual(skipped_p, [])
        self.assertEqual(conflicts_p, ["campus.usda"])

        # Both sides modified sim_overrides -> reported as conflict on pull
        to_pull2, _, conflicts_p2 = sync_usd_ssh._plan_sync(local, remote, base, "pull")
        self.assertEqual(to_pull2, ["payloads/b.usdc"])
        self.assertEqual(sorted(conflicts_p2), ["campus.usda", "layers/sim_overrides.usda"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
