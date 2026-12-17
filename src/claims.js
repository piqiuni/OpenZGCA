import { createElement, Copy, MapPin, RefreshCw, X } from 'lucide'
import { apiUrl } from './api.js'
import './claims.css'

const nicknameKey = 'openzgca.nickname'
export function readNickname() {
  try { return localStorage.getItem(nicknameKey) || '' } catch { return '' }
}
export function rememberNickname(value) {
  try { localStorage.setItem(nicknameKey,value.trim()) } catch { /* Storage is optional. */ }
}

async function request(path,body) {
  const response = await fetch(apiUrl('/api/claims'+path), {
    cache:'no-store',signal:AbortSignal.timeout(20000),
    ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
  })
  const data = await response.json().catch(()=>null)
  if (!response.ok || !data) throw Object.assign(Error(data?.error || '认领服务暂不可用，请刷新重试'),{status:response.status})
  return data
}

export function setupClaims() {
  return async function claim(context) {
    if (document.querySelector('#claimDialog[open]')) return null
    const dialog = document.createElement('dialog')
    dialog.id = 'claimDialog'
    dialog.setAttribute('aria-labelledby','claimTitle')
    dialog.innerHTML = `
      <div class="claim-head"><h2 id="claimTitle">确认共建地点</h2>
        <button id="claimClose" title="关闭" aria-label="关闭认领窗口"></button></div>
      <div class="claim-body">
        <div class="claim-place"></div>
        <p class="claim-flow"><span>粘贴到 Codex → 提供照片或视频</span> <span>→ 看图修改 → 确认后投稿</span></p>
        <div class="claim-near"><h3>附近的共建记录</h3>
          <button id="claimRefresh" title="刷新附近认领" aria-label="刷新附近认领"></button></div>
        <div id="claimList" aria-live="polite"></div>
        <form id="claimForm">
          <div class="claim-fields">
            <label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="公开昵称" required></label>
            <label>地点名称<input name="name" maxlength="60" placeholder="例如，西侧入口雨棚" required></label>
          </div>
          <label>地点描述<textarea name="description" rows="2" maxlength="300" required placeholder="位置特征、共建范围或准备补充的细节"></textarea></label>
          <small>昵称、地点名称和描述将公开。请勿填写真实姓名、房号、工位编号或联系方式。</small>
          <label class="consent"><input type="checkbox" name="confirm" required>我确认参与共建，并占用该地点的名额。</label>
          <div id="claimError" role="alert"></div>
          <div class="claim-actions">
            <button class="secondary" type="button" id="claimCancel">取消</button>
            <button class="primary" id="claimSubmit" type="submit">认领并复制提示词</button>
          </div>
        </form>
      </div>`
    const find = selector => dialog.querySelector(selector)
    const form = find('form'), fields = form.elements
    const list = find('#claimList'), error = find('#claimError')
    const refresh = find('#claimRefresh'), submit = find('#claimSubmit')
    const close = find('#claimClose'), cancel = find('#claimCancel')
    close.append(createElement(X))
    refresh.append(createElement(RefreshCw))
    submit.prepend(createElement(Copy))
    find('.claim-place').append(createElement(MapPin),context.name)
    fields.namedItem('nickname').value = readNickname()
    if (!context.reference) fields.namedItem('name').value = context.defaultName || ''

    let writing = false, ready = false, selected = null
    function lock(value) {
      writing = value
      for (const field of dialog.querySelectorAll('button,input,textarea')) field.disabled = value
      submit.disabled = value || !ready
    }
    function finish(row) {
      selected = row
      rememberNickname(row.nickname)
      dialog.close()
    }
    async function resumeClaim(row) {
      if (writing) return
      lock(true)
      error.textContent = ''
      try {
        const {claims} = await request('?spaceId='+encodeURIComponent(context.id))
        const current = claims.find(item=>item.id===row.id && item.mine && item.status==='claimed' && item.spaceId===context.id)
        if (current) return finish({...current,resumed:true})
        error.textContent = '该地点的认领状态已变更，请查看最新记录。'
        await load()
      } catch (e) { error.textContent = e.message }
      finally { lock(false) }
    }
    async function release(row) {
      if (writing || !confirm(`释放「${row.name}」的共建名额？`)) return
      lock(true)
      error.textContent = ''
      try {
        await request(`/${encodeURIComponent(row.id)}/release`,{})
        await load()
      } catch (e) { error.textContent = e.message }
      finally { lock(false) }
    }
    function record(row,reviewer) {
      const card = document.createElement('article')
      card.dataset.claimId = row.id
      const same = row.spaceId === context.id
      const done = row.status === 'done'
      const name = document.createElement('strong')
      name.textContent = row.name
      const state = document.createElement('span')
      state.textContent = done ? '已完成' : row.mine ? '我已认领' : '已认领'
      const title = document.createElement('div')
      title.append(name,state)
      const meta = document.createElement('small')
      const area = same ? '当前位置' : row.relation==='building' ? '同楼' : '附近'
      meta.textContent = [area,row.spaceName,row.nickname].filter(Boolean).join(' · ')
      const description = document.createElement('p')
      description.textContent = row.description
      card.append(title,meta,description)
      if (reviewer || (row.mine && !done)) {
        const actions = document.createElement('div')
        actions.className = 'claim-record-actions'
        if (row.mine && same && !done) {
          const resume = document.createElement('button')
          resume.dataset.claimOp = 'resume'
          resume.append(createElement(Copy),'继续复制')
          resume.onclick = ()=>resumeClaim(row)
          actions.append(resume)
        }
        const remove = document.createElement('button')
        remove.dataset.claimOp = 'release'
        remove.textContent = '释放名额'
        remove.onclick = ()=>release(row)
        actions.append(remove)
        card.append(actions)
      }
      return card
    }
    async function load() {
      ready = false
      refresh.disabled = submit.disabled = true
      list.textContent = '正在查询附近认领…'
      try {
        const {claims,reviewer} = await request('?spaceId='+encodeURIComponent(context.id))
        if (!dialog.open) return
        if (claims.length) list.replaceChildren(...claims.map(row=>record(row,reviewer)))
        else list.textContent = '附近暂无认领'
        list.scrollTop = 0
        ready = true
      } catch {
        list.textContent = '未能读取附近认领，请刷新重试。'
      } finally {
        refresh.disabled = writing
        submit.disabled = writing || !ready
      }
    }
    refresh.onclick = ()=>{ error.textContent=''; load() }
    cancel.onclick = close.onclick = ()=>dialog.close()
    dialog.oncancel = e=>{ if (writing) e.preventDefault() }
    form.onsubmit = async e=>{
      e.preventDefault()
      if (!ready || writing) return
      const body = {spaceId:context.id}
      for (const key of ['nickname','name','description']) {
        const field = fields.namedItem(key)
        field.value = field.value.trim()
        if (!field.reportValidity()) return
        body[key] = field.value
      }
      error.textContent = ''
      lock(true)
      try {
        const {claim} = await request('',body)
        finish(claim)
      } catch (e) {
        error.textContent = e.status ? e.message : '暂时无法确认认领结果，请检查附近记录。'
        if (e.status===409 || !e.status) await load()
        lock(false)
      }
    }
    document.body.append(dialog)
    const result = new Promise(resolve=>{
      dialog.onclose = ()=>{
        dialog.remove()
        resolve(selected)
      }
    })
    dialog.showModal()
    load()
    return result
  }
}
