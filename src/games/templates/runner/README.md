# 操场跑酷

在 `config.json` 配置关卡长度 `distance`、速度 `speed`、起跳初速度 `jump`、重力加速度 `gravity` 和栏架横坐标 `obstacles`。单位为逻辑像素和秒。玩家从 x=90 起跑，画布宽 720。

`gameplay/motion.js` 的 `createRun` 管理跳跃、碰撞与终点。调整栏架时给落地和下一次起跳留出间距。`index.js` 负责绘制运动员、跑道和背景。
