import {
  createIcons, BarChart3, Box, Copy, Download, FileDown, FlaskConical,
  Info, Layers, Plus, Save, ScanLine, Trash2, Upload, X,
} from 'lucide'
import { openFeaturePage, closeFeaturePage, setActiveNav } from './feature-state.js'
import {
  LAB_TEMPLATES,
  USD_PIPELINE_COMMANDS,
  buildExampleResultTemplate,
  buildExperimentConfig,
  buildLabExperimentZipBytes,
  formatMetricValue,
  parseLabRunResults,
  runsToMarkdownReport,
} from './lab-bundle.js'
import './lab-workbench.css'

const iconSet = {
  BarChart3, Box, Copy, Download, FileDown, FlaskConical,
  Info, Layers, Plus, Save, ScanLine, Trash2, Upload, X,
}

const RUNS_KEY = 'openzgca.lab.runs.v1'
const EXPERIMENT_DRAFT_KEY = 'openzgca.lab.experiment.v1'
const TAB_ALIASES = {
  overview: 'overview',
  templates: 'templates',
  experiment: 'experiment',
  runs: 'runs',
  inspector: 'inspector',
  align: 'inspector',
  scan: 'inspector',
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function downloadText(name, text, type = 'application/json') {
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), name)
}

function loadRuns() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RUNS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveRuns(list) {
  try {
    localStorage.setItem(RUNS_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

function loadDraft() {
  try {
    const parsed = JSON.parse(localStorage.getItem(EXPERIMENT_DRAFT_KEY) || 'null')
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function mountLabWorkbench({ initialTab = 'overview', callbacks = {} } = {}) {
  const root = openFeaturePage('lab')
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))

  const tab = TAB_ALIASES[initialTab] || 'overview'
  let runs = loadRuns()
  const compareIds = new Set()
  let selectedRunId = ''
  let inspectorHandle = null
  let inspectorLoading = false
  let disposed = false

  root.innerHTML = `
    <div class="fp-shell lab-shell">
      <div class="fp-head">
        <div>
          <small>Lab / Isaac Sim &amp; OpenUSD Research</small>
          <h1>Lab</h1>
          <p>面向具身智能与机器人仿真的研究工作台：对接仓库真实 OpenUSD 导出管线（tools/usd/），打包 Isaac Sim 实验配置，管理并对比真实导入的运行结果，并提供 3D GLB 资产质检。</p>
        </div>
        <button type="button" class="fp-close" data-lab-close title="关闭 Lab" aria-label="关闭 Lab"><i data-lucide="x"></i></button>
      </div>
      <div class="fp-tabs lab-tabs" role="tablist" aria-label="Lab 工作区">
        <button type="button" role="tab" data-lab-tab="overview">研究总览</button>
        <button type="button" role="tab" data-lab-tab="templates">USD 与模型模板</button>
        <button type="button" role="tab" data-lab-tab="experiment">实验设计</button>
        <button type="button" role="tab" data-lab-tab="runs">运行与结果</button>
        <button type="button" role="tab" data-lab-tab="inspector">3D 资产质检</button>
      </div>

      <section data-lab-panel="overview" class="lab-panel">
        <div class="lab-overview-grid">
          <section class="fp-panel">
            <div class="fp-panel-head">
              <div><small>Compute Boundary</small><h2>ZGCA Embodied Simulation</h2></div>
              <span class="lab-connection"><i data-lucide="info"></i>离线编排模式</span>
            </div>
            <p>浏览器不连接也不伪造远端 Isaac Sim 运行状态。请使用下方真实命令导出 OpenUSD 场景，在你本机或科研服务器运行仿真后，将结果 JSON 导入「运行与结果」。</p>
            <div class="lab-metric-strip">
              <div><small>模板协议</small><strong id="labTemplateCount">05</strong></div>
              <div><small>已导入运行</small><strong id="labRunCount">0</strong></div>
              <div><small>最近记录成功率</small><strong id="labLatestSuccess">—</strong></div>
              <div><small>最近随机种子</small><strong id="labLatestSeed">—</strong></div>
            </div>
            <div class="fp-actions">
              <button type="button" class="primary" data-lab-goto="experiment"><i data-lucide="flask-conical"></i>配置并打包实验</button>
              <button type="button" class="secondary" data-lab-goto="runs"><i data-lucide="bar-chart-3"></i>导入真实结果</button>
              <button type="button" class="secondary" data-lab-goto="inspector"><i data-lucide="box"></i>打开 GLB 质检台</button>
            </div>
          </section>

          <aside class="fp-panel">
            <div class="fp-panel-head"><div><small>Reproducibility Protocol</small><h2>可复现研究记录规范</h2></div></div>
            <ol class="lab-protocol">
              <li><b>场景</b><span>campus.usda (Z-up 米制) 与独立 CollisionAPI 碰撞层</span></li>
              <li><b>假设</b><span>明确要验证的导航、运动或抓取指标变化</span></li>
              <li><b>变量</b><span>随机种子、物理步长、场景扰动与回合数</span></li>
              <li><b>证据</b><span>真实 runner 输出的 JSON 指标、日志与失败样本</span></li>
            </ol>
            <button type="button" class="secondary" id="labDownloadSampleSchema"><i data-lucide="file-down"></i>下载结果 JSON 模板</button>
          </aside>
        </div>

        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Real Repository Pipeline</small><h2>OpenUSD 导出、校验与同步命令（tools/usd/）</h2></div>
          </div>
          <div id="labUsdCommands" class="lab-cmd-list"></div>
          <output id="labOverviewStatus" class="fp-status" style="margin-top:6px" aria-live="polite"></output>
        </section>
      </section>

      <section data-lab-panel="templates" class="lab-panel" hidden>
        <div class="lab-template-layout">
          <section class="fp-panel">
            <div class="fp-panel-head">
              <div><small>USD &amp; Protocol Catalog</small><h2>模型与环境模板</h2></div>
              <select id="labTemplateFilter">
                <option value="">全部类型</option>
                <option>环境</option>
                <option>机器人</option>
                <option>任务</option>
              </select>
            </div>
            <div id="labTemplateGrid" class="lab-template-grid"></div>
          </section>
          <aside class="fp-panel">
            <div class="fp-panel-head"><div><small>Template Submission</small><h2>导出新模板清单</h2></div></div>
            <p style="font-size:13px">发布的不是一张静态截图，而是一份可复现的 USD 路径、传感器输入、任务假设与评价指标说明。</p>
            <form id="labPublishForm" class="lab-form">
              <label>模板名称<input name="name" required maxlength="80" placeholder="例如：ZGCA C8 Corridor Nav"></label>
              <label>模板类型<select name="type"><option>环境</option><option>机器人</option><option>任务</option></select></label>
              <label>研究问题<textarea name="question" rows="3" maxlength="500" placeholder="该模板用于评估哪类算法或能力？"></textarea></label>
              <button class="primary"><i data-lucide="file-down"></i>导出模板清单 JSON</button>
            </form>
            <output id="labTemplateStatus" class="fp-status" style="margin-top:6px" aria-live="polite"></output>
          </aside>
        </div>
      </section>

      <section data-lab-panel="experiment" class="lab-panel" hidden>
        <div class="lab-experiment-layout">
          <section class="fp-panel">
            <div class="fp-panel-head"><div><small>Experiment Builder</small><h2>配置 Isaac Sim 实验包</h2></div></div>
            <form id="labExperimentForm" class="lab-form">
              <label>实验名称<input name="name" maxlength="80" placeholder="例如：ZGCA Outdoor Nav Baseline"></label>
              <label>基础模板<select name="templateId" id="labExperimentTemplate"></select></label>
              <label>校园/场景 USD 路径<input name="sceneUsdPath" value=".local/usd-export/openzgca_usd/campus.usda"></label>
              <label>研究假设<textarea name="hypothesis" rows="3" maxlength="800" placeholder="例如：加入地面摩擦随机化后，导航到达率保持稳定。"></textarea></label>
              <div class="lab-form-grid">
                <label>随机种子<input name="seed" type="number" min="0" max="999999" step="1" value="42"></label>
                <label>回合数 (episodes)<input name="episodes" type="number" min="1" max="10000" step="1" value="20"></label>
                <label>物理步长 dt (秒)<input name="dt" type="number" min="0.001" max="0.1" step="0.001" value="0.016"></label>
                <label>场景扰动<input name="randomization" value="光照、地面摩擦、障碍位置"></label>
              </div>
              <fieldset style="margin:0;padding:10px;border:1px solid #d5e0e6;border-radius:6px">
                <legend style="padding:0 5px;font-size:12px;font-weight:650;color:#274455">记录指标</legend>
                <div class="lab-check-grid">
                  <label><input type="checkbox" name="metric" value="success_rate" checked>成功率 / 到达率</label>
                  <label><input type="checkbox" name="metric" value="avg_time_sec" checked>平均完成时间</label>
                  <label><input type="checkbox" name="metric" value="collision_count" checked>碰撞次数</label>
                  <label><input type="checkbox" name="metric" value="spl">SPL 路径效率</label>
                </div>
              </fieldset>
              <div class="fp-actions">
                <button type="button" class="primary" id="labDownloadZip"><i data-lucide="download"></i>导出实验包 (.zip)</button>
                <button type="button" class="secondary" id="labSaveDraft"><i data-lucide="save"></i>保存草稿</button>
                <button type="button" class="secondary" id="labCopyRunCmd"><i data-lucide="copy"></i>复制运行命令</button>
              </div>
              <output id="labExperimentStatus" class="fp-status" aria-live="polite"></output>
            </form>
          </section>
          <aside class="fp-panel lab-config-preview">
            <div class="fp-panel-head"><div><small>Bundle Preview</small><h2>experiment.json 预览</h2></div></div>
            <pre id="labConfigPreview"></pre>
            <div class="lab-bridge-note">导出的 .zip 内含 <code>experiment.json</code>、可补全的 <code>run_experiment_template.py</code>（不伪造评分）、<code>result_schema.json</code> 与 <code>README.md</code>。</div>
          </aside>
        </div>
      </section>

      <section data-lab-panel="runs" class="lab-panel" hidden>
        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Real Run Registry</small><h2>运行与结果</h2></div>
            <div class="fp-actions" style="margin-top:0">
              <button type="button" class="primary" id="labImportBtn"><i data-lucide="upload"></i>导入结果 JSON</button>
              <button type="button" class="secondary" id="labExportJsonReport"><i data-lucide="file-down"></i>导出 JSON 报告</button>
              <button type="button" class="secondary" id="labExportMdReport"><i data-lucide="file-down"></i>导出 Markdown</button>
              <button type="button" class="secondary" id="labClearRuns"><i data-lucide="trash-2"></i>清空</button>
            </div>
          </div>
          <input id="labResultInput" type="file" accept=".json,application/json" hidden>
          <div id="labRunTable" class="lab-run-table"></div>
          <output id="labRunStatus" class="fp-status" style="margin-top:6px" aria-live="polite"></output>
        </section>

        <section class="fp-panel" id="labComparePanel" hidden>
          <div class="fp-panel-head"><div><small>Side-by-Side Comparison</small><h2>已选运行对比</h2></div></div>
          <div class="lab-compare-wrap" id="labCompareTable"></div>
        </section>

        <section class="fp-panel" id="labResultDetail">
          <div class="fp-panel-head"><div><small>Result Detail</small><h2>运行详情</h2></div></div>
          <p class="fp-empty">当前没有已导入的真实运行记录。导入本地 Isaac Sim runner 生成的 result.json 后，可在此查看指标、失败样本并多选对比。</p>
        </section>
      </section>

      <section data-lab-panel="inspector" class="lab-panel" hidden>
        <div id="labInspectorMount">
          <p class="fp-empty">正在加载 3D GLB 资产质检台…</p>
        </div>
      </section>
    </div>`

  createIcons({ root, icons: iconSet })
  const $ = sel => root.querySelector(sel)
  const panels = new Map([...root.querySelectorAll('[data-lab-panel]')].map(el => [el.dataset.labPanel, el]))
  const tabs = [...root.querySelectorAll('[data-lab-tab]')]

  const copyText = async (text, targetEl, label) => {
    try {
      await navigator.clipboard.writeText(text)
      targetEl.textContent = `${label}已复制。`
    } catch {
      targetEl.textContent = text
    }
  }

  function renderOverviewMetrics() {
    $('#labTemplateCount').textContent = String(LAB_TEMPLATES.length).padStart(2, '0')
    $('#labRunCount').textContent = String(runs.length)
    const latest = runs[0]
    $('#labLatestSuccess').textContent = latest ? formatMetricValue(latest.metrics?.success_rate) : '—'
    $('#labLatestSeed').textContent = latest ? String(latest.seed) : '—'
  }

  function renderUsdCommands() {
    const wrap = $('#labUsdCommands')
    wrap.replaceChildren()
    USD_PIPELINE_COMMANDS.forEach(item => {
      const card = document.createElement('article')
      card.className = 'lab-cmd-card'
      const head = document.createElement('div')
      head.className = 'lab-cmd-head'
      const title = document.createElement('strong')
      title.textContent = item.label
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'secondary'
      btn.innerHTML = '<i data-lucide="copy"></i>复制'
      btn.onclick = () => copyText(item.command, $('#labOverviewStatus'), item.label)
      head.append(title, btn)
      const desc = document.createElement('small')
      desc.textContent = item.desc
      const code = document.createElement('code')
      code.textContent = item.command
      card.append(head, desc, code)
      wrap.append(card)
    })
    createIcons({ root: wrap, icons: iconSet })
  }

  function renderTemplates() {
    const filterVal = $('#labTemplateFilter').value
    const shown = filterVal ? LAB_TEMPLATES.filter(item => item.type === filterVal) : LAB_TEMPLATES
    const grid = $('#labTemplateGrid')
    grid.replaceChildren()
    shown.forEach(item => {
      const card = document.createElement('article')
      card.className = 'lab-template-card'
      const iconName = item.type === '机器人' ? 'scan-line' : item.type === '环境' ? 'layers' : 'flask-conical'
      card.innerHTML = `
        <div class="lab-template-icon"><i data-lucide="${iconName}"></i></div>
        <div class="lab-template-copy">
          <small>${item.type} · ${item.runtime}</small>
          <h3>${item.name}</h3>
          <p>${item.description}</p>
          <dl>
            <div><dt>来源</dt><dd>${item.source}</dd></div>
            <div><dt>入口</dt><dd>${item.usdEntry}</dd></div>
            <div><dt>输入</dt><dd>${item.inputs}</dd></div>
            <div><dt>指标</dt><dd>${item.metrics}</dd></div>
          </dl>
        </div>
        <div class="lab-template-actions">
          <button type="button" class="primary" data-use-template="${item.id}"><i data-lucide="plus"></i>用于实验</button>
          <button type="button" class="secondary" data-export-template="${item.id}"><i data-lucide="file-down"></i>导出清单</button>
        </div>`
      grid.append(card)
    })
    createIcons({ root: grid, icons: iconSet })
    grid.querySelectorAll('[data-use-template]').forEach(btn => {
      btn.onclick = () => {
        const tmpl = LAB_TEMPLATES.find(t => t.id === btn.dataset.useTemplate)
        if (!tmpl) return
        $('#labExperimentTemplate').value = tmpl.id
        if (tmpl.usdEntry.endsWith('.usda')) $('#labExperimentForm').elements.sceneUsdPath.value = tmpl.usdEntry
        updatePreview()
        selectTab('experiment')
      }
    })
    grid.querySelectorAll('[data-export-template]').forEach(btn => {
      btn.onclick = () => {
        const tmpl = LAB_TEMPLATES.find(t => t.id === btn.dataset.exportTemplate)
        if (tmpl) downloadText(`${tmpl.id}-template.json`, JSON.stringify({ schema: 'openzgca.isaac-sim.template/v1', template: tmpl }, null, 2))
      }
    })
  }

  function currentExperimentConfig() {
    const form = new FormData($('#labExperimentForm'))
    return buildExperimentConfig({
      name: form.get('name'),
      templateId: form.get('templateId'),
      sceneUsdPath: form.get('sceneUsdPath'),
      hypothesis: form.get('hypothesis'),
      seed: form.get('seed'),
      episodes: form.get('episodes'),
      dt: form.get('dt'),
      randomization: form.get('randomization'),
      metrics: form.getAll('metric'),
    })
  }

  function updatePreview() {
    $('#labConfigPreview').textContent = JSON.stringify(currentExperimentConfig(), null, 2)
  }

  function renderComparePanel() {
    const panel = $('#labComparePanel')
    const selected = runs.filter(r => compareIds.has(r.id))
    if (selected.length < 2) {
      panel.hidden = true
      return
    }
    panel.hidden = false
    const metricKeys = [...new Set(selected.flatMap(r => Object.keys(r.metrics || {})))]
    const wrap = $('#labCompareTable')
    const table = document.createElement('table')
    table.className = 'lab-compare-table'
    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    ;['指标', ...selected.map(r => r.name)].forEach(text => {
      const th = document.createElement('th')
      th.textContent = text
      headRow.append(th)
    })
    thead.append(headRow)
    const tbody = document.createElement('tbody')
    const addRow = (label, values) => {
      const tr = document.createElement('tr')
      const th = document.createElement('th')
      th.textContent = label
      tr.append(th)
      values.forEach(val => {
        const td = document.createElement('td')
        td.textContent = val
        tr.append(td)
      })
      tbody.append(tr)
    }
    addRow('模板', selected.map(r => r.template))
    addRow('Seed', selected.map(r => String(r.seed)))
    addRow('状态', selected.map(r => r.status))
    metricKeys.forEach(key => addRow(key, selected.map(r => formatMetricValue(r.metrics?.[key]))))
    table.append(thead, tbody)
    wrap.replaceChildren(table)
  }

  function renderRunDetail() {
    const detail = $('#labResultDetail')
    const run = runs.find(r => r.id === selectedRunId) || runs[0]
    if (!run) {
      detail.innerHTML = `<div class="fp-panel-head"><div><small>Result Detail</small><h2>运行详情</h2></div></div>
        <p class="fp-empty">当前没有已导入的真实运行记录。导入本地 Isaac Sim runner 生成的 result.json 后，可在此查看指标、失败样本并多选对比。</p>`
      return
    }
    selectedRunId = run.id
    const metricEntries = Object.entries(run.metrics || {})
    detail.replaceChildren()
    const head = document.createElement('div')
    head.className = 'fp-panel-head'
    const titleWrap = document.createElement('div')
    const id = document.createElement('small')
    id.textContent = run.id
    const title = document.createElement('h2')
    title.textContent = run.name
    titleWrap.append(id, title)
    const status = document.createElement('span')
    status.className = 'lab-run-status'
    status.textContent = run.status
    head.append(titleWrap, status)
    detail.append(head)
    const dl = document.createElement('dl')
    dl.className = 'lab-result-metrics'
    const pairs = [['模板', run.template], ['随机种子', String(run.seed)], ['回合数', run.episodes ?? '—'], ['耗时', formatMetricValue(run.duration_sec)]]
    metricEntries.forEach(([k, v]) => pairs.push([k, formatMetricValue(v)]))
    pairs.forEach(([term, val]) => {
      const box = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = term
      const dd = document.createElement('dd')
      dd.textContent = String(val)
      box.append(dt, dd)
      dl.append(box)
    })
    detail.append(dl)
    if (Array.isArray(run.failures) && run.failures.length) {
      const box = document.createElement('div')
      box.className = 'lab-run-failures'
      const heading = document.createElement('strong')
      heading.textContent = '失败样本 / 诊断'
      const list = document.createElement('ul')
      for (const item of run.failures) {
        const li = document.createElement('li')
        li.textContent = typeof item === 'string' ? item : JSON.stringify(item)
        list.append(li)
      }
      box.append(heading, list)
      detail.append(box)
    }
    if (run.notes) {
      const p = document.createElement('p')
      p.textContent = run.notes
      detail.append(p)
    }
  }

  function renderRuns() {
    renderOverviewMetrics()
    const table = $('#labRunTable')
    table.replaceChildren()
    if (!runs.length) {
      table.innerHTML = '<p class="fp-empty">暂无已导入的 Isaac Sim 运行记录（已移除占位示例数据）。</p>'
      renderComparePanel()
      renderRunDetail()
      return
    }
    runs.forEach(run => {
      const row = document.createElement('div')
      row.className = 'lab-run-row'
      const check = document.createElement('input')
      check.type = 'checkbox'
      check.checked = compareIds.has(run.id)
      check.title = '勾选以对比'
      check.onchange = () => {
        if (check.checked) compareIds.add(run.id)
        else compareIds.delete(run.id)
        renderComparePanel()
      }
      const copy = document.createElement('div')
      copy.style.cursor = 'pointer'
      const strong = document.createElement('strong')
      strong.textContent = run.name
      const small = document.createElement('small')
      small.textContent = `seed ${run.seed} · ${run.recordedAt?.slice(0, 19).replace('T', ' ') || ''}`
      copy.append(strong, small)
      copy.onclick = () => { selectedRunId = run.id; renderRunDetail() }

      const tmpl = document.createElement('span')
      tmpl.style.fontSize = '12px'
      tmpl.textContent = run.template
      const status = document.createElement('span')
      status.className = 'lab-run-status'
      status.textContent = run.status
      const success = document.createElement('b')
      success.style.fontSize = '13px'
      success.textContent = formatMetricValue(run.metrics?.success_rate)
      const rm = document.createElement('button')
      rm.type = 'button'
      rm.className = 'secondary'
      rm.style.cssText = 'min-height:28px;padding:0 7px'
      rm.title = '删除记录'
      rm.innerHTML = '<i data-lucide="trash-2"></i>'
      rm.onclick = () => {
        runs = runs.filter(r => r.id !== run.id)
        compareIds.delete(run.id)
        saveRuns(runs)
        renderRuns()
      }
      row.append(check, copy, tmpl, status, success, rm)
      table.append(row)
    })
    createIcons({ root: table, icons: iconSet })
    renderComparePanel()
    renderRunDetail()
  }

  async function ensureInspectorMounted() {
    if (inspectorHandle || inspectorLoading || disposed) return
    inspectorLoading = true
    try {
      const { mountLabInspector } = await import('./lab-inspector.js')
      if (disposed) return
      const mountEl = $('#labInspectorMount')
      if (!mountEl) return
      inspectorHandle = mountLabInspector(mountEl, {
        onSubmitModel: () => {
          closeFeaturePage()
          callbacks.improve?.()
        },
        onOpenAlignment: () => {
          closeFeaturePage()
          callbacks.openAlignment?.({})
        },
      })
    } catch (err) {
      if (!disposed) {
        const p = document.createElement('p')
        p.className = 'fp-empty'
        p.textContent = `3D 质检台加载失败：${String(err?.message || err)}`
        $('#labInspectorMount').replaceChildren(p)
      }
    } finally {
      inspectorLoading = false
    }
  }

  function selectTab(key) {
    const target = TAB_ALIASES[key] || 'overview'
    tabs.forEach(btn => {
      const active = btn.dataset.labTab === target
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-selected', String(active))
    })
    for (const [name, panel] of panels) panel.hidden = name !== target
    history.replaceState(null, '', `${location.pathname}${location.search}#lab${target === 'overview' ? '' : `/${target}`}`)
    setActiveNav('lab')
    if (target === 'inspector') void ensureInspectorMounted()
  }

  // Bind UI
  $('[data-lab-close]').onclick = () => closeFeaturePage()
  tabs.forEach(btn => { btn.onclick = () => selectTab(btn.dataset.labTab) })
  root.querySelectorAll('[data-lab-goto]').forEach(btn => { btn.onclick = () => selectTab(btn.dataset.labGoto) })
  $('#labTemplateFilter').onchange = renderTemplates
  $('#labDownloadSampleSchema').onclick = () => {
    downloadText('isaac-sim-result-template.json', JSON.stringify(buildExampleResultTemplate(), null, 2))
    $('#labOverviewStatus').textContent = '已下载 result.json 模板（字段均为空值，需由真实 runner 填充）。'
  }

  const expTmplSel = $('#labExperimentTemplate')
  LAB_TEMPLATES.forEach(t => expTmplSel.add(new Option(`${t.name} · ${t.type}`, t.id)))
  const draft = loadDraft()
  const expForm = $('#labExperimentForm')
  if (draft) {
    if (draft.name) expForm.elements.name.value = draft.name
    if (draft.templateId) expForm.elements.templateId.value = draft.templateId
    if (draft.sceneUsdPath) expForm.elements.sceneUsdPath.value = draft.sceneUsdPath
    if (draft.hypothesis) expForm.elements.hypothesis.value = draft.hypothesis
    if (draft.seed != null) expForm.elements.seed.value = String(draft.seed)
    if (draft.episodes != null) expForm.elements.episodes.value = String(draft.episodes)
    if (draft.physics?.dt != null) expForm.elements.dt.value = String(draft.physics.dt)
    if (draft.randomization) expForm.elements.randomization.value = draft.randomization
  }
  expForm.addEventListener('input', updatePreview)
  $('#labSaveDraft').onclick = () => {
    try {
      localStorage.setItem(EXPERIMENT_DRAFT_KEY, JSON.stringify(currentExperimentConfig()))
      $('#labExperimentStatus').textContent = '实验草稿已保存到当前浏览器。'
    } catch {
      $('#labExperimentStatus').textContent = '浏览器未允许本地保存，请直接导出 .zip。'
    }
  }
  $('#labDownloadZip').onclick = () => {
    const cfg = currentExperimentConfig()
    const bytes = buildLabExperimentZipBytes(cfg)
    const slug = cfg.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'isaac-experiment'
    downloadBlob(new Blob([bytes], { type: 'application/zip' }), `${slug}-isaac-bundle.zip`)
    $('#labExperimentStatus').textContent = `已导出 ${slug}-isaac-bundle.zip。`
  }
  $('#labCopyRunCmd').onclick = () => copyText(
    'python run_experiment_template.py --config experiment.json --output result.json --headless',
    $('#labExperimentStatus'),
    '运行命令',
  )

  $('#labPublishForm').onsubmit = ev => {
    ev.preventDefault()
    const form = new FormData(ev.currentTarget)
    const payload = {
      schema: 'openzgca.isaac-sim.template/v1',
      name: String(form.get('name') || '').trim(),
      type: form.get('type'),
      researchQuestion: String(form.get('question') || '').trim(),
      requiredArtifacts: ['campus.usda or asset USD', 'experiment.json', 'evaluation runner'],
    }
    downloadText(`${payload.name || 'isaac-template'}.json`, JSON.stringify(payload, null, 2))
    $('#labTemplateStatus').textContent = '模板清单 JSON 已导出。'
  }

  async function importResultFile(file) {
    if (!file) return
    try {
      const imported = parseLabRunResults(await file.text())
      runs = [...imported, ...runs]
      selectedRunId = imported[0]?.id || selectedRunId
      saveRuns(runs)
      renderRuns()
      $('#labRunStatus').textContent = `已导入 ${imported.length} 条真实运行记录。`
    } catch (err) {
      $('#labRunStatus').textContent = `导入失败：${err.message || err}`
    }
  }
  $('#labImportBtn').onclick = () => $('#labResultInput').click()
  $('#labResultInput').onchange = async ev => {
    const file = ev.target.files?.[0]
    try {
      await importResultFile(file)
    } finally {
      ev.target.value = ''
    }
  }
  const runsPanel = panels.get('runs')
  if (runsPanel) {
    runsPanel.addEventListener('dragover', ev => { ev.preventDefault() })
    runsPanel.addEventListener('drop', ev => {
      ev.preventDefault()
      const file = ev.dataTransfer?.files?.[0]
      if (file) void importResultFile(file)
    })
  }
  $('#labExportJsonReport').onclick = () => downloadText('openzgca-lab-runs.json', JSON.stringify({ schema: 'openzgca.isaac-sim.report/v1', runs }, null, 2))
  $('#labExportMdReport').onclick = () => downloadText('openzgca-lab-runs.md', runsToMarkdownReport(runs), 'text/markdown')
  $('#labClearRuns').onclick = () => {
    runs = []
    compareIds.clear()
    selectedRunId = ''
    saveRuns(runs)
    renderRuns()
    $('#labRunStatus').textContent = '已清空本地运行记录。'
  }

  root.addEventListener('featurepage-dispose', () => {
    disposed = true
    inspectorHandle?.destroy?.()
    inspectorHandle = null
  }, { once: true })

  renderUsdCommands()
  renderTemplates()
  renderRuns()
  updatePreview()
  selectTab(tab)
}

export { mountLabWorkbench }
