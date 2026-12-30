# 地标翻牌

在 `config.json` 修改 `ids`（至少两个不同的公开地标 ID）、时限 `seconds` 和翻错后保留照片的毫秒数 `revealMs`。默认可选 `gate`、`plaza`、`bridge`、`court`、`tea`、`atrium`、`north` 和 `d3`。

`createPairs` 加倍并打乱卡组，返回首翻、未命中、配对三种结果。`index.js` 在照片回扣前锁定新输入。
