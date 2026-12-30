# 运行模式、数据与质量门禁

本文件记录 OpenZGCA 当前的运行边界。开发服务器只用于开发；需要长期运行的服务统一从 `server/start.js` 启动。

## 运行模式

| 模式 | 启动方式 | 数据目录 | 身份与权限 |
| --- | --- | --- | --- |
| 本机单用户 | `npm start` 或 `node server/start.js --mode=local` | `.local/` | 固定本机用户，同时拥有审核权限；只允许回环访问 |
| 网页共建 | `npm run start:community` | `.local/community/` | 访客 Cookie、用户名账号；本机 `?community=guest` 可审核 |
| GitHub 公开发布 | 设置 `OPENZGCA_PUBLIC=1` 和 OAuth 配置后运行 `npm start` | `.local/public/` | GitHub OAuth；审核员由 `OPENZGCA_REVIEWERS` 指定 |

网页共建模式仍需部署在保留原始 `Host` 的 HTTPS 反向代理后，只监听回环地址。其静态资源白名单、Host/Origin 检查、访客身份和账号逻辑与 Vite 中的调试入口共用同一实现。`npm run dev` 不再作为生产启动方式。

`OPENZGCA_MODE` 与 `--mode=` 都可以选择 `local`、`community` 或 `public`，同时设置不同值会拒绝启动。旧配置 `OPENZGCA_PUBLIC=1` 仍选择公开模式。

## 持久化数据

三种模式必须使用不同数据目录，不能把 `.local/community/` 与 `.local/public/` 合并。

| 内容 | 路径 |
| --- | --- |
| 任务、版本、审核状态 | `tasks.json` |
| 投稿附件、模型和影像 | `files/` |
| 空间提案、修订和评审记录 | `spaces.json`、`space-images/` |
| 认领与授权摘要 | `claims.json` |
| 单独授权的公开示例素材 | `example-media/` |
| 已发布的简化楼层预览 | `floor-previews/` |
| 工位号与楼层关系 | `desks.json` |
| 社区账号与哈希会话 | `accounts.json` |
| 私人工位方案 | `desk-designs/` |

GitHub OAuth 的 `sessions/`、未发布草稿、临时文件、测试输出和构建目录不进入数据备份恢复流程，恢复后重新登录即可。`accounts.json` 中的验证值和会话摘要属于敏感材料，应与其他私人附件一起存放在加密磁盘或受控存储中。

## 备份与恢复

备份服务停止后再复制。JSON 索引与附件之间没有跨文件事务，运行中复制可能得到不一致的组合。
下面的示例先设置 `OPENZGCA_BACKUP_ROOT`、`OPENZGCA_RESTORE_ROOT`；独立数据盘可再设置 `OPENZGCA_DATA_DIR`。

```powershell
# 网页共建数据
$backup = Join-Path $env:OPENZGCA_BACKUP_ROOT 'openzgca-community-20261218'
npm run data:backup -- --mode community --data-dir .local/community --output $backup

# 独立公开服务
$backup = Join-Path $env:OPENZGCA_BACKUP_ROOT 'openzgca-public-20261218'
npm run data:backup -- --mode public --data-dir $env:OPENZGCA_DATA_DIR --output $backup

node server/backup.js verify $backup
$restore = Join-Path $env:OPENZGCA_RESTORE_ROOT 'public'
node server/backup.js restore $backup --target $restore
```

- 备份目录必须尚不存在；工具先生成临时目录，完整复制并校验后才改名为目标目录。
- `manifest.json` 记录模式、应用版本、全部文件的大小与 SHA-256；`manifest.sha256` 用于发现清单损坏。
- 恢复前先验证全部文件，目标也必须是新目录。验证通过后停机切换目录，不直接覆盖在线数据。
- 校验还会检查任务附件、空间图片和示例素材的引用是否齐全。发现损坏时保留原备份供排查，不自动修补。
- `preview-drafts/` 可由受信工程重新生成，默认不备份。`floor-previews/` 决定公开预览是否生效，属于备份范围。

## 存储迁移阈值

当前元数据继续保存在进程内串行写入并原子替换的 JSON 文件中。这套实现适合单实例和小数据量，但每次写入都会重写整个索引，不能跨进程协调，也不能把 JSON 与附件作为一个事务提交。

在真实字段形状下出现以下任一情况时，再拆分存储接口并评估 SQLite WAL：

- 预期峰值写入下，元数据变更的 p95 持续超过 200 ms；线上 p95 超过 300 ms。
- 任务或空间达到数千条、元数据达到数 MB，且耗时明显随文件增长。
- 需要多进程写入、跨任务与空间事务、复杂查询或独立追加式审核日志。

迁移只覆盖任务、空间、认领和审核等元数据，大附件继续使用文件系统或对象存储。当前规模尚未证明必须迁移。

## 质量门禁

```powershell
npm test
npm run check
```

- `npm test` 运行服务端和纯 Node 工具测试，数据均写入临时目录。
- `npm run check` 还会执行生产构建、两种生产入口的真实进程启动冒烟，以及干净临时构建的包体预算检查。
- 构建后使用 Chrome 和 Python Playwright 运行 `python tools/check_startup_perf.py`，加 `--mobile` 模拟手机视口。默认启动临时回环服务，每组用新浏览器上下文首次访问，再用同一上下文回访。Linux CI 将三组中位数写入运行摘要，检查首屏脚本传输不超过 480 KiB、回访脚本传输为零、校园细节晚于首帧加载。耗时只作趋势参考。传入公网首页 URL 时不启动服务，也不应用本地传输预算。
- GitHub Actions 在 Windows 和 Linux 运行核心门禁，并在 Windows 构建发行包。
- 浏览器、打印和 Blender 验收继续使用 `tools/check_*.py`，需要额外安装 Chrome、Playwright、Pillow 等环境，不并入默认快速门禁。
- 运行 `python tools/check_c3_update.py`，验证 Blender 工具用旧回执绑定原任务、不新增任务，并保持任务和资产 ID 不变。
