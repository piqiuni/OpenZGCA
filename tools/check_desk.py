"""Check the studio and its contribution handoff without writing to the server."""
from io import BytesIO
from pathlib import Path
from tempfile import gettempdir
import json
import struct
import sys

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


def check(browser, base, width, height):
    page = browser.new_page(viewport={'width': width, 'height': height})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/api/**', lambda route: route.continue_() if route.request.method == 'GET' else route.abort())
    page.set_default_timeout(90000)
    page.goto(base + ('#desk' if '?' in base else '/#desk'))
    studio = page.locator('#deskStudio')
    ready = studio.locator('[data-submit]:enabled')
    ready.wait_for()

    def pixels():
        canvas = studio.locator('canvas')
        image = Image.open(BytesIO(canvas.screenshot())).convert('RGB')
        assert min(ImageStat.Stat(image).stddev) > 8
        return image

    before = pixels()
    page.screenshot(path=Path(gettempdir()) / f'openzgca-desk-{width}.png')
    changes = [('chairLift','8'),('backTilt','24'),('armLift','10'),('footrestSlide','32'),
               ('monitorLift','12'),('monitorSide','-30'),('monitorDepth','12'),('monitorTilt','-18')]
    current = before
    for key,value in changes:
        assert studio.locator(f'[name={key}]').is_enabled()
        studio.locator(f'[name={key}]').fill(value)
        changed = pixels()
        assert min(ImageStat.Stat(ImageChops.difference(current, changed)).mean) > .03, key
        current = changed
    assert min(ImageStat.Stat(ImageChops.difference(before, current)).mean) > .1
    if base.startswith('https://'):
        assert studio.locator('[data-save]').inner_text() == '登录保存'
    studio.locator('[data-tab=objects]').click()
    assert studio.locator('[data-add]:visible').count() == 36
    assert studio.locator('[data-add=mouse] span').evaluate("""async el => {
        const image = new Image()
        image.src = getComputedStyle(el).backgroundImage.slice(5,-2)
        await image.decode()
        return image.width === 1152
    }""")
    empty = pixels()
    for key in ['keyboard','mouse','lamp','plant','mug']:
        studio.locator(f'[data-add={key}]').click()
    assert min(ImageStat.Stat(ImageChops.difference(empty,pixels())).mean) > .2
    page.screenshot(path=Path(gettempdir()) / f'openzgca-items-{width}.png')
    studio.locator('[data-tab=settings]').click()
    studio.locator('[data-finish=desktopColor]').nth(2).click()
    studio.locator('[name=chair]').uncheck()
    assert studio.locator('[name=chairAngle]').is_disabled()
    assert studio.locator('[name=chairLift]').is_disabled()
    assert studio.locator('[name=armLift]').is_disabled()
    assert studio.locator('[name=footrestSlide]').is_disabled()
    assert studio.locator('[name=monitorTilt]').is_enabled()
    assert studio.locator('[name=monitorSide]').is_enabled()
    assert min(ImageStat.Stat(ImageChops.difference(before, pixels())).mean) > 1
    studio.locator('[data-layout=row3]').click()
    ready.wait_for()
    assert studio.locator('[download]').get_attribute('href').endswith('/desk-row3.zip')
    pixels()
    page.screenshot(path=Path(gettempdir()) / f'openzgca-row3-{width}.png')
    with page.expect_download() as download:
        studio.locator('[data-export]').click()
    data = download.value.path().read_bytes()
    assert data.startswith(b'glTF')
    length = struct.unpack_from('<I', data, 12)[0]
    nodes = json.loads(data[20:20+length])['nodes']
    assert sum(n.get('name', '').startswith('StationRoot_') for n in nodes) == 3
    assert sum(n.get('name', '').startswith('Accessory_') for n in nodes) == 5
    names = [n.get('name', '') for n in nodes]
    assert not any(name.startswith('Chair') for name in names)
    assert sum(name.startswith('Carbon_Monitor') for name in names) == 3
    assert sum(name.startswith('Silver_Monitor') for name in names) == 3
    page.reload()
    ready.wait_for()
    assert not studio.locator('[name=chair]').is_checked()
    assert studio.locator('[data-layout=row3]').get_attribute('aria-pressed') == 'true'
    ready.click()
    form = page.locator('#create')
    form.wait_for()
    assert form.locator('[name=files]').evaluate('el => el.files[0].name') == 'desk-row3.glb'
    assert form.locator('[name=scope]').input_value() == 'interior'
    assert not form.locator('[name=privacyConfirmed]').is_checked()
    assert not errors, errors
    print(f'{width}x{height}: preview, changes, {len(data)} byte GLB, draft and private form OK')
    page.close()


if __name__ == '__main__':
    base = sys.argv[1].rstrip('/') if len(sys.argv) > 1 else 'http://127.0.0.1:4188'
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        for width, height in [(1440, 900), (390, 844)]:
            check(browser, base, width, height)
        browser.close()
