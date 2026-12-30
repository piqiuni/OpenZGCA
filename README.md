# OpenZGCA · 北京中关村学院三维校园

[在线漫游](https://openzgca.resha.top/) · [共建地图](https://openzgca.resha.top/#spaces/zone-c) · [定制工位](https://openzgca.resha.top/#desk) · [查看案例](https://openzgca.resha.top/#examples) · [3D 打印](https://openzgca.resha.top/#print/zone-c)

OpenZGCA 是一个由个人发起的校园三维共建项目，非学院官方网站。你可以在浏览器里逛校园、布置自己的工位，也可以从一张桌子、一段走廊开始，逐步补齐校园模型。

[![OpenZGCA 校园三维鸟瞰，点击进入在线漫游](src/maps/zgca/preview.webp)](https://openzgca.resha.top/)

校园场景覆盖 C 区、D 区和海淀大悦城等周边地点，收录 17 个地标。C 区 7 栋楼共标出 34 个地上楼层。楼层轮廓可用于定位，室内空间仍在逐步重建。部分道路、尺寸和建筑形态来自估算。

## 布置自己的工位

从[单工位或三联排](https://openzgca.resha.top/#desk)开始，调整桌面配色、椅子和柜子的位置，再从 36 种物品里选键盘、耳机、书本或摆件。三联排的每个座位都能独立摆放物品。椅子和两块屏幕来自审核过的新资产，可调椅座升降与旋转、椅背后仰、头枕俯仰、扶手高度，以及横屏/竖屏的转向、升降与俯仰。

[![三联排工位模板渲染图，点击开始定制](src/examples/desk-row3-hero.webp)](https://openzgca.resha.top/#desk)

访客可以在当前浏览器保留草稿。注册用户可保存最多 30 套私人方案，换设备后从「我的工位」打开。保存方案不会发布到地图。要带走模型，可以导出 GLB。要贡献给校园，可以单独提交审核。

## 参与共建

1. 在[共建地图](https://openzgca.resha.top/#spaces/zone-c)选点，进入「模型共建」或「模型纠错」。Codex 先核对已有公共模板，再用 Blender 建模、渲染并导出 GLB。也可以复制楼栋或楼层的共建提示词。
2. 提供有权使用的照片或视频，说明位置和已知尺寸。看不清的区域留空。室内预对齐可生成[本机对齐图](docs/merging.md)，但上传后的网页校准仍是最终确认。
3. 核对渲染图与原片清单，回复「同意上传 本次版本码」。默认随模型私密提交本次指定的照片和视频，供内部审核和 AI 精修。也可要求只交模型。
4. 上传后打开 Codex 返回的短时校准链接，确认位置、朝向、比例和高度，模型才会进入审核。新版认领提示词包含一次性授权，投稿自动关联至认领人；只有未关联的旧版或独立投稿需要导入私密回执。
5. 已有投稿可直接用旧回执更新原任务：运行 `python contribute.py update --receipt <旧回执> --approved-version <新版本码> --changes "改动说明"`。工具会先绑定原任务身份再提交新版本，不重新创建工位或资产；第一次绑定后要保留工具目录中的私密身份文件。
6. 独立家具、设施、工位、建筑或通用部件可在「上传为模板」提交新模板候选。官方 Blender 工具包也提供专用流程：用 `prepare --template-candidate --template-title … --template-category … --template-description …` 完成本机验收，再以 `upload-template --approved-version … --reuse-consent` 单独确认公开复用后投稿。候选不会立即公开，须经审核员确认隐私、来源和授权后才会进入模板列表。

完整的上手流程（三种共建模式、`extract-base` 提取底模、`patch.json` 与 `interaction.json`、`validate`/`verify-views`、网页三维校准和命令速查）见[共建完整教程](docs/co-building-tutorial.md)，站内版在 [#tutorial](https://openzgca.resha.top/#tutorial)。

| 可下载的工具和模板 | 适用场景 |
| --- | --- |
| [Blender 工具包](https://openzgca.resha.top/templates/asset-v1.zip) | 用 Blender 和 Python 生成工程、GLB、预览和版本码，支持室内私有投稿 |
| [单工位](https://openzgca.resha.top/templates/desk-single.zip) · [三联排](https://openzgca.resha.top/templates/desk-row3.zip) | 在 `editable/template.blend` 中独立调整家具、设备与隔板 |
| [C3 宿舍](https://openzgca.resha.top/templates/c3-dorm-v1.zip) | 编辑脱敏参考户型，未绑定实际房号或楼层 |

在 [三维打印中心](https://openzgca.resha.top/#print-hub) 组合学院沙盘、制作宿舍铭牌或载入定制工位，设置最长边并导出 STL 或 3MF。切片时按毫米核对尺寸和薄壁，详见 [3D 打印说明](docs/3d-print.md)。

## 本地运行

准备 Git、Node.js 24 和支持 WebGL 2 的浏览器。浏览校园、编辑工位和运行网站无需安装 Blender。以 Windows PowerShell 7 为例，执行以下命令。

```powershell
git clone https://github.com/piqiuni/OpenZGCA.git
Set-Location OpenZGCA
npm ci
npm run dev
```

打开 <http://127.0.0.1:4188/>。开发服务默认进入网页共建调试，数据写入 `.local/community/`；按下方生产入口启动时数据目录与身份规则保持不变。设置 `$env:OPENZGCA_GUEST='0'` 后重新启动 Vite，可改用只写 `.local/` 的本机单用户模式。线上账号与投稿不会同步到本机。请勿直接将本机审核模式暴露到公网。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行服务端和工具测试 |
| `npm run check` | 依次运行测试、构建、生产入口冒烟和包体预算 |
| `npm run build` | 用 Vite 构建前端到 `dist/` |
| `npm start` | 构建后启动 Node.js 服务，打开 <http://127.0.0.1:4173/> |
| `npm run start:community` | 生产方式启动网页共建服务，身份与权限见[运行说明](docs/operations.md) |
| `npm run release` | 在 Windows 生成独立运行包，解压后用 `node server/start.js` 启动 |

GitHub 的 Download ZIP 提供源码，需要安装依赖。独立运行包已包含构建产物。登录、附件、保存方案和审核依赖服务端，纯静态托管只能提供部分功能。部署前请阅读[发布与运维](docs/release.md)及[共建操作与数据管理](docs/community.md)。

## 贡献代码与模型

欢迎通过 [Issues](https://github.com/piqiuni/OpenZGCA/issues) 报告问题或提出改进，通过 Pull Request 提交代码。涉及界面时请附上脱敏截图和复现步骤。前端基于 Three.js 和 Vite，位于 `src/`，接口与文件存储位于 `server/`，Blender 模板和检查工具位于 `tools/`。

| 你想做的事 | 对应文档 |
| --- | --- |
| 添加楼层、登记工位、修正位置 | [分层共建地图](docs/spaces.md) |
| 试玩 12 种游戏模板，创建校园小游戏 | [Play 游戏开发指南](docs/play-games.md) |
| 编辑部件、预览和更新模型 | [Blender 制作约定](docs/blender.md) |
| 保留未知区域、拆分模块、记录对齐锚点 | [局部重建与合并](docs/merging.md) |
| 调整网页模型、坐标与材质 | [Web 交付约定](docs/web.md) |
| 核对运行模式、全量备份与恢复 | [运行模式、数据与质量门禁](docs/operations.md) |
| 设计可追溯的来源、许可与审核证据 | [可追溯资产元数据](docs/provenance.md) |
| 对接 Codex、Blender 和管理流程 | [贡献与校准 API](docs/api.md) |
| 判断贡献走 PR 还是网站 | [参与 OpenZGCA](CONTRIBUTING.md) |

**请勿把私人素材发到公开的 Issue 或 Pull Request。** 现场原片、工位名册、真实门牌、屏幕内容、回执和 `.local/` 数据均应留在受控环境中。室内投稿默认私有，通过审核也不会自动公开。仓库中的室内模板经过单独授权与脱敏处理。

## 来源与许可

- 校园模型源自 [liwenyu2002/zgca-campus-3d](https://github.com/liwenyu2002/zgca-campus-3d/tree/9ef998432e31c551c5e43614bd0ea165424a1add)。校园场景、地标、配图与 C2 扩展来自 [CampusGames/map-zgca v1.1.0](https://github.com/CampusGames/map-zgca/tree/39f4896f9798a667df7c3e85da68978b880d91c7)，共享渲染器来自 [CampusGames/campus-games](https://github.com/CampusGames/campus-games/blob/main/src/view/renderer.js)。
- 参见 [Campus Games 许可](src/maps/LICENSE)、[原作与适配署名](src/maps/zgca/CREDITS.md)及[素材来源与第三方许可](src/maps/zgca/model/CREDITS.md)。上游代码许可不自动覆盖模型、照片、标识和其他第三方素材。复用或再分发前请核对各项授权。
