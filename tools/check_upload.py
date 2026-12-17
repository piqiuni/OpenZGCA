"""Exercise the packaged uploader and lost responses against a disposable loopback queue."""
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
from unittest.mock import patch

from check_c3kit import ROOT, SERVER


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
    assert task['id'] == saved['id'] and task['status'] == 'review'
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


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='oz-upload-') as root:
        with subprocess.Popen(['node','--input-type=module','-e',SERVER,root],cwd=ROOT,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                check(Path(root),server.stdout.readline().strip(),Path(sys.argv[1]) if len(sys.argv)>1 else None)
            finally:
                server.communicate('stop',timeout=10)
