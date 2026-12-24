import { adjustPreview, previewModel, previewModelBytes, refreshModels } from './view/explorer.js'
import { apiUrl, cachedJson, invalidateCache, reviewing } from './api.js'
import { readNickname, rememberNickname } from './claims.js'
import { openAccount, setupAccount } from './account.js'
import { createElement, Box, Camera, ChevronRight, ClipboardList, Copy, Crosshair, Eye, FileDown,
  Layers, LocateFixed, MapPin, Plus, Printer, RefreshCw, ScanLine, Search, Upload } from 'lucide'
import './tasks.css'

// Mirrors print.js so eligibility can be rendered without loading its 3D dependencies.
const printableTask = task => Boolean(task && task.kind === '建模' && task.status === 'done' &&
  task.scope === 'exterior' && task.openSource === true &&
  task.files?.some(f => f.url === task.modelUrl && f.openSource === true))

const statuses = {open:'待认领',claimed:'进行中',calibrate:'待校准',review:'待审核',done:'已完成'}
const statusOrder = ['', 'open', 'claimed', 'calibrate', 'review', 'done']
const kinds = {采集:'camera',建模:'box',校验:'scan-line'}
const indoorPlaces = new Set(['dorm', 'c2-hall', 'c2-third', 'c2-lounge', 'c2-lift'])
const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const icon = name => `<i data-lucide="${name}"></i>`
const iconNodes = {
  Box, Camera, ChevronRight, ClipboardList, Copy, Crosshair, Eye, FileDown,
  Layers, LocateFixed, MapPin, Plus, Printer, RefreshCw, ScanLine, Search, Upload,
}
function renderIcons(root) {
  for (const placeholder of root.querySelectorAll('i[data-lucide]')) {
    const name = placeholder.dataset.lucide.replace(/(^|-)([a-z0-9])/gi, (_, _dash, letter) => letter.toUpperCase())
    const glyph = iconNodes[name]
    if (glyph) placeholder.replaceWith(createElement(glyph))
  }
}
const nicknameField = () => `<label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，公开署名" value="${escape(readNickname())}"></label>`
const upload = `<label><span id="filesLabel">成果附件</span><input type="file" name="files" multiple><small id="filesHint">照片、视频或模型 · 最多 50 个，合计小于 256 MiB。图片与视频默认私有，只对检测到的人脸打码，图片去 EXIF、视频去音轨。其他隐私细节在建模时处理。</small></label>`
const notes = `<label>说明<textarea name="description" maxlength="8000" rows="3" placeholder="拍摄角度、模型来源、待核对的细节…"></textarea></label>`
const bases = {'desk-single':'单工位','desk-row3':'三联排工位','c3-dorm-v1':'C3 宿舍'}
const reuse = '<label class="consent"><input type="checkbox" required name="reuseConsent" value="1">我有权分享这份改进，已移除隐私信息，同意审核通过后公开 GLB，供他人下载、修改和复用。</label>'
const originalFiles = `<section id="originalFiles" class="original-files">
  <label>现场参考原片（选填，私密保存不对外开源）<input type="file" name="originals" multiple accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm"></label>
  <small>所选原片随模型私密提交，供内部审核与 AI 精修。仅对检测到的人脸打码，图片去 EXIF、视频去音轨。最多 50 份，含模型共小于 256 MiB。留空只提交模型。</small>
  <input type="hidden" name="mediaConsent" value="1"></section>`
const modelFiles = `<section class="model-files"><label>GLB 模型文件（必填，≤32 MiB，内嵌贴图）<input required type="file" name="files" accept=".glb"></label>
  <small id="modelHint">最大 32 MiB，贴图内嵌。保留原点、米制比例和可独立调整的部件。</small>
  <label>Blender 工程（选填，仅供内部审核）<input type="file" name="files" accept=".blend"></label></section>`
const submissionModelFiles = `${modelFiles}${originalFiles}`
const templateFiles = `<label>模板模型 · GLB<input required type="file" name="files" accept=".glb"></label>
  <small>GLB 最大 32 MiB。不要在模板中保留现场照片、原片或私人信息。</small>`
const versionState = {approved:'已通过',calibrating:'待校准',review:'待审核',superseded:'历史版本',returned:'已退回'}
const consent = '<label class="consent"><input type="checkbox" required>我有权分享这些资料，已处理隐私信息；知悉图片/视频和室内模型不对外开源，仅室外审核通过的模型可公开展示和下载。</label>'
const privacyBox = `<label class="check" id="privacyRow"><input type="checkbox" name="privacyConfirmed" value="1"><span>已按室内隐私规范脱敏：去除人物及隐私物品（证件/快递/门牌/屏幕信息等），书籍、标牌、包装、设备与工位等物体文字名称均已随机重绘；知悉室内模型暂不对外开源。</span></label>`

function fileBadge(f) {
  const tags = []
  if (f.media) {
    tags.push('不对外开源')
    if (f.redacted) {
      tags.push(f.redactedRegions ? `已自动打码 ${f.redactedRegions} 处` : '已自动打码检查')
      if (f.exifStripped) tags.push('已去EXIF')
      if (f.audioStripped) tags.push('已去音轨')
    } else {
      tags.push(f.redactionNote || '待人工复核打码')
    }
  } else if (f.openSource === false) {
    tags.push('暂不对外开源')
  }
  return tags.length ? `<small class="fileMeta">${escape(tags.join(' · '))}</small>` : ''
}

async function request(path = '', options) {
  if (!path && !options) return cachedJson('/api/tasks')
  const res = await fetch(apiUrl('/api/tasks' + path), options)
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(data?.error || `任务接口响应异常 (${res.status})`)
  if ((options?.method || 'GET').toUpperCase() !== 'GET') invalidateCache('/api/tasks')
  return data
}

const displayStatus = t => t.pendingVersion && t.calibration?.status === 'pending'
  ? 'calibrate' : t.pendingVersion ? 'review' : t.status
const pendingVersion = t => t.versions?.find(v => v.number === t.pendingVersion)
const reviewNote = t => pendingVersion(t)?.reviewNote || t.reviewNote || ''
const indoorTask = t => t.scope === 'interior' || indoorPlaces.has(t.place)
const badgeLabel = t => t.pendingVersion
  ? (t.calibration?.status === 'pending' || pendingVersion(t)?.calibration?.status === 'pending' ? '新版待校准' : '新版待审')
  : statuses[t.status]

function cleanBody(body) {
  if (!(body instanceof FormData)) return body
  const clean = new FormData()
  for (const [key, value] of body) clean.append(key, typeof value === 'string' ? value.trim() : value)
  return clean
}

const MIB = 1024 ** 2
function selectedFiles(form) {
  return [...form.querySelectorAll('input[type=file]:not(:disabled)')]
    .flatMap(input => [...(input.files || [])])
}
function validateFileSelection(form) {
  const files = selectedFiles(form)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const glb = files.filter(file => /\.glb$/i.test(file.name))
  if (files.length > 50) return '最多选择 50 个文件'
  if (total > 256 * MIB) return '文件合计不能超过 256 MiB'
  if (glb.some(file => file.size > 32 * MIB)) return 'GLB 模型文件不能超过 32 MiB'
  if (glb.length > 1) return '每次只能提交一个 GLB 模型文件'
  return ''
}
function fileSummary(form) {
  const files = selectedFiles(form)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  const glb = files.find(file => /\.glb$/i.test(file.name))
  return `${files.length} 个文件 · ${(total / MIB).toFixed(1)} MiB${glb ? ` · GLB ${(glb.size / MIB).toFixed(1)}/32 MiB` : ''}`
}

export function setupTasks({ $, show, select, places, beginPick, openPrompt, openAlignment, toast, active, openSpace, editPlacement, beforeOpen }) {
  const icons = () => {
    const panel = $('panel')
    if (panel) renderIcons(panel)
  }
  const place = id => places.find(p => p.id === id) || places[0]
  const label = t => t.templateBase ? `社区模板 · v${t.modelVersion}` :
    t.templateCandidate ? `模板候选 · ${escape(t.templateCategory || '其他')}` :
    escape(t.spacePath || (t.asset ? '待定位' : place(t.place).name))
  let filter = '', hallKind = '', hallSearch = '', centerTab = 'hall'
  let searchTimer
  let revision = 0, taskCache = null, hubClaims = null, hubClaimsError = ''
  let me = { login:null, reviewer:false, local:false }
  let connectionFailed = false
  const account = $('account')
  let identity
  const login = () => {
    if (connectionFailed) {
      accountRetry()
      return
    }
    if (me.accounts && !reviewing) openAccount(me)
    else location.assign('/auth/github')
  }
  function accountRetry() {
    connectionFailed = true
    const label = account.querySelector('span')
    if (label) label.textContent = '无法连接服务，点击重试'
    account.disabled = false
    account.title = '重新连接服务并读取账户'
    account.setAttribute('aria-label', '无法连接服务，点击重试')
    account.onclick = () => {
      if (label) label.textContent = '正在重连…'
      account.disabled = true
      identity = loadIdentity().catch(accountRetry)
    }
  }
  async function loadIdentity() {
    const res = await fetch(apiUrl('/api/me'), {cache:'no-store'})
    if (!res.ok) throw new Error('账户服务不可用')
    me = await res.json().catch(() => null)
    if (!me) throw new Error('账户服务响应异常')
    connectionFailed = false
    account.setAttribute('aria-label', me.account ? `账户信息 · ${me.login}` : '账户')
    if (me.accounts && !me.local && !reviewing) return setupAccount(account,me)
    account.querySelector('span').textContent = reviewing ? '网页审核' : me.login || 'GitHub 登录'
    account.disabled = me.local
    if (me.guest) {
      account.title = '访客身份'
      account.onclick = () => show('访客身份',`<p>${escape(me.login)}</p><p>身份保存在当前浏览器中，有效期 30 天。清除本站 Cookie 或更换浏览器后，无法继续管理原来的认领和投稿。</p>`)
      return
    }
    account.title = me.local ? '本机模式' : me.login ? '账户信息' : '使用 GitHub 登录'
    account.onclick = !me.login ? login : () => {
      show('账户信息',`<p>${escape(me.login)} · ${me.reviewer ? '审核员' : '贡献者'}</p><button id="logout" class="secondary">退出登录</button>`)
      $('logout').onclick = async () => {
        const res = await fetch('/auth/logout',{method:'POST'})
        if (res.ok) location.reload()
        else toast('退出失败，请刷新后重试')
      }
    }
  }
  identity = loadIdentity().catch(accountRetry)
  function tab() {
    $('campus')?.classList.remove('active')
    $('dorm')?.classList.remove('active')
    $('world')?.classList.remove('active')
    $('spaces')?.classList.add('active')
  }
  function clearCalibrationHash() {
    if (/^#calibrate\//.test(location.hash)) history.replaceState(null, '', location.pathname + location.search)
  }
  document.addEventListener('click', event => {
    if (!/^#calibrate\//.test(location.hash)) return
    if (event.target.closest('#panel,#viewport,#pick,#localAlignment')) return
    clearCalibrationHash()
  }, {capture:true})
  function updateBadge(tasks = taskCache || []) {
    const badge = document.getElementById('tasksBadge')
    const count = tasks.filter(t => {
      const status = displayStatus(t)
      return status === 'open' || (t.mine && ['claimed', 'calibrate'].includes(status))
    }).length
    if (badge) {
      badge.textContent = String(count)
      badge.hidden = count === 0
      badge.setAttribute('aria-label', `${count} 项待处理任务`)
    }
    document.dispatchEvent(new CustomEvent('openzgca-tasks-updated', { detail: { tasks, count } }))
  }
  function beginBusy(button) {
    const controls = [...$('panel').querySelectorAll('.body button')]
    const previous = controls.map(control => [control, control.disabled])
    for (const control of controls) control.disabled = true
    if (button) {
      button.disabled = true
      button.classList.add('is-busy')
      button.setAttribute('aria-busy', 'true')
    }
    return () => {
      for (const [control, disabled] of previous) control.disabled = disabled
      if (button) {
        button.classList.remove('is-busy')
        button.removeAttribute('aria-busy')
      }
    }
  }
  async function withBusy(button, work) {
    const release = beginBusy(button)
    try { return await work() }
    finally { release() }
  }
  async function claimsRequest() {
    const response = await fetch(apiUrl('/api/claims'), {cache:'no-store', signal:AbortSignal.timeout(20000)})
    const data = await response.json().catch(() => null)
    if (!response.ok || !data) throw Error(data?.error || '无法读取空间认领')
    return (Array.isArray(data) ? data : data.claims || []).filter(row => row.mine !== false)
  }
  async function importReceipt(input) {
    const file = input.files?.[0]
    if (!file) return
    const release = beginBusy(null)
    try {
      if (file.size > 8192) throw Error('请选择有效的投稿回执')
      let receipt
      try { receipt = JSON.parse(await file.text()) } catch { throw Error('回执不是有效的 JSON 文件') }
      const {id,binding,claimId} = receipt
      if (!/^[\da-f-]{36}$/.test(id) || !/^[\da-f]{64}$/.test(binding)) throw Error('回执缺少绑定信息')
      const task = await request(`/${id}/bind`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({binding,claimId}),
      })
      if (taskCache) taskCache = taskCache.map(row => row.id === task.id ? task : row)
      detail(task)
      toast(task.claimId ? '投稿已关联共建地点' : claimId ? '投稿已绑定，未匹配当前身份的认领' : '投稿已绑定至当前身份')
    } catch (error) {
      toast(error.message)
      input.value = ''
    } finally {
      release()
    }
  }
  const nextCue = t => ({
    open:'去领取', claimed:'去提交', calibrate:'去校准', review:'查看进度', done:'查看结果',
  })[displayStatus(t)]
  function taskCard(t, index) {
    const status = displayStatus(t)
    const note = reviewNote(t)
    const location = t.templateBase || t.templateCandidate
      ? label(t)
      : escape(t.spacePath || place(t.place)?.name || t.place || '')
    const metadata = [
      escape(t.asset ? `资产 ${t.asset.id}` : t.kind),
      location,
      t.nickname ? escape(t.nickname) : '',
      t.files?.length ? `${t.files.length} 个附件` : '',
    ].filter(Boolean).join(' · ')
    return `<button type="button" class="task task-card" data-row="${index}">
      <span class="task-kind" title="${escape(t.kind)}">${icon(kinds[t.kind] || 'box')}</span>
      <span class="task-copy"><strong>${escape(t.title)}</strong><small>${metadata}</small></span>
      <span class="task-tags"><span class="tag ${status}">${badgeLabel(t)}</span>
        ${t.mine ? '<span class="task-marker mine">我已认领</span>' : ''}
        ${note ? '<span class="task-marker returned">有退回意见</span>' : ''}</span>
      <span class="task-cue">${nextCue(t)} →</span></button>`
  }
  function bindTaskCards(tasks) {
    $('panel').querySelectorAll('[data-row]').forEach(button => {
      button.onclick = () => detail(tasks[Number(button.dataset.row)])
    })
  }
  function renderHallResults() {
    const root = $('taskResults')
    if (!root || !taskCache) return
    const query = hallSearch.trim().toLowerCase()
    const visible = taskCache.filter(t => {
      if (filter && displayStatus(t) !== filter) return false
      if (hallKind && t.kind !== hallKind) return false
      if (!query) return true
      return [t.title, place(t.place)?.name, t.place, t.id, t.asset?.id]
        .filter(Boolean).some(value => String(value).toLowerCase().includes(query))
    })
    $('taskResultCount').textContent = `${visible.length} 项`
    root.innerHTML = visible.map(taskCard).join('') || '<p class="task-empty">没有符合条件的任务</p>'
    bindTaskCards(visible)
    icons()
  }
  function hallView() {
    const counts = statusOrder.map(key => [key,
      taskCache.filter(t => !key || displayStatus(t) === key).length])
    return `<div class="task-flow" aria-label="任务流程">① 领取任务 → ② 上传照片/模型 → ③ 校准位置后等待审核</div>
      <div class="hall-filters">
        <label class="task-search">${icon('search')}<input id="taskSearch" type="search" value="${escape(hallSearch)}"
          placeholder="搜索标题、地点或任务 ID" aria-label="搜索任务"></label>
        <div class="kind-chips" role="group" aria-label="任务类型">
          ${['','采集','建模','校验'].map(kind => `<button type="button" data-kind="${kind}" class="${hallKind === kind ? 'selected' : ''}">${kind || '全部'}</button>`).join('')}
        </div>
        <div class="status-pills" role="group" aria-label="任务状态">
          ${counts.map(([key,count]) => `<button type="button" data-filter="${key}" class="${filter === key ? 'selected' : ''}">${key ? statuses[key] : '全部'}(${count})</button>`).join('')}
        </div>
        <small id="taskResultCount">0 项</small>
      </div>
      <div id="taskResults" class="task-list" aria-live="polite"></div>
      <button id="new" class="primary">${me.login ? icon('plus') + '发布任务' : me.accounts && !reviewing ? '登录后发布任务' : icon('plus') + '使用 GitHub 登录'}</button>
      <div class="task-utility-strip" aria-label=" Codex 与模板工具">
        <label class="secondary receipt">${icon('file-down')}导入 Codex 回执<input type="file" id="receipt" accept=".json" hidden></label>
        <button type="button" class="secondary" id="improve">${icon('layers')}提交模板改进</button>
        <button type="button" class="secondary" id="templateUpload">${icon('upload')}上传为模板</button>
      </div>`
  }
  function myHubView() {
    const rank = {calibrate:0, claimed:1, review:2, done:3}
    const mine = taskCache.filter(t => t.mine).slice().sort((a,b) =>
      (rank[displayStatus(a)] ?? 5) - (rank[displayStatus(b)] ?? 5))
    const taskById = new Map(taskCache.map(t => [t.id, t]))
    const claims = (hubClaims || []).map(claim => ({
      ...claim,
      taskId: claim.taskId || taskCache.find(t => t.claimId === claim.id)?.id || '',
    }))
    return `<section class="hub-section">
        <div class="hub-heading"><h3>我参与的任务 <small>${mine.length}</small></h3></div>
        <div class="my-task-list">${mine.map(t => `<article class="my-task-row">
          <span><strong>${escape(t.title)}</strong><small>${label(t)} · ${escape(t.id)}</small></span>
          <span class="tag ${displayStatus(t)}">${badgeLabel(t)}</span>
          <button type="button" class="secondary" data-my-task="${escape(t.id)}">${nextCue(t)} →</button>
        </article>`).join('') || '<p class="task-empty">还没有参与任务，可先到任务大厅领取。</p>'}</div>
      </section>
      <section class="hub-section">
        <div class="hub-heading"><h3>我的空间认领（Codex） <small>${claims.length}</small></h3>
          <button type="button" class="secondary compact" id="refreshClaims">${icon('refresh-cw')}刷新</button></div>
        ${hubClaimsError ? `<p class="task-error">${escape(hubClaimsError)}</p>` : ''}
        <div class="claim-list">${claims.map(claim => {
          const done = claim.status === 'done'
          const linkedTask = claim.taskId && taskById.get(claim.taskId)
          return `<article class="claim-row" data-claim-row="${escape(claim.id)}">
            <div class="claim-row-title"><strong>${escape(claim.name)}</strong><span class="claim-status ${done ? 'done' : ''}">${done ? '已完成' : '认领中'}</span></div>
            <small>${escape(claim.spaceName || claim.spaceId)}${claim.spaceName && claim.spaceId ? ` · ${escape(claim.spaceId)}` : ''}</small>
            <div class="claim-row-actions">
              ${claim.taskId ? `<button type="button" class="secondary" data-open-task="${escape(claim.taskId)}">${icon('clipboard-list')}关联任务${linkedTask ? '' : '（查找）'}</button>` : ''}
              ${done ? '' : `<label class="secondary receipt">${icon('file-down')}导入回执<input data-claim-receipt type="file" accept=".json" hidden></label>
                <button type="button" class="secondary danger" data-claim-release="${escape(claim.id)}">释放名额</button>`}
            </div>
          </article>`
        }).join('') || '<p class="task-empty">暂无空间认领</p>'}</div>
      </section>`
  }
  function bindCenter() {
    $('panel').querySelectorAll('[data-center-tab]').forEach(button => {
      button.onclick = () => {
        const target = button.dataset.centerTab
        if (target === centerTab) return
        openCenter(target, target === 'my')
      }
    })
    if (centerTab === 'hall') {
      $('taskSearch').oninput = event => {
        hallSearch = event.target.value
        clearTimeout(searchTimer)
        searchTimer = setTimeout(renderHallResults, 80)
      }
      $('panel').querySelectorAll('[data-kind]').forEach(button => {
        button.onclick = () => {
          hallKind = button.dataset.kind
          $('panel').querySelectorAll('[data-kind]').forEach(item => item.classList.toggle('selected', item === button))
          renderHallResults()
        }
      })
      $('panel').querySelectorAll('[data-filter]').forEach(button => {
        button.onclick = () => {
          filter = button.dataset.filter
          $('panel').querySelectorAll('[data-filter]').forEach(item => item.classList.toggle('selected', item === button))
          renderHallResults()
        }
      })
      $('new').onclick = me.login ? () => create(false) : login
      $('improve').onclick = () => improve()
      $('templateUpload').onclick = () => uploadTemplate()
      $('receipt').onchange = event => importReceipt(event.target)
      renderHallResults()
    } else {
      $('panel').querySelectorAll('[data-my-task]').forEach(button => {
        button.onclick = () => {
          const task = taskCache.find(row => row.id === button.dataset.myTask)
          if (task) detail(task)
        }
      })
      $('panel').querySelectorAll('[data-open-task]').forEach(button => {
        button.onclick = () => withBusy(button, async () => {
          let task = taskCache.find(row => row.id === button.dataset.openTask)
          if (!task) {
            try {
              taskCache = (await request()).filter(row => row.place)
              task = taskCache.find(row => row.id === button.dataset.openTask)
            } catch (error) { toast(error.message); return }
          }
          if (task) detail(task)
          else toast('关联任务当前不可见或已移除')
        })
      })
      $('panel').querySelectorAll('[data-claim-receipt]').forEach(input => {
        input.onchange = () => importReceipt(input)
      })
      $('panel').querySelectorAll('[data-claim-release]').forEach(button => {
        button.onclick = () => withBusy(button, async () => {
          if (!confirm('释放这个空间认领名额？')) return
          try {
            const response = await fetch(apiUrl(`/api/claims/${encodeURIComponent(button.dataset.claimRelease)}/release`),{
              method:'POST',headers:{'Content-Type':'application/json'},body:'{}',
              signal:AbortSignal.timeout(20000),
            })
            const data = await response.json().catch(() => null)
            if (!response.ok || !data) throw Error(data?.error || '释放失败，请稍后重试')
            invalidateCache('/api/tasks')
            try { localStorage.removeItem('openzgca.repair.' + button.dataset.claimRelease) } catch {}
            toast('认领名额已释放')
            await openCenter('my', true)
          } catch (error) { toast(error.message) }
        })
      })
      $('refreshClaims').onclick = () => withBusy($('refreshClaims'), () => openCenter('my', true))
    }
  }
  function renderTaskCenter() {
    const mineCount = taskCache.filter(t => t.mine).length
    const tabs = `<div class="center-tabs" role="tablist" aria-label="共建任务视图">
      <button type="button" role="tab" aria-selected="${centerTab === 'hall'}" data-center-tab="hall" class="${centerTab === 'hall' ? 'selected' : ''}">任务大厅 <small>${taskCache.length}</small></button>
      <button type="button" role="tab" aria-selected="${centerTab === 'my'}" data-center-tab="my" class="${centerTab === 'my' ? 'selected' : ''}">我的共建 <small>${mineCount}</small></button>
    </div>`
    show('共建任务', `<div class="task-center">${tabs}${centerTab === 'hall' ? hallView() : myHubView()}</div>`)
    bindCenter()
    icons()
  }
  async function openCenter(which = 'hall', refresh = true) {
    centerTab = which
    tab()
    clearCalibrationHash()
    const rev = ++revision
    if (which === 'hall' && !refresh && taskCache) {
      renderTaskCenter()
      return
    }
    show('共建任务', `<p id="fetching">正在读取${which === 'my' ? '我的共建' : '任务'}…</p>`)
    try {
      await identity
      if (account.disabled && !me.login) await loadIdentity().catch(accountRetry)
      if (which === 'hall') {
        const tasks = (await request()).filter(t => t.place)
        if (rev !== revision || !$('fetching') || $('panel').hidden) return
        taskCache = tasks
        updateBadge(tasks)
        renderTaskCenter()
        return
      }
      const [tasks, claims] = await Promise.allSettled([request(), claimsRequest()])
      if (rev !== revision || !$('fetching') || $('panel').hidden) return
      if (tasks.status === 'rejected') throw tasks.reason
      taskCache = tasks.value.filter(t => t.place)
      updateBadge(taskCache)
      if (claims.status === 'fulfilled') {
        hubClaims = claims.value
        hubClaimsError = ''
      } else {
        hubClaims = []
        hubClaimsError = '空间认领加载失败，请点击刷新重试'
      }
      renderTaskCenter()
    } catch (error) {
      if (rev !== revision || !$('fetching') || $('panel').hidden) return
      show('共建任务', `<p>${escape(error.message)}</p><button type="button" class="secondary" id="retry">重新加载</button>`)
      $('retry').onclick = () => openCenter(which, true)
    }
  }
  const list = () => openCenter('hall', true)
  async function save(button, path, body) {
    const payload = cleanBody(body)
    const release = beginBusy(button)
    try {
      const task = await request(path,{method:'POST', body:payload})
      const nickname = payload instanceof FormData ? String(payload.get('nickname') || '').trim() : ''
      if (nickname) rememberNickname(nickname)
      if (/\/(approve|withdraw|accept-version|promote-template)$/.test(path)) refreshModels().catch(() => toast('模型列表刷新失败'))
      const calibration = task.calibrationPath?.match(/#calibrate\/([a-f0-9]{64})$/)
      if (calibration) {
        history.replaceState(null, '', location.pathname + location.search + `#calibrate/${calibration[1]}`)
        await calibrate(calibration[1])
        return
      }
      if (taskCache) taskCache = taskCache.map(row => row.id === task.id ? task : row)
      updateBadge()
      detail(task)
      const count = payload instanceof FormData ? payload.getAll('originals').filter(f => f?.size).length : 0
      toast(path.endsWith('/promote-template')?'已加入公开模板':path.endsWith('/media')?'影像已私密保存':count?`模型和 ${count} 份私密影像已提交`:`已保存 · ${statuses[task.status]}`)
    } catch (e) { toast(e.message) }
    finally { release() }
  }
  function media(task) {
    show('补充现场影像',`<form id="mediaForm">
      <strong>${escape(task.title)}</strong>
      <label>照片或视频<input type="file" name="files" multiple required accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm"></label>
      <small>最多 50 个，合计小于 256 MiB。仅对检测到的人脸打码，图片去除 EXIF，视频去除音轨。处理失败的附件会标记为待人工复核。</small>
      <label class="consent"><input required type="checkbox" name="mediaConsent" value="1">我有权分享所选影像，同意私密保存供内部审核与 AI 精修。</label>
      <button class="primary">${icon('upload')}上传影像</button></form>`,()=>detail(task))
    $('mediaForm').onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(e.target)
      data.set('baseModel',task.versions?.find(v=>v.number===task.pendingVersion)?.url || task.modelUrl)
      save(e.submitter,`/${task.id}/media`,data)
    }
  }
  async function improve(base='desk-single') {
    beforeOpen?.()
    await identity
    if (!me.login) return login()
    tab()
    clearCalibrationHash()
    show('提交模板改进',`<form id="templateForm">
      <label>基础模板<select name="templateBase">${Object.entries(bases).map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select></label>
      <a id="baseDownload" class="secondary" download>${icon('file-down')}下载 Blender 模板</a>
      <div id="communityTemplates" hidden></div>
      <small>可细化尺寸、材质、结构或活动部件。去掉私人布置。获批后作为社区版本提供下载，保留官方原版。</small>
      ${nicknameField()}<label>改进说明<textarea required name="description" rows="3" maxlength="1000" placeholder="改了哪些部件、尺寸依据、素材来源及授权"></textarea></label>
      ${modelFiles}${reuse}<button class="primary">${icon('upload')}提交改进</button></form>`,list)
    const form=$('templateForm'), select=form.elements.templateBase
    select.value=base
    const library=$('communityTemplates')
    let approved=[]
    const refreshLibrary=()=>{
      $('baseDownload').href=`/templates/${select.value}.zip`
      const matches=approved.filter(t=>t.templateBase===select.value)
      const standalone=approved.filter(t=>t.templateCandidate)
      library.hidden=!matches.length && !standalone.length
      library.innerHTML=[
        ...matches.map(t=>`<a class="fileItem" download href="${escape(apiUrl(t.modelUrl))}">
          ${icon('file-down')}社区改进版 · ${escape(t.nickname || t.id.slice(0,8))} · v${t.modelVersion}</a>`),
        ...standalone.map(t=>`<a class="fileItem" download href="${escape(apiUrl(t.modelUrl))}">
          ${icon('file-down')}独立模板 · ${escape(t.templateCategory || '其他')} · ${escape(t.title)} · v${t.modelVersion}</a>`),
      ].join('')
    }
    select.onchange=()=>{
      refreshLibrary()
      icons()
    }
    refreshLibrary()
    request().then(rows=>{
      if (!form.isConnected) return
      approved=rows.filter(t=>(t.templateBase || t.templateCandidate) && t.status==='done' && t.modelUrl)
      refreshLibrary()
      icons()
    }).catch(()=>{ if (form.isConnected) toast('社区版本列表暂不可用') })
    form.onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(form)
      for (const [k,v] of Object.entries({kind:'建模',place:'home',submitted:'1',title:`${bases[select.value]} · 模板改进`})) data.set(k,v)
      save(e.submitter,'',data)
    }
  }
  async function uploadTemplate() {
    beforeOpen?.()
    await identity
    if (!me.login) return login()
    tab()
    clearCalibrationHash()
    show('上传为模板', `<form id="templateUploadForm">
      <label>模板名称<input required name="title" maxlength="180" placeholder="例如：可移动阅读灯"></label>
      <label>模板类别<select required name="templateCategory">${['家具','工位','建筑','设施','通用部件','其他'].map(name=>`<option>${name}</option>`).join('')}</select></label>
      <label>用途与来源<textarea required name="description" rows="3" maxlength="1000" placeholder="说明用途、结构特点、尺寸依据和素材来源"></textarea></label>
      ${templateFiles}${reuse}
      <small>上传后只进入模板候选审核，不会立即公开。审核员确认隐私、许可和内容后才会出现在公开模板列表。</small>
      <button class="primary">${icon('upload')}提交模板候选</button></form>`,list)
    const form = $('templateUploadForm')
    form.onsubmit = event => {
      event.preventDefault()
      const data = new FormData(form)
      for (const [key,value] of Object.entries({
        kind:'建模', place:'home', scope:'exterior', submitted:'1', templateCandidate:'1',
      })) data.set(key,value)
      save(event.submitter,'',data)
    }
  }
  function evolve(t) {
    clearCalibrationHash()
    const indoor = indoorTask(t)
    const files = submissionModelFiles
    show('提交新版本',`<form id="evolveForm"><strong>${escape(t.title)} · v${t.modelVersion}</strong>
      <small>沿用原任务、资产和已校准位置。若旧版已通过，审核期间旧版继续生效；若初稿待审，则以本版替换待审候选。批准后仍在原位置。</small>
      <label>本次改动<textarea required name="changes" maxlength="1000" rows="3" placeholder="例如：根据新照片校准椅背弧度，保留其他部件"></textarea></label>
      ${files}${indoor?privacyBox:''}${t.templateBase||t.templateCandidate?reuse:consent}
      <button class="primary">${icon('upload')}${t.templateBase||t.templateCandidate ? '提交新版审核' : '提交校准并送审'}</button></form>`,()=>detail(t))
    if ($('privacyRow')) $('privacyRow').querySelector('input').required=true
    $('evolveForm').onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(e.target)
      data.set('baseModel',t.modelUrl)
      save(e.submitter,`/${t.id}/evolve`,data)
    }
  }
  function promoteTemplate(t) {
    const categories = ['家具','工位','建筑','设施','通用部件','其他']
    const category = categories.includes(t.asset?.kind) ? t.asset.kind : '家具'
    const title = t.title || ''
    const description = t.asset?.note || t.description || ''
    show('转为公开模板', `<form id="promoteForm">
      <strong>${escape(t.title)} · v${t.modelVersion || 1}</strong>
      <small>仅发布当前版本的 GLB。原楼层位置、现场影像和其他附件继续按原权限保留；转为模板后不再关联原楼层位置。</small>
      <label>模板名称<input required name="title" maxlength="180" value="${escape(title)}"></label>
      <label>模板类别<select name="templateCategory">${categories.map(name=>`<option ${name===category?'selected':''}>${name}</option>`).join('')}</select></label>
      <label>用途与来源<textarea required name="description" maxlength="4000" rows="3">${escape(description)}</textarea></label>
      <label class="consent"><input required type="checkbox" name="reuseConsent" value="1">已核对隐私脱敏和授权，同意公开该 GLB 供他人下载、修改和复用。</label>
      <button class="primary">${icon('upload')}加入公开模板</button></form>`,()=>detail(t))
    $('promoteForm').onsubmit=e=>{
      e.preventDefault()
      save(e.submitter,`/${t.id}/promote-template`,new FormData(e.target))
    }
  }
  function detail(t) {
    const overMap=!$('atlas').hidden
    if (!overMap) tab()
    clearCalibrationHash()
    const model = t.kind === '建模'
    const indoor = indoorTask(t)
    const mine = t.mine
    const pending = pendingVersion(t)
    const effective = displayStatus(t)
    const calibrationPending = pending?.calibration?.status === 'pending' || t.calibration?.status === 'pending'
    const calibrationButton = (mine || me.reviewer) && calibrationPending
      ? `<button id="openCalibration" class="primary">${icon('crosshair')}打开位置校准</button>` : ''
    const placed = t.floorPlacement && me.reviewer && t.status==='done'
    const versions = (t.versions || []).slice().reverse()
    const action = (name,label,primary = false,disabled = false) =>
      `<button type="button" class="${primary ? 'primary' : 'secondary'}" data-action="${name}" ${disabled ? 'disabled' : ''}>${label}</button>`
    const reviewerInput = `<label class="review-note">修改意见（选填）<input name="reviewNote" maxlength="500" placeholder="可选：填写退回修改意见"></label>`
    const reviewerActions = buttons => `<div class="review-decision">${reviewerInput}<div class="row">${buttons}</div></div>`
    const modelSubmission = model ? submissionModelFiles : upload
    const ownerVersion = `<button type="button" class="secondary" id="evolve">${icon('layers')}重新上传替代版本</button>`
    const approveLabel = model
      ? (indoor ? '审核通过（内部归档）' : t.sourceEdit ? '审核并替换源模型' : '审核并加入校园')
      : '审核通过'
    const needsPlacement = model && !indoor && t.modelUrl && !t.transform
    const alignControl = model && !indoor && t.modelUrl && (mine || me.reviewer)
      ? `<div class="placement-control"><button id="align" class="primary">${icon('box')}${t.transform ? '预览与调整位置' : '放置模型'}</button>
        ${needsPlacement ? '<small id="placementHint" class="inline-hint">请先点击「放置模型」确认校园位置与朝向，保存后即可审核通过</small>' : ''}</div>`
      : ''
    const controls = {
      open:`<div class="task-action-block"><p class="next-guide">下一步：领取后上传成果，建模任务再校准位置并等待审核。</p>
        ${me.login ? action('claim','领取任务',true) : `<button id="signIn" class="primary">${me.accounts && !reviewing ? '登录后领取任务' : '使用 GitHub 登录'}</button>`}</div>`,
      claimed:mine ? `<form class="submission-form"><h4>提交成果</h4>${nicknameField()}${notes}${modelSubmission}${model && indoor ? privacyBox : ''}${me.local ? '' : consent}<div class="row">${action('release','放弃认领')}<button class="primary">${model && !t.templateBase ? '提交并校准' : '提交审核'}</button></div></form>` : me.reviewer ? action('release','释放认领') : '',
      calibrate:mine || me.reviewer ? `<div class="calibration-callout">${calibrationButton}
        <p>${mine ? '模型尚未正式送审。' : '等待投稿人完成校准。'}校准确认后自动进入审核。</p></div>
        ${mine ? `<div class="recovery-actions"><h4>需要重新上传？</h4>${ownerVersion}${me.reviewer ? '' : action('release','放弃认领')}</div>` : ''}
        ${me.reviewer ? reviewerActions(`${action('return','退回修改')}${action('release','释放认领')}`) : ''}` : '<p>等待投稿人校准模型。</p>',
      review:`${alignControl}
        ${me.reviewer && indoor && t.modelUrl && t.asset && t.spaceId ? `<a class="secondary" target="_blank" rel="noopener" href="${escape(location.pathname+location.search)}#align/${encodeURIComponent(t.spaceId)}/${encodeURIComponent(t.asset.id)}">${icon('layers')}合并预览</a>`:''}
        ${me.reviewer ? reviewerActions(`${action('return','退回修改')}${action('approve',approveLabel,true,needsPlacement)}`) : ''}`,
      done:`<p>${model ? (indoor ? '审核已通过（室内模型暂不对外开源，仅内部归档）' : t.sourceEdit ? '源库室外模型已替换' : '已加入校园') : '审核已通过'}</p>${me.reviewer ? action('withdraw',model && !indoor ? t.sourceEdit ? '恢复原源模型' : '从校园撤下' : '撤回审核') : ''}`,
    }
    if (t.templateBase || t.templateCandidate) {
      controls.review=me.reviewer?reviewerActions(`${action('return','退回修改')}${action('approve','公开社区模板',true)}`):''
      controls.done=me.reviewer?action('withdraw','撤下社区模板'):''
      controls.claimed=mine?`<form>${notes}${t.templateCandidate?templateFiles:modelFiles}${reuse}<button class="primary">重新提交</button></form>`:''
    }
    if (pending) controls.done=calibrationPending
      ? `<p>v${pending.number} 待校准，当前仍使用 v${t.modelVersion}。</p>${calibrationButton}`
      : `<p>v${pending.number} 待审核，当前仍使用 v${t.modelVersion}。</p>`+
        (me.reviewer?reviewerActions(`${action('return-version','退回新版')}${action('accept-version','通过新版',true)}`):'')
    const stepLabels = model ? ['领取','提交','校准','审核完成'] : ['领取','提交','审核完成']
    const stepIndex = model
      ? ({open:0,claimed:1,calibrate:2,review:3,done:4}[effective] ?? 0)
      : ({open:0,claimed:1,calibrate:2,review:2,done:3}[effective] ?? 0)
    const steps = `<ol class="lifecycle" aria-label="任务流程">${stepLabels.map((name,index) =>
      `<li class="${index < stepIndex ? 'done' : index === stepIndex ? 'current' : ''}"><span>${index + 1}</span>${name}</li>`).join('')}</ol>`
    const returned = reviewNote(t)
    show('任务详情', `<span class="tag ${effective}">${badgeLabel(t)}</span>
      ${pending ? `<span class="tag current-status">当前：${statuses[t.status]}</span>` : ''}
      ${t.sourceEdit ? '<small>源模型修订 · 审核后替换区域底模</small>' : ''}
      <h3>${escape(t.title)}</h3><small>${t.kind}${indoor ? ' · 室内（暂不对外开源）' : ''} · ${escape(t.nickname || t.owner || '待认领')}</small>
      ${steps}
      ${returned ? `<div class="review-callout" role="note"><strong>审核退回说明：</strong>${escape(returned)}</div>` : ''}
      ${t.claimName ? `<p>共建地点 · ${escape(t.claimName)}</p>` : ''}
      ${t.spaceId ? `<button id="taskSpace" class="secondary">${icon('layers')}${label(t)}${icon('chevron-right')}</button>` : ''}
      ${t.asset ? `<strong>${escape(t.asset.kind)} ID · ${escape(t.asset.id)}</strong>
        <p>${escape(t.asset.state)}${t.asset.ambiguous && !t.asset.point?' · 编号有多个候选位置，待核对':''}${t.asset.note?'\n'+escape(t.asset.note):''}</p>
        ${t.suggestion ? `<p>建议匹配 · ${escape(t.suggestion.name)}</p>`:''}
        ${(mine || me.reviewer) && !pending ? `<button id="adjustAsset" class="secondary">${icon('map-pin')}调整模型位置</button>
          ${placed?'<small>调整本层布局，保留投稿和审核状态。</small><button id="changeFloor" class="secondary">更改投稿楼层并重新送审</button>':''}`:''}`:''}
      <button id="locate" ${t.templateBase || t.templateCandidate || t.asset || (t.spaceId && !t.point) ? 'hidden' : ''}>${icon('map-pin')}${place(t.place).name}${t.point ? ' · 已选点' : ''}${icon('chevron-right')}</button>
      ${t.templateBase?`<p>基础模板 · ${bases[t.templateBase]} · 社区改进版 v${t.modelVersion}</p>`:''}
      ${t.templateCandidate?`<p>新模板候选 · ${escape(t.templateCategory || '其他')} · v${t.modelVersion}</p>`:''}
      ${mine && model && t.modelUrl?`<div class="row">${!pending && ['review','done'].includes(t.status)?`<button class="secondary" id="evolve">${icon('layers')}提交新版本</button>`:''}
        <button id="addMedia" class="secondary">${icon('camera')}补充影像</button></div>`:''}
      ${versions.length?`<h4>模型版本</h4>${versions.map(v=>`<div class="fileItem"><a download href="${escape(apiUrl(v.url))}">${icon('file-down')}v${v.number} · ${versionState[v.status]}</a>
        <small class="fileMeta">${escape(v.changes || '模型投稿')}</small></div>`).join('')}`:''}
      <p>${escape(t.description)}</p>${t.submission ? `<h4>提交说明</h4><p>${escape(t.submission)}</p>` : ''}
      ${(t.files || []).filter(f=>!versions.some(v=>v.url===f.url)).map(f => `<div class="fileItem"><a download href="${escape(apiUrl(f.url))}">${icon('file-down')}${f.modelVersion?`v${f.modelVersion} · `:''}${escape(f.name)}</a>${fileBadge(f)}</div>`).join('')}
      ${printableTask(t) ? `<button id="printTask" class="secondary">${icon('printer')}3D Print It</button>` : ''}
      ${controls[t.status]}
      ${me.reviewer && model && t.modelUrl && ['calibrate','review','done'].includes(t.status) && !t.templateBase && !t.templateCandidate
        ? `<button id="promoteTemplate" class="secondary">${icon('layers')}转为复用模板</button>` : ''}`,list,overMap)
    if ($('addMedia')) $('addMedia').onclick=()=>media(t)
    if ($('evolve')) $('evolve').onclick=()=>evolve(t)
    if ($('promoteTemplate')) $('promoteTemplate').onclick = () => promoteTemplate(t)
    if ($('printTask')) $('printTask').onclick = async () => (await import('./print.js')).openPrint(t)
    if ($('signIn')) $('signIn').onclick = login
    if ($('taskSpace')) $('taskSpace').onclick = () => openSpace(t.spaceId)
    if ($('adjustAsset')) $('adjustAsset').onclick = () => placed ? editPlacement(t) : openSpace(t.spaceId || 'zone-c',t)
    if ($('changeFloor')) $('changeFloor').onclick = () => openSpace(t.spaceId,t)
    if ($('align')) $('align').onclick = () => align(t)
    if ($('openCalibration')) $('openCalibration').onclick = () => withBusy($('openCalibration'), async () => {
      try {
        const { calibrationPath } = await request(`/${t.id}/calibration-link`,{method:'POST'})
        const token = calibrationPath.match(/#calibrate\/([a-f0-9]{64})$/)?.[1]
        if (!token) throw Error('校准链接无效')
        history.replaceState(null, '', location.pathname + location.search + `#calibrate/${token}`)
        await calibrate(token)
      } catch (error) { toast(error.message) }
    })
    $('locate').onclick = () => {
      if (t.point) { $('pins').hidden = false; $('labels').setAttribute('aria-pressed','true') }
      select(place(t.place), t.point)
    }
    $('panel').querySelectorAll('[data-action]').forEach(b => b.onclick = () => {
      const data=new FormData()
      if (t.modelUrl) data.set('baseModel',t.modelUrl)
      if (pending) data.set('candidate',pending.url)
      if (['return','return-version'].includes(b.dataset.action)) {
        data.set('reason', $('panel').querySelector('input[name=reviewNote]')?.value.trim() || '')
      }
      save(b,`/${t.id}/${b.dataset.action}`,data)
    })
    const form = $('panel').querySelector('form')
    if (form) form.onsubmit = e => {
      e.preventDefault()
      if (model && indoor && !form.elements.privacyConfirmed?.checked) {
        toast('请先确认室内隐私脱敏检查项')
        return
      }
      const fileError = validateFileSelection(form)
      if (fileError) {
        toast(fileError)
        return
      }
      const data = new FormData(form)
      save(e.submitter, `/${t.id}/submit`,data)
    }
  }
  async function calibrationRequest(route, body, binary = false) {
    const response = await fetch(apiUrl(`/api/calibration/${route}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.ok) {
      if (route === 'confirm') invalidateCache('/api/tasks')
      return binary ? response.arrayBuffer() : response.json().catch(() => null)
    }
    const text = await response.text()
    let message = `校准服务异常 (${response.status})`
    try { message = JSON.parse(text).error || message } catch {}
    throw Error(message)
  }
  async function calibrate(token) {
    beforeOpen?.()
    tab()
    show('模型校准', '<p id="calibrationLoading">正在读取校准草稿…</p>',null,false,true)
    const protectClose = () => {
      const close = $('close')
      if (!close) return
      const closePanel = close.onclick
      close.onclick = event => {
        clearCalibrationHash()
        return closePanel?.(event)
      }
    }
    protectClose()
    let details
    try {
      details = await calibrationRequest('open', { token })
    } catch (error) {
      if (!$('calibrationLoading')) return
      show('模型校准', `<p class="sc-error">${escape(error.message)}</p><div class="row">
        <button class="primary" type="button" id="calibrationRetry">重试</button>
        <button class="secondary" type="button" id="calibrationBack">返回校园</button></div>`, () => {
        history.replaceState(null, '', location.pathname + location.search)
        select(places[0])
      },false,true)
      protectClose()
      $('calibrationRetry').onclick = () => calibrate(token)
      $('calibrationBack').onclick = () => {
        clearCalibrationHash()
        select(places[0])
      }
      return
    }
    if (!$('calibrationLoading')) return
    if (details.task.scope==='interior' && details.space?.polygon?.length>=3) {
      const {space,pose,task}=details
      $('panel').hidden=true
      await openAlignment({
        spaces:[{...space,kind:'floor',name:space.id.toUpperCase(),parentId:space.id.split('-')[0]}],
        spaceId:space.id,point:pose.point?.target.filter((_,i)=>i!==1),yaw:pose.transform.yaw,
        initialTransform:pose.transform, title:task.title,
        readModel:()=>calibrationRequest('model',{token},true),
        async confirm({point:[x,z],yaw,height:lift,scale}) {
          await calibrationRequest('confirm',{token,point:{target:[x,space.elevation,z],orbit:pose.point?.orbit || [.25,1.15,18]},transform:{yaw,lift,scale}})
          history.replaceState(null,'',location.pathname+location.search+'#tasks')
          show('模型已校准','<p>校准结果和当前模型已进入审核队列。</p><button id="calibrationDone" class="primary">查看共建任务</button>',list)
          $('calibrationDone').onclick=list
        },
      })
      if (/^#calibrate\//.test(location.hash)) clearCalibrationHash()
      return
    }
    const transform = { ...details.pose.transform }
    let point = details.pose.point
    const destination = details.placeId === 'home' ? places[0] : place(details.placeId)
    await select(destination, point)
    show('模型校准', `<form id="calibrationForm">
      <strong>${escape(details.task.title)} · v${details.task.modelVersion}</strong>
      <p>${details.task.scope === 'interior'
        ? '模型只载入到当前校准页面。将原点放到对应楼层轮廓内，核对朝向、比例和高度。'
        : '将模型放到校园中的实际位置，核对朝向、比例和抬高。'}</p>
      <div class="row"><button id="calibrationPick" type="button" class="secondary">${icon('crosshair')}在地图上选点</button>
        <button id="calibrationFocus" type="button">${icon('locate-fixed')}聚焦模型</button></div>
      <div class="numbers">${[
        ['yaw', '朝向 (°)', -180, 180, .1],
        ['scale', '比例', .01, 100, .01],
        ['lift', '抬高 (m)', -30, 30, .01],
      ].map(([key, title, min, max, step]) =>
        `<label>${title}<input type="number" name="${key}" value="${transform[key]}" min="${min}" max="${max}" step="${step}" required></label>`).join('')}</div>
      <small id="calibrationStatus" role="status">${point ? '正在载入模型…' : '请先在地图上选择模型原点'}</small>
      <button type="button" class="secondary" id="calibrationRetry" hidden>重试载入</button>
      <button class="primary" disabled>确认位置并送审</button></form>`, () => {
        clearCalibrationHash()
        select(places[0])
      })
    protectClose()
    document.body.classList.add('aligning')
    const form = $('calibrationForm')
    const status = $('calibrationStatus')
    const retry = $('calibrationRetry')
    const saveButton = form.querySelector('.primary')
    let ready = false, loading = false
    async function load() {
      if (!point || ready || loading || !form.isConnected) return
      loading = true
      retry.hidden = true
      status.textContent = '正在载入模型…'
      saveButton.disabled = true
      try {
        const bytes = await calibrationRequest('model', { token }, true)
        if (bytes?.byteLength === 0 || !form.isConnected) return
        await previewModelBytes(bytes, point, transform)
        if (!form.isConnected) return
        ready = true
        status.textContent = `模型已载入 · ${details.task.scope === 'interior' ? '校准后将送审，室内内容仍不公开' : '校准后将进入审核'}`;
        saveButton.disabled = false
      } catch (error) {
        if (!form.isConnected) return
        status.textContent = `载入失败：${error.message}`
        retry.hidden = false
      } finally {
        loading = false
      }
    }
    retry.onclick = () => load()
    $('calibrationPick').onclick = () => beginPick(value => {
      if (!value) return
      point = value
      if (!ready) load()
      else adjustPreview(point, transform, true)
      status.textContent = `原点 ${point.target.map(value => value.toFixed(2)).join(', ')} m`
      saveButton.disabled = !ready
    })
    $('calibrationFocus').onclick = () => { if (point && ready) adjustPreview(point, transform, true) }
    form.oninput = () => {
      if (!form.checkValidity()) {
        saveButton.disabled = true
        return
      }
      for (const key of ['yaw', 'scale', 'lift']) transform[key] = form.elements[key].valueAsNumber
      if (point && ready) adjustPreview(point, transform)
      saveButton.disabled = !point || !ready
    }
    form.onsubmit = async event => {
      event.preventDefault()
      if (!point || !ready || loading) return
      const release = beginBusy(saveButton)
      status.textContent = '正在保存校准…'
      try {
        await calibrationRequest('confirm', { token, point, transform })
        if (!form.isConnected) return
        history.replaceState(null, '', location.pathname + location.search + '#tasks')
        refreshModels().catch(() => {})
        show('模型已校准', '<p>校准结果和当前模型已进入审核队列。</p><button id="calibrationDone" class="primary">查看共建任务</button>', list)
        $('calibrationDone').onclick = list
      } catch (error) {
        if (!form.isConnected) return
        status.textContent = error.message
      } finally {
        if (form.isConnected) release()
      }
    }
    if (point) await load()
  }
  async function align(t) {
    clearCalibrationHash()
    const transform = {...(t.transform || {yaw:0,scale:1,lift:0})}
    let point = t.point
    await select(place(t.place),point)
    tab()
    show('放置模型', `<form id="alignment">
      <div class="row"><button id="anchor" type="button" class="secondary">${icon('crosshair')}重新选点</button>
      <button id="focus" type="button">${icon('locate-fixed')}聚焦模型</button></div>
      <div class="numbers">${[['yaw','朝向 (°)',-180,180,1],['scale','缩放',.01,100,.01],['lift','抬高 (m)',-30,30,.01]].map(([key,title,min,max,step]) =>
        `<label>${title}<input type="number" name="${key}" value="${transform[key]}" min="${min}" max="${max}" step="${step}" required></label>`).join('')}</div>
      <small id="modelStatus" role="status">正在载入模型…</small>
      <button type="button" class="secondary" id="alignmentRetry" hidden>重试载入</button>
      <button class="primary" disabled>保存位置</button></form>`, () => detail(t))
    document.body.classList.add('aligning')
    const form = $('alignment'), status = $('modelStatus'), saveButton = form.querySelector('.primary')
    const retry = $('alignmentRetry')
    let ready = false, loading = false
    const pick = () => beginPick(value => {
      if (!value) return
      point = value
      if (!ready) load()
      else {
        adjustPreview(point, transform, true)
        saveButton.disabled = false
        status.textContent = `原点 ${point.target.map(number => number.toFixed(2)).join(', ')} m`
      }
    })
    async function load() {
      if (!point || ready || loading || !form.isConnected) return
      loading = true
      retry.hidden = true
      saveButton.disabled = true
      status.textContent = '正在载入模型…'
      try {
        await previewModel(apiUrl(t.modelUrl), point, transform)
        if (!form.isConnected) return
        ready = true
        status.textContent = t.files?.find(f => f.url === t.modelUrl)?.name || '模型已载入'
        saveButton.disabled = false
      } catch (e) {
        if (!form.isConnected) return
        status.textContent = `载入失败：${e.message}`
        retry.hidden = false
      } finally {
        loading = false
      }
    }
    retry.onclick = () => load()
    $('anchor').onclick = pick
    $('focus').onclick = () => { if (point && ready) adjustPreview(point,transform,true) }
    form.oninput = () => {
      if (!form.checkValidity()) {
        saveButton.disabled = true
        return
      }
      for (const key of ['yaw','scale','lift']) transform[key] = form.elements[key].valueAsNumber
      if (point && ready) adjustPreview(point,transform)
      saveButton.disabled = !point || !ready
    }
    form.onsubmit = e => {
      e.preventDefault()
      if (!point || !ready || loading) return
      const data = new FormData()
      data.set('point',JSON.stringify(point))
      data.set('transform',JSON.stringify(transform))
      save(saveButton, `/${t.id}/place`, data)
    }
    if (point) load()
    else { status.textContent = '请先选择模型原点'; pick() }
  }
  function create(direct = true, space, kind = '采集', initialPoint = null, initialScope = null, sourceEdit = false, desk = null, scan = false, preFile = null) {
    tab()
    clearCalibrationHash()
    show(scan ? 'Lab · 单件精细扫描' : desk ? '提交定制工位' : sourceEdit ? '模型纠错' : '参与共建', `<form id="create">
      ${sourceEdit || desk || scan ? '' : `<div class="build-modes" role="group" aria-label="参与共建方式">
        <button type="button" id="browse"><strong>去领现有任务</strong><small><span id="hubOpenCount">${taskCache ? taskCache.filter(t => displayStatus(t) === 'open').length : '…'}</span> 个待认领</small></button>
        <button type="button" id="direct"><strong>直接提交成果</strong><small>上传已有成果</small></button>
        <button type="button" id="publish"><strong>发布新任务</strong><small>邀请他人领取</small></button></div>`}
      ${scan ? `<label>资产名称<input name="title" required maxlength="180" placeholder="例如：可调节阅读灯"></label>
        <label>单件模型 · GLB<input type="file" name="files" required accept=".glb">
        <small>静态网格 · 32 MiB 以内 · 最多 50 万三角面 · 内嵌 PNG / JPEG 贴图</small></label>
        <output id="scanStatus">模型仅在本机检查，提交后进入私有审核。</output>
        <label>采集方式<select name="method"><option>摄影测量</option><option>激光扫描</option><option>结构光扫描</option><option>手工精建</option><option>混合重建</option></select></label>
        <label>实测长 × 宽 × 高（毫米）<input name="dimensions" maxlength="80" placeholder="例如 420 × 180 × 360"></label>
        <label>设备与扫描精度<input name="sensor" maxlength="150" placeholder="设备型号、点间距或误差范围"></label>` : ''}
      ${desk ? `<strong>${icon('box')} ${escape(desk.file.name)} · ${(desk.file.size/1024**2).toFixed(2)} MiB</strong>` : ''}
      ${nicknameField()}
      <label>贡献类型<select name="kind" ${sourceEdit ? 'disabled' : ''}><option value="采集">采集 · 图片和视频（不对外开源）</option><option value="建模">建模 · 三维模型</option><option value="校验">校验 · 问题与修正</option></select></label>
      ${space ? `<input type="hidden" name="spaceId" value="${escape(space.id)}"><p>${escape(space.path || space.name || space.id)}</p>` : ''}
      ${sourceEdit ? '<input type="hidden" name="sourceEdit" value="1">' : ''}
      <label ${space ? 'hidden' : ''}>关联地点<select name="place">${places.map(p => `<option value="${p.id}">${p.name}</option>`).join('')}</select></label>
      <label>空间范围<select name="scope"><option value="exterior">室外公共区域</option><option value="interior" ${sourceEdit?'disabled':''}>室内空间（工位、宿舍等 · 暂不对外开源）</option></select></label>
      <div id="assetFields" hidden>
        <label>模型类别<select name="assetKind">${['工位','宿舍','房间','家具','走廊','建筑','设施','其他'].map(k=>`<option>${k}</option>`).join('')}</select></label>
        <label id="deskRef">已有工位号<input name="reference" maxlength="32" placeholder="选填，留空自动编号"></label>
        <label>位置描述<input name="locationNote" maxlength="300" placeholder="选填，如 C3 三楼靠窗第二排"></label>
      </div>
      <div class="row"><button id="pickPoint" type="button" class="secondary">${icon('crosshair')}地图选点</button><button type="button" id="clearPoint" hidden>清除</button></div>
      <div id="pointPrompt" class="at-prompt" hidden>
        <button type="button" class="secondary" id="pointCopy">${icon('copy')}复制 Codex 共建提示词</button>
        <button type="button" class="secondary" id="pointPreview">${icon('eye')}预览</button>
      </div>
      ${scan ? '' : '<label>标题<input name="title" required maxlength="180" placeholder="例如：补充学院入口东侧照片"></label>'}
      ${notes}${scan ? '' : upload}<small id="modelHint" hidden>提交一个贴图内嵌的 GLB，最大 32 MiB。${sourceEdit ? '审核通过后替换当前区域的源库室外模型。' : '室外模型提交后可在校园中调整位置；室内模型仅内部归档、暂不对外开源。'}</small>
      ${originalFiles}<small id="createFileSummary" class="file-summary" role="status">0 个文件</small>${privacyBox}
      ${me.local ? '' : consent + '<small id="visibility"></small>'}
      <button class="primary" id="save"></button></form>`,space ? () => openSpace(space.id) : list)
    const form = $('create'), fields = form.elements
    let point = initialPoint
    const button = $('pickPoint')
    function syncKind() {
      const model = fields.kind.value === '建模'
      const dorm = fields.place.querySelector('[value=dorm]')
      dorm.disabled = model
      if (model && fields.place.value === 'dorm') fields.place.value = 'home'
      return model
    }
    function privacyRequired() {
      return direct && fields.scope.value === 'interior' && fields.kind.value === '建模'
    }
    function updateFileSummary() {
      const summary = $('createFileSummary')
      if (!summary) return
      summary.textContent = fileSummary(form)
      summary.classList.toggle('invalid', Boolean(validateFileSelection(form)))
    }
    function syncScope() {
      const locked = Boolean(scan || desk || space?.indoor || indoorPlaces.has(fields.place.value))
      fields.scope.querySelector('[value=exterior]').disabled = locked
      if (locked) fields.scope.value = 'interior'
      const indoor = fields.scope.value === 'interior'
      const needPrivacy = privacyRequired()
      $('assetFields').hidden = !needPrivacy
      $('deskRef').hidden = fields.reference.disabled = fields.assetKind.value!=='工位'
      if (needPrivacy) setPoint(null)
      $('pointPrompt').hidden = indoor || !point
      button.hidden = needPrivacy || fields.place.value==='dorm'
      $('privacyRow').hidden = !needPrivacy
      fields.privacyConfirmed.disabled = !needPrivacy
      const showOriginals = direct && fields.kind.value==='建模'
      $('originalFiles').hidden = !showOriginals
      for (const field of $('originalFiles').querySelectorAll('input')) field.disabled = !showOriginals
      const modeling = fields.kind.value === '建模'
      $('modelHint').hidden = scan || Boolean(desk) || !direct || !modeling
      if (!scan && !desk && $('filesLabel')) {
        $('filesLabel').textContent = modeling && direct
          ? 'GLB 模型文件（必填，≤32 MiB，内嵌贴图）'
          : direct ? '成果附件' : '任务参考附件（选填，私密保存不对外开源）'
        $('filesHint').textContent = modeling && direct
          ? '必填 .glb，可选附 .blend；贴图须内嵌；可另选现场参考原片，最多 50 个、合计不超过 256 MiB。'
          : !direct ? '参考附件公开任务描述但文件私密保存，仅本人和审核员可查看。'
            : '最多 50 个，合计不超过 256 MiB。图片与视频默认私有，只对检测到的人脸打码。'
      }
      if (fields.files) {
        fields.files.accept = !direct ? '' : modeling ? '.glb,.blend' : fields.kind.value === '采集' ? 'image/*,video/*' : ''
        fields.files.required = direct && modeling
        fields.files.multiple = true
      }
      if ($('visibility')) {
        $('visibility').textContent = indoor
          ? '室内空间任务与室内模型暂不对外开源，附件仅限本人和审核员查看。'
          : direct
            ? '标题和选点公开，上传的图片/视频及原始附件仅限本人和审核员查看（不对外开源）。'
            : '任务说明公开；图片/视频类参考附件不对外开源，仅本人和审核员可见。'
      }
      $('save').textContent = direct ? (modeling ? '提交并校准' : '提交审核') : '发布任务'
      updateFileSummary()
    }
    function update(value) {
      direct = value
      if ($('direct')) $('direct').classList.toggle('selected', direct)
      if ($('publish')) $('publish').classList.toggle('selected', !direct)
      if ($('browse')) $('browse').classList.remove('selected')
      syncScope()
    }
    fields.kind.value = kind
    if (initialPoint && space?.initialNote) fields.description.value = space.initialNote
    fields.place.value = space ? place(space.buildingId).id : desk ? 'home' : active().id
    syncKind()
    fields.scope.value = initialScope ||
      (indoorPlaces.has(fields.place.value) || (kind==='建模' && space?.kind==='building') ? 'interior' : 'exterior')
    fields.assetKind.onchange = syncScope
    if (space?.reference) fields.reference.value=space.reference
    if (space?.kind==='room') fields.assetKind.value='房间'
    if (desk) {
      fields.title.value = desk.title || '我的定制工位'
      fields.assetKind.value = '工位'
      for (const field of [fields.kind,fields.assetKind,fields.scope,fields.place,fields.files]) {
        field.closest('label').hidden = true
      }
      const transfer = new DataTransfer()
      transfer.items.add(desk.file)
      fields.files.files = transfer.files
    }
    if (!desk && !scan && preFile && fields.files && typeof DataTransfer !== 'undefined') {
      try {
        const transfer = new DataTransfer()
        transfer.items.add(preFile)
        fields.files.files = transfer.files
        if (!fields.title.value && space?.name) {
          fields.title.value = `${space.name} · 补充模型`
        }
      } catch {}
    }
    let checkedFile, metrics
    if (scan) {
      fields.place.value = 'home'
      for (const field of [fields.kind,fields.place,fields.scope]) field.closest('label').hidden = true
      fields.description.maxLength = 7400
      fields.assetKind.replaceChildren(...['其他','家具','设施'].map(k=>new Option(k,k)))
      const status = $('scanStatus'), saveButton = $('save')
      saveButton.disabled = true
      fields.files.onchange = async () => {
        const file = fields.files.files[0]
        checkedFile = null
        saveButton.disabled = true
        status.textContent = file ? '正在检查模型…' : '请选择 GLB 文件'
        if (!file) return
        try {
          const {validateGLB} = await import('../server/model.js')
          const {triangles,draws} = await validateGLB(file)
          if (file !== fields.files.files[0]) return
          checkedFile = file
          metrics = `${triangles} 个三角面 · ${draws} 个绘制组 · ${(file.size/1048576).toFixed(2)} MiB`
          status.textContent = '检查通过 · '+metrics
          saveButton.disabled = false
        } catch (error) {
          if (file === fields.files.files[0]) status.textContent = error.message
        }
      }
    }
    update(sourceEdit || direct)
    if ($('direct')) $('direct').onclick = () => update(true)
    if ($('publish')) $('publish').onclick = () => update(false)
    if ($('browse')) {
      const count = $('hubOpenCount')
      const fillCount = tasks => {
        if (!$('hubOpenCount')) return
        $('hubOpenCount').textContent = String(tasks.filter(t => displayStatus(t) === 'open').length)
      }
      if (taskCache) fillCount(taskCache)
      else request().then(tasks => {
        taskCache = tasks.filter(t => t.place)
        updateBadge(taskCache)
        fillCount(taskCache)
      }).catch(() => {
        if (count) count.textContent = '—'
      })
      $('browse').onclick = () => {
        filter = 'open'
        hallKind = ''
        hallSearch = ''
        openCenter('hall', false)
      }
    }
    fields.place.onchange = () => {
      syncKind()
      setPoint(null)
      syncScope()
    }
    fields.scope.onchange = syncScope
    for (const input of form.querySelectorAll('input[type=file]')) input.addEventListener('change', updateFileSummary)
    fields.kind.onchange = () => {
      syncKind()
      syncScope()
    }
    function setPoint(value) {
      point = value
      $('pointPrompt').hidden = !point || fields.scope.value !== 'exterior'
      $('clearPoint').hidden = !point
      button.hidden = fields.place.value === 'dorm' || !$('assetFields').hidden
      button.lastChild.textContent = point ? `已选点 · ${point.target.map(v => v.toFixed(1)).join(', ')} m` : '地图选点'
    }
    if (initialPoint && !privacyRequired()) setPoint(initialPoint)
    else setPoint(null)
    const pointPrompt = copy => openPrompt(copy,{
      id:space?.id,name:space?.path || space?.name || place(fields.place.value).name,
      point:[point.target[0],point.target[2]],goal:sourceEdit ? '源模型纠错' : fields.kind.value,
      note:[fields.title.value.trim(),fields.description.value.trim()].filter(Boolean).join('\n')
    })
    $('pointCopy').onclick = () => pointPrompt(true)
    $('pointPreview').onclick = () => pointPrompt(false)
    $('clearPoint').onclick = () => setPoint(null)
    button.onclick = () => beginPick(value => { if (value) setPoint(value) })
    form.onsubmit = e => {
      e.preventDefault()
      const fileError = validateFileSelection(form)
      if (fileError) {
        toast(fileError)
        return
      }
      const data = new FormData(form)
      if (scan) {
        if (!checkedFile || checkedFile !== fields.files.files[0]) return
        data.set('description',[
          `Lab 单件扫描 · ${fields.method.value}`, metrics,
          fields.dimensions.value && `尺寸（毫米） ${fields.dimensions.value}`,
          fields.sensor.value && `设备与精度 ${fields.sensor.value}`, fields.description.value
        ].filter(Boolean).join('\n'))
      }
      if (desk) {
        data.set('kind','建模')
        data.set('scope','interior')
        data.set('assetKind','工位')
        data.set('files',desk.file)
      }
      if (sourceEdit) data.set('kind','建模')
      if (point) data.set('point',JSON.stringify(point))
      if (direct) {
        if (!data.get('files')?.size && (!fields.description.value.trim() || fields.kind.value !== '校验')) {
          toast(fields.kind.value === '校验' ? '请填写校验说明或添加附件' : '请添加成果附件')
          return
        }
        if (privacyRequired() && !fields.privacyConfirmed.checked) {
          toast('请先确认室内隐私脱敏检查项')
          return
        }
        data.set('submitted','1')
      }
      save(e.submitter, '',data)
    }
  }
  if ($('tasks')) $('tasks').onclick = () => list()
  if ($('add')) $('add').onclick = async () => {
    beforeOpen?.()
    await identity
    if (account.disabled && !me.login) { toast('请确认本机服务正在运行'); return }
    me.login ? create() : login()
  }
  return {
    async scan() {
      beforeOpen?.()
      await identity
      if (!me.login) await loadIdentity()
      if (!me.login) return login()
      create(true,null,'建模',null,'interior',false,null,true)
    },
    user: async () => { await identity; if (!me.login && account.disabled) await loadIdentity(); return me },
    async submitDesk(space,file,title) {
      await identity
      if (account.disabled && !me.login) await loadIdentity()
      if (!me.login) return login()
      create(true,space,'建模',null,'interior',false,{file,title})
    },
    list: async (force = false) => {
      const rows = await cachedJson('/api/tasks', { force })
      taskCache = rows.filter(t => t.place)
      updateBadge(taskCache)
      return rows
    },
    claims: () => claimsRequest(),
    displayStatus,
    badgeLabel,
    reviewNote,
    open() {
      beforeOpen?.()
      return list()
    },
    detail, improve, calibrate, uploadTemplate, importReceipt,
    createNew: async (direct = false) => {
      await identity
      if (!me.login) return login()
      create(direct)
    },
    async model() {
      beforeOpen?.()
      await identity
      if (!me.login) return login()
      create(true,null,'建模',null,'exterior')
    },
    contribute: async (space,kind,direct,point,scope,sourceEdit,preFile) => {
      await identity
      return me.login ? create(direct,space,kind,point,scope,sourceEdit,null,false,preFile) : login()
    },
  }
}

