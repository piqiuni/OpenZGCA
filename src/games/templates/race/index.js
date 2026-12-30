import { mountCampus } from '../../campus/index.js'
import { defineTemplate } from '../../templates/shared/define.js'
import config from './config.json' with { type: 'json' }
export { config }

export default defineTemplate(config, {
  category: '三维竞速',
  tagline: '从学院入口起飞，穿过校园检查点，刷新个人最快纪录。',
  controls: config => `方向键 / WASD / 拖动摇杆，${config.ordered ? '按序飞入橙色光圈' : '自由选择检查点'}`,
  setup: mountCampus,
})
