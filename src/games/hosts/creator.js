import { createElement, Blocks, PencilLine, SlidersHorizontal, GitPullRequest, Copy, Check, ArrowUpRight, SquareTerminal, Sparkles } from 'lucide'
import { templates } from '../catalog.js'
import { briefs, buildPrompt, improvements } from './prompts.js'
import './creator.css'

// Transfer the actual preview once, without putting user-entered content in a URL.
let incoming

export function bindCopy(button, label, getText, status, fallback) {
  let timer, revision = 0
  function reset() {
    revision++
    clearTimeout(timer)
    button.replaceChildren(createElement(Copy), label)
    status.textContent = ''
  }
  reset()
  button.onclick = async () => {
    reset()
    const ticket = revision
    const text = getText()
    try {
      await navigator.clipboard.writeText(text)
      if (ticket !== revision) return
      button.replaceChildren(createElement(Check), '已复制')
      status.textContent = '已复制，可粘贴到 Codex。'
      timer = setTimeout(reset, 2500)
    } catch {
      if (ticket !== revision) return
      const area = fallback(text)
      area.focus()
      area.select()
      status.textContent = '浏览器未允许自动复制，已选中提示词，请手动复制。'
    }
  }
  return reset
}

export function templateActions(panel, id) {
  const copy = panel.querySelector('[data-prompt-copy]')
  const edit = panel.querySelector('[data-prompt-edit]')
  const fallback = panel.querySelector('[data-prompt-fallback]')
  let config
  const reset = bindCopy(copy, '复制 Codex 提示词', () => buildPrompt({ mode: 'template', id, config }),
    panel.querySelector('[data-prompt-status]'), text => {
      fallback.hidden = false
      fallback.value = text
      return fallback
    })
  edit.prepend(createElement(PencilLine))
  edit.onclick = () => {
    incoming = { id, config }
    location.hash = 'play/pr'
  }
  return current => {
    config = current
    edit.disabled = copy.disabled = false
    fallback.hidden = true
    reset()
  }
}

const modes = [ ['template', '模板创作', Blocks], ['custom', '自由创作', PencilLine],
  ['improve', '迭代优化', SlidersHorizontal], ['pr', '准备 PR', GitPullRequest] ]

export function setupCreator(panel) {
  const source = incoming
  incoming = undefined
  panel.innerHTML = `<div class="creator-modes" role="group" aria-label="创作任务"></div>
    <div class="creator-layout">
      <form class="creator-brief" autocomplete="off">
        <label>游戏模板<select name="id"></select></label>
        <div class="creator-sample"><strong></strong><a>试玩模板</a><p></p></div>
        <label class="creator-config"><input name="carry" type="checkbox" checked>带入当前试玩配置</label>
        <label>优化方向<select name="focus"></select></label>
        <label><span>游戏名称</span><input name="title" maxlength="60"></label>
        <label>游戏场景<select name="scene"><option value="">由 Codex 推荐</option><option>三维校园</option><option>二维画面</option><option>自定义场景</option></select></label>
        <label><span>创意与玩法</span><textarea name="idea" rows="3" maxlength="1200"></textarea></label>
        <label>视觉风格<input name="style" maxlength="150" placeholder="例如：明亮写实、手绘校园"></label>
        <label>游戏目标<input name="goal" maxlength="200" placeholder="例如：两分钟内收集所有晶石"></label>
      </form>
      <div class="creator-result">
        <div class="creator-tools"><h3>Codex 提示词</h3><button type="button" data-prompt-copy></button></div>
        <textarea aria-label="Codex 提示词" spellcheck="false" readonly></textarea>
        <div class="creator-meta"><span>grill-me · 分组提问</span><output></output></div>
      </div>
    </div>
    <details class="creator-advanced"><summary>高级开发选项</summary>
      <p>社区游戏使用 JS 模块；独立 HTML 由沙盒加载。<a href="#play/docs">开发文档</a></p>
      <code></code><code>npm run dev</code><code>npm run check</code>
    </details>`
  const form = panel.querySelector('form')
  const input = key => form.elements.namedItem(key)
  const sample = panel.querySelector('.creator-sample')
  const demo = sample.querySelector('a')
  demo.append(createElement(ArrowUpRight))
  const preview = panel.querySelector('.creator-result textarea')
  panel.querySelector('h3').prepend(createElement(Sparkles))
  panel.querySelector('summary').prepend(createElement(SquareTerminal))
  const reset = bindCopy(panel.querySelector('[data-prompt-copy]'), '复制提示词', () => preview.value, panel.querySelector('output'), () => preview)
  for (const id of Object.keys(briefs)) input('id').add(new Option(templates[id], id))
  if (source) input('id').value = source.id
  for (const [key, [label]] of Object.entries(improvements)) input('focus').add(new Option(label, key))
  const drafts = new Map()
  let mode = 'template', key
  function render() {
    const id = input('id').value
    const template = mode === 'template', creating = template || mode === 'custom'
    const carry = template && id === source?.id
    const config = carry && input('carry').checked ? source.config : undefined
    const next = template ? id : mode
    if (next !== key) {
      const fields = ['title','idea','style','goal']
      if (key) drafts.set(key, fields.map(name => input(name).value))
      fields.forEach((name, i) => { input(name).value = drafts.get(next)?.[i] || '' })
      key = next
    }
    for (const button of panel.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode))
    for (const [name, visible] of Object.entries({ id: template, carry, focus: mode === 'improve', scene: mode === 'custom', style: creating, goal: creating })) {
      input(name).parentElement.hidden = !visible
    }
    sample.hidden = !template
    sample.querySelector('strong').textContent = config?.title || briefs[id][0]
    sample.querySelector('p').textContent = briefs[id][1]
    demo.href = `#play/${id}`
    input('title').previousElementSibling.textContent = creating ? '游戏名称' : '目标游戏'
    input('title').placeholder = template ? config?.title || briefs[id][0] : creating ? '暂未命名' : '游戏名称、ID 或目录'
    input('idea').previousElementSibling.textContent = creating ? '创意与玩法' : mode === 'pr' ? '本次改动' : '优化需求'
    input('idea').placeholder = creating ? '例如：每到一个地标，解锁一封来自未来的信' : mode === 'pr' ? '改动范围、素材来源、已知限制' : '想改善的体验、设备和限制'
    preview.value = buildPrompt({ ...Object.fromEntries(new FormData(form)), mode, config })
    preview.scrollTop = 0
    panel.querySelector('code').textContent = `npm run create:game -- --template ${id} --name my-game`
    panel.querySelector('code').hidden = !template
    reset()
  }
  for (const [value, label, icon] of modes) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.mode = value
    button.append(createElement(icon), label)
    button.onclick = () => { mode = value; render() }
    panel.querySelector('.creator-modes').append(button)
  }
  form.oninput = render
  form.onsubmit = event => event.preventDefault()
  render()
}
