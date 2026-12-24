"""Bundle and exercise the offline Three.js review without serving private images."""
from pathlib import Path
import json,subprocess,io
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright

out=Path('.local/registration/region-review').resolve()
subprocess.run(['node','node_modules/esbuild/bin/esbuild','tools/region_view.js','--bundle','--minify',f'--outfile={out}/view.js'],check=True)
titles=['旧版三维占地和路面投影','重复铺面与轮廓改动','建筑候选轮廓','道路与天桥','地表判读','原图与候选三维俯视','大悦城','C 区','D 区']
notes=['红色为原网格投影，白线为核对范围。','红色为多层路面投影重合（含交叉口），黄色为建筑位移前后的差集。','红色旧边线，绿色建议平移，黄色暂不移动。','红色旧路露出部分，绿色候选路面，蓝色为沿用的天桥。','蓝色估计水面，绿色植被，浅灰亮地表，棕色暖色地面，青色运动区，深灰未知。','正北向上，建筑高度仅为示意。']+['红色旧边线，绿色建议平移，黄色暂不移动。']*3
ids=['1','2','3','4','5','6','mall','C','D']
data=json.loads((out/'audit.json').read_text())
rows=''.join(f'<tr><td>{k}</td><td>{v["image"]}</td><td>{v["best_px"]}</td><td>{v["applied_xz_m"]}</td></tr>' for k,v in data['buildings'].items() if v['status']=='proposed')
page=out/'index.html'
def write(ready):
    pics=''.join(f'<h2>{title}</h2><p>{note}</p><a href="{i}.png"><img loading="lazy" src="{i}.png" alt="{title}"></a>' for i,title,note in zip(ids,titles,notes) if ready or i!='6')
    page.write_text('''<!doctype html><html lang="zh"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>OpenZGCA 全域核对</title>
    <style>body{margin:24px auto;max-width:1100px;padding:0 12px;color:#19353c;background:#f3f6f5;font:16px/1.6 system-ui}img{width:100%}canvas{display:block;width:min(100%,43vh);margin:auto}button{padding:8px 12px}th,td{border-bottom:1px solid #abc;text-align:left;padding:4px}table{width:100%;font-size:14px}h1{font-size:24px}</style>
    <h1>OpenZGCA · 全域核对</h1><p>本机候选体块，非线上精细模型。橙色为既有天桥，深灰区域尚未判定。楼高与道路宽度为估计。</p>
    <button>恢复正北俯视</button><canvas></canvas><script src="mesh.js"></script><script src="view.js"></script>
    <h2>建议平移</h2><table><tr><th>轮廓</th><th>图号</th><th>像素位移</th><th>校园 X、Z（米）</th></tr>'''+rows+'</table>'+pics+'</html>',encoding='utf8')
write(False)
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',args=['--enable-unsafe-swiftshader'])
    for w,h in [(1280,920),(390,844)]:
        p=b.new_page(viewport=dict(width=w,height=h));errors=[]
        p.on('pageerror',lambda e: errors.append(str(e)))
        p.goto(page.as_uri());assert not errors,errors
        c=p.locator('canvas');c.scroll_into_view_if_needed()
        first=Image.open(io.BytesIO(c.screenshot(path=out/f'canvas-{w}.png'))).convert('RGB')
        assert max(ImageStat.Stat(first).stddev)>20
        if w==1280:
            import base64
            shot=Image.open(io.BytesIO(base64.b64decode(c.evaluate('c=>c.toDataURL().split(",")[1]')))).convert('RGB')
            ref=Image.open(next(Path.home().glob('.paseo/paseo-attachments/5f18c14a*.png'))).convert('RGB').resize(shot.size)
            pair=Image.new('RGB',(shot.width*2,shot.height));pair.paste(ref);pair.paste(shot,(shot.width,0));pair.save(out/'6.png')
        c.hover();p.mouse.wheel(0,-220)
        zoom=Image.open(io.BytesIO(c.screenshot())).convert('RGB')
        p.mouse.down();p.mouse.move(w//2+60,h//2+80,steps=4);p.mouse.up()
        after=Image.open(io.BytesIO(c.screenshot(path=out/f'tilt-{w}.png'))).convert('RGB')
        for a,d in [(first,zoom),(zoom,after)]:assert max(ImageStat.Stat(ImageChops.difference(a,d)).mean)>1
        assert not errors and p.evaluate('document.documentElement.scrollWidth<=innerWidth'),errors
        print(w,first.size,'ok');p.close()
    b.close()
write(True)
