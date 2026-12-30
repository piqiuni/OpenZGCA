"""Read-only browser checks for desk examples and local coordinate export."""
import io
import json
import math
from pathlib import Path
import struct
import sys
import tempfile

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

base = (sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:4188').rstrip('/')
temp = Path(tempfile.gettempdir())
template = Path(__file__).resolve().parents[1]/'public/templates/desk-single.glb'


def capture(canvas):
    image = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    assert max(ImageStat.Stat(image).stddev)>8
    return image


def check(page, width):
    page.set_default_timeout(30000)
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('**/api/**',lambda route: route.continue_() if route.request.method=='GET' else route.abort())
    page.goto(base+'/#examples')
    page.locator('.ex-text h3').wait_for()
    if base.startswith('https:'):
        page.locator('.ex-media img').wait_for()
        page.locator('.ex-media img').evaluate('img=>img.decode()')
    page.screenshot(path=temp/f'example-single-{width}.png')
    page.locator('.ex-list button').nth(1).click()
    assert page.locator('.ex-kit').get_attribute('href').endswith('desk-row3.zip')
    page.get_by_role('button',name='定制这款工位').click()
    page.locator('#deskStudio [data-layout=row3][aria-pressed=true]').wait_for()
    page.locator('#deskStudio [data-close]').click()
    page.evaluate("location.hash='align'")
    page.locator('#localAlignment[open]').wait_for()
    dialog = page.locator('#localAlignment')
    dialog.locator('[data-floor]').select_option('c8-f4')
    canvas = dialog.locator('canvas')
    capture(canvas)
    page.screenshot(path=temp/f'align-floor-{width}.png')
    dialog.locator('input[type=file]').set_input_files(template)
    dialog.locator('.la-layers button').first.wait_for()
    top = capture(canvas)
    box = canvas.bounding_box()
    x,y = box['x']+box['width']*.5,box['y']+box['height']*.5
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+45,y+15,steps=4)
    page.mouse.up()
    assert float(dialog.locator('[name=x]').input_value())>-57
    dialog.locator('[data-3d]').click()
    assert max(ImageStat.Stat(ImageChops.difference(top,capture(canvas))).mean)>2
    dialog.locator('[name=yaw]').fill('32')
    dialog.locator('[name=y]').fill('0.2')
    page.screenshot(path=temp/f'align-model-{width}.png')
    dialog.locator('[data-kit]').select_option('row3')
    dialog.locator('.la-layers > div').nth(1).wait_for()
    with page.expect_download() as event:
        dialog.locator('[data-coords]').click()
    fragments = json.loads(event.value.path().read_text())['fragments']
    assert len(fragments)==2 and fragments[0]['spaceId']=='c8-f4'
    assert fragments[0]['yaw']==32 and fragments[0]['height']==.2
    with page.expect_download() as event:
        dialog.locator('[data-merge]').click()
    data = event.value.path().read_bytes()
    assert data.startswith(b'glTF')
    length = struct.unpack_from('<I',data,12)[0]
    nodes = json.loads(data[20:20+length])['nodes']
    for i,f in enumerate(fragments,1):
        node=next(n for n in nodes if n.get('name')==f'Fragment_{i}')
        matrix=node['matrix']
        assert matrix[12:15]==[f['point'][0],f['height'],f['point'][1]]
        assert math.isclose(matrix[0],math.cos(math.radians(f['yaw']))*f['scale'])
    dialog.locator('[name=x]').fill('200')
    assert dialog.locator('[data-copy]').is_disabled()
    dialog.locator('[data-close]').click()
    assert not errors,errors
    print(width,'gallery, placement, rotation, JSON and GLB agree')


with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    errors=[]
    for width,height in [(1440,900),(390,844)]:
        page=browser.new_page(viewport=dict(width=width,height=height))
        check(page,width)
        page.close()
    browser.close()
