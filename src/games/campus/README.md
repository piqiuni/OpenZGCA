# 低空飞行 SDK

`mountCampus(ctx, options, customize)` 通过 `useCampusForGame` 借用主站校园场景与 WebGL 画布，单独使用跟拍或俯视相机。飞行高度约 31 米，不受地面碰撞影响。地图水平轴为 X 向右、Z 向下，单位米。出生点 `spawn` 和目标 `targets` 使用 `landmarks` 中的 ID 或带 `name, x, z` 的对象。`locate(id)` 返回坐标副本，`distance(a,b)` 返回水平距离。

`customize` 接收运行时上下文以及 `T`（Three.js）、`scene`、`camera`、`body`（飞行器）和 `flight`。可通过 `flight.player` 读取位置、`flight.teleport(place)` 传送、`flight.trigger(place, radius, enter, {once:false})` 注册可重复进入的区域。默认仅触发一次，返回值可取消监听。`flight.next()` 为导航目标，`flight.collected`、`flight.elapsed`、`flight.result` 分别提供完成数、秒数和结局。

不设 `targets` 时不会主动结束；自定义玩法可调用 `ctx.finish(text)`。`scene` 是本局专用的 Three.js Group。退出时只释放该组内的几何、材质和纹理，画布交还主站。不要把主站的共享资源挂进游戏组。自行移除的模型、额外订阅及异步任务请用 `ctx.cleanup` 和 `ctx.signal` 管理。
