"""Exercise the shipped Blender kit against an isolated, loopback-only guest queue."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT/'public'/'templates'/'c3-dorm-v1.zip'
SCRIPTS = ['README.md','camera_solver.py','contribute.py','prepare.py','project_state.py','reference.py','review.py','spatial_validate.py','verify_views.py']
ALIGNMENT = ['alignment.mjs','alignment-viewer.js','alignment.html','alignment.css',
             'licenses/gltf-transform.txt','licenses/property-graph.txt','licenses/three.txt','licenses/lucide.txt']
SCRIPTS = sorted(SCRIPTS + ALIGNMENT)
SERVER = """
import {createServer} from 'node:http'
import {guestHandler,guestHost} from './server/guest.js'
const handle = guestHandler(process.argv[1],process.argv[1])
const server = createServer((req,res) => {
  // Emulate the TLS proxy for a temporary HTTP test origin.
  if (!req.url.startsWith('/api/community/')) {
    if (req.headers.origin === 'http://' + req.headers.host) req.headers.origin = 'https://' + guestHost
    req.headers.host = guestHost
    const set = res.setHeader.bind(res)
    res.setHeader = (key,value) => set(key, key === 'Set-Cookie' ? value.replace('; Secure','') : value)
  }
  handle(req,res,() => res.writeHead(404).end())
})
server.listen(0,'127.0.0.1',() => console.log('http://127.0.0.1:' + server.address().port))
process.stdin.once('data',()=>server.close(()=>process.exit()))
"""


def reject(kit, code, reason):
    try:
        kit.upload(code)
    except SystemExit as error:
        assert reason in str(error), error
        return
    raise AssertionError('Unexpected upload')


def reference_clip(work):
    video = work/'工位参考.avi'
    writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*'MJPG'), 10, (320,180))
    assert writer.isOpened()
    try:
        for i in range(30):
            image = np.full((180,320,3), 50, np.uint8)
            cv2.rectangle(image,(20+i*4,40),(140+i*4,115),(50,135,230),-1)
            writer.write(image)
    finally:
        writer.release()
    original = video.read_bytes()
    command = [sys.executable,'reference.py',video.name,'--count','4']
    subprocess.run(command,cwd=work,check=True)
    frames = work/'reference'/'frames'
    assert (frames/'contact.jpg').is_file() and len(list(frames.glob('frame-*.jpg')))==4
    manifest = json.loads((frames/'evidence-manifest.json').read_text(encoding='utf-8'))
    assert manifest['decodeMode']=='sequential' and manifest['totalFrames']==30
    assert len(manifest['frames'])==4 and all('sha256' in f and 'frameIndex' in f for f in manifest['frames'])
    assert subprocess.run(command,cwd=work,capture_output=True).returncode != 0
    crop_dir = work/'reference'/'crops'
    subprocess.run([sys.executable,'reference.py','--crop',str(frames/'frame-01.jpg'),'--box','10,10,80,60','--label','gate_sign','--out',str(crop_dir)],cwd=work,check=True)
    assert (crop_dir/'crop-gate_sign.png').is_file()
    assert original == video.read_bytes()
    return frames/'frame-01.jpg'


def check_render(folder, draft=False):
    review = json.loads((folder/'review.json').read_text())
    report = json.loads((folder/'render.json').read_text(encoding='utf-8'))
    assert review['workflow']==2 and review['draft']==report['draft']==draft
    assert ('version' in review) == (not draft)
    assert report['meshes'] and report['glb']['meshes']
    for name in ['hero.png','angle.png','detail.png','subject.png','preview.png','plan.png','web.png']:
        image = cv2.imdecode(np.fromfile(folder/name, dtype=np.uint8),cv2.IMREAD_COLOR)
        assert image is not None and image.std(axis=(0,1)).max()>1, name
        assert report['views'][name]['source']==('model.glb' if name=='web.png' else 'model.blend')
        if name=='hero.png' and not draft:
            assert image.shape[:2]==(1080,1920)
    return report


def check(work, url):
    assert url.startswith('http://127.0.0.1:')
    digest = hashlib.sha256(KIT.read_bytes()).hexdigest()
    assert digest == json.loads(KIT.with_suffix('.json').read_text())['sha256']
    assert digest in KIT.with_suffix('.txt').read_text(encoding='utf-8')
    with zipfile.ZipFile(KIT) as archive:
        assert sorted(archive.namelist()) == sorted(SCRIPTS+['template.blend'])
        archive.extractall(work)
    shutil.copyfile(work/'template.blend', work/'work.blend')
    subprocess.run([sys.executable, 'contribute.py', 'prepare'], cwd=work, check=True)
    check_render(work/'output')
    glb=(work/'output'/'model.glb').read_bytes()
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert doc['images'] and all('bufferView' in i and 'uri' not in i for i in doc['images'])
    assert any('baseColorTexture' in m['pbrMetallicRoughness'] for m in doc['materials'])
    for mat in doc['materials']:
        if 'normalTexture' in mat and 'baseColorTexture' in mat['pbrMetallicRoughness']:
            normal = doc['textures'][mat['normalTexture']['index']]['source']
            color = doc['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]['source']
            assert normal != color
    assert any('TEXCOORD_0' in m['primitives'][0]['attributes'] for m in doc['meshes'])
    spec = importlib.util.spec_from_file_location('contribute', work/'contribute.py')
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    kit.ORIGIN = url
    code = json.loads((kit.OUT/'review.json').read_text())['version']
    reject(kit, 'wrong', 'mismatch')
    for path in [work/'work.blend', *(kit.OUT/name for name in kit.FILES)]:
        original = path.read_bytes()
        path.write_bytes(original+b'changed')
        reject(kit, code, 'mismatch')
        path.write_bytes(original)
    kit.upload(code)
    reject(kit, code, 'receipt')
    receipt = json.loads((kit.OUT/f'receipt-{code}.json').read_text())
    def get(path):
        with urllib.request.urlopen(url+path,timeout=10) as response:
            return response.read()
    assert all(t['id'] != receipt['id'] for t in json.loads(get('/api/tasks')))
    task = json.loads(get('/api/community/tasks'))[0]
    assert task['id'] == receipt['id'] and task['status'] == 'calibrate'
    assert task['spaceId'] == 'c3' and task['scope'] == 'interior' and not task['openSource']
    assert [f['name'] for f in task['files']] == list(kit.FILES[:2])
    for item in task['files']:
        assert not item['openSource']
        assert get(item['url'].replace('/api/', '/api/community/')) == (kit.OUT/item['name']).read_bytes()
        try:
            get(item['url'])
        except urllib.error.HTTPError as error:
            assert error.code == 404
        else:
            raise AssertionError('Private file visible')
    print('Verified archive, render, approval, private review and local receipt.')
    # Test the general submission route and the one-use receipt with synthetic reference data.
    (work/'.local'/'community'/'desks.json').write_text(json.dumps({'A82001':{'floor':'c8-f2','cells':[[1,1],[2,2]]}}))
    work = work/'generic'
    general = KIT.with_name('asset-v1.zip')
    digest = hashlib.sha256(general.read_bytes()).hexdigest()
    prompt = general.with_suffix('.txt').read_text(encoding='utf-8')
    assert digest == json.loads(general.with_suffix('.json').read_text())['sha256']
    assert digest in prompt and 'asset-v1.zip' in prompt and 'c3-dorm' not in prompt
    assert all(term in prompt for term in (
        '2 图','3 图','实景原帧｜原始底模｜修改后模型',
        'overview-plan.png','Subagent','qa-report.json',
        'extract-base','不要要求用户再次绑定'))
    with zipfile.ZipFile(general) as archive:
        assert sorted(archive.namelist()) == SCRIPTS
        archive.extractall(work)
    frame = reference_clip(work)
    spec = importlib.util.spec_from_file_location('general',work/'contribute.py')
    kit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(kit)
    kit.ORIGIN = url
    try:
        kit.metadata()
    except SystemExit as error:
        assert 'asset.json' in str(error)
    else:
        raise AssertionError('Generic kit must not default to the dorm route')
    blender = shutil.which('blender') or next(Path('C:/Programs').glob('Blender Foundation/Blender */blender.exe'))
    subprocess.run([blender,'-b','--factory-startup','-Y','--python-exit-code','1','--python-expr',
                    "import bpy; obj=bpy.data.objects['Cube']; obj.name='Desk'; obj.dimensions=(1.2,.7,.75); "
                    "obj.location.z=.375; mat=bpy.data.materials.new('Desk'); mat.use_nodes=True; "
                    "s=bpy.context.scene; root=bpy.data.objects.new('Row',None); s.collection.objects.link(root); "
                    "root.rotation_euler.z=.16; obj.parent=root; "
                    "other=obj.copy(); s.collection.objects.link(other); other.location.x=1.25; "
                    "env=bpy.data.collections.new('Environment'); s.collection.children.link(env); "
                    "floor=bpy.data.objects.new('Floor',obj.data.copy()); env.objects.link(floor); "
                    "floor.dimensions=(5,4,.06); floor.location.z=-.03; "
                    "obj.data.materials.clear(); obj.data.materials.append(mat); t=mat.node_tree; "
                    "n=t.nodes.new('ShaderNodeTexNoise'); ramp=t.nodes.new('ShaderNodeValToRGB'); "
                    "p=next(x for x in t.nodes if x.type=='BSDF_PRINCIPLED'); p.inputs['Metallic'].default_value=.73; "
                    "t.links.new(n.outputs['Fac'],ramp.inputs['Fac']); t.links.new(ramp.outputs['Color'],p.inputs['Roughness']); "
                    "bpy.ops.wm.save_as_mainfile(filepath="+repr(str(work/'work.blend'))+")"],check=True)
    meta = work/'asset.json'
    meta.write_text(json.dumps(dict(kind='工位',reference='A82001',note='靠窗')),encoding='utf-8')
    client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
    client.open(url+'/api/me').close()
    request=urllib.request.Request(url+'/api/claims',data=json.dumps(dict(
        spaceId='c8-f2',nickname='测试作者',name='窗边桌面',description='靠窗第二排')).encode(),
        headers={'Origin':url,'Content-Type':'application/json'})
    with client.open(request) as response:
        claim=json.load(response)['claim']
    claim_file = work/'claim.json'
    claim_file.write_text(json.dumps({'id':claim['id']}))
    kit.prepare(None,draft=True,reference=frame)
    check_render(work/'draft',draft=True)
    assert (work/'draft'/'compare.png').exists() and not (kit.OUT/'review.json').exists()
    reject(kit,'draft','No final review')
    kit.prepare(None,reference=frame)
    report = check_render(kit.OUT)
    assert report['environmentCount'] and report['glb']['environmentCount']
    glb=(kit.OUT/'model.glb').read_bytes()
    doc=json.loads(glb[20:20+int.from_bytes(glb[12:16],'little')])
    assert {'Environment','Row'} <= {node.get('name') for node in doc['nodes']}
    assert not doc.get('cameras') and 'KHR_lights_punctual' not in doc.get('extensions',{})
    subprocess.run([blender,'-b','--factory-startup','-Y',str(kit.OUT/'model.blend'),'--python-exit-code','1','--python-expr',
                    "import bpy; s=bpy.context.scene; assert s.camera and any(o.type=='LIGHT' for o in s.objects); "
                    "d=s.objects['Desk']; assert d.parent.name=='Row' and d.data==s.objects['Desk.001'].data; "
                    "assert abs(d.parent.matrix_world.to_euler().z-.16)<.001 and abs(d.location.z-.375)<.001; "
                    "assert s.objects['Floor'] in list(bpy.data.collections['Environment'].objects); "
                    "t=s.objects['Desk'].active_material.node_tree; assert len(t.links)==3; "
                    "p=next(x for x in t.nodes if x.type=='BSDF_PRINCIPLED'); assert abs(p.inputs['Metallic'].default_value-.73)<.001"],check=True)
    code = json.loads((kit.OUT/'review.json').read_text())['version']
    comparison = kit.OUT/'compare.png'
    original = comparison.read_bytes()
    comparison.write_bytes(original+b'changed')
    reject(kit,code,'mismatch')
    comparison.write_bytes(original)
    original = meta.read_bytes()
    meta.write_text(json.dumps(dict(kind='工位',note='C3')),encoding='utf-8')
    reject(kit,code,'mismatch')
    meta.write_bytes(original)
    claim_file.unlink()
    reject(kit,code,'mismatch')
    claim_file.write_text(json.dumps({'id':claim['id']}))
    kit.upload(code)
    receipt = json.loads((kit.OUT/f'receipt-{code}.json').read_text())
    assert receipt['assetId']=='A82001'
    assert receipt['claimId']==claim['id']
    def post(op,body,status=200):
        request=urllib.request.Request(url+'/api/tasks/'+receipt['id']+'/'+op,data=json.dumps(body).encode(),
            headers={'Origin':url,'Content-Type':'application/json'})
        try:
            with client.open(request) as r:
                assert r.status==status
                return json.load(r)
        except urllib.error.HTTPError as error:
            assert error.code==status, error.read()
    post('position',dict(revision=1),404)
    linked=post('bind',dict(binding=receipt['binding'],claimId=receipt['claimId']))
    assert linked['claimId']==claim['id'] and linked['nickname']==claim['nickname'] and linked['claimName']==claim['name']
    assert linked['spaceId']=='c8-f2' and linked['asset']['ambiguous'] and 'receiptHash' not in linked
    post('bind',dict(binding=receipt['binding']),404)
    post('position',dict(revision=1,spaceId='c3-f3',point=[0,0]),400)
    moved=post('position',dict(revision=1,spaceId='c3-f3',point=[148,-21],yaw=90))
    assert moved['asset']['id']=='A82001' and moved['asset']['point']==[148,-21]
    post('position',dict(revision=1),409)
    print('Verified generic kit, ID matching, binding and repositioning.')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='oz-c3-') as root:
        with subprocess.Popen(['node','--input-type=module','-e',SERVER,root],cwd=ROOT,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
            try:
                check(Path(root), server.stdout.readline().strip())
            finally:
                server.communicate('stop',timeout=10)
