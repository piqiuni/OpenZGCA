"""Exercise the local Vite viewer, including the shared renderer handoff."""
import math
from pathlib import Path
import sys
import tempfile
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright


def check(browser, url, width, height):
    mobile = width < 600
    page = browser.new_page(viewport=dict(width=width, height=height), has_touch=mobile)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda e: errors.append(e.text) if e.type == 'error' else None)
    page.goto(url + '#campus')
    page.wait_for_selector('#viewport[data-scene]')
    page.evaluate("""async () => {
      const source = performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname==='/src/view/explorer.js')
      window.ex = await import(source.name)
      window.terrain = await ex.ensureCampus()
      window.initial = ex.getCameraState()
      window.initialEnv = terrain.scene.environment
      window.pedestrians = () => terrain.scene.children.filter(o=>o.visible && o.name.startsWith('Campus pedestrian:'))
    }""")
    entry = page.get_by_role('button', name='第一人称步行',exact=True)
    assert entry.is_visible() and entry.bounding_box()['width'] > 90
    page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-walk-{width}-entry.png')
    entry.click()
    page.wait_for_selector('body.campus-walking')
    page.wait_for_function('''terrain.scene.environment?.isCubeTexture && pedestrians().length >= 2 &&
        terrain.source.children.some(o=>o.userData.kind==='pave' && o.material.normalMap?.image)''', timeout=45000)
    page.wait_for_timeout(500)
    def snapshot(label):
        path = Path(tempfile.gettempdir()) / f'oz-walk-{width}-{label}.png'
        page.screenshot(path=path)
        box = page.locator('#viewport canvas').bounding_box()
        assert box['width'] == width and box['height'] > .7 * height
        pixels = Image.open(path).crop((20, int(box['y']) + 75, width - 20, height - 130))
        assert max(ImageStat.Stat(pixels).stddev[:3]) > 10
        print(path, page.evaluate("ex.getCameraState().pos"), flush=True)
    snapshot('start')
    if not mobile:
        for index, label in [(1,'dusk'),(2,'night'),(0,'day')]:
            page.evaluate('time=>ex.setSceneLighting(time,0)',index)
            page.wait_for_timeout(450)
            snapshot(label)
    before = page.evaluate('[ex.getCameraState().pos, pedestrians()[0].position.toArray()]')
    if mobile:
        pad = page.locator('[data-move=KeyW]').bounding_box()
        client = page.context.new_cdp_session(page)
        client.send('Input.dispatchTouchEvent', dict(type='touchStart',touchPoints=[dict(x=pad['x']+20,y=pad['y']+20)]))
    else:
        page.keyboard.down('w')
    fps = page.evaluate('''()=>new Promise(resolve=>{
      const times=[]
      function measure(t){
        times.push(t)
        if(t-times[0]<2100) requestAnimationFrame(measure)
        else resolve(1000*(times.length-1)/(t-times[0]))
      }
      requestAnimationFrame(measure)
    })''')
    print('moving FPS', round(fps,1),flush=True)
    if mobile:
        client.send('Input.dispatchTouchEvent', dict(type='touchEnd',touchPoints=[]))
    else:
        page.keyboard.up('w')
    page.wait_for_timeout(300)
    after = page.evaluate('[ex.getCameraState().pos, pedestrians()[0].position.toArray()]')
    print('movement', [math.dist(a,b) for a,b in zip(before,after)], errors[:2], flush=True)
    assert all(math.dist(a,b) > .1 for a,b in zip(before,after))
    page.mouse.move(width*.4,height*.5)
    page.mouse.down()
    page.mouse.move(width*.3,height*.44,steps=5)
    page.mouse.up()
    snapshot('turned')
    page.click('[data-exit]')
    assert page.evaluate("""terrain.scene.environment === initialEnv && !pedestrians().length &&
      terrain.source.children.filter(m=>m.userData.kind==='solid').every(m=>m.layers.mask!==0) &&
      !terrain.scene.children.some(o=>o.name==='Walk streetscape') &&
      ex.getCameraState().pos.every((v,i)=>Math.abs(v-initial.pos[i])<.001)""")
    if not mobile:
        page.evaluate("location.hash='campus/c2?walk=1'")
        page.wait_for_selector('body.campus-walking')
        page.wait_for_function('terrain.scene.environment?.isCubeTexture && terrain.source.children.some(o=>o.userData.kind===\'pave\' && o.material.normalMap?.image)')
        page.wait_for_timeout(500)
        snapshot('c2')
        page.click('[data-exit]')
        page.goto(url+'#campus/gate?walk=1')
        page.reload()
        page.wait_for_selector('body.campus-walking')
        assert page.url.endswith('#campus/gate?walk=1')
        page.wait_for_timeout(900)
        assert not page.evaluate("performance.getEntriesByType('resource').some(e=>e.name.includes('contextDeferred.js'))")
        page.keyboard.press('Escape')
        page.wait_for_selector('#firstPerson')
        page.wait_for_selector('#thumb-gate')
        assert page.url.endswith('#campus')
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
        for size in [(1280,800),(390,844)]:
            check(browser,sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:4188/',*size)
        browser.close()
