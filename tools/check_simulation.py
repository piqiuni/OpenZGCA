"""Check the shipped offline kits with OpenUSD. Optional Blender runs in a fresh background process."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

from pxr import Gf, Usd, UsdGeom, UsdPhysics, UsdSemantics, UsdShade


def verify(output, name):
    stage = Usd.Stage.Open(str(output / 'scene.usda'))
    assert stage.GetDefaultPrim().GetPath() == '/World'
    assert UsdGeom.GetStageUpAxis(stage) == 'Z' and UsdGeom.GetStageMetersPerUnit(stage) == 1
    assert UsdPhysics.GetStageKilogramsPerUnit(stage) == 1
    parts = json.loads((output / 'physics.json').read_bytes())['parts']
    labels = json.loads((output / 'semantics.json').read_bytes())
    assert len(parts) == len(labels) > 0
    objects = UsdPhysics.UsdPhysicsLoadStageFromPrimRange(stage, ['/World'])
    for paths, descriptions in objects.values():
        assert all(desc.isValid for desc in descriptions), paths
    assert len(objects[UsdPhysics.ObjectType.MeshShape][0]) == sum(x['body'] != 'visual' for x in parts)
    for part, item in zip(parts, labels, strict=True):
        assert part['path'] == item['path']
        prim = stage.GetPrimAtPath(part['path'])
        assert list(UsdSemantics.LabelsAPI(prim, 'class').GetLabelsAttr().Get()) == [item['label']]
        assert prim.HasAPI(UsdPhysics.RigidBodyAPI) == (part['body'] == 'dynamic')
        if part['body'] == 'dynamic':
            assert UsdPhysics.MassAPI(prim).GetMassAttr().Get() == part['mass']
        assert prim.GetChildren()
        for child in prim.GetChildren():
            mesh = UsdGeom.Mesh(child)
            points = mesh.GetPointsAttr().Get()
            indices = mesh.GetFaceVertexIndicesAttr().Get()
            counts = mesh.GetFaceVertexCountsAttr().Get()
            assert points and len(indices) == 3*len(counts) and max(indices) < len(points)
            assert len(mesh.GetNormalsAttr().Get()) == len(points)
            assert child.HasAPI(UsdPhysics.CollisionAPI) == (part['body'] != 'visual')
            if part['body'] != 'visual':
                expected = 'none' if part['body'] == 'static' else 'convexHull'
                assert UsdPhysics.MeshCollisionAPI(child).GetApproximationAttr().Get() == expected
            material = UsdShade.MaterialBindingAPI(child).ComputeBoundMaterial()[0]
            assert material.ComputeSurfaceSource()[0].GetIdAttr().Get() == 'UsdPreviewSurface'
            if 'friction' in part:
                contact = UsdShade.MaterialBindingAPI(child).ComputeBoundMaterial('physics')[0]
                profile = UsdPhysics.MaterialAPI(contact.GetPrim())
                assert abs(profile.GetStaticFrictionAttr().Get() - part['friction']['static']) < 1e-5
                assert abs(profile.GetDynamicFrictionAttr().Get() - part['friction']['dynamic']) < 1e-5
    bounds = UsdGeom.BBoxCache(Usd.TimeCode.Default(), ['default']).ComputeWorldBound(
        stage.GetDefaultPrim()).ComputeAlignedRange()
    if name == 'c3-dorm-v1':
        assert Gf.IsClose(bounds.GetSize(), Gf.Vec3d(7.68, 3.06, 2.82), 1e-5), bounds
        assert {p['body'] for p in parts} == {'static', 'dynamic', 'visual'}
        assert any(x['label'] == 'wall' for x in labels)
        assert len(objects[UsdPhysics.ObjectType.RigidBody][0]) == 2
        assert len(objects[UsdPhysics.ObjectType.RevoluteJoint][0]) == 1
        joint, = [UsdPhysics.RevoluteJoint(p) for p in stage.Traverse() if p.IsA(UsdPhysics.RevoluteJoint)]
        assert joint.GetAxisAttr().Get() == 'Z' and joint.GetLowerLimitAttr().Get() == -90
        assert joint.GetUpperLimitAttr().Get() == 0
        pivot = joint.GetLocalPos0Attr().Get()
        assert Gf.IsClose(pivot, Gf.Vec3f(-3.78, -1.2, 0.02), 1e-5)
        target, = joint.GetBody1Rel().GetTargets()
        assert stage.GetPrimAtPath(target).HasAPI(UsdPhysics.RigidBodyAPI)
    if name == 'desk-row3':
        assert len([x for x in labels if x['label'] == 'monitor']) == 9
    print(name, len(parts), 'parts', bounds, flush=True)
    return len(parts)


def run(dist, blender):
    with tempfile.TemporaryDirectory(prefix='sculta-validation-') as tmp:
        for name in ('sculta-v1', 'c3-dorm-v1', 'desk-single', 'desk-row3', 'asset-v1'):
            folder = Path(tmp) / name
            kit = dist / 'templates' / (name + '.zip')
            if not name.startswith('desk-'):
                guide = kit.with_suffix('.txt').read_text(encoding='utf8')
                assert hashlib.sha256(kit.read_bytes()).hexdigest() in guide and kit.name in guide
            with ZipFile(kit) as archive:
                assert not any(p.endswith(('.blend', '.py')) for p in archive.namelist())
                archive.extractall(folder)
            subprocess.run(['node', 'contribute.mjs', 'prepare'], cwd=folder, check=True, timeout=45)
            n = verify(folder / 'output', name)
            if blender:
                subprocess.run([blender, '--background', '--factory-startup', '--disable-autoexec',
                                '--python-exit-code', '1', '--python-expr', f'''
import bpy
bpy.ops.wm.read_factory_settings(use_empty=True)
assert bpy.ops.import_scene.gltf(filepath="output/model.glb") == {{"FINISHED"}}
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
assert len(meshes) == {n} and all(o.data.polygons and o.data.materials for o in meshes)
if "{name}" == "c3-dorm-v1":
    floor = bpy.data.objects["floor"]
    assert abs(floor.dimensions.x - 7.68) < 0.0001 and abs(floor.dimensions.z - 0.08) < 0.0001
    assert floor.data.uv_layers and floor.parent.name == "shell"
print("Blender GLB OK", len(meshes))
'''], cwd=folder, check=True, timeout=90)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--dist', type=Path, default=Path('dist'))
    parser.add_argument('--blender')
    args = parser.parse_args()
    run(args.dist, args.blender)
