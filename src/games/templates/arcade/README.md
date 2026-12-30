# 接取街机

在 `config.json` 设置目标数量 `goal`、漏接容错 `lives`、下落速度 `speed`（像素/秒）、生成间隔 `interval`（秒）。坐标使用 720 × 360 逻辑像素。

`index.js` 的 `update` 推进物体并执行矩形碰撞检测；`render` 只负责绘图。`shared/canvas.js` 处理帧调度、触屏坐标和键盘动作。
