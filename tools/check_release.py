"""Run the browser workflow from the standalone archive without installing dependencies."""

import json
import os
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile
from check_tasks import test


def start(root):
    process = subprocess.Popen(['node', 'server/start.js'], cwd=root, stdout=subprocess.PIPE,
                               text=True, env={**os.environ, 'OPENZGCA_PUBLIC':'0', 'PORT':'0'})
    banner = process.stdout.readline().strip()
    if not banner.startswith('OpenZGCA local listening at http://127.0.0.1:'):
        process.terminate()
        raise RuntimeError(banner)
    return process, banner.split()[-1] + '/'


with tempfile.TemporaryDirectory(prefix='openzgca-package-') as root:
    version = json.loads(Path('package.json').read_text(encoding='utf-8'))['version']
    with ZipFile(f'release/OpenZGCA-{version}.zip') as package:
        assert 'dist/dorm/room.glb' not in package.namelist()
        assert 'dist/dorm/render.webp' in package.namelist()
        assert 'server/redact_media.py' in package.namelist()
        assert 'server/start.js' in package.namelist()
        assert 'server/guest.js' in package.namelist()
        assert 'server/static.js' in package.namelist()
        assert 'server/backup.js' in package.namelist()
        assert 'server/storage-layout.js' in package.namelist()
        assert 'src/desk-config.js' in package.namelist()
        assert 'src/floor-layout.js' in package.namelist()
        for path in package.namelist():
            assert path in {'src/', 'src/desk-config.js', 'src/floor-layout.js'} or path.split('/')[0] in {
                'dist', 'server', 'docs', 'licenses', 'README.md', 'package.json'
            }, path
            assert not any(part.startswith('.') for part in path.split('/')), path
            if path.endswith(('.md','.js','.html','.json')):
                content = package.read(path).lower()
                assert b'c:\\projects\\' not in content and b'c:\\users\\' not in content, path
        package.extractall(root)
    with ZipFile(Path(root) / 'dist' / 'templates' / 'asset-v1.zip') as kit:
        contribute = kit.read('contribute.py')
        assert b'def update_task(' in contribute
        assert b'.identity.cookies' in contribute
    process, url = start(root)
    try:
        model_id, photo_id = test(root, url)
    finally:
        process.terminate()
        process.wait(timeout=10)
    process, url = start(root)
    try:
        with urlopen(url + 'api/tasks', timeout=10) as response:
            rows = {row['id']: row for row in json.load(response)}
            assert rows[model_id]['status'] == 'review' and rows[photo_id]['status'] == 'done'
        print('Archive contents, standalone server and restart persistence OK')
    finally:
        process.terminate()
        process.wait(timeout=10)
