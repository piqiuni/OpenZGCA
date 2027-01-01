# OpenZGCA 游戏开发指南

## 用 Codex 共创

打开 `#play/pr`，选择模板创作、自由创作、迭代优化或准备 PR，补充想法并复制提示词到已打开 OpenZGCA 仓库的 Codex。也可从模板中心直接复制，或点「定制提示词」带入当前试玩配置。检查配置中的自定义文本后再分享。页面只在浏览器本地拼接文本，不会调用模型或自动提交代码。

提示词要求 Agent 先使用 `$grill-me`，每轮按主题一次提出 3 至 5 个相关问题，等你统一回答后再深入追问。只剩少量疑问时按需提问。技能或依赖不可用时按相同方式手动访谈。确认范围、验收标准和计划后再开始实现。仓库内的协作约定见 `src/games/AGENTS.md`。

## 从可运行的模板开始

在仓库根目录使用 Node.js 24，首次运行先执行 `npm ci`。打开 `#play/templates` 可试玩、读源码或下载 ZIP。也可以执行：

```sh
npm run create:game -- --template quiz --name my-quiz --title 校园快问快答
npm run dev
```

在开发服务地址后加 `#play/my-quiz`。目录 `src/games/community/my-quiz/` 内的 `game.json` 决定大厅标题、分类、简介和操作提示；`index.js` 是玩法入口。目录名即 ID，用 2 至 41 个小写字母、数字或连字符，首位不能是连字符，不能与现有游戏、模板或导航重名。已有目录不会被覆盖。新增清单由 Vite 自动发现，无需编辑注册表。

下载的 ZIP 是仓库内开发包，解压到 `src/games/community/` 并把 `my-game` 改为唯一 ID。它依赖同仓库的公共模块及校园资产。单文件离线分享请用大厅的「校园翻牌」或「限时找图」导出 HTML。

## 调参与试玩

在模板工具栏点击「调参」，可以修改标题和玩法参数。打开面板时暂停，取消保留原进度，选择「应用并试玩」后重新开局。每个模板在当前浏览器单独保存一份已应用的参数草稿，刷新或切换回来会自动载入，不保存对局进度。改动过的字段可单独还原；选「恢复默认」再应用即可清除该模板草稿。浏览器禁用存储时仍可试玩，请下载 ZIP 备份。源码预览与 ZIP 使用同一份 `config.json`，命令行创建始终采用仓库默认值。

16 个模板均用 `defineTemplate(config, { category, tagline, controls, setup(ctx, config) })` 绑定配置。`controls` 可写成根据配置生成提示的函数。模板中心用 `configure` 创建独立试玩实例，社区游戏仍按公共运行时的 `setup(ctx)` 挂载。可编辑字段在 `src/games/hosts/tuning.js` 中声明。

## 模板选择

- `quiz` 问答、`memory` 翻牌、`spot` 找图：只改 `config.json` 即可更换题目、地标、线索和时间。答题索引从 0 起算。
- `grid` 棋盘推箱、`puzzle` 灯阵解谜：改地图、灯阵或相邻规则。
- `arcade` 接信、`runner` 跑酷：改速度、障碍、计分或碰撞逻辑。
- `story` 分支剧情、`simulation` 实验室经营：改剧情节点、行动消耗或目标。
- `ski` 实景校园滑雪、`survival` 末日搜刮囤货、`drive` 校园飙车 GP、`fpv` 穿越机 FPV（含 C8 四楼开窗穿飞）：基于真实中关村学院 3D 校园与 `src/games/campus/runtime3d.js`，深度集成开源 MIT 引擎（位于 `src/games/engines/`，均保留上游 `LICENSE`）：`ammosu/rimefall`（骨骼双/单板滑手、7 种抓板与 33KB 雪声音频，直接在真实冬季校园道路与广场滑雪）、`bridge-mind/claude-opus-5.5-zombies-game`（14 骨骼 SkinnedMesh 丧尸、PBR 纹理与撤离直升机，改为零射击纯搜刮囤货与安全屋防线建设）、`esc5221/drive-game`（240Hz 四轮悬架、速度感应转向、波导声浪及高精开源实车与真实 3D 内饰 GLB：`ferrari.glb` by vicent091036 via Three.js CC-BY 4.0、`elantra_n.glb` by Ddiaz Design CC-BY-NC 4.0、`911.glb` by Karol Miklas CC-BY-SA 4.0）、`AristidesAI/FPV.Sim`（240Hz Betaflight Actual Rates 飞控、自稳定高与四电机谐波音频）。
- `treasure-hunt` 自由寻宝、`race` 有序竞速、`sandbox-3d` 自由飞行：改 `config.json`，可在 `index.js` 扩展场景。每种模板的 README 解释其配置和玩法。

## 公共运行时

从任一模板复制后，可将 `index.js` 精简到以下形式。大厅会为每一局重新调用 `setup(ctx)`，可返回清理函数或 Promise。

```js
export default {
  setup({ root, on, after, status, finish, store }) {
    let score = 0
    const button = document.createElement('button')
    button.textContent = '收集'
    root.append(button)
    on(button, 'click', () => status(`得分 ${++score}`))
    after(10000, () => {
      store.set('best', Math.max(score, store.get('best', 0)))
      finish(`本局 ${score} 分`)
    })
  },
}
```

- `root` 是每局独立容器。`status(text)` 更新状态；`finish(text)` 结算并停止时钟和输入；`toast(text, ms)` 短暂提示。
- `on(target, type, fn, options)` 自动解绑事件；`action({ KeyW: 'up' }, (action, event) => {})` 映射物理按键，忽略长按重复、输入框与快捷键。触屏可用 Pointer Events。
- `frame(dt => {})` 的步长单位为秒，单帧上限 0.05 秒。`time()` 是扣除暂停时间的毫秒时刻，计时请用两次之差。`after(ms, fn)`、`every(ms, fn)` 和 `frame` 都返回取消函数。后台或手动暂停时冻结，恢复时不追跑错过的帧。
- `events.on(name, fn)` 和 `events.emit(name, data)` 用于局内消息。可监听 `paused`、`running`、`finished`。`store.get(key, fallback)`、`set` 和 `remove` 使用按 ID 隔离的本地 JSON 存档，写入失败返回 false。
- `assets.image(url)` 和 `assets.bytes(url)` 按局缓存同源资源；`audio(url, { loop, volume })` 返回音频元素，在用户交互后调用 `play()`。`landmarks` 是带图片的公开地标副本，字段为 id、name、src。
- `cleanup(fn)` 注册退出时释放逻辑。异步操作使用 `signal`；等待结束后应检查 `signal.aborted`，避免切换游戏后继续创建资源。重开或离开页面会取消时钟、监听和资源。

## 校园与玩法模块

`src/games/gameplay/` 提供卡牌、题目、棋盘、对话、经营、生成器和碰撞判断。`src/games/templates/shared/` 提供共享 UI、倒计时和二维画布。复制模板时保留原相对路径。

三维模板从 `../../campus/index.js` 导入 `mountCampus`，与主站共用校园模型、光照和渲染器，支持跟拍与俯视。首次直达三维模板时，支持的桌面设备默认启用高画质；已加载的场景沿用主站画质，移动端和软件渲染使用主站的轻量材质。水平坐标为 X、Z，单位米。可用 `locate(id)` 获取位置，`flight.teleport(place)` 传送，`flight.trigger(place, radius, fn)` 触发一次，传第四个参数 `{ once: false }` 可重复触发。扩展示例见 `sandbox-3d` 与 `src/games/campus/README.md`。

## 验证与投稿

确认键盘与触屏、切换和重开、后台暂停、结算均正常。运行 `npm run check`；使用已有的 Python Playwright、Pillow 与 Chrome 环境可额外执行 `python tools/check_game_sdk.py http://127.0.0.1:4188/`，端口按本地实际地址调整。提交 PR 时附截图、玩法、素材授权和测试结果。模块代码与主站同权限，必须经代码审核。

## 兼容旧版接入

已有插件仍可用一个模块文件和一条显式注册项接入。新游戏推荐使用上面的模板目录方式。

### 目录与注册入口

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
