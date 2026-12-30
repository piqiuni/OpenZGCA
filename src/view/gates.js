import * as T from 'three'

// Lazy runtime driver for community `interactionSchema` objects (barrier booms, doors, sliders).
// Loaded by explorer.js only when an approved task declares movable nodes. It never edits GLB files:
// each declared node is re-parented under a pivot wrapper and animated with a critically damped spring.
const DEG = Math.PI / 180
const REACH = 9
const LABELS = [[/boom|barrier|gate|bollard/i, '道闸', '抬起', '落下'], [/door|window|flap/i, '门窗', '打开', '关闭']]
const kindOf = name => LABELS.find(([re]) => re.test(name)) || [0, '装置', '打开', '关闭']

export function createGates(redraw) {
  const gates = []
  const ray = new T.Raycaster(), ndc = new T.Vector2(), box = new T.Box3()
  let raf = 0, last = 0, hooked = null, attached = false
  const live = g => g.model.parent && g.model.visible
  const apply = g => {
    if (g.slider) g.wrap.position.copy(g.base).addScaledVector(g.axis, g.cur)
    else g.wrap.quaternion.setFromAxisAngle(g.axis, g.cur * DEG)
    g.wrap.updateMatrixWorld(true)
  }
  function step(now) {
    raf = 0
    const dt = Math.min(.05, (now - last) / 1000 || .016)
    last = now
    let busy = false
    for (const g of gates) {
      if (g.cur === g.target && !g.vel) continue
      // Critically damped spring (Unity-style SmoothDamp).
      const w = 2 / .3, x = w * dt, e = 1 / (1 + x + .48 * x * x + .235 * x ** 3)
      const change = g.cur - g.target, temp = (g.vel + w * change) * dt
      g.vel = (g.vel - w * temp) * e
      g.cur = g.target + (change + temp) * e
      if (Math.abs(g.target - g.cur) <= (g.slider ? .0005 : .05) && Math.abs(g.vel) < (g.slider ? .01 : .5)) g.cur = g.target, g.vel = 0
      else busy = true
      apply(g)
    }
    redraw(true)
    if (busy) raf = requestAnimationFrame(step)
  }
  function toggle(g, open = !g.open) {
    g.open = open
    g.target = open ? g.openValue : g.closedValue
    if (!raf) {
      last = performance.now()
      raf = requestAnimationFrame(step)
    }
  }
  function unmount(model) {
    for (let i = gates.length - 1; i >= 0; i--) {
      const g = gates[i]
      if (g.model !== model) continue
      g.wrap.quaternion.identity()
      g.node.position.add(g.base)
      g.parent.add(g.node)
      g.wrap.removeFromParent()
      gates.splice(i, 1)
    }
    delete model.userData.gateSig
  }
  function mount(model, task) {
    const list = task.interactionSchema?.objects || []
    const sig = list.length ? JSON.stringify(list) : ''
    if ((model.userData.gateSig || '') === sig) return
    unmount(model)
    for (let i = gates.length - 1; i >= 0; i--) if (!gates[i].model.parent) gates.splice(i, 1)
    if (!sig) return
    model.userData.gateSig = sig
    model.updateMatrixWorld(true)
    const root = model.children[0] || model
    for (const spec of list) {
      const slider = spec.jointType === 'slider'
      if (!slider && spec.jointType !== 'hinge' && spec.jointType !== 'revolving') continue
      const node = model.getObjectByName(spec.nodeName) || model.getObjectByName(T.PropertyBinding.sanitizeNodeName(spec.nodeName))
      const [lo, hi] = spec.limits || [0, 90]
      if (!node?.parent || node === root || lo === hi) continue
      const parent = node.parent, pivot = new T.Vector3(...spec.pivot)
      const base = pivot.lengthSq() ? parent.worldToLocal(root.localToWorld(pivot)) : node.position.clone()
      const wrap = new T.Group()
      wrap.name = `gate:${spec.nodeName}`
      wrap.position.copy(base)
      parent.add(wrap)
      node.position.sub(base)
      wrap.add(node)
      const axis = new T.Vector3(...spec.axis)
      if (!axis.lengthSq()) axis.set(0, 0, 1)
      const closedValue = T.MathUtils.clamp(spec.defaultState || 0, lo, hi)
      const [, name, up, down] = kindOf(`${spec.nodeName} ${spec.kind || ''}`)
      const g = {model, taskId: task.id, nodeName: spec.nodeName, jointType: spec.jointType, node, wrap, parent, base,
        axis: axis.normalize(), slider, closedValue, openValue: Math.abs(lo - closedValue) >= Math.abs(hi - closedValue) ? lo : hi,
        cur: closedValue, target: closedValue, vel: 0, open: false, name, up, down}
      gates.push(g)
      apply(g)
    }
  }
  function nearest(x, z) {
    let best = null, bestD = REACH
    for (const g of gates) {
      if (!live(g)) continue
      box.setFromObject(g.node)
      if (box.isEmpty()) continue
      const d = Math.hypot(Math.max(box.min.x - x, 0, x - box.max.x), Math.max(box.min.z - z, 0, z - box.max.z))
      if (d <= bestD) best = g, bestD = d
    }
    return best
  }
  function pick(canvas, camera, event) {
    const rect = canvas.getBoundingClientRect(), pool = gates.filter(live)
    if (!pool.length) return null
    ray.setFromCamera(ndc.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2), camera)
    const hit = ray.intersectObjects(pool.map(g => g.node), true)[0]
    for (let o = hit?.object; o; o = o.parent) {
      const g = pool.find(g => g.node === o)
      if (g) return g
    }
    return null
  }
  return {
    mount,
    unmount,
    states: () => gates.filter(live).map(g => ({taskId: g.taskId, nodeName: g.nodeName, jointType: g.jointType, open: g.open,
      value: Math.round(g.cur * 100) / 100, target: g.target, moving: g.cur !== g.target})),
    // Chain the walk action: standing within ~9 m of a barrier offers "按 E 抬起/落下道闸".
    hook(terrain) {
      if (hooked === terrain) return
      hooked = terrain
      const previous = terrain.action
      terrain.action = pose => {
        const g = pose?.mode === 'walk' && nearest(pose.x, pose.z)
        return g ? {label: `按 E ${g.open ? g.down : g.up}${g.name}`, run: () => toggle(g)} : previous?.call(terrain, pose)
      }
    },
    // Orbit explorer: hover shows a pointer cursor, a click (not a drag) toggles the gate.
    attach(canvas, camera, enabled) {
      if (attached) return
      attached = true
      let hover = false, down = null, stamp = 0
      canvas.addEventListener('pointermove', event => {
        if (event.buttons || event.timeStamp - stamp < 60) return
        stamp = event.timeStamp
        const next = enabled() && !!pick(canvas, camera, event)
        if (next !== hover) canvas.style.cursor = (hover = next) ? 'pointer' : ''
      })
      canvas.addEventListener('pointerleave', () => { if (hover) canvas.style.cursor = '', hover = false })
      canvas.addEventListener('pointerdown', event => { down = event.button === 0 && enabled() ? [event.clientX, event.clientY] : null })
      canvas.addEventListener('pointerup', event => {
        const start = down
        down = null
        if (!start || Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5) return
        const g = pick(canvas, camera, event)
        if (g) toggle(g)
      })
    },
  }
}
