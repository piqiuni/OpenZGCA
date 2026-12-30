import { mountCampus } from '../../campus/index.js'
import { defineTemplate } from '../../templates/shared/define.js'
import config from './config.json' with { type: 'json' }
export { config }

export default defineTemplate(config, {
  category: '三维探索',
  tagline: '在校园上空搜集晶石，自由规划五处地标的飞行路线。',
  controls: '方向键 / WASD / 拖动摇杆，进入光圈收集晶石',
  setup: mountCampus,
})
