# 共建完整教程：从底模提取到网页校准上线

> 站内版：<https://openzgca.resha.top/#tutorial>（视频、图文步骤、命令速查）。本文所有命令与字段均对照 `tools/c3kit/contribute.py`、`src/scene-patch.js`、`server/local.js` 和 `server/model.js` 核对过。没有写进来的功能，就是仓库里没有。

所有 `python contribute.py …` 命令都在**本次共建目录**（官方工具包解压处，里面有 `contribute.py`、`prepare.py`、`work.blend`、`asset.json`）执行。`validate`、`verify-views`、`solve-camera` 只是把参数转发给同目录下的 `spatial_validate.py`、`verify_views.py`、`camera_solver.py`，相对路径以该目录为准。需要 Python 3.10+ 和 Blender 5.2；找不到 Blender 时追加 `--blender "路径"`。

## 1. 三种共建模式

模式写在 `asset.json` 的 `taskMode`，只能是 `new`、`revision`、`correction`（其他值会被 `contribute.py` 拒绝：`Check asset.json taskMode`）。网页认领时选的模式会沿用。

| `taskMode` | 网页标签 | 适用 | 坐标与上线方式 |
| --- | --- | --- | --- |
| `new` | 独立资产新建 | 校园里没有的新家具、设施、工位、建筑；无底模参考 | 取主体占地中心的地面投影为本地原点，`coordinateSpace: "local"`。室外「模型共建」审核后作为**独立图层**叠加，不替换已有建筑 |
| `revision` | 已有空间增量修订 | 在现有场景上补建或优化（新增行道树、入口、铺装等） | 基于底模，保留世界原点 `[0,0,0]`，`coordinateSpace: "world"` |
| `correction` | 真实场景纠错 | 底模与实景不符，需要替换、切洞或删除原构件 | 同上，并带 `patch.json`。审核通过后**精准替换**所选语义 ID 区域；退审或撤下时自动恢复原底模 |

要点：

- 关联了室外空间和选点、`scope: "exterior"` 的投稿，只要 `asset.json` 写了 `sourceEdit: true`、`taskMode` 为 `correction`，或 `patch.json` 含 `REMOVE`/`REPLACE`/`TRANSFORM`/`UPDATE_MATERIAL`/`UPDATE_GEOMETRY`，服务端就把它标为源模型修订（`sourceEdit`）。
- 同一空间里替换 ID 重叠的两个源模型修订不能同时上线，审核时报 HTTP 409（见第 7 节）。ID 不重叠的修订可以并行生效。
- 室内模型默认私有，审核后只做内部归档，需勾选隐私脱敏确认，规范见 [Blender 制作约定](blender.md)。本教程聚焦室外底模流程。

最小 `asset.json`（修订/纠错）：

```json
{
  "kind": "设施",
  "spaceId": "zone-c",
  "scope": "exterior",
  "taskMode": "correction",
  "sourceEdit": true,
  "coordinateSpace": "world",
  "baseVersion": "<extract-base 输出的 baseVersion>",
  "note": "C 区入口栏杆与连接区",
  "placement": {"coordinateSpace": "world", "anchor": [0, 0, 0], "translation": [0, 0, 0], "rotation": [0, 0, 0], "scale": 1, "autoGround": false, "baseVersion": "<同上>"}
}
```

`kind` 必须是 工位、宿舍、房间、家具、走廊、建筑、设施、其他 之一。`asset.json` 只允许这些字段：`kind`、`reference`、`spaceId`、`note`、`point`、`yaw`、`scope`、`taskMode`、`sourceEdit`、`coordinateSpace`、`baseVersion`、`placement`，多写会报 `Check asset.json fields`。`placement` 限制：`translation` 每项绝对值 ≤ 1000，`rotation` 每项 ≤ 180（度），`scale` 在 0.01–100，`anchor` 绝对值 ≤ 100000。`placement` 也可单独存成 `placement.json`，工具一并上传。

## 2. 工具准备与 extract-base

1. 在本次目录（如 `OpenZGCA-Contributions/YYYYMMDD-HHmm-对象/`）放入官方工具包 [asset-v1.zip](https://openzgca.resha.top/templates/asset-v1.zip) 的脚本，环境检查见 [setup.txt](../tools/c3kit/setup.txt)。
2. 只读取你有权使用的照片/视频，放进 `reference/originals/`（支持 jpg、jpeg、png、webp、mp4、mov、webm；最多 50 个，连同模型总计 < 256 MiB）。不放抽帧和拼图。它们默认随模型**私密**上传供内部审核和 AI 精修，不对外开源；只交模型就在 `prepare` 时加 `--model-only`。
3. 提取线上底模。`--x`、`--z` 必填，是校园世界坐标（米）：

```powershell
python contribute.py extract-base --x 0 --z 5 --edit-radius 35 --context-radius 100 --blend-margin 12 --space-id zone-c
```

默认输出到 `reference/base-scene/`：`base-scene.glb`（只读底模）和 `base-manifest.json`（清单），并写入 `project-state.json`。可用 `--out` 改目录。失败时工具会提示 **STOP**，没有用户明确同意不要退化为从零建模。

`edit-radius`（默认 35）是你要改的范围，`context-radius`（默认 100）是只读上下文范围，`blend-margin`（默认 12 米）把编辑范围外扩成 `blendBounds` 过渡区。

底模里有什么：

- **集合**：`Original`（可替换范围内的原始构件）、`Context`（只读上下文）。你的成果放 `Added`、`Modified`、`Removed`，参考物放 `Reference`。
- **内嵌贴图**：每个贴图以 `OZ_PUBLIC_BASE_<名称>` 命名，包括树叶 `leaf`（512×512 镂空）、垂柳 `willow`、草地 `lawn`、沥青 `road`、铺装 `pave`、屋面 `roof`、树影 `shade`、钢丝网栏、扶梯踏板、标牌图集与旗帜等；材质统一 `baseColorFactor=[1,1,1,1]`，靠**顶点色**保留精确颜色，UV 按 glTF 的 `1-v`。具体清单以 `base-manifest.json` 的 `materials` 摘要为准。新增行道树、绿篱、灌木和过渡路面可直接复用 `Mat_leaf`、`Mat_pave`、`Mat_road`、`Mat_lawn`。
- **语义 ID**：每个叶子构件有 `semanticId`；`semanticGroups` 是层级组合 ID，如 `c5_roof`、`c5_c9_pergola_beams`、`east_gate_bollards`、`c4_stair_apron`。`patch.json` 引用的就是这些 ID。
- **`blendBounds`** 与 **`connectionZones`**：过渡区包围盒，以及区内人行道、路缘、坡道、屋面、横梁等连接区的高程和接缝采样点。
- **`coordinateSystem`**：推荐上传坐标系，值为 `world`。

## 3. list-ids 与世界坐标原点

```powershell
python contribute.py list-ids                          # 组合 ID + 叶子 ID + 连接区
python contribute.py list-ids --connections            # 只看 blendBounds 内的连接区
python contribute.py list-ids --filter pergola         # 按关键字过滤（匹配 semanticId/part/nodeName/role/layer/parentId）
python contribute.py list-ids --layer Landscape        # 按图层过滤
python contribute.py list-ids --manifest 路径.json     # 指定清单，默认 reference/base-scene/base-manifest.json
```

输出头两行给出 `baseVersion`、`center`、`editBounds`、`blendBounds`。连接区每行含 `role`、图层/类型、高程 `y=min..max (med …)`、接缝采样数和包围盒，用来决定哪里要接顺。**ID 一律从这里复制，不要在备注里写内部变量名让审核员手工删网格。**

**世界坐标规则（修订/纠错必须遵守）**：

- 在 Blender 中导入 `base-scene.glb` 后，**不要平移归零**，保持底模世界坐标，原点就是 `[0,0,0]`。1 单位 = 1 米，Z 向上。
- `asset.json`（或 `placement.json`）写 `"coordinateSpace": "world"` 和 `baseVersion`。校准页默认保留这份姿态、不做自动贴地。
- 网页坐标 `[x,y,z]` 对应 Blender `[x,-z,y]`。
- 工具会拦：底模已提取但没写 `coordinateSpace: "world"` 且无 `placement` 时，`prepare` 打印 `Coordinate warning`；`validate` 会报「新增/修改对象似乎被移回世界原点 `[0,0,0]`，但 `editBounds` 不包含原点」或「world 坐标下新增/修改对象超出 `contextBounds`」。
- 只有独立新建（`new`）才取主体占地中心为本地原点。

## 4. patch.json 与 interaction.json

### 4.1 patch.json（Scene Patch v1）

`schemaVersion` 为 1（或省略），`ops` 最多 500 项，文件不超过 256 KB。顶层字段：`baseVersion`、`editBounds`、`contextBounds`、`blendBounds`（均为 `[minX,minY,minZ,maxX,maxY,maxZ]` 或 `{min,max}`）、`blendedConnections`、`ops`。

每个 op 的 `op` 取 `ADD`、`REMOVE`、`REPLACE`、`TRANSFORM`、`UPDATE_MATERIAL`、`UPDATE_GEOMETRY`（别名如 `HIDE`、`DELETE`、`CUTOUT`、`CLIP`、`MODIFY` 会被归一化）。除 `ADD` 外都必须带目标：`targetSemanticId`、`targetSemanticIds`（1–256 个）、`targetPart`、`targetBounds` 或 `targetPolygon`，缺目标会被拒。`confidence` 取 `measured`、`user_confirmed`、`visual_confirmed`（默认）、`estimated`、`unknown`。

```json
{
  "schemaVersion": 1,
  "baseVersion": "<底模版本>",
  "blendBounds": [-47, -2, -42, 47, 12, 52],
  "ops": [
    {"id": "gate-replace", "op": "REPLACE", "targetSemanticIds": ["east_gate_bollards"],
     "zoneRole": "primary", "confidence": "measured", "reason": "按实景重做入口栏杆"},
    {"id": "walk-cut", "op": "UPDATE_GEOMETRY",
     "targetPolygon": [[10.2, 4.0], [14.8, 4.0], [14.8, 9.5], [10.2, 9.5]],
     "zoneRole": "transition", "reason": "给新铺装切洞，避免与原人行道共面"}
  ],
  "blendedConnections": [
    {"id": "walk-east", "kind": "sidewalk", "targetSemanticId": "<list-ids 里的连接区 ID>",
     "seamPoint": [14.8, 0.02, 6.2], "heightDeltaM": 0.01, "gapM": 0.0, "note": "新铺装与原人行道接顺"}
  ]
}
```

- **REPLACE / 语义 ID**：用 `list-ids` 里的组合 ID 一次替换整组。
- **`targetPolygon` 切洞**：连续地面、人行道、路缘没有单独 ID 时，用 XZ 多边形（3–1024 个顶点，点写 `[x,z]`、`[x,y,z]` 或 `{x,z}`）切出新构件的位置。
- **`zoneRole`**：`primary`（主体）、`transition`（过渡）、`connection`（连接）。你在 `blendBounds` 里改造的相邻人行道、路缘、坡道、屋面、横梁，在 op 里标 `transition`，成品放进 `Modified` 集合。
- **`blendedConnections`**（≤ 256 条）：逐条记录接缝融合。`kind` 取 `sidewalk`、`road`、`curb`、`stair`、`roof`、`facade`、`landscape`、`other`（也接受 `pave`、`ramp`、`pergola`、`bollard` 等别名，不认识的值会被拒）；可带 `targetSemanticId(s)`、`seamPoint`（`[x,y,z]`/`[x,z]`/`{x,z}`）、`heightDeltaM`、`gapM`（绝对值 ≤ 50）、`note`。
- 未被 `patch.json` 指向、却和你的新对象重叠的底模，会在 `validate` 里报重叠或共面 Z-fighting 警告：补语义 ID，或用 `targetPolygon` 切洞。

### 4.2 interaction.json（可动构件）

描述门、栏杆杆、升降柱等可动件，不超过 128 KB、最多 200 项。节点名必须和 `work.blend` 里的对象名一致（`validate --interaction` 会核对，缺失报 `interaction.json 声明的可动对象不存在`）。每个对象：

| 字段 | 说明 |
| --- | --- |
| `nodeName` | 必填，对象名，如 `Boom_C9`、`Boom_C5`（别名 `name`/`object` 等也接受） |
| `kind` | 默认 `movable`；`barrier`、`boom`、`gate`、`door` 等会推断为 `hinge` |
| `jointType` | `hinge`、`slider`、`escalator`、`revolving` |
| `pivot` | 铰点，`[x,y,z]` 或 `"localOrigin"`（默认原点），所以可动件要在铰点处设对象原点 |
| `axis` | `[x,y,z]` 或 `localX`/`localY`/`localZ` |
| `defaultState` | 默认状态（数字，`closed` 当 0、`open` 当 1） |
| `limits` | `[min,max]`，度（滑动件为米），`min ≤ max`，缺省 `[0,90]`；`rangeDeg` 等别名也接受 |
| `clearanceBox` | 可选，6 维避让包围盒 |

```json
{
  "schemaVersion": 1,
  "objects": [
    {"nodeName": "Boom_C9", "kind": "barrier", "jointType": "hinge", "pivot": "localOrigin", "axis": "localY", "defaultState": 0, "limits": [-83, 0]},
    {"nodeName": "Boom_C5", "kind": "barrier", "jointType": "hinge", "pivot": "localOrigin", "axis": "localY", "defaultState": 0, "limits": [-83, 0]}
  ]
}
```

可动构件各自设对象原点和层级，试移确认邻物不动；只读底模节点名保持不变。

### 4.3 真实案例：AS-51796306（zone-c）

社区模型 AS-51796306 位于 `zone-c`，是本教程流程的完整样本：一次修订里带 **9 项 Scene Patch op**（语义 ID 替换与 `targetPolygon` 切洞）和 **13 处 `blendedConnections`**（新构件与原人行道、路缘、坡道、横梁等的接缝融合记录），模型内含道闸杆节点 `Boom_C9`、`Boom_C5`，在 `interaction.json` 里按 `hinge` 铰接闸门描述。

仓库里可以核对的部分：

- `docs/optimization-report.md` 记录该 GLB 确含 `Boom_C9`、`Boom_C5` 节点（可作 `interaction.json` 目标，节点名必须保持不变），并发现 `CurbEdging_*`、`EntrySubbase`、`Landing` 等 ≤ 2 cm 的薄平件近共面叠放，有 z-fighting 风险。这正是要用 `targetPolygon` 切洞、不要共面叠放的原因。
- `tools/scene-patch.test.js` 覆盖了 `east_gate_bollards` 配合 `nodeNames: ["Boom_C5","Boom_C9"]` 的 `REPLACE` 写法，以及 `Boom_C9`/`Boom_C5` 用 `kind: "barrier"`、`axis: "localY"`、`rangeDeg: [-83, 0]` 描述的写法（即 4.2 节的示例）。

9 项 op 与 13 处连接的具体数量以任务里保存的 `patch.json` 为准（仓库内不含该任务的原始文件）。

## 5. 验证与上传

### 5.1 validate

```powershell
python contribute.py validate --blend work.blend --glb output/model.glb --base-manifest reference/base-scene/base-manifest.json --asset asset.json --patch patch.json --placement placement.json --interaction interaction.json --out output/validation-report.json
```

`--blend` 和 `--out` 必填，其余可选。它检查：增量 GLB 是否混入只读 `Original`/`Context` 对象、GLB 是否丢了贴图、世界坐标与 `baseVersion`、`patch.json` 结构与语义 ID（无效 ID 会给相近建议）、静态件侵占机动车道、悬空（> 8 cm）、与未被 patch 的底模重叠/共面、连接区 > 5 cm 台阶、`interaction.json` 节点是否存在。有 error 时退出码 1。要先 `prepare` 生成 `output/model.glb` 才能带 `--glb`。

### 5.2 verify-views：2 图 / 3 图 / 俯视图

先用 `solve-camera` 从照片与底模的 2D-3D 对应点标定相机，再出图：

```powershell
python contribute.py solve-camera solve --anchors anchors.json --out cameras.json
python contribute.py solve-camera check --cameras cameras.json --max-error 8
python contribute.py verify-views --stage align  --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --out output/verify-align
python contribute.py verify-views --stage review --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --patch patch.json --out output/verify-review --version-label v1
```

- **2 图**（`--stage align`，也用于未建模机位）：左 实景原帧，右 线上原始底模同机位。用来确认机位、焦距、锚点是否对齐。
- **3 图**（`--stage review`，已建模机位）：实景原帧｜原始底模（改前）｜修改后。`cameras.json` 里 `role: "seam"` 的机位是**接缝特写**，即使投影面积很小也出 3 图。
- **俯视图**：同时输出 `overview-plan.png`（含指北针、比例尺和对象编号）。
- 目标不可见时退出码 2（`visibilityFailures`），先修相机或模型。完成后写 `qa-report.json`，用 `python contribute.py record-qa --report qa-report.json` 记入 `project-state.json`。
- `--width`/`--height` 默认 960×540。

### 5.3 prepare 与 upload

```powershell
python contribute.py prepare --draft --reference "reference/frames/frame-01.jpg"
python contribute.py prepare --reference "reference/frames/frame-01.jpg"
```

`--draft` 只在 `draft/` 里出图，无版本码。正式 `prepare` 在 `output/` 生成 `model.blend`、`model.glb`、各视角图、`render.json` 和 `review.json`，终端打印 12 位版本码；若 `hero.png`/`web.png` 是空画面则不给版本码。增量修订可加 `--incremental`，只把 `Added`/`Modified` 导出进 GLB，不重新打包底模。只交模型加 `--model-only`。`patch.json`、`placement.json`、`cameras.json`、`interaction.json` 存在时都会进入版本摘要，改了必须重新 `prepare`。

把渲染图、原片清单、`coordinateSpace`/`baseVersion`、替换语义 ID 和融合连接区摘要展示给投稿人，取得「同意上传 版本码」后，**只运行一次**：

```powershell
python contribute.py upload --approved-version 版本码
```

上传实际做了什么：

- 打包 `model.glb`、`model.blend`、经确认的原片，以及（≤ 256 KB 的）`patch.json`、`cameras.json`、`qa-report.json`、`interaction.json`、`project-state.json`、`placement.json`。总包 ≤ 256 MiB。
- 走**分块断点续传**：每块 2 MiB（总包 > 96 MiB 时 8 MiB），每块带 `X-Upload-Key` / `X-Upload-Offset` / `X-Upload-Sha256`。响应丢失时工具只查进度、不重传模型，回执存为 `output/receipt-<版本码>.json`。
- 网页认领的任务把 `claim.json`（`{"taskId":"…","token":"…"}`，勿公开）放在目录里，上传自动关联任务，不需要再绑定或导入回执。
- 结果不明或超时：`python contribute.py status --version 版本码`，不要自动重传。

更新已有任务（含待校准、待审核、已通过的版本），用旧回执提交新版本：

```powershell
python contribute.py update --receipt output/receipt-旧版本码.json --approved-version 新版本码 --changes "改动说明"
```

`update` 在底层调用 `POST /api/tasks/<任务 ID>/evolve`，凭回执中的 `updateToken` 授权。仓库里没有名为 `evolve` 的命令行子命令：`evolve` 只是这个服务端接口。改动说明 1–1000 字符。

## 6. 网页三维校准与审核上线

上传成功后终端打印 `Open the calibration page before review: https://openzgca.resha.top/#calibrate/<token>`。这是**短时能力链接**，只能操作本次任务，不要转发；投稿人或审核员可在任务详情重新生成。

校准页（`#calibrate/<token>`）上能做的事：

- **双三轴手柄**：橙色线框标出当前模型；模型中心显示三轴移动/旋转手柄，右下角还有一个三轴控制球（拖轴移动、拖环旋转，按住 Shift 精调）。「移动+旋转 / 仅平移 / 仅旋转」切换模式，「世界轴 / 局部轴」切换手柄坐标，也可输入数值微调。有撤销、重做、复位。
- **场景对比三态**：「改进后」、「原始场景」（不含待审模型与补丁）、「叠加对比」（原始底模 + 半透明改进模型）。控制球上也有对应的「改进 / 原始 / 叠加」按钮。
- **按住看原始**：按住按钮时临时切到原始场景，松开恢复。
- **B 键**：在「原始场景」与「改进后」之间快速切换（在输入框里不触发）。
- **世界坐标提示**：`coordinateSpace: "world"` 的投稿会显示「校园世界坐标（原点 0,0,0 · 底模 …）· 已按底模对齐，通常无需移动」，可微调或直接送审。
- **Scene Patch 实时预览**：带 `patch.json` 时有「实时应用 Scene Patch（N 项 · 融合 M 处连接区）」开关，勾选即见替换/切洞效果；上传了 `cameras.json` 时还有审核参考机位按钮。
- 点「确认位置并送审」后，任务才进入审核。**未完成校准不能通过审核**。

审核员在「共建任务」中核对渲染对照、校准结果和 `patch.json`。通过后：`correction`/`sourceEdit` 的室外模型按 `patch.json` 替换/切洞所选语义 ID 区域；`new` 作为独立图层加入。退回或撤下会恢复原底模。图片和视频始终只有投稿人与审核员能看。

## 7. 常见报错排查

只列在源码里确实存在的提示。

| 现象 | 出处 | 原因与处理 |
| --- | --- | --- |
| HTTP 409「Version/state conflict (409). Refresh status before continuing.」 | `contribute.py` | 任务状态或版本已变。先 `status --version 版本码`，再决定是否 `update`，不要连发 |
| 409「已有更新或待审版本，请刷新后再试」 | `server/local.js` | 原任务已有待审版本，或 `baseModel` 不是当前模型。等审核/退回后基于最新版本重做 |
| 409「该空间已有冲突的源模型修订，请先核对替换 ID 或恢复原源模型」 | 审核通过时 | 同空间已上线的修订与你的替换 ID 重叠。改用不重叠的 ID，或让审核员先撤下旧修订 |
| 409「模型尚未完成校准，不能通过审核」/「本次模型已经校准」 | 校准与审核 | 先在 `#calibrate/<token>` 确认；已确认的链接不能重复提交 |
| 409「上传内容或进度不匹配」/「上传凭据与版本不匹配」 | 分块上传 | 文件在上传期间改过。重新 `prepare` 得到新版本码再上传 |
| 400「Scene Patch字段校验未通过：…」 | `src/scene-patch.js` | 报错带字段路径，如 `ops[2].op "X" 不受支持`、`ops[0] (REPLACE) 缺少目标字段`、`ops[1].targetPolygon 必须是 3–1024 个顶点组成的数组`、`blendedConnections[0].kind "bogus_kind" 不受支持`、`schemaVersion 必须为 1`。按路径逐项改 |
| 413「Scene Patch过大」 | `server/local.js` | `patch.json` 超过 256 KB。拆分到多次修订或精简 |
| 400「可动对象描述字段校验未通过：…」 | `src/scene-patch.js` | 如 `objects[0].nodeName 无效`、`jointType "x" 不受支持`、`pivot 无效`、`axis 无效`、`limits 必须是 [min,max] 且 min<=max`。参照 4.2 节写法 |
| `interaction.json 声明的可动对象不存在: <名>` | `spatial_validate.py` | `nodeName` 与 `work.blend` 对象名不一致 |
| `patch.json 存在无效语义 ID（请先运行 contribute.py list-ids）` | `spatial_validate.py` | ID 拼错或底模版本变了；报错里有相近 ID 建议。重新 `extract-base` 后 `list-ids` |
| `声明的 baseVersion … 与当前底模 … 不一致`（警告） | `spatial_validate.py` | 底模已更新，复核语义 ID 和接缝后更新 `baseVersion` |
| `新增/修改对象似乎被移回世界原点 [0,0,0]` / `world 坐标下新增/修改对象超出 contextBounds` | `spatial_validate.py` | 被归零或平移了。回到底模世界坐标 |
| `增量 GLB 混入了只读底模/上下文对象` | `spatial_validate.py` | `Original`/`Context` 不得导出，只导出 `Added`/`Modified` |
| `检测到整片原始底模植被被放入 Added/Modified…` | `spatial_validate.py` | 禁止把底模整片树木重新打包。仅新增或单株调整的树放 `Added`/`Modified`，复用 `Mat_leaf` |
| `源工程含贴图，但导出的 GLB 丢失了全部贴图`；`导出的 GLB 缺少 TEXCOORD_0 UV 坐标`（警告） | `spatial_validate.py` | 贴图要打包进工程（图像数据块以 `OZ_PUBLIC_` 开头），确认有 UV |
| 400「GLB 校验失败：…」 | `server/model.js` | GLB 须 ≤ 32 MiB、单场景静态、无动画/蒙皮/压缩扩展/外部资源；贴图仅内嵌 PNG 或 JPEG，单张 ≤ 4096×4096、总像素 ≤ 32 MP、≤ 64 张；三角面 1–50 万，绘制组 ≤ 1500。复杂程序材质先烘焙成 PBR 贴图 |
| `Export exceeds 64 MiB. Simplify the model.` / `Package too large` / `Package exceeds 256 MiB` | `contribute.py` | 精简模型，减少或不带原片（`--model-only`） |
| `Files changed. Prepare again.` / `Approval or file mismatch…` | `contribute.py` | 批准后改过任何文件。重新 `prepare`、展示、取得新批准 |
| `This version already has a receipt. Do not resubmit.` | `contribute.py` | 该版本已提交。要改就出新版本码再 `update` |
| `Missing asset.json…` / `Check asset.json fields` / `Check asset type` | `contribute.py` | 见第 1 节字段表 |
| `Invalid claim.json…` | `contribute.py` | `claim.json` 只能是 `{"id"}`、`{"id","token"}` 或 `{"taskId","token"}`，`token` 为 64 位十六进制 |
| 401/403「Authorization failed」；400/413「Invalid or oversized payload」；5xx「Server/network transient error」 | `classify_http_error` | 分别检查认领令牌、修正文件重新 `prepare`、先 `status` 再恢复 |
| `Failed to extract live base scene … STOP` | `extract-base` | 网络或服务不可用。停止，不要擅自改为从零建模 |

## 命令速查

```powershell
python contribute.py extract-base --x 0 --z 5 --edit-radius 35 --context-radius 100 --blend-margin 12 --space-id zone-c
python contribute.py list-ids
python contribute.py list-ids --connections
python contribute.py list-ids --filter pergola --layer Landscape
python contribute.py solve-camera solve --anchors anchors.json --out cameras.json
python contribute.py solve-camera check --cameras cameras.json --max-error 8
python contribute.py prepare --draft --reference "reference/frames/frame-01.jpg"
python contribute.py prepare --reference "reference/frames/frame-01.jpg" --incremental
python contribute.py validate --blend work.blend --glb output/model.glb --base-manifest reference/base-scene/base-manifest.json --asset asset.json --patch patch.json --placement placement.json --interaction interaction.json --out output/validation-report.json
python contribute.py verify-views --stage align --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --out output/verify-align
python contribute.py verify-views --stage review --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --patch patch.json --out output/verify-review --version-label v1
python contribute.py record-qa --report qa-report.json
python contribute.py upload --approved-version 版本码
python contribute.py status --version 版本码
python contribute.py update --receipt output/receipt-旧版本码.json --approved-version 新版本码 --changes "改动说明"
python contribute.py state
```

相关文档：[Blender 制作约定](blender.md) · [局部重建与后续合并](merging.md) · [共建操作与数据管理](community.md) · [API](api.md)
