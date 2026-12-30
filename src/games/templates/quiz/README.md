# 问答

在 `config.json` 中修改 `title`、总时限 `seconds` 和 `questions`。每题包含 `question`、`options` 和从 0 开始的正确选项下标 `answer`，可用 `picture` 指定公开地标 ID。例：`{"question":"1 + 2 = ?","options":["2","3"],"answer":1}`。

`index.js` 将题库交给 `createQuiz` 随机排序。改 `draw()` 里的反馈和计分展示即可定制界面。
