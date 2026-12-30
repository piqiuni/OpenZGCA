export function createDialogue({ start, scenes }) {
  let id = start
  if (!Object.hasOwn(scenes, start)) throw new Error('缺少起始场景')
  for (const node of Object.values(scenes)) {
    if (!node.ending && !node.choices?.length) throw new Error('场景必须包含选项或结局')
    for (const [, target] of node.choices || []) {
      if (!Object.hasOwn(scenes, target)) throw new Error(`场景不存在：${target}`)
    }
  }
  return {
    get current() { return scenes[id] },
    choose(index) {
      const next = scenes[id].choices?.[index]
      if (!next || scenes[id].ending) return false
      id = next[1]
      return true
    },
  }
}
