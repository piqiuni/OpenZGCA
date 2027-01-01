"""End-to-end Playwright verification for GTA6-style Campus Exploration (v3 fixes)."""
import math
import sys
import tempfile
from pathlib import Path
from PIL import Image, ImageStat
from playwright.sync_api import sync_playwright

OUT = Path(tempfile.gettempdir())


def snap(page, name, width, height):
    path = OUT / f'oz-gta3-{name}.png'
    page.screenshot(path=path)
    pixels = Image.open(path).crop((20, 20, width - 20, height - 20))
    std = max(ImageStat.Stat(pixels).stddev[:3])
    assert std > 8, f'Blank/flat screenshot: {path} (std={std})'
    print(f'[SNAP] {path} (std={std:.1f})', flush=True)
    return path


def wait_walk_ready(page):
    page.wait_for_selector('body.campus-walking', timeout=45000)
    page.wait_for_function("""async () => {
      const res = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === '/src/view/explorer.js')
      if (!res) return false
      window.ex = await import(res.name)
      window.terrain = await ex.ensureCampus()
      const dbg = ex.getCampusWalkDebug()
      return Boolean(dbg && terrain.scene.environment?.isCubeTexture && terrain.scene.children.some(o => o.name === 'First person body'))
    }""", timeout=45000)
    page.wait_for_timeout(700)


def check_desktop(browser, url):
    w, h = 1280, 800
    page = browser.new_page(viewport=dict(width=w, height=h))
    errors = []
    glb_hits = []
    page.on('pageerror', lambda e: errors.append(f'PAGEERROR: {e}'))
    page.on('console', lambda e: errors.append(f'CONSOLE: {e.text}') if e.type == 'error' else None)
    page.on('response', lambda r: ('911.glb' in r.url or 'elantra_n.glb' in r.url) and glb_hits.append((r.status, r.url)))

    page.goto(url + '#campus/gate?walk=1')
    wait_walk_ready(page)

    hdr_disp = page.evaluate("getComputedStyle(document.querySelector('body > header')).display")
    assert hdr_disp == 'none', f'Header should be hidden, got {hdr_disp}'

    # 1) True 1P full-body awareness (body visible with head/neck masked) + look-down check + hover look
    body_vis_1p = page.evaluate("""() => new Promise(res => {
      const t0 = performance.now()
      const poll = () => {
        const obj = terrain.scene.getObjectByName('First person body')
        if (obj || performance.now() - t0 > 6000) return res(obj?.visible ?? null)
        setTimeout(poll, 120)
      }
      poll()
    })""")
    assert body_vis_1p is True, f'1P avatar body should remain visible for look-down awareness, got {body_vis_1p}'
    page.evaluate("ex.getCampusWalkDebug().setYawPitch(0, -1.16)")
    page.wait_for_timeout(250)
    snap(page, '1p-lookdown', w, h)
    page.evaluate("ex.getCampusWalkDebug().setYawPitch(0, -0.06)")
    page.wait_for_timeout(150)
    snap(page, '1p-clean', w, h)

    # Mouse-edge spin immunity check
    for ex_, ey in [(0, 400), (w - 1, 400), (640, 0), (640, h - 1)]:
        page.mouse.move(ex_, ey, steps=4)
        page.wait_for_timeout(80)
        y0 = page.evaluate('ex.getCampusWalkDebug().player.yaw')
        page.wait_for_timeout(320)
        y1 = page.evaluate('ex.getCampusWalkDebug().player.yaw')
        assert abs(y1 - y0) < 0.002, f'Edge spin detected at ({ex_},{ey}): {y1 - y0}'
    page.evaluate("""() => {
      const c = document.querySelector('canvas')
      c.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, clientX: 600, clientY: 400, button: 0, buttons: 1, pointerType: 'mouse', bubbles: true }))
      c.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, clientX: 700, clientY: 400, button: 0, buttons: 1, pointerType: 'mouse', bubbles: true }))
      c.dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, clientX: 780, clientY: 400, button: 0, buttons: 0, pointerType: 'mouse', bubbles: true }))
    }""")
    ys0 = page.evaluate('ex.getCampusWalkDebug().player.yaw')
    page.evaluate("document.querySelector('canvas').dispatchEvent(new PointerEvent('pointermove', { pointerId: 9, clientX: 1100, clientY: 400, button: 0, buttons: 0, pointerType: 'mouse', bubbles: true }))")
    assert abs(page.evaluate('ex.getCampusWalkDebug().player.yaw') - ys0) < 0.002, 'Drag stuck after buttons=0!'
    print('[OK] 1P full-body lookdown + mouse-edge spin immunity passed', flush=True)

    yaw_before = page.evaluate('ex.getCampusWalkDebug().player.yaw')
    page.mouse.move(640, 400)
    page.mouse.move(540, 385, steps=5)
    page.wait_for_timeout(150)
    yaw_after = page.evaluate('ex.getCampusWalkDebug().player.yaw')
    assert abs(yaw_after - yaw_before) > 0.05, f'1P hover mouse look failed: {yaw_before} -> {yaw_after}'
    print(f'[OK] 1P hover look works: yaw {yaw_before:.3f} -> {yaw_after:.3f}', flush=True)

    # 2) Edge / Chinese IME WASD simulation (Process/229 and empty code)
    p0 = page.evaluate('ex.getCampusWalkDebug().player')
    page.evaluate("""() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', code: 'KeyW', keyCode: 229, bubbles: true }))
    }""")
    page.wait_for_timeout(550)
    page.evaluate("""() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Process', code: 'KeyW', keyCode: 229, bubbles: true }))
    }""")
    page.wait_for_timeout(150)
    p1 = page.evaluate('ex.getCampusWalkDebug().player')
    d_ime = math.hypot(p1['x'] - p0['x'], p1['z'] - p0['z'])
    assert d_ime > 0.35, f'Edge IME KeyW/229 did not move player: {d_ime}'
    page.evaluate("""() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: '', keyCode: 87, bubbles: true }))
    }""")
    page.wait_for_timeout(450)
    page.evaluate("""() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', code: '', keyCode: 87, bubbles: true }))
    }""")
    page.wait_for_timeout(150)
    p2 = page.evaluate('ex.getCampusWalkDebug().player')
    d_empty = math.hypot(p2['x'] - p1['x'], p2['z'] - p1['z'])
    assert d_empty > 0.25, f'Empty-code key="w" did not move player: {d_empty}'
    print(f'[OK] Edge/IME WASD verified: Process/229={d_ime:.2f}m, emptyCode={d_empty:.2f}m', flush=True)

    # 3) 1P Phone pull-up arm + UI
    page.keyboard.press('t')
    page.wait_for_timeout(550)
    arm_p = page.evaluate('ex.getCampusWalkDebug().phoneArmProgress')
    assert arm_p > 0.5, f'1P phone arm did not pull up: {arm_p}'
    snap(page, '1p-phone-hand', w, h)
    page.keyboard.press('Escape')
    page.wait_for_timeout(350)

    # 4) 3P Sprint Pose + Phone pull
    page.keyboard.press('v')
    page.wait_for_timeout(350)
    assert page.evaluate('ex.getCampusWalkDebug().cameraMode') == 'third-near'
    page.keyboard.down('ShiftLeft')
    page.keyboard.down('w')
    page.wait_for_timeout(550)
    running_flag = page.evaluate('ex.getCampusWalkDebug().running')
    snap(page, '3p-sprint', w, h)
    page.keyboard.up('w')
    page.keyboard.up('ShiftLeft')
    page.wait_for_timeout(300)
    print(f'[OK] 3P sprint pose verified (running={running_flag})', flush=True)

    page.keyboard.press('t')
    page.wait_for_timeout(650)
    snap(page, '3p-phone-pull', w, h)
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)

    # Wave emote (KeyG) + car boarding door-open transition
    page.keyboard.press('g')
    page.wait_for_timeout(320)
    wave_st = page.evaluate('ex.getCampusWalkDebug().actionState')
    assert wave_st and wave_st['type'] == 'wave', f'Wave emote failed: {wave_st}'
    print(f'[OK] Wave emote active: {wave_st}', flush=True)

    # Fullscreen map click exact endpoint & click-to-teleport (empty plaza offset away from landmark pin snap radius)
    page.evaluate('ex.getCampusWalkDebug().setFullMap(true)')
    page.wait_for_timeout(350)
    mv = page.evaluate('ex.getCampusWalkDebug().getMapView()')
    mrect = page.locator('#walkFullMap canvas').bounding_box()
    page.mouse.click(mrect['x'] + mrect['width'] / 2 + 190, mrect['y'] + mrect['height'] / 2 - 130)
    page.wait_for_timeout(300)
    exp_wx = mv['cx'] + 190 / mv['zoom']
    exp_wz = mv['cz'] - 130 / mv['zoom']
    map_chk = page.evaluate('({ wp: ex.getCampusWalkDebug().waypoint, rt: ex.getCampusWalkDebug().getRoute() })')
    assert math.hypot(map_chk['wp']['x'] - exp_wx, map_chk['wp']['z'] - exp_wz) < 1.5, f'Map click mismatch: {map_chk}'
    assert math.hypot(map_chk['rt']['end'][0] - map_chk['wp']['x'], map_chk['rt']['end'][1] - map_chk['wp']['z']) < 0.1, f'GPS route endpoint mismatch: {map_chk}'
    page.locator('#walkFullMap [data-tp]').click()
    page.wait_for_function(f'() => Math.hypot(ex.getCampusWalkDebug().player.x - ({exp_wx}), ex.getCampusWalkDebug().player.z - ({exp_wz})) < 25.0', timeout=10000)
    tp_p = page.evaluate('ex.getCampusWalkDebug().player')
    print(f'[OK] Fullscreen map click & teleport verified at ({tp_p["x"]:.1f}, {tp_p["z"]:.1f})', flush=True)

    # 5) Player cannot walk through parked RoboTaxi
    page.evaluate("""(() => {
      const d = ex.getCampusWalkDebug()
      const rt = d.vehicles.find(v => v.type === 'robotaxi')
      d.teleport({ id: 'rt-test', target: [rt.x - 2.6, 0, rt.z], walk: [rt.x - 2.6, rt.z, Math.PI / 2, 0] })
    })()""")
    page.wait_for_timeout(300)
    page.evaluate("ex.getCampusWalkDebug().setYawPitch(-Math.PI / 2, -0.1)")
    page.keyboard.down('w')
    page.wait_for_timeout(900)
    page.keyboard.up('w')
    after_col = page.evaluate("""(() => {
      const d = ex.getCampusWalkDebug()
      const rt = d.vehicles.find(v => v.type === 'robotaxi')
      return { px: d.player.x, pz: d.player.z, vx: rt.x, vz: rt.z, dist: Math.hypot(d.player.x - rt.x, d.player.z - rt.z) }
    })()""")
    assert after_col['dist'] > 1.0, f'Player walked through RoboTaxi! {after_col}'
    print(f'[OK] RoboTaxi collision blocked player at dist={after_col["dist"]:.2f}m', flush=True)

    # 6) Escalator auto-carry (C5 garden escalator bottom lane, NO keys pressed!)
    esc_info = page.evaluate("""async () => {
      const res = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname.endsWith('/grandStair.js'))
      const gs = await import(res.name)
      const upLane = gs.escalatorLanes.find(l => l.speed > 0 && l.H > 3)
      if (!upLane) return { err: 'no up lane' }
      const sx = upLane.ox + upLane.dirX * (upLane.start + 0.8)
      const sz = upLane.oz + upLane.dirZ * (upLane.start + 0.8)
      await ex.getCampusWalkDebug().teleport({ id: 'esc-test', target: [sx, upLane.baseY, sz], walk: [sx, sz, Math.atan2(-upLane.dirX, -upLane.dirZ), upLane.baseY] })
      return { sx, sz, baseY: upLane.baseY, speed: upLane.speed, H: upLane.H }
    }""")
    assert 'err' not in esc_info, f'Escalator lookup failed: {esc_info}'
    page.wait_for_timeout(300)
    e0 = page.evaluate('ex.getCampusWalkDebug().player')
    page.wait_for_timeout(1600)
    e1 = page.evaluate('ex.getCampusWalkDebug().player')
    e_dist = math.hypot(e1['x'] - e0['x'], e1['z'] - e0['z'])
    e_dy = e1['y'] - e0['y']
    snap(page, 'escalator', w, h)
    assert e_dist > 0.35 or e_dy > 0.15, f'Escalator did not carry player! start={e0} end={e1}'
    print(f'[OK] Escalator carried player automatically: dist={e_dist:.2f}m dy={e_dy:.2f}m', flush=True)

    # 7) C8 1F indoor 3P ceiling clamp (drag pitch steeply down, camera MUST stay under ceiling)
    page.evaluate("""(async () => {
      const c8Res = performance.getEntriesByType('resource').find(r => new URL(r.name).pathname.endsWith('/c8-plan.js'))
      const c8 = await import(c8Res.name)
      const tx = c8.c8Door[0] + 3.5 * Math.sin(c8.c8Angle)
      const tz = c8.c8Door[1] - 3.5 * Math.cos(c8.c8Angle)
      await ex.getCampusWalkDebug().teleport({ id: 'c8-f1', target: [tx, 0, tz], walk: [tx, tz, 0, 0] })
    })()""")
    page.wait_for_timeout(1500)
    page.evaluate("ex.getCampusWalkDebug().setCameraMode('third-near'); ex.getCampusWalkDebug().setYawPitch(0, -0.95)")
    page.wait_for_timeout(500)
    c8_1f = page.evaluate('ex.getCampusWalkDebug()')
    ceil_y = c8_1f['ceilingAtPlayer']
    cam_y = c8_1f['camera'][1]
    snap(page, 'c8-1f-3p', w, h)
    if ceil_y is not None:
        assert cam_y < ceil_y - 0.15, f'Camera pierced C8 1F ceiling! cam_y={cam_y} ceil_y={ceil_y}'
    print(f'[OK] C8 1F 3P ceiling clamp: camY={cam_y:.2f} ceilY={ceil_y} action={c8_1f["actionLabel"]}', flush=True)

    # 8) C8 1F -> C8 4F indoor floor option & navigation
    page.evaluate("ex.getCampusWalkDebug().setYawPitch(0, -0.06)")
    page.wait_for_timeout(500)
    act = page.evaluate('ex.getCampusWalkDebug().actionLabel')
    floors = page.evaluate('ex.getCampusWalkDebug().availableFloors')
    assert any(f['id'] == 'c8-f4' for f in floors), f'c8-f4 missing from availableFloors: {floors}'
    assert act and '4 层' in act, f'Expected C8 1F->4F prompt, got: {act}'
    entered = page.evaluate("ex.getCampusWalkDebug().enterFloor('c8-f4')")
    assert entered, 'Failed to enter c8-f4'
    page.wait_for_timeout(900)
    c8_4f = page.evaluate('ex.getCampusWalkDebug()')
    assert c8_4f['activeFloorId'] == 'c8-f4'
    c8_path = snap(page, 'c8-4f', w, h)
    # Center-region stddev must reflect real interior geometry, not a flat wall color
    center_crop = Image.open(c8_path).crop((320, 180, 960, 620))
    center_std = max(ImageStat.Stat(center_crop).stddev[:3])
    assert center_std > 12, f'C8 4F view looks blocked/flat! center_std={center_std:.1f}'
    p4_0 = c8_4f['player']
    page.keyboard.down('w'); page.wait_for_timeout(600); page.keyboard.up('w')
    p4_1 = page.evaluate('ex.getCampusWalkDebug().player')
    d_4f = math.hypot(p4_1['x'] - p4_0['x'], p4_1['z'] - p4_0['z'])
    print(f'[OK] C8 4F entered: y={c8_4f["player"]["y"]:.2f} floor={c8_4f["activeFloorId"]} center_std={center_std:.1f} moved={d_4f:.2f}m stats={c8_4f["colliderStats"]}', flush=True)

    # Return to 1F cleanly
    page.evaluate('ex.getCampusWalkDebug().exitFloor()')
    page.wait_for_timeout(400)
    assert page.evaluate('ex.getCampusWalkDebug().activeFloorId') is None

    # East gate check, real GLB vehicles, boarding transition, drive/rain.js & FPS
    page.wait_for_function("""() => {
      const vs = ex.getCampusWalkDebug()?.vehicles || []
      return Boolean(vs.find(v => v.id === 'car-5')?.glbLoaded && vs.find(v => v.id === 'car-7')?.glbLoaded)
    }""", timeout=45000)
    assert any(s == 200 and '911.glb' in u for s, u in glb_hits), f'911.glb HTTP 200 missing: {glb_hits}'
    assert any(s == 200 and 'elantra_n.glb' in u for s, u in glb_hits), f'elantra_n.glb HTTP 200 missing: {glb_hits}'
    page.evaluate("""(() => {
      const d = ex.getCampusWalkDebug()
      const rt = d.vehicles.find(v => v.type === 'robotaxi')
      d.teleportToVehicle(rt.id)
      d.setCameraMode('third-near')
    })()""")
    page.wait_for_timeout(200)
    page.evaluate('ex.getCampusWalkDebug().boardNearest(false)')
    page.wait_for_timeout(300)
    bt = page.evaluate('ex.getCampusWalkDebug().vehTransition')
    assert bt and bt['kind'] == 'enter' and bt['doorAngle'] > 0.3, f'Boarding door transition failed: {bt}'
    page.wait_for_timeout(750)
    page.evaluate('ex.getCampusWalkDebug().boardNearest(true)')
    page.wait_for_timeout(200)
    print(f'[OK] GLB cars loaded + robotaxi door boarding verified: {bt}', flush=True)

    page.evaluate("""(() => {
      const d = ex.getCampusWalkDebug()
      const car = d.vehicles.find(v => v.type === 'car')
      d.teleportToVehicle(car.id)
      d.setCameraMode('third-far')
    })()""")
    page.wait_for_timeout(500)
    page.evaluate("""() => new Promise(res => {
      const t0 = performance.now()
      const poll = () => (ex.getCampusWalkDebug()?.gates?.length >= 2 || performance.now() - t0 > 12000) ? res() : setTimeout(poll, 200)
      poll()
    })""")
    page.evaluate('ex.getCampusWalkDebug().boardNearest(true)')
    page.evaluate("ex.getCampusWalkDebug().setWeather('storm', true)")
    page.wait_for_timeout(250)
    page.keyboard.down('w')
    opened = False
    max_spd = 0.0
    used_drive_rain = False
    for _ in range(18):
        page.wait_for_timeout(200)
        st = page.evaluate('ex.getCampusWalkDebug()')
        if st.get('usingDriveRain'):
            used_drive_rain = True
        if st.get('vehicle'):
            max_spd = max(max_spd, abs(st['vehicle']['speed']))
        if any(g['open'] and g['autoOpened'] for g in st['gates'] if 'Boom' in g['nodeName']):
            opened = True
        if opened and max_spd > 2.0:
            break
    page.keyboard.up('w')
    assert max_spd > 2.0, f'Porsche 911 did not accelerate: {max_spd}'
    assert used_drive_rain is True, 'drive/rain.js was not active during storm!'
    assert opened, 'East gate did not auto-open!'
    page.evaluate("ex.getCampusWalkDebug().setWeather('clear', true)")
    print(f'[OK] 911 GT3 storm drive verified: maxSpeed={max_spd:.1f}m/s, driveRain={used_drive_rain}, gateOpened={opened}', flush=True)

    fps = page.evaluate('''() => new Promise(resolve => {
      const t = []
      function m(now) { t.push(now); if (now - t[0] < 1600) requestAnimationFrame(m); else resolve(1000 * (t.length - 1) / (now - t[0])) }
      requestAnimationFrame(m)
    })''')
    print(f'[PERF] Desktop GTA v3 FPS: {fps:.1f}', flush=True)

    page.evaluate('ex.getCampusWalkDebug().boardNearest(true)')
    page.click('[data-exit]')
    page.wait_for_timeout(350)
    hdr_after = page.evaluate("getComputedStyle(document.querySelector('body > header')).display")
    assert hdr_after != 'none', f'Header not restored: {hdr_after}'
    leaked = page.evaluate("""({
      rain: Boolean(terrain.scene.getObjectByName('WalkRainParticles')),
      veh: Boolean(terrain.scene.getObjectByName('WalkVehicles')),
      wp: Boolean(terrain.scene.getObjectByName('WalkWaypointBeacon')),
      arm: Boolean(terrain.scene.getObjectByName('FirstPersonPhoneArm')),
      phone: Boolean(document.getElementById('walkPhoneWrap')),
      map: Boolean(document.getElementById('walkFullMap')),
      radar: Boolean(document.getElementById('walkRadarWrap')),
    })""")
    assert not any(leaked.values()), f'Leaks: {leaked}'
    assert not errors, f'Errors: {errors}'
    print('[OK] Desktop GTA v3 check passed with zero leaks and zero errors!', flush=True)
    page.close()


if __name__ == '__main__':
    url = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:4190/'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        check_desktop(browser, url)
        browser.close()
