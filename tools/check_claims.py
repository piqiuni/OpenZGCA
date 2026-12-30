"""Exercise place reservations in two guest browsers with temporary local data."""

import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from check_c3kit import ROOT, SERVER


def fill_claim(page, name, description, nickname):
    page.wait_for_selector('#claimDialog[open] #claimSubmit:enabled')
    page.fill('#claimForm [name=nickname]', nickname)
    page.fill('#claimForm [name=name]', name)
    page.fill('#claimForm [name=description]', description)
    assert not page.is_checked('#claimForm [name=confirm]')
    assert not page.evaluate("document.querySelector('#claimForm').checkValidity()")
    page.check('#claimForm [name=confirm]')
    page.click('#claimSubmit')


def check_prompt(text, guide):
    assert f'https://openzgca.resha.top/templates/{guide}' in text
    assert all(step in text for step in (
        '1. 先分析现有模板','2. 准备工具','3. 提供素材','4. 看图修改',
        '5. 确认投稿','同意上传','原始影像','短时校准链接',
        '2 图','3 图','实景原帧｜原始底模｜修改后模型',
        '整体俯视图','Subagent','无需再次绑定'))
    assert not any(term in text for term in ('claim.json','.zip','SHA-256','contribute.py'))


def claim(page, name, description, nickname='云杉', guide='asset-v1.txt'):
    fill_claim(page, name, description, nickname)
    page.wait_for_selector('#claimDialog[open]', state='hidden')
    page.wait_for_selector('#toast:has-text("提示词已复制")')
    text = page.evaluate('navigator.clipboard.readText()')
    check_prompt(text,guide)
    assert all(value in text for value in (name, description, '认领编号','投稿授权（保密）','AI 精修','只交模型'))
    assert nickname not in text


def records(page):
    return page.evaluate("""async () => {
        const r = await fetch('/api/claims?spaceId=c3-f3', {cache:'no-store'})
        if (!r.ok) throw Error('Claim lookup failed: '+r.status)
        return (await r.json()).claims
    }""")


def check_dialog(page):
    dialog = page.locator('#claimDialog[open]')
    assert dialog.evaluate("""el => {
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
            && el.scrollWidth <= el.clientWidth
    }""")
    width = page.viewport_size['width']
    page.screenshot(path=Path(tempfile.gettempdir()) / f'oz-claims-{width}.png')


def exercise(url):
    assert url.startswith('http://127.0.0.1:')
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        owner = browser.new_page(viewport=dict(width=1440, height=900))
        other = browser.new_page(viewport=dict(width=390, height=844), has_touch=True)
        for page in (owner, other):
            page.context.grant_permissions(['clipboard-write', 'clipboard-read'])
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.set_default_timeout(60000)

        owner.bring_to_front()
        owner.goto(url + '#spaces/c3-f3')
        owner.click('[data-wz-mode=ai]')
        owner.evaluate("navigator.clipboard.writeText('preview')")
        owner.click('[data-op=viewPrompt]')
        owner.wait_for_selector('#kitDialog[open]')
        preview = owner.input_value('#kitText')
        check_prompt(preview,'asset-v1.txt')
        assert len(preview)<600 and '认领编号' not in preview
        guide = owner.request.get(url+owner.get_attribute('#kitGuide','href')).text()
        assert all(term in guide for term in ('merge.json','认领编号','claim.json','asset-v1.zip','Unknown','work.blend'))
        assert not records(owner)
        owner.click('#kitCopy')
        owner.wait_for_selector('#claimSubmit:enabled')
        check_dialog(owner)
        owner.click('#claimCancel')
        owner.wait_for_selector('#claimDialog[open]', state='hidden')
        assert not records(owner)
        assert owner.evaluate('navigator.clipboard.readText()') == 'preview'
        if owner.is_visible('#kitDialog[open]'):
            owner.click('#kitClose')
        owner.click('[data-op=codex]')
        name, description = '西侧公共书架', '补充书架和旁边的阅读灯'
        claim(owner, name, description)
        row, = records(owner)
        assert row['mine'] and row['spaceId'] == 'c3-f3' and 'token' not in row and 'grantHash' not in row
        assert row['id'] in owner.evaluate('navigator.clipboard.readText()')
        card = f'#claimList [data-claim-id="{row["id"]}"]'

        other.bring_to_front()
        other.goto(url + '#spaces/c3-f4')
        other.click('[data-wz-mode=ai]')
        other.click('[data-op=codex]')
        other.wait_for_selector(card)
        assert all(value in other.inner_text(card) for value in ('云杉', name, description, '已认领'))
        assert not other.locator(card + ' [data-claim-op]').count()
        assert not records(other)[0]['mine']
        check_dialog(other)
        other.click('#claimCancel')
        other.click('#atLevels [data-space="c3-f3"]')
        other.click('[data-op=codex]')
        other.wait_for_selector(card)
        fill_claim(other, name, description, '白桦')
        other.wait_for_selector('#claimError:has-text("已被认领")')
        assert [r['id'] for r in records(other)] == [row['id']]

        owner.bring_to_front()
        owner.reload()
        owner.click('[data-wz-mode=ai]')
        owner.click('[data-op=codex]')
        owner.wait_for_selector(card)
        assert owner.input_value('#claimForm [name=nickname]') == '云杉'
        owner.evaluate("navigator.clipboard.writeText('')")
        owner.click(card + ' [data-claim-op=resume]')
        owner.wait_for_selector('#toast:has-text("提示词已复制")')
        assert name in owner.evaluate('navigator.clipboard.readText()')
        assert [r['id'] for r in records(owner)] == [row['id']]
        owner.click('[data-op=codex]')
        owner.once('dialog', lambda dialog: dialog.accept())
        owner.click(card + ' [data-claim-op=release]')
        owner.wait_for_selector('#claimList:has-text("附近暂无认领")')
        assert not records(owner)

        other.bring_to_front()
        other.click('#claimRefresh')
        other.wait_for_selector('#claimList:has-text("附近暂无认领")')
        other.click('#claimCancel')
        other.click('[data-wz-mode=desk]')
        other.click('[data-op=dorm]')
        other.click('#dormPrompt')
        claim(other, '宿舍参考布局', '展示床架和书桌', '白桦', 'c3-dorm-v1.txt')
        assert not errors, errors
        browser.close()
    print('Verified preview, cancellation, nearby claims, resume, release and mobile dorm prompt.')


if __name__ == '__main__':
    # Chrome accepts a Secure __Host- cookie on loopback. Keep the production cookie intact.
    script = SERVER.replace('guestHandler(process.argv[1],process.argv[1])',
                            "guestHandler(process.argv[1],process.cwd()+'/dist')")
    script = script.replace("value.replace('; Secure','')", 'value')
    with tempfile.TemporaryDirectory(prefix='openzgca-claims-') as root:
        with subprocess.Popen(['node', '--input-type=module', '-e', script, root], cwd=ROOT,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                exercise(server.stdout.readline().strip())
            finally:
                server.communicate('stop', timeout=10)
