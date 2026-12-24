"""Prepare a geometry-only map preview from one reviewed community contribution."""
import argparse
import hashlib
import json
from pathlib import Path
import re

import numpy as np
import trimesh


def map_material(doc):
    # The default glTF metal surface looks almost black without an environment map.
    doc['materials'] = [{'doubleSided': True, 'pbrMetallicRoughness': {
        'metallicFactor': 0, 'roughnessFactor': 1}}]
    for primitive in doc['meshes'][0]['primitives']:
        primitive['material'] = 0


def preview(source):
    scene = trimesh.load_scene(source, file_type='glb')
    parts = []
    for node in scene.graph.nodes_geometry:
        matrix, key = scene.graph[node]
        obj = scene.geometry[key]
        # Rebuild geometry from scratch. Never export embedded images, UVs, extras or labels.
        mesh = trimesh.Trimesh(vertices=obj.vertices, faces=obj.faces, process=False)
        mesh.apply_transform(matrix)
        if max(mesh.extents) < .08:
            continue
        material = getattr(obj.visual, 'material', None)
        color = getattr(material, 'baseColorFactor', None)
        color = np.array([220,220,220,255] if color is None else color, dtype=float)
        image = getattr(material, 'baseColorTexture', None)
        if image is not None:
            average = np.array(image.convert('RGB').resize((1,1)))[0,0] / 255
            color[:3] *= average ** 2.2
        mesh.vertices = np.round(mesh.vertices, 3)
        mesh.merge_vertices()
        mesh.update_faces(mesh.nondegenerate_faces())
        mesh.remove_unreferenced_vertices()
        if len(mesh.faces):
            mesh.visual.vertex_colors = color.astype(np.uint8)
            parts.append(mesh)
    if not parts:
        raise ValueError('No visible geometry')
    merged = trimesh.util.concatenate(parts)
    data = trimesh.exchange.gltf.export_glb(merged, include_normals=False, tree_postprocessor=map_material)
    doc = json.loads(data[20:20+int.from_bytes(data[12:16],'little')])
    if doc.get('images') or doc.get('textures') or len(doc['meshes']) != 1:
        raise ValueError('Unexpected resources in map preview')
    return data


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('task')
    parser.add_argument('--publish', action='store_true', help='Enable the public preview of this version')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]/'.local/community'
    tasks = json.loads((root/'tasks.json').read_text(encoding='utf8'))
    task = next(t for t in tasks if t['id'] == args.task)
    if not (task.get('floorPlacement') and task.get('privacyConfirmed') and task['status'] == 'done'
            and task['scope'] == 'interior' and re.fullmatch(r'/api/files/[\w-]+/[\w-]+', task['modelUrl'])):
        raise ValueError('Select a reviewed, privacy-confirmed indoor floor placement')
    version = f"{task['spaceId']}:{task['asset']['revision']}:{task['modelUrl']}"
    name = hashlib.sha256(version.encode()).hexdigest()+'.glb'
    data = preview(root/task['modelUrl'][5:])
    target = root/('floor-previews' if args.publish else 'preview-drafts')/name
    target.parent.mkdir(exist_ok=True)
    temp = target.with_suffix('.tmp')
    temp.write_bytes(data)
    temp.replace(target)
    print(task['spaceId'],task['floorPlacement']['name'],len(data),target)
