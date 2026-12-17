"""Rebuild the two reviewed desk kits. Use --from-review for the initial local import."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import urllib.request
import zipfile

PUBLIC = Path(__file__).resolve().parents[1] / 'public' / 'templates'
SCRIPTS = ('contribute.py', 'prepare.py', 'reference.py', 'review.py')
# Only the four individually reviewed exports are cleared for template distribution.
DESKS = {
    'single': ('单工位',
               'e95e805f4b96695d731ed0ab6f3a201d3c3bab8167e4eb26df094ca9cc3efec2',
               '3ebd3caa1fbfb402b5c5052f6abad37c97433697d72affc40da32e7767157124'),
    'row3': ('三联排工位',
             'b8196aa2446f42ca07f4f95c916136a4bba70ef342d23c78793ee4132a25796b',
             'cb648fab0357c40c2ee2b1e3f527006061ab03fe6fad934282ce725fc3502aae'),
}


def reviewed_files():
    import re
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def get(path):
        with client.open('http://127.0.0.1:4188/api/community/' + path, timeout=20) as response:
            return response.read()

    tasks = json.loads(get('tasks'))
    files = {}
    for key in DESKS:
        variable = f'OPENZGCA_{key.upper()}_VERSION'
        version = os.environ.get(variable, '')
        if not re.fullmatch(r'[0-9a-f]{12}', version):
            raise SystemExit(f'Set {variable} to the reviewed version code')
        [task] = [t for t in tasks if t.get('sourceVersion') == version]
        if task['status'] != 'done' or not task.get('privacyConfirmed'):
            raise SystemExit(f'{key}: review or privacy confirmation missing')
        items = {f['name']: f['url'] for f in task['files']}
        paths = [items[name] for name in ('model.blend', 'model.glb')]
        if not all(re.fullmatch(r'/api/files/[\da-f-]{36}/[\da-f-]{36}', path) for path in paths):
            raise SystemExit(f'{key}: unexpected model URL')
        files[key] = tuple(get(path.removeprefix('/api/')) for path in paths)
    return files


def build(from_review):
    reviewed = reviewed_files() if from_review else {}
    with zipfile.ZipFile(PUBLIC/'asset-v1.zip') as generic:
        tools = {name: generic.read(name) for name in SCRIPTS}
        instructions = generic.read('README.md').decode('utf-8')
    for key, (label, blend_hash, glb_hash) in DESKS.items():
        archive = PUBLIC/f'desk-{key}.zip'
        preview = archive.with_suffix('.glb')
        # A template.blend at the kit root selects C3 when asset.json is missing.
        source = 'editable/template.blend'
        if from_review:
            blend, glb = reviewed[key]
        else:
            with zipfile.ZipFile(archive) as existing:
                blend = existing.read(source)
            glb = preview.read_bytes()
        if (hashlib.sha256(blend).hexdigest(), hashlib.sha256(glb).hexdigest()) != (blend_hash, glb_hash):
            raise SystemExit(f'{key}: model differs from the reviewed export')
        guide = f"""# OpenZGCA {label}模板

将本包解压到新的共建子目录。把 `editable/template.blend` 复制到本包根目录，命名为 `work.blend`。仅编辑副本，保留原有的文件夹结构和模板。已有工程请先备份。

`StationRoot_1` 等父节点对应独立工位。`Chair` 和 `Cabinet` 可单独移动，`Environment` 中的地毯可移除。请按现场证据调整桌面、设备、隔板和工位数量。未确认的相邻区域留空。

在 `contribute.py` 旁新建 `asset.json`，从 `{{"kind":"工位","spaceId":"","reference":"","note":""}}` 开始。只填写本次共建的位置和编号，未知留空。先按下文说明在本机准备和预览，经用户明确同意后才上传。

"""
        guide += instructions.replace('工具包只含说明及脚本。', '')
        with zipfile.ZipFile(archive, 'w') as output:
            for name, content in {'README.md': guide.encode(), source: blend, **tools}.items():
                output.writestr(zipfile.ZipInfo(name), content, compress_type=zipfile.ZIP_DEFLATED)
        if from_review:
            preview.write_bytes(glb)
        print(archive.name, archive.stat().st_size, preview.name, len(glb))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-review', action='store_true', help='Use the local moderation queue instead of existing kits.')
    build(parser.parse_args().from_review)
