"""Prepare locally. Only upload sends models; status can recover a lost receipt."""
import argparse
import hashlib
import http.cookiejar
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import urllib.request
import urllib.error
from uuid import UUID

BASE = Path(__file__).resolve().parent
OUT = BASE/'output'
ORIGIN = 'https://openzgca.resha.top'
BLOCK = 2 * 1024**2
FILES = ('model.blend', 'model.glb', 'preview.png', 'plan.png', 'hero.png',
         'angle.png', 'detail.png', 'subject.png', 'web.png', 'render.json')


def hashes(folder, with_reference):
    names = FILES + (('compare.png',) if with_reference else ())
    return {name: hashlib.sha256((folder/name).read_bytes()).hexdigest() for name in names}


def version(digests, work):
    return hashlib.sha256((work + ''.join(digests.values())).encode()).hexdigest()[:12]


def metadata():
    path = BASE/'asset.json'
    if not path.exists():
        if not (BASE/'template.blend').is_file():
            raise SystemExit('Missing asset.json. Set the asset type and confirm its location before preparing.')
        return ''
    value = json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(value,dict) or set(value)-{'kind','reference','spaceId','note','point','yaw'}:
        raise SystemExit('Check asset.json fields')
    if value.get('kind') not in ['工位','宿舍','房间','家具','走廊','建筑','设施','其他']:
        raise SystemExit('Check asset type')
    return json.dumps(value,sort_keys=True)


def claim_id():
    path = BASE/'claim.json'
    if not path.exists():
        return ''
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        identifier = str(UUID(value['id']))
        if value == {'id':identifier}:
            return identifier
    except (ValueError, TypeError, KeyError, AttributeError):
        pass
    raise SystemExit('Invalid claim.json. Use only the id from the confirmed reservation.')


def source_hash(work, meta, claim):
    return hashlib.sha256(work.read_bytes()+meta.encode()+claim.encode()).hexdigest()


def prepare(executable, draft=False, reference=None):
    blender = executable or shutil.which('blender')
    if not blender:
        for root in [os.getenv('ProgramFiles', ''), 'C:/Programs']:
            found = sorted(Path(root).glob('Blender Foundation/Blender */blender.exe'))
            if found:
                blender = found[-1]
                break
    if not blender:
        raise SystemExit('Blender missing. Pass --blender PATH (Blender 5.2 recommended).')
    work = BASE/'work.blend'
    if not work.is_file():
        raise SystemExit('Save the edited Blender model as work.blend in the kit directory first.')
    destination = BASE/'draft' if draft else OUT
    destination.mkdir(exist_ok=True)
    if reference:
        spec = importlib.util.spec_from_file_location('oz_reference', BASE/'reference.py')
        helper = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helper)
        helper.libraries()
        reference = Path(reference).resolve(strict=True)
        if not reference.is_file():
            raise SystemExit('Choose a reference image or extracted frame.')
    meta = metadata()
    source = source_hash(work,meta,claim_id())
    cli = [str(blender), '-b', '--factory-startup', '-Y', '--python-exit-code', '1']
    # Keep the previous reviewed files intact if either Blender process fails.
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=destination) as temp:
        stage = Path(temp)
        flags = ['--', temp] + (['--asset'] if meta else [])
        subprocess.run([*cli, str(work), '-P', str(BASE/'prepare.py'), *flags], check=True)
        if (stage/'model.blend').stat().st_size > 64*1024**2:
            raise SystemExit('Export exceeds 64 MiB. Simplify the model.')
        subprocess.run([*cli, '-P', str(BASE/'review.py'), *flags] + (['--draft'] if draft else []), check=True)
        report = json.loads((stage/'render.json').read_text(encoding='utf-8'))
        blocked = {'hero.png','web.png'}.intersection(report['blankViews'])
        for warning in report['warnings']:
            print('Review warning:', warning)
        if reference:
            helper.compare(reference, stage/'hero.png', stage/'compare.png')
        digests = hashes(stage, bool(reference))
        if source != source_hash(work,metadata(),claim_id()):
            raise SystemExit('Work changed during export. Prepare again.')
        review = dict(workflow=2, draft=draft, files=digests, work=source,
                      asset=json.loads(meta) if meta else None)
        if not draft and not blocked:
            review['version'] = version(digests, source)
        (stage/'review.json').write_text(json.dumps(review, indent=2), encoding='utf-8')
        if not reference and (destination/'compare.png').exists():
            (destination/'compare.png').replace(destination/'previous-compare.png')
        for name in [*digests, 'review.json']:
            (stage/name).replace(destination/name)
    if blocked and not draft:
        raise SystemExit(f'No approval version. Check the camera and lighting in {sorted(blocked)} in {destination}.')
    print('Draft only, no upload.' if draft else 'Local review only: '+review['version'], destination)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise SystemExit('Unexpected redirect. Upload stopped.')


def guest(generic):
    client = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    client.addheaders = [('User-Agent', 'OpenZGCA-Assets/1.0' if generic else 'OpenZGCA-C3/1.0')]
    with client.open(ORIGIN+'/api/me', timeout=30) as response:
        if not json.load(response).get('guest'):
            raise SystemExit('Guest contribution service unavailable.')
    return client


def pending_upload(code, create=False, claim='', generic=False):
    if not re.fullmatch('[a-f0-9]{12}',code):
        raise SystemExit('Invalid version code.')
    path = OUT/f'pending-{code}.json'
    if create and not path.exists():
        with path.open('x',encoding='utf-8') as file:
            json.dump(dict(key=secrets.token_hex(32), claim=claim, generic=generic),file)
    if not path.is_file():
        raise SystemExit('No local upload key. For older kits, check with the reviewer before retrying.')
    state = json.loads(path.read_text(encoding='utf-8'))
    if not re.fullmatch('[a-f0-9]{64}',state['key']):
        raise SystemExit('Invalid local upload key.')
    return state


def progress(client, code, state):
    req = urllib.request.Request(ORIGIN+'/api/submission-status',
        data=json.dumps(dict(key=state['key'],version=code)).encode(),
        headers={'Origin':ORIGIN,'Content-Type':'application/json'})
    with client.open(req,timeout=30) as response:
        return json.load(response)


def save_receipt(code, state, record):
    if record.get('version') != code or not record.get('id') or not record.get('assetId'):
        raise SystemExit('Unexpected response. Check with reviewer before retrying.')
    if record.get('bound'):
        print('Already bound:',record['id'],record['assetId'],record['status'])
        return
    if record.get('binding') != hashlib.sha256(('bind:'+state['key']).encode()).hexdigest():
        raise SystemExit('Receipt mismatch. Check with reviewer before retrying.')
    if state['claim']:
        record['claimId'] = state['claim']
    receipt = OUT/f'receipt-{code}.json'
    with tempfile.NamedTemporaryFile(mode='w',dir=OUT,delete=False,encoding='utf-8') as file:
        json.dump(record,file,indent=2)
    Path(file.name).replace(receipt)
    print('Submitted:',record['id'],record['assetId'],code,record['status'],receipt)
    print('Optional: add photos or videos? Import this receipt in Community Tasks to attach private media, or skip. No media sent.')


def status(code):
    state = pending_upload(code)
    record = progress(guest(state['generic']),code,state)
    if record.get('id'):
        save_receipt(code,state,record)
    else:
        print('No completed submission for this key. Acknowledged bytes:',record['offset'])


def upload(approval):
    if not (OUT/'review.json').is_file():
        raise SystemExit('No final review. Run prepare without --draft and obtain approval first.')
    review = json.loads((OUT/'review.json').read_text(encoding='utf-8'))
    if review.get('workflow') != 2 or review.get('draft') is not False or not review.get('version'):
        raise SystemExit('This review is a draft or outdated. Prepare a final version and review it first.')
    if (OUT/f'receipt-{review["version"]}.json').exists():
        raise SystemExit('This version already has a receipt. Do not resubmit.')
    digests = hashes(OUT, 'compare.png' in review['files'])
    meta = metadata()
    claim = claim_id()
    if (approval != version(digests, review['work']) or review['version'] != approval or review['files'] != digests or
            source_hash(BASE/'work.blend',meta,claim) != review['work']):
        raise SystemExit('Approval or file mismatch. Prepare again and request a new review.')
    state = pending_upload(approval,True,claim,bool(meta))
    boundary = hashlib.sha256(('upload:'+state['key']).encode()).hexdigest()[:48]
    body = bytearray()
    fields = [('version', approval), ('privacyConfirmed', '1')]
    if meta:
        fields.append(('asset',meta))
    for key, value in fields:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    for filename in FILES[:2]:
        content = (OUT/filename).read_bytes()
        if hashlib.sha256(content).hexdigest() != digests[filename]:
            raise SystemExit('Files changed; review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    body.extend(f'--{boundary}--\r\n'.encode())
    if len(body)>96*1024**2:
        raise SystemExit('Package exceeds 96 MiB')
    client = guest(bool(meta))
    current = progress(client,approval,state)
    if current.get('id'):
        return save_receipt(approval,state,current)
    digest = hashlib.sha256(body).hexdigest()
    offset = current['offset']
    if offset < 0 or offset >= len(body) or offset % BLOCK or (offset and current.get('digest') != digest):
        raise SystemExit('Server progress does not match the approved package.')
    url = ORIGIN+('/api/asset-submissions' if meta else '/api/c3-submissions')
    for start in range(offset,len(body),BLOCK):
        end = min(start+BLOCK,len(body))
        print(f'Uploading block {start//BLOCK+1}/{(len(body)+BLOCK-1)//BLOCK}',flush=True)
        req = urllib.request.Request(url,data=body[start:end],headers={
            'Origin':ORIGIN,'Content-Type':'application/octet-stream','X-Upload-Key':state['key'],
            'X-Upload-Version':approval,'X-Upload-Offset':str(start),'X-Upload-Size':str(len(body)),
            'X-Upload-Sha256':digest})
        try:
            with client.open(req,timeout=180) as response:
                record = json.load(response)
                if response.status == 201:
                    return save_receipt(approval,state,record)
                if response.status != 202 or record.get('offset') != end or end == len(body):
                    raise SystemExit('Unexpected upload progress. Check status before retrying.')
        except (OSError,http.client.HTTPException,ValueError) as error:
            if isinstance(error,urllib.error.HTTPError) and error.code < 500 and error.code != 408:
                raise
            print('Response lost. Checking status only, without resending models.',flush=True)
            record = progress(client,approval,state)
            if record.get('id'):
                return save_receipt(approval,state,record)
            raise SystemExit(f'No receipt yet. Acknowledged bytes: {record["offset"]}. Stopped without retrying.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='operation',required=True)
    build = commands.add_parser('prepare')
    build.add_argument('--blender')
    build.add_argument('--draft', action='store_true', help='Fast local review in draft/, without an upload version')
    build.add_argument('--reference', type=Path, help='Local reference photo or frame for the side-by-side comparison')
    commands.add_parser('upload').add_argument('--approved-version', required=True)
    commands.add_parser('status').add_argument('--version',required=True)
    args = parser.parse_args()
    try:
        if args.operation == 'prepare':
            prepare(args.blender, args.draft, args.reference)
        elif args.operation == 'status':
            status(args.version)
        else:
            upload(args.approved_version)
    except urllib.error.HTTPError as error:
        raise SystemExit(f'HTTP {error.code}. Upload stopped. Check status before retrying.') from None
    except (urllib.error.URLError,TimeoutError,ConnectionError,http.client.HTTPException,json.JSONDecodeError):
        raise SystemExit('Response unavailable. No automatic retry. Use python contribute.py status --version VERSION.') from None
