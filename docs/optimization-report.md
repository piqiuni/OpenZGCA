# OpenZGCA 优化报告

按轮次记录基线、改动与复测数据。所有指标由 `python tools/eval_round.py --label <Rxx> --out <json>` 产出（只读，不改 GLB / tasks.json，不触发 vite build）。

## Round 01 — 基线审计（未做任何优化）

测量环境：Windows，Chrome（SwiftShader），本机 `http://127.0.0.1:4188`（live server，R02–R04 代码**尚未**上线）与公网 `https://openzgca.resha.top`（Cloudflare 隧道）。

### 1. 基线指标

| 维度 | 指标 | R01 基线 |
|---|---|---|
| 包体 | 入口 JS `index-B7-iK70P.js` | 62,721 B raw / 25,727 B gzip / 21,492 B br（预算 30 KiB gzip） |
| 包体 | 入口 CSS | 6,446 B gzip / 5,720 B br |
| 包体 | 校园首屏 JS（10 个脚本） | 1,129,196 B raw / 365,744 B gzip（≈357.2 KiB，预算 365 KiB，余量仅 ≈0.8 KiB） / 308,562 B br（≈301.3 KiB，预算 310 KiB） |
| 包体 | `dist/assets` 文件数 | 5,481（含大量历史哈希残留，如 `world-panel-*.js` 数十份） |
| 启动（临时本地服务，2 轮中位数） | cold home / details | 4,387 ms / 6,539 ms（首轮 6,415 ms 含 JIT/磁盘冷启动，次轮 2,359 ms） |
| 启动 | warm home / details | 2,239 ms / 3,704 ms |
| 启动 | cold / warm JS transfer | 311,562 B / 0 B（预算 ≤ 327,680 B） |
| 启动 | cold build_ms / render_ms | 2,580 / 1,243 ms（warm 1,642 / 297 ms） |
| 社区 GLB（AS-51796306，公网） | 状态 / 体积 | 200，8,839,272 B（≈8.43 MiB），**无压缩**（Content-Encoding 空） |
| 社区 GLB | 头 | `Cache-Control: no-store`，无 ETag，无 Accept-Ranges，`Content-Disposition: attachment; filename*=UTF-8''model.glb`，`Content-Type: model/gltf-binary` |
| 社区 GLB | 冷 / 热 / Range 请求耗时 | 20,434 ms / 3,341 ms / 2,895 ms（`Range: bytes=0-63` 仍返回 200 + 整包 8.84 MB） |
| 社区 GLB | 条件请求 | 无 ETag，无法做 If-None-Match |
| 社区 GLB | Playwright 到 `dataset.models==="1"` | 7,714 ms（首帧 canvas 4,745 ms；GLB 资源 start 5,327 ms，下载 2,103 ms） |
| 社区 GLB（本机 4188） | 状态 | **404**（见 BUG-01），`dataset.models` 永不为 1（超时） |
| CDP 运行时（公网） | JSHeapUsed / Nodes | 29.25 MB / 945 |
| CDP 运行时（本机） | JSHeapUsed / Nodes | 29.18 MB / 940 |
| 空闲 2 s 静止 | rAF 回调 / WebGL draw call | 0 / 0（本机与公网一致，空闲无重绘，**已达标**） |
| Orbit 拖拽（24 步） | 帧时间 avg / p95 / max（公网） | 31.7 / 40.3 / 41.7 ms（≈31.6 fps，SwiftShader 软渲染） |
| Orbit 拖拽 | 帧时间 avg / p95 / max（本机） | 31.3 / 57.7 / 59.3 ms |
| 第一人称步行（按住 W 1.2 s） | 帧时间 avg / p95 / max（公网） | 8.9 / 15.6 / 17.1 ms |
| 第一人称步行 | 帧时间 avg / p95 / max（本机） | 22.7 / 67.3 / 313.7 ms（含首次进入 walk 懒加载抖动） |
| 拖拽期间 draw call | 24 步拖拽 draw 数（公网） | 28,275 次（≈ 543/帧，数据量大，可作为合批/实例化目标） |

### 2. GLB 只读结构检查

| 项目 | AS-51796306 社区模型 | `public/dorm/c3-public.glb` | `public/templates/meeting-c8.glb` |
|---|---|---|---|
| 文件体积 | 8,839,272 B | 3,907,480 B | 3,498,008 B |
| node / mesh / primitive | 78 / 76 / 134 | 195 / 195 / 195 | 285 / 259 / 263 |
| material / texture / image | 43 / 4 / 4 | 8 / 10 / 5 | 30 / 3 / 3 |
| 用到的扩展 | `KHR_materials_transmission` | 无 | `KHR_materials_emissive_strength` |
| metallic>0 材质数 | 9（0.12–0.35 起） | 1（0.78，粗糙度 0.26） | 3（0.82 / 0.45 / 0.22） |
| alphaMode（OPAQUE/MASK/BLEND） | 42 / 1 / 0 | 8 / 0 / 0 | 18 / 0 / 12 |
| doubleSided 材质 | 40 / 43 | 8 / 8 | 30 / 30 |
| 薄平水平 mesh（高<0.04 m，y∈[-0.05,0.35]） | **16** | 5 | 1 |
| `Boom_C9` / `Boom_C5` 节点 | **均存在** | 不存在 | 不存在 |

AS-51796306 薄平 mesh 示例：`EntrySubbase`（6.55×4.24 m，y∈[-0.015, 0.016]，厚 0.031）、`CurbEdging_East`（39.3×6.2 m，y 0.019–0.020，厚仅 0.001 m）、`CurbEdging_West`、`Landing` / `Landing_2`（y 0.033–0.046）——与地面（y≈0）间距 ≤ 2 cm，深度缓冲下存在 z-fighting 风险。`c3-public.glb` 的 5 个薄平件多为厨房柜体底板/脚（非地面叠层）。`meeting-c8.glb` 的 `Seal`（3.96 m 长、厚 0.027、y 0.0025–0.0295）贴地。

### 3. 路由巡检（console / pageerror / HTTP≥400）

| 路由 | 本机 4188：HTTP≥400 | console error | pageerror | 公网：HTTP≥400 / console / pageerror |
|---|---|---|---|---|
| `#campus` | 3（`/api/me` `/api/tasks` `/api/spaces` 均 404） | 3 | 0 | 0 / 0 / 0 |
| `#world` | 3（同上） | 3 | 0 | 0 / 0 / 0 |
| `#spaces` | 3 | 3 | 0 | 0 / 0 / 0 |
| `#tasks` | 3 | 3 | 0 | 0 / 0 / 0 |
| `#desk` | 1（`/api/me`） | 1 | 0 | 0 / 0 / 0 |
| `#c3-dorm` | 1 | 1 | 0 | 0 / 0 / 0 |
| `#print-hub` | 1 | 1 | 0 | 0 / 0 / 0 |
| `#studio` | 3 | 3 | 0 | 0 / 0 / 0 |
| `#play` | 1 | 1 | 0 | 0 / 0 / 0 |
| `#lab` | 1 | 1 | 0 | 0 / 0 / 0 |

公网 10 个路由均为 0 错误；本机直访 4188 每个路由至少 1 个 404（`/api/me`），共 20 个 404 响应 / 20 条 console error，全部由 BUG-01 引起；无 pageerror。

### 4. Bug / 缺口清单（R01 发现）

| ID | 严重度 | 现象 | 证据 | 负责轮次 |
|---|---|---|---|---|
| BUG-01 | 高 | 直接访问 `http://127.0.0.1:4188/` 时 `/api/me`、`/api/tasks`、`/api/spaces`、`/api/files/*` 全部 404（loopback 分支只放行 `/api/community/*`、`print-transfer`、校准） | 本机 10 路由均有 404；社区 GLB 本机 404，`dataset.models` 永不为 "1" | R02（infra-loader 已修，待上线复测） |
| BUG-02 | 高 | 社区 GLB（8.84 MB）无压缩传输 | 公网 `Content-Encoding` 为空，传输 8,839,272 B | R03（已实现，待上线复测） |
| BUG-03 | 高 | 已审核公开模型 `Cache-Control: no-store`、无 ETag，重复访问需重新下载 8.8 MB；条件请求不可用 | 公网热请求仍 8,839,272 B / 3.3 s | R03（待上线复测） |
| BUG-04 | 中 | GLB 不支持 Range（`Accept-Ranges` 缺失，`bytes=0-63` 返回 200 全量）；`Content-Disposition: attachment` 用于内联加载 | Range 探针 | R02/R03 |
| BUG-05 | 中 | 公网冷拉取 GLB 20.4 s、到 `models=1` 7.7 s（Playwright 内），隧道上大文件体验差 | 见基线表 | R03 + 模型瘦身 |
| GLB-01 | 中 | AS-51796306 有 16 个距地 ≤ 5 cm 的薄平水平 mesh，其中 `CurbEdging_*` 厚 0.001 m 且与 `EntrySubbase`（y -0.015~0.016）、`Landing`（0.033~0.046）近共面叠放 → z-fighting 风险 | 结构检查 | 模型/渲染轮次（polygonOffset 或抬高 ≥ 2 mm） |
| GLB-02 | 中 | AS-51796306 43 个材质、40 个 doubleSided；metallic>0 的 9 个材质未配环境贴图时会偏暗；`KHR_materials_transmission` 在 SwiftShader/移动端开销大 | 结构检查 | PBR/材质轮次 |
| GLB-03 | 低 | `meeting-c8.glb` 12/30 材质为 BLEND（透明排序/过绘风险），30/30 doubleSided；`c3-public.glb` 8/8 doubleSided | 结构检查 | 材质轮次 |
| GLB-04 | 信息 | `Boom_C9`、`Boom_C5` 节点存在于 AS-51796306（可用作 interactionSchema 目标）；另两个 GLB 不含 | 结构检查 | 交互轮次（需保持节点名不变） |
| PERF-01 | 中 | 校园首屏 JS gzip 357.2 KiB，距预算 365 KiB 仅余 ≈0.8 KiB；br 301.3 / 310 KiB | bundle | 任一增加首屏依赖的轮次需关注 |
| PERF-02 | 低 | 冷启动 home 4.4 s 中位数（首轮 6.4 s），details 6.5 s；`build_ms` 2.6 s 占大头 | startup | 启动轮 |
| PERF-03 | 低 | 拖拽 24 步 ≈ 28k draw call（≈543/帧），SwiftShader 下 ≈ 31 ms/帧 | CDP | 渲染轮（合批/实例化/LOD） |
| OPS-01 | 低 | `dist/assets` 积累 5,481 个文件（旧哈希构建产物未清理），部署体积与排查成本 | dist | 构建轮 / 运维 |
| OK-01 | — | 空闲 2 s：rAF 回调 0、draw call 0（按需渲染已生效，无空转 RAF） | CDP | 保持，回归防线 |
| OK-02 | — | 公网 10 路由 0 console error / 0 pageerror / 0 HTTP≥400 | 路由巡检 | 保持，回归防线 |

> 备注：`eval_round.py` 对 Orbit/步行帧时间使用 rAF 回调间隔；因渲染为按需触发，空闲时无 rAF（正是 OK-01 的含义）。SwiftShader 软渲染数据只适合做轮次间相对对比，不代表真实 GPU 帧率。
>
> 复测规范：每轮在 `eval_round.py --label Rxx` 后与本表同口径对比；上线（build+重启）由 coordinator 完成后再测，否则 R02–R04 的服务端改动不会体现。

## Round 02–22 — 迭代改动与最终复测总览

覆盖全部 10 项目标（功能升级、加载提速、性能减负、第一视角/俯瞰视觉、UI/交互、基础底座、不改 `.glb`/`.blend` 的运行时资产修复、网站 Bug 修复、共建 E2E 测试、共建图文与视频教程）。

### 1. R01 基线 → R15 中期 / R22 最终定量对比

| 维度 | 指标 | R01 基线 | R15_mid | R22 最终 | 变化 / 结论 |
| --- | --- | --- | --- | --- | --- |
| 包体（`check:bundle`） | 入口 JS / CSS gzip | 25.7 / 6.4 KiB | 26.1 / 6.4 KiB | **26.1 / 6.4 KiB** | 预算 `<= 30 KiB` 达标 |
| 包体（`check:bundle`） | 校园首屏 10 脚本（gzip / br） | 357.2 / 301.3 KiB | 359.8 / 303.6 KiB | **359.8 / 303.7 KiB** | 预算 `<= 365 / 310 KiB` 达标（新能力均懒加载） |
| 冷/暖启动（`check_startup_perf.py`） | 冷 JS 传输量 | 311,562 B | 313,897 B | **314,024 B** | 预算 `<= 327,680 B` 达标 |
| 冷/暖启动 | 冷 `home_ms` / 次轮 | 4,387 ms（次轮 2,359 ms） | 3,656 ms | 4,882 ms 中位数（**次轮 2,582 ms**） | 含本机 JIT/磁盘冷热波动，次轮稳定 ~2.5 s |
| 冷/暖启动 | 暖 `home_ms` / 传输 | 2,239 ms / 0 B | 2,230.5 ms / 0 B | **2,388 ms / 0 B** | 缓存命中 `0 B` |
| 社区 GLB（AS-51796306） | 传输编码 / 体积 | 无压缩 / 8,839,272 B | `br` / **3,412,817 B** | `br` / **3,412,817 B** | **-61.4%** |
| 社区 GLB | 缓存 / ETag / Range | `no-store` / 无 / 200 全包 | `immutable` / `304` / `206` | **`immutable` / `304` (0 B) / `206` (64 B)** | `inline` + 32 MiB LRU 压缩缓存 |
| 社区 GLB | 公网冷下载 / 本机热读 | 20,434 ms / 404 | 10,100 ms / — | **9,401 ms / 14.0 ms** | 公网冷拉取 **-54.0%**；本机直访修复 |
| 运行时 CDP | 本机 `js_heap_used` | 29.18 MB | — | **25.19 MB**（R15 公网 13.75 MB） | 堆占用下降 |
| 运行时 CDP | 本机空闲 2 s（rAF / draw） | 0 / 0 | — | **0 / 0** | 按需渲染防线保持（公网末尾捕获 1 帧收尾 rAF） |
| 运行时 CDP | 本机 Orbit 拖拽 avg / p95 | 31.3 / 57.7 ms | 34.4 / 44.4 ms | **29.1 / 33.77 ms** | p95 明显收紧 |
| 运行时 CDP | 第一人称步行 avg / p95 | 本机 22.7 / 67.3 ms；公网 8.9 / 15.6 ms | 本机 12.04 / 26.5 ms | 公网 **9.78 / 18.37 ms** | 本机首帧偶发 SwiftShader 3s 着色器编译尖峰 |
| 路由巡检（10 路由） | 本机 4188 HTTP/console/page 错误 | **20 / 20 / 0** | **0 / 0 / 0** | **0 / 0 / 0** | **BUG-01 彻底修复** |
| 路由巡检（10 路由） | 公网 HTTP/console/page 错误 | 0 / 0 / 0 | 0 / 0 / 0 | **0 / 0 / 0** | 零回归 |
| 移动端（`390×844`） | 7 路由切换溢出 / 报错 | 未测 | 零溢出，偶发 `setting 'hidden'` | **零溢出 / 0 console / 0 pageerror** | 已修复 `src/cobuild-tutorial.js` 卸载竞态 |
| `/api/health` | 双端指标 | 3–4 字段 | 正常 | `publicModels: 9, openTasks: 4, compressionCacheBytes: 3412817` | 本机与公网一致 |

### 2. R02–R22 核心交付清单

- **R02–R04（交付与后端底座）**：回环直访只读 `/api/*`（严守 admin 仅 `/api/community/*` + `Origin`）；静态与媒体 RFC 9110 单段 Byte-Range `206`/`416`；`/tutorial/*` 加入公开白名单；公开 GLB 与底模 `immutable` + 弱 `ETag`/`304` + 32 MiB LRU `br`/`gzip`；JSON ≥256 B SHA-1 `ETag`/`304` 与 `src/api.js` `If-None-Match` 协商缓存；`server/*.test.js` 与 `tools/*.test.js` 全量通过。
- **R05–R12（加载、运行时资产修复、性能与视觉）**：前端并行预取 + 32 MiB GLB LRU 字节缓存；不改 `.glb`/`.blend` 前提下在 `parseContribution()` 中实施 `hardenContribution()`（sRGB、各向异性、镂空双面/透光、阴影、`polygonOffset` 消除 `CurbEdging_*` 共面 Z-fighting）；`light.js` 一次性 `64×32` 程序化天空 PMREM 环境贴图；按需懒加载 `src/view/gates.js`（`2.04 KiB gz`）驱动 `Boom_C9`/`Boom_C5` 铰链道闸交互（含 `E` 键与 `setCommunityTaskComparison`）；`draw()`/`overviewOrbit()` 向量复用、阻尼阈值停帧、`computeBoundingSphere()` 与临时贴图释放；抛物线 `flyToPlace()`、玻璃态步行状态胶囊与路缘台阶垂直平滑。
- **R13–R17（功能、UI、教程文档与站内 `#tutorial`）**：`Ctrl+K` / `Cmd+K` / `/` 全局快捷命令面板；任务详情 `#viewIn3d` 与 `#compareLiveBtn`（自动复位）；`#world` Esc 哈希同步修复与移动端零溢出；`docs/co-building-tutorial.md`（校准真实 `contribute.py` 参数，说明 `update` 与服务端 `evolve` 差异）；按需懒加载 `#tutorial` 教程中心（6 章节跳转 + 6 步可复制命令 + `AS-51796306` 案例卡片 + 卸载后视频 `error` 空引用修复）。
- **R18–R19（共建 E2E 全链路测试）**：`node tools/check_cobuild_e2e.mjs` 在隔离 `mkdtemp` 沙箱中 **9/9 PASS（16.7 s）**——覆盖回环只读、Cookie 与 `zone-c` 认领、`/api/scene-base`（`22.17 MB`→`br 7.24 MB`）、乱序分片上传、校准、`evolve` v2 + 新 Token（旧 Token `404`）、开放任务退回重提与审核、重叠 `sourceEdit` `409` 冲突、`immutable`/`304`/`206`、撤回失效 `404`。
- **R20–R21（直接渲染教学视频与审片返工）**：`tools/render_cobuild_video.py` 基于隔离沙箱实时录制并经 WebCodecs + `src/studio-muxer.js` 封装 MP4（`15,342,011 B`, `1280×720`, `30 fps`, `1740` 帧, `58.00 s`, `avc1.640028`, boxes `['ftyp', 'mdat', 'moov']`, SHA-256 前缀 `3834c6ec8401c44a`），同步落盘 `public/tutorial/co-building-tutorial.mp4`、`dist/tutorial/co-building-tutorial.mp4` 与 `docs/co-building-tutorial.mp4`。R21a 审片修复 3 项瑕疵（顶栏无遮挡、Ch3 命令双行缩进零溢出、Ch4 开场拉远机位），R21b 实测本机与公网 `HEAD 200` / `Range 206` / `#tutorial` `<video>` `readyState >= 3` / 章节跳转 `00:28` 与 `00:41` / 零报错。
- **R22（最终回归与数据红线核验）**：`npm run check` 全绿、托管 4188 服务已热重启并公网可达；`git status --short -- "*.glb" "*.blend"` 确认未修改任何模型文件；`.local/community/tasks.json` 共 15 条任务完好，`d0848cde-cfdd-4edb-8d9e-870f4cd70339`（`设施 · AS-51796306`）保持 `status: "done"`。

### 3. 遗留低优先级维护项

- `OPS-01`：`dist/assets` 仍保留 5,801 个历史哈希构建文件（未在本轮删除以避免影响正在服务的历史链接），后续可安排专项清理。
- `PERF-03`：Orbit 拖拽 SwiftShader 单帧 draw 数量较高，后续如需进一步提速可针对静态校园批次做实例化/合批评估。
- `UI-01`：首页 `#welcomeBanner` 快捷芯片在窄屏/1280 下会折行（3+1），非阻塞视觉细节。
