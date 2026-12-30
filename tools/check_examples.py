"""Read-only campus and gallery checks, including a browser-local model fixture."""
import io
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

dest = Path(tempfile.gettempdir())
base = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:4188/'


def shot(locator):
    image = Image.open(io.BytesIO(locator.screenshot())).convert('RGB')
    assert max(ImageStat.Stat(image).stddev)>10
    return image


def check(page, width):
    page.goto(base+'#examples')
    page.wait_for_selector('#examplesDialog[open]')
    page.wait_for_selector('.ex-list button:nth-child(3)')
    for i in [0,1,3,4,2]:
        page.locator('.ex-list button').nth(i).click()
        page.evaluate('Promise.all([...document.querySelectorAll(".ex-content img")].map(img=>img.decode()))')
        assert page.evaluate('document.querySelector("#examplesDialog").scrollWidth <= document.querySelector("#examplesDialog").clientWidth')
    slider = page.locator('.ex-compare input')
    slider.press('Home')
    before = shot(page.locator('.ex-compare'))
    slider.press('End')
    after = shot(page.locator('.ex-compare'))
    assert max(ImageStat.Stat(ImageChops.difference(before,after)).mean)>5
    slider.press('Home')
    slider.click()
    page.screenshot(path=dest/f'oz-gallery-{width}.png')
    page.keyboard.press('Escape')
    page.wait_for_selector('#viewport[data-scene=home]')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.click('#labels')
    canvas = page.locator('#viewport canvas')
    initial = shot(canvas)
    page.mouse.move(width*.46,340)
    page.mouse.down(button='middle')
    page.mouse.move(width*.46+80,375,steps=3)
    page.mouse.up(button='middle')
    assert max(ImageStat.Stat(ImageChops.difference(initial,shot(canvas))).mean)>3
    page.click('#spaces')
    page.click('[title="三维体块"]')
    plan = page.locator('.sp-model canvas')
    page.wait_for_load_state('networkidle')
    assert len(shot(plan).getcolors(1000000))>100
    page.screenshot(path=dest/f'oz-environment-{width}.png')
    page.click('[title="二维平面"]')
    page.locator('.sp-plane [data-item=c3] polygon').click()
    page.wait_for_selector('.sp-model canvas:visible')
    assert page.locator('.sp-floors button').count()==6
    shot(plan)
    page.screenshot(path=dest/f'oz-levels-{width}.png')
    print(width,'campus, gallery and floors OK',flush=True)


def fixture(page):
    import trimesh
    data = trimesh.creation.box(extents=[9,14,9]).export(file_type='glb')
    task = dict(id='demo',title='示例楼',kind='建模',scope='exterior',openSource=True,status='done',
                point=dict(target=[-57,7,-165],orbit=[.3,.7,50]),modelUrl='/api/files/demo/result',
                transform=dict(scale=1,yaw=0,lift=0))
    page.route('**/api/files/demo/result',lambda r:r.fulfill(body=data,content_type='model/gltf-binary'))
    page.route('**/api/tasks',lambda r:r.fulfill(json=[task,dict(task,title='未完成',status='open'),
        dict(task,title='私有',scope='interior'),dict(task,title='未公开',openSource=False)]))
    page.goto(base + '#examples')
    page.wait_for_selector('#examplesDialog[open]')
    page.locator('.ex-list button:has-text("示例楼")').click()
    page.wait_for_selector('.ex-text h3:text("示例楼")')
    page.wait_for_selector('.ex-compare:not([hidden])')
    assert page.locator('.ex-list button').count()==6
    assert page.locator('.ex-compare img').first.get_attribute('src').startswith('data:image')
    slider = page.locator('.ex-compare input')
    slider.press('Home')
    before=shot(page.locator('.ex-compare'))
    slider.press('End')
    after=shot(page.locator('.ex-compare'))
    assert max(ImageStat.Stat(ImageChops.difference(before,after)).mean)>3
    page.screenshot(path=dest/'oz-gallery-fixture.png')
    print('approved model comparison OK',flush=True)


with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    errors=[]
    for width,height in [(1440,900),(390,844)]:
        page=browser.new_page(viewport=dict(width=width,height=height),has_touch=width<600)
        page.set_default_timeout(60000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        check(page,width)
        if width==1440 and base.startswith('http://127.0.0.1:'):
            fixture(page)
        page.close()
    browser.close()
    assert not errors,errors
