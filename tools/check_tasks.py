"""Exercise the complete browser workflow against a temporary Vite preview root."""

import io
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
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        page = browser.new_page()
        page.set_default_timeout(60000)
        page.goto(url)
        page.wait_for_selector('#viewport[data-scene=home]')
        if (Path(root) / 'server/start.js').exists():
            page.click('#dorm')
            page.wait_for_selector('#still:visible')
            assert page.locator('#still').evaluate('img => img.complete && img.naturalWidth > 0')
            assert not page.locator('#roomModes').is_visible()
            page.click('#campus')
            page.wait_for_selector('#viewport[data-scene=home]')
        page.click('#tasks')
        page.click('#new')
        page.fill('[name=title]', '采集测试')
        page.click('#pickPoint')
        page.mouse.click(640, 350)
        page.wait_for_selector('#clearPoint')
        page.click('#save')
        page.click('[data-action=claim]')
        page.click('[data-action=release]')
        page.click('[data-action=claim]')
        sample = Path('public/dorm/render.webp')
        page.set_input_files('[name=files]', sample)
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
        page.click('#locate')
        page.wait_for_selector('#pointPin')
        page.click('#add')
        page.select_option('[name=kind]', '建模')
        page.click('sculta-editor [data-file]')
        page.fill('[name=title]', '室外模型测试')
        model_sample = Path('public/templates/desk-single.glb')
        page.set_input_files('[name=files]', model_sample)
        page.click('#save')
        page.click('#skipMedia')
        page.wait_for_selector('.review')
        assert (Path(root) / '.local/tasks.json').is_file()
        rows = page.request.get(url + 'api/tasks').json()
        assert rows[0]['status'] == 'review' and rows[0]['files'][0]['size'] == model_sample.stat().st_size
        assert rows[1]['point'] and rows[1]['status'] == 'done'
        assert rows[1]['files'][0]['openSource'] is False and rows[1]['files'][0]['redacted'] is True
        assert rows[1]['files'][0]['exifStripped'] is True
        api = url + 'api/tasks/' + rows[0]['id']
        assert page.request.post(api + '/approve').status == 400
        page.click('#align')
        page.mouse.click(640, 350)
        page.wait_for_selector('#viewport[data-preview=ready]')
        page.fill('[name=yaw]', '35')
        page.fill('[name=lift]', '1.2')
        page.fill('[name=scale]', '0.9')
        page.click('#focus')
        page.screenshot(path=Path(tempfile.gettempdir()) / 'oz-place.png')
        page.click('#alignment .primary')
        page.click('[data-action=approve]')
        page.wait_for_selector('#viewport[data-models="1"]')
        model = page.request.get(url + 'api/tasks').json()[0]
        assert model['status'] == 'done' and model['transform'] == {'yaw':35,'lift':1.2,'scale':.9}
        page.reload()
        page.wait_for_selector('#viewport[data-models="1"]')
        page.click('#tasks')
        page.locator('.task').first.click()
        page.click('[data-action=withdraw]')
        page.wait_for_selector('#viewport[data-models="0"]')
        assert page.request.get(url + 'api/tasks').json()[0]['status'] == 'review'
        assert page.request.get(url + '.local/tasks.json').status == 404
        page.click('#examples')
        page.click('.ex-improve')
        assert page.input_value('[name=templateBase]') == 'desk-single'
        page.fill('#templateForm [name=description]', '校准桌面')
        page.wait_for_selector('#templateForm sculta-editor[data-ready]')
        page.click('#templateForm [data-file]')
        page.set_input_files('#templateForm [accept=".glb"]', 'public/templates/desk-single.glb')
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
        page.set_input_files('#evolveForm [accept=".glb"]', 'public/templates/desk-single.glb')
        page.check('[name=reuseConsent]')
        page.click('#evolveForm .primary')
        page.click('#skipMedia')
        page.click('[data-action=accept-version]')
        page.wait_for_selector('#panel :text("v2 · 已通过")')
        assert page.request.get(url+'api/tasks').json()[0]['modelVersion']==2
        print('Template upload, optional media and model evolution OK')
        page.click('#studio')
        page.click('#scultaLink')
        page.wait_for_selector('sculta-editor[data-ready]')
        page.fill('[name=title]', 'Sculta 烟雾测试')
        page.click('#save')
        page.click('#skipMedia')
        row = page.request.get(url+'api/tasks').json()[0]
        assert row['status']=='review' and [f['name'] for f in row['files']]==['model.glb','model.sculta']
        print('Studio and server-side Sculta generation OK')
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
