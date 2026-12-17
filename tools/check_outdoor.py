"""Check outdoor point submission with isolated data, never on a public host."""
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright
from check_tasks import SERVER


def check(page, url, width):
    page.goto(url + '#spaces/zone-c')
    page.wait_for_selector('.sp-outdoor image')
    assert page.input_value('#atLayer') == 'outdoor'
    assert page.locator('.sp-building').count() == 20
    page.click('[data-op=overview]')
    page.wait_for_selector('[data-op=overview]:has-text("聚焦本区")')
    page.click('[data-op=overview]')
    page.locator('.sp-plane [data-item=c5] polygon').click()
    page.wait_for_selector('.sp-model canvas')
    assert page.locator('.sp-floors button').count() == 4
    assert not page.locator('#spotTitle').count()
    page.click('#atPath [data-space=zone-c]')
    page.click('[data-op=spot]')
    page.locator('.sp-plane [data-item=c5] polygon').click()
    assert page.inner_text('#spotTitle') == 'C5'
    page.fill('#spotForm textarea','外立面材质需要核验')
    page.set_input_files('#spotForm [name=images]','src/maps/zgca/gate.webp')
    page.check('#spotForm [name=consent]')
    page.wait_for_selector('#spotPhotos img')
    original = page.inner_text('#spotPosition')
    page.locator('.sp-plane [data-item=c9] polygon').click()
    assert page.inner_text('#spotPosition') != original
    assert page.input_value('#spotForm textarea') == '外立面材质需要核验'
    assert page.is_checked('#spotForm [name=consent]')
    with page.expect_response(lambda r:r.url.endswith('/api/spaces') and r.request.method=='POST') as res:
        page.click('#spotSend')
    assert res.value.status==201, res.value.text()
    record=res.value.json()
    assert record['targetId']=='c9' and len(record['files'])==1
    page.wait_for_selector('.at-photo')
    with page.expect_download() as download:
        page.click('.at-photo')
    assert download.value.path().stat().st_size == record['files'][0]['size']
    page.click('[data-op=back]')
    page.reload()
    page.locator(f'[data-item="report-{record["id"]}"]').click()
    assert '外立面材质需要核验' in page.inner_text('#atDetail')
    page.click('[data-op=resolve]')
    page.wait_for_selector('[data-op=reopen]')
    page.click('[data-op=back]')
    page.click('[data-op=spot]')
    page.locator('.sp-plane').click()
    page.click('[data-op=photoMode]')
    page.set_input_files('#spotForm [name=images]','src/maps/zgca/court.webp')
    page.check('#spotForm [name=consent]')
    page.click('#spotSend')
    page.wait_for_selector('[data-op=resolve]:has-text("审核归档")')
    page.click('[data-op=resolve]')
    page.wait_for_selector('[data-op=reopen]')
    page.click('[data-op=back]')
    page.click('[data-op=spot]')
    page.locator('.sp-plane').click()
    page.fill('#spotForm textarea','不带图的点位说明')
    page.click('#spotSend')
    page.wait_for_selector('#atDetail p:has-text("不带图的点位说明")')
    page.click('[data-op=back]')
    page.wait_for_selector('.sp-report')
    page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-outdoor-{width}.png')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    print(width, 'passed',flush=True)


if __name__ == '__main__':
    script = SERVER.replace("resolve('dist')","resolve('.local/check-spaces-dist')")
    with tempfile.TemporaryDirectory(prefix='oz-outdoor-') as root, sync_playwright() as pw:
        with subprocess.Popen(['node','--input-type=module','-e',script,root],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,text=True) as server:
            try:
                url=server.stdout.readline().strip()
                browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
                errors=[]
                for width,height in [(1440,900),(390,844)]:
                    page=browser.new_page(viewport=dict(width=width,height=height),has_touch=width<600)
                    page.set_default_timeout(15000)
                    page.on('pageerror',lambda e:errors.append(str(e)))
                    check(page,url,width)
                    page.close()
                browser.close()
                assert not errors,errors
            finally:
                server.communicate('stop',timeout=10)
