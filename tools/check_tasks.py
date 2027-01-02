"""Exercise the complete browser workflow against a temporary Vite preview root."""

import io
import os
import subprocess
import tempfile
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

SERVER = '''
import {preview} from 'vite'
import {resolve} from 'node:path'
import local from './server/local.js'
const server = await preview({configFile:false, root:process.argv[1], plugins:[local()],
  build:{outDir:resolve('dist')},preview:{host:'127.0.0.1',port:0}})
console.log(server.resolvedUrls.local[0])
process.stdin.once('data',async () => {await server.close(); process.exit()})
'''


def test(root, url):
    repo_root = Path(__file__).resolve().parents[1]
    dist_sample = Path(root) / 'dist/dorm/render.webp'
    dist_model = Path(root) / 'dist/templates/desk-single.glb'
    sample = dist_sample if dist_sample.is_file() else repo_root / 'public/dorm/render.webp'
    model_sample = dist_model if dist_model.is_file() else repo_root / 'public/templates/desk-single.glb'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.getenv('OPENZGCA_BROWSER_CHANNEL'), args=['--enable-unsafe-swiftshader'])
        page = browser.new_page()
        page.set_default_timeout(60000)
        page.goto(url)
        page.wait_for_selector('#viewport[data-scene=home]')
        assert not page.evaluate("performance.getEntriesByType('resource').some(r => r.name.includes('/assets/task-panels-'))")
        if (Path(root) / 'server/start.js').exists():
            page.click('#navDorm')
            page.wait_for_selector('#still:visible')
            assert page.locator('#still').evaluate('img => img.complete && img.naturalWidth > 0')
            assert not page.locator('#roomModes').is_visible()
            page.click('#campus')
            page.wait_for_selector('#viewport[data-scene=home]')
        page.click('#spaces')
        page.click('[data-at-view="tasks"]')
        page.click('[data-board-op="new"]')
        page.fill('[name=title]', '采集测试')
        page.click('#pickPoint')
        page.mouse.click(640, 350)
        page.wait_for_selector('#clearPoint')
        page.click('#save')
        page.click('[data-action=claim]')
        page.click('[data-action=release]')
        page.click('[data-action=claim]')
        page.set_input_files('[name=files]', str(sample))
        page.click('form .primary')
        page.click('[data-action=return]')
        page.fill('[name=description]', '补充拍摄说明')
        page.click('form .primary')
        page.click('[data-action=approve]')
        page.wait_for_selector('.done')
        link = page.locator('#panel a').get_attribute('href')
        redacted_bytes = page.request.get(url.rstrip('/') + link).body()
        with Image.open(io.BytesIO(redacted_bytes)) as img:
            assert img.size[0] > 0 and img.size[1] > 0
            assert not img.info.get('exif')
        if page.locator('#viewIn3d').is_visible():
            page.click('#viewIn3d')
        else:
            page.click('#locate')
        page.wait_for_selector('#pointPin')
        page.evaluate("location.hash='spaces/zone-c'")
        page.click('[data-op=wizardUpload]')
        page.select_option('[name=kind]', '建模')
        page.fill('[name=title]', '室外模型测试')
        page.set_input_files('[name=files]', str(model_sample))
        page.set_input_files('[name=originals]', str(sample))
        page.click('#save')
        page.wait_for_selector('#calibrationForm')
        page.click('#calibrationPick')
        page.wait_for_selector('#pick:visible')
        page.mouse.click(640,350)
        page.wait_for_selector('#viewport[data-preview=ready]')
        page.fill('#calibrationForm [name=ry]', '35')
        page.fill('#calibrationForm [name=ty]', '1.2')
        page.fill('#calibrationForm [name=scale]', '0.9')
        page.wait_for_selector('#calibrationGround:not([disabled])')
        page.click('#calibrationGround')
        page.fill('#calibrationForm [name=ry]', '35')
        page.fill('#calibrationForm [name=ty]', '1.2')
        page.wait_for_selector('#calibrationForm .primary:not([disabled])')
        page.click('#calibrationForm .primary')
        page.wait_for_selector('#calibrationDone')
        page.click('#calibrationDone')
        page.wait_for_selector('.task')
        assert (Path(root) / '.local/tasks.json').is_file()
        rows = page.request.get(url + 'api/tasks').json()
        assert rows[0]['status'] == 'review' and rows[0]['files'][0]['size'] == model_sample.stat().st_size
        assert rows[0]['files'][1]['refinementConsent'] and rows[0]['files'][1]['modelVersion']==1
        assert rows[1]['point'] and rows[1]['status'] == 'done'
        assert rows[1]['files'][0]['openSource'] is False and rows[1]['files'][0]['redacted'] is True
        assert rows[1]['files'][0]['exifStripped'] is True
        page.locator('.task').first.click()
        page.click('#align')
        page.click('#calibrationPick')
        page.mouse.click(640, 350)
        page.wait_for_selector('#viewport[data-preview=ready]')
        page.fill('#calibrationForm [name=ry]', '35')
        page.fill('#calibrationForm [name=ty]', '1.2')
        page.fill('#calibrationForm [name=scale]', '0.9')
        page.click('#calibrationFocus')
        page.screenshot(path=Path(tempfile.gettempdir()) / 'oz-place.png')
        page.click('#calibrationForm .primary')
        page.click('[data-action=approve]')
        page.wait_for_selector('#viewport[data-models="1"]')
        model = page.request.get(url + 'api/tasks').json()[0]
        assert model['status'] == 'done' and model['transform'] == {'translation':[0,1.2,0],'rotation':[0,35,0],'scale':.9}
        page.goto(url)
        page.wait_for_selector('#viewport[data-models="1"]')
        page.click('#spaces')
        page.click('[data-at-view="tasks"]')
        page.locator('#atBoard [data-task]').first.click()
        page.click('[data-action=withdraw]')
        page.wait_for_selector('#viewport[data-models="0"]', state='attached')
        assert page.request.get(url + 'api/tasks').json()[0]['status'] == 'review'
        assert page.request.get(url + '.local/tasks.json').status == 404
        page.evaluate("location.hash='examples'")
        page.wait_for_selector('#examplesDialog[open]')
        page.click('.ex-improve')
        assert page.input_value('[name=templateBase]') == 'desk-single'
        page.fill('#templateForm [name=description]', '校准桌面')
        page.set_input_files('#templateForm [accept=".glb"]', str(model_sample))
        page.check('[name=reuseConsent]')
        page.click('#templateForm .primary')
        page.click('#addMedia')
        page.set_input_files('#mediaForm [name=files]', sample)
        page.check('[name=mediaConsent]')
        page.click('#mediaForm .primary')
        page.click('[data-action=approve]')
        page.wait_for_selector('.tag.done')
        page.click('#evolve')
        page.fill('[name=changes]', '细化椅背')
        page.set_input_files('#evolveForm [accept=".glb"]', str(model_sample))
        page.set_input_files('#evolveForm [name=originals]', str(sample))
        page.check('[name=reuseConsent]')
        page.click('#evolveForm .primary')
        page.click('[data-action=accept-version]')
        page.wait_for_selector('#panel :text("v2 · 已通过")')
        updated = page.request.get(url+'api/tasks').json()[0]
        assert updated['modelVersion']==2 and updated['files'][-1]['modelVersion']==2 and updated['files'][-1]['media']=='image'
        print('Template upload, optional media and model evolution OK')
        page.evaluate("location.hash='tasks'")
        page.click('[data-board-op=template]')
        page.fill('#templateUploadForm [name=title]', '可移动阅读灯')
        page.select_option('#templateUploadForm [name=templateCategory]', '家具')
        page.fill('#templateUploadForm [name=description]', '桌面夹具和灯头可独立调整')
        page.set_input_files('#templateUploadForm [name=files]', model_sample)
        page.check('#templateUploadForm .consent input')
        page.click('#templateUploadForm .primary')
        page.wait_for_selector('#panel :text("新模板候选")')
        candidate = next(row for row in page.request.get(url+'api/tasks').json() if row['title']=='可移动阅读灯')
        assert candidate['status']=='review' and candidate['templateCandidate'] and candidate['templateCategory']=='家具'
        page.click('[data-action=approve]')
        page.wait_for_selector('.tag.done')
        templates = page.request.get(url+'api/template-context').json()['templates']
        assert any(row['id']==candidate['id'] and row['templateCandidate'] for row in templates)
        page.evaluate("location.hash='improve'")
        page.wait_for_selector('#communityTemplates :text("独立模板")')
        print('Standalone template candidate upload and separate publication OK')
        page.evaluate("location.hash='spaces/zone-c'")
        page.click('[data-wz-mode=ai]')
        assert page.get_attribute('#atDetail a[download]', 'href') == '/templates/asset-v1.zip'
        page.click('[data-wz-mode=upload]')
        page.click('[data-op=wizardUpload]')
        assert page.input_value('#create [name=kind]') == '建模'
        page.fill('#create [name=title]', 'Studio GLB')
        page.set_input_files('#create [name=files]', model_sample)
        page.click('#save')
        page.wait_for_selector('#calibrationForm')
        page.click('#calibrationPick')
        page.wait_for_selector('#pick:visible')
        page.mouse.click(640,350)
        page.wait_for_selector('#viewport[data-preview=ready]')
        page.click('#calibrationForm .primary')
        page.click('#calibrationDone')
        page.wait_for_selector('.task')
        row = page.request.get(url+'api/tasks').json()[0]
        assert row['status']=='review' and row['files'][0]['name']==model_sample.name
        browser.close()
        print('Submission, point, claim, release, revision, download, preview, placement, approval, reload and withdrawal OK')
        return rows[0]['id'], rows[1]['id']


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='openzgca-test-') as root:
        with subprocess.Popen(['node', '--input-type=module', '-e', SERVER, root],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                test(root, server.stdout.readline().strip())
            finally:
                server.communicate('stop', timeout=10)
