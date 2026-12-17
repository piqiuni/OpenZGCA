import { adjustPreview, previewModel, refreshModels } from './view/explorer.js'
import { apiUrl, reviewing } from './api.js'
import { openPrint, printableTask } from './print.js'
import { readNickname, rememberNickname } from './claims.js'
import { setupAccount } from './account.js'
import { modelEditor } from './sculta-editor.js'

const statuses = {open:'待认领',claimed:'进行中',review:'待审核',done:'已完成'}
const kinds = {采集:'camera',建模:'box',校验:'scan-line'}
const indoorPlaces = new Set(['dorm', 'c2-hall', 'c2-third', 'c2-lounge', 'c2-lift'])
const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const icon = name => `<i data-lucide="${name}"></i>`
const nicknameField = () => `<label>共建昵称<input name="nickname" maxlength="24" autocomplete="nickname" placeholder="选填，公开署名" value="${escape(readNickname())}"></label>`
const upload = `<label>附件<input type="file" name="files" multiple><small>照片、视频或模型 · 最多 50 个，合计小于 256 MiB。图片与视频默认私有，只对检测到的人脸打码，图片去 EXIF、视频去音轨。其他隐私细节在建模时处理。</small></label>`
const notes = `<label>说明<textarea name="description" maxlength="8000" rows="3" placeholder="拍摄角度、模型来源、待核对的细节…"></textarea></label>`
const bases = {'desk-single':'单工位','desk-row3':'三联排工位','c3-dorm-v1':'C3 宿舍'}
const reuse = '<label class="consent"><input type="checkbox" required name="reuseConsent" value="1">我有权分享这份改进，已移除隐私信息，同意审核通过后公开 GLB，供他人下载、修改和复用。</label>'
const modelFiles = `<label>完整模型 · GLB<input required type="file" name="files" accept=".glb"></label>
  <small id="modelHint">最大 32 MiB，贴图内嵌。保留原点、米制比例和可独立调整的部件。</small>`
const versionState = {approved:'已通过',review:'待审核',superseded:'历史版本',returned:'已退回'}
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
  const res = await fetch(apiUrl('/api/tasks' + path), options)
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new Error(data?.error || `任务接口响应异常 (${res.status})`)
  return data
}

export function setupTasks({ $, show, select, places, beginPick, toast, active, openSpace }) {
  const place = id => places.find(p => p.id === id) || places[0]
  const label = t => t.templateBase ? `社区模板 · v${t.modelVersion}` : escape(t.spacePath || (t.asset ? '待定位' : place(t.place).name))
  let filter = '', revision = 0
  let me = { login:null, reviewer:false, local:false }
  const account = $('account')
  const login = () => location.assign('/auth/github')
  async function loadIdentity() {
    const res = await fetch(apiUrl('/api/me'))
    if (!res.ok) throw new Error('账户服务不可用')
    me = await res.json()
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
  const identity = loadIdentity().catch(() => { account.querySelector('span').textContent = '账户不可用' })
  function tab() {
    $('campus').classList.remove('active')
    $('dorm').classList.remove('active')
    $('tasks').classList.add('active')
  }
  async function list() {
    tab()
    const rev = ++revision
    show('共建任务','<p id="fetching">正在读取任务…</p>')
    try {
      await identity
      if (account.disabled && !me.login) await loadIdentity()
      const tasks = (await request()).filter(t => t.place)
      if (rev !== revision || !$('fetching') || $('panel').hidden) return
      const visible = tasks.filter(t => !filter || (t.pendingVersion?'review':t.status) === filter)
      show(`共建任务 <small>${tasks.length}</small>`,
        `<div class="filters">${Object.entries({'':'全部',...statuses}).map(([key,name]) =>
          `<button data-filter="${key}" class="${filter === key ? 'selected' : ''}">${name}</button>`).join('')}</div>` +
        `<label class="secondary receipt">${icon('file-down')}导入 Codex 回执<input type="file" id="receipt" accept=".json" hidden></label>` +
        `<button class="secondary" id="improve">${icon('layers')}提交模板改进</button>` +
        (visible.map((t,i) => `<button class="task" data-row="${i}"><span class="tag ${t.pendingVersion?'review':t.status}">${t.pendingVersion?'新版待审':statuses[t.status]}</span>
          <strong>${escape(t.title)}</strong><small>${icon(kinds[t.kind])}${t.asset ? escape(t.asset.id) : t.kind}${t.sourceEdit ? ' · 源模型修订' : t.scope === 'interior' ? ' · 室内不开源' : ''} · ${label(t)}${t.nickname ? ` · ${escape(t.nickname)}` : ''}${t.files.length ? ` · ${t.files.length} 个附件` : ''}</small></button>`).join('') || '<p>暂无此类任务</p>') +
        `<button id="new" class="primary">${me.login ? icon('plus')+'发布任务' : '使用 GitHub 登录'}</button>`)
      $('new').onclick = me.login ? () => create(false) : login
      $('improve').onclick = ()=>improve()
      $('receipt').onchange = async e => {
        const file = e.target.files[0]
        if (!file) return
        try {
          if (file.size>8192) throw Error('请选择投稿回执')
          const {id,binding,claimId} = JSON.parse(await file.text())
          if (!/^[\da-f-]{36}$/.test(id) || !/^[\da-f]{64}$/.test(binding)) throw Error('回执缺少绑定信息')
          const task = await request(`/${id}/bind`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({binding,claimId})})
          askMedia(task)
          toast(task.claimId ? '模型已关联共建地点' : claimId ? '模型已绑定，未匹配当前身份的认领' : '模型已绑定至当前身份')
        } catch (err) { toast(err.message); e.target.value='' }
      }
      document.querySelectorAll('[data-row]').forEach(b => b.onclick = () => detail(visible[b.dataset.row]))
      document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { filter = b.dataset.filter; list() })
    } catch (e) {
      if (rev !== revision || !$('fetching') || $('panel').hidden) return
      show('共建任务',`<p>${escape(e.message)}</p><button class="secondary" id="retry">重新加载</button>`)
      $('retry').onclick = list
    }
  }
  async function save(button, path, body) {
    button.disabled = true
    try {
      const task = await request(path,{method:'POST', body})
      if (body?.has('nickname')) rememberNickname(body.get('nickname'))
      if (/\/(approve|withdraw|accept-version)$/.test(path)) refreshModels().catch(() => toast('模型列表刷新失败'))
      filter = ''
      if (task.kind==='建模' && task.modelUrl && (!path || /\/(submit|evolve)$/.test(path))) {
        askMedia(task)
        return
      }
      detail(task)
      toast(path.endsWith('/media')?'影像已私密保存':`已保存 · ${statuses[task.status]}`)
    } catch (e) { toast(e.message) }
    finally { button.disabled = false }
  }
  function askMedia(task) {
    show('模型已提交',`<h3>${escape(task.title)}</h3>
      <p>是否补充现场照片或视频？</p><small>仅你和审核员可查看。跳过不影响模型审核，稍后仍可在任务详情中补充。</small>
      <div class="row"><button class="secondary" id="skipMedia">暂时跳过</button>
      <button class="primary" id="addMedia">${icon('camera')}补充影像</button></div>`,()=>detail(task))
    $('skipMedia').onclick=()=>detail(task)
    $('addMedia').onclick=()=>media(task)
  }
  function media(task) {
    show('补充现场影像',`<form id="mediaForm">
      <strong>${escape(task.title)}</strong>
      <label>照片或视频<input type="file" name="files" multiple required accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,.webm"></label>
      <small>最多 50 个，合计小于 256 MiB。仅对检测到的人脸打码，图片去除 EXIF，视频去除音轨。处理失败的附件会标记为待人工复核。</small>
      <label class="consent"><input required type="checkbox" name="mediaConsent" value="1">我有权分享所选影像，仅供本人及审核员查看。</label>
      <button class="primary">${icon('upload')}上传影像</button></form>`,()=>detail(task))
    $('mediaForm').onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(e.target)
      data.set('baseModel',task.versions?.find(v=>v.number===task.pendingVersion)?.url || task.modelUrl)
      save(e.submitter,`/${task.id}/media`,data)
    }
  }
  async function improve(base='desk-single') {
    await identity
    if (!me.login) return login()
    tab()
    show('提交模板改进',`<form id="templateForm">
      <label>基础模板<select name="templateBase">${Object.entries(bases).map(([key,name])=>`<option value="${key}">${name}</option>`).join('')}</select></label>
      <a id="baseDownload" class="secondary" download>${icon('file-down')}下载 Sculta 模板</a>
      <div id="communityTemplates" hidden></div>
      <small>可细化尺寸、材质、结构或活动部件。去掉私人布置。获批后作为社区版本提供下载，保留官方原版。</small>
      ${nicknameField()}<label>改进说明<textarea required name="description" rows="3" maxlength="1000" placeholder="改了哪些部件、尺寸依据、素材来源及授权"></textarea></label>
      ${modelEditor}${modelFiles}${reuse}<button class="primary">${icon('upload')}提交改进</button></form>`,list)
    const form=$('templateForm'), select=form.elements.templateBase
    select.value=base
    const library=$('communityTemplates')
    const editor = setupEditor(form,{files:[],templateBase:base})
    let approved=[]
    const refreshLibrary=()=>{
      $('baseDownload').href=`/templates/${select.value}.zip`
      const matches=approved.filter(t=>t.templateBase===select.value)
      library.hidden=!matches.length
      library.innerHTML=matches.map(t=>`<a class="fileItem" download href="${escape(apiUrl(t.modelUrl))}">
        ${icon('file-down')}社区版 GLB · ${escape(t.nickname || t.id.slice(0,8))} · v${t.modelVersion}</a>`).join('')
    }
    select.onchange=()=>{
      editor.template(select.value)
      refreshLibrary()
    }
    refreshLibrary()
    request().then(rows=>{
      if (!form.isConnected) return
      approved=rows.filter(t=>t.templateBase && t.status==='done' && t.modelUrl)
      refreshLibrary()
    }).catch(()=>{ if (form.isConnected) toast('社区版本列表暂不可用') })
    form.onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(form)
      if (!editor.appendModel(data)) return toast('请等待 Sculta 模型预览通过')
      for (const [k,v] of Object.entries({kind:'建模',place:'home',submitted:'1',title:`${bases[select.value]} · 模板改进`})) data.set(k,v)
      save(e.submitter,'',data)
    }
  }
  function evolve(t) {
    show('提交新版本',`<form id="evolveForm"><strong>${escape(t.title)} · v${t.modelVersion}</strong>
      <small>沿用原任务与位置。${t.status==='done'?'新版审核通过前，保留已通过的版本。':'提交后以新版继续审核。'}</small>
      <label>本次改动<textarea required name="changes" maxlength="1000" rows="3" placeholder="例如：根据新照片校准椅背弧度，保留其他部件"></textarea></label>
      ${modelEditor}${modelFiles}${t.scope==='interior'?privacyBox:''}${t.templateBase?reuse:consent}
      <button class="primary">${icon('upload')}提交新版审核</button></form>`,()=>detail(t))
    if ($('privacyRow')) $('privacyRow').querySelector('input').required=true
    const editor = setupEditor($('evolveForm'),t)
    $('evolveForm').onsubmit=e=>{
      e.preventDefault()
      const data=new FormData(e.target)
      if (editor && !editor.appendModel(data)) return toast('请等待 Sculta 模型预览通过')
      data.set('baseModel',t.modelUrl)
      save(e.submitter,`/${t.id}/evolve`,data)
    }
  }
  function setupEditor(form,task) {
    const editor = form?.querySelector('sculta-editor')
    if (editor) {
      editor.setup(form,task,task.scope==='interior')
      if (task.templateBase && !task.modelUrl) editor.template(task.templateBase)
      editor.enable(true)
    }
    return editor
  }
  function detail(t) {
    tab()
    const model = t.kind === '建模'
    const indoor = t.scope === 'interior' || indoorPlaces.has(t.place)
    const mine = t.mine
    const pending = t.versions?.find(v=>v.number===t.pendingVersion)
    const versions = (t.versions || []).slice().reverse()
    const action = (name,label,primary = false) => `<button type="button" class="${primary ? 'primary' : 'secondary'}" data-action="${name}">${label}</button>`
    const controls = {
      open:me.login ? action('claim','认领任务',true) : '<button id="signIn" class="primary">使用 GitHub 登录</button>',
      claimed:mine ? `<form>${nicknameField()}${notes}${model ? modelEditor+modelFiles : upload}${model && indoor ? privacyBox : ''}${me.local ? '' : consent}<div class="row">${action('release','放弃认领')}<button class="primary">提交审核</button></div></form>` : me.reviewer ? action('release','释放认领') : '',
      review:`${model && !indoor && t.modelUrl && (mine || me.reviewer) ? `<button id="align" class="primary">${icon('box')}${t.transform ? '预览与调整位置' : '放置模型'}</button>` : ''}
        ${me.reviewer ? `<div class="row">${action('return','退回修改')}${model && !indoor && !t.transform ? '' : action('approve',model ? (indoor ? '审核通过（内部归档）' : t.sourceEdit ? '审核并替换源模型' : '审核并加入校园') : '审核通过',true)}</div>` : ''}`,
      done:`<p>${model ? (indoor ? '审核已通过（室内模型暂不对外开源，仅内部归档）' : t.sourceEdit ? '源库室外模型已替换' : '已加入校园') : '审核已通过'}</p>${me.reviewer ? action('withdraw',model && !indoor ? t.sourceEdit ? '恢复原源模型' : '从校园撤下' : '撤回审核') : ''}`,
    }
    if (t.templateBase) {
      controls.review=me.reviewer?`<div class="row">${action('return','退回修改')}${action('approve','公开社区模板',true)}</div>`:''
      controls.done=me.reviewer?action('withdraw','撤下社区模板'):''
      controls.claimed=mine?`<form>${notes}${modelEditor}${modelFiles}${reuse}<button class="primary">重新提交</button></form>`:''
    }
    if (pending) controls.done=`<p>v${pending.number} 待审核，当前仍使用 v${t.modelVersion}。</p>`+
      (me.reviewer?`<div class="row">${action('return-version','退回新版')}${action('accept-version','通过新版',true)}</div>`:'')
    show('任务详情', `<span class="tag ${t.status}">${statuses[t.status]}</span>${t.sourceEdit ? '<small>源模型修订 · 审核后替换区域底模</small>' : ''}
      <h3>${escape(t.title)}</h3><small>${t.kind}${indoor ? ' · 室内（暂不对外开源）' : ''} · ${escape(t.nickname || t.owner || '待认领')}</small>
      ${t.claimName ? `<p>共建地点 · ${escape(t.claimName)}</p>` : ''}
      ${t.spaceId ? `<button id="taskSpace" class="secondary">${icon('layers')}${label(t)}${icon('chevron-right')}</button>` : ''}
      ${t.asset ? `<strong>${escape(t.asset.kind)} ID · ${escape(t.asset.id)}</strong>
        <p>${escape(t.asset.state)}${t.asset.ambiguous && !t.asset.point?' · 编号有多个候选位置，待核对':''}${t.asset.note?'\n'+escape(t.asset.note):''}</p>
        ${t.suggestion ? `<p>建议匹配 · ${escape(t.suggestion.name)}</p>`:''}
        ${(mine || me.reviewer) && !pending ? `<button id="adjustAsset" class="secondary">${icon('map-pin')}调整模型位置</button>`:''}`:''}
      <button id="locate" ${t.templateBase || t.asset || (t.spaceId && !t.point) ? 'hidden' : ''}>${icon('map-pin')}${place(t.place).name}${t.point ? ' · 已选点' : ''}${icon('chevron-right')}</button>
      ${t.templateBase?`<p>基础模板 · ${bases[t.templateBase]} · 社区改进版 v${t.modelVersion}</p>`:''}
      ${mine && model && t.modelUrl?`<div class="row">${!pending && ['review','done'].includes(t.status)?`<button class="secondary" id="evolve">${icon('layers')}提交新版本</button>`:''}
        <button id="addMedia" class="secondary">${icon('camera')}补充影像</button></div>`:''}
      ${versions.length?`<h4>模型版本</h4>${versions.map(v=>`<div class="fileItem"><a download href="${escape(apiUrl(v.url))}">${icon('file-down')}v${v.number} · ${versionState[v.status]}</a>
        <small class="fileMeta">${escape(v.changes || '模型投稿')}</small></div>`).join('')}`:''}
      <p>${escape(t.description)}</p>${t.submission ? `<h4>提交说明</h4><p>${escape(t.submission)}</p>` : ''}
      ${t.files.filter(f=>!versions.some(v=>v.url===f.url)).map(f => `<div class="fileItem"><a download href="${escape(apiUrl(f.url))}">${icon('file-down')}${f.modelVersion?`v${f.modelVersion} · `:''}${escape(f.name)}</a>${fileBadge(f)}</div>`).join('')}
      ${t.files.filter(f=>f.sculta && f.modelVersion).map(f=>`<a class="fileItem" download href="${escape(apiUrl(f.url))}?export=usd">${icon('file-down')}v${f.modelVersion} · USD 仿真包</a>`).join('')}
      ${printableTask(t) ? `<button id="printTask" class="secondary">${icon('printer')}3D Print It</button>` : ''}
      ${controls[t.status]}`,list)
    if ($('addMedia')) $('addMedia').onclick=()=>media(t)
    if ($('evolve')) $('evolve').onclick=()=>evolve(t)
    if ($('printTask')) $('printTask').onclick = () => openPrint(t)
    if ($('signIn')) $('signIn').onclick = login
    if ($('taskSpace')) $('taskSpace').onclick = () => openSpace(t.spaceId)
    if ($('adjustAsset')) $('adjustAsset').onclick = () => openSpace(t.spaceId || 'zone-c',t)
    if ($('align')) $('align').onclick = () => align(t)
    $('locate').onclick = () => {
      if (t.point) { $('pins').hidden = false; $('labels').setAttribute('aria-pressed','true') }
      select(place(t.place), t.point)
    }
    $('panel').querySelectorAll('[data-action]').forEach(b => b.onclick = () => {
      const data=new FormData()
      if (t.modelUrl) data.set('baseModel',t.modelUrl)
      if (pending) data.set('candidate',pending.url)
      save(b,`/${t.id}/${b.dataset.action}`,data)
    })
    const form = $('panel').querySelector('form')
    const editor = setupEditor(form,t)
    if (form) form.onsubmit = e => {
      e.preventDefault()
      if (model && indoor && !form.elements.privacyConfirmed?.checked) {
        toast('请先确认室内隐私脱敏检查项')
        return
      }
      const data = new FormData(form)
      if (editor && !editor.appendModel(data)) return toast('请等待 Sculta 模型预览通过')
      save(e.submitter, `/${t.id}/submit`,data)
    }
  }
  function align(t) {
    const transform = {...(t.transform || {yaw:0,scale:1,lift:0})}
    let point = t.point
    select(place(t.place),point)
    tab()
    show('放置模型', `<form id="alignment">
      <div class="row"><button id="anchor" type="button" class="secondary">${icon('crosshair')}重新选点</button>
      <button id="focus" type="button">${icon('locate-fixed')}聚焦模型</button></div>
      <div class="numbers">${[['yaw','朝向 (°)',-180,180,1],['scale','缩放',.01,100,.01],['lift','抬高 (m)',-30,30,.01]].map(([key,title,min,max,step]) =>
        `<label>${title}<input type="number" name="${key}" value="${transform[key]}" min="${min}" max="${max}" step="${step}" required></label>`).join('')}</div>
      <small id="modelStatus" role="status">正在载入模型…</small><button class="primary" disabled>保存位置</button></form>`, () => detail(t))
    document.body.classList.add('aligning')
    const form = $('alignment'), status = $('modelStatus'), saveButton = form.querySelector('.primary')
    const pick = () => beginPick(value => {
      if (!value) return
      const first = !point
      point = value
      if (first) load()
      else adjustPreview(point, transform, true)
    })
    async function load() {
      try {
        await previewModel(t.modelUrl, point, transform)
        if (!form.isConnected) return
        status.textContent = t.files.find(f => f.url === t.modelUrl)?.name || '模型已载入'
        saveButton.disabled = false
      } catch (e) { status.textContent = `载入失败：${e.message}` }
    }
    $('anchor').onclick = pick
    $('focus').onclick = () => { if (point) adjustPreview(point,transform,true) }
    form.oninput = () => {
      if (!form.checkValidity()) return
      for (const key of ['yaw','scale','lift']) transform[key] = form.elements[key].valueAsNumber
      if (point) adjustPreview(point,transform)
    }
    form.onsubmit = e => {
      e.preventDefault()
      const data = new FormData()
      data.set('point',JSON.stringify(point))
      data.set('transform',JSON.stringify(transform))
      save(saveButton, `/${t.id}/place`, data)
    }
    if (point) load()
    else { status.textContent = '请先选择模型原点'; pick() }
  }
  function create(direct = true, space, kind = '采集', initialPoint = null, initialScope = null, sourceEdit = false, desk = null, scan = false) {
    tab()
    show(scan ? 'Lab · 单件精细扫描' : desk ? '提交定制工位' : sourceEdit ? '模型纠错' : '参与共建', `<form id="create">
      ${sourceEdit || desk || scan ? '' : '<div class="filters"><button type="button" id="direct">提交成果</button><button type="button" id="publish">发布任务</button></div>'}
      ${scan ? `<label>资产名称<input name="title" required maxlength="180" placeholder="例如：可调节阅读灯"></label>
        <label>单件模型 · GLB<input type="file" name="files" required accept=".glb">
        <small>静态网格 · 32 MiB 以内 · 最多 50 万三角面 · 内嵌 PNG / JPEG 贴图</small></label>
        <output id="scanStatus">模型仅在本机检查，提交后进入私有审核。</output>
        <label>采集方式<select name="method"><option>摄影测量</option><option>激光扫描</option><option>结构光扫描</option><option>手工精建</option><option>混合重建</option></select></label>
        <label>实测长 × 宽 × 高（毫米）<input name="dimensions" maxlength="80" placeholder="例如 420 × 180 × 360"></label>
        <label>设备与扫描精度<input name="sensor" maxlength="150" placeholder="设备型号、点间距或误差范围"></label>` : ''}
      ${desk ? `<strong>${icon('box')} ${escape(desk.file.name)} · ${(desk.file.size/1024**2).toFixed(2)} MiB</strong>` : ''}
      ${scan || desk ? '' : modelEditor}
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
      ${scan ? '' : '<label>标题<input name="title" required maxlength="180" placeholder="例如：补充学院入口东侧照片"></label>'}
      ${notes}${scan ? '' : upload}<small id="modelHint" hidden>提交一个贴图内嵌的 GLB，最大 32 MiB。${sourceEdit ? '审核通过后替换当前区域的源库室外模型。' : '室外模型提交后可在校园中调整位置；室内模型仅内部归档、暂不对外开源。'}</small>
      ${privacyBox}
      ${me.local ? '' : consent + '<small id="visibility"></small>'}
      <button class="primary" id="save"></button></form>`,space ? () => openSpace(space.id) : list)
    const form = $('create'), fields = form.elements
    const editor = form.querySelector('sculta-editor')
    let point = initialPoint
    const button = $('pickPoint')
    function syncScope() {
      const locked = Boolean(scan || desk || space?.indoor || indoorPlaces.has(fields.place.value))
      fields.scope.querySelector('[value=exterior]').disabled = locked
      if (locked) fields.scope.value = 'interior'
      const indoor = fields.scope.value === 'interior'
      const needPrivacy = direct && indoor && fields.kind.value === '建模'
      $('assetFields').hidden = !needPrivacy
      $('deskRef').hidden = fields.reference.disabled = fields.assetKind.value!=='工位'
      if (needPrivacy) setPoint(null)
      button.hidden = needPrivacy || fields.place.value==='dorm'
      $('privacyRow').hidden = !needPrivacy
      $('modelHint').hidden = scan || Boolean(desk) || !direct || fields.kind.value !== '建模'
      editor?.enable(direct && fields.kind.value==='建模')
      fields.files.accept = !direct ? '' : fields.kind.value === '建模' ? '.glb' : fields.kind.value === '采集' ? 'image/*,video/*' : ''
      if ($('visibility')) {
        $('visibility').textContent = indoor
          ? '室内空间任务与室内模型暂不对外开源，附件仅限本人和审核员查看。'
          : direct
            ? '标题和选点公开，上传的图片/视频及原始附件仅限本人和审核员查看（不对外开源）。'
            : '任务说明公开；图片/视频类参考附件不对外开源，仅本人和审核员可见。'
      }
    }
    function update(value) {
      direct = value
      if ($('direct')) $('direct').classList.toggle('selected', direct)
      if ($('publish')) $('publish').classList.toggle('selected', !direct)
      $('save').textContent = direct ? '提交审核' : '发布任务'
      syncScope()
    }
    fields.kind.value = kind
    fields.place.value = space ? place(space.buildingId).id : desk ? 'home' : active().id
    fields.scope.value = initialScope ||
      (indoorPlaces.has(fields.place.value) || (kind==='建模' && space?.kind==='building') ? 'interior' : 'exterior')
    editor?.setup(form,null,fields.scope.value==='interior')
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
    fields.kind.onchange = () => {
      const model = fields.kind.value === '建模'
      fields.place.querySelector('[value=dorm]').disabled = model
      if (model && fields.place.value === 'dorm') { fields.place.value = 'home'; setPoint(null) }
      syncScope()
    }
    fields.scope.onchange = syncScope
    function setPoint(value) {
      point = value
      $('clearPoint').hidden = !point
      button.hidden = fields.place.value === 'dorm' || !$('assetFields').hidden
      button.lastChild.textContent = point ? `已选点 · ${point.target.map(v => v.toFixed(1)).join(', ')} m` : '地图选点'
    }
    setPoint(initialPoint)
    $('clearPoint').onclick = () => setPoint(null)
    fields.place.onchange = () => { setPoint(null); syncScope() }
    button.onclick = () => beginPick(value => { if (value) setPoint(value) })
    form.onsubmit = e => {
      e.preventDefault()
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
        if (editor && !editor.appendModel(data)) return toast('请等待 Sculta 模型预览通过')
        if (!data.get('files')?.size && (!fields.description.value.trim() || fields.kind.value !== '校验')) {
          toast(fields.kind.value === '校验' ? '请填写校验说明或添加附件' : '请添加成果附件')
          return
        }
        if (fields.scope.value === 'interior' && fields.kind.value === '建模' && !fields.privacyConfirmed.checked) {
          toast('请先确认室内隐私脱敏检查项')
          return
        }
        data.set('submitted','1')
      }
      save(e.submitter, '',data)
    }
  }
  $('tasks').onclick = () => list()
  $('add').onclick = async () => {
    await identity
    if (account.disabled && !me.login) { toast('请确认本机服务正在运行'); return }
    me.login ? create() : login()
  }
  return {
    async scan() {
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
    list: () => request(), detail, improve,
    async model() {
      await identity
      if (!me.login) return login()
      create(true,null,'建模',null,'exterior')
    },
    contribute: (space,kind,direct,point,scope,sourceEdit) =>
      me.login ? create(direct,space,kind,point,scope,sourceEdit) : login(),
  }
}

