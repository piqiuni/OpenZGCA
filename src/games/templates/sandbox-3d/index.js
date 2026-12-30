import { locate, mountCampus } from '../../campus/index.js'
import { defineTemplate } from '../../templates/shared/define.js'
import config from './config.json' with { type: 'json' }
export { config }

export default defineTemplate(config, {
  category: '三维沙盒',
  tagline: '从学院入口出发，穿梭于楼群与连廊之间，寻找校园信标。',
  controls: '方向键 / WASD / 拖动摇杆，定位按钮返回入口',
  setup: (ctx, settings) => mountCampus(ctx, settings, ({ T, scene, frame, flight, toast }) => {
    const point = locate(settings.beacon)
    const marker = new T.Mesh(new T.OctahedronGeometry(4), new T.MeshStandardMaterial({ color: 0xf99e17 }))
    marker.position.set(point.x, 33, point.z)
    scene.add(marker)
    frame(dt => { marker.rotation.y += dt })
    flight.trigger(point, 12, () => {
      marker.material.color.setHex(0x15ac70)
      toast(`已抵达${point.name}`)
    })
  }),
})
