# OpenZGCA · C3 宿舍模板 v1

`template.blend` 是从 C3 参考户型重建的通用可编辑副本，供 OpenZGCA 建模共建使用。保留结构、门窗、床、衣柜和厨卫等通用部件，未附带私人工程、原始贴图或房号。房间外框约 7.68 × 3.06 米，标高方向为 Blender Z 轴。缺少现场证据的内容请标为估计。没有指定实际楼层或房间。

1. 新项目将 `template.blend` 复制为 `work.blend`。续作保留原工程。此包按 C3 宿舍投稿，请勿创建 `asset.json`。只读取指定的授权素材，缺少时停下等待。建议拍摄门口看向窗户、反向和两侧的画面，并提供一个已知尺寸，无需真实房号。
2. 对照实景调整尺寸、门窗、家具、材质与光照，保留模板坐标系、`Wall_South` 和 `Ceiling` 等剖面名称。保留原有 `Shell` 和 `Openings` 集合，额外周边归入 `Environment`。`subject.png` 会隐藏这三类集合，便于检查室内陈设。导出前检查个人标记、反光和屏幕。
3. 按上文流程先试渲染，再正式导出。展示本版实景对比和各视角成品，附两个模型的本机链接、大小、修改摘要、估计项、仍有的差异及 `output/review.json` 中的版本码。停止并等待用户核对。
4. 列明模型和原片，用户看过并回复“同意上传 <本次版本码>”后，执行一次 `python contribute.py upload --approved-version 版本码`，使用实际版本码。修改后须重新生成、展示并确认。网页授权投稿自动关联，无需再次绑定或导入回执。保管 `output/receipt-*.json`，结果不明时不要自动重传。

更新原任务（含 `calibrate`、`review`、`done` 状态）时运行 `python contribute.py update --receipt 旧回执.json --approved-version 新版本码 --changes "改动说明"`，工具直接凭回执中的 `updateToken` 提交新版本。
