"""Rasterize exterior surfaces in campus XZ metres, without the universal ground plane."""
import json
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
layers = json.loads(subprocess.check_output(['node','tools/outdoor_surfaces.js'], cwd=root))
palette = dict(lawn='#bbdfac', pave='#f6dfb7', road='#a6bacb', roof='#7ac9b6',
               walk='#bd82af', line='#f6f9fb')
palette.update(bank='#c9dcaf',water='#86c4cf',vegetation='#b4d7a1',hard='#e2e2d6',soil='#e6d1ac')
image = Image.new('RGBA', (5200, 3000))
draw = ImageDraw.Draw(image)
for key, faces in layers.items():
    if key=='roof':image.save(root/'src/outdoor-ground.webp',lossless=True)
    for face in faces:
        draw.polygon([round((v + (1100 if i % 2 == 0 else 700))*2) for i,v in enumerate(face)], palette[key])
    print(key, len(faces))
image.save(root / 'src/outdoor.webp', lossless=True)
