# OpenZGCA · 北京中关村学院三维校园

[在线漫游](https://openzgca.resha.top/) · [共建地图](https://openzgca.resha.top/#spaces/zone-c) · [定制工位](https://openzgca.resha.top/#desk) · [查看案例](https://openzgca.resha.top/#examples) · [3D 打印](https://openzgca.resha.top/#print/zone-c)

OpenZGCA 是一个由个人发起的校园三维共建项目，非学院官方网站。你可以在浏览器里逛校园、布置自己的工位，也可以从一张桌子、一段走廊开始，逐步补齐校园模型。

[![OpenZGCA 校园三维鸟瞰，点击进入在线漫游](src/maps/zgca/preview.webp)](https://openzgca.resha.top/)

校园场景覆盖 C 区、D 区和海淀大悦城等周边地点，收录 17 个地标。C 区 7 栋楼共标出 34 个地上楼层。楼层轮廓可用于定位，室内空间仍在逐步重建。部分道路、尺寸和建筑形态来自估算。

## 布置自己的工位

从[单工位或三联排](https://openzgca.resha.top/#desk)开始，调整桌面配色、椅子和柜子的位置，再从 36 种物品里选键盘、耳机、书本或摆件。三联排的每个座位都能独立摆放物品。

[![三联排工位模板渲染图，点击开始定制](src/examples/desk-row3-hero.webp)](https://openzgca.resha.top/#desk)

访客可以在当前浏览器保留草稿。注册用户可保存最多 30 套私人方案，换设备后从「我的工位」打开。保存方案不会发布到地图。要带走模型，可以导出 GLB。要贡献给校园，可以单独提交审核。

## 参与共建

1. 在[共建地图](https://openzgca.resha.top/#spaces/zone-c)选点，进入「模型共建」或「模型纠错」。用 Sculta 调整部件、预览和提交，或切换到上传 GLB。也可以复制楼栋或楼层的共建提示词给能访问本机文件的 Codex。
2. 提供有权使用的照片或视频，说明位置和已知尺寸。看不清的区域留空，位置不确定时先保留局部坐标，后续再对齐。
3. 对照实景检查渲染图，提出修改意见。使用工具包投稿时，确认本版效果后回复「同意上传 本次版本码」。工具只提交模型和必要的投稿信息，原始影像留在本机。
4. 妥善保管投稿回执。导入回执后可跟踪审核状态、补充位置，调整位置时工位 ID 保持不变。

| 可下载的工具和模板 | 适用场景 |
| --- | --- |
| [Sculta 工具包](https://openzgca.resha.top/templates/sculta-v1.zip) | 用 Node.js 24 离线生成 GLB、四视图、OpenUSD 场景和版本码，支持室内私有投稿 |
| [单工位](https://openzgca.resha.top/templates/desk-single.zip) · [三联排](https://openzgca.resha.top/templates/desk-row3.zip) | 在 `work.sculta` 中独立调整家具、设备与隔板 |
| [C3 宿舍](https://openzgca.resha.top/templates/c3-dorm-v1.zip) | 编辑匿名剖面模板，含门洞、铰链和碰撞示例，未绑定实际房号或楼层 |

想把校园放在桌上，可以打开 [C 区沙盘](https://openzgca.resha.top/#print/zone-c)或 [C3 剖面模型](https://openzgca.resha.top/#print/c3-dorm)，设置成品最长边并下载 STL。切片时按毫米核对尺寸和薄壁，详见 [3D 打印说明](docs/3d-print.md)。

## 本地运行

准备 Git、Node.js 24 和支持 WebGL 2 的浏览器。浏览校园、编辑工位和运行网站无需安装 Blender。以 Windows PowerShell 7 为例，执行以下命令。

```powershell
git clone https://github.com/piqiuni/OpenZGCA.git
Set-Location OpenZGCA
npm ci
npm run dev
```

打开 <http://127.0.0.1:4188/>。本机模式可用同一身份体验投稿和审核，数据写入 `.local/`。线上账号与投稿不会同步到本机。请勿直接将本机审核模式暴露到公网。

| 命令 | 用途 |
| --- | --- |
| `node --test server/*.test.js tools/*.test.js` | 运行服务端和工具测试 |
| `npm run build` | 用 Vite 构建前端到 `dist/` |
| `npm start` | 构建后启动 Node.js 服务，打开 <http://127.0.0.1:4173/> |
| `npm run release` | 在 Windows 生成独立运行包，解压后用 `node server/start.js` 启动 |

GitHub 的 Download ZIP 提供源码，需要安装依赖。独立运行包已包含构建产物。登录、附件、保存方案和审核依赖服务端，纯静态托管只能提供部分功能。部署前请阅读[发布与运维](docs/release.md)及[共建操作与数据管理](docs/community.md)。

## 贡献代码与模型

欢迎通过 [Issues](https://github.com/piqiuni/OpenZGCA/issues) 报告问题或提出改进，通过 Pull Request 提交代码。涉及界面时请附上脱敏截图和复现步骤。前端基于 Three.js 和 Vite，位于 `src/`，接口与文件存储位于 `server/`，Sculta 模板和检查工具位于 `tools/`。

| 你想做的事 | 对应文档 |
| --- | --- |
| 添加楼层、登记工位、修正位置 | [分层共建地图](docs/spaces.md) |
| 编辑部件、预览和更新模型 | [Sculta 轻量共建](docs/sculta.md) |
| 导出 Blender 和 Isaac Sim 可读的资产 | [Sculta 仿真与交付](docs/sculta.md) |
| 查看旧工程或复现历史渲染 | [Blender 维护记录](docs/blender.md) |
| 保留未知区域、拆分模块、记录对齐锚点 | [局部重建与合并](docs/merging.md) |
| 调整网页模型、坐标与材质 | [Web 交付约定](docs/web.md) |

**请勿把私人素材发到公开的 Issue 或 Pull Request。** 现场原片、工位名册、真实门牌、屏幕内容、回执和 `.local/` 数据均应留在受控环境中。室内投稿默认私有，通过审核也不会自动公开。仓库中的室内模板经过单独授权与脱敏处理。

## 来源与许可

- [Sculta 0.4.7](https://github.com/wrong-nebula/sculta/tree/v0.4.7) 使用 GPL-3.0-or-later。构建产物包含上游 WASM、SDK、许可与源码获取说明，详见 [Sculta 轻量共建](docs/sculta.md)。
- 校园模型源自 [liwenyu2002/zgca-campus-3d](https://github.com/liwenyu2002/zgca-campus-3d/tree/9ef998432e31c551c5e43614bd0ea165424a1add)。校园场景、地标、配图与 C2 扩展来自 [CampusGames/map-zgca v1.1.0](https://github.com/CampusGames/map-zgca/tree/39f4896f9798a667df7c3e85da68978b880d91c7)，共享渲染器来自 [CampusGames/campus-games](https://github.com/CampusGames/campus-games/blob/main/src/view/renderer.js)。
- 参见 [Campus Games 许可](src/maps/LICENSE)、[原作与适配署名](src/maps/zgca/CREDITS.md)及[素材来源与第三方许可](src/maps/zgca/model/CREDITS.md)。上游代码许可不自动覆盖模型、照片、标识和其他第三方素材。复用或再分发前请核对各项授权。
