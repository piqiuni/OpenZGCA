# Windows 发布与运维

发布包面向 Windows、PowerShell 7 和 Node.js 24。前端和 API 由一个 Node 进程提供。服务器无需安装开发依赖、Blender 或 GPU 驱动。GitHub Pages 仅能托管静态页面，无法独立提供登录、任务和附件服务。

## 制作发布包

在源码仓库根目录运行以下命令。构建机还需有支持 ZIP 的 Windows `tar.exe`。

```powershell
npm ci
node tools/release.js
Get-FileHash .\release\OpenZGCA-0.1.0.zip -Algorithm SHA256
tar.exe -tf .\release\OpenZGCA-0.1.0.zip
```

脚本在全新的临时目录构建，成功后更新同名 ZIP，保留工作区的 `dist`。如需保留旧版本，请先归档旧包和对应摘要。核对清单中的 `dist`（含公开模板、教程、周边、行人、工位及已核准游戏资源）、`server`（含 `redact_media.py`）、服务端运行时依赖的 `src` 模块及底模贴图、`tools/extract_base_scene.mjs`（已打包为单文件，无需 `node_modules`）、`docs`、`licenses`（含 `THIRD_PARTY_NOTICES.md` 及各依赖/引擎/素材许可）、`LICENSE`、`package.json` 和 `README.md`。若需启用 `/api/scene-base` 实时底模提取和附件自动人脸/EXIF 脱敏，服务器须安装 Python 3 与 `numpy`、`opencv-python-headless`、`Pillow`。公开包包含获准复用的脱敏模板。提交记录、`.local`、`.env`、私人室内工程、测试与其他开发工具均不随公开包交付。`OPENZGCA_INCLUDE_INDOOR=1` 会额外打包 `public/dorm/room.glb`，仅限内部调试。发布包内的 Blender 示例以 `blender` 在 PATH 中、`OPENZGCA_DORM_SOURCE` 指向本机工程为前提。

## 安装与本机验证

在服务器核对 ZIP 的 SHA-256 与构建机记录一致，解压到新的版本目录。初次试运行使用未设置公开模式变量的本机终端。

```powershell
Expand-Archive -LiteralPath .\OpenZGCA-0.1.0.zip -DestinationPath .\OpenZGCA-0.1.0
Set-Location .\OpenZGCA-0.1.0
node server/start.js
```

访问 `http://127.0.0.1:4173/` 验证三维画面。关闭试运行进程后再启动正式服务。本机模式只供单机体验，禁止将此模式通过反向代理对外开放。

## 网页共建服务

需要访客 Cookie 与用户名账号时，在同一发布包中运行：

```powershell
$env:OPENZGCA_MODE = 'community'
$env:HOST = '127.0.0.1'
$env:PORT = '4173'
node server/start.js
```

也可在源码或已包含 npm 脚本的环境中运行 `npm run start:community`。该模式只接受回环连接和固定站点 Host，仍须放在保留原始 `Host` 的 HTTPS 反代后，并继续限制请求大小、并发与频率。它使用 `.local/community/`，与 GitHub OAuth 使用的 `.local/public/` 完全分开。旧反代仍指向 `4188` 时，把 `PORT` 设为 `4188` 即可平滑切换；随后停止原 Vite 进程，再启动本服务。

## GitHub 公开服务

1. 准备独立域名和有效的 HTTPS 证书。将站点部署在域名根路径，反向代理保留原始 `Host`，把所有请求转发到 `127.0.0.1:4173`。仅开放 HTTPS，HTTP 重定向到 HTTPS。不要将应用根目录或 `.local` 映射为静态目录。禁止缓存 `/api/` 和 `/auth/`，避免将请求参数、Cookie、OAuth 回调码写入访问日志。
2. 注册 GitHub OAuth App。若站点为 `https://campus.example.org`，主页填写该地址，回调填写 `https://campus.example.org/auth/github/callback`。在服务管理器中注入 `GITHUB_CLIENT_ID` 和 `GITHUB_CLIENT_SECRET`。密钥不得放入源码、前端构建变量、发布包或命令行历史。
3. 用低权限服务账户运行，工作目录设为解压根目录。给它读取程序文件和写入持久化 `.local` 的权限。当前是单实例文件存储，同一份数据只允许一个 Node 进程写入。配置故障重启和磁盘余量告警。
4. 按实际域名和审核员的 GitHub 登录名替换下列示例。服务管理器需保存相同的进程环境。`OPENZGCA_ORIGIN` 只填 HTTPS 源，不含路径、查询参数或尾部斜杠。

```powershell
$env:OPENZGCA_PUBLIC = '1'
$env:OPENZGCA_ORIGIN = 'https://campus.example.org'
$env:OPENZGCA_REVIEWERS = 'reviewer-one,reviewer-two'
$env:HOST = '127.0.0.1'
$env:PORT = '4173'
node server/start.js
```

上传请求上限为 256 MiB，包含表单开销。代理需配置相应请求体上限和上传超时，同时限制并发与提交频率。建议在开放投稿前制定附件保留期、撤回渠道和隐私审核流程。
- 普通上传的图片与视频仅上传者本人和审核员可访问。安装 Python 3、`opencv-python`、`Pillow` 后，入库时只对检测到的人脸打码、剥离图片 EXIF 定位信息并去除视频音轨。可通过 `OPENZGCA_PYTHON` 指定解释器。失败时任务附件标记为待人工复核，示例草稿拒绝入库。管理员通过本机 `/?community=guest#examples` 为指定案例单独上传授权素材，确认后公开，随时可撤下。
- **室内模型暂不对外开源**：室内任务（工位、宿舍、楼宇室内等）的模型与附件仅上传者本人和审核员可见，审核通过后只做内部归档，不对外公开展示或开放下载。

## 上线检查

- 从未登录的终端执行 `Invoke-RestMethod 'https://campus.example.org/api/me'`，确认 `login` 为空、`local` 和 `reviewer` 均为 `false`。若仍处于本机模式，立即关闭公开入口。
- 在桌面和手机上测试校园加载、地标切换、宿舍模型及渲染图。验证登录、登出、普通用户与审核员角色，确认代理只提供公开静态资源和受控接口。
- 用无敏感信息的测试任务走通认领、附件上传、退回、再次提交和审核。检查匿名用户无法获取私有附件，公开的模型与批准版本对应。重启后验证任务和附件仍可读取。
- 核对地图、模型、宿舍演示和贴图的公开授权、署名及许可。制作 ZIP 不会自动部署或授予再分发权。

## 持久化、备份与回滚

本机试验数据在 `.local/`，正式数据单独使用 `.local/public/`。上线前将正式目录挂接到持久磁盘，或在切换版本时停机迁移。不要把单机数据直接复制到正式目录。

停机后使用随包提供的备份工具。它会按模式选择全部持久化数据，生成文件大小和 SHA-256 清单，检查 JSON 与附件引用，并拒绝直接覆盖已有目录。

```powershell
$backup = Join-Path $env:OPENZGCA_BACKUP_ROOT 'openzgca-public-20261218'
node server/backup.js backup --mode public --data-dir .local/public --output $backup
node server/backup.js verify $backup
$restore = Join-Path $env:OPENZGCA_RESTORE_ROOT 'public'
node server/backup.js restore $backup --target $restore
```

网页共建模式把 `--mode` 和 `--data-dir` 改为 `community` 与 `.local/community`。备份包含任务、空间与纠错图片、认领、示例素材、楼层预览、工位数据，以及账号或工位方案等该模式实际使用的文件；`sessions/`、未发布草稿和临时文件排除在外。快照应放在独立的受限加密存储中，并定期恢复到新目录执行启动检查。完整清单、恢复步骤和存储迁移阈值见[运行模式、数据与质量门禁](operations.md)。

升级前保留旧包和数据快照，停旧进程，连接持久数据，再启动新版本。若需回滚，停止新进程，保留故障现场数据，将旧包与对应的数据快照配套恢复。回滚快照会丢失其后新增的投稿，切换前核对并保全这些增量。
