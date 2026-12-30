"""Playwright integration checks for the public Play routes and starter gallery."""
import io
import json
import sys
from pathlib import Path
from zipfile import ZipFile

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


def pixels(canvas):
    image = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    assert max(ImageStat.Stat(image).stddev) > 8, 'blank canvas'
    return image


def check(browser, base, width, height):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=width < 600)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text[:300]) if msg.type == 'error' else None)
    page.set_default_timeout(15000)
    page.goto(base + '#play/templates', wait_until='domcontentloaded')
    page.wait_for_selector('.zg-flight.ready', timeout=60000)
    shared = page.locator('.zg-flight canvas').element_handle()
    page.click('.game-expand')
    page.wait_for_selector('.game-focus')
    page.click('.game-tune')
    page.wait_for_selector('.game-tuning[open]')
    page.keyboard.press('Escape')
    page.wait_for_selector('.game-focus .game-root[data-state=running]')
    page.click('.zg-flight-tools button:first-child')
    page.wait_for_selector('.zg-flight-tools button[title="切换跟拍"]')
    page.keyboard.press('Escape')
    page.wait_for_selector('.game-focus', state='detached')
    keys = page.locator('#gameCatalog option').evaluate_all('nodes => nodes.map(n => n.value)')
    assert len(set(keys)) == 12
    for key in keys:
        if not page.locator(f'.game-root[data-game="{key}"]').count():
            if width < 600:
                page.select_option('#gameCatalog select', key)
            else:
                page.click(f'#gameCatalog a[href="#play/{key}"]')
        game = page.locator(f'.game-root[data-game="{key}"]')
        game.locator('canvas,button').first.wait_for(timeout=60000)
        if key in ('treasure-hunt', 'race', 'sandbox-3d'):
            game.locator('.zg-flight.ready[data-model="zgca"]').wait_for(timeout=60000)
        page.wait_for_function('''() => Array.from(document.querySelectorAll('.game-root img')).every(i=>i.naturalWidth>0)''')
        page.evaluate('document.fonts.ready')
        assert page.locator('#featurePage').evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (width, key, 'overflow')
        if key in ('quiz', 'memory', 'treasure-hunt', 'runner', 'story'):
            page.screenshot(path=f'.local/sdk-{key}-{width}.png')
        if key == 'quiz':
            assert shared.evaluate("canvas => canvas.parentElement?.id === 'viewport'")
            page.click('#playPause')
            before = game.locator('.zg-head span').inner_text()
            page.wait_for_timeout(1100)
            assert before == game.locator('.zg-head span').inner_text()
            page.click('.round-paused button')
            game.locator('button').first.click()
            page.wait_for_selector('.zg-hit')
            page.click('#playRestartBtn')
            page.wait_for_selector('.zg-quiz button:enabled')
            assert '1 /' in page.inner_text('#playLiveStatus')
        elif key in ('treasure-hunt', 'race', 'sandbox-3d'):
            canvas = game.locator('canvas')
            page.wait_for_function("document.querySelector('.zg-flight-nav span')?.textContent.includes(' m')")
            before = pixels(canvas)
            meter = game.locator('.zg-flight-nav span')
            previous = meter.inner_text()
            if width < 600:
                pad = game.locator('.zg-flight-pad').bounding_box()
                page.mouse.move(pad['x']+pad['width']/2, pad['y']+pad['height']/2)
                page.mouse.down()
                page.mouse.move(pad['x']+pad['width']/2, pad['y'])
            else:
                page.keyboard.down('ArrowUp')
            page.wait_for_function("old => document.querySelector('.zg-flight-nav span').textContent !== old", arg=previous)
            page.wait_for_timeout(400)
            page.mouse.up() if width < 600 else page.keyboard.up('ArrowUp')
            diff = ImageChops.difference(before, pixels(canvas))
            assert max(ImageStat.Stat(diff).mean) > 1, (width, key, 'no motion')
        elif key in ('arcade','runner'):
            canvas = game.locator('canvas')
            before = pixels(canvas)
            game.locator('.zg-start').click()
            page.wait_for_timeout(900)
            assert ImageChops.difference(before, pixels(canvas)).getbbox()
        else:
            game.locator('button:enabled').first.click()
        page.click('.game-tune')
        dialog = page.locator('.game-tuning[open]')
        assert dialog.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        title = dialog.locator('[name=title]')
        original = title.input_value()
        title.fill('试玩 ' + key)
        if key == 'quiz':
            dialog.locator('[name=seconds]').fill('120')
            dialog.locator('[name=shuffle]').uncheck()
            dialog.locator('textarea').fill('验证新题干')
        if key == 'treasure-hunt':
            dialog.locator('[name=speed]').fill('48')
            page.screenshot(path=f'.local/tuning-{width}.png')
        if key in ('grid', 'puzzle', 'sandbox-3d'):
            dialog.locator('select').select_option(index=1)
        dialog.locator('[type=submit]').click()
        page.wait_for_function('key => document.querySelector("#playActiveTitle").textContent === "试玩 " + key', arg=key)
        game.locator('canvas,button').first.wait_for(timeout=60000)
        if key in ('treasure-hunt', 'race', 'sandbox-3d'):
            game.locator('.zg-flight.ready[data-model="zgca"]').wait_for(timeout=60000)
            assert shared.evaluate("canvas => canvas === document.querySelector('.zg-flight canvas')")
        if key == 'quiz':
            assert game.locator('.zg-head strong').inner_text() == '验证新题干'
            assert int(game.locator('.zg-head span').inner_text().split()[0]) > 100
        page.wait_for_selector('.game-draft:visible')
        if key == 'grid':
            page.keyboard.press('ArrowUp')
            page.wait_for_selector('.round-finished')
            assert '快递送达' in page.inner_text('.round-finished')
            page.click('.round-finished button')
            page.wait_for_selector('.game-root[data-state=running]')
            assert game.locator('.zg-head span').inner_text() == '0 步'
        if width > 600:
            with page.expect_download() as download:
                page.click('[data-zip]')
            with ZipFile(download.value.path()) as archive:
                for filename in ('index.js', 'game.json', 'README.md'):
                    assert archive.read('my-game/' + filename)
                cfg = json.loads(archive.read('my-game/config.json'))
                assert cfg['title'] == json.loads(archive.read('my-game/game.json'))['title'] == '试玩 ' + key
                if key == 'treasure-hunt':
                    assert cfg['speed'] == 48
            page.click('#gameSource summary')
            page.wait_for_function("document.querySelector('#gameSource pre').textContent.includes('试玩 ')")
            assert json.loads(page.inner_text('#gameSource pre')) == cfg
            page.select_option('#gameSource select', 'index.js')
            page.wait_for_function("document.querySelector('#gameSource pre').textContent.includes('setup')")
        if key == 'quiz':
            page.evaluate("location.hash='play/memory'")
            page.wait_for_selector('.zg-memory')
            assert not page.locator('.game-draft').is_visible()
            page.evaluate("location.hash='play/quiz'")
            page.wait_for_selector('.zg-quiz')
            assert game.locator('.zg-head strong').inner_text() == '验证新题干'
            assert page.inner_text('#playActiveTitle') == '试玩 quiz'
            page.click('#playPause')
            page.click('.game-tune')
            page.keyboard.press('Escape')
            page.wait_for_selector('.game-root[data-state=paused]')
            page.click('.game-tune')
            dialog.get_by_role('button', name='还原游戏名称').click()
            assert title.input_value() == original and dialog.locator('[name=seconds]').input_value() == '120'
            dialog.locator('footer [type=button]').click()
            assert title.input_value() == original
            dialog.locator('[type=submit]').click()
            page.wait_for_selector('.game-root[data-state=running]')
            assert page.inner_text('#playActiveTitle') == original
            assert not page.locator('.game-draft').is_visible()
        assert not errors, (key, errors)
        print(width, key, 'ok', flush=True)
    page.click('.game-tabs a[href="#play"]')
    page.wait_for_selector('.play-dpad')
    for key in ('merge-2048', 'star-miner', 'campus-pairs', 'campus-find'):
        page.click(f'[data-play-id="{key}"]')
        if key.startswith('campus-'):
            frame = page.frame_locator('#gamePreview')
            frame.locator('footer button').click()
            assert frame.locator('section button').count() >= 2
            page.click('#playHtmlOptions summary')
            with page.expect_download() as download:
                page.click('#gameBuilder [type=submit]')
            assert 'data:image/' in download.value.path().read_text(encoding='utf8')
            page.click('#playHtmlOptions summary')
        else:
            pixels(page.locator('.play-canvas'))
            page.keyboard.press('ArrowUp' if key == 'merge-2048' else 'Space')
    page.click('.game-tabs a[href="#play/docs"]')
    page.wait_for_function("document.querySelector('#gameSource pre')?.textContent.includes('create:game')")
    page.click('.game-tabs a[href="#play/pr"]')
    page.wait_for_selector('#playPrPanel')
    check_creator(page, width)
    page.evaluate("location.hash='campus'")
    page.wait_for_selector('#viewport[data-scene=home] canvas', timeout=60000)
    assert shared.evaluate("canvas => canvas === document.querySelector('#viewport canvas')")
    pixels(page.locator('#viewport canvas'))
    page.evaluate("location.hash='play/treasure-hunt'")
    page.wait_for_selector('.zg-flight.ready', timeout=60000)
    page.reload(wait_until='domcontentloaded')
    page.wait_for_selector('.zg-flight.ready', timeout=60000)
    assert page.inner_text('#playActiveTitle') == '试玩 treasure-hunt'
    page.click('.game-tune')
    assert page.input_value('.game-tuning [name=speed]') == '48'
    page.keyboard.press('Escape')
    page.wait_for_selector('.game-root[data-state=running]')
    page.evaluate("location.hash='play/quiz'")
    page.wait_for_selector('.zg-quiz')
    assert page.inner_text('#playActiveTitle') != '试玩 quiz'
    assert not errors, errors
    page.close()
    print(width, 'builtins, docs & contribution ok', flush=True)


def check_creator(page, width):
    panel = page.locator('#playPrPanel')
    text = panel.locator('.creator-result textarea')
    assert 'npm run' not in panel.inner_text()
    assert panel.locator('[name=id] option').count() == 12
    assert '$grill-me' in text.input_value()
    assert page.locator('#featurePage').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    page.screenshot(path=f'.local/creator-{width}.png')
    panel.locator('[name=id]').select_option('story')
    assert 'templates/story' in text.input_value()
    panel.locator('[name=idea]').fill('两条结局')
    panel.locator('[data-mode=custom]').click()
    panel.locator('[name=title]').fill('<b>星光</b>')
    assert '<b>星光</b>' in text.input_value() and '两条结局' not in text.input_value()
    panel.locator('[data-mode=improve]').click()
    panel.locator('[name=focus]').select_option('performance')
    assert '帧耗时' in text.input_value()
    panel.locator('[data-mode=pr]').click()
    assert 'PR 标题' in text.input_value()
    panel.locator('[data-mode=template]').click()
    assert '两条结局' in text.input_value()
    panel.locator('summary').click()
    assert '--template story' in panel.inner_text()
    page.context.grant_permissions(['clipboard-read', 'clipboard-write'])
    panel.locator('[data-prompt-copy]').click()
    page.wait_for_selector('.creator-meta output:not(:empty)')
    assert page.evaluate('navigator.clipboard.readText()').replace('\r\n', '\n') == text.input_value()
    panel.locator('.creator-sample a').click()
    page.wait_for_selector('.zg-story')
    page.click('[data-prompt-copy]')
    page.wait_for_selector('[data-prompt-status]:not(:empty)')
    copied = page.evaluate('navigator.clipboard.readText()').replace('\r\n', '\n')
    assert '$grill-me' in copied and '试玩 story' in copied
    page.click('[data-prompt-edit]')
    page.wait_for_selector('#playPrPanel')
    assert text.input_value() == copied
    panel.locator('[name=carry]').uncheck()
    assert '试玩 story' not in text.input_value()
    page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:null})")
    panel.locator('[data-prompt-copy]').click()
    assert text.evaluate('e => e.selectionEnd - e.selectionStart === e.value.length')
    page.evaluate('delete navigator.clipboard')


if __name__ == '__main__':
    url = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4188/'
    Path('.local').mkdir(exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        for viewport in [(1366, 900), (390, 844)]:
            check(browser, url, *viewport)
        browser.close()
