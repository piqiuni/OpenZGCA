"""Build public Z-up miniatures from trusted exterior surfaces and the C3 reference."""
import hashlib
import io
import json
import subprocess
from pathlib import Path

import manifold3d as md
import numpy as np
import trimesh as tm

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/print"
CS = md.CrossSection
M = md.Manifold


def union(parts):
    return M.batch_boolean(parts, md.OpType.Add)


def dorm():
    data = (ROOT / ".local/c3-proof/model.glb").read_bytes()
    if hashlib.sha256(data).hexdigest() != "b11bf9a1638a69f5c67e6f1470c07fb741112a6580449f19b5b3afb2cc09efcc":
        raise ValueError("Expected the reviewed C3 template export")
    scene = tm.load_scene(io.BytesIO(data), file_type="glb")
    parts = []
    for mesh in scene.dump():
        name = mesh.metadata["name"]
        if name.startswith(("Ceiling", "Wall_South", "Skirt_South", "Partition_Bath_N",
                            "DoorBath_", "BathTile_S_", "Kitchen_Grout", "Kitchen_Faucet")):
            continue
        mesh.merge_vertices(merge_norm=True, merge_tex=True)
        if not mesh.is_volume:
            mesh = mesh.convex_hull
        # Thicken thin boards and overlap touching seams before boolean fusion.
        mesh.vertices = (mesh.vertices - mesh.bounds.mean(0)) * (
            np.maximum(mesh.extents + .004, .042) / mesh.extents) + mesh.bounds.mean(0)
        parts.append(M(md.Mesh(mesh.vertices.astype('f'), mesh.faces.astype('I'))))
    merged = union(parts).rotate((90, 0, 0))
    return max(merged.decompose(), key=lambda m: m.volume()).simplify(.0001)


def outline(faces, low, high):
    contours = [np.array(row[1:]).reshape(3, 2).round(3) for row in faces if low <= row[0] < high]
    if not contours:
        return CS()
    shape = CS(contours).simplify(.04)
    for d in (.25, -.6, .35):
        shape = shape.offset(d, md.JoinType.Miter).simplify(.06)
    return CS.batch_boolean([s for s in shape.decompose() if s.area() > 2], md.OpType.Add)


def building(key, faces):
    # Treat each roof as a solid down to grade. Drop interior geometry and
    # exaggerate narrow slab edges so the storeys read at tabletop scale.
    if key == 'mall':
        roof, floors = 28.8, 5
    elif key in ('c1', 'c2', 'c3'):
        roof, floors = 23.1, 6
    elif key.startswith('d'):
        roof, floors = 17.1, 4
    else:
        roof, floors = (18.4 if key in ('c5', 'c9') else 18.8), 4
    roofs = outline(faces, roof-.25, roof+.12).decompose()
    shell = CS.batch_boolean([s for s in roofs if s.area() > 100], md.OpType.Add)
    parts = [shell.extrude(roof)]
    if key == 'd5':
        parts.append(shell.hull().offset(-1.2).extrude(15.8))
    for i in range(1, floors+1):
        edge = shell.offset(.54 if i < floors else .8, md.JoinType.Miter).simplify(.08)
        parts.append(edge.extrude(.8).translate((0, 0, i*roof/floors-.72)))
    for low, high, rise in [(roof+1.25, roof+3.1, 2.4), (roof+3.1, 100, 4.8)]:
        plant = outline(faces, low, high) ^ shell.offset(-.6)
        if not plant.is_empty():
            parts.append(plant.extrude(rise+.1).translate((0, 0, roof)))
    if key == 'c9':
        terrace = outline(faces, 9.15, 9.4)
        parts.append(terrace.extrude(9.35))
    return union(parts).simplify(.03)


def plate(parts):
    blocks = union(parts)
    x, y, _, u, v, _ = blocks.bounding_box()
    unit = max(u-x, v-y)/180
    border = 5*unit
    base = CS.square((u-x+border, v-y+border)).offset(border/2, circular_segments=24)
    return blocks + base.extrude(2.4*unit).translate((x-border/2, y-border/2, -2.4*unit+.05))


def save(name, solid):
    if solid.status() != md.Error.NoError or solid.is_empty():
        raise ValueError((name, solid.status()))
    raw = solid.to_mesh()
    mesh = tm.Trimesh(raw.vert_properties[:, :3], raw.tri_verts)
    # Weld coincident boolean seams before conversion to float32 millimetres.
    mesh.merge_vertices(digits_vertex=5)
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    mesh.apply_translation(-mesh.bounds[0])
    mesh.apply_scale(180 / mesh.extents.max())
    data = mesh.export(file_type='stl')
    check = tm.load_mesh(io.BytesIO(data), file_type='stl')
    print(name, len(check.faces), check.extents.round(2), check.is_volume, check.body_count)
    if not check.is_volume or check.body_count != 1 or not np.allclose(check.bounds[0], 0):
        raise ValueError(f"Failed STL round-trip for {name}")
    (OUT / f"{name}.stl").write_bytes(data)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    surfaces = json.loads(subprocess.check_output(['node', 'tools/print_surfaces.js'], cwd=ROOT))
    blocks = {k: building(k, faces) for k, faces in surfaces.items()}
    for key, block in blocks.items():
        save(key, plate([block]))
    for zone in ('c', 'd'):
        save(f"zone-{zone}", plate([b for k, b in blocks.items() if k.startswith(zone)]))
    save("c3-dorm", dorm())
