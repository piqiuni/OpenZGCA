"""Read-only Chrome cold/warm campus timings, against a production build."""
import argparse
import json
import os
import subprocess
from contextlib import contextmanager, nullcontext
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url', nargs='?', help='Omit to serve dist on a temporary loopback port')
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--mobile', action='store_true')
    args = parser.parse_args()
    if args.runs < 1:
        parser.error('--runs must be positive')
    results = {'cold': [], 'warm': []}
    with (nullcontext(args.url) if args.url else local_build()) as url, sync_playwright() as pw:
        # Use the Chromium binary installed by `python -m playwright install chromium`.
        browser = pw.chromium.launch(args=['--enable-unsafe-swiftshader'])
        for _ in range(args.runs):
            context = browser.new_context(viewport=dict(width=390 if args.mobile else 1440, height=844),
                                          is_mobile=args.mobile, has_touch=args.mobile)
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            for phase, rows in results.items():
                try:
                    row = sample(page, url)
                except Exception:
                    artifact_dir = os.getenv('OPENZGCA_BROWSER_ARTIFACT_DIR')
                    if artifact_dir:
                        out = Path(artifact_dir)
                        out.mkdir(parents=True, exist_ok=True)
                        stem = f"{'mobile' if args.mobile else 'desktop'}-{phase}"
                        page.screenshot(path=str(out / f'{stem}.png'), full_page=True)
                        (out / f'{stem}.log').write_text('\n'.join(errors), encoding='utf-8')
                    raise
                assert not errors, errors
                if not args.url:
                    if phase == 'cold':
                        assert 0 < row['js_transfer_bytes'] <= 320 * 1024, row
                    else:
                        assert row['js_transfer_bytes'] == 0, row
                rows.append(row)
                assert row['entry'] == results['cold'][0]['entry'], 'Build changed during benchmark'
                print(phase, json.dumps(row), flush=True)
            context.close()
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
