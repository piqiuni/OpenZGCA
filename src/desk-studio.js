import { createIcons, X, RotateCcw, Plus, Minus, LocateFixed, FileDown, Download, ArrowRight, Monitor, PanelsTopLeft, Check, CloudUpload, FolderOpen, Trash2, Copy, Scan, SlidersHorizontal, Shapes } from 'lucide'
import { createDeskScene } from './desk-scene.js'
import { deskLibrary } from './desk-library.js'
import { byType, catalog, constrain, defaults, finishes, maxItems, names, newItem, overlaps, parts, sliders, validDesign } from './desk-config.js'
import './desk-studio.css'

const categories = ['全部',...new Set(catalog.map(item=>item.category))]

export async function openStudio(dialog,tasks,space,layout) {
  const user = await tasks.user()
  if (dialog.open) return
  let previous = location.hash === '#desk' ? '' : location.hash
  const setHash = hash => history.replaceState(null,'',location.pathname+location.search+hash)
  dialog.innerHTML = `
    <div class="ds-bar">
      <button title="关闭定制工位" aria-label="关闭定制工位" data-close><i data-lucide="x"></i></button>
      <h2 id="deskTitle">定制工位</h2><span class="ds-saved" role="status"></span>
      <a download class="ds-template" title="下载 Blender 模板"><i data-lucide="file-down"></i><span>Blender 模板</span></a>
      <button data-library title="我的工位"><i data-lucide="folder-open"></i><span>我的工位</span></button>
      <button data-save class="primary"><i data-lucide="cloud-upload"></i><span>保存</span></button>
    </div>
    <div class="ds-stage">
      <div class="ds-canvas"></div>
      <div class="ds-views">
        <button title="放大" data-zoom="1.2"><i data-lucide="plus"></i></button>
        <button title="缩小" data-zoom="0.83333"><i data-lucide="minus"></i></button>
        <button title="重置视角" data-view><i data-lucide="locate-fixed"></i></button>
        <button title="桌面近景" data-focus><i data-lucide="scan"></i></button>
      </div>
      <div class="ds-message" role="status"></div>
    </div>
    <div class="ds-side">
      <div class="ds-tabs">
        <button data-tab="settings" aria-pressed="true"><i data-lucide="sliders-horizontal"></i>工位设置</button>
        <button data-tab="objects" aria-pressed="false"><i data-lucide="shapes"></i>桌面物品 <small>${catalog.length}</small></button>
      </div>
      <div class="ds-scroll">
        <div data-page="settings">
        <div class="ds-heading"><h3>工位布局</h3><button data-reset title="恢复默认配置"><i data-lucide="rotate-ccw"></i>重置</button></div>
        <div class="filters">${Object.entries(names).map(([key,label])=>`<button data-layout="${key}"><i data-lucide="${key==='single'?'monitor':'panels-top-left'}"></i>${label}</button>`).join('')}</div>
        <fieldset><legend>材质配色</legend>
          ${finishes.map(([key,label,...colors])=>`<div class="ds-finish"><span>${label}</span>
            ${colors.map((hex,i)=>`<button data-finish="${key}" data-color="${i?hex:''}" style="--swatch:${hex}" title="${label} · ${i?hex:'原色'}" aria-label="${label} ${i?hex:'原色'}"><i data-lucide="check"></i></button>`).join('')}
            <input type="color" data-custom="${key}" aria-label="自定义${label}颜色" title="自定义${label}颜色">
          </div>`).join('')}
        </fieldset>
        <fieldset><legend>设备和家具</legend><div class="ds-parts">
          ${Object.entries(parts).map(([key,label])=>`<label><input type="checkbox" name="${key}">${label}</label>`).join('')}
        </div></fieldset>
        <fieldset><legend>摆放位置</legend>
          ${sliders.map(([key,label,min,max])=>`<label class="ds-range">${label}<output></output>
            <input type="range" min="${min}" max="${max}" name="${key}" step="1"></label>`).join('')}
        </fieldset>
        </div>
        <div data-page="objects" hidden>
          <div class="filters ds-seats">${['左侧','中间','右侧'].map((n,i)=>`<button data-seat="${i-1}">${n}</button>`).join('')}</div>
          <div class="ds-edit">
            <select aria-label="已摆放物品" data-placed></select>
            <div class="ds-item-tools" hidden>
              <input aria-label="物品颜色" title="物品颜色" type="color" data-paint>
              <button title="复制物品" data-copy><i data-lucide="copy"></i></button>
              <button title="删除物品" data-remove><i data-lucide="trash-2"></i></button>
            </div>
            <div class="ds-adjust" hidden>
              ${[['x','左右',70],['z','前后',37],['angle','旋转',180]].map(([k,n,max])=>`<label>${n}<input type="range" min="${-max}" max="${max}" data-adjust="${k}"><output></output></label>`).join('')}
            </div>
          </div>
          <div class="ds-warning" role="status"></div>
          <div class="ds-categories">${categories.map(n=>`<button data-category="${n}" aria-pressed="${n==='全部'}">${n}</button>`).join('')}</div>
          <div class="ds-grid">${catalog.map((item,i)=>`<button data-add="${item.type}" title="添加${item.name}"><span style="background-position:${i%6*20}% ${Math.floor(i/6)*20}%"></span>${item.name}</button>`).join('')}</div>
        </div>
      </div>
      <div class="ds-actions">
        <button class="secondary" data-export><i data-lucide="download"></i>导出 GLB</button>
        <button class="primary" data-submit>参与共建<i data-lucide="arrow-right"></i></button>
      </div>
    </div>
    <dialog class="surface ds-library" aria-labelledby="dsLibraryTitle">
      <div class="panelTitle"><h2 id="dsLibraryTitle"></h2><button title="关闭"></button></div>
      <div class="body">
        <form><label>方案名称<input required maxlength="40"></label>
          <div class="ds-save-actions"><button class="primary" value="update">保存修改</button><button class="secondary" value="new">另存为</button></div>
        </form>
        <div class="ds-list"></div><div role="alert"></div>
      </div>
    </dialog>`
  const find = s => dialog.querySelector(s)
  const all = s => dialog.querySelectorAll(s)
  createIcons({root:dialog,icons:{X,RotateCcw,Plus,Minus,LocateFixed,FileDown,Download,ArrowRight,Monitor,PanelsTopLeft,Check,CloudUpload,FolderOpen,Trash2,Copy,Scan,SlidersHorizontal,Shapes}})
  const message = find('.ds-message'), saved = find('.ds-saved')
  const scroll = find('.ds-scroll'), actions = all('.ds-actions button')
  let kind = 'single', options = defaults(), view, busy = false
  let selected, seat = 0
  const guestKey = 'openzgca.desk.v1'
  const draftKey = user.account ? `${guestKey}.${user.login}` : guestKey
  const snapshot = () => ({kind,...options})
  let saveAfterLogin = false, draft
  try {
    const carry = user.account && sessionStorage.getItem('deskLoginDraft')
    const stored = JSON.parse(carry || localStorage.getItem(draftKey))
    const value = stored?.design ?? stored
    if (carry) sessionStorage.removeItem('deskLoginDraft')
    if (value && validDesign({items:[],...value})) {
      ;({kind,...options} = {items:[],...value})
      if (carry) saveAfterLogin = true
      if (user.account && !layout && !carry && stored.design) draft = stored
    }
  } catch { /* Private browsing may disable storage. */ }
  if (layout) {
    kind = layout
    options = defaults()
  }
  const library = deskLibrary(dialog,user,snapshot,design=>{
    ;({kind,...options} = design)
    seat = 0
    select(null)
    sync(true)
    load()
  },saved,draftKey,draft)
  if (!user.account && user.accounts) find('[data-save]').addEventListener('click',()=>{
    try { sessionStorage.setItem('deskLoginDraft',JSON.stringify(snapshot())) } catch {}
    document.querySelector('.account-dialog')?.addEventListener('close',()=>sessionStorage.removeItem('deskLoginDraft'),{once:true})
  })
  const placed = find('[data-placed]')
  function controls() {
    if (!selected) return
    find('.ds-warning').textContent = overlaps(selected,options) ? '物品可能重叠，请检查摆放位置' : ''
    find('[data-paint]').value = selected.color
    for (const input of all('[data-adjust]')) {
      const key = input.dataset.adjust
      input.value = selected[key]
      input.nextElementSibling.value = `${selected[key]}${key==='angle'?'°':' cm'}`
    }
  }
  function select(item) {
    selected = item
    if (item) seat = item.seat
    find('.ds-warning').textContent = ''
    find('.ds-seats').hidden = kind!=='row3'
    for (const b of all('[data-seat]')) b.classList.toggle('selected',Number(b.dataset.seat)===seat)
    const rows = options.items.filter(i=>i.seat===seat)
    placed.replaceChildren(new Option(`已摆放 · ${rows.length} 件`,''))
    rows.forEach((i,n)=>placed.add(new Option(`${n+1}. ${byType.get(i.type).name}`,String(options.items.indexOf(i)))))
    placed.value = item ? String(options.items.indexOf(item)) : ''
    find('.ds-adjust').hidden = find('.ds-item-tools').hidden = !item
    controls()
    view?.highlight(item)
  }
  function tab(key,focus=true) {
    for (const b of all('[data-tab]')) b.setAttribute('aria-pressed',String(b.dataset.tab===key))
    for (const page of all('[data-page]')) page.hidden = page.dataset.page!==key
    scroll.scrollTop = 0
    if (key==='settings') {
      select(null)
      view?.resetView()
    } else if (focus) view?.focus(seat)
  }
  function adjust(item,patch) {
    constrain(Object.assign(item,patch))
    change({})
    controls()
  }
  function add(type,copy=false) {
    const item = newItem(type,seat,options)
    if (!item || options.items.length>=maxItems) {
      find('.ds-warning').textContent = !item ? '桌面空间不足，请先挪动物品' : `每套最多 ${maxItems} 件物品`
      scroll.scrollTop = 0
      return
    }
    if (copy) item.color = selected.color
    options.items.push(item)
    change({})
    select(item)
    scroll.scrollTop = 0
  }
  for (const b of all('[data-tab]')) b.onclick = ()=>tab(b.dataset.tab)
  for (const b of all('[data-seat]')) b.onclick = ()=>{
    seat = Number(b.dataset.seat)
    select(null)
    view.focus(seat)
  }
  for (const b of all('[data-category]')) b.onclick = ()=>{
    const category = b.dataset.category
    for (const btn of all('[data-category]')) btn.setAttribute('aria-pressed',String(btn===b))
    for (const btn of all('[data-add]')) btn.hidden = category!=='全部' && byType.get(btn.dataset.add).category!==category
  }
  for (const b of all('[data-add]')) b.onclick = ()=>add(b.dataset.add)
  placed.onchange = ()=>select(placed.value===''?null:options.items[Number(placed.value)])
  find('[data-copy]').onclick = ()=>add(selected.type,true)
  find('[data-remove]').onclick = ()=>{
    options.items.splice(options.items.indexOf(selected),1)
    select(null)
    change({})
  }
  find('[data-paint]').oninput = e=>adjust(selected,{color:e.target.value})
  for (const input of all('[data-adjust]')) input.oninput = ()=>adjust(selected,{[input.dataset.adjust]:input.valueAsNumber})
  function sync(save=false) {
    if (save) library.changed()
    for (const b of all('[data-layout]')) {
      b.classList.toggle('selected',kind===b.dataset.layout)
      b.setAttribute('aria-pressed',String(kind===b.dataset.layout))
    }
    find('[download]').href = `/templates/desk-${kind}.zip`
    for (const key in parts) find(`[name=${key}]`).checked = options[key]
    for (const [key,,,,unit,part] of sliders) {
      const input = find(`[name=${key}]`)
      input.value = options[key]
      input.parentElement.querySelector('output').value = `${options[key]} ${unit}`
      input.disabled = !options[part]
    }
    for (const [key,,original] of finishes) {
      const color = find(`[data-custom=${key}]`)
      color.value = options[key] || original
      let preset = false
      for (const b of all(`[data-finish=${key}]`)) {
        const selected = (b.dataset.color || null) === options[key]
        b.setAttribute('aria-pressed',String(selected))
        preset ||= selected
      }
      color.classList.toggle('customized',!preset)
    }
  }
  function change(patch) {
    Object.assign(options,patch)
    view?.update(options)
    sync(true)
  }
  function lock(loading) {
    busy = loading
    scroll.inert = loading
    find('.ds-tabs').inert = find('.ds-canvas').inert = loading
    find('[data-save]').disabled = find('[data-library]').disabled = loading
    for (const b of actions) b.disabled = loading
  }
  async function load() {
    lock(true)
    message.textContent = '正在载入工位…'
    try {
      view ??= createDeskScene(find('.ds-canvas'),item=>{ tab('objects',false); select(item) },adjust)
      await view.load(kind,options)
      if (!message.isConnected) return
      if (!find('[data-page=objects]').hidden) view.focus(seat)
      message.textContent = ''
      lock(false)
      if (saveAfterLogin) {
        saveAfterLogin = false
        find('[data-save]').click()
      }
    } catch (error) {
      console.error(error)
      message.innerHTML = '工位载入失败 <button class="secondary">重新载入</button>'
      message.querySelector('button').onclick = load
    }
  }
  for (const b of all('[data-layout]')) b.onclick = () => {
    if (kind === b.dataset.layout || busy) return
    kind = b.dataset.layout
    seat = 0
    select(null)
    sync(true)
    load()
  }
  for (const b of all('[data-finish]')) b.onclick = () => change({[b.dataset.finish]:b.dataset.color || null})
  for (const field of all('[data-page=settings] input')) field.oninput = () => change({
    [field.dataset.custom || field.name]:field.type==='checkbox'?field.checked:field.type==='range'?field.valueAsNumber:field.value,
  })
  for (const b of all('[data-zoom]')) b.onclick = () => view?.zoom(Number(b.dataset.zoom))
  find('[data-view]').onclick = () => view?.resetView()
  find('[data-focus]').onclick = () => view?.focus(seat)
  find('[data-reset]').onclick = () => {
    if (options.items.length && !confirm('恢复默认配置并清空所有桌面物品？')) return
    change(defaults())
    select(null)
    view?.resetView()
  }
  async function exportModel(submit) {
    lock(true)
    message.textContent = '正在生成模型…'
    try {
      const blob = await view.exportGLB()
      if (!message.isConnected) return
      const file = new File([blob],`desk-${kind}.glb`,{type:blob.type})
      if (submit) {
        await tasks.submitDesk(space,file,`定制工位 · ${names[kind]}`)
        if (previous.startsWith('#spaces')) previous = ''
        dialog.close()
      } else {
        const a = document.createElement('a')
        a.download = file.name
        a.href = URL.createObjectURL(file)
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }
      message.textContent = ''
    } catch (error) {
      console.error(error)
      message.textContent = '生成失败，请稍后再试'
    } finally { if (message.isConnected) lock(false) }
  }
  find('[data-export]').onclick = () => exportModel(false)
  find('[data-submit]').onclick = () => exportModel(true)
  find('[data-close]').onclick = () => dialog.close()
  dialog.onclose = () => {
    view?.dispose()
    if (location.hash==='#desk') setHash(previous)
    dialog.replaceChildren()
  }
  setHash('#desk')
  dialog.showModal()
  select(null)
  sync()
  load()
}
