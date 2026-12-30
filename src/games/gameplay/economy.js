export function createLab({ days, funds, goal, actions }) {
  let money = funds
  let day = 1
  let level = 1
  let research = 0
  const ended = () => day > days || research >= goal
  const cost = action => action.cost * (action.upgrade ? level : 1)
  return {
    get day() { return Math.min(day, days) },
    get money() { return money },
    get level() { return level },
    get research() { return research },
    get ended() { return ended() },
    cost,
    apply(action) {
      if (ended() || !actions.includes(action) || cost(action) > money) return false
      money -= cost(action)
      research += action.output * level
      if (action.upgrade) level++
      day++
      return true
    },
  }
}
