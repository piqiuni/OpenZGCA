"""Read-only smoke test. Run with the local server running, Chrome, Pillow and Playwright."""

import io
import os
import tempfile
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

OUT = Path(tempfile.gettempdir())
URL = os.environ.get('OPENZGCA_URL', 'http://127.0.0.1:4188/')


def capture(page, name):
    raw = page.screenshot(path=OUT / f'oz-{name}.png', timeout=90000)
    img = Image.open(io.BytesIO(raw)).convert('RGB')
    w, h = img.size
    center = img.crop((w//6, h//4, w*5//6, h*3//4))
    std = ImageStat.Stat(center).stddev
    print(name, 'RGB std', [round(x, 1) for x in std], flush=True)
    assert max(std) > 10
    return center


def check(browser, width, height, name):
    page = browser.new_page(viewport={'width': width, 'height': height})
    errors = []
    page.on('pageerror', lambda e: (errors.append(str(e)), print(e, flush=True)))
    page.on('console', lambda m: print(m.text[:550], flush=True) if m.type == 'error' else None)
    page.on('request', lambda r: errors.append(r.url) if r.url.startswith('http') and not r.url.startswith(URL) else None)
    page.set_default_timeout(90000)
    page.goto(URL, wait_until='domcontentloaded')
    page.wait_for_selector('#viewport[data-scene=home] canvas')
    initial = capture(page, name)
    page.click('#in')
    page.wait_for_timeout(450)
    changed = capture(page, name + '-zoom')
    assert max(ImageStat.Stat(ImageChops.difference(initial, changed)).mean) > 3
    page.click('#dorm')
    page.wait_for_selector('#viewport[data-scene=dorm] canvas')
    cut = capture(page, name + '-room')
    page.click('[data-mode=full]')
    page.wait_for_timeout(300)
    full = capture(page, name + '-full')
    assert max(ImageStat.Stat(ImageChops.difference(cut, full)).mean) > 3
    page.click('[data-mode=still]')
    capture(page, name + '-still')
    page.click('#campus')
    page.wait_for_selector('#viewport[data-scene=home] canvas')
    page.click('#tasks')
    page.wait_for_selector('.task')
    capture(page, name + '-tasks')
    page.click('#add')
    page.click('#pickPoint')
    page.mouse.click(width * .55, height * .53)
    page.wait_for_selector('#clearPoint')
    capture(page, name + '-form')
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        check(browser, 1400, 900, 'desktop')
        check(browser, 390, 844, 'mobile')
        browser.close()
