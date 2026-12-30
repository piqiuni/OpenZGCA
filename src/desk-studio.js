import { createIcons, X, RotateCcw, Plus, Minus, LocateFixed, FileDown, Download, ArrowRight, Monitor, PanelsTopLeft, Check, CloudUpload, FolderOpen, Trash2, Copy, Scan, SlidersHorizontal, Shapes, Undo2, Redo2 } from 'lucide'
import { createDeskScene } from './desk-scene.js'
import { deskLibrary } from './desk-library.js'
import { byType, catalog, constrain, defaults, finishes, maxItems, names, newItem, normalizeDesign, overlaps, parts, sliders } from './desk-config.js'
import './desk-studio.css'

const categories = ['全部',...new Set(catalog.map(item=>item.category))]

export async function openStudio(dialog,tasks,space,layout) {
  const user = await tasks.user()
  if (dialog.open) return
  let previous = location.hash === '#desk' ? '' : location.hash
  const setHash = hash => window.history.replaceState(null,'',location.pathname+location.search+hash)
  dialog.innerHTML = `
    <div class="ds-bar">
      <button title="关闭定制工位" aria-label="关闭定制工位" data-close><i data-lucide="x"></i></button>
      <h2 id="deskTitle">定制工位</h2><span class="ds-saved" role="status"></span>
      <div class="ds-history" role="group" aria-label="编辑历史">
        <button type="button" data-undo title="撤销" aria-label="撤销" disabled><i data-lucide="undo-2"></i></button>
        <button type="button" data-redo title="重做" aria-label="重做" disabled><i data-lucide="redo-2"></i></button>
      </div>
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
      <div class="ds-hint" aria-hidden="true">左键旋转 · 右键平移 · 滚轮缩放</div>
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
        <fieldset><legend>位置与姿态</legend>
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
          <div class="ds-grid">${catalog.map((item,i)=>`<button data-add="${item.type}" title="添加${item.name}${item.open?' · Poly Haven CC0 实物模型':''}"><span style="background-position:${i%6*20}% ${Math.floor(i/6)*20}%"></span>${item.name}${item.open?'<small class="ds-cc0">CC0</small>':''}</button>`).join('')}</div>
        </div>
      </div>
      <div class="ds-actions">
        <button class="secondary" data-export><i data-lucide="download"></i>导出 GLB</button>
        <button class="secondary" data-print-desk title="前往 3D 打印中心导出工位 STL">3D 打印</button>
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
  createIcons({root:dialog,icons:{X,RotateCcw,Plus,Minus,LocateFixed,FileDown,Download,ArrowRight,Monitor,PanelsTopLeft,Check,CloudUpload,FolderOpen,Trash2,Copy,Scan,SlidersHorizontal,Shapes,Undo2,Redo2}})
  const message = find('.ds-message'), saved = find('.ds-saved')
  const scroll = find('.ds-scroll'), actions = all('.ds-actions button')
  let kind = 'single', loadedKind = 'single', options = defaults(), view, busy = false
  let selected, seat = 0
  const guestKey = 'openzgca.desk.v1'
  const draftKey = user.account ? `${guestKey}.${user.login}` : guestKey
  const snapshot = () => ({kind,...options})
  let saveAfterLogin = false, draft, carry
  let restoredCarry = false
  try {
    carry = user.account && sessionStorage.getItem('deskLoginDraft')
    const raw = carry || localStorage.getItem(draftKey)
    const stored = raw ? JSON.parse(raw) : null
    const value = stored?.design ?? stored
    const normalized = normalizeDesign(value)
    if (normalized) {
      ;({kind,...options} = normalized)
      if (carry) {
        restoredCarry = saveAfterLogin = true
        sessionStorage.removeItem('deskLoginDraft')
      }
      if (user.account && !layout && !carry && stored.design) draft = stored
    }
  } catch { /* Private browsing may disable storage. */ }
  if (carry && !restoredCarry) {
    try { sessionStorage.removeItem('deskLoginDraft') } catch {}
  }
  if (layout && !restoredCarry) {
    kind = layout
    options = defaults()
  }
  let undoStack = [structuredClone(snapshot())], historyAt = 0, historyTimer
  let historyDirty = false
  const library = deskLibrary(dialog,user,snapshot,design=>{
    const normalized = normalizeDesign(design)
    if (!normalized) return false
    ;({kind,...options} = normalized)
    seat = 0
    select(null)
    library.changed()
    sync(false)
    load(false)
    return true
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
  function snapshotKey(value) {
    return JSON.stringify(value)
  }
  function updateHistoryButtons() {
    find('[data-undo]').disabled = busy || (!historyDirty && historyAt<=0)
    find('[data-redo]').disabled = busy || historyDirty || historyAt>=undoStack.length-1
  }
  function pushHistory() {
    clearTimeout(historyTimer)
    historyTimer = null
    historyDirty = false
    const next = structuredClone(snapshot())
    if (snapshotKey(next) !== snapshotKey(undoStack[historyAt])) {
      undoStack.splice(historyAt+1)
      undoStack.push(next)
      if (undoStack.length>61) undoStack.shift()
      historyAt = undoStack.length-1
    }
    updateHistoryButtons()
  }
  function commitHistory(delay=0) {
    historyDirty = true
    clearTimeout(historyTimer)
    if (delay) historyTimer = setTimeout(pushHistory,delay)
    else pushHistory()
    updateHistoryButtons()
  }
  function flushHistory() {
    if (historyDirty) pushHistory()
  }
  function restoreHistory(state) {
    clearTimeout(historyTimer)
    historyTimer = null
    historyDirty = false
    const reload = loadedKind !== state.kind
    ;({kind,...options} = structuredClone(state))
    seat = 0
    select(null)
    library.changed()
    sync(false)
    if (reload) load(false)
    else {
      view?.update(options)
      loadedKind = kind
      updateHistoryButtons()
    }
  }
  function undoHistory() {
    if (busy) return
    flushHistory()
    if (historyAt<=0) return
    historyAt--
    restoreHistory(undoStack[historyAt])
  }
  function redoHistory() {
    if (busy || historyDirty || historyAt>=undoStack.length-1) return
    historyAt++
    restoreHistory(undoStack[historyAt])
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
  function adjust(item,patch,defer=false) {
    if (!item) return
    constrain(Object.assign(item,patch))
    change({}, {historyDelay:defer ? 220 : 0, persistDelay:defer})
    controls()
  }
  function add(type,copy=false) {
    if (copy && !selected) return
    const item = newItem(type,seat,options)
    if (!item || options.items.length>=maxItems) {
      find('.ds-warning').textContent = !item ? '桌面空间不足，请先挪动物品' : `每套最多 ${maxItems} 件物品`
      return
    }
    if (copy) item.color = selected.color
    options.items.push(item)
    change({})
    select(item)
  }
  function removeSelected() {
    if (!selected) return
    const index = options.items.indexOf(selected)
    if (index<0) return
    options.items.splice(index,1)
    select(null)
    change({})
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
  find('[data-copy]').onclick = ()=>{ if (selected) add(selected.type,true) }
  find('[data-remove]').onclick = removeSelected
  find('[data-paint]').oninput = e=>adjust(selected,{color:e.target.value},true)
  find('[data-paint]').onchange = ()=>{ flushHistory(); library.flush() }
  for (const input of all('[data-adjust]')) {
    input.oninput = ()=>adjust(selected,{[input.dataset.adjust]:input.valueAsNumber},true)
    input.onchange = ()=>{ flushHistory(); library.flush() }
  }
  function sync(save=false) {
    if (save) library.changed()
    const monitorOff = !options.display && !options.portrait
    const monitorKeys = new Set(['monitorLift','monitorSide','monitorDepth','monitorSwivel','monitorTilt'])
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
      input.disabled = monitorOff ? monitorKeys.has(key) : Boolean(part) && !options[part]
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
    updateHistoryButtons()
  }
  function change(patch={},{historyDelay=0,persistDelay=false,arrange=true}={}) {
    Object.assign(options,patch)
    view?.update(options,arrange)
    sync(false)
    library.changed(persistDelay)
    commitHistory(historyDelay)
  }
  function lock(loading) {
    busy = loading
    scroll.inert = loading
    find('.ds-tabs').inert = find('.ds-canvas').inert = loading
    find('[data-save]').disabled = find('[data-library]').disabled = loading
    for (const b of actions) b.disabled = loading
    updateHistoryButtons()
  }
  function dismissMessage() {
    message.textContent = ''
    message.classList.remove('error')
  }
  function showSubmitError(error) {
    if (!message.isConnected) return
    message.classList.add('error')
    const dismiss = document.createElement('button')
    dismiss.type = 'button'
    dismiss.className = 'secondary'
    dismiss.textContent = '关闭'
    dismiss.setAttribute('aria-label','关闭错误提示')
    dismiss.onclick = dismissMessage
    message.replaceChildren(document.createTextNode(`提交失败：${error?.message || '请稍后重试'}`),dismiss)
  }
  async function load(record=false,requestedKind=kind) {
    lock(true)
    message.classList.remove('error')
    message.textContent = '正在载入工位…'
    try {
      view ??= createDeskScene(find('.ds-canvas'),item=>{ tab('objects',false); select(item) },(item,patch)=>adjust(item,patch,true))
      await view.load(requestedKind,options)
      if (!message.isConnected) return
      kind = loadedKind = requestedKind
      sync(false)
      if (!find('[data-page=objects]').hidden) view.focus(seat)
      message.textContent = ''
      if (record) {
        library.changed()
        commitHistory()
      }
      if (saveAfterLogin) {
        saveAfterLogin = false
        find('[data-save]').click()
      }
    } catch (error) {
      console.error(error)
      if (!message.isConnected) return
      kind = loadedKind
      sync(false)
      message.classList.add('error')
      message.innerHTML = '工位载入失败 <button class="secondary">重新载入</button>'
      message.querySelector('button').onclick = ()=>load(record,requestedKind)
    } finally {
      if (message.isConnected) lock(false)
    }
  }
  for (const b of all('[data-layout]')) b.onclick = () => {
    if (kind === b.dataset.layout || busy) return
    kind = b.dataset.layout
    seat = 0
    select(null)
    sync(false)
    load(true,kind)
  }
  for (const b of all('[data-finish]')) b.onclick = () => change({[b.dataset.finish]:b.dataset.color || null},{arrange:false})
  for (const field of all('[data-page=settings] input')) field.oninput = () => change({
    [field.dataset.custom || field.name]:field.type==='checkbox'?field.checked:field.type==='range'?field.valueAsNumber:field.value,
  }, {historyDelay:field.type==='range' || field.type==='color' ? 220 : 0,persistDelay:field.type==='range' || field.type==='color',arrange:false})
  for (const field of all('[data-page=settings] input[type=range], [data-page=settings] input[type=color]')) {
    field.onchange = ()=>{ flushHistory(); library.flush() }
  }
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
    library.flush()
    message.classList.remove('error')
    message.textContent = '正在生成模型…'
    try {
      const blob = await view.exportGLB()
      if (!message.isConnected) return
      const file = new File([blob],`desk-${kind}.glb`,{type:blob.type})
      if (submit) {
        await tasks.submitDesk(space,file,`定制工位 · ${names[kind]}`)
        if (!message.isConnected) return
        if (previous.startsWith('#spaces')) previous = ''
        dialog.close()
      } else {
        const a = document.createElement('a')
        a.download = file.name
        a.href = URL.createObjectURL(file)
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }
      if (message.isConnected) dismissMessage()
    } catch (error) {
      console.error(error)
      if (!message.isConnected) return
      if (submit) showSubmitError(error)
      else message.textContent = '生成失败，请稍后再试'
    } finally { if (message.isConnected) lock(false) }
  }
  find('[data-export]').onclick = () => exportModel(false)
  find('[data-print-desk]').onclick = () => {
    try { localStorage.setItem(draftKey, JSON.stringify(snapshot())) } catch {}
    dialog.close()
    location.hash = '#print-hub/desk'
  }
  find('[data-submit]').onclick = () => exportModel(true)
  find('[data-undo]').onclick = undoHistory
  find('[data-redo]').onclick = redoHistory
  function onKey(event) {
    if (find('.ds-library')?.open || document.querySelector('dialog:modal')) return
    if (event.key==='Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (selected) select(null)
      else dialog.close()
      return
    }
    const editable = event.target instanceof Element &&
      event.target.matches('input:not([type=range]):not([type=color]),textarea,[contenteditable=true]')
    if (editable) return
    const key = event.key.toLowerCase()
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key==='z') {
      event.preventDefault()
      if (event.shiftKey) redoHistory()
      else undoHistory()
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && key==='y') {
      event.preventDefault()
      redoHistory()
    } else if (event.key==='Delete' && selected) {
      event.preventDefault()
      removeSelected()
    }
  }
  find('[data-close]').onclick = () => dialog.close()
  dialog.onclose = () => {
    document.removeEventListener('keydown',onKey)
    library.flush()
    clearTimeout(historyTimer)
    view?.dispose()
    if (location.hash==='#desk') setHash(previous)
    dialog.replaceChildren()
  }
  setHash('#desk')
  dialog.show()
  document.addEventListener('keydown',onKey)
  select(null)
  sync()
  load()
}
