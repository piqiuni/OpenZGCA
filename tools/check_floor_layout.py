"""Run after npm run build -- --outDir .local/check-layout. Uses an isolated review queue."""
import io
import json
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import expect, sync_playwright

from check_tasks import SERVER


def seed(request, base, name, x):
    model = Path('public/templates/desk-single.glb').read_bytes()
    created = request.post(base+'api/tasks', multipart={
        'kind':'建模', 'place':'home', 'title':name, 'scope':'interior', 'spaceId':'c8-f4',
        'submitted':'1', 'privacyConfirmed':'1', 'assetKind':'工位',
        'files':{'name':'desk.glb', 'mimeType':'model/gltf-binary', 'buffer':model}})
    assert created.ok, created.text()
    task = created.json()
    token = task['calibrationPath'].rsplit('/',1)[-1]
    opened = request.post(base+'api/calibration/open',
                          data=json.dumps({'token':token}),
                          headers={'Content-Type':'application/json'})
    assert opened.ok, opened.text()
    pose = opened.json()['pose']
    confirmed = request.post(base+'api/calibration/confirm',
                             data=json.dumps({'token':token, **pose}),
                             headers={'Content-Type':'application/json'})
    assert confirmed.ok, confirmed.text()
    task = next(row for row in request.get(base+'api/tasks').json() if row['id']==task['id'])
    layout = dict(spaceId='c8-f4', revision=task['asset']['revision'], modelUrl=task['modelUrl'],
                  point=[x,-80], yaw=0, name=name, footprint=[[-2,-2],[2,-2],[2,2],[-2,2]])
    merged = request.post(base+'api/tasks/'+task['id']+'/merge-floor',
                          multipart={'baseModel':task['modelUrl'], 'layout':json.dumps(layout)})
    assert merged.ok, merged.text()


def capture(canvas):
    image = Image.open(io.BytesIO(canvas.screenshot())).convert('RGB')
    assert max(ImageStat.Stat(image).stddev) > 8
    return image


def check(page, base):
    errors = []
    page.on('pageerror',lambda error: errors.append(str(error)))
    page.goto(base+'#spaces/c8-f4')
    dialog = page.locator('#localAlignment')
    layers = dialog.locator('.la-layers button')
    canvas = dialog.locator('canvas')
    def button(key):
        return dialog.locator('[data-'+key+']')

    def edit():
        page.locator('[data-op=editLayout]').click()
        expect(layers).to_have_count(2,timeout=20000)
        layers.get_by_text('工位 A').click()

    def save():
        with page.expect_response('**/api/floor-layout/c8-f4') as response:
            button('save-layout').click()
        assert response.value.ok, response.value.text()
        expect(dialog).not_to_be_visible()
        page.reload()
        edit()

    def change(field, value):
        field.fill(str(value))
        field.blur()

    plan = page.locator('#atPlan canvas[data-loaded="2"]')
    expect(plan).to_have_attribute('data-elevation','13.92',timeout=20000)
    initial = capture(plan)
    plan.click()
    expect(plan).to_be_visible()
    assert max(ImageStat.Stat(ImageChops.difference(initial,capture(plan))).mean) < 1
    page.locator('#atDetail [data-task]').first.click()
    expect(page.locator('#atlas')).to_be_visible()
    assert page.url.endswith('#spaces/c8-f4')
    page.locator('#adjustAsset').click()
    expect(dialog.locator('.fl-handle')).to_be_visible()
    button('close').click()
    expect(plan).to_be_visible()
    edit()
    x = dialog.locator('[name=x]')
    yaw = dialog.locator('[name=yaw]')
    top = capture(canvas)
    button('3d').click()
    assert max(ImageStat.Stat(ImageChops.difference(top,capture(canvas))).mean) > 2
    button('top').click()
    box = canvas.bounding_box()
    w, h = box['width'], box['height']
    cx, cy = box['x']+w/2, box['y']+h/2
    handle = dialog.locator('.fl-handle').bounding_box()
    radius = handle['x']+handle['width']/2-cx
    mouse = page.mouse
    mouse.move(cx+radius,handle['y']+handle['height']/2)
    mouse.down()
    mouse.move(cx,cy-radius,steps=5)
    mouse.up()
    expect(yaw).to_have_value('90')
    button('undo').click()
    expect(yaw).to_have_value('0')
    button('redo').click()
    expect(yaw).to_have_value('90')
    button('reset').click()
    corner = dialog.locator('.fl-frame circle').first.bounding_box()
    px,py = (corner['x']+4)*.8+cx*.2,(corner['y']+4)*.8+cy*.2
    mouse.move(px,py)
    mouse.down()
    mouse.move(px+24,py+10,steps=3)
    mouse.up()
    assert float(x.input_value()) > -57
    button('undo').click()
    expect(x).to_have_value('-57')
    for count in (2,3):
        button('count').select_option(str(count))
        button('match').click()
        for dx,dy in [(-30,-15),(25,10),(10,-30)][:count]:
            mouse.click(cx+dx,cy+dy)
            mouse.click(cx+dx+12,cy+dy)
        expect(dialog.locator('.fl-result')).to_contain_text(f'{count} 点配准 · 均方根误差 0.000 m')
        assert float(x.input_value()) > -57
        button('undo').click()
    change(x, 100)
    expect(button('save-layout')).to_be_disabled()
    change(x, -56)
    layers.get_by_text('工位 B').click()
    change(yaw, 45)
    save()
    expect(x).to_have_value('-56')
    layers.get_by_text('工位 B').click()
    expect(yaw).to_have_value('45')
    button('history').select_option(index=1)
    expect(yaw).to_have_value('0')
    save()
    expect(x).to_have_value('-57')
    layers.get_by_text('工位 B').click()
    expect(yaw).to_have_value('0')
    button('close').click()
    assert not errors, errors
    print(page.viewport_size, 'elevation, map clicks, task details, box drag, rotation, registration, history and reload passed')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
        script = SERVER.replace("resolve('dist')","resolve('.local/check-layout')")
        server = subprocess.Popen(['node','--input-type=module','-e',script,root],
                                  stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            base = server.stdout.readline().strip()
            assert base.startswith('http://127.0.0.1:')
            browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
            seed(browser.new_context().request, base, '工位 A', -57)
            seed(browser.new_context().request, base, '工位 B', -48)
            for width,height in [(1440,900),(390,844)]:
                page = browser.new_page(viewport=dict(width=width,height=height))
                check(page, base)
                page.close()
            browser.close()
        finally:
            server.communicate('stop', timeout=10)
