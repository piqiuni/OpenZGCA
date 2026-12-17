"""Use the production studio with temporary accounts and two browser profiles."""
import json
import shutil
import subprocess
import sys
import tempfile
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

from check_c3kit import ROOT, SERVER


def validate_export(page):
    with page.expect_download(timeout=45000) as download:
        page.click('[data-export]')
    path = download.value.path()
    data = path.read_bytes()
    subprocess.run(['node','--input-type=module','-e',"""
        import {validateGLB} from './server/model.js'
        import fs from 'node:fs'
        const file = new File([fs.readFileSync(process.argv[1])],'desk.glb')
        console.log(file.size,await validateGLB(file))
    """,str(path)],check=True)
    nodes = json.loads(data[20:20+int.from_bytes(data[12:16],'little')])['nodes']
    return [node for node in nodes if node.get('name','').startswith('Accessory_')]


def run(browser, url):
    errors = []

    def studio(width, height):
        page = browser.new_page(viewport=dict(width=width, height=height))
        page.set_default_timeout(20000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url+'/#desk')
        page.wait_for_selector('[data-submit]:enabled')
        return page

    def auth(page, register=False):
        page.click('[data-save]')
        if register:
            page.click('.account-dialog [value=register]')
            page.fill('[name=confirmation]', 'temporary-only')
        page.fill('.account-dialog [name=username]', '工位测试')
        page.fill('.account-dialog [name=password]', 'temporary-only')
        with page.expect_navigation():
            page.click('.account-dialog [type=submit]')
        page.wait_for_selector('[data-library]:visible:enabled')

    def pixels(page):
        return Image.open(BytesIO(page.locator('#deskStudio canvas').screenshot())).convert('RGB')

    page = studio(1440, 900)
    page.click('[data-tab=objects]')
    before = pixels(page)
    for key in ['keyboard','mouse','mug','plant','robot','pencils','clock']:
        page.click(f'[data-add={key}]')
        assert not page.inner_text('.ds-warning')
    page.select_option('[data-placed]', '0')
    after = pixels(page)
    assert min(ImageStat.Stat(ImageChops.difference(before,after)).mean) > .2
    shot = Path(tempfile.gettempdir())
    page.screenshot(path=shot/'oz-objects-1440.png')
    canvas = page.locator('#deskStudio canvas').bounding_box()
    x, y = canvas['width']*.49, canvas['height']*.665
    old = page.input_value('[data-adjust=x]')
    page.mouse.move(x, y+canvas['y'])
    page.mouse.down()
    page.mouse.move(x+65, y+canvas['y'], steps=4)
    page.mouse.up()
    assert old != page.input_value('[data-adjust=x]'), 'keyboard drag'
    page.fill('[data-adjust=angle]', '25')
    assert '重叠' in page.inner_text('.ds-warning')
    page.fill('[data-adjust=x]', '-5')
    page.fill('[data-adjust=angle]', '5')
    assert not page.inner_text('.ds-warning')
    page.click('[data-copy]')
    page.click('[data-remove]')
    assert page.locator('[data-placed] option').count()==8
    auth(page, True)
    if not page.locator('.ds-library').is_visible():
        page.click('[data-save]')
    page.fill('.ds-library input','窗口左侧')
    page.click('.ds-library [value=new]')
    page.wait_for_selector('.ds-library',state='hidden')
    page.click('[data-tab=objects]')
    assert page.locator('[data-placed] option').count()==8
    page.reload()
    page.click('[data-save]:enabled')
    assert page.locator('.ds-library [value=update]').is_visible()
    assert page.input_value('.ds-library input')=='窗口左侧'
    page.close()
    print('Desktop: objects, pixels, drag, login carry and private save OK')

    mobile = studio(390,844)
    auth(mobile)
    if mobile.locator('.ds-library').is_visible():
        mobile.click('.ds-library .panelTitle button')
    mobile.click('[data-library]')
    mobile.click('.ds-list strong:text("窗口左侧")')
    mobile.wait_for_selector('[data-submit]:enabled')
    mobile.click('[data-tab=objects]')
    mobile.select_option('[data-placed]', '0')
    assert mobile.input_value('[data-adjust=angle]')=='5'
    assert min(ImageStat.Stat(pixels(mobile)).stddev)>8
    mobile.screenshot(path=shot/'oz-objects-390.png')
    mobile.click('[data-tab=settings]')
    mobile.click('[data-layout=row3]')
    mobile.wait_for_selector('[data-submit]:enabled')
    mobile.click('[data-tab=objects]')
    mobile.click('[data-seat="1"]')
    mobile.click('[data-add=lamp]')
    mobile.click('[data-save]')
    mobile.click('.ds-library [value=update]')
    mobile.wait_for_selector('.ds-library',state='hidden')
    items = validate_export(mobile)
    assert len(items)==8 and next(n for n in items if n['name']=='Accessory_lamp')['matrix'][12]>.75
    mobile.click('[data-library]')
    mobile.on('dialog',lambda d:d.accept())
    mobile.click('.ds-list button[title]')
    mobile.wait_for_selector('.ds-list:text("暂无已保存的工位")')
    assert not errors,errors
    mobile.close()
    print('Mobile: new session, restore, right seat, update, GLB and delete OK')

    full = studio(1280,800)
    full.click('[data-layout=row3]')
    full.wait_for_selector('[data-submit]:enabled')
    full.evaluate("""() => {
        const key = 'openzgca.desk.v1', design = JSON.parse(localStorage.getItem(key))
        for (const seat of [-1,0,1]) {
            for (const x of [-50,-30,-10,10,30,50]) {
                for (const z of [8,27]) design.items.push({type:'flowers',color:'#488795',x,z,seat,angle:0})
            }
        }
        design.laptop = design.display = design.portrait = false
        localStorage.setItem(key,JSON.stringify(design))
    }""")
    full.reload()
    full.wait_for_selector('[data-submit]:enabled')
    full.click('[data-tab=objects]')
    full.click('[data-add=mouse]')
    assert '36' in full.inner_text('.ds-warning')
    assert len(validate_export(full))==36
    full.close()
    assert not errors,errors
    print('Full row: 36 flower vases, item limit and GLB validation OK')


if __name__=='__main__':
    build = ROOT/(sys.argv[1] if len(sys.argv)>1 else '.local/desk-build')
    with tempfile.TemporaryDirectory() as folder:
        shutil.copytree(build,folder,dirs_exist_ok=True)
        server = SERVER.replace("value.replace('; Secure','')", 'value')
        process = subprocess.Popen(['node','--input-type=module','-e',server,folder],cwd=ROOT,
                                   stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            with sync_playwright() as pw:
                chrome = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
                run(chrome,process.stdout.readline().strip())
                chrome.close()
        finally:
            process.communicate('stop\n',timeout=15)
