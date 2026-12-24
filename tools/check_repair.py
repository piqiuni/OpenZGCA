"""Read the local C8 fixture, write claims only to an isolated temporary queue."""
import json, shutil, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from check_c3kit import SERVER

script=SERVER.replace('guestHandler(process.argv[1],process.argv[1])',"guestHandler(process.argv[1],'.local/check-layout')")
script=script.replace("value.replace('; Secure','')",'value')
with tempfile.TemporaryDirectory() as root,sync_playwright() as pw:
    out=Path(root)/'.local/community'
    out.mkdir(parents=True)
    src=Path('.local/community')
    shutil.copytree(src/'floor-previews',out/'floor-previews')
    task=next(t for t in json.loads((src/'tasks.json').read_text(encoding='utf8')) if t.get('floorPlacement') and t['spaceId']=='c8-f4')
    (out/'tasks.json').write_text(json.dumps([task]),encoding='utf8')
    server=subprocess.Popen(['node','--input-type=module','-e',script,root],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    try:
        base=server.stdout.readline().strip()
        b=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
        for width in [1360,390]:
            p=b.new_page(viewport=dict(width=width,height=860),permissions=['clipboard-read','clipboard-write'])
            p.set_default_timeout(8000)
            p.on('pageerror',lambda e:print(e))
            def pick():
                if p.url=='about:blank':p.goto(base+'/#spaces/c8-f4')
                canvas=p.locator('#atPlan canvas[data-loaded="1"]')
                canvas.wait_for()
                p.check('#repairPick')
                r=canvas.bounding_box()
                for u,v in [(.5,.5),(.4,.5),(.6,.5),(.35,.55),(.45,.45),(.55,.55),(.6,.45)]:
                    p.mouse.click(r['x']+r['width']*u,r['y']+r['height']*v)
                    p.wait_for_timeout(220)
                    if p.locator('#claimDialog').is_visible():return
                raise AssertionError('no model hit')
            pick()
            p.screenshot(path=f'.local/claim-repair-{width}.png')
            with p.expect_download() as dl:p.get_by_text('下载选区 GLB').click()
            raw=dl.value.path().read_bytes()
            assert raw[:4]==b'glTF'
            bounds=json.loads(raw[20:20+int.from_bytes(raw[12:16],'little')])['accessors'][0]
            assert all(bounds['max'][i]-bounds['min'][i]<=4.001 for i in [0,2])
            p.fill('#claimForm [name=nickname]','修复测试')
            p.check('#claimForm [name=confirm]')
            with p.expect_request('**/api/claims') as req:p.click('#claimSubmit')
            assert set(req.value.post_data_json)=={'nickname','spaceId','description','name'}
            print(width,len(raw),p.inner_text('#claimError') if p.locator('#claimError').count() else '')
            p.wait_for_selector('#claimDialog',state='detached')
            text=p.evaluate('navigator.clipboard.readText()')
            assert 'FIX-' in text and '/api/floor-previews/' in text and '/api/files/' not in text
            p.reload()
            pick()
            p.click('[data-claim-op=resume]')
            p.wait_for_selector('#claimDialog',state='detached')
            assert '只修复 X' in p.evaluate('navigator.clipboard.readText()')
            pick()
            p.on('dialog',lambda d:d.accept())
            p.click('[data-claim-op=release]')
            p.wait_for_selector('[data-claim-op=release]',state='detached')
            p.close()
        b.close()
    finally:
        server.communicate('stop',timeout=10)
