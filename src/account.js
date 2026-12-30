import { createElement, UserRound } from 'lucide'

export function setupAccount(button, me, toast) {
  if (!me.accounts || me.local) return
  const label = document.createElement('span')
  label.textContent = me.account ? me.login : '登录 / 注册'
  button.replaceChildren(createElement(UserRound),label)
  button.title = me.account ? `账户信息 · ${me.login}` : '登录或注册共建账号'
  button.setAttribute('aria-haspopup','dialog')
  button.disabled = false
  button.onclick = () => openAccount(me, toast)
}

export async function openAccount(me, toast) {
  try {
    const dialog = await import('./account-dialog.js')
    dialog.openAccount(me)
  } catch (error) {
    console.warn(error)
    toast('账户面板加载失败，请刷新后重试')
  }
}
