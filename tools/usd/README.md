# OpenZGCA OpenUSD Export & Bidirectional SSH Sync

All commands must be run from the `OpenZGCA` repository root directory so `pxr` receives relative POSIX paths safely on Windows Unicode paths.

## 1. Full Export + 4-Round Optimization (Default: Playwright Canvas Baking)

```powershell
python tools/usd/optimize_usd.py
```

Outputs:
- `.local/usd-export/openzgca_usd/` (final Round 3 optimized bundle)
  - `campus.usda` (`upAxis="Z"`, `metersPerUnit=1.0`, `defaultPrim="ZGCA"`, main ground top `z = 0.0`, colliders inline, visuals as Payloads, pure `UsdPreviewSurface`, no `PhysicsScene`/lights/sky/cameras)
  - `catalog_assets.usda` (unmounted indoor & furniture prototypes)
  - `layers/sim_overrides.usda` (empty academic override layer, protected during SSH push)
  - `payloads/exterior/*.usdc`, `payloads/indoor/*.usdc`, `payloads/furniture/*.usdc`
  - `textures/*.png|*.jpg` (zero `.webp`, max edge 2048 px, content-deduplicated)
  - `scene_meta.json` (AABBs, origin definition, elevations, entrances, collider/texture stats)
  - `manifest.json` (SHA-256 inventory for sync verification)
- `.local/usd-export/optimization_report.json`
- `.local/usd-export/qa_contact_textures.png`
- `.local/usd-export/qa_plan_alignment.png`

## 2. Single Export & Fast Debug Mode

```powershell
# Production full bake (Playwright Chrome Canvas baking)
python tools/usd/export_usd.py --output .local/usd-export/openzgca_usd --optimize-level 3

# Fast local debug (skip browser Canvas baking, ~2s)
python tools/usd/export_usd.py --skip-canvas --output .local/usd-export/smoke_skip_canvas
```

## 3. Strict Validation

```powershell
python tools/usd/validate_usd.py .local/usd-export/openzgca_usd
```

Checks `upAxis`, `metersPerUnit`, `defaultPrim`, ground top `z=0.0`, forbidden prims (`PhysicsScene`, lights, cameras), pure `UsdPreviewSurface` shaders, `st` UV primvars, PNG/JPG relative paths under `./textures/`, color spaces (`sRGB` vs `raw`), OpenGL normal `scale=(2,2,2,1)` / `bias=(-1,-1,-1,0)`, collider flags (`purpose="guide"`, `visibility="invisible"`, `UsdPhysics.CollisionAPI`), zero `CollisionAPI` under `/ZGCA/Visual`, zero NaN/Inf/degenerate triangles, and `manifest.json` SHA-256 integrity.

## 4. Bidirectional SSH Sync

```powershell
# Dry-run preview
python tools/usd/sync_usd_ssh.py --source .local/usd-export/openzgca_usd --target user@server:/home/ldl/outputs/openzgca_usd --direction push --dry-run

# Push updates (protects remote layers/sim_overrides.usda)
python tools/usd/sync_usd_ssh.py --source .local/usd-export/openzgca_usd --target user@server:/home/ldl/outputs/openzgca_usd --direction push

# Pull refined USD payloads back from the simulation server
python tools/usd/sync_usd_ssh.py --source .local/usd-export/openzgca_usd --target user@server:/home/ldl/outputs/openzgca_usd --direction pull
```

Privacy boundary: `accounts.json`, `claims.json`, `desks.json`, `desk-designs/`, and unredacted raw video (`capture-01.mp4`) are never included in the USD exchange bundle.
