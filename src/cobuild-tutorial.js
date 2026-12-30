// 共建教程中心 (#tutorial)：仅在访问 #tutorial 时由 main.js 动态加载，不进入首屏包。
import './cobuild-tutorial.css'
import { createElement, X, Copy, Check, Play, MapPin, ClipboardList, Footprints } from 'lucide'
import { openFeaturePage, closeFeaturePage } from './feature-state.js'

// 章节时间戳需与教程视频导演脚本保持一致（秒）。
export const VIDEO_SRC = '/tutorial/co-building-tutorial.mp4'
export const chapters = [
  [0, '01', '校园三维全景与发起共建'],
  [9, '02', '共建地图选点与认领'],
  [19, '03', 'AI 提示词、底模与上传'],
  [28, '04', '3D 位置校准与原始/改进/叠加对比'],
  [41, '05', '审核上线与道闸互动漫游'],
  [50, '06', '教程中心与完整文档'],
]

const GITHUB_REPO = 'https://github.com/piqiuni/OpenZGCA'
const GITHUB_CONTRIBUTING = `${GITHUB_REPO}/blob/main/CONTRIBUTING.md`
const GITHUB_TUTORIAL_DOC = `${GITHUB_REPO}/blob/main/docs/co-building-tutorial.md`
const GITHUB_ISSUES = `${GITHUB_REPO}/issues`

const quickPaths = [
  ['零门槛体验', '逛校园、布置工位、3D 打印', '无需安装 Blender，也不用懂 Git。直接在线定制工位或导出打印沙盘。', '#desk', '去定制工位'],
  ['模型共建（本站）', '提交校园 3D 模型与实景纠错', '在共建地图选点认领、复制提示词给 AI + Blender 建模，上传后完成三维校准即可。', '#spaces', '打开共建地图'],
  ['开源代码（GitHub）', '提 Bug、改代码、写小游戏或文档', 'Fork 仓库、运行 npm run check 并提交 Pull Request，或到 Issues 提需求建议。', GITHUB_REPO, '前往 GitHub ↗'],
]

const modes = [
  ['new', '独立新建', '全新独立资产（家具、小品、新建筑），不替换底模构件。'],
  ['revision', '增量修订', '在线上真实底模上用 Scene Patch 替换/新增构件，并融合相邻接缝。'],
  ['correction', '真实场景纠错', '依据实景照片修正底模中尺寸、位置或细节有误的构件。'],
]

const steps = [
  {
    title: '校园三维全景与发起共建', chapter: 0,
    body: ['在「校园探索」自由浏览，按 / 或 Ctrl+K 可搜索地点与全部功能。', '点击右上角「参与共建」进入共建地图，选择共建模式：新建 / 增量修订 / 真实场景纠错。'],
    cmds: [],
  },
  {
    title: '共建地图选点与认领', chapter: 1,
    body: ['在共建地图切到室外图层，点击「在地图上选点」并在模型表面确认位置（仅作定位参考）。', '登录后领取任务，获得任务编号与保密的投稿授权；也可到任务大厅认领已有任务。'],
    cmds: [],
  },
  {
    title: 'AI 提示词、底模与上传', chapter: 2,
    body: ['点击「复制 AI 共建提示词」粘贴到本机 Codex / Claude Code，让 AI 引导你完成建模。', '修订/纠错必须先提取线上真实底模（内嵌 OZ_PUBLIC_BASE_* 贴图，以 base-manifest.json 的 materials 为准），用官方语义 ID 编写 patch.json。', '得到你本人回复「同意上传 <版本码>」后才会上传。'],
    cmds: [
      ['提取底模（以选点 x/z 为中心，输出到 reference/base-scene/）', 'python contribute.py extract-base --x <X> --z <Z> --edit-radius 35 --context-radius 100 --blend-margin 12 --space-id zone-c'],
      ['查询官方语义 ID 与连接区', 'python contribute.py list-ids --connections'],
      ['视角对齐 2 图核验（实景｜原始底模）', 'python contribute.py verify-views --stage align --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --out output/verify-align'],
      ['导出增量模型并生成本地审核', 'python contribute.py prepare --reference reference/frames/frame-01.jpg --incremental'],
      ['校验资产、Scene Patch 与可动构件', 'python contribute.py validate --blend work.blend --glb output/model.glb --base-manifest reference/base-scene/base-manifest.json --asset asset.json --patch patch.json --placement placement.json --interaction interaction.json --out output/validation-report.json'],
      ['3 图对照 + 接缝特写 + 俯视图', 'python contribute.py verify-views --stage review --cameras cameras.json --blend work.blend --base reference/base-scene/base-scene.glb --base-manifest reference/base-scene/base-manifest.json --patch patch.json --out output/verify-review --version-label v1'],
      ['你回复「同意上传 <版本码>」后上传（分片可续传）', 'python contribute.py upload --approved-version <版本码>'],
    ],
  },
  {
    title: '3D 位置校准与对比', chapter: 3,
    body: ['上传后打开短时校准链接 #calibrate/<token>：用双三轴手柄平移 / 旋转，世界坐标模型已按底模原点对齐。', '切换「改进后 / 原始场景 / 叠加对比」，按住「按住看原始」或键盘 B 临时查看原始场景。', '确认位置后任务自动进入审核。'],
    cmds: [['查询上传版本状态 / 断点续传', 'python contribute.py status --version <版本码>'], ['校准后需改版：提交替代版本', 'python contribute.py update --receipt output/receipt-<旧版本码>.json --approved-version <新版本码> --changes "改动说明"']],
  },
  {
    title: '审核上线与道闸互动漫游', chapter: 4,
    body: ['维护者核验几何、文件、视觉与人工结论，通过后模型「加入校园」。', '在任务详情点击「在 3D 校园查看」直达现场，「对比原始 / 改进」一键切换前后。', '带 interaction.json 的可动构件（如 Boom_C9 / Boom_C5 铰链道闸）可在漫游中互动。'],
    cmds: [],
  },
  {
    title: '教程中心与完整文档', chapter: 5,
    body: ['完整图文、参数与报错排查表见仓库文档 docs/co-building-tutorial.md（下方可直接在线阅读）。', '遇到 HTTP 409、Scene Patch 校验或 interaction.json 兼容问题，先查文档末尾排查表，或前往 GitHub Issues 反馈。'],
    cmds: [],
    links: [
      ['在线阅读完整文档（GitHub）↗', GITHUB_TUTORIAL_DOC],
      ['下载通用 Blender 工具包 (asset-v1.zip)', '/templates/asset-v1.zip', true],
      ['前往 GitHub Issues 反馈 ↗', GITHUB_ISSUES],
    ],
  },
]

const GENERIC_PROMPT = `请用中文协助我完成 OpenZGCA 室外共建（通用版，不含投稿授权；正式投稿请先在共建地图认领后复制带授权的提示词）。

1. 先判定共建模式：new 独立新建 / revision 增量修订 / correction 真实场景纠错，并读取/初始化 project-state.json。修订或纠错必须先用 contribute.py extract-base 获取线上真实底模，再用 list-ids --connections 查询官方语义 ID 与连接区，严禁静默从零重建。
2. 准备工具：使用 Blender 与 Python，安装前先问我。
3. 提供素材：对实景视频顺序高清抽帧，记录镜头参数并核对相机标定。
4. 保持底模世界坐标原点 [0,0,0]（coordinateSpace: "world"）做非破坏式增量建模；用官方语义 ID 编写 patch.json（REPLACE / targetPolygon 切洞），并在 blendBounds 过渡区内同步修正相邻接缝（zoneRole: "transition"、blendedConnections）；可动构件写入 interaction.json。
5. 用 validate 与 verify-views 交付 2 图（未建模背景）、3 图（实景｜原始底模｜修改后）与整体俯视图，并由独立 Subagent 核验。
6. 等我回复“同意上传 <版本码>”再 upload，随后给我 #calibrate 校准链接，位置确认后才进入审核。`

const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const stamp = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
const icon = node => createElement(node)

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

export async function openTutorial({ routeTo, toast, section } = {}) {
  const root = openFeaturePage('tutorial')
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))
  const base = location.hash.replace(/^#/, '').split('?')[0].split('/')[0]
  if (base !== 'tutorial') history.replaceState(null, '', location.pathname + location.search + '#tutorial')
  root.innerHTML = `<div class="ct-shell">
    <header class="ct-head">
      <div><small>CO-BUILD TUTORIAL · OPEN SOURCE</small><h1>新手共建教程与开源指南</h1>
        <p>从零门槛体验、站内 3D 模型共建到 GitHub PR 开源协作：视频演示 + 6 步图文流程 + 真实案例，约 5 分钟上手。</p></div>
      <button type="button" class="ct-close" data-ct-close title="关闭教程" aria-label="关闭教程中心"></button>
    </header>
    <section class="ct-paths" aria-label="新用户快速分流">${quickPaths.map(([tag, title, desc, target, label]) =>
      `<article><small>${esc(tag)}</small><strong>${esc(title)}</strong><p>${esc(desc)}</p>${
        target.startsWith('http')
          ? `<a class="ct-link" href="${target}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`
          : `<button type="button" class="ct-link" data-ct-go="${target}">${esc(label)}</button>`
      }</article>`).join('')}</section>
    <section class="ct-github" id="ct-github" aria-label="网站模型共建与 GitHub PR 的区别">
      <div class="ct-gh-head">
        <div><small>OPEN SOURCE WORKFLOW</small><h2>网站模型共建 vs GitHub PR：有什么不同？</h2>
          <p>OpenZGCA 整体代码已在 GitHub 开源；为保护校园隐私与三维坐标校准体验，<strong>3D 模型投稿</strong>与<strong>代码贡献</strong>走两条清晰分工的路径：</p></div>
        <div class="ct-gh-links">
          <a class="ct-btn ct-primary" href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">GitHub 仓库 ↗</a>
          <a class="ct-btn" href="${GITHUB_CONTRIBUTING}" target="_blank" rel="noopener noreferrer">CONTRIBUTING ↗</a>
          <a class="ct-btn" href="${GITHUB_ISSUES}" target="_blank" rel="noopener noreferrer">提交 Issue ↗</a>
        </div>
      </div>
      <div class="ct-gh-grid">
        <article class="ct-gh-card ct-gh-site">
          <span class="ct-gh-badge">走本站共建地图 · 无需懂 Git</span>
          <h3>三维模型、实拍素材与场景纠错</h3>
          <ul>
            <li><strong>适用内容</strong>：校园建筑、设施、工位、家具 GLB 模型；实景参考照片/视频；三维位置/朝向/高度校准；室内私有模型；新通用模板候选。</li>
            <li><strong>操作方式</strong>：在「共建地图」选点认领 → 下载 <a href="/templates/asset-v1.zip" download>Blender 工具包</a> 建模 → 网页端三维校准并提交审核。</li>
            <li><strong>隐私边界</strong>：现场原片与普通室内投稿默认<strong>私密保存，不对外开源</strong>；「公开展示」与「允许开源」相互独立。</li>
          </ul>
        </article>
        <article class="ct-gh-card ct-gh-pr">
          <span class="ct-gh-badge">走 GitHub Pull Request / Issues</span>
          <h3>开源代码、工具、小游戏与文档</h3>
          <ul>
            <li><strong>适用内容</strong>：前后端界面与 3D 渲染优化、Play 校园小游戏、Blender/OpenUSD 校验与导出脚本、共建提示词与文档、已单独审核脱敏的公共模板源码。</li>
            <li><strong>操作方式</strong>：Fork 仓库 → 本地运行 <code>npm ci &amp;&amp; npm run check</code> 通过门禁 → 提 Pull Request 或在 Issues 报告 Bug / 提建议。</li>
            <li><strong>严禁上传</strong>：请勿在公开 Issue 或 PR 中附带现场原片、真实门牌/工位名册、认领回执、校准链接或 <code>.local/</code> 数据。</li>
          </ul>
        </article>
      </div>
    </section>
    <section class="ct-video-wrap" id="ct-video" aria-label="教程视频">
      <div class="ct-player">
        <video id="cobuildVideo" controls preload="metadata" playsinline src="${VIDEO_SRC}"></video>
        <p class="ct-video-note" hidden>教程视频暂时无法加载，可先阅读下方图文步骤。</p>
      </div>
      <ol class="ct-chapters" aria-label="视频章节">${chapters.map(([s, n, name], i) =>
        `<li><button type="button" data-ct-seek="${s}" data-ct-index="${i}"><b>${n}</b><span>${esc(name)}</span><time>${stamp(s)}</time></button></li>`).join('')}</ol>
    </section>
    <section class="ct-modes" aria-label="三种共建模式">${modes.map(([id, name, desc]) =>
      `<article><code>${id}</code><strong>${name}</strong><p>${esc(desc)}</p></article>`).join('')}</section>
    <h2 class="ct-h2">6 步共建流程</h2>
    <ol class="ct-steps">${steps.map((s, i) => `<li class="ct-step" id="ct-step-${i + 1}">
      <span class="ct-num">${i + 1}</span>
      <div class="ct-step-body"><h3>${esc(s.title)}</h3>
        <ul>${s.body.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        <div class="ct-step-actions">
          <button type="button" class="ct-link" data-ct-seek="${chapters[s.chapter][0]}" data-ct-index="${s.chapter}">▶ 看视频 ${stamp(chapters[s.chapter][0])}</button>
          ${i === 2 ? `<a class="ct-link" href="/templates/asset-v1.zip" download>⬇ 下载 Blender 通用工具包 (asset-v1.zip)</a>` : ''}
          ${(s.links || []).map(([lbl, href, dl]) => `<a class="ct-link" href="${href}"${dl ? ' download' : ' target="_blank" rel="noopener noreferrer"'}>${esc(lbl)}</a>`).join('')}
        </div>
        ${s.cmds.length ? `<details><summary>展开命令（${s.cmds.length} 条）</summary>${s.cmds.map(([label, cmd]) =>
          `<div class="ct-cmd"><span>${esc(label)}</span><code>${esc(cmd)}</code><button type="button" data-ct-copy="${esc(cmd)}" aria-label="复制命令：${esc(label)}"></button></div>`).join('')}
          <p class="ct-hint">命令在下载的通用工具包目录中运行；<code>&lt;…&gt;</code> 处替换为你的实际值。</p></details>` : ''}
      </div></li>`).join('')}</ol>
    <section class="ct-case" id="ct-case" aria-label="真实案例">
      <div><small>真实案例 · 已审核上线</small><h2>AS-51796306 · 学院入口 zone-c</h2>
        <p>在线上真实底模上增量修订入口区：用 Scene Patch 替换原构件并融合相邻路缘、坡道与接缝，同时新增可动道闸。</p></div>
      <dl>
        <div><dt>空间</dt><dd>zone-c</dd></div>
        <div><dt>Scene Patch</dt><dd>9 项操作</dd></div>
        <div><dt>融合连接区</dt><dd>13 个 blendedConnections</dd></div>
        <div><dt>可动构件</dt><dd>Boom_C9 / Boom_C5 铰链道闸</dd></div>
        <div><dt>坐标</dt><dd>coordinateSpace: "world"</dd></div>
      </dl>
      <button type="button" class="ct-btn" data-ct-go="#campus/gate"></button>
    </section>
    <section class="ct-actions" aria-label="快捷操作">
      <button type="button" class="ct-btn ct-primary" data-ct-go="#spaces"></button>
      <button type="button" class="ct-btn" data-ct-go="#campus/gate"></button>
      <button type="button" class="ct-btn" data-ct-go="#tasks"></button>
      <button type="button" class="ct-btn" data-ct-prompt></button>
      <a class="ct-btn" href="${GITHUB_REPO}" target="_blank" rel="noopener noreferrer">访问 GitHub 开源仓库 ↗</a>
    </section>
  </div>`

  const text = (el, node, str) => el.replaceChildren(icon(node), document.createTextNode(str))
  text(root.querySelector('.ct-case [data-ct-go]'), MapPin, '观摩案例：飞往学院入口')
  const [goSpaces, goGate, goTasks] = root.querySelectorAll('.ct-actions [data-ct-go]')
  text(goSpaces, Play, '去实战：打开共建地图')
  text(goGate, Footprints, '观摩案例：飞往学院入口')
  text(goTasks, ClipboardList, '查看任务大厅')
  text(root.querySelector('[data-ct-prompt]'), Copy, '复制通用 AI 共建提示词')
  root.querySelector('[data-ct-close]').replaceChildren(icon(X))
  for (const b of root.querySelectorAll('[data-ct-copy]')) b.replaceChildren(icon(Copy))

  const video = root.querySelector('#cobuildVideo')
  const chapterButtons = [...root.querySelectorAll('.ct-chapters button')]
  const mark = time => {
    let current = 0
    chapters.forEach(([s], i) => { if (time + 0.25 >= s) current = i })
    chapterButtons.forEach((b, i) => {
      b.classList.toggle('active', i === current)
      if (i === current) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current')
    })
  }
  mark(0)
  const videoNote = root.querySelector('.ct-video-note')
  let disposed = false
  video.addEventListener('timeupdate', () => { if (!disposed) mark(video.currentTime) })
  video.addEventListener('error', () => { if (!disposed && videoNote?.isConnected) videoNote.hidden = false }, { once: true })
  root.addEventListener('click', async event => {
    const target = event.target.closest('button')
    if (!target) return
    if (target.dataset.ctClose !== undefined) return closeFeaturePage()
    if (target.dataset.ctSeek !== undefined) {
      const time = Number(target.dataset.ctSeek)
      const play = () => { video.currentTime = time; video.play?.()?.catch?.(() => {}) }
      mark(time)
      if (video.readyState > 0) play(); else { video.addEventListener('loadedmetadata', play, { once: true }); video.load() }
      root.querySelector('#ct-video').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      return
    }
    if (target.dataset.ctGo) return routeTo?.(target.dataset.ctGo)
    if (target.dataset.ctCopy !== undefined || target.dataset.ctPrompt !== undefined) {
      const ok = await copyText(target.dataset.ctCopy ?? GENERIC_PROMPT)
      if (target.dataset.ctCopy !== undefined && ok) {
        target.replaceChildren(icon(Check))
        setTimeout(() => target.isConnected && target.replaceChildren(icon(Copy)), 1400)
      }
      toast?.(ok ? (target.dataset.ctPrompt !== undefined ? '通用 AI 共建提示词已复制，粘贴到本机 Codex 即可' : '命令已复制') : '浏览器不允许自动复制，请手动选择文本')
    }
  })
  root.addEventListener('featurepage-dispose', () => { disposed = true; video.pause() }, { once: true })
  const anchor = /^step-(\d)$/.test(section || '') ? `ct-${section}`
    : section === 'case' ? 'ct-case'
    : section === 'video' ? 'ct-video'
    : section === 'github' || section === 'pr' ? 'ct-github' : ''
  root.scrollTop = 0
  if (anchor) root.querySelector(`#${anchor}`)?.scrollIntoView({ block: 'start' })
  root.querySelector('[data-ct-close]').focus({ preventScroll: true })
}
