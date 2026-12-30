# 线索找图

在 `config.json` 配置地标 `ids`、总时限 `seconds`、答错扣秒 `penalty`、线索字典 `hints`。例如 `"hints":{"bridge":"连接两端"}`。缺少线索的地标使用原名称。

`index.js` 独立打乱图片顺序与出题顺序；修改 `prompt()` 可换成其他出题方式。
