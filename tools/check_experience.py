"""Read-only Chrome checks against a production build on the local server."""

import sys
from playwright.sync_api import sync_playwright
from check_viewer import capture
from PIL import ImageChops, ImageStat


def check(browser, url, width, height):
    mobile = width < 600
    page = browser.new_page(viewport=dict(width=width, height=height), device_scale_factor=2 if mobile else 1,
                            has_touch=mobile, reduced_motion='reduce')
    if mobile:
        page.add_init_script("Object.defineProperty(navigator, 'deviceMemory', {value: 4})")
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request', lambda r: requests.append(r.url))
    page.set_default_timeout(60000)
    page.goto(url)
    page.wait_for_selector('#viewport[data-scene=home] canvas')
    if mobile:
        assert page.eval_on_selector('#viewport canvas', 'c => c.width === c.clientWidth')
    page.wait_for_function("""performance.getEntriesByType('resource')
        .some(r => r.name.includes('contextDeferred'))""")
    first, district = page.evaluate("""[
        performance.getEntriesByName('openzgca:scene:home')[0].startTime,
        performance.getEntriesByType('resource').find(r => r.name.includes('contextDeferred')).startTime
    ]""")
    assert first <= district, (first, district)
    assert page.locator('.nav-channels .nav-dd > button').all_text_contents() == ['World', 'Studio', 'Play', 'Lab']
    page.wait_for_timeout(1200)
    print(width, 'scene/district ms', round(first), round(district),
          'requests', len(requests), 'webp', sum(s.endswith('.webp') for s in requests), flush=True)
    assert page.locator('#thumbs img:not([src])').count()
    initial = capture(page, f'{width}-baseline')
    page.focus('#viewport')
    page.keyboard.press('ArrowRight')
    page.wait_for_timeout(350)
    moved = capture(page, f'{width}-keyboard')
    assert max(ImageStat.Stat(ImageChops.difference(initial, moved)).mean) > 2
    page.keyboard.press('0')
    page.eval_on_selector('#thumbs', 'el => el.scrollLeft = el.scrollWidth')
    page.wait_for_function("document.querySelector('#thumb-dorm img').naturalWidth > 0")
    page.evaluate("""() => {
      window.insertions = 0
      new MutationObserver(ms => ms.forEach(m => window.insertions += m.addedNodes.length))
        .observe(document.querySelector('#results'), {childList:true})
    }""")
    page.click('#search')
    count = page.locator('#results button').count()
    print('search insertions/rows', page.evaluate('insertions'), count, flush=True)
    assert page.evaluate('insertions') == count > 0
    page.fill('#search', '公寓')
    assert '公寓' in page.locator('#results button').first.inner_text()
    assert '宿舍' in page.locator('#results').inner_text()
    page.fill('#search', '宿舍')
    assert '宿舍' in page.locator('#results button').first.inner_text()
    page.dispatch_event('#search', 'keydown', {'key': 'Enter', 'isComposing': True})
    assert page.is_visible('#results')
    page.keyboard.press('ArrowDown')
    assert page.locator('#results button:focus').count() == 1
    page.keyboard.press('Escape')
    assert page.is_hidden('#results') and page.locator('#search:focus').count()
    page.keyboard.press('ArrowDown')
    page.evaluate("""() => {
      Object.defineProperty(document, 'hidden', {configurable:true, value:true})
      document.dispatchEvent(new Event('visibilitychange'))
    }""")
    page.keyboard.press('Enter')
    page.wait_for_function("document.querySelector('#place').textContent.includes('宿舍')")
    assert not page.locator('#viewport[data-scene=dorm]').count()
    page.evaluate("""() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    }""")
    page.wait_for_selector('#viewport[data-scene=dorm] canvas')
    page.click('#spaces')
    page.click('[data-at-view=tasks]')
    page.click('[data-board-op=new]')
    page.wait_for_selector('#create')
    assert page.locator('#browse').count() == 1
    assert page.eval_on_selector('#create', 'f => f.scrollWidth <= f.clientWidth')
    field = page.locator('#create [name=files]')
    field.evaluate('''el => {
      const files = new DataTransfer()
      files.items.add(new File([new Uint8Array(33 * 1024 * 1024)], 'large.glb'))
      el.files = files.files
      el.dispatchEvent(new Event('change', {bubbles:true}))
    }''')
    assert field.get_attribute('aria-invalid') == 'true'
    assert field.get_attribute('aria-errormessage') == 'createFileSummary'
    assert '不能超过 32 MiB' in page.inner_text('#createFileSummary')
    field.set_input_files([])
    assert field.get_attribute('aria-invalid') == 'false'
    assert not field.get_attribute('aria-errormessage')
    page.click('#browseTasks')
    page.wait_for_selector('#taskSearch')
    print(width, 'upload limits and task navigation OK', flush=True)
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4173/'
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        for size in [(1280, 720), (390, 844)]:
            check(chrome, base, *size)
        chrome.close()
