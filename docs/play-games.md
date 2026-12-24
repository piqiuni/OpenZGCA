# Play 校园游戏贡献指南（PR 扩展）

`Play` 采用轻量的插件注册机制。任何社区贡献者都可以通过 **1 个模块文件 + 1 条注册项**，提交新的校园小游戏 PR。

## 目录与注册入口

- 游戏引擎与内置小游戏：`src/games/`
- 注册清单：`src/games/registry.js`
- 契约测试：`tools/play-games.test.js`

当前内置 4 款原有小游戏：

1. `merge-2048` — **数字叠叠**（与宿舍书桌电脑共用 `src/games/arcade-engines.js`）
2. `star-miner` — **星岩采集**（与宿舍书桌电脑共用 `src/games/arcade-engines.js`）
3. `campus-pairs` — **校园翻牌**（沙盒 HTML 模板 `mode: 'pairs'`）
4. `campus-find` — **限时找图**（沙盒 HTML 模板 `mode: 'find'`）

## Manifest 字段说明

每个游戏对象必须通过 `validateGameManifest(manifest)` 校验：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写字母、数字或连字符，2–41 个字符，如 `campus-quiz` |
| `title` | 是 | 中文/英文展示名称 |
| `category` | 是 | 分类标签，如 `益智`、`街机`、`校园地标` |
| `tagline` | 是 | 一句话简介 |
| `controls` | 是 | 操作提示 |
| `kind` | 是 | `'module'`（JS 挂载模块）或 `'html'`（沙盒 iframe） |
| `mount` | `module` 必填 | `(container, ctx) => { restart?, destroy }` |
| `mode` / `htmlUrl` | `html` 必填 | 内置 `'pairs'`/`'find'`，或仓库内静态 `.html` 路径 |

## 方式 A：JS 模块游戏

```js
// src/games/my-game.js
export function mountMyGame(container, ctx = {}) {
  const el = document.createElement('div')
  container.replaceChildren(el)
  let disposed = false
  let raf = null

  const onKey = e => { /* 处理按键 */ }
  window.addEventListener('keydown', onKey)
  ctx.onStatus?.('准备就绪')

  return {
    restart() { /* 重置分数与状态 */ },
    destroy() {
      disposed = true
      if (raf !== null) cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKey)
    },
  }
}
```

然后在 `src/games/registry.js` 中按需动态导入挂载：

```js
{
  id: 'my-game',
  title: '我的校园游戏',
  category: '益智',
  kind: 'module',
  tagline: '一句话玩法说明。',
  controls: '方向键 / 点击',
  mount(container, ctx) {
    let api = null
    let closed = false
    import('./my-game.js').then(m => {
      if (!closed) api = m.mountMyGame(container, ctx)
    })
    return {
      restart: () => api?.restart?.(),
      destroy: () => { closed = true; api?.destroy?.() },
    }
  },
}
```

## 方式 B：独立沙盒 HTML 游戏

将无外链的单文件 HTML 放在 `public/games/<id>.html`，在 `src/games/registry.js` 中填写 `kind: 'html'` 与 `htmlUrl: '/games/<id>.html'`。页面会以 `<iframe sandbox="allow-scripts">` 隔离加载。

## 审核与安全要求

- **零外部网络请求**：不加载外域 CDN 脚本、字体或图片。
- **零隐私采集**：不读取 Cookie/token，不请求摄像头、麦克风或定位权限。
- **清理资源**：`destroy()` 必须取消所有 `requestAnimationFrame`、`setInterval` 和 `window`/`document` 事件监听。
- **纯 JS 注册表**：`src/games/registry.js` 顶层不要引入 CSS、Vite `?raw` 或直接访问 `document`，确保 Node.js 单元测试可直接导入校验。
- 提交 PR 前请运行：

```bash
npm test
npm run check:bundle
```
