# Sculta 轻量共建

从「Studio」进入轻量建模，或在共建地图选点后使用「模型共建」或「模型纠错」。可以从雨棚、教学楼、书桌或房间开始，复制和删除部件，修改形状、颜色、尺寸和中心坐标。也可编辑或导入 `.sculta` 源文件。源文件使用米制，Z 向上，GLB 预览自动转为网页的 Y 向上。点击 GLB 导出即可在本地对齐工具里检查位置。

表单支持 `box`、`cyl`、`sphere`，中心坐标、`color` 和 `metallic`。每行定义一个独立部件，上限为 128 个部件和 64 KiB。

```text
roof = box(4,2,0.12,at=(0,0,3.06)) | mat("steel",color=(0.31,0.46,0.55),metallic=0.35)
left = cyl(0.07,3,at=(-1.8,0,1.5))
right = cyl(0.07,3,at=(1.8,0,1.5))
```

预览在浏览器 Worker 内完成。提交时发送源文件和预览 GLB 的 SHA-256。服务端从允许的操作和字面量重新生成程序，在单独的 Worker 中生成 GLB，核对摘要并执行静态模型校验。已有贴图和扫描模型可直接上传自包含 GLB，保留原文件。旧版 `.blend` 附件继续受原访问权限保护。

源文件按版本保存，仅投稿人和审核员可下载。「提交新版本」会载入当前版本的源文件。审核通过前保留已发布版本。室内私有模型需要确认脱敏，室外模型需要放置后审核，模型纠错沿用原有的区域替换和撤回机制。

## 本机制作

共建地图的通用提示词指向 `/templates/sculta-v1.txt`，下载对应 ZIP 并核对摘要。工具包由 Vite 构建生成，已包含引擎，无需另装 npm 包。使用 Node.js 24，在解压目录编辑 `work.sculta`，执行 `node contribute.mjs prepare`，检查 `output/preview.png` 和 `output/model.glb`。室外模型从地图选点导入源文件。室内投稿须准备 `asset.json`，有认领时添加 `claim.json`，由本人确认隐私与本次版本码后上传。绑定回执后可在网页继续修改。

## 建筑与仿真

Sculta 是宿舍、工位、地图共建和模型修订的默认工具。Vite 从 `tools/sculta` 生成各 ZIP 和 SHA-256 说明，开发服务器、构建目录和独立发行包使用相同模板。通用包与旧 `asset-v1` 地址内容等价，C3 和工位包预填 `asset.json`。仓库 `public/templates` 下的旧 Blender 包仅用于旧客户端回归，勿单独复制覆盖构建产物。

复杂部件在源码模式编辑。可命名尺寸，使用 `cone`、`pipe`、`extrude2d`、`tube`、`loft`、`sweep`，用 `cut`、`add` 和 `intersect` 处理布尔运算。支持 `move`、`rot`、`group`、`pivot`、`unwrap`、`smooth`、`flat`、`bevel`、`pattern_linear`、`mat` 和 `color`。参数限数值、尺寸名、枚举和短名称。每件最多 13 步，最多 6 次布尔操作，随后可加一次倒角和一次线性阵列，阵列最多 32 件。不执行外部导入或自定义脚本。

```text
height = 2.74
wall = box(4,0.12,height,at=(0,0,1.37)) | cut(box(1,0.4,2.3),at=(0,0,1)) | unwrap() | group("shell") # sim wall static
door = box(0.94,0.04,2.1,at=(0,0,1.07)) | pivot((-0.47,0,0.02)) # sim door dynamic 18 hinge Z 0 90
drawer = box(0.45,0.5,0.15,at=(1,1,0.35)) | pivot("center") # sim drawer dynamic 2 slide Y -0.4 0
floor = box(5,5,0.1,at=(0,0,-0.05)) # sim floor static friction 0.65 0.5
```

选「GLB」下载网页模型，也可在 Blender 的「文件 → 导入 → glTF 2.0」继续编辑。Sculta 源码保留参数历史。选「USD」下载仿真 ZIP，或在任务详情按源码版本下载。服务端按需重建该版本并与存档 GLB 逐字节比对，权限同源文件。仅有 GLB 的旧投稿不自动转码。

离线 `prepare` 将 `scene.usda`、`physics.json`、`semantics.json` 写入 `output/`。三者由本次源文件和 GLB 生成，不包含参考影像、认领或个人资料。直接在 Isaac Sim 打开 `scene.usda`，无需 Blender、转换扩展或外置贴图。局部原点、米制、Z 向上，保留分组、UV、法线和基本 PBR 参数，透射用透明度近似。地图位置与楼层变换单独保存，不要二次旋转模型。

`# sim` 后写英文类别和 `static`（默认，原三角网格碰撞，保留开口）、`visual`（无碰撞）或 `dynamic`（质量 kg，凸包碰撞）。每个可动物体单独命名，给关节设置 `pivot`。`hinge` 的限位按度，`slide` 按米，均以世界轴为基准并固定到世界，行程应包含 0。`friction` 后依次为静摩擦和动摩擦系数。仿真导出最多 25 万顶点。使用前在 Isaac Sim 核准单位、模型位置、碰撞、关节方向和运动范围。示例质量、限位和摩擦值没有现场测量，缺少的传感器、控制器与任务环境需按研究场景配置。

## 分发与验证

Sculta SDK 和 WASM 来自锁定的 `sculta-3d@0.4.7`，许可为 GPL-3.0-or-later。构建会提供 `/licenses/sculta.txt`，工具包同时包含许可、SDK 和本项目的生成逻辑。对应的 [上游源码及构建脚本](https://github.com/wrong-nebula/sculta/tree/v0.4.7) 和 [源码归档](https://github.com/wrong-nebula/sculta/archive/refs/tags/v0.4.7.tar.gz) 应随版本保持可用。重新分发时应一并提供对应源码、许可、构建说明和修改记录，检查其他素材的授权范围。

在仓库根目录运行 `npm run build`，再用 `python tools/check_sculta.py` 检查访客入口、桌面和移动预览、生成一致性、版本及回执。测试使用临时目录和本机回环地址。

安装 `usd-core` 26.11 的验证环境可运行 `python tools/check_simulation.py`，用 OpenUSD 解析五个离线包的几何、语义和物理属性。追加 `--blender "blender.exe"` 可用独立后台进程核对 GLB 导入。两者仅用于验证。
