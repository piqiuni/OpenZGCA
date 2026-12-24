"""Read-only local review of the C8 candidate using the staged frontend."""
from pathlib import Path
from io import BytesIO
from PIL import Image, ImageStat, ImageChops
from playwright.sync_api import sync_playwright

build = Path('.local/check-layout')
base = 'http://127.0.0.1:4188/?community=guest#align/c8-f4/AS-56207218'
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    for width in [1360,390]:
        p = browser.new_page(viewport=dict(width=width,height=860))
        p.set_default_timeout(14000)
        def route(r):
            path = r.request.url.split('4188/')[1].split('?')[0]
            if r.request.method!='GET':
                return r.abort()
            if path.startswith('api/'):
                return r.continue_()
            if path.startswith('assets/scene-'):
                raise AssertionError('Campus loaded')
            r.fulfill(path=build/(path or 'index.html'))
        p.route('**/*',route)
        p.on('pageerror',lambda e:print('ERROR',e))
        p.on('console',lambda m:print(m.text[:250]) if m.type=='error' else None)
        p.goto(base)
        try:
            p.locator('.la-layers button').first.wait_for()
            print(width,p.locator('#localAlignment').inner_text()[:400])
            canvas=p.locator('#localAlignment canvas')
            a=Image.open(BytesIO(canvas.screenshot()))
            assert max(ImageStat.Stat(a).stddev)>5
            p.screenshot(path=f'.local/plan-{width}.png')
            p.click('[data-axis]')
            b=Image.open(BytesIO(canvas.screenshot()))
            assert ImageChops.difference(a,b).getbbox()
            p.screenshot(path=f'.local/axes-{width}.png')
            p.click('[data-axis]')
            p.screenshot(path=f'.local/scene-{width}.png')
            p.fill('.la-values [name=y]','1')
            p.click('[data-ground]')
            assert float(p.input_value('.la-values [name=y]'))==0
            p.click('[data-turn]')
        finally:
            print(p.locator('#localAlignment').inner_text()[-280:])
            p.close()
    browser.close()
