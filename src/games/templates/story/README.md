# 分支剧情

修改 `config.json` 的起始节点 `start` 和 `scenes`。每个节点提供 `time`、`text` 和地标 `picture`，用 `choices` 指向后续场景，如 `[["去操场","court"]]`。结局节点改用 `ending`，不设选项。

`createDialogue` 先核对所有跳转目标。`index.js` 的 `draw()` 负责呈现当前节点，文字按纯文本显示。
