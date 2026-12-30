"""Exercise the built explorer and atlas without writing to the community queue."""
import io
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageStat, ImageChops
from playwright.sync_api import sync_playwright

out = Path('.local/sky-stage')
out.mkdir(exist_ok=True, parents=True)
server = None
if len(sys.argv)>1:
    url = sys.argv[1]
else:
    server = subprocess.Popen(['node','--input-type=module','-e',"""
        import {preview} from 'vite';
        import {resolve} from 'node:path';
        import local from './server/local.js';
        const s=await preview({configFile:false,root:'.local/sky-stage',plugins:[local()],
          build:{outDir:resolve('dist')},preview:{host:'127.0.0.1',port:0}});
        console.log(s.resolvedUrls.local[0]);
    """],stdout=subprocess.PIPE,text=True)
    url = server.stdout.readline().strip()
try:
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
        for w,h in [(1280,800),(390,844)]:
            p=browser.new_page(viewport={'width':w,'height':h})
            p.set_default_timeout(90000)
            errors=[]
            p.on('pageerror',lambda e: (errors.append(str(e)),print(e,flush=True)))
            p.on('console',lambda e: print(e.text[:300]) if e.type=='error' else None)
            p.goto(url+'#campus/skyway',wait_until='domcontentloaded')
            def shot(name):
                im=Image.open(io.BytesIO(p.screenshot(path=out/f'{name}-{w}.png'))).convert('RGB')
                area=im.crop((w//4,h//4,3*w//4,3*h//4))
                print(w,name, [round(v,1) for v in ImageStat.Stat(area).stddev],flush=True)
                assert max(ImageStat.Stat(area).stddev)>4
                return area
            for name in ['skyway','north-up','skyway-close','sky-c8','sky-d5','palace-north','tennis','se-1']:
                if name in ('north-up','skyway-close'):
                    p.locator('#thumb-'+name).click()
                else:
                    p.evaluate('(n)=>location.hash="campus/"+n',name)
                p.wait_for_selector(f'#viewport[data-scene="{name}"] canvas')
                before=shot(name)
                if name in ('skyway','north-up'):
                    pins=p.locator('.region-pin:visible').evaluate_all('''els=>els.map(el=>{
                      const r=el.getBoundingClientRect()
                      const shift=parseFloat(el.style.getPropertyValue('--shift'))||0
                      return [el.dataset.region,Math.round(r.x+r.width/2-shift),Math.round(r.bottom+16),Math.round(r.x),Math.round(r.y)]
                    })''')
                    print(pins,flush=True)
                    assert len(pins)==4
                    p.locator('#labels').click()
                    raw=Image.open(io.BytesIO(p.screenshot(path=out/f'{name}-clean-{w}.png'))).convert('RGB')
                    for key,x,y,px,py in pins:
                        assert 0<x<w and 0<y<p.locator('footer .location').bounding_box()['y'] and min(px,py)>=0
                        crop=raw.crop((x-10,y-10,x+10,y+10))
                        print(key,crop.getpixel((10,10)),round(max(ImageStat.Stat(crop).stddev),2),flush=True)
                        assert max(ImageStat.Stat(crop).stddev)>1
                    p.locator('#labels').click()
                if name=='sky-c8':
                    p.mouse.move(w*.45,h*.5)
                    p.mouse.down()
                    p.mouse.move(w*.62,h*.45,steps=4)
                    p.mouse.up()
                    assert ImageChops.difference(before,shot('rotate')).getbbox()
            p.evaluate('location.hash="spaces/skyway"')
            p.wait_for_selector('[data-item="sky-c8"]',state='attached')
            assert p.locator('[data-item^="sky-"]').count()==9
            shot('atlas')
            p.locator('[title="三维体块"]').click(timeout=5000)
            p.wait_for_selector('.sp-model canvas:visible',timeout=8000)
            p.wait_for_timeout(1200)
            shot('atlas3d')
            assert not errors,errors
            p.close()
        browser.close()
finally:
    if server:
        server.terminate()
        server.wait()
