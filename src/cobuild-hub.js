// 「共建体验」说明与 AI Agent 双模式接管中心 (#cobuild)：按需懒加载，不进入首屏包。
import './cobuild-hub.css'
import { createElement, X, Copy, Check, Layers, Gamepad2 } from 'lucide'

const GITHUB_REPO = 'https://github.com/piqiuni/OpenZGCA'
const GITHUB_CONTRIBUTING = `${GITHUB_REPO}/blob/main/CONTRIBUTING.md`
const GITHUB_ISSUES = `${GITHUB_REPO}/issues`
const ASSET_KIT_URL = '/templates/asset-v1.zip'

const SCENE_MODES = [
  ['revision', '增量修订已有区域（推荐）', 'revision（已有空间增量修订）'],
  ['correction', '真实场景纠错', 'correction（真实场景纠错）'],
  ['new', '独立新建建筑 / 设施 / 家具', 'new（独立新建资产或通用模板）'],
  ['interior', '室内空间 / 宿舍私密建模', 'interior（室内空间私有建模，不对外开源）'],
]

const COMMUNITY_TRACKS = [
  ['game', 'Play 校园小游戏（16 套 2D/3D 模板）', 'Play 校园小游戏开发（基于 src/games/ 16 套模板或自由创作）'],
  ['feature', '网站新功能与交互优化', 'OpenZGCA 网站新功能与前端/后端体验优化'],
  ['tools', '3D 打印 · Studio · Lab 工具扩展', '3D 打印中心 / Studio 导演台 / Lab OpenUSD 与资产质检工具扩展'],
  ['docs', '新手教程、文档与开源社区建设', '新手教程、文档完善与开源社区协作体验优化'],
]

const icon = node => createElement(node)
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:-100px;opacity:0'
    document.body.append(area)
    area.select()
    let ok = false
    try { ok = document.execCommand('copy') } catch {}
    area.remove()
    return ok
  }
}

export function buildSceneTakeoverPrompt({ mode = 'revision', location = '' } = {}) {
  const modeLabel = SCENE_MODES.find(([id]) => id === mode)?.[2] || SCENE_MODES[0][2]
  const locLine = location.trim()
    ? `目标地点 / 对象：${location.trim()}`
    : '目标地点 / 对象：（我尚未填写，请先向我确认具体楼栋、区域或室内空间）'
  const isInterior = mode === 'interior'
  return [
    '请用中文从头接管我的 OpenZGCA 校园三维场景共建任务，由你主导推进整套流程，每到需要我提供素材、确认安装或验收拍板时再向我提问。',
    '',
    `共建模式：${modeLabel}`,
    locLine,
    '',
    '【请你直接按以下 6 步接管全流程】',
    '1. 启动与信息核对：先向我确认目标位置、参考照片/视频路径、已知尺寸，以及我是否已在 https://openzgca.resha.top/#spaces 选点并领取任务授权（若尚未领取，请一步步引导我认领，或先基于本机素材做好准备，等我补充授权后再上传）。',
    '2. 环境与官方工具包准备：检查本机 Python 与 Blender 环境（如需安装，务必先征得我同意）。从 https://openzgca.resha.top/templates/asset-v1.zip 下载/解压通用工具包，并完整阅读最新规范 https://openzgca.resha.top/templates/asset-v1.txt（若当前已在 OpenZGCA 仓库目录中，可直接衔接 tools/c3kit/）。',
    isInterior
      ? '3. 模板查重与室内预对齐：先运行工具包 inspect 核对公共模板（如 C3 宿舍或工位模板），遵循脱敏与私有规则，未知区域留空，不在模型中写入真实门牌号、工位名册或屏幕隐私。'
      : '3. 真实底模与官方语义 ID：若为修订或纠错，必须先运行 python contribute.py extract-base 拉取线上真实底模（内嵌贴图与语义 ID）并运行 python contribute.py list-ids --connections 查询官方语义 ID 与连接区，严禁把模板库当底模或静默从零重建；若为独立新建，先用 inspect 核对已有公共模板。',
    '4. 抽帧标定、世界坐标建模与接缝融合：对实景视频高清顺序抽帧并确认拍摄镜头参数；保持底模世界坐标原点 [0,0,0]（coordinateSpace: "world"）做非破坏式增量建模，用官方语义 ID 编写 patch.json（含 REPLACE / targetPolygon 切洞），并在 blendBounds 过渡区内同步修正相邻路缘、地面、坡道与接缝（记录 zoneRole: "transition" 与 blendedConnections）；若有道闸/门窗等可动构件，写入 interaction.json。',
    '5. 强制视觉验收闭环：运行 validate 与 verify-views（建模前先交付 --stage align 2 图核验：实景原帧｜原始底模；完成后交付 --stage review 3 图对比：实景原帧｜原始底模｜修改后模型，以及接缝特写与整体俯视图），先向我展示渲染图、改动说明与素材清单供我验收。',
    '6. 安全上传与 3D 校准：明确告知我现场原片与普通室内模型默认私密保存、绝不对外开源。必须等我明确回复“同意上传 <本版版本码>”后才可执行 contribute.py upload；上传后立刻把短时校准链接 #calibrate/<token> 发给我，由我在网页确认最终三维位置后进入审核。',
    '',
    '现在请先确认我已有哪些素材与地点线索，并开始第一步。',
  ].join('\n')
}

export function buildCommunityGrillPrompt({ track = 'game', idea = '' } = {}) {
  const trackLabel = COMMUNITY_TRACKS.find(([id]) => id === track)?.[2] || COMMUNITY_TRACKS[0][2]
  const ideaLine = idea.trim()
    ? `我的初步想法：${idea.trim()}`
    : '我的初步想法：（我先有大方向，请通过多轮提问帮我一起收敛出最有趣、最容易落地的方案）'
  const extraDocs = track === 'game'
    ? '、docs/play-games.md 和 src/games/AGENTS.md'
    : ' 以及 docs/ 中相关设计文档'
  return [
    '请用中文从头接管我的 OpenZGCA 游戏 / 社区开源共建任务，并采用 /grill-me 多轮深度访谈方式先与我对齐需求，再落地实现并准备 GitHub Pull Request。',
    '',
    `共建方向：${trackLabel}`,
    ideaLine,
    '开源仓库：https://github.com/piqiuni/OpenZGCA',
    '',
    '【请你严格按以下流程接管任务】',
    `1. 只读摸底：若本机尚未克隆仓库，请先征得我同意后克隆 https://github.com/piqiuni/OpenZGCA.git；随后只读查阅 README.md、CONTRIBUTING.md${extraDocs}。凡是代码和文档里已经写明的事实请自行核实，不要反问我。`,
    '2. 启动 /grill-me 多轮访谈：请优先调用 /grill-me（或 $grill-me）技能进行多轮访谈；若当前环境没有该技能，请说明并严格按相同方式手动访谈：',
    '   - 每轮只聚焦 1 个核心主题，一次提出 2 至 4 个高价值关键问题（按编号列出），每个问题都附上你的【推荐选项与利弊取舍】；等我统一回答后再进入下一轮追问，不一次抛出一长串清单，也不重复已确认的内容。',
    '   - 请按轮次帮我挖透：① 目标玩家/用户与第一分钟核心体验 → ② 最小可行范围（MVP）与非目标 → ③ 技术落地方案（若做游戏，优先基于 npm run create:game 与 16 套 2D/3D 模板，三维游戏复用主站 mountCampus 并兼顾移动端；若改主站，遵守按需懒加载与 npm run check:bundle 首屏预算）→ ④ 验收标准与隐私合规边界。',
    '3. 确认方案后再动手：访谈收敛后，请简明复述目标、范围、非目标、改动文件计划与验收清单，必须等我明确回复确认后才可创建分支、修改文件或执行测试；若实现中遇到新的关键设计分歧，随时回到访谈确认。',
    '4. 实现与全量验收：完成代码与测试后，运行 npm run check（如为校园游戏，同步实测桌面与移动端操作、暂停、重开与退出，并在有 Playwright 环境时运行 python tools/check_game_sdk.py）。',
    '5. PR 交付与安全红线：交付本地试玩地址、实测结果、需要附带的脱敏截图清单，以及可直接提交的 GitHub PR 标题与正文草稿。未经我明确授权不要 git push 或创建 PR；严禁在代码、Issue 或 PR 中包含现场原片、真实门牌/工位名册、认领回执、校准链接或 .local/ 数据。',
    '',
    '现在请先做快速只读摸底，然后向我发起第一轮 /grill-me 提问。',
  ].join('\n')
}

export function openCobuildHub(dialog, { routeTo, toast, initialTab = 'scene' } = {}) {
  if (!dialog) return
  let activeTab = initialTab === 'community' ? 'community' : 'scene'
  let sceneMode = 'revision'
  let sceneLocation = ''
  let communityTrack = 'game'
  let communityIdea = ''

  dialog.innerHTML = `<div class="cbh-shell">
    <div class="cbh-head">
      <div>
        <small>CO-BUILD HUB · 模型 · 游戏 · 开源社区</small>
        <h2 id="cobuildHubTitle">OpenZGCA 共建说明与 AI 接管体验</h2>
        <p>校园 3D 场景与开源小游戏/社区均已开放共建。先体验现有成果，或复制下方<strong>接管式提示词</strong>发给 AI Agent（Codex / Claude Code / Antigravity），直接从头带你跑完全程。</p>
      </div>
      <button type="button" class="cbh-close" data-cbh-close title="关闭" aria-label="关闭共建体验弹窗"></button>
    </div>

    <section class="cbh-exp" aria-label="快速体验入口">
      <div class="cbh-exp-card">
        <span class="cbh-exp-tag">场景与 3D 模型</span>
        <strong>浏览已有共建成果并选点</strong>
        <div class="cbh-exp-links">
          <button type="button" data-cbh-route="#spaces">共建地图选点</button>
          <button type="button" data-cbh-route="#campus/gate">学院入口案例</button>
          <button type="button" data-cbh-route="#desk">在线定制工位</button>
          <button type="button" data-cbh-route="#tutorial">60 秒教程视频</button>
        </div>
      </div>
      <div class="cbh-exp-card">
        <span class="cbh-exp-tag cbh-tag-blue">游戏、工具与开源社区</span>
        <strong>试玩校园小游戏与开发模板</strong>
        <div class="cbh-exp-links">
          <button type="button" data-cbh-route="#play">校园游戏大厅</button>
          <button type="button" data-cbh-route="#play/templates">16 套游戏模板</button>
          <button type="button" data-cbh-route="#studio">Studio 导演台</button>
          <button type="button" data-cbh-route="#lab">Lab 实验室</button>
          <a href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">GitHub 开源 ↗</a>
        </div>
      </div>
    </section>

    <div class="cbh-tabs" role="tablist" aria-label="两种共建接管方式">
      <button type="button" role="tab" id="cbhTabScene" data-cbh-tab="scene" aria-selected="${activeTab === 'scene'}">
        <span class="cbh-tab-icon" data-cbh-icon="scene"></span>
        <div>
          <strong>方式 1 · 场景 / 3D 模型共建</strong>
          <small>复制发给 Agent 直接接管整套流程（抽帧 → 底模 → Blender → 校准上线）</small>
        </div>
      </button>
      <button type="button" role="tab" id="cbhTabCommunity" data-cbh-tab="community" aria-selected="${activeTab === 'community'}">
        <span class="cbh-tab-icon" data-cbh-icon="community"></span>
        <div>
          <strong>方式 2 · 游戏与社区功能共建</strong>
          <small>复制发给 Agent 启动 /grill-me 多轮深度提问 → 对齐方案 → 编码与 GitHub PR</small>
        </div>
      </button>
    </div>

    <section class="cbh-pane" id="cbhPaneScene" role="tabpanel" aria-labelledby="cbhTabScene" ${activeTab === 'scene' ? '' : 'hidden'}>
      <div class="cbh-flow">
        <span><b>①</b> 核对选点与素材</span>
        <span><b>②</b> 提取真实底模</span>
        <span><b>③</b> 世界坐标增量建模</span>
        <span><b>④</b> 2图/3图视觉验收</span>
        <span><b>⑤</b> 确认上传与 3D 校准</span>
      </div>
      <div class="cbh-controls">
        <label>共建模式
          <select id="cbhSceneMode">${SCENE_MODES.map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join('')}</select>
        </label>
        <label>目标地点或对象（选填，留空由 Agent 首轮询问）
          <input id="cbhSceneLocation" type="text" placeholder="例如：C5 学院入口、D 区天桥、C3 宿舍工位…">
        </label>
      </div>
      <div class="cbh-prompt-box">
        <div class="cbh-prompt-bar">
          <span>场景共建 · Agent 全程接管提示词</span>
          <button type="button" class="primary cbh-copy-btn" data-cbh-copy="scene"></button>
        </div>
        <textarea id="cbhScenePrompt" aria-label="场景共建 Agent 全程接管提示词" readonly spellcheck="false"></textarea>
      </div>
      <div class="cbh-foot-actions">
        <button type="button" class="secondary" data-cbh-route="#spaces">去共建地图选点认领</button>
        <a class="secondary cbh-link-btn" href="${ASSET_KIT_URL}" download>下载 Blender 工具包 (asset-v1.zip)</a>
        <button type="button" class="secondary" data-cbh-route="#tutorial/github">查看 PR 与模型共建区别</button>
      </div>
    </section>

    <section class="cbh-pane" id="cbhPaneCommunity" role="tabpanel" aria-labelledby="cbhTabCommunity" ${activeTab === 'community' ? '' : 'hidden'}>
      <div class="cbh-flow cbh-flow-blue">
        <span><b>①</b> 只读摸底仓库</span>
        <span><b>②</b> /grill-me 多轮提问</span>
        <span><b>③</b> 拍板目标与范围</span>
        <span><b>④</b> 编码与 npm run check</span>
        <span><b>⑤</b> 交付 GitHub PR 草稿</span>
      </div>
      <div class="cbh-controls">
        <label>共建方向
          <select id="cbhCommunityTrack">${COMMUNITY_TRACKS.map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join('')}</select>
        </label>
        <label>你的初步想法（选填，留空由 Agent 通过 /grill-me 一起发掘）
          <input id="cbhCommunityIdea" type="text" placeholder="例如：做一款中关村学院夜间寻宝小游戏、优化手机端体验…">
        </label>
      </div>
      <div class="cbh-prompt-box">
        <div class="cbh-prompt-bar">
          <span>游戏与社区共建 · Agent /grill-me 多轮访谈接管提示词</span>
          <button type="button" class="primary cbh-copy-btn" data-cbh-copy="community"></button>
        </div>
        <textarea id="cbhCommunityPrompt" aria-label="游戏与社区共建多轮访谈接管提示词" readonly spellcheck="false"></textarea>
      </div>
      <div class="cbh-foot-actions">
        <button type="button" class="secondary" data-cbh-route="#play/templates">试玩 16 套游戏开发模板</button>
        <a class="secondary cbh-link-btn" href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">访问 GitHub 仓库 ↗</a>
        <a class="secondary cbh-link-btn" href="${GITHUB_CONTRIBUTING}" target="_blank" rel="noopener noreferrer">阅读 CONTRIBUTING ↗</a>
        <a class="secondary cbh-link-btn" href="${GITHUB_ISSUES}" target="_blank" rel="noopener noreferrer">提交 Issue ↗</a>
      </div>
    </section>
  </div>`

  dialog.querySelector('[data-cbh-close]').replaceChildren(icon(X))
  dialog.querySelector('[data-cbh-icon="scene"]').replaceChildren(icon(Layers))
  dialog.querySelector('[data-cbh-icon="community"]').replaceChildren(icon(Gamepad2))

  const scenePromptEl = dialog.querySelector('#cbhScenePrompt')
  const commPromptEl = dialog.querySelector('#cbhCommunityPrompt')
  const copySceneBtn = dialog.querySelector('[data-cbh-copy="scene"]')
  const copyCommBtn = dialog.querySelector('[data-cbh-copy="community"]')

  const setCopyLabel = (btn, label, copied = false) => {
    btn.replaceChildren(icon(copied ? Check : Copy), document.createTextNode(label))
  }
  setCopyLabel(copySceneBtn, '一键复制场景接管提示词')
  setCopyLabel(copyCommBtn, '一键复制 /grill-me 接管提示词')

  const refreshPrompts = () => {
    scenePromptEl.value = buildSceneTakeoverPrompt({ mode: sceneMode, location: sceneLocation })
    commPromptEl.value = buildCommunityGrillPrompt({ track: communityTrack, idea: communityIdea })
  }
  refreshPrompts()

  dialog.querySelector('#cbhSceneMode').onchange = e => { sceneMode = e.target.value; refreshPrompts() }
  dialog.querySelector('#cbhSceneLocation').oninput = e => { sceneLocation = e.target.value; refreshPrompts() }
  dialog.querySelector('#cbhCommunityTrack').onchange = e => { communityTrack = e.target.value; refreshPrompts() }
  dialog.querySelector('#cbhCommunityIdea').oninput = e => { communityIdea = e.target.value; refreshPrompts() }

  const switchTab = next => {
    activeTab = next
    dialog.querySelectorAll('[data-cbh-tab]').forEach(btn => {
      btn.setAttribute('aria-selected', String(btn.dataset.cbhTab === activeTab))
    })
    dialog.querySelector('#cbhPaneScene').hidden = activeTab !== 'scene'
    dialog.querySelector('#cbhPaneCommunity').hidden = activeTab !== 'community'
  }

  dialog.onclick = async e => {
    if (e.target === dialog) { dialog.close(); return }
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn.dataset.cbhClose !== undefined) { dialog.close(); return }
    if (btn.dataset.cbhTab) { switchTab(btn.dataset.cbhTab); return }
    if (btn.dataset.cbhRoute) {
      const target = btn.dataset.cbhRoute
      dialog.close()
      routeTo?.(target)
      return
    }
    if (btn.dataset.cbhCopy) {
      const isScene = btn.dataset.cbhCopy === 'scene'
      const text = isScene ? scenePromptEl.value : commPromptEl.value
      const ok = await copyText(text)
      if (ok) {
        setCopyLabel(btn, '已复制，直接粘贴给 Agent', true)
        setTimeout(() => {
          if (btn.isConnected) setCopyLabel(btn, isScene ? '一键复制场景接管提示词' : '一键复制 /grill-me 接管提示词')
        }, 1800)
      }
      toast?.(ok
        ? (isScene
          ? '场景共建接管提示词已复制，发给 Codex / Claude Code / Antigravity 即可开始'
          : '游戏与社区 /grill-me 提示词已复制，发给 Agent 将开始多轮访谈')
        : '浏览器未允许自动复制，请在下方文本框手动全选复制')
    }
  }

  if (!dialog.open) dialog.showModal()
  dialog.querySelector('[data-cbh-close]')?.focus({ preventScroll: true })
}
