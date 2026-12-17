"""Verify a photo/video gallery with a temporary preview server only."""
from pathlib import Path
import subprocess
import tempfile

import cv2
from playwright.sync_api import sync_playwright
from check_tasks import SERVER

script = SERVER.replace("resolve('dist')","resolve('.local/check-spaces-dist')")
with tempfile.TemporaryDirectory(prefix='oz-gallery-') as root, sync_playwright() as pw:
    with subprocess.Popen(['node','--input-type=module','-e',script,root],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as server:
        try:
            base = server.stdout.readline().strip()
            assert base.startswith('http://127.0.0.1:')
            image = 'src/examples/court-photo.webp'
            video = str(Path(root)/'clip.mp4')
            writer=cv2.VideoWriter(video,cv2.VideoWriter_fourcc(*'mp4v'),12,(320,200))
            frame=cv2.resize(cv2.imread(image),(320,200))
            for i in range(12):
                writer.write(frame)
            writer.release()
            browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
            page=browser.new_page(viewport={'width':1280,'height':900})
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(base+'#examples')
            page.set_input_files('.ex-media input[type=file]',[image,video])
            page.click('.ex-media [value=draft]')
            page.wait_for_selector('.ex-grid video',timeout=60000)
            page.wait_for_function('document.querySelector(".ex-grid video").readyState>=1')
            page.check('.ex-media [name=confirmed]')
            page.click('.ex-media [value=publish]')
            page.wait_for_selector('.ex-media [value=hide]')
            page.wait_for_function('document.querySelector(".ex-grid img").naturalWidth>0')
            page.locator('.ex-media').scroll_into_view_if_needed()
            page.screenshot(path=Path(tempfile.gettempdir())/'oz-gallery-media.png')
            page.locator('.ex-grid video').evaluate('v=>v.play()')
            page.wait_for_function('document.querySelector(".ex-grid video").currentTime>0')
            page.click('.ex-media [value=hide]')
            page.wait_for_selector('.ex-media [value=publish]')
            page.on('dialog',lambda d:d.accept())
            page.click('.ex-media [value=delete]')
            page.wait_for_selector('.ex-grid video',state='detached')
            browser.close()
            assert not errors,errors
            print('Photo/video draft, publish, play, hide, delete OK')
        finally:
            server.communicate('stop',timeout=10)
