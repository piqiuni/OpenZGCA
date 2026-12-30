## 局部重建与后续合并

只重建能从素材或实测中确认的范围。未拍到、看不清、被遮挡的区域留空，保留开放边界。区分未知区域与已确认空旷的区域。不要为构图补墙、封闭空间或复制邻近工位。标准部件可用同款资产或对称关系补全，记录推测部分。完整复用模板与现场模型分开保存。

使用米制、Z 轴向上的坐标：
- **基于线上室外底模（`base-scene.glb`）的修订/纠错**：严格沿用底模世界坐标原点 `[0,0,0]`，导出增量 GLB 时设置 `asset.json` 的 `"coordinateSpace": "world"`、`baseVersion` 及完整 `placement`（`anchor`、`translation`、`rotation`、`scale`、`autoGround: false`），禁止移回局部原点。
- **独立新建或无底模室内资产**：沿用已有局部原点和朝向，可独立移动的物件保留自己的原点。每个工位设独立父节点，重复件可共享网格和材质。共享环境只建一次，墙、地面、隔板等可分别拆分。相邻投稿可保留共同可见的固定结构用于配准。缺少全局位置时先沿用局部坐标。

### 室外语义 ID 替换与连接区预融合

1. 通过 `python contribute.py extract-base --x X --z Z --edit-radius R --context-radius C --blend-margin 12 --space-id ID` 提取底模，再运行 `python contribute.py list-ids` 查看可替换的 `semanticGroups`（如 `c5_roof`、`c5_c9_pergola_beams`、`c5_c9_pergola_side_beams`、`east_gate_bollards`、`east_gate_pillars`、`c4_stair_apron` 等）与叶子 `objects`，严禁在文字备注里写源码内部变量名让审核员手工删网格。
2. 所有需要停用或替换的原底模构件必须写入 `patch.json`（Scene Patch v1），支持 `targetSemanticId`、`targetSemanticIds` 数组批量替换，以及对连续地面/人行道/路缘的 `targetPolygon`（XZ 多边形切洞）。
3. 上传前必须在 `blendBounds`（默认 `editBounds` 外扩 12 米）过渡区内主动改造与主模型相连的过渡区（人行道接顺、路缘坡口与切口、入口广场与车行道过渡、屋顶女儿墙/横梁搭接、绿地收边），放入 `Modified` 集合，并在 `patch.json` 中标记 `zoneRole: "transition"` / `"connection"` 及 `blendedConnections`（记录 `id`、`kind`、`targetSemanticId`、`seamPoint`、`heightDeltaM`、`gapM`）。
4. 运行 `python contribute.py validate --blend work.blend --glb output/model.glb --base-manifest reference/base-scene/base-manifest.json --asset asset.json --patch patch.json --placement placement.json --out output/validation-report.json` 校验世界坐标、语义 ID 有效性、共面 Z-fighting 与高差台阶；再用 `verify-views --stage review --patch patch.json --base-manifest ...` 生成含 `role: "seam"` 接缝特写的 3 图对照。

在本次项目内维护本机 `merge.json`，保留稳定的模型 ID、已知空间编号、坐标原点及朝向、尺寸依据、独立物件、共享环境和相邻关系。按区域标记 `Verified` 实测或多角度确认、`Observed` 明确可见、`Estimated` 估计、`Unknown` 未知、`ConfirmedEmpty` 确认空旷。能辨认时，记录分布合理的墙角、柱角或窗框等固定锚点的局部三维坐标和对应帧，优先选取至少三个不共线的点。锚点不足请如实注明。不要使用活动家具定位。

试移单个物件及其父组，隐藏环境，检查拼接边界、重复结构和回导后的层级、尺度与材质。用顶视图向我指出本次覆盖范围和留空位置。`merge.json` 仅用于本机后续合并，不加入上传文件或资产元数据。

### 室内投稿前在本机对齐

确认 `asset.json` 的 `spaceId` 是实际楼层（如 `c8-f4`）。更新模型先核对既有校准和局部原点。只有能确定是同一片段且原点、朝向约定一致时，才可沿用其 `point` 与 `yaw` 作为起点。新工位不能套用整片办公区的坐标。保留原有其他字段。

1. 运行 `python contribute.py inspect`，分析公共模板和已发布资产，在 `output/template-review.json` 记录复用决定。在 Blender 中编辑 `work.blend`，运行 `python contribute.py prepare` 导出 GLB 和预览。
2. 需要本机预对齐时使用 Node.js 24，安装前先询问。运行 `python contribute.py align`，核对 `output/alignment.png` 与 `output/alignment.json` 中的楼层边界和参考位置。蓝绿色为同层公开参考，橙色为本次模型。仅有轮廓时，空白处不代表空地。
3. 打开 `output/alignment.html` 拖动、旋转，导出位置后运行 `python contribute.py align import "文件路径"`。也可运行 `python contribute.py align move 0.5 0 -10` 向东挪半米、顺时针转 10 度。每次调整后刷新预览。
4. 实测配准用 `python contribute.py align pairs anchors.json`。例如 `[[[0,0],[-1,1]],[[2,0],[-1,-1]]]`，每对为 GLB 局部 `[x,z]` 和校园 `[x,z]`。至少两对固定锚点，优先三对以上。单位为米，东为正 X，南为正 Z，逆时针为正角。核对拟合误差和朝向，不自动改变比例。
5. 开始对齐后须运行 `python contribute.py align confirm` 或 `python contribute.py align defer`，按新版本码重新确认。预对齐不能代替服务端校准。上传后打开短时校准链接，确认原点、朝向、比例和高度后才进入审核；投稿人或审核员可在任务详情重新生成链接。提交的坐标不会直接覆盖已校准的公开布局。

### 多片段和三维复核

在 https://openzgca.resha.top/#align 选择目标楼层或室外，导入本机 GLB，在俯视图与三维图中拖动模型、调整朝向与高度。可同时放置多个片段，导出坐标 JSON 或合并 GLB。网页坐标 `[x,y,z]` 对应 Blender `[x,-z,y]`，`yaw` 为绕网页正 Y 轴的角度，对应 Blender 正 Z 轴。室内高度相对本层地面。楼层外轮廓仅供参考。多片段 JSON 不能直接作为单模型位置导入，请先核对目标片段和楼层。高度和缩放留在本机合并记录中。合并 GLB 已含变换，不能重复应用坐标。
