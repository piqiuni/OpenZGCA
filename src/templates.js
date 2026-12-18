import game from './game-template.html?raw'
import map from './maps/zgca/map.json'

const pictures = import.meta.glob('./maps/zgca/{gate,plaza,tea,bridge,north,court,atrium,d3}.webp',
  {query:'?inline',import:'default',eager:true})
const cards = map.places.map(({name,id})=>({name,src:pictures[`./maps/zgca/${id}.webp`]})).filter(c=>c.src)

function download(name,text,type='text/plain') {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}))
  link.download = name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}

export function play(show) {
  show('Play · 游戏构建',`<form id="gameBuilder">
    <div class="template-grid">
      <label>玩法<select name="mode"><option value="pairs">校园翻牌</option><option value="find">限时找图</option></select></label>
      <label>时长<select name="seconds"><option>60</option><option>30</option><option>90</option></select></label>
      <label>游戏名称<input name="title" maxlength="18" value="校园寻迹" required></label>
      <label>地标数量<select name="count"><option>4</option><option>6</option><option>8</option></select></label>
    </div>
    <iframe id="gamePreview" title="游戏试玩" sandbox="allow-scripts"></iframe>
    <button class="primary">下载游戏源码 · HTML</button>
  </form>`)
  const form = document.getElementById('gameBuilder')
  function source() {
    const config = Object.fromEntries(new FormData(form))
    config.cards = cards.slice(0,Number(config.count))
    return game.replace('/*CONFIG*/',()=>JSON.stringify(config).replaceAll('<','\\u003c'))
  }
  form.onchange = ()=>document.getElementById('gamePreview').srcdoc = source()
  form.onchange()
  form.onsubmit = e=>{e.preventDefault();download('campus-game.html',source(),'text/html')}
}

export function world(show,places,image,select,routeIndex=0) {
  show('World · 校园路线',`<form id="routeBuilder">
    <label>路线模板<select name="route"><option>校园初见</option><option>运动与生活</option></select></label>
    <div class="body" id="stops"></div>
    <button class="primary">导出路线 · JSON</button>
  </form>`)
  const form = document.getElementById('routeBuilder')
  form.elements.route.selectedIndex = routeIndex
  const routes = [['gate','plaza','bridge','atrium'],['court','north','tea','mall']]
  const stops = ()=>routes[form.elements.route.selectedIndex].map(id=>places.find(p=>p.id===id))
  form.onchange = ()=>document.getElementById('stops').replaceChildren(...stops().map((p,i)=>{
    const b = document.createElement('button')
    b.type='button'
    b.className='route-stop'
    const img = new Image()
    img.src=image(p.id)
    img.alt=''
    b.append(img,`${i+1}  ${p.name}`)
    b.onclick=()=>{
      select(p)
      world(show,places,image,select,form.elements.route.selectedIndex)
    }
    return b
  }))
  form.onchange()
  form.onsubmit=e=>{
    e.preventDefault()
    download('campus-route.json',JSON.stringify({name:form.elements.route.value,stops:stops()},null,2),'application/json')
  }
}

export function studio(show,openDesk,openPrompt,improve,model) {
  show('Studio · 建模任务',`<form id="brief">
    <a class="primary" download href="/templates/asset-v1.zip"><i data-lucide="file-down"></i>下载 Blender 工具包</a>
    <button type="button" class="secondary" id="modelLink"><i data-lucide="upload"></i>提交 GLB 模型</button>
    <label>建模模板<select name="kind"><option>单件物品</option><option>室内空间</option><option>建筑外观</option></select></label>
    <label>对象<input name="subject" required maxlength="100" placeholder="例如：阅览室木椅"></label>
    <label>实测尺寸与重点细节<textarea name="details" rows="4" maxlength="1500"></textarea></label>
    <button class="secondary">生成建模任务书 · Markdown</button>
    <button type="button" class="secondary" id="deskLink">定制工位</button>
    <button type="button" class="secondary" id="dormLink">宿舍建模提示词</button>
    <button type="button" class="secondary" id="improveLink">提交模板改进</button>
  </form>`)
  document.getElementById('modelLink').onclick=model
  document.getElementById('deskLink').onclick=()=>openDesk()
  document.getElementById('dormLink').onclick=()=>openPrompt(false)
  document.getElementById('improveLink').onclick=()=>improve()
  const form = document.getElementById('brief')
  form.onsubmit=e=>{
    e.preventDefault()
    const {kind,subject,details} = Object.fromEntries(new FormData(form))
    const focus = ['环拍主体并补拍底面、接缝和材质特写，移除背景，原点放在底面中心。','核对层高、墙厚与门窗开口，逐件分离家具，检查漫游通道。','核对各立面、屋顶与地面关系，标注实际朝向，不采集室内隐私。'][form.elements.kind.selectedIndex]
    download('model-brief.md',`# ${kind} · ${subject}\n\n${details}\n\n## 采集\n${focus}\n\n## 交付检查\n- [ ] 以米为单位，核对比例和法线\n- [ ] 去除人物和隐私信息，附对照图\n- [ ] 单场景静态 GLB，内嵌 PNG/JPEG，每张不超过 4096 像素边长\n- [ ] 不超过 50 万三角面、32 MiB\n- [ ] 人工确认后再投稿\n`)
  }
}
