from pathlib import Path
from base64 import b64encode
import re
import sys

root = Path(__file__).resolve().parents[1] / '.local/registration/region-review'
html = (root / 'index.html').read_text(encoding='utf8')
for script in ['mesh.js', 'view.js']:
    data = b64encode((root / script).read_bytes()).decode('ascii')
    html = html.replace(f'src="{script}"', f'src="data:text/javascript;base64,{data}"')

def embed(match):
    name = match[1]
    data = b64encode((root / name).read_bytes()).decode('ascii')
    return f'<a href="#{name}" onclick="showFull(this);return false"><img loading="lazy" src="data:image/png;base64,{data}"'

html, count = re.subn(r'<a href="([\w]+\.png)"><img loading="lazy" src="\1"', embed, html)
assert count == 9
html = html.replace('</html>', '''<script>
function showFull(link){
  const page=window.open('about:blank','_blank');
  const img=link.querySelector('img');
  if(!page){img.style.width=img.style.width?'':'auto';return}
  page.document.title=img.alt;
  const full=page.document.createElement('img');
  full.src=img.src;full.style.cursor='zoom-out';
  full.onclick=()=>{full.style.width=full.style.width?'':'100%';full.style.cursor=full.style.width?'zoom-in':'zoom-out'};
  page.document.body.append(full);
}
</script></html>''')
target = Path(sys.argv[1]) / 'OpenZGCA-Review.html'
target.write_text(html,encoding='utf8')
print(target,target.stat().st_size)
