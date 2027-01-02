"""Run the full standalone archive verification outside the repository without installing npm dependencies."""

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen
from zipfile import ZipFile
from check_tasks import test

REPO_ROOT = Path(__file__).resolve().parents[1]
GUEST_HOST = 'openzgca.resha.top'

ALLOWED_SRC_FILES = {
    'src/desk-config.js',
    'src/floor-layout.js',
    'src/spatial-transform.js',
    'src/scene-patch.js',
    *[f'src/maps/zgca/model/src/{name}.js' for name in (
        'c5-plan', 'c8-plan', 'court-levels', 'joyPlan', 'region-plan', 'sky-plan', 'registration',
    )],
    *[f'src/maps/zgca/model/src/{name}.webp' for name in (
        'road', 'lawn', 'region-color', 'mark-plaque', 'mark-academy', 'mark-a', 'mark-i',
    )],
}
ALLOWED_TOOLS_FILES = {'tools/extract_base_scene.mjs'}
REQUIRED_ASSETS = [
    'dist/tutorial/co-building-tutorial.mp4',
    'dist/surroundings/zgca-exterior-s224.glb',
    *[f'dist/walk-people/{name}' for name in ('walker.glb', 'hiker.glb', 'older.glb', 'CREDITS.md')],
    *[f'dist/desk-assets/{name}' for name in (
        'alarm_clock_01.glb', 'binder_notebook.glb', 'book_encyclopedia_set_01.glb', 'Camera_01.glb',
        'gamepad.glb', 'potted_plant_01.glb', 'potted_plant_04.glb', 'standing_picture_frame_01.glb',
        'stationery_supplies.glb', 'tea_set_01.glb', 'README.md', 'sources.json',
    )],
    'dist/games-assets/drive/draco/draco_decoder.js',
    'dist/games-assets/drive/draco/draco_decoder.wasm',
    'dist/games-assets/drive/draco/draco_wasm_wrapper.js',
    'dist/games-assets/drive/models/ferrari.glb',
    'dist/games-assets/drive/models/911.glb',
]
REQUIRED_LICENSES = [
    'LICENSE',
    'licenses/THIRD_PARTY_NOTICES.md',
    'licenses/meshoptimizer/LICENSE.md',
    'licenses/@gltf-transform/core/LICENSE.md',
    'licenses/property-graph/LICENSE',
    'licenses/draco/LICENSE',
    'licenses/assets/walk-people-CREDITS.md',
    'licenses/assets/desk-assets-README.md',
    'licenses/assets/desk-assets-sources.json',
    *[f'licenses/games-engines/{engine}/LICENSE' for engine in ('drive', 'fpv', 'rimefall', 'survival')],
]
ALLOWED_TOP = {'dist', 'server', 'docs', 'licenses', 'src', 'tools', 'README.md', 'LICENSE', 'package.json'}


def _dir_prefixes(files):
    dirs = set()
    for file_path in files:
        parts = file_path.split('/')
        for idx in range(1, len(parts)):
            dirs.add('/'.join(parts[:idx]) + '/')
    return dirs


ALLOWED_SRC_DIRS = _dir_prefixes(ALLOWED_SRC_FILES)
ALLOWED_TOOLS_DIRS = _dir_prefixes(ALLOWED_TOOLS_FILES)


def start(root, mode='local'):
    env = {**os.environ, 'OPENZGCA_PUBLIC': '0', 'OPENZGCA_MODE': '', 'PORT': '0'}
    process = subprocess.Popen(
        ['node', 'server/start.js', f'--mode={mode}'],
        cwd=root, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env,
    )
    banner = process.stdout.readline().strip()
    expected = f'OpenZGCA {mode} listening at http://127.0.0.1:'
    if not banner.startswith(expected):
        stderr = process.stderr.read()
        process.terminate()
        raise RuntimeError(f'{mode} failed to start: {banner}\n{stderr}')
    return process, banner.split()[-1] + '/'


def fetch(url, host=None, timeout=60):
    req = Request(url, headers={'Host': host} if host else {})
    with urlopen(req, timeout=timeout) as response:
        return response.status, response.headers.get('Content-Type', ''), response.read()


def verify_public_assets_and_scene_base(url):
    checks = [
        ('tutorial/co-building-tutorial.mp4', lambda ct, b: 'video/' in ct and b'ftyp' in b[:16]),
        ('surroundings/zgca-exterior-s224.glb', lambda ct, b: 'gltf' in ct and b[:4] == b'glTF'),
        ('walk-people/hiker.glb', lambda ct, b: 'gltf' in ct and b[:4] == b'glTF'),
        ('walk-people/CREDITS.md', lambda ct, b: 'html' not in ct and b'Grab3D' in b),
        ('desk-assets/gamepad.glb', lambda ct, b: 'gltf' in ct and b[:4] == b'glTF'),
        ('desk-assets/sources.json', lambda ct, b: 'json' in ct and isinstance(json.loads(b), (dict, list))),
        ('games-assets/drive/draco/draco_decoder.wasm', lambda ct, b: 'wasm' in ct and b[:4] == b'\x00asm'),
        ('games-assets/drive/models/ferrari.glb', lambda ct, b: 'gltf' in ct and b[:4] == b'glTF'),
        ('games-assets/drive/models/911.glb', lambda ct, b: 'gltf' in ct and b[:4] == b'glTF'),
    ]
    for rel, validator in checks:
        status, content_type, body = fetch(url + rel, host=GUEST_HOST)
        assert status == 200, f'{rel}: HTTP {status}'
        assert 'text/html' not in content_type.lower(), f'{rel}: unexpected HTML fallback ({content_type})'
        assert validator(content_type.lower(), body), f'{rel}: failed content check ({content_type}, {len(body)} B)'

    query = 'api/scene-base?x=0&z=5&editRadius=12&contextRadius=40&spaceId=zone-c'
    m_status, m_ct, m_body = fetch(f'{url}{query}&format=manifest', host=GUEST_HOST, timeout=90)
    assert m_status == 200 and 'json' in m_ct.lower(), f'scene-base manifest: {m_status} {m_ct}'
    manifest = json.loads(m_body)
    assert manifest.get('baseVersion') and manifest.get('texturedCount', 0) > 0, manifest

    g_status, g_ct, g_body = fetch(f'{url}{query}&format=glb', host=GUEST_HOST, timeout=90)
    assert g_status == 200 and 'gltf' in g_ct.lower() and g_body[:4] == b'glTF', f'scene-base glb: {g_status} {g_ct}'
    print(f'Public assets and /api/scene-base OK (baseVersion={manifest["baseVersion"]}, textured={manifest["texturedCount"]})')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, help='Path to OpenZGCA-*.zip')
    args = parser.parse_args()
    version = json.loads((REPO_ROOT / 'package.json').read_text(encoding='utf-8'))['version']
    archive = args.archive or (REPO_ROOT / 'release' / f'OpenZGCA-{version}.zip')

    with tempfile.TemporaryDirectory(prefix='openzgca-package-') as root:
        root_path = Path(root).resolve()
        ancestors = [root_path, *root_path.parents]
        assert not any((p / 'node_modules').exists() for p in ancestors), (
            f'Temp extraction directory has ancestor node_modules: {root_path}'
        )
        with ZipFile(archive) as package:
            names = set(package.namelist())
            assert 'dist/dorm/room.glb' not in names, 'Private dorm/room.glb must be excluded'
            assert 'dist/games-assets/drive/models/elantra_n.glb' not in names, 'CC BY-NC elantra_n.glb must be excluded'
            for required in (
                'dist/dorm/render.webp',
                'server/redact_media.py', 'server/start.js', 'server/guest.js',
                'server/static.js', 'server/backup.js', 'server/storage-layout.js',
                *ALLOWED_SRC_FILES,
                *ALLOWED_TOOLS_FILES,
                *REQUIRED_ASSETS,
                *REQUIRED_LICENSES,
            ):
                assert required in names, f'Missing required archive entry: {required}'
            for path in package.namelist():
                norm = path.replace('\\', '/')
                top = norm.split('/')[0]
                assert top in ALLOWED_TOP, f'Unexpected top-level entry: {norm}'
                if top == 'src':
                    assert norm in ALLOWED_SRC_FILES or norm in ALLOWED_SRC_DIRS, f'Unexpected src entry: {norm}'
                if top == 'tools':
                    assert norm in ALLOWED_TOOLS_FILES or norm in ALLOWED_TOOLS_DIRS, f'Unexpected tools entry: {norm}'
                assert not any(part.startswith('.') for part in norm.split('/') if part), f'Dotfile in archive: {norm}'
                if norm.endswith(('.md', '.js', '.mjs', '.html', '.json')):
                    content = package.read(path).lower()
                    assert b'c:\\projects\\' not in content and b'c:\\users\\' not in content, f'Local Windows path in {norm}'
                    assert b'/home/' not in content and b'/users/' not in content, f'Local POSIX path in {norm}'
            package.extractall(root)

        with ZipFile(root_path / 'dist' / 'templates' / 'asset-v1.zip') as kit:
            contribute = kit.read('contribute.py')
            assert b'def update_task(' in contribute
            assert b'.identity.cookies' in contribute

        process, url = start(root, mode='community')
        try:
            verify_public_assets_and_scene_base(url)
        finally:
            process.terminate()
            process.wait(timeout=10)

        process, url = start(root, mode='local')
        try:
            model_id, photo_id = test(root, url)
        finally:
            process.terminate()
            process.wait(timeout=10)

        process, url = start(root, mode='local')
        try:
            with urlopen(url + 'api/tasks', timeout=10) as response:
                rows = {row['id']: row for row in json.load(response)}
                assert rows[model_id]['status'] == 'review' and rows[photo_id]['status'] == 'done'
            print('Archive contents, standalone server and restart persistence OK')
        finally:
            process.terminate()
            process.wait(timeout=10)


if __name__ == '__main__':
    main()
