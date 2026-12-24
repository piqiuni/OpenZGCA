# OpenZGCA 通用建模工具

适用于工位、家具、房间、走廊、建筑及其他设施。使用 Python 3.10+ 和 Blender 5.2。工具包只含说明及脚本。工位先按 https://openzgca.resha.top/templates/asset-v1.txt 核验并复用单工位或三联排模板，其他对象优先编辑匹配的授权模板副本。

1. 在本次共建子目录生成 `work.blend`。以主体占地中心的地面投影为原点，增加环境时保持原点不动。已有工程先备份，再修订。只读取用户指定的授权素材，缺少时停下等待。
2. 对标准工位，保留桌子、可单独移动的椅子和活动柜，桌面仅保留显示器和电脑。清除杂物。只制作本次需要的排布。投稿的 `work.blend` 只含现场有依据的单元和可拆分的周边环境。
3. 试渲染前创建 UTF-8 的 `asset.json`，例如 `{"kind":"工位","spaceId":"","reference":"","note":""}`。`kind` 必填，可取工位、宿舍、房间、家具、走廊、建筑、设施或其他。`spaceId` 为已确认的空间 ID，`reference` 为已有工位编号，`note` 为位置描述。未知值留空。用户确认后，校园坐标可写入 `point`（`[x,z]`，单位米），朝向写入 `yaw`（度）。
4. 试渲染、修正并正式导出。展示实景对比和各视角成品，附模型链接、大小、原片清单、位置、编号、估计项、差异及 `output/review.json` 版本码。仅在用户看过此版并回复“同意上传 <本次版本码>”后，执行一次 `python contribute.py upload --approved-version 版本码`，使用实际版本码。修改后须重新生成、展示并确认。
5. 网页授权投稿自动关联。妥善保管 `output/receipt-*.json`，不要转发回执，也不要在上传结果不明时自动重传。

更新历史资产时使用 `update --receipt 旧回执.json --approved-version 新版本码 --changes "改动说明"`。工具会绑定原任务并提交新版本，不重新分配工位或资产 ID。

## 独立公共模板候选

只有用户明确要求投稿独立模板，并说明该模型有权公开复用时，才使用这条路线。候选不关联校园位置或工位，不需要 `asset.json` 或 `claim.json`，也不会上传现场原片。类别可选家具、工位、建筑、设施、通用部件或其他。

1. 把最终工程保存为 `work.blend`。按上述流程展示实际渲染图，说明用途、来源、来源素材的许可及公开复用范围，取得用户对本版的确切确认。`--reference` 只用于本机对照，不会随模板上传。
2. 完成最终验收：

   `python contribute.py prepare --template-candidate --template-title "可调阅读灯" --template-category 家具 --template-description "桌面支架与灯头可独立调整；自行建模，供稿方允许审核通过后公开复用"`

3. 工具会记录模板名称、类别、用途和版本码，只导出模型文件。候选先进入私有审核队列；审核员确认来源、许可、内容和公开复用授权后才会公开。用户明确同意本次版本上传并确认公开复用时，再执行：

   `python contribute.py upload-template --approved-version 版本码 --reuse-consent`

普通 `upload` 会拒绝模板候选验收结果；`upload-template` 缺少 `--reuse-consent` 也不会启动上传。中断后用同一个 `status --version 版本码` 查询，不自动重试。
