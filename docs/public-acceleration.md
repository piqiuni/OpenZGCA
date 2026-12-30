# 公网访问加速分析与实施方案

本文件基于对 `https://openzgca.resha.top/` 的真实链路探测与本轮端到端优化实测结果，给出从零成本配置调优到国内边缘加速的分级方案。

## 一、公网现状探测（2026-12-25 实测）

当前域名经 Cloudflare Anycast 接入，源站返回 `Cache-Control: no-cache`（HTML）和 `no-store`（`/api/*`）。

| 探测路径 | 节点 | 资源 | DNS | TCP | TLS | TTFB | 下载/总计 | 缓存状态 | 协议 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 中国直连 IPv6（`--noproxy`） | `LAX` | `/` HTML (4.8 KB br) | 19 ms | 270 ms | 578 ms | **2,944 ms** | 2,944 ms | `DYNAMIC` | HTTP/1.1 |
| 中国直连 IPv6（`--noproxy`） | `LAX` | `three-*.js` (180 KB br) | 25 ms | 233 ms | 488 ms | 1,990 ms | **3,410 ms**（52.8 KB/s） | — | HTTP/1.1 |
| 代理链路（Playwright） | `SJC` | `/` HTML (5.7 KB br) | 0 ms | 265 ms | 263 ms | 824 ms | 1,192 ms | `DYNAMIC` | HTTP/2 |
| 代理链路（Playwright） | `SJC` | 12 个首屏 JS chunk | — | — | — | 258–4,484 ms | ~4,494 ms | `HIT` | HTTP/2 |
| 代理链路（Playwright） | `SJC` | `/mark.svg` | — | — | — | **4,487 ms** | 4,496 ms | `REVALIDATED` | HTTP/2 |
| 代理链路（Playwright） | `SJC` | `/api/me`、`tasks`、`spaces` | — | — | — | 1,742–2,041 ms | — | `DYNAMIC` | HTTP/2 |

主要瓶颈拆解：

1. **HTML 每次回源**：`/` 返回 `Cache-Control: no-cache` 且未配置 Cloudflare Edge Cache Rule，直连首包 `2.944 s` 中有约 **`2.36 s`** 消耗在 `LAX -> 源站 -> LAX` 往返。
2. **跨境弱网与节点绕远**：大陆 IPv6 直连落到美国洛杉矶 `LAX`，即使边缘命中，单文件 `180 KB` 实测速度仅约 **`52.8 KB/s`**（下载耗时 3.41 s）。
3. **小文件无缓存头触发重校验**：`/mark.svg` 此前走 `no-cache`，导致 Cloudflare 每次执行 `REVALIDATED` 回源等待（实测 4.49 s）。
4. **额外第三方探测请求**：Cloudflare Web Analytics 自动注入的 `beacon` 与 `/cdn-cgi/rum` 在高 RTT 下产生额外并发流与连接竞争。

## 二、本轮代码与服务端优化对公网的直接收益

本轮优化已完成并经过本地生产构建验证：

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 校园首屏 JS（gzip） | 446.4 KiB | **334.8 KiB** | **-25.0%** |
| 校园首屏 JS（Brotli） | 448.1 KiB（运行时 q4） | **282.1 KiB**（构建期 q11） | **-37.0%** |
| 入口 JS（gzip） | 27.4 KiB | **24.2 KiB** | **-11.7%** |
| 首屏 CSS（gzip） | 6.3 KiB | **5.8 KiB** | **-7.9%** |
| 首屏预加载 JS 请求数 | 12 个 | **9 个** | **-3 个** |
| 首屏实际 JS 传输（含 HTTP 头） | ~455 KiB | **284.7 KiB** | **-37.4%** |
| 本地桌面冷/热首帧中位数 | 2,110 / 1,690 ms | **1,794 / 1,436 ms** | **-15.0% / -15.0%** |
| 本地移动冷/热首帧中位数 | 2,220 / 1,640 ms | **1,758 / 1,356 ms** | **-20.8% / -17.3%** |
| 首帧 WebGL 渲染阶段（`render_ms`） | ~1,042 ms | **418–456 ms** | **-56% ~ -60%** |
| `/mark.svg`、`/favicon.ico` 缓存 | `no-cache`（每次重校验） | `public, max-age=86400` | 消除回源 |
| 构建期预压缩 sidecar | 无（运行时压缩 + 48 MiB 内存缓存） | `.br`（q11/8/6）+ `.gz`（l9）直出 | 零 CPU / 零内存占用 |

关键改动包括：
- `vite.config.js` + `server/static.js`：构建期预压缩与直出、关闭小图 Base64 内联、缓存站点图标。
- `tools/ground-packing.mjs` + `ground-split.js`：将 `registered-ground.json` 拆为核心/延迟两层并改为 Zigzag-Varint 编码，外围 8,500+ 三角形随 `contextDeferred` 在首帧后加载。
- `marks.js`：4 张机构标识 WebP 移出 `siteCore.js` 并与 `campusSteps` 前两步并行解码。
- `lowerCourtDetails.js` / `teaDetails.js`：室内陈设与书法卷轴拆为独立文件延后至 `siteDetails`。
- `campus-walk.js` + `campus-walk.css`：改为按需加载，不阻塞首屏。
- `renderer.js`：生产构建关闭 `renderer.debug.checkShaderErrors`，消除 16 个着色器的同步 `getProgramInfoLog` 管线停顿。
- `main.js`：排除未引用的 `overview.webp`，缩略图 `IntersectionObserver` 延后至首帧就绪后注册。

## 三、分级公网加速方案对比

| 方案 | 预计国内冷启动 | 跨境/下载体验 | 成本 | ICP 备案 | 改造复杂度 | 适用阶段 |
| --- | ---: | --- | --- | --- | --- | --- |
| **现状（Cloudflare 未调优）** | 4.5–8.1 s | 约 50 KB/s，LAX 绕远 | 免费 | 无需 | — | 当前基线 |
| **Tier 0：Cloudflare 规则调优** | **2.5–3.8 s** | 消除 HTML 回源 2.36 s，降低并发等待 | 免费 | 无需 | 低（15 分钟） | **立即执行** |
| **Tier 1：亚太优化线路静动分离** | **1.5–2.2 s** | 香港/新加坡/日本 CN2/CMI 节点，带宽提升 5–20× | 低–中 | 无需 | 中（1–2 天） | **无备案最佳方案** |
| **Tier 2：国内 CDN / 北京同地域部署** | **1.0–1.4 s** | 国内节点就近访问，API 低延迟同城互通 | 低–中 | **必需** | 中（含备案周期） | **最终目标方案** |

### Tier 0：零成本立即执行（源站已内置 + Cloudflare 规则一键应用）

源站 `server/static.js` 现已内置完整的 Tier 0 边缘缓存与 103 Early Hints 响应头：

| 路径 | `Cache-Control`（浏览器） | `CDN-Cache-Control`（边缘） | 额外响应头 |
| --- | --- | --- | --- |
| `/`、`/index.html` | `no-cache`（`ETag` 304 校验） | `public, max-age=300, stale-while-revalidate=3600` | `Cloudflare-CDN-Cache-Control` + `Link`（仅入口 CSS/JS，`rel=preload`/`modulepreload`，带匹配 `crossorigin`） |
| `/mark.svg`、`/favicon.ico` | `public, max-age=86400, stale-while-revalidate=604800` | `public, max-age=604800, stale-while-revalidate=2592000` | — |
| `/dorm/*`、`/print/*`、`/desk-assets/*`、`/templates/*.(glb\|zip\|json\|txt)` | `public, max-age=600, stale-while-revalidate=86400` | `public, max-age=3600, stale-while-revalidate=86400` | — |
| `/assets/<name>-<hash>.*` | `public, max-age=31536000, immutable` | 沿用 `immutable` | 构建期 `.br`/`.gz` 直出 |
| `/api/*`、`/auth/*` | `no-store` | 无（严禁缓存） | — |

> HTTP `Link` Early Hints 仅推送入口 CSS 与入口 JS，不推送校园 3D chunk，避免 `#spaces`、`#c3-dorm` 等非校园路由被提前拉取 3D 资源。

可使用仓库内置的零依赖工具 `tools/cf-tier0.mjs` 查看、应用、刷新与校验 Cloudflare 配置（凭据仅通过环境变量传入）：

```powershell
# 1. 预览将要应用的 Cache Ruleset JSON 与 Zone Settings
node tools/cf-tier0.mjs plan

# 2. 幂等写入 [openzgca-tier0] 缓存规则并开启 Early Hints / HTTP/3 / 0-RTT / Smart Tiered Cache
$env:CF_ZONE_ID="<your-zone-id>"; $env:CF_API_TOKEN="<your-api-token>"
node tools/cf-tier0.mjs apply

# 3. 每次发布后仅精准刷新 HTML 入口（保留 /assets/* immutable 缓存）
node tools/cf-tier0.mjs purge

# 4. 只读检查线上响应头与 CF-Cache-Status
node tools/cf-tier0.mjs verify
```

控制台手动核对清单：
1. **Cache Rule 1**：`starts_with(path, "/api/") or starts_with(path, "/auth/")` -> `Bypass cache`。
2. **Cache Rule 2**：`path in {"/" "/index.html"}` -> `Eligible for cache`，`Edge TTL` 与 `Browser TTL` 均为 `Respect origin`（自动遵守 `Cloudflare-CDN-Cache-Control`）。
3. **传输加速特性**：开启 **HTTP/3 (with QUIC)**、**0-RTT**、**Smart Tiered Cache** 与 **Early Hints (103)**。
4. **按需关闭 Cloudflare Web Analytics 自动注入**：避免首屏被注入额外 `beacon` 脚本请求与 `/cdn-cgi/rum` 上报。
5. **确认压缩透传**：源站已直出预压缩 Brotli-11 sidecar，确认 Cloudflare 对已带 `Content-Encoding: br` 的响应直接透传。

### Tier 1：无 ICP 备案的亚太优化线路静动分离
- 将 `dist/`（含 `.br`/`.gz`）部署至面向大陆优化的海外/亚太边缘服务（如阿里云 ESA 全球/海外版、腾讯云 EdgeOne 国际版，或香港/新加坡/日本 CMI/CN2 静态节点）。
- 反代规则：
  - `/assets/*`、`/mark.svg`、`/favicon.ico`、`/dorm/*`、`/print/*`、`/templates/*`、`/desk-assets/*`：由亚太边缘就近返回（尊重源站 `Cache-Control`）。
  - `/`、`/index.html`：边缘短缓存（5–60 分钟），发布时刷新。
  - `/api/*`、`/auth/*`：**严禁缓存**，直连回源至社区源站。
- 在 **282.1 KiB** 首屏 JS 下，按亚太优化节点常见 200–500 KB/s 实际带宽测算，传输耗时可从 3.4–4.5 s 压至 **0.6–1.4 s**，总冷启动有望稳定落入 **2 秒左右**。

### Tier 2：有 ICP 备案（或校内域名）国内加速
- 优先选择北京/华北地域对象存储（OSS/COS）+ 国内 CDN 托管 `dist/`，或直接使用校内 `*.zgca` 域名部署。
- 若静态资源与 API 分离为独立域名（例如 `static.example.cn`），构建时使用 `vite build --base=https://static.example.cn/`，并在静态源配置响应头：
  - `Access-Control-Allow-Origin: https://openzgca.resha.top`（`index.html` 动态预加载使用了 `crossOrigin='anonymous'`）。
  - 保持 `/assets/*` 的 `Cache-Control: public, max-age=31536000, immutable` 及 `.br`/`.gz` 预压缩内容编码映射。

## 四、关键安全与架构约束（务必遵守）

1. **`Host` 与 `Origin` 强校验**：`server/guest.js` 会校验 `Host: openzgca.resha.top`（或 `OPENZGCA_GUEST_HOST`）与写入请求的 `Origin: https://openzgca.resha.top`。反向代理或 CDN 回源时**必须保留原始 `Host` 头**，否则会返回 `403`。
2. **访客/账号 Cookie 必须同源**：线上使用 `__Host-openzgca-guest` Cookie（强制 `Secure`、`Path=/`、不可设 `Domain`）。因此 **`/api/*` 与 `/auth/*` 必须继续挂载在主站同源域名下**，不得拆分至独立 API 子域名。
3. **禁止 CDN 缓存动态接口**：所有 `/api/*` 与 `/auth/*` 响应含身份状态、私密室内资产鉴权或实时任务数据，必须在 CDN 规则中显式设置 **Bypass cache**。
4. **公网发布只读校验**：每次发布并刷新边缘缓存后，建议运行只读验证脚本确认首页未提前下载按需模块、缓存头生效且无 `REVALIDATED` 回源退化：
   ```powershell
   python -X utf8 tools/check_startup_perf.py https://openzgca.resha.top/ --runs 2
   ```
