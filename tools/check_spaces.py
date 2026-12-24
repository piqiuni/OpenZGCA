"""Check the local spatial contribution workflow without touching community data."""

import io
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
from check_claims import claim
from check_tasks import SERVER


def finish_calibration(page):
    page.wait_for_selector('#calibrationForm')
    page.wait_for_selector('#viewport[data-preview=ready]')
    page.click('#calibrationForm .primary')
    page.wait_for_selector('#calibrationDone')
    page.click('#calibrationDone')
    page.wait_for_selector('.task')
    page.locator('.task').first.click()
    page.wait_for_selector('#taskSpace')


def exercise(url):
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        for width, height in [(1440, 900), (390, 844)]:
            page = browser.new_page(viewport=dict(width=width, height=height), has_touch=width < 600)
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.set_default_timeout(60000)

            page.goto(url + '#spaces/c2-f3')
            page.wait_for_selector('.sp-plane [data-item="c2-f3-r001"]')
            assert page.locator('.sp-plane [data-item]').count() == 99
            assert page.locator('#atlas [data-op="firstPerson"]').count() == 1
            page.select_option('#atLayer', 'issues')
            assert '待处理' in page.inner_text('#atLegend')
            page.select_option('#atLayer', 'source')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
            page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-plan-{width}.png')
            page.click('[title="三维体块"]')
            canvas = page.locator('.sp-model canvas')
            before = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
            assert len(before.getcolors(1000000)) > 20
            rect = canvas.bounding_box()
            x, y = rect['x'] + rect['width']/2, rect['y'] + rect['height']/2
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + 65, y + 15, steps=6)
            page.mouse.up()
            after = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
            assert ImageChops.difference(before, after).getbbox()
            page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-blocks-{width}.png')
            page.click('[title="二维平面"]')
            page.click('#atLevels [data-space="c2-f4"]')
            page.locator('.sp-plane [data-item="c2-f4-r001"] polygon').click()
            page.click('[data-op="model"]')
            assert page.input_value('#create [name=kind]') == '建模'
            assert page.input_value('#create [name=scope]') == 'interior'
            assert page.input_value('#create [name=spaceId]') == 'c2-f4-r001'
            page.click('#back')
            page.click('[data-op="correct"]')
            page.mouse.click(x, y)
            assert '纠错点' in page.inner_text('#atMeasure')
            page.fill('#atForm textarea', '模板待校验')
            page.click('#atForm .primary')
            page.locator('[data-proposal]').first.click()
            page.click('[data-op="resolve"]')
            page.locator('[data-proposal]').first.click()
            page.click('[data-op="reopen"]')
            page.wait_for_selector('#atDetail [data-op="correct"]')
            if width < 600:
                page.click('[data-op="directory"]')
            page.click('#atList [data-space="c7"]')
            page.wait_for_selector('.sp-model canvas:visible')
            assert page.locator('.sp-floors button').count()==4
            level = 3 if width > 600 else 4
            page.click(f'.sp-floors [data-id=c7-f{level}]')
            page.wait_for_selector('.sp-plane:visible')
            page.click('[data-op="add"]')
            page.click('[title="矩形"]')
            page.mouse.move(x-30, y-22)
            page.mouse.down()
            page.mouse.move(x+38, y+32, steps=4)
            page.mouse.up()
            assert '4 个顶点' in page.inner_text('#atMeasure')
            page.fill('#atForm [name=name]', '测试单元')
            page.click('#atForm .primary')
            page.locator('#atDetail [data-proposal]').first.click()
            page.click('[data-op="accept"]')
            page.wait_for_selector('#atDetail [data-op="add"]')
            assert '测试单元' in page.inner_text('#atPath')
            page.reload()
            page.wait_for_selector('#atDetail [data-op="task"]')
            assert '测试单元' in page.inner_text('#atPath')
            page.click('[data-op="task"]')
            page.fill('#create [name=title]', '房间测量')
            page.click('#save')
            assert '测试单元' in page.inner_text('#taskSpace')
            page.click('#taskSpace')
            page.wait_for_selector('#atDetail [data-task]')
            assert '房间测量' in page.inner_text('#atDetail')
            page.click('[data-op="edit"]')
            page.fill('#atForm [name=name]', '更名后单元')
            page.click('#atForm .primary')
            page.locator('[data-proposal]').first.click()
            page.click('[data-op="accept"]')
            page.wait_for_selector('#atDetail [data-op="add"]')
            assert '更名后单元' in page.inner_text('#atPath')
            page.locator('[data-proposal]').first.click()
            page.click('[data-op="restore"]')
            page.locator('[data-proposal]').first.click()
            page.click('[data-op="accept"]')
            page.wait_for_selector('#atDetail [data-op="add"]')
            assert '测试单元' in page.inner_text('#atPath')
            assert 'v3' in page.inner_text('#atDetail')
            if width < 600:
                page.click('[data-op="directory"]')
            page.click('#atList [data-space="c3"]')
            page.context.grant_permissions(['clipboard-write', 'clipboard-read'])
            page.click('[data-op="viewPrompt"]')
            page.wait_for_selector('#kitDialog[open]')
            text = page.input_value('#kitText')
            assert 'asset-v1.txt' in text and 'c3-dorm-v1.txt' not in text
            assert page.get_attribute('#kitGuide','href') == '/templates/asset-v1.txt'
            assert page.get_attribute('#kitDownload','href') == '/templates/asset-v1.zip'
            assert not page.locator('#advancedKit').count()
            page.click('#kitCopy')
            name = '西侧入口' if width > 600 else '东侧入口'
            claim(page, name, '补充入口和走廊的建模')
            page.evaluate("navigator.clipboard.writeText('')")
            page.click('[data-op="codex"]')
            page.locator('#claimList article').filter(has_text=name).locator('[data-claim-op=resume]').click()
            page.wait_for_selector('#claimDialog[open]', state='hidden')
            page.wait_for_function('async () => Boolean(await navigator.clipboard.readText())')
            page.wait_for_selector('#toast:has-text("提示词已复制")')
            copied = page.evaluate('navigator.clipboard.readText()')
            assert name in copied and '同意上传' in copied
            page.click('[data-op="dorm"]')
            page.wait_for_selector('#viewport[data-scene=dorm]')
            page.click('#dormView')
            page.wait_for_selector('#kitDialog[open]')
            assert 'c3-dorm-v1.txt' in page.input_value('#kitText')
            page.keyboard.press('Escape')
            with page.expect_download() as download:
                page.click('.kit-actions a')
            assert download.value.suggested_filename == 'c3-dorm-v1.zip'
            page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-kit-{width}.png')
            page.click('#dormMap')
            page.click('[data-op="template"]')
            assert page.is_checked('[name=templateId]')
            page.fill('#atForm [name=name]', '匿名户型')
            page.fill('#atForm [name=floorLevel]', '3')
            page.locator('.sp-plane').click()
            assert '23.50' in page.inner_text('#atMeasure')
            points = page.get_attribute('.sp-draft', 'points')
            page.locator('#atAngle').press('ArrowRight')
            assert points != page.get_attribute('.sp-draft', 'points')
            page.click('#atForm .primary')
            page.locator('[data-proposal]').first.click()
            assert 'C3 宿舍模板' in page.inner_text('#atDetail')
            page.click('#campus')
            assert page.is_hidden('#atlas')
            page.close()

            model = browser.new_page(viewport=dict(width=width, height=height), has_touch=width < 600)
            model.on('pageerror', lambda err: errors.append(str(err)))
            model.set_default_timeout(60000)
            model.goto(url + '#spaces/zone-c')
            model.wait_for_selector('#atDetail [data-op="spot"]')
            model.click('[data-op="spot"]')
            model.locator('.sp-plane').click()
            model.wait_for_selector('#atDetail [data-op="modelMode"]')
            assert model.locator('#atDetail [data-op="revisionMode"]').count() == 1
            space_name = model.inner_text('#spotTitle')
            model.click('#atDetail [data-op="modelMode"]')
            assert model.input_value('#create [name=kind]') == '建模'
            assert model.input_value('#create [name=scope]') == 'exterior'
            assert model.input_value('#create [name=spaceId]')
            assert '已选点' in model.inner_text('#pickPoint')
            assert model.get_attribute('#create [name=files]', 'accept') == '.glb,.blend'
            if width > 600:
                model.fill('#create [name=title]', '室外区域模型回归')
                model.set_input_files('#create [name=files]', 'public/dorm/room.glb')
                model.click('#save')
                finish_calibration(model)
                assert space_name in model.inner_text('#taskSpace')
                assert '已选点' in model.inner_text('#locate')
                model.click('#taskSpace')
                model.wait_for_selector('#atPath')
                model.click('#atPath button:first-child')
                model.wait_for_selector('#atDetail [data-op="spot"]')
                model.click('[data-op="spot"]')
                model.locator('.sp-plane').click()
                model.wait_for_selector('#atDetail [data-op="revisionMode"]')
                model.click('#atDetail [data-op="revisionMode"]')
                assert model.input_value('#create [name=sourceEdit]') == '1'
                assert model.locator('#create [name=scope] option[value=interior]').evaluate('option => option.disabled')
                assert model.input_value('#create [name=kind]') == '建模'
                assert model.input_value('#create [name=scope]') == 'exterior'
                assert '已选点' in model.inner_text('#pickPoint')
                model.fill('#create [name=title]', '室外源模型修订回归')
                model.set_input_files('#create [name=files]', 'public/dorm/room.glb')
                model.click('#save')
                try:
                    finish_calibration(model)
                except Exception as error:
                    raise AssertionError(model.inner_text('#toast') or model.inner_text('#panel')) from error
                assert '源模型修订' in model.inner_text('#panel')
                model.click('#align')
                model.wait_for_selector('#alignment')
                model.wait_for_function("!document.querySelector('#alignment .primary')?.disabled", timeout=60000)
                model.click('#alignment .primary')
                model.wait_for_selector('#taskSpace')
                model.click('[data-action="approve"]')
                model.wait_for_function("document.getElementById('viewport')?.dataset.sourcePatches > 0", timeout=60000)
                model.screenshot(path=Path(tempfile.gettempdir()) / f'oz-source-{width}.png')
                model.click('[data-action="withdraw"]')
                model.wait_for_function("document.getElementById('viewport')?.dataset.sourcePatches === '0'", timeout=60000)
            model.close()
            print(f'{width}x{height} OK')
        browser.close()
        assert not errors, errors


if __name__ == '__main__':
    script = SERVER
    with tempfile.TemporaryDirectory(prefix='openzgca-spaces-') as root:
        with subprocess.Popen(['node', '--input-type=module', '-e', script, root],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                exercise(server.stdout.readline().strip())
            finally:
                server.communicate('stop', timeout=10)
