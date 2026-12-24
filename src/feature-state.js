export const featureKeys = new Set(['studio', 'play', 'lab', 'print-hub'])
export const allChannelKeys = new Set(['world', 'studio', 'play', 'lab', 'print-hub'])

let closeHandler = null

export function setFeatureCloseHandler(handler) {
  closeHandler = handler
}

export function featureKeyFromHash(hash = location.hash) {
  const key = hash.replace(/^#/, '').split('?')[0].split('/')[0]
  return featureKeys.has(key) ? key : ''
}

export function setActiveNav(id) {
  const mapped = id === 'print-hub' ? 'navPrint' : id
  const buttons = document.querySelectorAll('body > header nav button')
  for (const button of buttons) {
    if (button.closest('.nav-menu')) continue
    button.classList.toggle('active', button.id === mapped)
  }
}

export function openFeaturePage(key) {
  const root = document.getElementById('featurePage')
  if (!root || !featureKeys.has(key)) return null
  if (root.hidden) {
    const current = document.querySelector('body > header nav button.active')?.id
    root.dataset.returnTo = current && !allChannelKeys.has(current) && current !== 'navPrint' ? current : 'campus'
  }
  root.hidden = false
  document.querySelector('main').inert = true
  document.body.classList.add('feature-open')
  setActiveNav(key)
  document.dispatchEvent(new Event('openzgca-visibility'))
  return root
}

export function closeFeaturePage({ restore = true } = {}) {
  const root = document.getElementById('featurePage')
  if (!root || root.hidden) return false
  const returnTo = root.dataset.returnTo || 'campus'
  root.dispatchEvent(new Event('featurepage-dispose'))
  root.hidden = true
  root.replaceChildren()
  delete root.dataset.returnTo
  if (!document.querySelector('#deskStudio[open], #localAlignment[open], #examplesDialog[open]')) {
    document.querySelector('main').inert = false
  }
  document.body.classList.remove('feature-open')
  setActiveNav(restore ? returnTo : '')
  if (restore && featureKeyFromHash()) {
    history.replaceState(null, '', location.pathname + location.search)
  }
  closeHandler?.({ restore, returnTo })
  document.dispatchEvent(new Event('openzgca-visibility'))
  return true
}
