"""Exercise the packaged uploader and lost responses against a disposable loopback queue."""
import http.cookiejar
import importlib.util
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
import cv2
import numpy as np
from unittest.mock import patch

from check_c3kit import ROOT, SERVER


def check_template(root,url):
    work = root/'template-kit'
    work.mkdir()
    with zipfile.ZipFile(ROOT/'public/templates/asset-v1.zip') as archive:
        archive.extractall(work)
    kit = importlib.util.module_from_spec(
        importlib.util.spec_from_file_location('test_template_upload',work/'contribute.py'))
    kit.__spec__.loader.exec_module(kit)
    kit.ORIGIN = url
    (work/'work.blend').write_bytes(b'fixture')
    meta = kit.template_metadata(
        '可调阅读灯','家具','桌面支架与灯头可独立调整，供稿方允许审核通过后公开复用。')
    def render(command,**_):
        stage = Path(command[-1])
        (stage/'model.blend').write_bytes(b'BLENDER'+bytes(kit.BLOCK))
        shutil.copyfile(ROOT/'public/dorm/c3-public.glb',stage/'model.glb')
        for name in kit.FILES[2:]:
            (stage/name).write_bytes(b'fixture')
        (stage/'render.json').write_text(json.dumps(dict(warnings=[],blankViews=[])),encoding='utf-8')
    with patch.object(kit.subprocess,'run',side_effect=render):
        kit.prepare('fixture-blender',template=meta)
    review = json.loads((kit.OUT/'review.json').read_text(encoding='utf-8'))
    assert review['templateCandidate']==meta and review['asset'] is None and review['originals']==[]
    assert not (work/'asset.json').exists()
    code = review['version']
    try:
        kit.upload(code)
    except SystemExit as error:
        assert 'upload-template' in str(error)
    else:
        raise AssertionError('ordinary upload accepted a template candidate review')
    try:
        kit.upload(code,template=True,reuse_consent=False)
    except SystemExit as error:
        assert 'consent' in str(error)
    else:
        raise AssertionError('template upload succeeded without explicit public reuse consent')
    kit.upload(code,template=True,reuse_consent=True)
    receipt = json.loads((kit.OUT/f'receipt-{code}.json').read_text(encoding='utf-8'))
    assert receipt['templateCandidate'] and not receipt.get('assetId')
    assert receipt['status']=='review'
    with urllib.request.urlopen(url+'/api/template-context',timeout=10) as response:
        assert all(row['id']!=receipt['id'] for row in json.load(response)['templates'])
    kit.status(code)
    print('PASS',code,'private template candidate, explicit consent and distinct route')


def check(root, url, original=None):
    assert url.startswith('http://127.0.0.1:')
    work = root/'kit'
    with zipfile.ZipFile(ROOT/'public/templates/asset-v1.zip') as archive:
        archive.extractall(work)
    spec = importlib.util.spec_from_file_location('test_upload',work/'contribute.py')
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    kit.ORIGIN = url
    if original:
        for name in ['asset.json','work.blend','claim.json']:
            if (original/name).exists():
                shutil.copyfile(original/name,work/name)
        kit.OUT.mkdir()
        for name in (*kit.FILES,'compare.png','review.json'):
            if (original/'output'/name).exists():
                shutil.copyfile(original/'output'/name,kit.OUT/name)
        code = json.loads((kit.OUT/'review.json').read_text())['version']
    else:
        (work/'asset.json').write_text(json.dumps(dict(kind='工位',spaceId='c8-f4')))
        (work/'work.blend').write_bytes(b'fixture')
        kit.OUT.mkdir()
        for name in kit.FILES:
            (kit.OUT/name).write_bytes(b'fixture')
        (kit.OUT/'model.blend').write_bytes(b'BLENDER'+bytes(kit.BLOCK))
        shutil.copyfile(ROOT/'public/dorm/c3-public.glb',kit.OUT/'model.glb')
        source = kit.source_hash(work/'work.blend',kit.metadata(),'')
        files = kit.hashes(kit.OUT,False)
        code = kit.version(files,source)
        (kit.OUT/'review.json').write_text(json.dumps(dict(
            workflow=2,draft=False,files=files,work=source,version=code)))

    sent = []
    original_open = urllib.request.OpenerDirector.open

    def lose_response(client, request, *args, **kwargs):
        response = original_open(client,request,*args,**kwargs)
        if response.url.endswith('/api/asset-submissions'):
            sent.append(int(request.get_header('X-upload-offset')))
            if len(sent) == 1 or response.status == 201:
                response.close()
                raise TimeoutError('simulated response loss')
        return response

    def tasks():
        with urllib.request.urlopen(url+'/api/community/tasks',timeout=10) as response:
            return [t for t in json.load(response) if t.get('sourceVersion') == code]

    receipt = kit.OUT/f'receipt-{code}.json'
    with patch.object(urllib.request.OpenerDirector,'open',lose_response):
        try:
            kit.upload(code)
        except SystemExit as error:
            assert 'without retrying' in str(error),error
        else:
            raise AssertionError('first block was retried')
        assert sent == [0] and not receipt.exists() and not tasks()
        kit.upload(code)
        assert len(sent) > 1 and sent == list(range(0,len(sent)*kit.BLOCK,kit.BLOCK))
        assert receipt.exists()
        saved = json.loads(receipt.read_text())
        receipt.unlink()
        count = len(sent)
        kit.status(code)
        assert json.loads(receipt.read_text()) == saved and len(sent) == count
    [task] = tasks()
    assert task['id'] == saved['id'] and task['status'] == 'calibrate'
    assert 'uploadHash' not in task and 'receiptHash' not in task
    for item in task['files']:
        with urllib.request.urlopen(url+item['url'].replace('/api/','/api/community/'),timeout=10) as r:
            assert r.read() == (kit.OUT/item['name']).read_bytes()
    assert len(task['files']) == 2
    assert kit.progress(kit.guest(True),code,dict(key=secrets.token_hex(32))) == {'offset':0}
    client = kit.guest(True)
    req = urllib.request.Request(url+'/api/tasks/'+saved['id']+'/bind',
        data=json.dumps(dict(binding=saved['binding'])).encode(),
        headers={'Origin':url,'Content-Type':'application/json'})
    with client.open(req,timeout=10) as response:
        assert response.status == 200
    result = kit.progress(client,code,kit.pending_upload(code))
    assert result['bound'] and 'binding' not in result
    receipt.unlink()
    (kit.OUT/f'pending-{code}.json').unlink()
    try:
        kit.upload(code)
    except urllib.error.HTTPError as error:
        assert error.code == 409
    else:
        raise AssertionError('duplicate version accepted')
    assert len(tasks()) == 1
    print('PASS',code,len(sent),'blocks, resume, lost receipt, exact files, binding and deduplication')
    if original:
        return

    owner = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    owner.addheaders = [('User-Agent', 'OpenZGCA-Assets/1.0')]
    owner.open(url+'/api/me', timeout=15).close()
    def post(client,path,body):
        req = urllib.request.Request(url+path,data=json.dumps(body).encode(),
            headers={'Origin':url,'Content-Type':'application/json'})
        with client.open(req,timeout=15) as response:
            return json.load(response)
    claim = post(owner,'/api/claims',dict(spaceId='c8-f4',nickname='测试',name='东侧工位',description='测试区域'))['claim']
    authorize = '/api/claims/'+claim['id']+'/authorize'
    try:
        post(client,authorize,{})
    except urllib.error.HTTPError as error:
        assert error.code==409
    else:
        raise AssertionError('non-owner could issue a grant')
    token = post(owner,authorize,{})['token']
    (work/'claim.json').write_text(json.dumps(dict(id=claim['id'],token=token)))
    directory = work/'reference'/'originals'
    directory.mkdir(parents=True)
    shutil.copyfile(ROOT/'public/dorm/render.webp',directory/'private.webp')
    clip = directory/'private.mp4'
    writer = cv2.VideoWriter(str(clip),cv2.VideoWriter_fourcc(*'mp4v'),5,(96,96))
    for i in range(5):
        writer.write(np.full((96,96,3),i*40,dtype=np.uint8))
    writer.release()
    (directory.parent/'frame.jpg').write_bytes(b'not an original')
    assert not kit.originals(True)
    def prepare_fixture():
        media = kit.originals()
        assert len(media)==2
        source = kit.review_source(work/'work.blend',kit.metadata(),*kit.reservation(),media)
        value = kit.version(files,source)
        (kit.OUT/'review.json').write_text(json.dumps(dict(workflow=2,draft=False,files=files,
            work=source,version=value,originals=media)))
        return value
    code = prepare_fixture()
    (directory/'added.jpg').write_bytes(b'new')
    try:
        kit.upload(code)
    except SystemExit as error:
        assert 'mismatch' in str(error)
    else:
        raise AssertionError('changed originals were sent')
    (directory/'added.jpg').unlink()
    kit.upload(code)
    record = json.loads((kit.OUT/f'receipt-{code}.json').read_text())
    assert record['bound'] and record['mediaCount']==2 and 'binding' not in record
    with owner.open(url+'/api/tasks') as response:
        task = json.load(response)[0]
    assert task['mine'] and task['claimId']==claim['id'] and 'grantHash' not in task
    captures = [f for f in task['files'] if f.get('media')]
    assert len(captures)==2 and all(f['refinementConsent'] and f['modelVersion']==1 and
        f['redacted'] and not f['openSource'] and 'private' not in f['name'] for f in captures)
    assert any(f.get('audioStripped') for f in captures) and any(f.get('exifStripped') for f in captures)
    for item in captures:
        try:
            client.open(url+item['url'])
        except urllib.error.HTTPError as error:
            assert error.code in (403,404)
        else:
            raise AssertionError('private media visible to another guest')
    (work/'work.blend').write_bytes(b'second version')
    try:
        kit.upload(prepare_fixture())
    except urllib.error.HTTPError as error:
        assert error.code==409
    else:
        raise AssertionError('reused grant accepted')
    print('PASS private image and video, approval, automatic binding, isolation, single-use grant')

    check_template(root,url)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='oz-upload-') as root:
        with subprocess.Popen(['node','--input-type=module','-e',SERVER,root],cwd=ROOT,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                check(Path(root),server.stdout.readline().strip(),Path(sys.argv[1]) if len(sys.argv)>1 else None)
            finally:
                server.communicate('stop',timeout=10)
