"""Render simulated examples from the bundled campus only, via the local Vite server."""
import io
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright


CASES = [
    ('tea', 'C4 · Tea house and glass lift', 0, [0.82, .62, 57]),
    ('d3', 'D3', 16, [-.5, .86, 100]),
    ('court', 'West field', 0, [-.64, .94, 64]),
]

DEST = Path('src/examples')
DEST.mkdir(exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1088, 'height': 680})
    page.route_web_socket('**/*', lambda socket: None)
    page.on('pageerror', lambda error: print(error, flush=True))
    page.route('**/api/**', lambda route: route.fulfill(json=[]))
    page.goto('http://127.0.0.1:4188/')
    page.wait_for_selector('#viewport[data-scene=home]', timeout=90000)
    page.add_style_tag(content='header,main > :not(#viewport){display:none!important}')
    for key, group, offset, orbit in CASES:
        frames = {}
        for stage in ['before', 'after', 'photo']:
            page.evaluate("""async ([key,group,dx,orbit,stage]) => {
                const loaded = path => import(performance.getEntriesByType('resource').find(e=>new URL(e.name).pathname===path).name)
                const {model} = await loaded('/src/maps/zgca/model/src/geometry.js')
                const {go} = await loaded('/src/view/explorer.js')
                const place = (await loaded('/src/maps/zgca/map.json')).default.places.find(p=>p.id===key)
                const meshes = model.children.filter(o=>o.userData.group===group)
                if (!meshes.length) throw Error(group)
                for (const mesh of meshes) {
                    mesh.visible = stage !== 'before' || !!dx
                    mesh.position.x += stage==='before' ? dx : stage==='after' ? -dx : 0
                    mesh.updateMatrix()
                }
                const {getRenderer} = await loaded('/src/view/renderer.js')
                getRenderer().shadowMap.needsUpdate = true
                const photos = {tea:[.78,.10,28], d3:[-.37,.26,56], court:[-.39,.23,56]}
                await go({...place, orbit:stage==='photo' ? photos[key] : orbit})
            }""", [key, group, offset, orbit, stage])
            page.wait_for_selector(f'#viewport[data-scene={key}]', timeout=60000)
            image = Image.open(io.BytesIO(page.locator('#viewport canvas').screenshot())).convert('RGB')
            assert ImageStat.Stat(image).stddev[0] > 10
            frames[stage] = image
            image.save(DEST / f'{key}-{stage}.webp', quality=88)
        diff = ImageChops.difference(frames['before'], frames['after'])
        print(key, ImageStat.Stat(diff).mean, flush=True)
        assert max(ImageStat.Stat(diff).mean) > 1
    browser.close()
