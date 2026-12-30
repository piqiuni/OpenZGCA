"""Package only the public, clean template and reviewed local tools."""
from pathlib import Path
import hashlib
import json
import zipfile
import subprocess
from build_desk_templates import DESKS

root = Path(__file__).resolve().parents[1]
kit = root/'tools'/'c3kit'
out = root/'public'/'templates'
out.mkdir(exist_ok=True)

def bundle(entry, platform, fmt, target):
    return subprocess.check_output(['node', 'node_modules/esbuild/bin/esbuild', f'tools/c3kit/{entry}',
        '--bundle', '--minify', f'--platform={platform}', f'--format={fmt}', f'--target={target}'], cwd=root)

alignment = {
    'alignment.mjs': bundle('align-cli.js', 'node', 'esm', 'node24'),
    'alignment-viewer.js': bundle('alignment-viewer.js', 'browser', 'iife', 'es2022'),
    **{name:(kit/name).read_bytes() for name in ('alignment.html','alignment.css')},
    **{f'licenses/{key}.txt':(root/'node_modules'/path).read_bytes() for key,path in {
        'gltf-transform':'@gltf-transform/core/LICENSE.md', 'property-graph':'property-graph/LICENSE',
        'three':'three/LICENSE', 'lucide':'lucide/LICENSE'}.items()},
}

def package(name, readme, prompt, extras):
    archive = out/f'{name}.zip'
    scripts = (
        'contribute.py', 'prepare.py', 'review.py', 'reference.py',
        'camera_solver.py', 'verify_views.py', 'spatial_validate.py', 'project_state.py',
    )
    files = {'README.md':kit/readme, **{script:kit/script for script in scripts}, **extras}
    setup = (kit/'setup.txt').read_text(encoding='utf-8').strip()
    merging = (root/'docs'/'merging.md').read_text(encoding='utf-8').strip()
    finish = merging+'\n\n'+(kit/'finish.txt').read_text(encoding='utf-8').strip()
    with zipfile.ZipFile(archive,'w') as z:
        for filename,content in alignment.items():
            z.writestr(zipfile.ZipInfo(filename),content,compress_type=zipfile.ZIP_DEFLATED)
        for filename,path in files.items():
            content = path.read_bytes()
            if filename=='README.md':
                content = (setup+'\n\n'+finish+'\n\n').encode()+content
            z.writestr(zipfile.ZipInfo(filename),content,compress_type=zipfile.ZIP_DEFLATED)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    info = {'sha256':digest,'bytes':archive.stat().st_size,'workflow':2}
    archive.with_suffix('.json').write_text(json.dumps(info,indent=2)+'\n',encoding='utf-8')
    text = (kit/prompt).read_text(encoding='utf-8').replace('__SHA256__',digest)
    for key, (_, blend_hash, _) in DESKS.items():
        text = text.replace(f'__{key.upper()}_BLEND__',blend_hash)
    archive.with_suffix('.txt').write_text(text.replace('__SETUP__',setup).replace('__FINISH__',finish),encoding='utf-8',newline='\n')
    print(name,info)


package('asset-v1','asset-README.md','asset-prompt.txt',{})
template = root/'.local'/'c3-build'/'template.blend'
if not template.exists():
    raise SystemExit('Built the general kit only. C3 template is missing.')
data = template.read_bytes()
if not data.startswith(b'BLENDER') or any(part in data.lower() for part in (b'3d_house',b'users\\',b'/home/',b'/users/')):
    raise SystemExit('Invalid or non-anonymous template')
package('c3-dorm-v1','README.md','prompt.txt',{'template.blend':template})
