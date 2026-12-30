# 贡献与校准 API

本文件记录 Codex、Blender 工具包和管理端依赖的稳定接口。所有写入都经过服务端格式、权限和状态校验。

## 模板分析

`GET /api/template-context?spaceId=<空间 ID>`

公开只读接口。返回目标空间的基础模板、已批准社区模板，以及同一空间链路内已公开的室外模型。当前普通室内投稿和私人附件不会出现在结果中，未来开放须另行定义隐私、授权和迁移规则。

## 投稿

`POST /api/asset-submissions`、`POST /api/c3-submissions` 和 `POST /api/template-candidates`

分块上传时使用 `X-Upload-Key`、`X-Upload-Version`、`X-Upload-Size`、`X-Upload-Offset` 和 `X-Upload-Sha256`。建模上传完成后返回 `calibrationPath`，任务状态为 `calibrate`，尚未进入审核。

`POST /api/template-candidates` 是独立家具、设施、工位、建筑、通用部件或建筑构件的专用投稿通道。表单必须显式携带 `templateCandidate=1`、`title`、`templateCategory`、`description`、`reuseConsent=1`，上传 `model.blend` 和 `model.glb`。它不接受 `asset` 空间元数据、认领授权或现场原片；普通资产接口也会拒绝模板专用字段，避免把两类投稿混在一起。

模板候选初始为 `review`，不要求空间校准。非审核员不能读取模型或描述，审核通过后才出现在模板列表。`reuseConsent=1` 表示投稿人确认该模型允许在审核通过后公开复用，服务端会在任务中记录 `templateReuseConsent=true` 并在批准时再次校验；它不是审核通过结果，审核员仍须核对来源、许可和内容。

官方工具包对应命令：

```text
python contribute.py prepare --template-candidate --template-title "可调阅读灯" --template-category 家具 --template-description "用途、来源及公开复用范围"
python contribute.py upload-template --approved-version 版本码 --reuse-consent
```

`upload-template` 只接受带模板候选元数据的最终验收结果，并单独要求 `--reuse-consent`。普通 `upload` 与旧回执更新路径不会提交模板候选。

浏览器“上传为模板”和本机 `POST /api/tasks` 仍用同一组显式字段创建候选。它和工具包通道共用私有候选及审核规则，但不提供分块续传和自动回执。

任务状态：

- `calibrate`：等待位置确认。
- `review`：校准完成，可由审核员处理。
- `done`：审核通过。普通室内模型仍保持私有。
- 新版本使用版本级 `calibration.status = pending | confirmed`，旧公开版本在确认和审核前继续生效。

## 短时校准能力

以下三个接口不要求登录，但都要求请求体中的 64 位十六进制校准能力；能力只绑定一个任务版本，默认 48 小时失效。链接放在 URL hash 片段中，不发送给反向代理。

`POST /api/calibration/open`

```json
{ "token": "<64位校准能力>" }
```

返回任务标题、模型版本、空间轮廓和初始位置。不会返回原片、其他附件或其他任务。

`POST /api/calibration/model`

请求体同上，返回本次版本的 GLB 二进制。该通道只读取当前校准版本。

`POST /api/calibration/confirm`

```json
{
  "token": "<64位校准能力>",
  "point": { "target": [0, 0, 0], "orbit": [0.35, 1.1, 15] },
  "transform": {
    "translation": [0.5, 0.2, -0.4],
    "rotation": [2, 15, -3],
    "scale": 1
  },
    "surface": {
    "source": "campus-terrain",
    "method": "mesh-raycast",
    "minY": 0,
    "maxY": 0.06,
    "spread": 0.06,
    "samples": 25,
    "stable": true,
    "clearanceMin": 0,
    "clearanceMax": 0.06
  }
}
```

`translation` 是相对 `point.target` 的 X、Y、Z 位移（米），`rotation` 是 X、Y、Z 欧拉角（度，XYZ 顺序），`scale` 为统一比例。服务端仍接受旧版 `{ "yaw", "scale", "lift" }` 输入并转换为上述姿态。`surface` 可省略；携带时服务端校验并为 `stable` 重新计算，它记录校准页按模型占地采样校园地面的范围，不是图片或人工确认。

确认后保存版本级校准记录并进入审核。室内楼层模型还会把平面点位和绕竖轴朝向写入资产位置修订；既有楼层布局不会被新版本确认意外删除。

## 重新签发

`POST /api/tasks/<任务 ID>/calibration-link`

仅投稿人或审核员可调用。重新签发会替换旧能力。通过上传密钥查询状态时，服务端返回同一次上传对应的稳定能力链接，避免破坏回执幂等性。

## 旧回执更新

官方工具不新建任务，而是依次调用现有接口：

正常领取任务时，领取记录已经确定任务、空间与身份关联，首次投稿会自动沿用这条记录；网页和 Agent 工具都不得再要求用户执行“2. 绑定共建任务”或导入回执。

直接从任务大厅领取的建模任务可调用 `POST /api/tasks/<任务 ID>/submit-token` 获取 `updateToken`（写入 `claim.json` 的 `{"taskId":"...","token":"..."}`），CLI 凭请求头 `X-Task-Update-Token` 直接调用 `POST /api/tasks/<任务 ID>/submit` 提交成果。自动关联任务在回执中返回稳定的 `updateToken`（分块断点续传后同样保留），后续更新（支持 `calibrate`、`review`、`done` 状态）直接携带 `X-Task-Update-Token` 调用 `/api/tasks/<原任务 ID>/evolve` 或 `/calibration-link`，无需再次绑定。

历史未关联回执的服务端兼容接口 `POST /api/tasks/<原任务 ID>/bind` 仅保留给旧脚本兼容测试，不再暴露为面向用户的网页操作步骤。

### 底模提取接口

- `GET /api/scene-base?x=0&z=5&editRadius=35&contextRadius=100&blendMargin=12&spaceId=zone-c&format=manifest|glb`
  返回真实程序化校园场景（含 `Original` / `Context` 分组、`Ground` / `Streets` / `Flags` / `Buildings` / `Decals` / `Landscape` 图层，内嵌 `OZ_PUBLIC_BASE_*` 官方程序与实拍贴图：`leaf` 512×512 `alphaMode=MASK` `alphaCutoff=0.22`、`willow`、`lawn`、`road`、`pave`、`roof`、`shade`、`pickets`、`planks`、`rubber`、`comb`、`fieldFence`、`goalNet`、`regionGround`、`decalAtlas*` 与旗帜文字贴图；统一使用 `baseColorFactor=[1,1,1,1]` 保留精确顶点色并按 glTF `1-v` 翻转 UV；清单额外包含 `materials` 材质摘要、`coordinateSystem`、`blendBounds`、`semanticGroups` 层级组合 ID、`connectionZones` 连接区高程与接缝采样、`zones` 与 `boundaryConnectors`）。
- 官方工具包新增 `python contribute.py list-ids [--manifest ...] [--filter ...] [--layer ...] [--connections]`，用于查询可直接写入 `patch.json` 的精确语义 ID、组合 ID 与过渡连接区。

### 投稿附加结构字段

`/api/asset-submissions`、`/api/tasks/<id>/submit` 与 `/api/tasks/<id>/evolve` 均接受可选 JSON 字段：`placement`（完整坐标空间与三维姿态：`coordinateSpace: "local"|"world"`, `anchor`, `translation`, `rotation`, `scale`, `orbit`, `autoGround`, `baseVersion`）、`asset`（可用于 `evolve` 时同步升级元数据）、`patch`（Scene Patch v1，支持 `targetSemanticId`、`targetSemanticIds`、`targetPolygon` 连续地面切洞、`zoneRole: "primary"|"transition"|"connection"`、`blendBounds`、`blendedConnections`）、`cameras`（已标定审核参考机位，支持 `role: "seam"` 接缝特写机位）、`qaReport`（四态核验报告）、`interaction`（可动对象描述）及 `projectState`（项目状态摘要）。

- 上传携带 `placement`（或 `asset.coordinateSpace === "world"`）时，服务端保留上传的初始姿态（不被重置为空），并透传 `coordinateSpace` / `prealigned` / `autoGround` / `baseVersion` 给 `/api/calibration/open`；`coordinateSpace: "world"` 默认不执行自动贴地偏移。
- 若 `patch.json` 含 `REMOVE` / `REPLACE` / `TRANSFORM` / `UPDATE_MATERIAL` / `UPDATE_GEOMETRY` 且为室外任务，服务端自动标记 `sourceEdit = true`；同空间多个 `sourceEdit` 审核通过时按语义 ID/部位集合检测冲突，不重叠的修订可并行生效。
- `POST /api/calibration/confirm` 支持可选 `coordinateSpace`（`"local"|"world"`）并写入任务与版本校准记录。

2. 读取原任务的当前 `modelUrl`。
3. `POST /api/tasks/<原任务 ID>/evolve`，提交 `baseModel`、改动说明和完整新版本。

绑定成功后工具保存私密访客身份，后续版本继续使用同一身份。任务已经由其他浏览器绑定时，旧回执不能再次绑定，也不会自动创建重复任务。模板版本需要在模板详情确认公开复用授权，不使用这条无交互 CLI 更新路径。

## 将已投稿模型转为复用模板

`POST /api/tasks/<任务 ID>/promote-template`

仅审核员可调用，表单字段：`title`、`description`、`reuseConsent=1`，并二选一填写 `templateCategory`（家具、工位、建筑、设施、通用部件、其他）或 `templateBase`（`desk-single`、`desk-row3`、`c3-dorm-v1`）。含现场影像或参考附件的任务不能直接转为模板。室内来源任务须已确认隐私脱敏。

接口把当前版本（存在 `pendingVersion` 时取待处理版本）作为模板 GLB 发布：版本列表标记为 `approved`/`superseded`，清除校准状态；仅该 GLB 对外可读，Blender 工程、媒体和其他附件继续按原权限保留。原空间、资产编号、点位、变换、提交说明写入 `templateRelease`，只对审核员返回，公开响应不含原位置和该字段。模板随后出现在 `/api/template-context` 的 `templates` 中。

本机维护可使用 `node tools/promote_template.mjs --id <任务 ID> --title <名称> --category <类别> --description <说明>`，或传入包含 `id`、`title`、`templateCategory`、`description` 数组的 `--manifest <文件>`；默认请求 `http://127.0.0.1:4188`，可用 `--base` 指定。也可直接使用 `npm run template:promote -- ...`。

## 结果与隐私

任务响应只提供校准状态、确认时间和安全摘要，不返回 `tokenHash`。普通室内模型不会因为进入 `review` 或 `done` 而出现在模板目录、模板分析接口或公开模型中。只有具备明确复用授权并经单独模板审核的通用资产才能进入公开模板流程。
