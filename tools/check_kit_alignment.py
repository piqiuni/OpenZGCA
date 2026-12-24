"""Exercise the shipped local alignment workflow against a disposable public reference API."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from zipfile import ZipFile

from PIL import Image
from playwright.sync_api import sync_playwright
from check_c3_update import reviewed_kit

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT/'public/templates/asset-v1.zip'


class Server(ThreadingHTTPServer):
    daemon_threads = True


def exercise(folder):
    with ZipFile(ARCHIVE) as archive:
        archive.extractall(folder)
    (folder/'asset.json').write_text(json.dumps({'kind':'家具','spaceId':'c8-f4'}),encoding='utf-8')
    def prepare_fixture():
        meta = (folder/'asset.json').read_bytes()
        kit,_ = reviewed_kit(folder,'http://127.0.0.1')
        (folder/'asset.json').write_bytes(meta)
        path = folder/'output/review.json'
        review = json.loads(path.read_text(encoding='utf-8'))
        review['asset'] = json.loads(meta)
        review['work'] = kit.review_source(folder/'work.blend',kit.metadata(),'','',[])
        review['version'] = kit.version(review['files'],review['work'])
        path.write_text(json.dumps(review),encoding='utf-8')
    prepare_fixture()
    model=(folder/'output/model.glb').read_bytes()
    identifier='a'*64
    floor={'id':'c8-f4','kind':'floor','parentId':'c8','center':[0,0],'edition':1,
           'polygon':[[-5,-5],[5,-5],[5,5],[-5,5]]}
    placement={'spaceId':'c8-f4','id':identifier,'modelUrl':f'/api/floor-previews/{identifier}',
               'point':[1,1],'polygon':[[0,0],[2,0],[2,2],[0,2]],'yaw':30,'scale':1,'height':0,
               'name':'公开参考房间','version':'fixture'}
    state={'edition':1,'spaces':[floor],'previews':[placement]}
    changed=False
    uploads=[]

    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*_): pass
        def send(self,status,data,content):
            self.send_response(status)
            self.send_header('Content-Type',content)
            self.send_header('Content-Length',str(len(data)))
            if self.path=='/api/me':
                self.send_header('Set-Cookie','__Host-openzgca-guest=test; Secure; Path=/')
            self.end_headers()
            self.wfile.write(data)
        def do_POST(self):
            body=self.rfile.read(int(self.headers['Content-Length']))
            if self.path=='/api/submission-status':
                return self.send(200,b'{"offset":0}','application/json')
            uploads.append((self.path,body))
            return self.send(400,b'{}','application/json')
        def do_GET(self):
            nonlocal changed
            if self.path=='/api/me':
                return self.send(200,b'{"guest":true}','application/json')
            if self.path=='/api/template-context?spaceId=c8-f4':
                return self.send(200,b'{"templates":[],"assets":[]}', 'application/json')
            if self.path=='/api/spaces':
                payload=json.loads(json.dumps(state))
                if changed:
                    payload['previews'][0]['point']=[2,1]
                return self.send(200,json.dumps(payload).encode(),'application/json')
            if self.path==f'/api/floor-previews/{identifier}':
                return self.send(200,model,'model/gltf-binary')
            path=(folder/self.path.lstrip('/')).resolve()
            if path.is_relative_to(folder.resolve()) and path.is_file():
                content='text/html' if path.suffix=='.html' else 'text/css' if path.suffix=='.css' else 'application/javascript'
                return self.send(200,path.read_bytes(),content)
            return self.send(404,b'not found','text/plain')

    server=Server(('127.0.0.1',0),Handler)
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    origin=f'http://127.0.0.1:{server.server_port}'
    contributor=(folder/'contribute.py').read_text(encoding='utf-8')
    (folder/'contribute.py').write_text(contributor.replace('https://openzgca.resha.top',origin),encoding='utf-8')

    def command(*args):
        return subprocess.run([sys.executable,'-X','utf8','contribute.py',*args],cwd=folder,capture_output=True,
                              encoding='utf-8',errors='replace',timeout=45)

    def run(action=''):
        return command('align',*action.split())

    try:
        assert command('inspect').returncode==0
        assert json.loads((folder/'output/template-review.json').read_text())['spaceId']=='c8-f4'
        initial_asset=(folder/'asset.json').read_bytes()
        initial=run()
        assert initial.returncode==0 and '版本码' not in initial.stdout,initial.stderr
        assert (folder/'asset.json').read_bytes()==initial_asset
        assert json.loads((folder/'output/review.json').read_text(encoding='utf-8'))['alignment']['status']=='pending'

        assert '公开预览不可用' not in initial.stderr+initial.stdout
        assert (folder/'output/alignment.png').is_file()
        with Image.open(folder/'output/alignment.png') as image:
            colors=image.convert('RGB').getcolors(1000000)
            assert sum(n for n,(r,g,b) in colors if r==245 and b==55)>100
            assert sum(n for n,(r,g,b) in colors if r<175 and b>r and g>r and r not in (38,81))>100
        assert (folder/'output/alignment.html').is_file()
        html=(folder/'output/alignment.html').read_text(encoding='utf-8')
        assert "script-src 'self'" in html and "style-src 'self'" in html
        assert 'unsafe-inline' not in html and 'alignment-viewer.js' in html
        assert 'image/png' not in html
        center=run('confirm')
        assert center.returncode!=0 and '占位' in center.stderr+center.stdout
        (folder/'anchors.json').write_text('[[[0,0],[-1,1]],[[2,0],[-1,-1]]]')
        paired=run('pairs anchors.json')
        assert paired.returncode==0,paired.stderr
        assert json.loads((folder/'output/alignment.json').read_text(encoding='utf-8'))['pose']=={'point':[-1,1],'yaw':90}
        moved=run('pose -1 -1 45')
        assert moved.returncode==0,moved.stderr
        before=json.loads((folder/'output/alignment.json').read_text(encoding='utf-8'))
        assert before['placed'] and before['pose']=={'point':[-1,-1],'yaw':45}
        metadata=json.loads((folder/'asset.json').read_text(encoding='utf-8'))
        metadata['point']=[99,99]
        (folder/'asset.json').write_text(json.dumps(metadata),encoding='utf-8')
        prepare_fixture()
        outside_asset=run()
        assert outside_asset.returncode!=0 and '现有坐标' in outside_asset.stderr
        metadata['point']=[-1.1,-1.2]
        (folder/'asset.json').write_text(json.dumps(metadata),encoding='utf-8')
        prepare_fixture()
        assert run('confirm').returncode!=0
        assert run().returncode==0
        before=json.loads((folder/'output/alignment.json').read_text(encoding='utf-8'))
        assert before['pose']['point']==metadata['point']
        invalid=run('pose 100 100 0')
        assert invalid.returncode!=0 and '超出' in invalid.stderr+invalid.stdout
        outside=json.loads((folder/'output/alignment.json').read_text(encoding='utf-8'))
        outside['pose']['point']=[100,100]
        outside['poseHash']=hashlib.sha256(json.dumps(outside['pose'],separators=(',',':')).encode()).hexdigest()
        (folder/'output/alignment.json').write_text(json.dumps(outside))
        rejected=run('confirm')
        assert rejected.returncode!=0 and '楼层范围' in rejected.stderr+rejected.stdout
        (folder/'output/alignment.json').write_text(json.dumps(before))

        errors=[]
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
            for width,height in [(1440,900),(390,844)]:
                page=browser.new_page(viewport={'width':width,'height':height})
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
                page.goto(origin+'/output/alignment.html')
                page.locator('canvas').wait_for()
                try:
                    page.locator('#save:not([disabled])').wait_for(timeout=5000)
                except Exception as error:
                    raise AssertionError((page.locator('#status').text_content(),errors)) from error
                page.locator('#x').fill('-1.2')
                page.locator('#z').fill('-1.3')
                page.locator('#yaw').fill('46')
                with page.expect_download() as event:
                    page.get_by_role('button',name='导出位置给 Codex').click()
                downloaded=Path(event.value.path()).read_text(encoding='utf8')
                coords=json.loads(downloaded)
                assert coords['spaceId']=='c8-f4' and coords['point']==[-1.2,-1.3] and coords['yaw']==46
                box=page.locator('canvas').bounding_box()
                assert box['width']>0 and box['height']>0
                main=page.locator('main').bounding_box()
                assert main['width']<=width
                unit=min(box['width']/16,max(1,box['height']-92)/16)
                start=(box['x']+box['width']/2-unit,box['y']+box['height']/2-unit*1.2)
                original_x=float(page.locator('#x').input_value())
                page.mouse.move(*start)
                page.mouse.down()
                page.mouse.move(start[0]+50,start[1]+30,steps=5)
                page.mouse.up()
                assert abs(float(page.locator('#x').input_value())-original_x)>.5
                page.screenshot(path=Path(tempfile.gettempdir())/f'openzgca-alignment-{width}.png')
                page.close()
            local=browser.new_page(viewport={'width':1280,'height':800})
            local.on('pageerror',lambda e:errors.append(str(e)))
            local.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
            local.goto((folder/'output/alignment.html').as_uri())
            local.locator('canvas').wait_for()
            local.locator('#save:not([disabled])').wait_for()
            local.close()
            browser.close()
        assert not errors,errors

        exported=folder/'placement.json'
        exported.write_text(json.dumps(coords),encoding='utf-8')
        imported=command('align','import',str(exported))
        assert imported.returncode==0,imported.stderr
        changed=True
        stale=run('confirm')
        assert stale.returncode!=0 and '已经变化' in stale.stderr
        refreshed=run()
        assert refreshed.returncode==0,refreshed.stderr
        assert json.loads((folder/'output/alignment.json').read_text(encoding='utf-8'))['key']!=before['key']
        ok=run('confirm')
        assert ok.returncode==0,ok.stderr
        confirmed=json.loads((folder/'asset.json').read_text(encoding='utf-8'))
        assert confirmed['point']==coords['point'] and confirmed['yaw']==coords['yaw']
        record=json.loads((folder/'output/review.json').read_text(encoding='utf-8'))
        assert record['alignment']['status']=='confirmed' and record['version'] in ok.stdout
        (folder/'output/alignment.png').write_bytes(b'altered')
        tampered=run('confirm')
        assert tampered.returncode!=0 and ('预览' in tampered.stderr or '草图' in tampered.stderr)
        changed=False
        assert not uploads
        assert "alignment-viewer.js" in ZipFile(ARCHIVE).namelist()
        print('Alignment API, projection, local editor, strict CSP, bounds, import and confirmation OK')
    finally:
        server.shutdown();server.server_close();thread.join(timeout=5)


if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='openzgca-align-') as tmp:
        exercise(Path(tmp))
