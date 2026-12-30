# Blender 制作约定（Windows）

## 只贡献照片或视频

无需 Blender。在允许拍摄的公共区域，先拍全貌和相邻地标，再拍有重叠的多个角度及局部细节。注明方向、日期、可确认的长度、素材来源和授权范围；推测尺寸标为估算。

- **不对外开源**：所有上传的图片和视频仅作为内部建模/校验参考素材，**不对外开源、不随代码仓库或公开下载包分发**，仅上传者本人与审核员可读取。
- **素材入库**只对检测到的人脸打码，移除图片 EXIF/GPS 和视频音轨。其他隐私细节在建模时处理。示例中的现场影像由管理员另行选择、复核并授权公开。

## 室内空间（工位、宿舍等）隐私保护与脱敏建模规范

> 室内投稿默认私有，审核通过后仅内部归档。公开仓库只分发单独获准复用的脱敏模板，包括 C3 通用户型、单工位和三联排工位。

在进行宿舍、工位等任何室内空间建模时，必须按以下规范完成彻底脱敏，避免泄露个人隐私或科研/机构机密：

1. **彻底去除人物与生物特征**：严禁保留任何真实人物、肖像照、合照、证件照，以及镜面、玻璃、显示器反光中的人影。
2. **彻底去除隐私物品与身份标识**：移除校园卡/门禁卡/身份证件、快递单与外卖单、真实房号/门牌号/工位编号、个人日程与便签、药瓶及私人物品、路由器密码/Wi-Fi 标签、门禁与安防设备细节。
3. **彻底清除办公与科研涉密信息**：电脑、手机、平板等所有屏幕不得出现真实代码、论文草稿、聊天记录、内部系统页面或文件名；白板、黑板、桌面纸质文档、实验仪器参数屏与机柜铭牌内容必须清空或替换为无意义示意图形。
4. **所有物体文字名称必须随机重绘**：书籍封面与书脊、文件夹标签、饮料/日用品包装、海报告示、奖状证书、工位姓名牌、设备型号与品牌 Logo、日历和桌垫等**任何带文字或可识别标识的表面**，严禁直接使用实拍贴图或保留真实名称；必须统一采用**随机重绘的抽象/占位图案、程序化色块纹理或无文字 CC0 通用材质**替换。
5. **工程与节点名称脱敏**：Blender 对象名、材质名、贴图文件名和导出节点名一律使用中性英文或通用编号（如 `Desk_01`、`Bedroom`、`Workstation`、`Cabinet`），严禁留下真实姓名、学号、课题组名、房间号或本机个人文件路径；导出前清理未使用的实拍参考图数据块。

## 为同一地点建模

在共建地图选择地点并复制对应提示词。工位、房间、建筑等使用[通用工具包](../tools/c3kit/asset-README.md)，C3 参考户型使用[宿舍模板](../tools/c3kit/README.md)。按[环境检查与目录约定](../tools/c3kit/setup.txt)确认 Blender、Python 和 MCP 可用性，安装前给出来源、空间占用并征求同意。可以只用 Blender 后台脚本完成建模。

复制到 Codex 的提示词只保留四步流程。细节、留空区域、模块边界、锚点和后续合并规则见[局部重建与后续合并](merging.md)，由 Agent 自动读取，用户无需在网页中处理这些技术字段。

每次共建在本机 `OpenZGCA-Contributions/YYYYMMDD-HHmm-对象/` 内独立进行。续作先将上一版工程、工具、元数据、预览和回执备份到 `history/时间戳/`，再更新脚本，保留已有 `work.blend` 和只读素材。若有网页认领记录，`claim.json` 写入该记录的 `id` 和一次性 `token`，不得公开。将指定且有权分享的本次原片放在 `reference/originals/`，不要放抽帧和拼图。通用投稿另填 `asset.json`，位置未确定时留空，勿从照片像素推断校园坐标。C3 模板投稿沿用模板坐标，不创建 `asset.json`。

### 从影像还原现场

1. 只处理用户指定且有权使用的素材。在本次目录执行 `python reference.py "reference/现场.mp4"`，查看 `reference/frames/contact.jpg`，从 `frame-*.jpg` 选出清晰主帧和互补视角。下一份素材用 `--out "reference/frames-02"` 指定新目录。缺少可选的 `opencv-python` 和 `numpy` 时，可用已有工具抽帧并手工对比。原件、抽帧和对比图仅作本机参考，展示前遮蔽敏感内容。
2. 按主帧调整 Blender 活动透视相机的高度、方向、焦距与构图，其他角度用于核对遮挡与间距。工具只负责拼图，机位由建模者校准。按 1 单位 = 1 米、Z 向上建模。**基于线上底模（`base-scene.glb`）的室外修订/纠错保留世界坐标原点 `[0,0,0]`（`coordinateSpace: "world"`）**，不要移回局部原点，并一并上传 `placement.json`（或写入 `asset.json`）记录 `coordinateSpace` 与 `baseVersion`；仅独立新建资产取主体占地中心的地面投影为原点。记录朝向、已知尺寸和估计项。打印缩尺模型须先还原到实景尺寸。
3. 室外修订统一使用 `Original`、`Context`、`Added`、`Modified`、`Removed`、`Reference` 六集合；独立新建资产按需建立 `Structure`、`Movable`、`Equipment`、`Environment`、`Lighting`、`Cameras` 六类集合。可移动部件各自设置原点与层级，试移并确认邻物保持原位。**使用 `python contribute.py list-ids` 获取真实语义 ID（含组合 ID 如 `c5_roof`、`c5_c9_pergola_beams`、`east_gate_bollards` 等），在 `patch.json` 中用 `targetSemanticId` / `targetSemanticIds` 或 `targetPolygon` 替换/切洞原构件，并在 `blendBounds` 过渡区内主动融合相邻人行道、路缘、坡道、屋面与横梁接缝（标记 `zoneRole: "transition"` 与 `blendedConnections`）。** 周边环境保留在投稿中，与主体分开建模，避免相互嵌套或重复。通用房间的墙地面属于主体，工位周围的墙地面属于环境。C3 模板沿用 `Shell` 和 `Openings`，渲染 `subject.png` 时会隐藏外壳和门窗。
4. 优先复用允许修改和随模型再分发的匹配资产，记录来源、作者、许可和署名条件。逐项核对颜色、木纹方向、织物尺度、金属和玻璃反射、倒角、接缝与接触阴影。检查法线、重复面、悬浮物体与活动 UV。仅将确认可分享且无隐私内容的纹理打包，并将图像数据块名称以 `OZ_PUBLIC_` 开头。修订场景从 `extract-base` 获取的底模已内嵌 `OZ_PUBLIC_BASE_*` 贴图（树叶 `leaf` 512×512 镂空、垂柳 `willow`、草地、沥青、铺装、屋面、树影、钢丝网栏、扶梯踏板、标牌图集及旗帜）与精确顶点色/`1-v` glTF UV；新增行道树/绿篱/灌木与过渡路面可直接复用 `Mat_leaf`、`Mat_pave`、`Mat_road`、`Mat_lawn`（`prepare.py` 保留 `VERTEX_COLOR`/`ATTRIBUTE`/`BSDF_TRANSLUCENT` 与 `color_attributes`，Cycles 核验自动开启 `transparent_max_bounces = 32` 与叶片背面透光），但**严禁把 `Original`/`Context` 中整片原始树木打包进 `Added`/`Modified` 回传**（`spatial_validate.py` 会直接阻断）。复杂程序材质为 GLB 烘焙成 PBR 贴图。完成上文隐私自查后，另存可编辑源文件，将投稿所用 `work.blend` 中的集合和几何节点实例转为真实对象。

以标准工位为例，先做单工位，桌子、椅子、活动柜、显示器和电脑分别建模，清除桌面与地面杂物。再复用成一排三个可分别移动的单元，共享隔板只建一次。两份模板另存本机并分别渲染给用户看。提交的 `work.blend` 只保留现场有依据的工位与可拆分环境，推测出的排布留在本机模板中。

### 试渲染与验收

在本次共建目录执行以下命令，将主帧路径换成选定图片。没有图像处理依赖时两次都可省略 `--reference`，自行并排核对。找不到 Blender 时追加 `--blender "可执行文件路径"`。

1. 运行 `python contribute.py prepare --draft --reference "reference/frames/frame-01.jpg"`，查看 `draft/` 中的实渲图。至少做一轮视觉自检，逐项核对轮廓、透视、间距、色彩、纹理、阴影与反光。修正偏差后同机位重渲染。草稿没有上传版本码。
2. 运行 `python contribute.py prepare --reference "reference/frames/frame-01.jpg"`。查看 `output/render.json` 中的 `warnings` 和 `originalCamera`。若采用自动取景，修正相机并重渲染，无法匹配时注明视角差异。检查实际图片，确认导出的 `.blend` 保留受支持的材质节点、灯光和相机。检查重新导入的 GLB，核对尺寸、部件、周边分离和材质。发现缺失时修复并重新生成。浏览器效果按 [Web 交付约定](web.md) 另行检查。
3. 在对话中展示本版 `hero.png`、`angle.png`、`detail.png`、`subject.png`、`preview.png`、`plan.png` 和 `web.png`，可用清晰拼图附原尺寸链接。`web.png` 是 Blender 重新导入 GLB 的验证图。使用 `--reference` 时另展示 `compare.png`，左侧参考帧、右侧主图，敏感内容仅展示脱敏副本。详见[通用验收流程](../tools/c3kit/finish.txt)。
4. 告知用户模型路径和大小、估计项、差异、原片文件名、数量、总大小和 `output/review.json` 版本码。默认随模型私密上传原片供 AI 精修；只交模型则正式导出时加 `--model-only`。等待本人明确回复“同意上传 <本次版本码>”，再运行一次 `python contribute.py upload --approved-version 版本码`。文件变更需重新生成、展示和批准。结果不明时不自动重传。新版网页授权投稿自动关联，回执仅本人保管。

## 重现当前宿舍（仅限本机内部演示，暂不对外开源）

内部演示从原始主场景按实际比例导出。`tools/export_dorm.py` 依赖该工程的对象与材质命名。仓库不包含原始工程，运行网站无需此步骤。

共建者可直接使用 [C3 提示词](https://openzgca.resha.top/#c3-codex) 或 [可编辑模板](https://openzgca.resha.top/templates/c3-dorm-v1.zip)。先按[环境检查与目录约定](../tools/c3kit/setup.txt)检查 Blender 和 MCP。每次投稿单独存入 `OpenZGCA-Contributions/YYYYMMDD-HHmm-对象/`。模板含木纹、织物与金属材质。详见[材质说明](../tools/c3kit/finish.txt)和[审核步骤](../tools/c3kit/README.md)。

维护者更新模板时，使用 Blender 后台模式在可信源工程上运行 `-P tools/c3kit/prepare.py -- .local/c3-build --template`。检查生成的脱敏工程后运行 `python tools/build_c3kit.py` 以同步 ZIP、提示词和摘要。运行 `python tools/check_c3kit.py` 验证导出、版本校验和隔离队列。完成检查后再构建网站。

维护者将 Blender 加入 PATH，并将 `OPENZGCA_DORM_SOURCE` 设为可信源工程的绝对路径。在 OpenZGCA 根目录用 PowerShell 7 执行以下命令会覆盖演示 GLB 和渲染图，不回写主工程。已验证 Blender 5.2.2，CPU Cycles 无需独立显卡。

```powershell
blender -b --factory-startup -Y $env:OPENZGCA_DORM_SOURCE --python-exit-code 1 -P tools/export_dorm.py
```

命令末尾追加 `-- --render-only` 只渲染，追加 `-- --draft` 生成低采样小图。正式图为 1680 × 1200，32 采样。网页剖面隐藏 `CutawayFront`、`CutawayInner`、`CutawayRoof`，完整模式恢复它们。修改主工程后需重新检查这些分组和相机取景范围。
