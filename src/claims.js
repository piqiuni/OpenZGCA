import { createElement, Copy, MapPin, RefreshCw, X } from 'lucide'
import { apiUrl } from './api.js'
import './claims.css'
import {regionName,limits,downloadRegion,width} from './repair.js'

import { readNickname, rememberNickname } from './nickname.js'
export { repairText } from './repair.js'
const localError = message => Object.assign(Error(message), {status:400})

async function request(path,body) {
  const response = await fetch(apiUrl('/api/claims'+path), {
    cache:'no-store',signal:AbortSignal.timeout(20000),
    ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
  })
  const data = await response.json().catch(()=>null)
  if (!response.ok || !data) throw Object.assign(Error(data?.error || '认领服务暂不可用，请刷新重试'),{status:response.status})
  return data
}

export function setupClaims({toast}={}) {
  let pendingDialog = false
  return async function claim(context) {
    if (pendingDialog || document.querySelector('#claimDialog')) return null
    pendingDialog = true
    const dialog = document.createElement('dialog')
    dialog.id = 'claimDialog'
    dialog.setAttribute('aria-labelledby','claimTitle')
    dialog.innerHTML = `
      <div class="claim-head"><h2 id="claimTitle">确认共建地点</h2>
        <button id="claimClose" title="关闭" aria-label="关闭认领窗口"></button></div>
      <div class="claim-body">
        <div class="claim-place"></div>
        <p class="claim-flow"><span>提供素材 → 看图修改 → 确认投稿</span></p>
        <p class="claim-steps">① 粘贴提示词到 Codex → ② 建模并通过 2图/3图视角核验 → ③ 确认上传并打开校准链接</p>
        <small>默认随模型私密提交现场原片，供后续 AI 精修。可只交模型。提示词含个人投稿授权，请勿转发。</small>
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
    const repair=context.repair
    let selectedName=''
    try {
      selectedName=repair && await regionName(repair)
    } catch (error) {
      pendingDialog=false
      throw error
    }
    if (repair) {
      const [x,z]=limits(repair)
      find('h2').textContent='认领局部纠错'
      find('.claim-flow').textContent=`${width} × ${width} m · X ${x} 至 ${x+width} · Z ${z} 至 ${z+width}`
      find('.claim-body small').textContent='不需要照片。精确点位留在此浏览器和提示词中。投稿授权请勿转发。'
      const download=document.createElement('button')
      download.type='button'
      download.className='secondary'
      download.style.display='flex'
      download.style.marginBottom='8px'
      download.textContent='下载选区 GLB（仅几何）'
      download.onclick=async()=>{
        download.disabled=true
        try {await downloadRegion(repair,selectedName)}
        catch(e) {error.textContent=e.message}
        finally {download.disabled=false}
      }
      find('.claim-flow').after(download)
      fields.namedItem('name').value=selectedName
      fields.namedItem('name').readOnly=true
      fields.description.required=false
      fields.description.placeholder='问题描述（选填）'
    }

    let writing = false, ready = false, selected = null
    function lock(value) {
      writing = value
      for (const field of dialog.querySelectorAll('button,input,textarea')) field.disabled = value
      submit.disabled = value || !ready
    }
    async function finish(row) {
      let repairData
      if (row.name.startsWith('局部纠错 FIX-')) {
        const key='openzgca.repair.'+row.id
        let saved
        try { saved=JSON.parse(localStorage.getItem(key)) } catch {}
        const source=selectedName===row.name && !row.resumed ? repair : saved || (selectedName===row.name && repair)
        if (!source || !/^\/api\/floor-previews\/[a-f0-9]{64}$/.test(source.url) ||
            await regionName(source)!==row.name || (repair && (source.version!==repair.version || source.url!==repair.url))) {
          selected=null
          throw localError('请在原浏览器或原楼层重新点选该区域，并核对模型版本。')
        }
        if (row.resumed) {
          const res=await fetch(apiUrl('/api/spaces'),{cache:'no-store'})
          if (!res.ok) throw Error('无法核对当前布局，请稍后重试')
          const data=await res.json()
          const view=data.previews?.find(p=>p.spaceId===row.spaceId && p.modelUrl===source.url)
          if (view ? (view.version??null)!==source.version : !Object.values(data.layoutCopies||{}).includes(source.url) || !repair)
            throw localError('模型或布局已变化，请重新选择纠错区域')
        }
        repairData=source
        try {localStorage.setItem(key,JSON.stringify(source))} catch {}
      }
      const {token} = await request(`/${encodeURIComponent(row.id)}/authorize`,{})
      selected = {...row,token,repair:repairData}
      rememberNickname(row.nickname)
      dialog.close()
      setTimeout(()=>{
        if (document.querySelector('#kitDialog[open]')) return
        toast?.('提示词已复制 · ① 粘贴到 Codex ② 建模并通过 2图/3图视角核验 ③ 确认上传并打开校准链接')
      },80)
    }
    async function resumeClaim(row) {
      if (writing) return
      lock(true)
      error.textContent = ''
      try {
        const {claims} = await request('?spaceId='+encodeURIComponent(context.id))
        const current = claims.find(item=>item.id===row.id && item.mine && item.status==='claimed' && item.spaceId===context.id)
        if (current) return await finish({...current,resumed:true})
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
        try {localStorage.removeItem('openzgca.repair.'+row.id)} catch {}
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
      if ((reviewer || row.mine) && !done) {
        const actions = document.createElement('div')
        actions.className = 'claim-record-actions'
        if (row.mine && same && !done) {
          const resume = document.createElement('button')
          resume.dataset.claimOp = 'resume'
          resume.append(createElement(Copy),'继续复制')
          resume.onclick = ()=>resumeClaim(row)
          actions.append(resume)
        }
        if (!done) {
          const remove = document.createElement('button')
          remove.dataset.claimOp = 'release'
          remove.textContent = '释放名额'
          remove.onclick = ()=>release(row)
          actions.append(remove)
        }
        card.append(actions)
      }
      return card
    }
    let loadRevision=0
    async function load() {
      const revision=++loadRevision
      ready = false
      refresh.disabled = submit.disabled = true
      list.textContent = '正在查询附近认领…'
      try {
        const {claims,reviewer} = await request('?spaceId='+encodeURIComponent(context.id))
        if (revision !== loadRevision || !dialog.open) return
        if (claims.length) list.replaceChildren(...claims.map(row=>record(row,reviewer)))
        else list.textContent = '附近暂无认领'
        list.scrollTop = 0
        ready = true
      } catch {
        if (revision !== loadRevision || !dialog.open) return
        list.textContent = '未能读取附近认领，请刷新重试。'
      } finally {
        if (revision === loadRevision && dialog.open) {
          refresh.disabled = writing
          submit.disabled = writing || !ready
        }
      }
    }
    refresh.onclick = ()=>{ error.textContent=''; load() }
    cancel.onclick = close.onclick = ()=>dialog.close()
    dialog.oncancel = e=>{ if (writing) e.preventDefault() }
    form.onsubmit = async e=>{
      e.preventDefault()
      if (!ready || writing) return
      const body = {spaceId:context.id}
      if (Array.isArray(context.point) && context.point.length === 2 && context.point.every(Number.isFinite)) {
        body.point = context.point.map(v => Math.round(v * 1000) / 1000)
      }
      if (['new', 'revision', 'correction'].includes(context.taskMode)) body.taskMode = context.taskMode
      for (const key of ['nickname','name','description']) {
        const field = fields.namedItem(key)
        field.value = field.value.trim()
        if (!field.reportValidity()) return
        body[key] = repair && key==='description' && !field.value ? '局部模型纠错' : field.value
      }
      error.textContent = ''
      lock(true)
      let claimed = false
      try {
        const {claim} = await request('',body)
        claimed = true
        await finish(claim)
      } catch (e) {
        error.textContent = e.status ? e.message : '暂时无法确认认领结果，请检查附近记录。'
        if (claimed || e.status===409 || !e.status) await load()
        lock(false)
      }
    }
    document.body.append(dialog)
    const result = new Promise(resolve=>{
      dialog.onclose = ()=>{
        pendingDialog=false
        dialog.remove()
        resolve(selected)
      }
    })
    dialog.showModal()
    load()
    return result
  }
}
