"""Exercise print selection and inspect actual browser downloads. No live submissions."""
import io
import sys
import tempfile
import zipfile
from urllib.parse import unquote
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


def ready(page):
    page.wait_for_selector('#phExport:enabled', timeout=45000)
    assert page.eval_on_selector('.ph-shell', 'el => el.scrollWidth <= el.clientWidth + 1')


def export(page, kind='stl'):
    ready(page)
    with page.expect_download(timeout=60000) as result:
        page.click('#phExport' if kind == 'stl' else '#ph3mf')
    item = result.value
    assert item.suggested_filename.endswith(f'-150mm.{kind}')
    data = item.path().read_bytes()
    if kind == '3mf':
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            xml = archive.read('3D/3dmodel.model')
            assert b'unit="millimeter"' in xml and xml.count(b'<base ') > 1
    else:
        mesh = tm.load_mesh(io.BytesIO(data), file_type='stl')
        assert np.allclose(mesh.bounds[0], 0, atol=.001)
        assert abs(mesh.extents.max() - 150) < .001
    return data


def preview(page, level, width):
    ready(page)
    canvas = page.locator('#phViewport canvas')
    canvas.scroll_into_view_if_needed()
    page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-print-{level}-{width}.png')
    def snapshot():
        return Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    before = snapshot()
    pixels = np.asarray(before, dtype=float)
    # Desk finishes are neutral. Measure contrast against the light grid,
    # then check material switching independently of the palette.
    assert np.count_nonzero(pixels.mean(axis=2) < 170) > before.width * before.height * .005
    rect = canvas.bounding_box()
    x, y = rect['x'] + rect['width']/2, rect['y'] + rect['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+55,y+15,steps=5)
    page.mouse.up()
    rotated = snapshot()
    assert ImageChops.difference(before, rotated).getbbox()
    page.click('[data-color=white]')
    assert '自行' in page.inner_text('#phColorNote')
    assert ImageChops.difference(rotated, snapshot()).getbbox()
    page.click('[data-color=real]')
    page.click('#phReset')
    print(width, level, page.inner_text('#phStageMeta'), flush=True)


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
    preview(page, 'dorm', width)
    assert not page.is_checked('#phDormCutaway')
    assert page.locator('[data-dorm-tier=furniture].active').count()
    page.fill('#phSize', '0')
    assert page.is_disabled('#phExport')
    page.fill('#phSize', '150')
    original = export(page)
    page.check('#phDormCutaway')
    assert export(page) == original
    page.check('#phDormPlate')
    page.fill('#phDormName','小明')
    assert len(export(page)) > len(original)
    page.uncheck('#phDormPlate')
    page.click('[data-dorm-tier=shell]')
    assert len(export(page)) < len(original)
    page.click('[data-dorm-tier=personal]')
    assert '视频' in page.input_value('#phDormPrompt textarea')
    page.click('[data-ph-level=desk]')
    preview(page, 'desk', width)
    export(page, '3mf')
    page.eval_on_selector('#phLaunch', 'a=>a.addEventListener("click",e=>e.preventDefault())')
    page.click('#phBambu')
    page.wait_for_selector('#phLaunch[href]')
    link = page.get_attribute('#phLaunch','href')
    assert link.startswith('bambustudio://open?file=')
    target = unquote(link.split('=', 1)[1])
    assert target.startswith(base+'api/print-transfer/') and target.endswith('.3mf')
    assert zipfile.is_zipfile(io.BytesIO(page.request.get(target).body()))
    page.click('[data-desk-mode=custom]')
    ready(page)
    page.click('[data-ph-level=campus]')
    preview(page, 'campus', width)
    assert page.is_checked('#phBasePlate')
    assert page.locator('[data-campus-part]:checked').count() == 4
    campus = tm.load_mesh(io.BytesIO(export(page)), file_type='stl')
    # Interior cavities have negative volume; only the exterior is a part.
    assert campus.is_volume and sum(body.volume > 0 for body in campus.split()) == 1
    # 1-zone and 2-zone selections must retain ground + plate and form closed solids.
    for zone in ('zone-d', 'mall', 'outer'):
        page.uncheck(f'[data-campus-part={zone}]')
    ready(page)
    assert page.is_checked('#phBasePlate')
    one_zone = tm.load_mesh(io.BytesIO(export(page)), file_type='stl')
    assert one_zone.is_volume and sum(body.volume > 0 for body in one_zone.split()) == 1
    page.check('[data-campus-part=zone-d]')
    ready(page)
    two_zone = tm.load_mesh(io.BytesIO(export(page)), file_type='stl')
    assert two_zone.is_volume and sum(body.volume > 0 for body in two_zone.split()) == 1
    page.click('#phCampusAll')
    ready(page)
    assert page.locator('[data-campus-part]:checked').count() == 4
    page.click('[data-ph-level=meeting]')
    preview(page, 'meeting', width)
    meeting = export(page)
    page.check('#phMeetingCutaway')
    assert export(page) == meeting
    page.uncheck('#phMeetingCutaway')
    page.uncheck('#phLaptops')
    assert len(export(page)) < len(meeting)
    page.click('[data-meeting-kind=c8]')
    preview(page, 'meeting-c8', width)
    assert page.locator('#phMeetingTemplate a[href="/templates/meeting-c8.zip"]').is_visible()
    c8_full = export(page)
    page.check('#phMeetingCutaway')
    assert export(page) == c8_full
    page.uncheck('#phMeetingCutaway')
    export(page, '3mf')
    page.click('[data-ph-level=campus]')
    page.select_option('#phSingleSelect','c8')
    page.click('#phSingleOpen')
    ready(page)
    assert page.inner_text('#phStageTitle') == 'C8'
    page.goto(base + '?print-test=tasks#spaces')
    page.click('[data-at-view="tasks"]')
    page.locator('#atBoard [data-task]').first.click()
    page.click('#printTask')
    page.wait_for_selector('#printStage canvas')
    assert page.locator('#printModel option[value^="task-"]').count() == 1
    assert np.allclose(download(page,'task-example',150).extents, [150,100,50])
    page.keyboard.press('Escape')
    page.wait_for_selector('#printTask')
    page.click('#close')
    page.goto(base + '?print-test=1#spaces/c8')
    page.click('[data-op=print]')
    ready(page)
    assert page.inner_text('#phStageTitle') == 'C8'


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
