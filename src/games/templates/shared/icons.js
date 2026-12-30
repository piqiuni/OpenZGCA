import { createElement } from 'lucide'
import { button } from './ui.js'

export function iconButton(icon, label) {
  const node = button('')
  node.setAttribute('aria-label', label)
  node.title = label
  node.append(createElement(icon, { width: 22, height: 22, 'aria-hidden': 'true' }))
  return node
}
