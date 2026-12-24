"""Review locally. Only upload sends the approved model and its listed originals."""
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
import urllib.parse
from uuid import UUID

BASE = Path(__file__).resolve().parent
OUT = BASE/'output'
ORIGIN = 'https://openzgca.resha.top'
BLOCK = 2 * 1024**2
FILES = ('model.blend', 'model.glb', 'preview.png', 'plan.png', 'hero.png',
         'angle.png', 'detail.png', 'subject.png', 'web.png', 'render.json')
TEMPLATE_CATEGORIES = ('家具', '工位', '建筑', '设施', '通用部件', '其他')


def hashes(folder, with_reference):
    names = FILES + (('compare.png',) if with_reference else ())
    return {name: hashlib.sha256((folder/name).read_bytes()).hexdigest() for name in names}


def version(digests, work, alignment=None):
    if alignment:
        work += json.dumps(alignment,sort_keys=True)
    return hashlib.sha256((work + ''.join(digests.values())).encode()).hexdigest()[:12]


def inspect_templates(space):
    if not space and (BASE/'asset.json').exists():
        space = json.loads(metadata()).get('spaceId')
    query = '?' + urllib.parse.urlencode({'spaceId':space}) if space else ''
    with urllib.request.urlopen(ORIGIN+'/api/template-context'+query, timeout=30) as response:
        context = json.load(response)
    context.update(schemaVersion=1, spaceId=space, decision={'reuse':[], 'notes':''})
    OUT.mkdir(exist_ok=True)
    (OUT/'template-review.json').write_text(json.dumps(context,ensure_ascii=False,indent=2),encoding='utf-8')
    print('output/template-review.json', len(context['templates']), 'templates,',len(context['assets']), 'assets')


def alignment_command(mode, *args):
    subprocess.run(['node', 'alignment.mjs', ORIGIN, mode, *args],cwd=BASE,check=True)


def align(args):
    path = OUT/'review.json'
    review = json.loads(path.read_text(encoding='utf-8'))
    if not review.get('asset') or not (review.get('version') or review.get('alignment',{}).get('status')=='pending'):
        raise SystemExit('Complete a final prepare with asset.json first.')
    meta = metadata()
    media = originals(review.get('modelOnly') is True)
    claim, token = reservation()
    digests = hashes(OUT,'compare.png' in review['files'])
    if (digests != review['files'] or json.loads(meta) != review['asset'] or
            review_source(BASE/'work.blend',meta,claim,token,media) != review['work']):
        raise SystemExit('Files changed. Prepare again.')
    alignment_command('run',*args)
    result = json.loads((OUT/'alignment-result.json').read_text(encoding='utf-8'))
    review['alignment'] = result['decision']
    review.pop('version',None)
    if 'asset' in result:
        review['asset'] = result['asset']
        (BASE/'asset.json').write_text(json.dumps(review['asset'],indent=2),encoding='utf-8')
        review['work'] = review_source(BASE/'work.blend',metadata(),claim,token,media)
        review['version'] = version(digests,review['work'],review['alignment'])
        print('Local review only:',review['version'])
    path.write_text(json.dumps(review,indent=2),encoding='utf-8')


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


def template_metadata(title, category, description):
    values = {
        'title': title.strip() if isinstance(title, str) else '',
        'category': category if category in TEMPLATE_CATEGORIES else '',
        'description': description.strip() if isinstance(description, str) else '',
    }
    if not values['title'] or len(values['title']) > 180:
        raise SystemExit('Template title must contain 1 to 180 characters.')
    if not values['category']:
        raise SystemExit('Choose a supported template category.')
    if not values['description'] or len(values['description']) > 4000:
        raise SystemExit('Template description must contain 1 to 4000 characters.')
    return values


def reviewed_template(review):
    value = review.get('templateCandidate')
    if not isinstance(value, dict) or set(value) != {'title', 'category', 'description'}:
        raise SystemExit('This review is not an independent template candidate. Prepare it with --template-candidate.')
    expected = template_metadata(value.get('title'), value.get('category'), value.get('description'))
    if value != expected:
        raise SystemExit('Template review metadata is not normalized. Prepare again.')
    return expected


def reservation():
    path = BASE/'claim.json'
    if not path.exists():
        return '', ''
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        identifier = str(UUID(value['id']))
        if value == {'id':identifier}:
            return identifier, ''
        if set(value)=={'id','token'} and re.fullmatch('[a-f0-9]{64}',value['token']):
            return identifier, value['token']
    except (ValueError, TypeError, KeyError, AttributeError):
        pass
    raise SystemExit('Invalid claim.json. Check the reservation id and private token.')


def claim_id():
    return reservation()[0]


def originals(model_only=False):
    folder = BASE/'reference'/'originals'
    if model_only or not folder.exists():
        return []
    if folder.resolve() != folder or not folder.is_dir():
        raise SystemExit('Use a local reference/originals directory, without links.')
    result = []
    for path in sorted(folder.iterdir()):
        if path.name.startswith('.'):
            continue
        if (path.resolve()!=path or not path.is_file() or not path.stat().st_size or
                path.suffix.lower() not in ('.jpg','.jpeg','.png','.webp','.mp4','.mov','.webm')):
            raise SystemExit(f'Check reference/originals: {path.name}. Use only original photos and videos.')
        size = path.stat().st_size
        if len(result)>=50 or sum(f['size'] for f in result)+size>=256*1024**2:
            raise SystemExit('Too many or too large originals. Select up to 50, under 256 MiB including models.')
        digest = hashlib.sha256()
        with path.open('rb') as stream:
            for block in iter(lambda:stream.read(BLOCK), b''):
                digest.update(block)
        result.append(dict(name=path.name,size=size,sha256=digest.hexdigest()))
    return result


def review_source(work, meta, claim, token, media):
    source = source_hash(work,meta,claim)
    if not token and not media:
        return source
    return hashlib.sha256((source+token+json.dumps(media,sort_keys=True)).encode()).hexdigest()


def source_hash(work, meta, claim):
    return hashlib.sha256(work.read_bytes()+meta.encode()+claim.encode()).hexdigest()


def prepare(executable, draft=False, reference=None, model_only=False, template=None):
    if template and model_only:
        raise SystemExit('Template candidates are always model-only; omit --model-only.')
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
    claim, token = ('', '') if template else reservation()
    if template and claim:
        raise SystemExit('Remove claim.json before preparing an independent template candidate.')
    meta = json.dumps(template, sort_keys=True) if template else metadata()
    media = [] if template else originals(model_only or draft)
    source = review_source(work,meta,claim,token,media)
    cli = [str(blender), '-b', '--factory-startup', '-Y', '--python-exit-code', '1']
    # Keep the previous reviewed files intact if either Blender process fails.
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=destination) as temp:
        stage = Path(temp)
        flags = ['--', temp] + (['--asset'] if meta and not template else [])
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
        current_meta = json.dumps(template, sort_keys=True) if template else metadata()
        current_claim, current_token = ('', '') if template else reservation()
        if source != review_source(work,current_meta,current_claim,current_token,media):
            raise SystemExit('Work changed during export. Prepare again.')
        review = dict(workflow=2, draft=draft, files=digests, work=source,
                      asset=json.loads(meta) if meta and not template else None,
                      originals=media, modelOnly=model_only)
        if template:
            review['templateCandidate'] = template
        if not draft and sum(f['size'] for f in media)+sum((stage/name).stat().st_size for name in FILES[:2]) >= 256*1024**2-65536:
            raise SystemExit('Package too large. Reduce originals or prepare --model-only.')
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
    if not draft:
        print('Private originals for AI refinement:',len(media),sum(f['size'] for f in media),'bytes')
        for item in media:
            print(json.dumps(item['name'],ensure_ascii=False),item['size'])


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise SystemExit('Unexpected redirect. Upload stopped.')


def guest(generic):
    OUT.mkdir(parents=True,exist_ok=True)
    identity=OUT/'.identity.cookies'
    jar=http.cookiejar.MozillaCookieJar(str(identity))
    if identity.is_file():
        try:
            jar.load(ignore_discard=True,ignore_expires=True)
        except (OSError,http.cookiejar.LoadError):
            pass
    client = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPCookieProcessor(jar))
    client.addheaders = [('User-Agent', 'OpenZGCA-Assets/1.0' if generic else 'OpenZGCA-C3/1.0')]
    with client.open(ORIGIN+'/api/me', timeout=30) as response:
        if not json.load(response).get('guest'):
            raise SystemExit('Guest contribution service unavailable.')
    jar.save(ignore_discard=True,ignore_expires=True)
    try:
        identity.chmod(0o600)
    except OSError:
        pass
    return client


def pending_upload(code, create=False, claim='', generic=False, template=False):
    if not re.fullmatch('[a-f0-9]{12}',code):
        raise SystemExit('Invalid version code.')
    path = OUT/f'pending-{code}.json'
    if create and not path.exists():
        with path.open('x',encoding='utf-8') as file:
            route = 'template' if template else ('asset' if generic else 'c3')
            json.dump(dict(key=secrets.token_hex(32), claim=claim, route=route),file)
    if not path.is_file():
        raise SystemExit('No local upload key. For older kits, check with the reviewer before retrying.')
    state = json.loads(path.read_text(encoding='utf-8'))
    if not re.fullmatch('[a-f0-9]{64}',state['key']):
        raise SystemExit('Invalid local upload key.')
    return state


def pending_route(state):
    route = state.get('route')
    if route in ('c3', 'asset', 'template'):
        return route
    return 'asset' if state.get('generic') else 'c3'


def progress(client, code, state):
    req = urllib.request.Request(ORIGIN+'/api/submission-status',
        data=json.dumps(dict(key=state['key'],version=code)).encode(),
        headers={'Origin':ORIGIN,'Content-Type':'application/json'})
    with client.open(req,timeout=30) as response:
        return json.load(response)


def save_receipt(code, state, record):
    template = record.get('templateCandidate') is True
    if record.get('version') != code or not record.get('id') or (not template and not record.get('assetId')):
        raise SystemExit('Unexpected response. Check with reviewer before retrying.')
    if not record.get('bound') and record.get('binding') != hashlib.sha256(('bind:'+state['key']).encode()).hexdigest():
        raise SystemExit('Receipt mismatch. Check with reviewer before retrying.')
    if state['claim']:
        record['claimId'] = state['claim']
    receipt = OUT/f'receipt-{code}.json'
    with tempfile.NamedTemporaryFile(mode='w',dir=OUT,delete=False,encoding='utf-8') as file:
        json.dump(record,file,indent=2)
    Path(file.name).replace(receipt)
    identity = 'template candidate' if template else record['assetId']
    print('Submitted:',record['id'],identity,code,record['status'],receipt)
    if template:
        print('Private template candidate awaiting reviewer checks for source, permission and public reuse.')
        return
    print('Automatically linked.' if record.get('bound') else 'Not linked. Import the private receipt in Community Tasks.')
    print('Private originals received:',record.get('mediaCount',0))
    if record.get('calibrationPath'):
        print('Open the calibration page before review:',ORIGIN+record['calibrationPath'])


def status(code):
    state = pending_upload(code)
    record = progress(guest(pending_route(state) != 'c3'),code,state)
    if record.get('id'):
        save_receipt(code,state,record)
    else:
        print('No completed submission for this key. Acknowledged bytes:',record['offset'])


def upload(approval, template=False, reuse_consent=False):
    if not (OUT/'review.json').is_file():
        raise SystemExit('No final review. Run prepare without --draft and obtain approval first.')
    review = json.loads((OUT/'review.json').read_text(encoding='utf-8'))
    if review.get('workflow') != 2 or review.get('draft') is not False or not review.get('version'):
        raise SystemExit('This review is a draft or outdated. Prepare a final version and review it first.')
    if (OUT/f'receipt-{review["version"]}.json').exists():
        raise SystemExit('This version already has a receipt. Do not resubmit.')
    digests = hashes(OUT, 'compare.png' in review['files'])
    if template:
        if not reuse_consent:
            raise SystemExit('Public reuse consent is required for an independent template candidate.')
        template_value = reviewed_template(review)
        if reservation()[0]:
            raise SystemExit('Remove claim.json before uploading an independent template candidate.')
        if review.get('originals') or review.get('alignment'):
            raise SystemExit('Template candidates cannot contain originals or spatial alignment.')
        meta = json.dumps(template_value, sort_keys=True)
        claim, token, media = '', '', []
        route = 'template'
    else:
        if review.get('templateCandidate') is not None:
            raise SystemExit('This is a template candidate review. Use upload-template with explicit reuse consent.')
        meta = metadata()
        claim, token = reservation()
        media = originals(review.get('modelOnly') is True)
        route = 'asset' if meta else 'c3'
    if (approval != version(digests, review['work'], review.get('alignment')) or review['version'] != approval or review['files'] != digests or
            media != review.get('originals',[]) or review_source(BASE/'work.blend',meta,claim,token,media) != review['work']):
        raise SystemExit('Approval or file mismatch. Prepare again and request a new review.')
    if review.get('alignment') and not template:
        alignment_command('verify')
    state = pending_upload(approval,True,claim,route == 'asset',template)
    boundary = hashlib.sha256(('upload:'+state['key']).encode()).hexdigest()[:48]
    body = bytearray()
    fields = [('version', approval), ('privacyConfirmed', '1')]
    if template:
        fields.extend([
            ('templateCandidate', '1'), ('title', template_value['title']),
            ('templateCategory', template_value['category']), ('description', template_value['description']),
            ('reuseConsent', '1'),
        ])
    elif meta:
        fields.append(('asset',meta))
    if token:
        fields.extend([('claimId',claim),('claimToken',token)])
    if media:
        fields.append(('mediaConsent','1'))
    for key, value in fields:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    for filename in FILES[:2]:
        content = (OUT/filename).read_bytes()
        if hashlib.sha256(content).hexdigest() != digests[filename]:
            raise SystemExit('Files changed; review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    for index,item in enumerate(media,1):
        path = BASE/'reference'/'originals'/item['name']
        content = path.read_bytes()
        if hashlib.sha256(content).hexdigest()!=item['sha256']:
            raise SystemExit('Original changed. Review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="originals"; filename="capture-{index:02}{path.suffix.lower()}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    body.extend(f'--{boundary}--\r\n'.encode())
    if len(body)>256*1024**2:
        raise SystemExit('Package exceeds 256 MiB')
    block = 8*1024**2 if len(body)>96*1024**2 else BLOCK
    client = guest(route != 'c3')
    current = progress(client,approval,state)
    if current.get('id'):
        return save_receipt(approval,state,current)
    digest = hashlib.sha256(body).hexdigest()
    offset = current['offset']
    if offset < 0 or offset >= len(body) or offset % block or (offset and current.get('digest') != digest):
        raise SystemExit('Server progress does not match the approved package.')
    url = ORIGIN+{'template':'/api/template-candidates','asset':'/api/asset-submissions',
                  'c3':'/api/c3-submissions'}[route]
    for start in range(offset,len(body),block):
        end = min(start+block,len(body))
        print(f'Uploading block {start//block+1}/{(len(body)+block-1)//block}',flush=True)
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


def api_json(client,path,payload=None):
    data=None
    headers={'Origin':ORIGIN}
    if payload is not None:
        data=json.dumps(payload).encode()
        headers['Content-Type']='application/json'
    request=urllib.request.Request(ORIGIN+path,data=data,headers=headers,
                                   method='POST' if data is not None else 'GET')
    try:
        with client.open(request,timeout=30) as response:
            return response.status,json.load(response)
    except urllib.error.HTTPError as error:
        try:
            body=json.loads(error.read())
        except (ValueError,UnicodeDecodeError):
            body={}
        return error.code,body


def read_old_receipt(file):
    path=Path(file)
    if not path.is_file() or path.stat().st_size>16384:
        raise SystemExit('Invalid original receipt file.')
    try:
        record=json.loads(path.read_text(encoding='utf-8-sig'))
        identifier=str(UUID(record['id']))
        if identifier!=record['id'] or not re.fullmatch('[a-f0-9]{64}',record.get('binding','')):
            raise ValueError
        if record.get('claimId') is not None:
            claim=str(UUID(record['claimId']))
            if claim!=record['claimId']:
                raise ValueError
        return record
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
        raise SystemExit('Receipt needs a task id, private binding and optional claim id.') from None


def approved_update(approval):
    review=json.loads((OUT/'review.json').read_text(encoding='utf-8'))
    if review.get('workflow')!=2 or review.get('draft') is not False or review.get('version')!=approval:
        raise SystemExit('No final approval for this version. Prepare and review it first.')
    digests=hashes(OUT,'compare.png' in review['files'])
    meta=metadata()
    claim,token=reservation()
    media=originals(review.get('modelOnly') is True)
    if (approval!=version(digests,review['work'],review.get('alignment')) or review['files']!=digests or
            media!=review.get('originals',[]) or review_source(BASE/'work.blend',meta,claim,token,media)!=review['work']):
        raise SystemExit('Approval or files changed. Prepare and request a new review.')
    if review.get('alignment'):
        alignment_command('verify')
    return review,digests,meta,claim,token,media


def update_task(receipt_file,approval,changes):
    if not re.fullmatch('[a-f0-9]{12}',approval) or not changes.strip() or len(changes)>1000:
        raise SystemExit('Use a new 12-character version and a 1 to 1000 character change note.')
    old=read_old_receipt(receipt_file)
    review,digests,meta,claim,token,media=approved_update(approval)
    client=guest(bool(meta))
    tasks_status,tasks=api_json(client,'/api/tasks')
    if tasks_status!=200:
        raise SystemExit('Cannot read the original task.')
    task=next((item for item in tasks if item.get('id')==old['id']),None)
    if not task or not task.get('mine'):
        bind_payload={'binding':old['binding']}
        if old.get('claimId'):
            bind_payload['claimId']=old['claimId']
        bound_status,task=api_json(client,f'/api/tasks/{old["id"]}/bind',bind_payload)
        if bound_status!=200:
            tasks_status,tasks=api_json(client,'/api/tasks')
            task=next((item for item in tasks if item.get('id')==old['id']),None)
        if not task or not task.get('mine'):
            raise SystemExit('This receipt is already bound to another browser or tool identity.')
    state_name=OUT/f'task-update-{old["id"]}-{approval}.json'
    previous=json.loads(state_name.read_text(encoding='utf-8')) if state_name.is_file() else None
    if task.get('pendingVersion'):
        pending=next((item for item in task.get('versions',[]) if item.get('number')==task['pendingVersion']),None)
        if not pending or pending.get('changes')!=changes.strip():
            raise SystemExit('The original task already has a different pending version.')
        link_status,link=api_json(client,f'/api/tasks/{old["id"]}/calibration-link',{})
        calibration=link.get('calibrationPath') if link_status==200 else None
        result=dict(status='accepted',taskId=old['id'],assetId=(task.get('asset') or {}).get('id') or old.get('assetId'),
                    previousVersion=task.get('modelVersion'),pendingVersion=pending['number'],version=approval,
                    changes=changes.strip(),calibrationPath=calibration,recovered=True)
        state_name.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
        state_name.chmod(0o600)
        print('Original task is already waiting for calibration:',old['id'],'v'+str(pending['number']))
        if calibration:
            print('Open the calibration page before review:',ORIGIN+calibration)
        return
    if previous and previous.get('status') in ('sending','accepted'):
        raise SystemExit('This local update was already sent. Check the original task instead of submitting twice.')
    if task.get('status') not in ('review','done') or not task.get('modelUrl'):
        raise SystemExit('The original task cannot accept a new version in its current state.')
    if task.get('templateBase') or task.get('templateCandidate'):
        raise SystemExit('Update templates from the template detail page after confirming reuse permission.')
    boundary=hashlib.sha256(('update:'+old['id']+':'+approval).encode()).hexdigest()[:48]
    body=bytearray()
    fields=[('baseModel',task['modelUrl']),('changes',changes.strip()),('privacyConfirmed','1')]
    if media:
        fields.append(('mediaConsent','1'))
    for key,value in fields:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    for filename in FILES[:2]:
        content=(OUT/filename).read_bytes()
        if hashlib.sha256(content).hexdigest()!=digests[filename]:
            raise SystemExit('Files changed; prepare and review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    for index,item in enumerate(media,1):
        path=BASE/'reference'/'originals'/item['name']
        content=path.read_bytes()
        if hashlib.sha256(content).hexdigest()!=item['sha256']:
            raise SystemExit('Original changed; prepare and review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="originals"; filename="capture-{index:02}{path.suffix.lower()}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    body.extend(f'--{boundary}--\r\n'.encode())
    if len(body)>256*1024**2:
        raise SystemExit('Update package exceeds 256 MiB.')
    state_name.write_text(json.dumps(dict(status='sending',taskId=old['id'],version=approval,
                                           changes=changes.strip()),indent=2)+'\n',encoding='utf-8')
    state_name.chmod(0o600)
    request=urllib.request.Request(ORIGIN+f'/api/tasks/{old["id"]}/evolve',data=bytes(body),headers={
        'Origin':ORIGIN,'Content-Type':f'multipart/form-data; boundary={boundary}'
    })
    try:
        with client.open(request,timeout=180) as response:
            record=json.load(response)
    except urllib.error.HTTPError as error:
        try:
            message=json.loads(error.read()).get('error','Update rejected.')
        except (ValueError,UnicodeDecodeError):
            message='Update rejected.'
        raise SystemExit(message) from None
    if not record.get('pendingVersion') or record.get('id')!=old['id']:
        raise SystemExit('The server did not return a pending version for the original task.')
    result=dict(status='accepted',taskId=old['id'],assetId=(record.get('asset') or {}).get('id') or old.get('assetId'),
                previousVersion=task.get('modelVersion'),pendingVersion=record['pendingVersion'],version=approval,
                changes=changes.strip(),calibrationPath=record.get('calibrationPath'))
    state_name.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    state_name.chmod(0o600)
    print('Original task accepted new version:',old['id'],'v'+str(record['pendingVersion']))
    if result['calibrationPath']:
        print('Open the calibration page before review:',ORIGIN+result['calibrationPath'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='operation',required=True)
    build = commands.add_parser('prepare')
    build.add_argument('--blender')
    build.add_argument('--model-only',action='store_true',help='Exclude all private originals from this review')
    build.add_argument('--draft', action='store_true', help='Fast local review in draft/, without an upload version')
    build.add_argument('--reference', type=Path, help='Local reference photo or frame for the side-by-side comparison')
    build.add_argument('--template-candidate',action='store_true',help='Prepare an independent public template candidate')
    build.add_argument('--template-title',help='Name shown to template reviewers')
    build.add_argument('--template-category',help='家具、工位、建筑、设施、通用部件或其他')
    build.add_argument('--template-description',help='Purpose, source and public-reuse scope')
    commands.add_parser('upload').add_argument('--approved-version', required=True)
    template_upload=commands.add_parser('upload-template')
    template_upload.add_argument('--approved-version',required=True)
    template_upload.add_argument('--reuse-consent',action='store_true',required=True,
                                 help='Explicitly permit public reuse after reviewer approval')
    commands.add_parser('status').add_argument('--version',required=True)
    update=commands.add_parser('update')
    update.add_argument('--receipt',type=Path,required=True)
    update.add_argument('--approved-version',required=True)
    update.add_argument('--changes',required=True)
    commands.add_parser('align').add_argument('args', nargs='*')
    commands.add_parser('inspect').add_argument('space', nargs='?')
    args = parser.parse_args()
    try:
        if args.operation == 'prepare':
            template_args = (args.template_title, args.template_category, args.template_description)
            if any(value is not None for value in template_args) and not args.template_candidate:
                raise SystemExit('Add --template-candidate when supplying template metadata.')
            template = template_metadata(*template_args) if args.template_candidate else None
            prepare(args.blender, args.draft, args.reference, args.model_only, template)
        elif args.operation == 'upload-template':
            upload(args.approved_version,template=True,reuse_consent=args.reuse_consent)
        elif args.operation == 'status':
            status(args.version)
        elif args.operation == 'update':
            update_task(args.receipt,args.approved_version,args.changes)
        elif args.operation == 'align':
            align(args.args)
        elif args.operation == 'inspect':
            inspect_templates(args.space)
        else:
            upload(args.approved_version)
    except urllib.error.HTTPError as error:
        raise SystemExit(f'HTTP {error.code}. Upload stopped. Check status before retrying.') from None
    except (urllib.error.URLError,TimeoutError,ConnectionError,http.client.HTTPException,json.JSONDecodeError):
        raise SystemExit('Response unavailable. No automatic retry. Use python contribute.py status --version VERSION.') from None
