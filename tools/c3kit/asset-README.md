# OpenZGCA 通用建模工具

适用于工位、家具、房间、走廊、建筑及其他设施。使用 Python 3.10+ 和 Blender 5.2。工具包只含说明及脚本。工位先按 https://openzgca.resha.top/templates/asset-v1.txt 核验并复用单工位或三联排模板，其他对象优先编辑匹配的授权模板副本。

1. 在本次共建子目录生成 `work.blend`。**基于线上底模（`base-scene.glb`）的室外修订/纠错必须保持底模世界坐标原点 `[0,0,0]`**（`coordinateSpace: "world"`），并在 `blendBounds` 内一并融合相邻人行道、路缘、坡道、屋顶与横梁接口；底模已内嵌 `OZ_PUBLIC_BASE_*` 官方贴图（`leaf`/`willow` 镂空树叶、`lawn`/`road`/`pave`/`roof` 地表、`shade` 树影、`pickets`/`comb`/`decalAtlas*`/旗帜等），新增或优化的行道树、绿篱、灌木可直接复用 `Mat_leaf` + `Color` 顶点色，但**严禁将 `Original`/`Context` 的整片原始树木打包进 `Added`/`Modified` 上传**。仅独立新建且无底模参考的资产以主体占地中心的地面投影为原点。已有工程先备份，再修订。只读取用户指定的授权素材，缺少时停下等待。
2. 对标准工位，保留桌子、可单独移动的椅子和活动柜，桌面仅保留显示器和电脑。清除杂物。只制作本次需要的排布。投稿的 `work.blend` 只含现场有依据的单元和可拆分的周边环境。
3. 试渲染前创建 UTF-8 的 `asset.json`，例如 `{"kind":"工位","spaceId":"","reference":"","note":""}`；基于室外底模时增加 `"scope":"exterior","coordinateSpace":"world","baseVersion":"...","sourceEdit":true` 并可另写 `placement.json`（含 `anchor`/`translation`/`rotation`/`scale`/`autoGround`）。用 `python contribute.py list-ids` 查询官方语义 ID（含组合 ID 如 `c5_roof`、`c5_c9_pergola_beams`、`east_gate_bollards` 与 `connectionZones`），并在 `patch.json` 用 `targetSemanticId` / `targetSemanticIds` 或连续地面 `targetPolygon` 替换原构件，标记过渡连接区 `zoneRole: "transition"` 与 `blendedConnections`。`kind` 必填，可取工位、宿舍、房间、家具、走廊、建筑、设施或其他。`spaceId` 为已确认的空间 ID，`reference` 为已有工位编号，`note` 为位置描述。未知值留空。
4. 试渲染、校验（`validate --asset --patch --placement`、`verify-views --patch --base-manifest`）并正式导出。展示实景对比和各视角成品，附模型链接、大小、原片清单、坐标空间、替换语义 ID、融合连接区、编号、估计项、差异及 `output/review.json` 版本码。仅在用户看过此版并回复“同意上传 <本次版本码>”后，执行一次 `python contribute.py upload --approved-version 版本码`，使用实际版本码。修改后须重新生成、展示并确认。
5. 网页认领时已确定任务与身份关联，自动沿用且不再要求用户重复绑定或导入回执。妥善保管 `output/receipt-*.json`（自动关联含 `updateToken` 供后续免绑定更新），不要转发回执，也不要在上传结果不明时自动重传。

更新历史资产或修订待校准/待审核版本时使用 `update --receipt 旧回执.json --approved-version 新版本码 --changes "改动说明"`。工具会直接凭回执中的 `updateToken` 提交新版本（支持 `calibrate`、`review`、`done` 状态），不重新分配工位或资产 ID。

## 独立公共模板候选

只有用户明确要求投稿独立模板，并说明该模型有权公开复用时，才使用这条路线。候选不关联校园位置或工位，不需要 `asset.json` 或 `claim.json`，也不会上传现场原片。类别可选家具、工位、建筑、设施、通用部件或其他。

1. 把最终工程保存为 `work.blend`。按上述流程展示实际渲染图，说明用途、来源、来源素材的许可及公开复用范围，取得用户对本版的确切确认。`--reference` 只用于本机对照，不会随模板上传。
2. 完成最终验收：

   `python contribute.py prepare --template-candidate --template-title "可调阅读灯" --template-category 家具 --template-description "桌面支架与灯头可独立调整；自行建模，供稿方允许审核通过后公开复用"`

3. 工具会记录模板名称、类别、用途和版本码，只导出模型文件。候选先进入私有审核队列；审核员确认来源、许可、内容和公开复用授权后才会公开。用户明确同意本次版本上传并确认公开复用时，再执行：

   `python contribute.py upload-template --approved-version 版本码 --reuse-consent`

普通 `upload` 会拒绝模板候选验收结果；`upload-template` 缺少 `--reuse-consent` 也不会启动上传。中断后用同一个 `status --version 版本码` 查询，不自动重试。
