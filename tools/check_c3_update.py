"""Verify Blender-kit updates bind the old receipt and update the original task."""

import importlib.util
import json
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from check_c3kit import ROOT, SERVER


def create_old_task(root, base):
    work = root / 'seed'
    module, version = reviewed_kit(work, base)
    module.upload(version)
    receipt = work / 'output' / f'receipt-{version}.json'
    old = json.loads(receipt.read_text(encoding='utf-8'))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        page = browser.new_page()
        page.set_default_timeout(60000)
        page.goto(base + old['calibrationPath'])
        page.wait_for_selector('#localAlignment[open]')
        page.wait_for_selector('#localAlignment [data-apply]:not([disabled])')
        page.click('#localAlignment [data-apply]')
        page.wait_for_selector('#calibrationDone')
        page.click('#calibrationDone')
        page.goto(base + '/?community=guest')
        page.click('#spaces')
        page.click('[data-at-view="tasks"]')
        page.locator('#atBoard [data-task]').first.click()
        page.click('[data-action="approve"]')
        page.wait_for_selector('.tag.done')
        browser.close()
    return receipt, old


def reviewed_kit(work, base):
    out = work / 'output'
    out.mkdir(parents=True,exist_ok=True)
    (work / 'asset.json').write_text(json.dumps({'kind': '家具', 'spaceId': 'c3-f3'}), encoding='utf-8')
    (work / 'work.blend').write_bytes(b'BLENDER-example-' + work.name.encode())
    (out / 'model.blend').write_bytes((work / 'work.blend').read_bytes())
    (out / 'model.glb').write_bytes((ROOT / 'public/templates/desk-single.glb').read_bytes())
    for name in ('preview.png','plan.png','hero.png','angle.png','detail.png','subject.png','web.png'):
        (out / name).write_bytes(name.encode())
    (out / 'render.json').write_text('{"warnings":{}}', encoding='utf-8')
    spec = importlib.util.spec_from_file_location('legacy_contribute', ROOT / 'tools/c3kit/contribute.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.BASE = work
    module.OUT = out
    module.ORIGIN = base
    digests = module.hashes(out, False)
    meta = module.metadata()
    source = module.review_source(work / 'work.blend', meta, '', '', [])
    approval = module.version(digests, source)
    (out / 'review.json').write_text(json.dumps({
        'workflow': 2, 'draft': False, 'files': digests, 'work': source,
        'version': approval, 'modelOnly': True, 'originals': [],
    }), encoding='utf-8')
    return module, approval


def exercise(url, root):
    base = url.rstrip('/')
    receipt_path, old = create_old_task(root, base)
    module, approval = reviewed_kit(root / 'package', base)
    before = json.loads((root / '.local/community/tasks.json').read_text(encoding='utf-8'))
    first_login = module.api_json(module.guest(True), '/api/me')[1]['login']
    second_login = module.api_json(module.guest(True), '/api/me')[1]['login']
    assert first_login == second_login
    module.update_task(receipt_path, approval, '旧 Blender 工位模型更新')
    module.update_task(receipt_path, approval, '旧 Blender 工位模型更新')
    state = json.loads((module.OUT / f'task-update-{old["id"]}-{approval}.json').read_text(encoding='utf-8'))
    assert state['recovered'] and state['calibrationPath'] and state['pendingVersion'] == 2
    after = json.loads((root / '.local/community/tasks.json').read_text(encoding='utf-8'))
    assert len(after) == len(before)
    task = next(item for item in after if item['id'] == old['id'])
    assert task['asset']['id'] == old['assetId'] and task['pendingVersion'] == 2
    assert len(task['versions']) == 2 and task['versions'][-1]['changes'] == '旧 Blender 工位模型更新'
    print('Legacy Blender receipt binding, original task update and stable asset identity OK')


if __name__ == '__main__':
    script = SERVER.replace(
        'guestHandler(process.argv[1],process.argv[1])',
        "guestHandler(process.argv[1],'dist')",
    )
    with tempfile.TemporaryDirectory(prefix='oz-c3-update-') as root:
        with subprocess.Popen(
            ['node', '--input-type=module', '-e', script, root],
            cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        ) as server:
            try:
                exercise(server.stdout.readline().strip(), Path(root))
            finally:
                server.communicate('stop', timeout=10)
