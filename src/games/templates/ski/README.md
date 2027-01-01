# 极寒校园滑雪模板 (`ski`)

基于真实中关村学院 3D 雪景校园与楼侧五层高巨型雪坡，借鉴开源 MIT 项目 [ammosu/rimefall](https://github.com/ammosu/rimefall) 的刻滑物理、持久雪痕、扬雪粒子与 Web Audio 合成雪声。

## 两种模式
- `speed`（速度竞速）：高速穿过楼侧与校园旗门，过门加速减时，挑战最快纪录。
- `freestyle`（技巧特技）：借助五层楼顶与连廊大跳台腾空，在空中旋转（A/D）、空翻（W/S）、抓板（Shift）组合连击拿高分。

## 配置字段
- `mode`: `"speed"` 或 `"freestyle"`
- `board`: `"snowboard"`（单板）或 `"skis"`（双板）
- `storm`: 暴风雪强度（`0.2` – `1.4`）
- `speedScale`: 速度倍率（`0.7` – `1.5`）
