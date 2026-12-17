"""Exercise the actual WASM, browser, downloadable kit and a disposable guest queue."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

from check_c3kit import ROOT, SERVER


def check_kit(work, url, page):
    data = page.request.get(url+'/templates/sculta-v1.zip').body()
    assert hashlib.sha256(data).hexdigest() in page.request.get(url+'/templates/sculta-v1.txt').text()
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(work)
    script = (work/'contribute.mjs').read_text(encoding='utf-8')
    assert url.startswith('http://127.0.0.1:')
    (work/'contribute.mjs').write_text(script.replace('https://openzgca.resha.top',url),encoding='utf-8')
    (work/'asset.json').write_text(json.dumps(dict(kind='家具',spaceId='c3-f3')))

    def run(*args, ok=True):
        result = subprocess.run(['node','contribute.mjs',*args],cwd=work,capture_output=True,timeout=40)
        assert (result.returncode == 0) == ok, result.stderr.decode('utf-8','replace')

    run('prepare')
    out = work/'output'
    version = json.loads((out/'review.json').read_text(encoding='utf-8'))['version']
    assert len(Image.open(out/'preview.png').getcolors(1000000)) > 10
    run('upload','0'*12,ok=False)
    original = (work/'work.sculta').read_bytes()
    (work/'work.sculta').write_bytes(original+b'\n')
    run('upload',version,ok=False)
    (work/'work.sculta').write_bytes(original)
    run('upload',version)
    receipt = out/f'receipt-{version}.json'
    saved = receipt.read_bytes()
    receipt.unlink()
    run('status',version)
    assert json.loads(receipt.read_bytes()) == json.loads(saved)
    page.click('#tasks')
    page.set_input_files('#receipt', receipt)
    page.click('#skipMedia')
    page.click('#evolve')
    page.wait_for_selector('sculta-editor[data-ready]')
    assert page.input_value('sculta-editor textarea').strip() == original.decode().strip()
    assert page.locator('#privacyRow input').is_visible()
    print('Kit, approval digest, upload, recovery, receipt binding and editable private source OK')


def exercise(url, root):
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
        for width,height in [(1440,900),(390,844)]:
            page = browser.new_page(viewport=dict(width=width,height=height),has_touch=width<600)
            page.set_default_timeout(30000)
            page.on('pageerror',lambda err:errors.append(str(err)))
            page.goto(url+'/#spaces/zone-c')
            page.click('[data-op=spot]')
            page.locator('.sp-plane').click()
            page.click('#atDetail [data-op=revisionMode]')
            page.wait_for_selector('sculta-editor[data-ready],sculta-editor .sc-error')
            assert page.locator('sculta-editor[data-ready]').count(), page.inner_text('sculta-editor')
            canvas = page.locator('sculta-editor canvas')
            before = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
            assert len(before.getcolors(1000000)) > 20
            rect = canvas.bounding_box()
            x,y = rect['x']+rect['width']/2,rect['y']+rect['height']/2
            page.mouse.move(x,y)
            page.mouse.down()
            page.mouse.move(x+60,y+20,steps=5)
            page.mouse.up()
            after = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
            assert ImageChops.difference(before,after).getbbox()
            assert page.locator('#panel .body').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            assert page.locator('[data-shape]').evaluate('el=>el.clientWidth>=80')
            page.screenshot(path=Path(tempfile.gettempdir())/f'oz-sculta-{width}.png')
            page.select_option('[data-preset]','C3 宿舍')
            page.wait_for_selector('sculta-editor[data-ready]')
            assert not page.is_visible('[data-controls]')
            assert 'cut(' in page.input_value('sculta-editor textarea')
            assert page.locator('#panel .body').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
            page.screenshot(path=Path(tempfile.gettempdir())/f'oz-sim-{width}.png')
            with page.expect_download() as simulation:
                page.click('sculta-editor [data-usd]')
            with zipfile.ZipFile(simulation.value.path()) as archive:
                assert b'PhysicsRigidBodyAPI' in archive.read('scene.usda')
                assert len(json.loads(archive.read('semantics.json'))) == 16
            for preset in ['书桌','房间','教学楼','雨棚']:
                page.select_option('[data-preset]',preset)
                page.wait_for_selector('sculta-editor[data-ready]')
            page.click('sculta-editor [data-add]')
            page.select_option('[data-shape]','sphere')
            page.locator('sculta-editor [type=color]').fill('#22774b')
            page.wait_for_selector('sculta-editor[data-ready]')
            source = page.input_value('sculta-editor textarea')
            assert 'sphere(' in source and 'color=(0.13333,0.46667,0.29412)' in source
            page.click('sculta-editor [data-remove]')
            page.select_option('[data-part]','roof')
            page.wait_for_selector('sculta-editor[data-ready]')
            page.locator('[data-size] input').first.fill('5.25')
            page.wait_for_selector('sculta-editor[data-ready]')
            with page.expect_download() as exported:
                page.click('[data-export]')
            glb = exported.value.path().read_bytes()
            page.fill('#create [name=title]','Sculta test')
            page.check('#create .consent input')
            page.click('#save')
            page.click('#skipMedia')
            page.wait_for_selector('#taskSpace')
            task = page.request.get(url+'/api/tasks').json()[0]
            assert task['sourceEdit'] and task['spaceId'] and task['point'] and task['status']=='review'
            assert page.request.get(url+task['modelUrl']).body()==glb
            with page.expect_download() as server_sim:
                page.click('a[href$="?export=usd"]')
            with zipfile.ZipFile(server_sim.value.path()) as archive:
                assert b'PhysicsCollisionAPI' in archive.read('scene.usda')
            page.click('#evolve')
            page.wait_for_selector('sculta-editor[data-ready]')
            assert page.locator('[data-size] input').first.input_value()=='5.25'
            page.fill('[name=changes]','new version')
            page.locator('[data-size] input').first.fill('5.5')
            page.wait_for_selector('sculta-editor[data-ready]')
            page.check('#evolveForm .consent input')
            page.click('#evolveForm .primary')
            page.click('#skipMedia')
            page.wait_for_selector('#panel :text("v2 · 待审核")')
            page.click('#evolve')
            page.wait_for_selector('sculta-editor[data-ready]')
            assert page.locator('[data-size] input').first.input_value()=='5.5'
            page.click('#back')
            if width>600:
                check_kit(root/'kit',url,page)
            page.close()
            print(f'{width}x{height} Sculta preview, rotation, exact GLB, point and revision OK')
        browser.close()
        assert not errors,errors


if __name__=='__main__':
    script = SERVER.replace('guestHandler(process.argv[1],process.argv[1])',"guestHandler(process.argv[1],'dist')")
    script = script.replace("value.replace('; Secure','')",'value')
    with tempfile.TemporaryDirectory(prefix='oz-sculta-') as root:
        with subprocess.Popen(['node','--input-type=module','-e',script,root],cwd=ROOT,
                              stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
            try:
                exercise(server.stdout.readline().strip(),Path(root))
            finally:
                server.communicate('stop',timeout=10)
