"""Read-only Chrome cold/warm campus timings, against a production build."""
import argparse
import json
import os
import subprocess
import traceback
from contextlib import contextmanager, nullcontext, suppress
from pathlib import Path
from statistics import median

from playwright.sync_api import expect, sync_playwright


@contextmanager
def local_build():
    root = Path(__file__).resolve().parents[1]
    with subprocess.Popen(['node', 'server/start.js', '--mode=local'], cwd=root,
                          env={**os.environ, 'PORT': '0'}, stdout=subprocess.PIPE, text=True) as server:
        try:
            url = server.stdout.readline().strip().split(' at ')[-1]
            if not url.startswith('http://127.0.0.1:'):
                raise RuntimeError('Local production server did not start')
            yield url + '/'
        finally:
            server.terminate()


def sample(page, url):
    response = page.goto(url, wait_until='commit')
    assert response.ok, response.status
    page.wait_for_function("performance.getEntriesByName('openzgca:campus:campus-details-ready').length")
    page.wait_for_selector('#viewport[data-scene=home] canvas')
    return page.evaluate(r'''() => {
      const resources = performance.getEntriesByType('resource')
      if (resources.some(r => /\/assets\/(task-panels|account-dialog|claims|campus-walk|seminar)-/.test(r.name))) {
        throw Error('Unexpected contribution or account panel request on campus home')
      }
      const firstFrame = performance.getEntriesByName('openzgca:scene:home')[0]?.startTime
      if (resources.some(r => /\/api\/files\//.test(r.name) && r.startTime < firstFrame)) {
        throw Error('Community model bytes must load after the campus first frame')
      }
      const mark = key => performance.getEntriesByName('openzgca:' + key)[0].startTime
      const home = mark('scene:home')
      const detail = resources.find(r => r.name.includes('/assets/siteDetails-'))
      if (!detail || detail.startTime < home) throw Error('Campus details must load after the home frame')
      const scripts = resources.filter(r => r.startTime < home && r.name.includes('/assets/') && r.name.endsWith('.js'))
      return {
        entry: document.querySelector('script[type=module][src*="/assets/index-"]').src.split('/').pop(),
        ttfb_ms: Math.round(performance.getEntriesByType('navigation')[0].responseStart),
        creation_start_ms: Math.round(mark('campus:create-start')),
        render_ms: Math.round(home - mark('campus:create-end')),
        build_ms: Math.round(mark('campus:create-end') - mark('campus:create-start')),
        home_ms: Math.round(home),
        details_ms: Math.round(mark('campus:campus-details-ready')),
        js_transfer_bytes: scripts.reduce((sum, r) => sum + r.transferSize, 0)
      }
    }''')


@contextmanager
def browser_page(browser, mobile, label):
    context = browser.new_context(viewport=dict(width=390 if mobile else 1440, height=844),
                                  is_mobile=mobile, has_touch=mobile)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    artifacts = os.getenv('OPENZGCA_BROWSER_ARTIFACT_DIR')
    if artifacts:
        context.tracing.start(screenshots=True, snapshots=True)
    try:
        yield page
        assert not errors, errors
    except Exception:
        if artifacts:
            out = Path(artifacts)
            out.mkdir(parents=True, exist_ok=True)
            (out / f'{label}.log').write_text(traceback.format_exc() + '\n'.join(errors), encoding='utf-8')
            with suppress(Exception):
                page.screenshot(path=out / f'{label}.png', timeout=5000)
            with suppress(Exception):
                context.tracing.stop(path=out / f'{label}.zip')
        raise
    finally:
        context.close()


def smoke(browser, url):
    with browser_page(browser, True, 'mobile-navigation') as page:
        page.goto(url + '#lab/runs')
        expect(page.locator('#labImportBtn')).to_be_visible()
        page.locator('#mobileMenuBtn').click()
        sheet = page.locator('#mobileNavSheet')
        drawer = sheet.locator('.mobile-nav-drawer')
        expect(sheet).to_be_visible()
        expect(drawer).to_have_attribute('role', 'dialog')
        expect(drawer).to_have_attribute('aria-modal', 'true')
        expect(drawer).to_have_attribute('aria-labelledby', 'mobileNavTitle')
        assert page.evaluate("document.querySelector('body > header').inert") is True
        page.keyboard.press('Shift+Tab')
        assert page.evaluate("document.querySelector('.mobile-nav-drawer').contains(document.activeElement)") is True
        page.keyboard.press('Tab')
        assert page.evaluate("document.querySelector('.mobile-nav-drawer').contains(document.activeElement)") is True
        page.keyboard.press('Escape')
        expect(sheet).to_be_hidden()
        assert page.evaluate("document.querySelector('body > header').inert") is False
        expect(page.locator('#mobileMenuBtn')).to_be_focused()
        run = dict(schema='openzgca.isaac-sim.result/v1',
                   id='<img src=x onerror=window.__xss=1>',
                   name='CI import',
                   template='campus', seed=42, episodes=1,
                   metrics={'success_rate': 0.75},
                   failures=['RuntimeError: <script>window.__xss=1</script>'])
        page.locator('#labResultInput').set_input_files({
            'name': 'result.json', 'mimeType': 'application/json', 'buffer': json.dumps(run).encode()
        })
        expect(page.locator('#labResultDetail')).to_contain_text('CI import')
        expect(page.locator('#labResultDetail')).to_contain_text('0.75')
        expect(page.locator('#labResultDetail')).to_contain_text('<img src=x onerror=window.__xss=1>')
        expect(page.locator('#labResultDetail')).to_contain_text('RuntimeError: <script>window.__xss=1</script>')
        assert page.evaluate('window.__xss') is None
    with browser_page(browser, False, 'short-viewport-dropdown') as page:
        page.set_viewport_size({'width': 1280, 'height': 320})
        page.goto(url + '#lab/runs')
        trigger = page.locator('[data-channel="play"] > button')
        trigger.focus()
        for _ in range(10):
            page.keyboard.press('ArrowDown')
        menu = page.locator('[data-channel="play"] > .nav-menu')
        expect(menu).to_be_visible()
        bounds = page.evaluate("""() => {
          const menu = document.querySelector('[data-channel="play"] > .nav-menu')
          const m = menu.getBoundingClientRect()
          const a = document.activeElement?.getBoundingClientRect()
          return {
            top: m.top, bottom: m.bottom, vh: window.innerHeight,
            activeInside: Boolean(menu.contains(document.activeElement)),
            activeTop: a?.top ?? -1, activeBottom: a?.bottom ?? 9999,
          }
        }""")
        assert 0 <= bounds['top'] and bounds['bottom'] <= bounds['vh'], bounds
        assert bounds['activeInside'] and bounds['activeTop'] >= bounds['top'] - 1 and bounds['activeBottom'] <= bounds['bottom'] + 1, bounds
    with browser_page(browser, False, 'game') as page:
        page.goto(url + '#play/merge-2048')
        expect(page.locator('canvas.play-canvas')).to_be_visible(timeout=15000)
        page.locator('.play-dpad [data-dir=LEFT]').click()
        page.locator('#playRestartBtn').click()
        expect(page.locator('canvas.play-canvas')).to_be_visible()
    print('Mobile navigation, Lab import and game smoke OK')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', help='Omit to serve dist on a temporary loopback port')
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--mobile', action='store_true')
    parser.add_argument('--smoke', action='store_true', help='Verify mobile navigation, Lab import and game interactions')
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be positive')
    results = {'cold': [], 'warm': []}
    with (nullcontext(args.url) if args.url else local_build()) as url, sync_playwright() as pw:
        # Use the Chromium binary installed by `python -m playwright install chromium`.
        browser = pw.chromium.launch(channel=os.getenv('OPENZGCA_BROWSER_CHANNEL'),
                                     args=['--enable-unsafe-swiftshader'])
        if args.smoke:
            smoke(browser, url)
            browser.close()
            return
        for _ in range(args.runs):
            with browser_page(browser, args.mobile, 'mobile' if args.mobile else 'desktop') as page:
                for phase, rows in results.items():
                    row = sample(page, url)
                    if not args.url:
                        if phase == 'cold':
                            assert 0 < row['js_transfer_bytes'] <= 320 * 1024, row
                        else:
                            assert row['js_transfer_bytes'] == 0, row
                    rows.append(row)
                    assert row['entry'] == results['cold'][0]['entry'], 'Build changed during benchmark'
                    print(phase, json.dumps(row), flush=True)
        browser.close()
    for phase, rows in results.items():
        stats = {k: median(r[k] for r in rows) for k in rows[0] if k != 'entry'}
        print(phase, 'median', json.dumps(stats))
        if os.getenv('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf8') as summary:
                viewport = 'mobile' if args.mobile else 'desktop'
                print(f"- {viewport} {phase}: {stats['home_ms']} ms home, {stats['details_ms']} ms details, "
                      f"{stats['js_transfer_bytes']} JS transfer bytes (median of {args.runs})", file=summary)


if __name__ == '__main__':
    main()
