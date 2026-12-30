# 校园飞行赛

在 `config.json` 调整 `targets` 顺序设计航线，`ordered: true` 只激活下一检查点，允许重复经过同一地点。默认从 `gate` 起飞并回到原点，首次移动开始计时。修改 `speed`（米/秒）和 `radius`（米）控制难度。

检查点使用 `src/maps/zgca/map.json` 中的地标 ID 或 `{ name: '折返点', x: -48, z: 16 }`。复制本目录至 `src/games/community/<id>/` 后，可通过 `mountCampus` 的第三个参数扩展沿途事件，见 `src/games/campus/README.md`。
