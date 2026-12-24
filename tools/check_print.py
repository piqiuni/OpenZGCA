"""Exercise print selection and inspect actual browser downloads. No live submissions."""
import io
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
import trimesh as tm


def download(page, target, length):
    page.fill('#printSize', str(length))
    with page.expect_download() as result:
        page.click('#printDownload')
    item = result.value
    assert item.suggested_filename == f'OpenZGCA-{target}-{length}mm.stl'
    mesh = tm.load_mesh(item.path(), file_type='stl')
    assert mesh.is_volume and mesh.body_count == 1
    assert np.allclose(mesh.bounds[0], 0, atol=.001)
    assert abs(mesh.extents.max() - length) < .001
    assert page.inner_text('#printDims') == ' × '.join(f'{d:.1f}' for d in mesh.extents) + ' mm'
    print(target, mesh.extents.round(2), len(mesh.faces), flush=True)
    return mesh


def exercise(page, base, width):
    file = '/api/files/example/mesh'
    task = dict(id='example', title='公开模型', status='done', scope='exterior', openSource=True,
                kind='建模', place='gate', modelUrl=file, files=[dict(url=file, name='mesh.glb', openSource=True)])
    fixture = tm.Scene()
    fixture.add_geometry(tm.creation.box(extents=(3, 1, 2)), transform=np.diag([-1., 1., 1., 1.]))
    rows = [
        task, {**task, 'id':'private', 'scope':'interior'},
        {**task, 'id':'draft', 'status':'review'}, {**task, 'id':'closed', 'openSource':False}]
    for route in ('**/api/tasks','**/api/community/tasks'):
        page.route(route, lambda r: r.fulfill(json=rows))
    model = fixture.export(file_type='glb')
    for route in ('**' + file,'**' + file.replace('/api/','/api/community/',1)):
        page.route(route, lambda r: r.fulfill(body=model, content_type='model/gltf-binary'))
    page.goto(base + '#print/c3-dorm')
    canvas = page.locator('#printStage canvas')
    canvas.wait_for()
    page.wait_for_selector('option[value=task-example]',state='attached')
    assert page.locator('#printModel option').count() == 21
    assert page.input_value('#printModel') == 'c3-dorm'
    assert page.eval_on_selector('#printDialog','d => d.scrollWidth <= d.clientWidth')
    page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-print-{width}.png')
    before = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    pixels = np.asarray(before, dtype=float)
    # Ignore the desaturated grid and its darker centre axes.
    y, x = np.where(pixels[:,:,1] - pixels[:,:,0] > 30)
    assert len(x) > before.width*before.height*.05
    assert x.min() > 0 and x.max() < before.width-1 and y.min() > 0 and y.max() < before.height-1
    rect = canvas.bounding_box()
    x, y = rect['x'] + rect['width']/2, rect['y'] + rect['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+55,y+15,steps=5)
    page.mouse.up()
    after = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    assert ImageChops.difference(before, after).getbbox()
    page.fill('#printSize', '0')
    assert page.is_disabled('#printDownload')
    download(page,'c3-dorm',165)
    page.click('#printReset')
    page.select_option('#printModel','zone-d')
    canvas.wait_for()
    download(page,'zone-d',220)
    page.keyboard.press('Escape')
    page.wait_for_selector('#printDialog', state='hidden')
    page.click('#printIt')
    assert page.input_value('#printModel') == 'c3-dorm'
    page.click('#printClose')
    page.click('#campus')
    page.click('#printIt')
    canvas.wait_for()
    download(page,'zone-c',180)
    page.click('#printClose')
    page.click('#tasks')
    page.click('[data-row="0"]')
    page.click('#printTask')
    canvas.wait_for()
    assert np.allclose(download(page,'task-example',150).extents, [150,100,50])
    page.keyboard.press('Escape')
    page.wait_for_selector('#printTask')
    page.click('#close')
    page.goto(base + '?print-test=1#spaces/c8')
    page.click('[data-op=print]')
    canvas.wait_for()
    download(page,'c8',120)


if __name__ == '__main__':
    base = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4188/'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        errors = []
        for width, height in [(1440,900), (390,844)]:
            page = browser.new_page(viewport=dict(width=width,height=height),has_touch=width<600)
            page.on('pageerror',lambda err: errors.append(str(err)))
            exercise(page, base, width)
            page.close()
        browser.close()
        assert not errors, errors
