import { createElement, SlidersHorizontal, X, RotateCcw, Play, Undo2 } from 'lucide'
import { gameStore } from '../core/services.js'

const seconds = ['seconds', '时限（秒）', 10, 600]
const speed = ['speed', '飞行速度（米/秒）', 18, 80]
const radius = ['radius', '判定半径（米）', 5, 18]
const fields = {
  ski: [
    ['mode', '赛事模式', [['速度竞速', 'speed'], ['技巧特技', 'freestyle']]],
    ['board', '雪板装备', [['单板', 'snowboard'], ['双板', 'skis']]],
    ['storm', '暴风雪强度', 0.2, 1.4, 0.1],
    ['speedScale', '速度倍率', 0.7, 1.5, 0.1],
  ],
  survival: [
    ['nights', '守夜总天数', 2, 8],
    ['daySeconds', '白昼搜刮时长（秒）', 18, 90],
    ['nightSeconds', '黑夜尸潮时长（秒）', 18, 90],
    ['difficulty', '难度', [['轻松', 'easy'], ['标准', 'normal'], ['硬核', 'hard']]],
  ],
  drive: [
    ['mode', '驾驶模式', [['环校竞速', 'circuit'], ['漂移挑战', 'drift']]],
    ['laps', '竞速圈数', 1, 5],
    ['timeOfDay', '时段光照', [['白昼', 0], ['黄昏', 1], ['夜晚', 2]]],
    ['topSpeed', '极速上限（km/h）', 90, 220, 5],
  ],
  fpv: [
    ['flightMode', '飞控模式', [['自稳 Angle', 'angle'], ['特技 Acro', 'acro']]],
    ['cameraTilt', '镜头仰角（度）', 0, 45, 2],
    ['speedScale', '推力倍率', 0.6, 1.6, 0.1],
    ['timeOfDay', '时段光照', [['白昼', 0], ['黄昏', 1], ['夜晚', 2]]],
  ],
  'treasure-hunt': [speed, radius, seconds],
  race: [speed, radius, ['ordered', '按顺序通过检查点']],
  'sandbox-3d': [speed, ['beacon', '信标位置', [['中心广场','plaza'], ['篮球场','court'], ['连桥','bridge'], ['茶室','tea']]]],
  quiz: [seconds, ['shuffle', '随机题序'], ['questions.0.question', '题库第一题', 80]],
  memory: [seconds, ['revealMs', '错配停留（毫秒）', 200, 3000, 50]],
  spot: [seconds, ['penalty', '选错扣时（秒）', 1, 10]],
  grid: [['rows', '关卡布局', [['实验室走廊'], ['直线投递', ['#####','# * #','# $ #','# @ #','#####']],
    ['转角投递', ['######','#   *#','#    #','# $  #','# @  #','######']]]]],
  arcade: [['goal', '目标信件数', 1, 50], ['lives', '容错次数', 1, 10], ['speed', '下落速度', 70, 300], ['interval', '出信间隔（秒）', .5, 3, .05]],
  puzzle: [['switches', '初始灯阵', [['对角线'], ['四角', [0,3,12,15]], ['中央方块', [5,6,9,10]]]]],
  runner: [['speed', '跑步速度', 180, 320], ['jump', '起跳力度', 480, 610]],
  story: [['scenes.gate.text', '开场对白', 180], ['scenes.gate.choices.0.0', '第一个选项', 28], ['scenes.gate.choices.1.0', '第二个选项', 28]],
  simulation: [['days', '实验天数', 3, 30], ['funds', '初始经费', 0, 50], ['goal', '成果目标', 1, 60]],
}

// Only bind keys declared by the template editor, never paths from form input.
function binding(config, path) {
  const parts = path.split('.')
  const key = parts.pop()
  const target = parts.reduce((node, part) => node[part], config)
  return { get: () => target[key], set: value => { target[key] = value } }
}

const draftKey = 'templateDraft.v1'
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const schema = id => [['title', '游戏名称', 24], ...fields[id]]

// Keep only field overrides so updates to untouched template content still take effect.
export function readDraft(id, defaults, store = gameStore(id)) {
  const changes = store.get(draftKey)
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return defaults
  const config = structuredClone(defaults)
  for (const [path, , min, max, step = 1] of schema(id)) {
    if (!Object.hasOwn(changes, path)) continue
    const value = changes[path]
    const field = binding(config, path)
    if (Array.isArray(min)) {
      if (!min.some(([, option]) => same(option ?? field.get(), value))) continue
    } else if (max) {
      const n = (value - min) / step
      if (!Number.isFinite(value) || value < min || value > max || Math.abs(n - Math.round(n)) > 1e-7) continue
    } else if (min) {
      if (typeof value !== 'string' || !value.trim() || value.length > min) continue
    } else if (typeof value !== 'boolean') continue
    field.set(value)
  }
  return config
}

export function saveDraft(id, defaults, config, store = gameStore(id)) {
  const changes = {}
  for (const [path] of schema(id)) {
    const value = binding(config, path).get()
    if (!same(value, binding(defaults, path).get())) changes[path] = value
  }
  if (Object.keys(changes).length) return store.set(draftKey, changes)
  return store.remove(draftKey)
}

export function setupTuning(root, id, defaults, initial, onApply) {
  const dialog = document.createElement('dialog')
  dialog.className = 'game-tuning'
  dialog.setAttribute('aria-labelledby', 'tuningHeading')
  dialog.innerHTML = `<form><header><h3 id="tuningHeading">模板参数</h3><button type="button" title="取消" aria-label="取消"></button></header>
    <div class="tuning-fields"></div><footer><button type="button">恢复默认</button><button type="submit">应用并试玩</button></footer></form>`
  const form = dialog.querySelector('form')
  const [cancel, reset, submit] = form.querySelectorAll('button')
  cancel.append(createElement(X))
  reset.prepend(createElement(RotateCcw))
  submit.prepend(createElement(Play))
  const edit = document.createElement('button')
  edit.type = 'button'
  edit.className = 'game-tune secondary'
  edit.setAttribute('aria-haspopup', 'dialog')
  edit.append(createElement(SlidersHorizontal), '调参')
  root.querySelector('#playPause').before(edit)
  root.querySelector('.game-shell').append(dialog)
  let active = initial, resume = false
  edit.classList.toggle('modified', !same(initial, defaults))
  const controls = schema(id).map(([path, name, min, max, step = 1]) => {
    const row = document.createElement('div')
    const undo = document.createElement('button')
    const original = binding(defaults, path).get()
    undo.type = 'button'
    undo.title = `还原${name}`
    undo.setAttribute('aria-label', undo.title)
    undo.append(createElement(Undo2))
    const label = document.createElement('label')
    label.textContent = name
    const choices = Array.isArray(min) ? min.map(([, value]) => value ?? binding(defaults, path).get()) : null
    const input = document.createElement(choices ? 'select' : !max && min > 40 ? 'textarea' : 'input')
    input.name = path
    if (choices) min.forEach(([title], i) => input.add(new Option(title, i)))
    else if (max) Object.assign(input, { type: 'number', required: true, min, max, step })
    else if (min) {
      input.maxLength = min
      input.required = true
      input.oninput = () => input.setCustomValidity(input.value.trim() ? '' : '请填写内容')
    } else input.type = 'checkbox'
    label.append(input)
    row.append(label, undo)
    form.querySelector('.tuning-fields').append(row)
    const read = () => choices ? choices[input.selectedIndex] : max ? input.valueAsNumber
      : input.type === 'checkbox' ? input.checked : input.value.trim()
    const mark = () => { undo.disabled = same(read(), original) }
    input.addEventListener('input', mark)
    const control = {
      show(config) {
        const value = binding(config, path).get()
        input.setCustomValidity('')
        if (choices) input.selectedIndex = choices.findIndex(v => same(v, value))
        else if (input.type === 'checkbox') input.checked = value
        else input.value = value
        mark()
      },
      write(config) {
        binding(config, path).set(structuredClone(read()))
      },
    }
    undo.onclick = () => { control.show(defaults); input.focus() }
    return control
  })
  const pause = root.querySelector('#playPause')
  edit.onclick = () => {
    resume = root.querySelector('.game-root')?.dataset.state === 'running'
    if (resume) pause.click()
    controls.forEach(field => field.show(active))
    dialog.showModal()
  }
  reset.onclick = () => controls.forEach(field => field.show(defaults))
  cancel.onclick = () => dialog.close()
  dialog.onclose = () => { if (resume && dialog.isConnected && !dialog.open) pause.click() }
  form.onsubmit = event => {
    event.preventDefault()
    const next = structuredClone(defaults)
    controls.forEach(field => field.write(next))
    active = next
    resume = false
    dialog.close()
    edit.classList.toggle('modified', !same(next, defaults))
    onApply(next, saveDraft(id, defaults, next))
  }
}
