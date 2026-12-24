import { createElement, Eye, EyeOff, LogIn, LogOut, UserRound, UserRoundPlus, X } from 'lucide'
import { apiUrl } from './api.js'
import './account.css'

export function setupAccount(button, me) {
  if (!me.accounts || me.local) return
  const label = document.createElement('span')
  label.textContent = me.account ? me.login : '登录 / 注册'
  button.replaceChildren(createElement(UserRound),label)
  button.title = me.account ? `账户信息 · ${me.login}` : '登录或注册共建账号'
  button.setAttribute('aria-haspopup','dialog')
  button.disabled = false
  button.onclick = () => openAccount(me)
}

export function openAccount(me) {
  if (document.querySelector('.account-dialog')) return
  const dialog = document.createElement('dialog')
  dialog.className = 'surface account-dialog'
  dialog.setAttribute('aria-labelledby','accountTitle')
  dialog.innerHTML = `
    <div class="panelTitle">
      <h2 id="accountTitle">${me.account ? '账户信息' : '共建账号'}</h2>
      <button type="button" title="关闭" aria-label="关闭账户窗口"></button>
    </div>
    <div class="body">
      <form method="post">
        ${me.account ? `
          <div class="account-name"><strong></strong><small>${me.reviewer?'审核员':'贡献者'}</small></div>` : `
          <div class="filters" role="group" aria-label="账号操作">
            <button type="button" value="login">登录</button>
            <button type="button" value="register">注册</button>
          </div>
          <label>用户名<input name="username" required minlength="2" maxlength="24" autocomplete="username"
            autocapitalize="none" spellcheck="false" autofocus></label>
          <label for="accountPassword">密码</label>
          <div class="account-password">
            <input id="accountPassword" name="password" type="password" required minlength="8" maxlength="128">
            <button type="button"></button>
          </div>
          <label hidden>确认密码<input name="confirmation" type="password" required disabled
            autocomplete="new-password" maxlength="128"></label>`}
        <div role="alert"></div>
        <button type="submit" class="${me.account ? 'secondary' : 'primary'}"></button>
      </form>
      ${me.account ? '' : `
        <div class="account-guest">
          <button type="button">继续以访客身份使用</button>
          <small>访客记录保留在当前浏览器，登录后不自动合并。</small>
        </div>`}
    </div>`
  const find = selector => dialog.querySelector(selector)
  const form = find('form')
  const submit = find('button[type=submit]')
  const error = find('[role=alert]')
  const close = find('.panelTitle button')
  close.append(createElement(X))
  close.onclick = () => dialog.close()
  dialog.onclose = () => dialog.remove()
  let action = 'logout'
  if (me.account) {
    find('.account-name strong').textContent = me.login
    submit.append(createElement(LogOut),'退出登录')
  } else {
    const { username, password, confirmation } = form.elements
    const modes = dialog.querySelectorAll('.filters button')
    const toggle = find('.account-password button')
    function reveal(visible) {
      password.type = visible ? 'text' : 'password'
      confirmation.type = password.type
      toggle.title = visible ? '隐藏密码' : '显示密码'
      toggle.setAttribute('aria-label',toggle.title)
      toggle.replaceChildren(createElement(visible ? EyeOff : Eye))
    }
    toggle.onclick = () => reveal(password.type === 'password')
    function changeMode(mode) {
      action = mode
      const register = mode === 'register'
      for (const item of modes) {
        item.classList.toggle('selected',item.value === mode)
        item.setAttribute('aria-pressed',String(item.value === mode))
      }
      username.placeholder = register ? '2–24 位，汉字、字母、数字、_ 或 -' : '输入用户名'
      password.autocomplete = register ? 'new-password' : 'current-password'
      password.placeholder = register ? '8–128 位' : '输入密码'
      confirmation.disabled = confirmation.parentElement.hidden = !register
      password.value = confirmation.value = error.textContent = ''
      reveal(false)
      submit.replaceChildren(createElement(register ? UserRoundPlus : LogIn),register ? '注册并登录' : '登录')
    }
    for (const mode of modes) mode.onclick = () => {
      if (mode.value !== action) changeMode(mode.value)
    }
    find('.account-guest button').onclick = close.onclick
    changeMode('login')
  }
  form.oninput = () => { error.textContent = '' }
  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled) return
    const { username, password, confirmation } = form.elements
    if (!me.account) {
      username.value = username.value.trim()
      if (!username.reportValidity()) return
    }
    if (action === 'register' && password.value !== confirmation.value) {
      error.textContent = '两次输入的密码不一致'
      confirmation.focus()
      return
    }
    const body = me.account ? {} : { username:username.value.trim(), password:password.value }
    error.textContent = ''
    const controls = dialog.querySelectorAll('button, input:enabled')
    for (const control of controls) control.disabled = true
    dialog.oncancel = event => event.preventDefault()
    let reloading = false
    try {
      const response = await fetch(apiUrl(`/api/account/${action}`),{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        redirect:'error',signal:AbortSignal.timeout(20000),
      })
      const result = await response.json().catch(() => null)
      if (response.ok && result?.ok) {
        reloading = true
        location.reload()
        return
      }
      error.textContent = result?.error || '操作失败，请稍后重试'
    } catch {
      error.textContent = '无法确认结果，请刷新页面核对登录状态'
    } finally {
      if (!reloading) {
        dialog.oncancel = null
        for (const control of controls) control.disabled = false
      }
    }
  }
  document.body.append(dialog)
  dialog.showModal()
}
