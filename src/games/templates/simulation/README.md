# 实验室经营

在 `config.json` 修改天数 `days`、初始资金 `funds`、目标 `goal` 和行动 `actions`。`cost` 为负表示收入；行动的 `output` 乘以仪器等级。`upgrade: true` 令费用也随等级增长，行动结束后升一级。

示例通关路线：升级、申请、升级、申请、实验、实验、实验。`createLab` 集中处理预算、天数和结算，供其他回合制经营玩法复用。
