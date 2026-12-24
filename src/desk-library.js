import { createElement, Trash2, X } from 'lucide'
import { names } from './desk-config.js'
import { apiUrl } from './api.js'

export function deskLibrary(dialog,user,snapshot,restore,status,draftKey,draft) {
  const library = dialog.querySelector('[data-library]')
  const save = dialog.querySelector('[data-save]')
  const panel = dialog.querySelector('.ds-library')
  const find = s => panel.querySelector(s)
  const form = find('form'), name = find('input'), error = find('[role=alert]')
  let active = draft?.active, dirty = Boolean(draft?.dirty)
  let persistTimer
  function updateStatus() {
    status.textContent = active && !dirty ? `已保存 · ${active.name}` :
      user.account ? '本机草稿 · 未同步' : '本机草稿'
    status.title = status.textContent
    status.classList.toggle('synced',!!active && !dirty)
  }
  function persist() {
    clearTimeout(persistTimer)
    persistTimer = null
    updateStatus()
    try {
      const design = snapshot()
      localStorage.setItem(draftKey,JSON.stringify(user.account ? {design,active,dirty} : design))
    } catch { if (dirty) status.textContent = '本机保存不可用' }
  }
  if (draft) persist()
  else if (!user.account) updateStatus()
  function current(row) {
    active = row && {id:row.id,revision:row.revision,name:row.name}
    dirty = !row
    persist()
  }
  function render(rows) {
    const list = find('.ds-list')
    list.replaceChildren()
    if (!rows.length) list.textContent = '暂无已保存的工位'
    for (const row of rows) {
      const line = document.createElement('div')
      const open = document.createElement('button')
      const title = document.createElement('strong'), info = document.createElement('small')
      title.textContent = row.name
      info.textContent = `${names[row.design.kind]} · ${row.design.items.length} 件物品 · ${new Date(row.updatedAt).toLocaleDateString()}`
      open.append(title,info)
      open.onclick = ()=>{
        if (dirty && !confirm('打开方案会替换当前草稿，继续吗？')) return
        if (!restore(structuredClone(row.design))) {
          error.textContent = '方案数据无效，无法打开'
          return
        }
        current(row)
        panel.close()
      }
      const remove = document.createElement('button')
      remove.title = `删除 ${row.name}`
      remove.setAttribute('aria-label',remove.title)
      remove.append(createElement(Trash2))
      remove.onclick = async ()=>{
        if (!confirm(`删除「${row.name}」？`)) return
        const result = await request({action:'delete',id:row.id,revision:row.revision})
        if (!result) return
        if (active?.id===row.id) {
          current(null)
          updateForm()
        }
        render(result.designs)
      }
      line.append(open,remove)
      list.append(line)
    }
  }
  async function request(body) {
    error.textContent = ''
    panel.inert = true
    panel.oncancel = event=>event.preventDefault()
    try {
      const response = await fetch(apiUrl('/api/desk-designs'),{
        ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,login:user.login})}:{}),
        signal:AbortSignal.timeout(15000),
      })
      if (!response.ok) {
        const failure = await response.json().catch(() => null)
        throw new Error(failure?.error || `工位服务异常 (${response.status})`)
      }
      const data = await response.json().catch(() => null)
      if (!data) throw new Error('工位服务返回了无效数据')
      if (data.login!==user.login) throw new Error('账号已切换，请刷新页面')
      return data
    } catch (e) {
      error.textContent = e.message || '连接失败，请重试'
    } finally {
      panel.inert = false
      panel.oncancel = null
    }
  }
  function updateForm() {
    name.value = active?.name ?? `我的${names[snapshot().kind]}`
    find('[value=update]').hidden = !active
    find('[value=new]').textContent = active ? '另存为' : '保存到账号'
    find('[value=new]').className = active ? 'secondary' : 'primary'
  }
  form.onsubmit = async event=>{
    event.preventDefault()
    const designName = name.value.trim()
    if (!designName) {
      name.value = ''
      error.textContent = '请输入方案名称'
      name.focus()
      return
    }
    name.value = designName
    const update = active && event.submitter?.value==='update'
    const result = await request({action:'save',name:designName,design:snapshot(),
      ...(update ? {id:active.id,revision:active.revision}:{})})
    if (!result) return
    current(result.saved)
    panel.close()
  }
  function renderRetry() {
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'secondary ds-retry'
    retry.textContent = '重试'
    retry.onclick = loadList
    find('.ds-list').replaceChildren(retry)
  }
  async function loadList() {
    const list = find('.ds-list')
    error.textContent = ''
    list.textContent = '正在读取…'
    const result = await request()
    if (!list.isConnected) return
    if (result) render(result.designs)
    else renderRetry()
  }
  async function show(saving) {
    if (!user.account) {
      document.getElementById('account').click()
      return
    }
    find('h2').textContent = saving ? '保存工位' : '我的工位'
    form.hidden = !saving
    find('.ds-list').hidden = saving
    error.textContent = ''
    updateForm()
    panel.showModal()
    if (saving) {
      name.focus()
      name.select()
    } else await loadList()
  }
  const close = find('button')
  close.append(createElement(X))
  close.onclick = ()=>panel.close()
  library.hidden = !user.account
  save.hidden = !user.accounts
  if (!user.account) save.querySelector('span').textContent = '登录保存'
  library.onclick = ()=>show(false)
  save.onclick = ()=>show(true)
  return {
    changed(defer = false) {
      dirty = true
      updateStatus()
      if (defer) {
        clearTimeout(persistTimer)
        persistTimer = setTimeout(persist,180)
      } else persist()
    },
    flush() {
      if (persistTimer) persist()
    },
  }
}
