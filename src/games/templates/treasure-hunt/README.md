# 云端寻宝

在 `config.json` 修改 `spawn` 出生点、`targets` 宝物列表、`speed` 米/秒、`radius` 收集半径和 `seconds` 时限。第一次移动开始倒计时，默认可任意顺序收集，指针始终指向最近的剩余目标。全部收集后按游戏 ID 和飞行参数保存最佳时间。

地标来自 `src/maps/zgca/map.json`，也可用 `{ name: '自定义点', x: 12, z: -50 }`。三维飞行以米为单位，只比较水平距离；不同楼层的重叠地标应分开布置。复制本目录至 `src/games/community/<id>/` 后相对导入仍然有效。SDK 扩展点见 `src/games/campus/README.md`。
