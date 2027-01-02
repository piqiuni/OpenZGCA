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
import sys
import tempfile
import urllib.request
import urllib.error
import urllib.parse
from uuid import UUID

BASE = Path(__file__).resolve().parent
OUT = BASE/'output'
ORIGIN = os.environ.get('OPENZGCA_ORIGIN', 'https://openzgca.resha.top').rstrip('/')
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


def validate_placement_obj(value):
    if not isinstance(value, dict):
        raise SystemExit('Check placement object format')
    allowed = {'coordinateSpace', 'anchor', 'translation', 'rotation', 'scale', 'orbit', 'autoGround', 'baseVersion'}
    if set(value) - allowed:
        raise SystemExit(f'Unsupported placement fields: {sorted(set(value) - allowed)}')
    coord = value.get('coordinateSpace', 'local')
    if coord not in ('local', 'world'):
        raise SystemExit('placement.coordinateSpace must be "local" or "world"')
    is_num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
    for key, lim in (('translation', 1000), ('rotation', 180)):
        if key in value:
            vec = value[key]
            if not (isinstance(vec, list) and len(vec) == 3 and all(is_num(v) and abs(v) <= lim for v in vec)):
                raise SystemExit(f'Invalid placement.{key}')
    if 'scale' in value and (not is_num(value['scale']) or not (0.01 <= value['scale'] <= 100)):
        raise SystemExit('Invalid placement.scale')
    if 'anchor' in value:
        anc = value['anchor']
        if not (isinstance(anc, list) and len(anc) == 3 and all(is_num(v) and abs(v) <= 100000 for v in anc)):
            raise SystemExit('Invalid placement.anchor')
    if 'orbit' in value:
        orb = value['orbit']
        if not (isinstance(orb, list) and len(orb) == 3 and all(is_num(v) for v in orb) and 0 < orb[2] <= 5000):
            raise SystemExit('Invalid placement.orbit')
    if 'autoGround' in value and not isinstance(value['autoGround'], bool):
        raise SystemExit('placement.autoGround must be boolean')
    if 'baseVersion' in value and (not isinstance(value['baseVersion'], str) or len(value['baseVersion']) > 128):
        raise SystemExit('Invalid placement.baseVersion')


def metadata():
    path = BASE/'asset.json'
    if not path.exists():
        if not (BASE/'template.blend').is_file():
            raise SystemExit('Missing asset.json. Set the asset type and confirm its location before preparing.')
        return ''
    value = json.loads(path.read_text(encoding='utf-8-sig'))
    allowed_fields = {
        'kind','reference','spaceId','note','point','yaw','scope','taskMode',
        'sourceEdit','coordinateSpace','baseVersion','placement',
    }
    if not isinstance(value,dict) or set(value)-allowed_fields:
        raise SystemExit('Check asset.json fields')
    if value.get('kind') not in ['工位','宿舍','房间','家具','走廊','建筑','设施','其他']:
        raise SystemExit('Check asset type')
    if value.get('taskMode') is not None and value['taskMode'] not in ('new','revision','correction'):
        raise SystemExit('Check asset.json taskMode')
    if value.get('scope') is not None and value['scope'] not in ('exterior','interior'):
        raise SystemExit('Check asset.json scope')
    if value.get('coordinateSpace') is not None and value['coordinateSpace'] not in ('local','world'):
        raise SystemExit('Check asset.json coordinateSpace')
    if value.get('baseVersion') is not None and (not isinstance(value['baseVersion'], str) or len(value['baseVersion']) > 128):
        raise SystemExit('Check asset.json baseVersion')
    if value.get('placement') is not None:
        validate_placement_obj(value['placement'])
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


def claimed_task_grant():
    path = BASE/'claim.json'
    if not path.exists():
        return '', ''
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        if set(value)=={'taskId','token'} and re.fullmatch('[a-f0-9]{64}',value['token']):
            identifier = str(UUID(value['taskId']))
            if identifier == value['taskId']:
                return identifier, value['token']
    except (ValueError, TypeError, KeyError, AttributeError):
        pass
    return '', ''


def reservation():
    path = BASE/'claim.json'
    if not path.exists():
        return '', ''
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        if set(value)=={'taskId','token'} and re.fullmatch('[a-f0-9]{64}',value['token']):
            if str(UUID(value['taskId'])) == value['taskId']:
                return '', ''
        identifier = str(UUID(value['id']))
        if value == {'id':identifier}:
            return identifier, ''
        if set(value)=={'id','token'} and re.fullmatch('[a-f0-9]{64}',value['token']):
            return identifier, value['token']
    except (ValueError, TypeError, KeyError, AttributeError):
        pass
    raise SystemExit('Invalid claim.json. Check the reservation id/taskId and private token.')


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
    task_id, task_token = claimed_task_grant()
    extra_digests = {}
    for name in ('patch.json', 'placement.json', 'cameras.json', 'interaction.json'):
        p = BASE/name
        if p.is_file():
            extra_digests[name] = hashlib.sha256(p.read_bytes()).hexdigest()
    if not token and not media and not task_id and not extra_digests:
        return source
    payload = source+token+task_id+task_token+json.dumps(media,sort_keys=True)
    if extra_digests:
        payload += json.dumps(extra_digests,sort_keys=True)
    return hashlib.sha256(payload.encode()).hexdigest()


def source_hash(work, meta, claim):
    return hashlib.sha256(work.read_bytes()+meta.encode()+claim.encode()).hexdigest()


def workflow_extra_fields():
    mapping = [
        ('patch', BASE/'patch.json', 256 * 1024),
        ('cameras', BASE/'cameras.json', 256 * 1024),
        ('qaReport', BASE/'qa-report.json', 256 * 1024),
        ('interaction', BASE/'interaction.json', 128 * 1024),
        ('projectState', BASE/'project-state.json', 128 * 1024),
        ('placement', BASE/'placement.json', 64 * 1024),
    ]
    result = []
    for field, path, limit in mapping:
        if path.is_file():
            size = path.stat().st_size
            if size > limit:
                raise SystemExit(f'{path.name} exceeds server limit ({size} > {limit} bytes); shrink it before uploading.')
            result.append((field, path.read_text(encoding='utf-8')))
    return result


def classify_http_error(code):
    if code in (401, 403):
        return 'Authorization failed (401/403). Verify claim token or session.'
    if code == 409:
        return 'Version/state conflict (409). Refresh status before continuing.'
    if code in (400, 413):
        return 'Invalid or oversized payload (400/413). Fix files and re-prepare.'
    if code >= 500 or code == 408:
        return f'Server/network transient error (HTTP {code}). Server progress is persisted; query status before resuming.'
    return f'HTTP {code}. Upload stopped.'


def extract_base(x, z, edit_radius=35, context_radius=100, blend_margin=12, space_id='', out_dir=None):
    target = Path(out_dir or (BASE/'reference'/'base-scene')).resolve()
    target.mkdir(parents=True, exist_ok=True)
    params = {
        'x': str(x), 'z': str(z),
        'editRadius': str(edit_radius), 'contextRadius': str(context_radius),
        'blendMargin': str(blend_margin),
        **({'spaceId': space_id} if space_id else {}),
    }
    manifest_url = ORIGIN + '/api/scene-base?' + urllib.parse.urlencode({**params, 'format': 'manifest'})
    glb_url = ORIGIN + '/api/scene-base?' + urllib.parse.urlencode({**params, 'format': 'glb'})
    try:
        with urllib.request.urlopen(urllib.request.Request(manifest_url, headers={'User-Agent': 'OpenZGCA-Assets/1.0'}), timeout=90) as r:
            manifest = json.load(r)
        with urllib.request.urlopen(urllib.request.Request(glb_url, headers={'User-Agent': 'OpenZGCA-Assets/1.0'}), timeout=90) as r:
            glb_bytes = r.read()
    except Exception as error:
        raise SystemExit(
            f'Failed to extract live base scene ({error}). '
            'STOP: Do NOT downgrade to building from scratch without explicit user approval.'
        ) from error
    if not glb_bytes.startswith(b'glTF') or not manifest.get('baseVersion'):
        raise SystemExit('Extracted base scene is invalid. STOP and ask user.')
    (target/'base-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    (target/'base-scene.glb').write_bytes(glb_bytes)
    try:
        import project_state
        project_state.update_state({
            'spaceId': space_id or manifest.get('spaceId') or '',
            'coordinateSpace': 'world',
            'baseModel': {
                'baseVersion': manifest['baseVersion'],
                'manifestPath': str(target/'base-manifest.json'),
                'glbPath': str(target/'base-scene.glb'),
                'layers': manifest.get('layers', []),
                'texturedCount': manifest.get('texturedCount', 0),
                'semanticGroupCount': manifest.get('semanticGroupCount', len(manifest.get('semanticGroups') or [])),
                'connectionZoneCount': manifest.get('connectionZoneCount', len(manifest.get('connectionZones') or [])),
                'blendBounds': manifest.get('blendBounds'),
            },
            'nextAction': '运行 contribute.py list-ids 查看语义 ID 与连接区，再抽帧标定相机并完成 2图对齐核验',
        }, BASE/'project-state.json')
    except Exception:
        pass
    print(json.dumps({
        'ok': True, 'baseVersion': manifest['baseVersion'],
        'layers': manifest.get('layers', []), 'texturedCount': manifest.get('texturedCount', 0),
        'semanticGroupCount': manifest.get('semanticGroupCount', len(manifest.get('semanticGroups') or [])),
        'connectionZoneCount': manifest.get('connectionZoneCount', len(manifest.get('connectionZones') or [])),
        'coordinateSystem': manifest.get('coordinateSystem'),
        'glb': str(target/'base-scene.glb'), 'manifest': str(target/'base-manifest.json'),
    }, ensure_ascii=False))


def list_ids(manifest_path=None, keyword='', layer='', connections_only=False):
    path = Path(manifest_path or (BASE/'reference'/'base-scene'/'base-manifest.json')).resolve()
    if not path.is_file():
        raise SystemExit(f'Base manifest not found: {path}. Run extract-base first.')
    manifest = json.loads(path.read_text(encoding='utf-8'))
    kw = (keyword or '').strip().lower()
    lf = (layer or '').strip().lower()
    def hit(row):
        if lf and str(row.get('layer') or '').lower() != lf:
            return False
        if not kw:
            return True
        hay = ' '.join(str(row.get(k) or '') for k in ('semanticId','part','nodeName','role','layer','parentId')).lower()
        return kw in hay
    print(f"baseVersion: {manifest.get('baseVersion')} | center: {manifest.get('center')} | editBounds: {manifest.get('editBounds')}")
    if manifest.get('blendBounds'):
        print(f"blendBounds: {manifest.get('blendBounds')} | coordinateSystem: {(manifest.get('coordinateSystem') or {}).get('recommendedUploadCoordinateSpace', 'world')}")
    if not connections_only:
        groups = [g for g in (manifest.get('semanticGroups') or []) if hit(g)]
        print(f"\n[Composite semanticGroups] ({len(groups)})")
        for g in groups:
            print(f"  {g['semanticId']} | leaves={len(g.get('leafIds') or [])} | tris={g.get('triangles',0)} | {g.get('group')} | bounds={g.get('bounds')} | part={g.get('part','')}")
        objs = [o for o in (manifest.get('objects') or []) if hit(o)]
        print(f"\n[Leaf objects] ({len(objs)})")
        for o in objs:
            print(f"  {o['semanticId']} | parent={o.get('parentId') or '-'} | {o.get('layer')}/{o.get('kind')} | {o.get('group')}{' (blend)' if o.get('editableForBlending') else ''} | bounds={o.get('bounds')} | node={o.get('nodeName','')}")
    conns = [c for c in (manifest.get('connectionZones') or []) if hit(c)]
    print(f"\n[Connection zones in blendBounds] ({len(conns)})")
    for c in conns:
        elev = c.get('elevation') or {}
        print(f"  {c['semanticId']} | role={c.get('role')} | {c.get('layer')}/{c.get('kind')} | y={elev.get('minY')}..{elev.get('maxY')} (med {elev.get('medianY')}) | seams={len(c.get('seamSamples') or [])} | bounds={c.get('bounds')}")


def prepare(executable, draft=False, reference=None, model_only=False, template=None, base_glb=None, incremental=False):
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
    if template and (claim or claimed_task_grant()[0]):
        raise SystemExit('Remove claim.json before preparing an independent template candidate.')
    meta = json.dumps(template, sort_keys=True) if template else metadata()
    media = [] if template else originals(model_only or draft)
    if meta and not template and (incremental or (BASE/'reference'/'base-scene'/'base-manifest.json').is_file()):
        parsed_meta = json.loads(meta)
        if parsed_meta.get('coordinateSpace') != 'world' and not (BASE/'placement.json').is_file() and not parsed_meta.get('placement'):
            print('Coordinate warning: base-manifest.json detected; set "coordinateSpace": "world" (or add placement.json) to preserve world coordinates on upload.')
    source = review_source(work,meta,claim,token,media)
    cli = [str(blender), '-b', '--factory-startup', '-Y', '--python-exit-code', '1']
    # Keep the previous reviewed files intact if either Blender process fails.
    with tempfile.TemporaryDirectory(prefix='.prepare-', dir=destination) as temp:
        stage = Path(temp)
        flags = ['--', temp] + (['--asset'] if meta and not template else [])
        if incremental:
            flags.append('--incremental')
        subprocess.run([*cli, str(work), '-P', str(BASE/'prepare.py'), *flags], check=True)
        if (stage/'model.blend').stat().st_size > 64*1024**2:
            raise SystemExit('Export exceeds 64 MiB. Simplify the model.')
        review_flags = ['--', temp] + (['--asset'] if meta and not template else [])
        if draft:
            review_flags.append('--draft')
        if base_glb:
            review_flags.extend(['--base', str(Path(base_glb).resolve())])
        if (BASE/'cameras.json').is_file():
            review_flags.extend(['--cameras', str(BASE/'cameras.json')])
        subprocess.run([*cli, '-P', str(BASE/'review.py'), *review_flags], check=True)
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
    if not draft:
        try:
            import project_state
            project_state.update_state({
                'lastBuild': {
                    'version': review['version'],
                    'modelGlb': str(destination/'model.glb'),
                    'modelBlend': str(destination/'model.blend'),
                    'incremental': bool(incremental),
                },
                'checks': {'file': 'pass'},
            }, BASE/'project-state.json')
        except Exception:
            pass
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
    try:
        import project_state
        project_state.update_state({'lastUpload': {
            'taskId': record['id'], 'version': code, 'status': record['status'],
            'bound': bool(record.get('bound')), 'receipt': str(receipt),
        }}, BASE/'project-state.json')
    except Exception:
        pass
    identity = 'template candidate' if template else record['assetId']
    print('Submitted:',record['id'],identity,code,record['status'],receipt)
    if template:
        print('Private template candidate awaiting reviewer checks for source, permission and public reuse.')
        return
    print('Linked at claim time (no manual task binding needed).' if record.get('bound')
          else 'Task created without claim token; keep receipt for contribute.py update (do not ask user to manually bind).')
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


def submit_claimed_task(task_id, task_token, approval, digests, meta, media):
    boundary = hashlib.sha256(('submit:'+task_id+':'+approval).encode()).hexdigest()[:48]
    body = bytearray()
    note = ''
    if meta:
        try:
            note = str(json.loads(meta).get('note') or '').strip()
        except ValueError:
            note = ''
    fields = [('privacyConfirmed', '1'), ('description', note or f'Codex 建模投稿 · {approval}'), *workflow_extra_fields()]
    if meta:
        fields.append(('asset', meta))
    if media:
        fields.append(('mediaConsent', '1'))
    for key, value in fields:
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    for filename in FILES[:2]:
        content = (OUT/filename).read_bytes()
        if hashlib.sha256(content).hexdigest() != digests[filename]:
            raise SystemExit('Files changed; review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    for index, item in enumerate(media, 1):
        path = BASE/'reference'/'originals'/item['name']
        content = path.read_bytes()
        if hashlib.sha256(content).hexdigest() != item['sha256']:
            raise SystemExit('Original changed. Review again.')
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="originals"; filename="capture-{index:02}{path.suffix.lower()}"\r\nContent-Type: application/octet-stream\r\n\r\n'.encode())
        body.extend(content)
        body.extend(b'\r\n')
    body.extend(f'--{boundary}--\r\n'.encode())
    if len(body) > 256*1024**2:
        raise SystemExit('Package exceeds 256 MiB')
    client = guest(True)
    req = urllib.request.Request(ORIGIN+f'/api/tasks/{task_id}/submit', data=bytes(body), headers={
        'Origin': ORIGIN,
        'Content-Type': f'multipart/form-data; boundary={boundary}',
        'X-Task-Update-Token': task_token,
    })
    with client.open(req, timeout=180) as response:
        record = json.load(response)
    receipt_data = {
        'id': record['id'],
        'version': approval,
        'status': record['status'],
        'bound': True,
        'updateToken': task_token,
        'mediaCount': len(media),
        **({'assetId': record['asset']['id']} if isinstance(record.get('asset'), dict) and record['asset'].get('id') else {}),
        **({'calibrationPath': record['calibrationPath']} if record.get('calibrationPath') else {}),
    }
    receipt = OUT/f'receipt-{approval}.json'
    with tempfile.NamedTemporaryFile(mode='w', dir=OUT, delete=False, encoding='utf-8') as file:
        json.dump(receipt_data, file, indent=2)
    Path(file.name).replace(receipt)
    try:
        import project_state
        project_state.update_state({'lastUpload': {
            'taskId': record['id'], 'version': approval, 'status': record['status'],
            'bound': True, 'receipt': str(receipt),
        }}, BASE/'project-state.json')
    except Exception:
        pass
    identity = receipt_data.get('assetId') or 'claimed-task'
    print('Submitted:', receipt_data['id'], identity, approval, receipt_data['status'], receipt)
    print('Linked at claim time (no manual task binding needed).')
    print('Private originals received:', len(media))
    if receipt_data.get('calibrationPath'):
        print('Open the calibration page before review:', ORIGIN+receipt_data['calibrationPath'])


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
        if reservation()[0] or claimed_task_grant()[0]:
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
    task_id, task_token = ('', '') if template else claimed_task_grant()
    if task_id:
        return submit_claimed_task(task_id, task_token, approval, digests, meta, media)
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
    if meta:
        for key, val in workflow_extra_fields():
            fields.append((key, val))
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
    if offset < 0 or offset >= len(body) or (offset and current.get('digest') != digest):
        raise SystemExit('Server progress does not match the approved package.')
    missing = current.get('missingOffsets')
    if isinstance(missing, list) and missing:
        starts = [int(s) for s in missing if 0 <= int(s) < len(body)]
    else:
        starts = list(range(offset, len(body), block))
    total_blocks = (len(body) + block - 1) // block
    url = ORIGIN+{'template':'/api/template-candidates','asset':'/api/asset-submissions',
                  'c3':'/api/c3-submissions'}[route]
    for start in starts:
        end = min(start+block,len(body))
        print(f'Uploading block {start//block+1}/{total_blocks}',flush=True)
        req = urllib.request.Request(url,data=body[start:end],headers={
            'Origin':ORIGIN,'Content-Type':'application/octet-stream','X-Upload-Key':state['key'],
            'X-Upload-Version':approval,'X-Upload-Offset':str(start),'X-Upload-Size':str(len(body)),
            'X-Upload-Sha256':digest})
        try:
            with client.open(req,timeout=180) as response:
                record = json.load(response)
                if response.status == 201:
                    return save_receipt(approval,state,record)
                if response.status != 202:
                    raise SystemExit('Unexpected upload progress. Check status before retrying.')
        except (OSError,http.client.HTTPException,ValueError) as error:
            if isinstance(error,urllib.error.HTTPError) and error.code < 500 and error.code != 408:
                raise
            print('Response lost. Checking status only, without resending models.',flush=True)
            record = progress(client,approval,state)
            if record.get('id'):
                return save_receipt(approval,state,record)
            raise SystemExit(f'No receipt yet. Acknowledged bytes: {record["offset"]}. Missing blocks: {len(record.get("missingOffsets") or [])}. Stopped without retrying.')


def api_json(client,path,payload=None,extra_headers=None):
    data=None
    headers={'Origin':ORIGIN,**(extra_headers or {})}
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
        has_binding=bool(re.fullmatch('[a-f0-9]{64}',record.get('binding','') or ''))
        has_update_token=bool(re.fullmatch('[a-f0-9]{64}',record.get('updateToken','') or ''))
        if identifier!=record['id'] or (not has_binding and not has_update_token and not record.get('bound')):
            raise ValueError
        if record.get('claimId') is not None:
            claim=str(UUID(record['claimId']))
            if claim!=record['claimId']:
                raise ValueError
        return record
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
        raise SystemExit('Receipt needs a task id and updateToken (auto-linked) or private binding.') from None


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
    auth_headers={'X-Task-Update-Token':old['updateToken']} if old.get('updateToken') else {}
    if auth_headers:
        tasks_status,single=api_json(client,f'/api/tasks/{old["id"]}',extra_headers=auth_headers)
        task=single if tasks_status==200 else None
    else:
        tasks_status,tasks=api_json(client,'/api/tasks')
        if tasks_status!=200:
            raise SystemExit('Cannot read the original task.')
        task=next((item for item in tasks if item.get('id')==old['id']),None)
    if (not task or not task.get('mine')) and old.get('binding'):
        bind_payload={'binding':old['binding']}
        if old.get('claimId'):
            bind_payload['claimId']=old['claimId']
        bound_status,task=api_json(client,f'/api/tasks/{old["id"]}/bind',bind_payload)
        if bound_status!=200:
            tasks_status,tasks=api_json(client,'/api/tasks')
            task=next((item for item in tasks if item.get('id')==old['id']),None)
        if not task or not task.get('mine'):
            raise SystemExit('This receipt is already bound to another browser or tool identity.')
    if not task or not task.get('mine'):
        raise SystemExit('Cannot authorize update for this task. Verify updateToken or receipt binding.')
    state_name=OUT/f'task-update-{old["id"]}-{approval}.json'
    previous=json.loads(state_name.read_text(encoding='utf-8')) if state_name.is_file() else None
    if task.get('pendingVersion'):
        pending=next((item for item in task.get('versions',[]) if item.get('number')==task['pendingVersion']),None)
        if not pending or pending.get('changes')!=changes.strip():
            raise SystemExit('The original task already has a different pending version.')
        link_status,link=api_json(client,f'/api/tasks/{old["id"]}/calibration-link',{},extra_headers=auth_headers)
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
    latest = (task.get('versions') or [{}])[-1]
    if task.get('status') == 'calibrate' and not task.get('pendingVersion') and latest.get('changes') == changes.strip() and previous and previous.get('status') in ('sending','accepted'):
        link_status,link=api_json(client,f'/api/tasks/{old["id"]}/calibration-link',{},extra_headers=auth_headers)
        calibration=link.get('calibrationPath') if link_status==200 else None
        result=dict(status='accepted',taskId=old['id'],assetId=(task.get('asset') or {}).get('id') or old.get('assetId'),
                    previousVersion=previous.get('previousVersion'),pendingVersion=latest.get('number') or task.get('modelVersion'),
                    version=approval,changes=changes.strip(),calibrationPath=calibration,recovered=True)
        state_name.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
        state_name.chmod(0o600)
        print('Original task is already waiting for calibration:',old['id'],'v'+str(result['pendingVersion']))
        if calibration:
            print('Open the calibration page before review:',ORIGIN+calibration)
        return
    if previous and previous.get('status') in ('sending','accepted'):
        raise SystemExit('This local update was already sent. Check the original task instead of submitting twice.')
    if task.get('status') == 'claimed':
        raise SystemExit('This task is still awaiting its initial submission. Put {"taskId":"...","token":"..."} in claim.json and run python contribute.py upload --approved-version VERSION.')
    if task.get('status') not in ('calibrate','review','done') or not task.get('modelUrl'):
        raise SystemExit('The original task cannot accept a new version in its current state.')
    if task.get('templateBase') or task.get('templateCandidate'):
        raise SystemExit('Update templates from the template detail page after confirming reuse permission.')
    boundary=hashlib.sha256(('update:'+old['id']+':'+approval).encode()).hexdigest()[:48]
    body=bytearray()
    fields=[('baseModel',task['modelUrl']),('changes',changes.strip()),('privacyConfirmed','1'),*workflow_extra_fields()]
    if meta:
        fields.append(('asset',meta))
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
        'Origin':ORIGIN,'Content-Type':f'multipart/form-data; boundary={boundary}',**auth_headers
    })
    try:
        with client.open(request,timeout=180) as response:
            record=json.load(response)
    except urllib.error.HTTPError as error:
        if 400 <= error.code < 500 and error.code != 408:
            state_name.unlink(missing_ok=True)
        try:
            message=json.loads(error.read()).get('error','Update rejected.')
        except (ValueError,UnicodeDecodeError):
            message='Update rejected.'
        raise SystemExit(message) from None
    new_version = record.get('pendingVersion') or record.get('modelVersion')
    if not new_version or record.get('id')!=old['id']:
        raise SystemExit('The server did not return a new version for the original task.')
    result=dict(status='accepted',taskId=old['id'],assetId=(record.get('asset') or {}).get('id') or old.get('assetId'),
                previousVersion=task.get('modelVersion'),pendingVersion=new_version,version=approval,
                changes=changes.strip(),calibrationPath=record.get('calibrationPath'))
    state_name.write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
    state_name.chmod(0o600)
    print('Original task accepted new version:',old['id'],'v'+str(new_version))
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
    build.add_argument('--base',type=Path,help='Optional read-only base-scene.glb for comparison rendering')
    build.add_argument('--incremental',action='store_true',help='Export only Added/Modified objects into model.glb')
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
    commands.add_parser('state').add_argument('args', nargs='*')
    p_base=commands.add_parser('extract-base')
    p_base.add_argument('--x',type=float,required=True)
    p_base.add_argument('--z',type=float,required=True)
    p_base.add_argument('--edit-radius',type=float,default=35)
    p_base.add_argument('--context-radius',type=float,default=100)
    p_base.add_argument('--blend-margin',type=float,default=12)
    p_base.add_argument('--space-id',default='')
    p_base.add_argument('--out',type=Path)
    p_ids=commands.add_parser('list-ids')
    p_ids.add_argument('--manifest',type=Path)
    p_ids.add_argument('--filter',default='')
    p_ids.add_argument('--layer',default='')
    p_ids.add_argument('--connections',action='store_true')
    commands.add_parser('solve-camera').add_argument('args', nargs=argparse.REMAINDER)
    commands.add_parser('verify-views').add_argument('args', nargs=argparse.REMAINDER)
    commands.add_parser('validate').add_argument('args', nargs=argparse.REMAINDER)
    p_qa=commands.add_parser('record-qa')
    p_qa.add_argument('--report',type=Path,required=True)
    args = parser.parse_args()
    try:
        if args.operation == 'prepare':
            template_args = (args.template_title, args.template_category, args.template_description)
            if any(value is not None for value in template_args) and not args.template_candidate:
                raise SystemExit('Add --template-candidate when supplying template metadata.')
            template = template_metadata(*template_args) if args.template_candidate else None
            prepare(args.blender, args.draft, args.reference, args.model_only, template, args.base, args.incremental)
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
        elif args.operation == 'state':
            subprocess.run([sys.executable, str(BASE/'project_state.py'), *(args.args or ['show'])], cwd=BASE, check=True)
        elif args.operation == 'extract-base':
            extract_base(args.x, args.z, args.edit_radius, args.context_radius, args.blend_margin, args.space_id, args.out)
        elif args.operation == 'list-ids':
            list_ids(args.manifest, args.filter, args.layer, args.connections)
        elif args.operation == 'solve-camera':
            subprocess.run([sys.executable, str(BASE/'camera_solver.py'), *args.args], cwd=BASE, check=True)
        elif args.operation == 'verify-views':
            subprocess.run([sys.executable, str(BASE/'verify_views.py'), *args.args], cwd=BASE, check=True)
        elif args.operation == 'validate':
            subprocess.run([sys.executable, str(BASE/'spatial_validate.py'), *args.args], cwd=BASE, check=True)
        elif args.operation == 'record-qa':
            subprocess.run([sys.executable, str(BASE/'project_state.py'), 'record-qa', '--report', str(args.report)], cwd=BASE, check=True)
        else:
            upload(args.approved_version)
    except urllib.error.HTTPError as error:
        raise SystemExit(classify_http_error(error.code)) from None
    except (urllib.error.URLError,TimeoutError,ConnectionError,http.client.HTTPException,json.JSONDecodeError):
        raise SystemExit('Response unavailable. No automatic retry. Use python contribute.py status --version VERSION.') from None
