import { apiUrl, reviewing } from './api.js'
import { openAccount, setupAccount } from './account.js'

const statuses = {open:'待认领',claimed:'进行中',calibrate:'待校准',review:'待审核',done:'已完成'}
const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const displayStatus = t => t.pendingVersion && t.calibration?.status === 'pending'
  ? 'calibrate' : t.pendingVersion ? 'review' : t.status
const pendingVersion = t => t.versions?.find(v => v.number === t.pendingVersion)
const reviewNote = t => pendingVersion(t)?.reviewNote || t.reviewNote || ''
const badgeLabel = t => t.pendingVersion
  ? (t.calibration?.status === 'pending' || pendingVersion(t)?.calibration?.status === 'pending' ? '新版待校准' : '新版待审')
  : statuses[t.status]

export { statuses, escape, displayStatus, pendingVersion, reviewNote, badgeLabel }

export function setupTasks(deps) {
  const { $, show, toast } = deps
  const me = { login:null, reviewer:false, local:false }
  const account = $('account')
  let connectionFailed = false, identity
  const login = () => {
    if (connectionFailed) return accountRetry()
    if (me.accounts && !reviewing) openAccount(me, toast)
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
    const next = await res.json()
    if (!next) throw new Error('账户服务响应异常')
    for (const key of Object.keys(me)) delete me[key]
    Object.assign(me, next)
    connectionFailed = false
    account.setAttribute('aria-label', me.account ? `账户信息 · ${me.login}` : '账户')
    if (me.accounts && !me.local && !reviewing) return setupAccount(account,me,toast)
    account.querySelector('span').textContent = reviewing ? '网页审核' : me.local ? '离线浏览' : me.login || 'GitHub 登录'
    account.disabled = false
    account.classList.toggle('account-local', Boolean(me.local && !reviewing))
    if (me.local && !reviewing) {
      account.title = '本机离线浏览模式（点击查看说明）'
      account.onclick = () => show('本机离线浏览模式', '<p>当前连接的是本机服务，无需登录即可自由漫游三维校园、体验宿舍漫游与智能家居、定制工位、导出 3D 打印 STL，以及本地预检 GLB。</p><p>提交到公开仓库的共建任务与审核队列，请在联网线上站点登录账户后操作。</p>')
      return
    }
    if (me.guest) {
      account.title = '访客身份'
      account.onclick = () => show('访客身份',`<p>${escape(me.login)}</p><p>身份保存在当前浏览器中，有效期 30 天。清除本站 Cookie 或更换浏览器后，无法继续管理原来的认领和投稿。</p>`)
      return
    }
    account.title = me.login ? '账户信息' : '使用 GitHub 登录'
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
  const session = { me, account, login, loadIdentity, accountRetry, get identity() { return identity } }
  let panels
  const invoke = method => async (...args) => {
    let api
    try {
      panels ??= import('./task-panels.js').then(m => m.setupPanels(deps, session))
      api = await panels
    } catch (error) {
      panels = null
      console.warn(error)
      toast('任务面板加载失败，请刷新后重试')
      return
    }
    await identity
    return api[method](...args)
  }
  const tasks = { displayStatus, badgeLabel, reviewNote,
    user: async () => { await identity; if (!me.login && account.disabled) await loadIdentity(); return me },
  }
  for (const method of ['scan','submitDesk','list','claims','open','detail','improve','calibrate','uploadTemplate','importReceipt','createNew','model','contribute']) {
    tasks[method] = invoke(method)
  }
  if ($('tasks')) $('tasks').onclick = tasks.open
  return tasks
}
