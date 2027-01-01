import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  createIcons, ArrowDown, ArrowUp, Camera, Copy, Download, Eye, Film, FolderOpen,
  Image as ImageIcon, Layers, Pause, Play, Plus, RefreshCw, Repeat, RotateCcw,
  Save, Square, Trash2, Upload, Video, X, Monitor, ChevronsLeftRight,
} from 'lucide'
import map from './maps/zgca/map.json'
import { openFeaturePage, closeFeaturePage, setActiveNav } from './feature-state.js'
import { useCampusForStudio } from './view/explorer.js'
import {
  EASING_MODES,
  EXPORT_PRESETS,
  LOOK_PRESETS,
  SEQUENCE_PRESETS,
  buildTimeline,
  formatTimecode,
  fovFromLens,
  generatePresetMove,
  lensFromFov,
  normalizeKeyframe,
  parseProject,
  poseFromOrbit,
  sampleCameraAtTime,
  sampleTrajectoryPoints,
  serializeProject,
} from './studio-camera.js'
import { detectExportCapabilities, exportStillPng, exportStudioVideo } from './studio-video.js'
import { createBlenderZipBytes } from './studio-blender.js'
import './studio-workbench.css'

const iconSet = {
  ArrowDown, ArrowUp, Camera, Copy, Download, Eye, Film, FolderOpen,
  Image: ImageIcon, Layers, Pause, Play, Plus, RefreshCw, Repeat, RotateCcw,
  Save, Square, Trash2, Upload, Video, X, Monitor, ChevronsLeftRight,
}

const PROJECTS_KEY = 'openzgca.studio.projects.v1'
const TAB_ALIASES = {
  director: 'director',
  shots: 'director',
  guide: 'director',
  export: 'export',
  queue: 'export',
  gallery: 'export',
  presets: 'presets',
  scenes: 'presets',
  templates: 'presets',
  desk: 'presets',
  examples: 'presets',
}

const ALL_PLACES = [
  { id: 'home', name: map.name, ...map.home },
  ...map.places,
]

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

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

function disposeObject(obj) {
  if (!obj) return
  obj.traverse(child => {
    child.geometry?.dispose?.()
    for (const mat of [child.material].flat().filter(Boolean)) mat.dispose?.()
  })
}

function readSavedProjects() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeSavedProjects(list) {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

function buildFrustumGeometry() {
  const pts = [
    [0, 0, 0], [-1.1, 0.65, -2.0],
    [0, 0, 0], [1.1, 0.65, -2.0],
    [0, 0, 0], [1.1, -0.65, -2.0],
    [0, 0, 0], [-1.1, -0.65, -2.0],
    [-1.1, 0.65, -2.0], [1.1, 0.65, -2.0],
    [1.1, 0.65, -2.0], [1.1, -0.65, -2.0],
    [1.1, -0.65, -2.0], [-1.1, -0.65, -2.0],
    [-1.1, -0.65, -2.0], [-1.1, 0.65, -2.0],
  ].flat()
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pts, 3))
  return geo
}

function mountStudioWorkbench({ initialTab = 'director', callbacks = {} } = {}) {
  const root = openFeaturePage('studio')
  if (!root) return
  if (root.childElementCount) root.dispatchEvent(new Event('featurepage-dispose'))

  const normalizedInitial = TAB_ALIASES[initialTab] || 'director'
  let activeTab = normalizedInitial

  const defaultSeq = SEQUENCE_PRESETS[0]
  let projectName = defaultSeq.title
  let keyframes = defaultSeq.keyframes.map((kf, i) => normalizeKeyframe(kf, i))
  let selectedId = keyframes[0]?.id || ''
  let lighting = { ...defaultSeq.lighting }
  let lookId = defaultSeq.look || 'natural'
  let exposure = LOOK_PRESETS.find(l => l.id === lookId)?.exposure ?? 1.0
  let exportPresetId = '720p24'
  let preferFormat = 'auto'
  let showOverlay = true
  let showSafeFrame = true
  let loopPlayback = true
  let playing = false
  let currentTime = 0
  let outputs = []
  let disposed = false
  let rafId = null
  let lastTick = 0
  let scrubbing = false
  let exporting = false
  let exportAbort = null
  let blenderState = { engine: 'EEVEE', samples: 16, format: 'MP4' }

  const canvasAbort = new AbortController()
  let campus = null
  let renderer = null
  let webglCanvas = null
  let studioControls = null
  let studioCamera = new T.PerspectiveCamera(45, 16 / 9, 0.15, 6800)
  const studioOverlay = new T.Group()
  studioOverlay.name = 'StudioCameraOverlay'
  let playheadMesh = null
  const pressedKeys = new Set()

  root.innerHTML = `
    <div class="fp-shell studio-shell">
      <div class="studio-topbar">
        <div class="studio-brand-copy">
          <small>Studio / Spatial Media &amp; Camera Sequencer</small>
          <h1>Studio</h1>
          <p>在真实三维校园里取景、编排平滑运镜、浏览器直出视频，或导出 Blender 4.x 本地渲染工程包。</p>
        </div>
        <div class="studio-topbar-right">
          <div class="fp-tabs studio-tabs" role="tablist" aria-label="Studio 工作区">
            <button type="button" role="tab" data-studio-tab="director">三维运镜导演台</button>
            <button type="button" role="tab" data-studio-tab="export">出片与 Blender 包</button>
            <button type="button" role="tab" data-studio-tab="presets">预设与空间舞台</button>
          </div>
          <button type="button" class="fp-close" data-studio-close title="关闭 Studio" aria-label="关闭 Studio"><i data-lucide="x"></i></button>
        </div>
      </div>

      <section data-studio-panel="director" class="studio-panel">
        <div class="studio-director-grid">
          <aside class="studio-rail">
            <div class="studio-rail-head">
              <div><small>Keyframes</small><h2>镜头关键帧</h2></div>
              <span id="studioKfCount" style="font-size:12px;color:#54706c;font-weight:700"></span>
            </div>
            <button type="button" class="primary studio-capture-btn" id="studioCaptureBtn"><i data-lucide="camera"></i>捕捉当前视角</button>
            <div>
              <small style="display:block;margin-bottom:5px;color:#58716d;font-size:11px;font-weight:650">快速生成运镜（基于当前视角）</small>
              <div class="studio-quick-moves">
                <button type="button" data-studio-move="orbit">环绕</button>
                <button type="button" data-studio-move="dive">俯冲</button>
                <button type="button" data-studio-move="dolly-in">推近</button>
                <button type="button" data-studio-move="dolly-out">拉远</button>
                <button type="button" data-studio-move="truck">横移</button>
                <button type="button" data-studio-move="timelapse">延时</button>
              </div>
            </div>
            <label style="display:grid;gap:4px;font-size:11px;color:#58716d;font-weight:650">切换预设序列
              <select id="studioQuickPreset" style="padding:6px 8px;font-size:12px;border:1px solid #c9dad5;border-radius:6px"></select>
            </label>
            <div id="studioKfList" class="studio-kf-list"></div>
          </aside>

          <section class="studio-stage-card">
            <div class="studio-stage-toolbar">
              <select id="studioLandmarkJump" aria-label="跳转校园地标"></select>
              <button type="button" class="studio-chip-toggle" id="studioToggleOverlay" aria-pressed="true"><i data-lucide="layers"></i>轨迹</button>
              <button type="button" class="studio-chip-toggle" id="studioToggleSafe" aria-pressed="true"><i data-lucide="eye"></i>构图框</button>
              <span class="studio-hud-mini" id="studioCamHud">35mm · 00:00.0</span>
            </div>
            <div class="studio-viewport-stage" id="studioViewportStage">
              <div class="studio-stage-loading" id="studioStageLoading">
                <strong>正在接入三维校园场景…</strong>
                <small>首次载入需构建建筑与光照，请稍候</small>
              </div>
              <div class="studio-safe-frame" id="studioSafeFrame">
                <div class="studio-safe-box" id="studioSafeBox"></div>
              </div>
              <div class="studio-viewport-hud" id="studioPosHud">拖拽旋转 · 右键平移 · 滚轮缩放 · WASD/QE 微调 · 空格播放</div>
            </div>
          </section>

          <aside class="studio-rail studio-inspector">
            <div class="studio-rail-head">
              <div><small>Inspector</small><h2>镜头与光影</h2></div>
            </div>
            <label>当前关键帧名称<input id="studioKfName" type="text" maxlength="60"></label>
            <div class="studio-form-2">
              <label>焦距 (mm)<input id="studioKfLens" type="number" min="16" max="120" step="1"></label>
              <label>滚转 (°)<input id="studioKfRoll" type="number" min="-30" max="30" step="1"></label>
              <label>过渡时长 (s)<input id="studioKfDuration" type="number" min="0.5" max="60" step="0.5"></label>
              <label>停留 (s)<input id="studioKfHold" type="number" min="0" max="30" step="0.5"></label>
            </div>
            <label>缓动曲线<select id="studioKfEasing"></select></label>
            <button type="button" class="secondary" id="studioOverwriteKf" style="min-height:32px;font-size:12px"><i data-lucide="refresh-cw"></i>用当前视角覆盖选中帧</button>

            <div class="studio-section-divider">
              <small style="color:#087b67;font-size:10px;font-weight:750;letter-spacing:.06em;text-transform:uppercase">Scene Lighting</small>
              <div class="studio-seg" id="studioTimeSeg" role="group" aria-label="时段">
                <button type="button" data-studio-time="0">白昼</button>
                <button type="button" data-studio-time="1">黄昏</button>
                <button type="button" data-studio-time="2">夜晚</button>
              </div>
              <div class="studio-seg" id="studioSeasonSeg" role="group" aria-label="季节">
                <button type="button" data-studio-season="0">常规</button>
                <button type="button" data-studio-season="1">秋季</button>
                <button type="button" data-studio-season="2">雪景</button>
              </div>
            </div>

            <div class="studio-section-divider">
              <label>画面风格 (Look)<select id="studioLookSelect"></select></label>
              <label class="studio-label-row" for="studioExposure">曝光度 <span id="studioExposureVal">1.00</span></label>
              <input id="studioExposure" type="range" min="0.4" max="2.2" step="0.02" value="1">
            </div>

            <div class="studio-hint-box">实时预览与导出使用相同的全画幅 36mm 焦距换算与调色滤镜；网页出片完全在你的浏览器本地执行。</div>
          </aside>
        </div>

        <div class="studio-timeline-card">
          <div class="studio-transport">
            <button type="button" class="primary" id="studioPlayBtn"><i data-lucide="play"></i><span>播放</span></button>
            <button type="button" class="secondary" id="studioResetPlay"><i data-lucide="rotate-ccw"></i>起点</button>
            <button type="button" class="secondary active" id="studioLoopBtn" aria-pressed="true"><i data-lucide="repeat"></i>循环</button>
            <button type="button" class="secondary" id="studioStillBtn"><i data-lucide="image"></i>导出静帧 PNG</button>
            <button type="button" class="secondary" data-studio-goto="export"><i data-lucide="video"></i>去导出视频</button>
            <span class="studio-timecode" id="studioTimecode">00:00.0 / 00:00.0</span>
          </div>
          <div class="studio-track-wrap" id="studioTrackWrap" aria-label="运镜时间线">
            <div class="studio-track-segments" id="studioTrackSegments"></div>
            <div class="studio-track-markers" id="studioTrackMarkers"></div>
            <div class="studio-playhead" id="studioPlayhead"></div>
          </div>
          <output id="studioDirectorStatus" class="fp-status" aria-live="polite"></output>
        </div>
      </section>

      <section data-studio-panel="export" class="studio-panel" hidden>
        <div class="studio-export-grid">
          <section class="fp-panel">
            <div class="fp-panel-head">
              <div><small>Level 2 · Browser Local Render</small><h2>浏览器逐帧导出视频</h2></div>
              <span class="studio-cap-badge" id="studioCapBadge">正在检测编码能力…</span>
            </div>
            <div class="studio-preset-cards" id="studioExportPresets"></div>
            <div class="studio-form-2" style="margin-bottom:10px">
              <label>封装偏好
                <select id="studioPreferFormat">
                  <option value="auto">自动（优先 MP4 / H.264）</option>
                  <option value="mp4">优先 MP4 (WebCodecs)</option>
                  <option value="webm">优先 WebM (VP9/VP8)</option>
                </select>
              </label>
              <label>导出帧数预估
                <output id="studioFrameEstimate" style="padding:7px 9px;border:1px solid #d4e1dd;border-radius:6px;background:#f7faf9;font-variant-numeric:tabular-nums;font-size:13px">—</output>
              </label>
            </div>
            <div class="fp-actions">
              <button type="button" class="primary" id="studioStartExport"><i data-lucide="film"></i>开始逐帧渲染并导出</button>
              <button type="button" class="secondary" id="studioCancelExport" hidden><i data-lucide="square"></i>取消导出</button>
              <button type="button" class="secondary" id="studioExportStill2"><i data-lucide="image"></i>仅导出当前帧 PNG</button>
            </div>
            <div class="studio-progress-bar"><i id="studioExportBar"></i></div>
            <output id="studioExportStatus" class="fp-status" style="margin-top:6px" aria-live="polite"></output>
            <div class="studio-export-monitor-wrap" id="studioExportMonitorWrap">
              <div class="studio-export-monitor-placeholder" id="studioExportMonitorHint">导出时这里会实时显示逐帧渲染画面（固定时间步，不掉帧）。</div>
            </div>
          </section>

          <aside class="fp-panel">
            <div class="fp-panel-head">
              <div><small>Level 3 · Local Workstation</small><h2>Blender 4.x 专业工程包</h2></div>
            </div>
            <p style="font-size:13px;margin-top:0">网站服务器不执行重渲染。下载工程包后，在你自己的电脑上用 Blender EEVEE 或 Cycles 渲染电影级成片。</p>
            <div class="studio-form-2" style="margin-bottom:10px">
              <label>渲染引擎
                <select id="studioBlenderEngine">
                  <option value="EEVEE">EEVEE / EEVEE Next</option>
                  <option value="CYCLES">Cycles 路径追踪</option>
                </select>
              </label>
              <label>采样数 (Samples)
                <input id="studioBlenderSamples" type="number" min="8" max="1024" step="8" value="16">
              </label>
              <label>输出格式
                <select id="studioBlenderFormat">
                  <option value="MP4">MP4 / H.264</option>
                  <option value="PNG_SEQUENCE">PNG 序列帧</option>
                </select>
              </label>
              <label>项目名称
                <input id="studioProjectName" type="text" maxlength="80">
              </label>
            </div>
            <div class="fp-actions">
              <button type="button" class="primary" id="studioDownloadBlenderZip"><i data-lucide="download"></i>下载 Blender 工程包 (.zip)</button>
              <button type="button" class="secondary" id="studioExportPathJson"><i data-lucide="copy"></i>导出路径 JSON</button>
            </div>
            <ul class="studio-bundle-list">
              <li>camera.json — 双坐标系关键帧与逐帧烘焙 (36mm 传感器)</li>
              <li>lighting.json — 太阳方向、色温与曝光（对齐校园光照）</li>
              <li>render.json — 引擎、分辨率、帧率与输出格式</li>
              <li>build_scene.py — 自动导入 .usda / .glb / .blend 并建相机</li>
              <li>render.py / render.bat / render.sh — 本机一键渲染脚本</li>
              <li>README.md — 与 tools/usd/optimize_usd.py 搭配指南</li>
            </ul>
            <output id="studioBlenderStatus" class="fp-status" style="margin-top:8px" aria-live="polite"></output>
          </aside>
        </div>

        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Session Outputs</small><h2>本次导出成片</h2></div>
            <span id="studioReelCount" style="font-size:12px;color:#55706c;font-weight:650">0 项</span>
          </div>
          <div id="studioReelGrid" class="studio-reel-grid"></div>
        </section>
      </section>

      <section data-studio-panel="presets" class="studio-panel" hidden>
        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Cinematic Presets</small><h2>一键运镜预设</h2></div>
            <span style="font-size:12px;color:#56706c">载入后自动切回导演台并开始实时播放</span>
          </div>
          <div id="studioSeqGrid" class="studio-seq-grid"></div>
        </section>

        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Campus Stages</small><h2>校园地标取景台</h2></div>
          </div>
          <div id="studioLandmarkGrid" class="studio-landmark-grid"></div>
        </section>

        <section class="fp-panel">
          <div class="fp-panel-head">
            <div><small>Local Project Storage</small><h2>工程保存与交换</h2></div>
          </div>
          <div class="studio-project-bar">
            <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:#36524e">工程名称
              <input id="studioSaveName" type="text" maxlength="80" placeholder="例如：学院宣传片 v1">
            </label>
            <div class="fp-actions" style="margin-top:0">
              <button type="button" class="primary" id="studioSaveProject"><i data-lucide="save"></i>保存至浏览器</button>
              <button type="button" class="secondary" id="studioExportProject"><i data-lucide="download"></i>导出工程 JSON</button>
              <label class="fp-file-button"><i data-lucide="upload"></i>导入 JSON<input id="studioImportProject" type="file" accept=".json,application/json" hidden></label>
            </div>
          </div>
          <div class="studio-saved-row">
            <select id="studioSavedSelect"><option value="">暂无已保存工程</option></select>
            <button type="button" class="secondary" id="studioLoadProject"><i data-lucide="folder-open"></i>载入</button>
            <button type="button" class="secondary" id="studioDeleteProject"><i data-lucide="trash-2"></i>删除</button>
          </div>
          <output id="studioProjectStatus" class="fp-status" style="margin-top:6px" aria-live="polite"></output>
        </section>

        <section class="fp-panel">
          <div class="fp-panel-head"><div><small>Related Tools</small><h2>空间创作相关入口</h2></div></div>
          <div class="fp-actions" style="margin-top:0">
            <button type="button" class="secondary" id="studioOpenDesk"><i data-lucide="monitor"></i>打开工位定制</button>
            <button type="button" class="secondary" id="studioOpenExamples"><i data-lucide="chevrons-left-right"></i>查看共建前后对比展厅</button>
          </div>
        </section>
      </section>
    </div>`

  createIcons({ root, icons: iconSet })

  const $ = sel => root.querySelector(sel)
  const stageEl = $('#studioViewportStage')
  const loadingEl = $('#studioStageLoading')
  const safeFrameEl = $('#studioSafeFrame')
  const safeBoxEl = $('#studioSafeBox')
  const hudEl = $('#studioCamHud')
  const posHudEl = $('#studioPosHud')
  const directorStatus = $('#studioDirectorStatus')
  const exportStatus = $('#studioExportStatus')
  const blenderStatus = $('#studioBlenderStatus')
  const projectStatus = $('#studioProjectStatus')
  const exportMonitorWrap = $('#studioExportMonitorWrap')
  const exportMonitorHint = $('#studioExportMonitorHint')
  const panels = new Map([...root.querySelectorAll('[data-studio-panel]')].map(el => [el.dataset.studioPanel, el]))
  const tabs = [...root.querySelectorAll('[data-studio-tab]')]

  const activePreset = () => EXPORT_PRESETS.find(p => p.id === exportPresetId) || EXPORT_PRESETS[0]
  const activeLook = () => LOOK_PRESETS.find(l => l.id === lookId) || LOOK_PRESETS[0]
  const totalDur = () => buildTimeline(keyframes).totalDuration

  function setStatus(el, msg) {
    if (el) el.textContent = msg
  }

  function applyLookAndExposure() {
    const look = activeLook()
    if (webglCanvas) webglCanvas.style.filter = look.filter === 'none' ? '' : look.filter
    if (renderer) {
      renderer.toneMapping = look.toneMapping === 'aces' ? T.ACESFilmicToneMapping : T.NeutralToneMapping
      renderer.toneMappingExposure = exposure
    }
    $('#studioLookSelect').value = lookId
    $('#studioExposure').value = String(exposure)
    $('#studioExposureVal').textContent = exposure.toFixed(2)
    renderOnce()
  }

  function syncLightingUI() {
    root.querySelectorAll('[data-studio-time]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.studioTime) === lighting.time)
    })
    root.querySelectorAll('[data-studio-season]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.studioSeason) === lighting.season)
    })
  }

  function setLighting(nextTime, nextSeason) {
    lighting = {
      time: Math.max(0, Math.min(2, Number(nextTime) || 0)),
      season: Math.max(0, Math.min(2, Number(nextSeason) || 0)),
    }
    syncLightingUI()
    campus?.setLighting?.(lighting.time, lighting.season)
    renderOnce()
  }

  function updateSafeFrame() {
    safeFrameEl.hidden = !showSafeFrame
    $('#studioToggleSafe').setAttribute('aria-pressed', String(showSafeFrame))
    if (!showSafeFrame) return
    const rect = stageEl.getBoundingClientRect()
    const w = Math.max(100, rect.width - 24)
    const h = Math.max(100, rect.height - 24)
    const preset = activePreset()
    const targetAspect = preset.width / preset.height
    let boxW = w
    let boxH = boxW / targetAspect
    if (boxH > h) {
      boxH = h
      boxW = boxH * targetAspect
    }
    safeBoxEl.style.width = `${Math.round(boxW)}px`
    safeBoxEl.style.height = `${Math.round(boxH)}px`
  }

  function resizeViewport() {
    if (!renderer || !webglCanvas || exporting) return
    const w = stageEl.clientWidth
    const h = stageEl.clientHeight
    if (!w || !h) return
    const dpr = Math.min(window.devicePixelRatio || 1, campus?.lite ? 1 : 1.5)
    renderer.setPixelRatio(dpr)
    renderer.setSize(w, h, false)
    studioCamera.aspect = w / h
    const preset = activePreset()
    const curLens = sampleCameraAtTime(keyframes, currentTime).lens
    studioCamera.fov = fovFromLens(curLens, studioCamera.aspect)
    studioCamera.updateProjectionMatrix()
    updateSafeFrame()
    void preset
    renderOnce()
  }

  function clampCameraAboveGround(cam, target) {
    if (!campus?.groundAt) return
    const g = campus.groundAt(cam.position.x, cam.position.z, 0)
    const minY = (Number.isFinite(g) ? g : 0) + 0.65
    if (cam.position.y < minY) {
      cam.position.y = minY
      if (target) cam.lookAt(target)
    }
  }

  function applySampleToCamera(sample, cam, aspect) {
    cam.position.set(sample.position[0], sample.position[1], sample.position[2])
    cam.up.set(0, 1, 0)
    cam.aspect = aspect
    cam.fov = fovFromLens(sample.lens, aspect)
    cam.updateProjectionMatrix()
    cam.lookAt(sample.target[0], sample.target[1], sample.target[2])
    if (Math.abs(sample.roll || 0) > 0.001) {
      cam.rotateZ(T.MathUtils.degToRad(sample.roll))
    }
    cam.updateMatrixWorld()
    if (studioControls && cam === studioCamera && !exporting) {
      studioControls.target.set(sample.target[0], sample.target[1], sample.target[2])
    }
  }

  function updateHud(sample) {
    const dur = totalDur()
    const tc = `${formatTimecode(currentTime)} / ${formatTimecode(dur)}`
    $('#studioTimecode').textContent = tc
    const lens = sample ? Math.round(sample.lens) : Math.round(lensFromFov(studioCamera.fov, studioCamera.aspect))
    hudEl.textContent = `${lens}mm · ${tc}`
    const [x, y, z] = sample ? sample.position : studioCamera.position.toArray()
    posHudEl.textContent = `X ${x.toFixed(1)} · Y ${y.toFixed(1)} · Z ${z.toFixed(1)} · WASD/QE 微调 · 空格播放`
    const pct = dur > 0 ? Math.max(0, Math.min(100, (currentTime / dur) * 100)) : 0
    $('#studioPlayhead').style.left = `${pct}%`
    if (playheadMesh && sample) {
      playheadMesh.visible = showOverlay && keyframes.length >= 2
      playheadMesh.position.set(sample.position[0], sample.position[1], sample.position[2])
    }
  }

  function renderOnce() {
    if (disposed || !renderer || !campus || exporting || activeTab !== 'director') return
    studioOverlay.visible = showOverlay
    campus.update(performance.now() * 0.001, studioCamera)
    renderer.render(campus.scene, studioCamera)
  }

  function rebuildOverlay() {
    for (const child of [...studioOverlay.children]) {
      studioOverlay.remove(child)
      disposeObject(child)
    }
    playheadMesh = null
    if (!campus) return

    const trajPoints = sampleTrajectoryPoints(keyframes, 24)
    if (trajPoints.length >= 2) {
      const geo = new T.BufferGeometry().setFromPoints(trajPoints.map(p => new T.Vector3(p[0], p[1], p[2])))
      const mat = new T.LineBasicMaterial({ color: 0x00d9b8, depthTest: true, transparent: true, opacity: 0.92 })
      studioOverlay.add(new T.Line(geo, mat))
    }

    const baseFrustum = buildFrustumGeometry()
    keyframes.forEach(kf => {
      const isSelected = kf.id === selectedId
      const color = isSelected ? 0xffa630 : 0x22d3ee
      const mat = new T.LineBasicMaterial({ color })
      const frustum = new T.LineSegments(baseFrustum.clone(), mat)
      frustum.position.set(...kf.position)
      frustum.lookAt(...kf.target)
      studioOverlay.add(frustum)

      const dot = new T.Mesh(
        new T.SphereGeometry(isSelected ? 1.15 : 0.78, 10, 8),
        new T.MeshBasicMaterial({ color }),
      )
      dot.position.set(...kf.position)
      studioOverlay.add(dot)
    })
    baseFrustum.dispose()

    playheadMesh = new T.Mesh(
      new T.SphereGeometry(1.35, 12, 10),
      new T.MeshBasicMaterial({ color: 0xff5c1e }),
    )
    const sample = sampleCameraAtTime(keyframes, currentTime)
    playheadMesh.position.set(...sample.position)
    playheadMesh.visible = showOverlay && keyframes.length >= 2
    studioOverlay.add(playheadMesh)
    studioOverlay.visible = showOverlay
  }

  function renderTimeline() {
    const { entries, totalDuration } = buildTimeline(keyframes)
    const segs = $('#studioTrackSegments')
    const markers = $('#studioTrackMarkers')
    segs.replaceChildren()
    markers.replaceChildren()

    if (!entries.length) return
    const safeTotal = Math.max(0.1, totalDuration)
    entries.forEach((entry, idx) => {
      if (idx > 0) {
        const seg = document.createElement('div')
        seg.className = `studio-track-seg${entry.id === selectedId ? ' active' : ''}`
        seg.style.flex = `${Math.max(0.2, entry.duration)} 1 0`
        seg.textContent = entry.name
        segs.append(seg)
      }
      const diamond = document.createElement('button')
      diamond.type = 'button'
      diamond.className = `studio-kf-diamond${entry.id === selectedId ? ' active' : ''}`
      diamond.title = `${idx + 1}. ${entry.name} (${formatTimecode(entry.time)})`
      diamond.style.left = `${(entry.time / safeTotal) * 100}%`
      diamond.onclick = ev => {
        ev.stopPropagation()
        selectKeyframe(entry.id, true)
      }
      markers.append(diamond)
    })
    updateFrameEstimate()
  }

  function updateFrameEstimate() {
    const preset = activePreset()
    const dur = Math.max(0.5, totalDur())
    const frames = Math.max(2, Math.ceil(dur * preset.fps))
    $('#studioFrameEstimate').textContent = `${preset.width}×${preset.height} · ${preset.fps} fps · ${frames} 帧 (${dur.toFixed(1)}s)`
  }

  function syncInspector() {
    const kf = keyframes.find(item => item.id === selectedId) || keyframes[0]
    if (!kf) return
    selectedId = kf.id
    $('#studioKfName').value = kf.name
    $('#studioKfLens').value = String(kf.lens)
    $('#studioKfRoll').value = String(kf.roll)
    $('#studioKfDuration').value = String(kf.duration)
    $('#studioKfHold').value = String(kf.hold)
    $('#studioKfEasing').value = kf.easing
  }

  function renderKeyframeList() {
    const listEl = $('#studioKfList')
    listEl.replaceChildren()
    $('#studioKfCount').textContent = `${keyframes.length} 帧`
    keyframes.forEach((kf, idx) => {
      const card = document.createElement('article')
      card.className = `studio-kf-item${kf.id === selectedId ? ' active' : ''}`
      const num = document.createElement('span')
      num.className = 'studio-kf-num'
      num.textContent = String(idx + 1)
      const copy = document.createElement('div')
      copy.className = 'studio-kf-copy'
      const title = document.createElement('strong')
      title.textContent = kf.name
      const meta = document.createElement('small')
      meta.textContent = `${kf.lens}mm · ${idx === 0 ? '起点' : `${kf.duration}s`}${kf.hold > 0 ? ` +停${kf.hold}s` : ''}`
      copy.append(title, meta)

      const ops = document.createElement('div')
      ops.className = 'studio-kf-ops'
      const addOp = (icon, label, disabled, cls, fn) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.title = label
        b.setAttribute('aria-label', label)
        if (cls) b.className = cls
        b.disabled = disabled
        b.innerHTML = `<i data-lucide="${icon}"></i>`
        b.onclick = ev => { ev.stopPropagation(); fn() }
        ops.append(b)
      }
      addOp('arrow-up', '上移', idx === 0, '', () => moveKeyframe(idx, -1))
      addOp('arrow-down', '下移', idx === keyframes.length - 1, '', () => moveKeyframe(idx, 1))
      addOp('copy', '复制', false, '', () => duplicateKeyframe(idx))
      addOp('trash-2', '删除', keyframes.length <= 1, 'danger', () => deleteKeyframe(idx))

      card.append(num, copy, ops)
      card.onclick = () => selectKeyframe(kf.id, true)
      listEl.append(card)
    })
    createIcons({ root: listEl, icons: iconSet })
    syncInspector()
    renderTimeline()
    rebuildOverlay()
    updateHud(sampleCameraAtTime(keyframes, currentTime))
  }

  function jumpToTime(timeSec) {
    const dur = totalDur()
    currentTime = Math.max(0, Math.min(dur, Number(timeSec) || 0))
    const sample = sampleCameraAtTime(keyframes, currentTime)
    applySampleToCamera(sample, studioCamera, studioCamera.aspect)
    updateHud(sample)
    renderOnce()
  }

  function selectKeyframe(id, seek = false) {
    selectedId = id
    if (seek) {
      pausePlayback()
      const { entries } = buildTimeline(keyframes)
      const hit = entries.find(e => e.id === id)
      if (hit) jumpToTime(hit.time)
    }
    renderKeyframeList()
    renderOnce()
  }

  function moveKeyframe(idx, delta) {
    const nextIdx = idx + delta
    if (nextIdx < 0 || nextIdx >= keyframes.length) return
    const copy = [...keyframes]
    const [item] = copy.splice(idx, 1)
    copy.splice(nextIdx, 0, item)
    keyframes = copy
    currentTime = Math.min(currentTime, totalDur())
    renderKeyframeList()
    renderOnce()
  }

  function duplicateKeyframe(idx) {
    const src = keyframes[idx]
    if (!src) return
    const clone = normalizeKeyframe({
      ...src,
      id: `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: `${src.name} 副本`,
    }, idx + 1)
    keyframes.splice(idx + 1, 0, clone)
    selectedId = clone.id
    renderKeyframeList()
    renderOnce()
  }

  function deleteKeyframe(idx) {
    if (keyframes.length <= 1) return
    keyframes.splice(idx, 1)
    selectedId = keyframes[Math.min(idx, keyframes.length - 1)]?.id || ''
    currentTime = Math.min(currentTime, totalDur())
    renderKeyframeList()
    renderOnce()
  }

  function captureCurrentPose(name) {
    const target = studioControls ? studioControls.target.toArray() : [12, 4, -30]
    const lens = Math.round(Math.max(16, Math.min(120, lensFromFov(studioCamera.fov, studioCamera.aspect))))
    return normalizeKeyframe({
      id: `kf-${Date.now().toString(36)}-${keyframes.length + 1}`,
      name: name || `镜头 ${keyframes.length + 1}`,
      position: studioCamera.position.toArray(),
      target,
      lens,
      roll: 0,
      duration: 4,
      hold: 0,
      easing: 'smooth',
    }, keyframes.length)
  }

  function setPlayButtonUI() {
    const btn = $('#studioPlayBtn')
    btn.innerHTML = `<i data-lucide="${playing ? 'pause' : 'play'}"></i><span>${playing ? '暂停' : '播放'}</span>`
    createIcons({ root: btn, icons: iconSet })
  }

  function pausePlayback() {
    if (!playing) return
    playing = false
    studioCamera.up.set(0, 1, 0)
    if (studioControls) studioControls.update()
    setPlayButtonUI()
  }

  function startPlayback() {
    if (keyframes.length < 2) {
      setStatus(directorStatus, '至少需要 2 个关键帧才能播放运镜。')
      return
    }
    if (currentTime >= totalDur()) currentTime = 0
    playing = true
    lastTick = performance.now()
    setPlayButtonUI()
    setStatus(directorStatus, '正在实时播放运镜（拖拽画布或按空格暂停）。')
  }

  function togglePlayback() {
    if (playing) pausePlayback()
    else startPlayback()
  }

  function loadSequencePreset(preset, autoPlay = true) {
    if (!preset) return
    pausePlayback()
    projectName = preset.title
    $('#studioProjectName').value = projectName
    $('#studioSaveName').value = projectName
    keyframes = preset.keyframes.map((kf, i) => normalizeKeyframe(kf, i))
    selectedId = keyframes[0]?.id || ''
    lookId = preset.look || 'natural'
    exposure = LOOK_PRESETS.find(l => l.id === lookId)?.exposure ?? 1.0
    if (preset.lighting) setLighting(preset.lighting.time, preset.lighting.season)
    applyLookAndExposure()
    currentTime = 0
    renderKeyframeList()
    jumpToTime(0)
    if (autoPlay && activeTab === 'director') startPlayback()
    setStatus(directorStatus, `已载入预设「${preset.title}」。`)
  }

  function selectTab(nextTab) {
    const tab = TAB_ALIASES[nextTab] || 'director'
    activeTab = tab
    if (tab !== 'director') pausePlayback()
    tabs.forEach(btn => {
      const active = btn.dataset.studioTab === tab
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-selected', String(active))
    })
    for (const [name, panel] of panels) panel.hidden = name !== tab
    history.replaceState(null, '', `${location.pathname}${location.search}#studio${tab === 'director' ? '' : `/${tab}`}`)
    setActiveNav('studio')
    if (tab === 'director') {
      requestAnimationFrame(() => resizeViewport())
    } else if (tab === 'export') {
      updateFrameEstimate()
      refreshExportCapabilities()
    }
  }

  function renderExportPresets() {
    const wrap = $('#studioExportPresets')
    wrap.replaceChildren()
    for (const preset of EXPORT_PRESETS) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = `studio-export-preset${preset.id === exportPresetId ? ' active' : ''}`
      b.innerHTML = `<strong>${preset.label}</strong><small>${preset.desc}</small>`
      b.onclick = () => {
        exportPresetId = preset.id
        renderExportPresets()
        updateSafeFrame()
        updateFrameEstimate()
        refreshExportCapabilities()
      }
      wrap.append(b)
    }
  }

  async function refreshExportCapabilities() {
    const preset = activePreset()
    const caps = await detectExportCapabilities(preset)
    if (disposed) return
    $('#studioCapBadge').textContent = caps.summary
  }

  function renderReel() {
    const grid = $('#studioReelGrid')
    $('#studioReelCount').textContent = `${outputs.length} 项`
    grid.replaceChildren()
    if (!outputs.length) {
      grid.innerHTML = '<p class="fp-empty" style="grid-column:1/-1">尚未导出视频或静帧。点击上方「开始逐帧渲染并导出」或「导出静帧 PNG」生成你的第一件作品。</p>'
      return
    }
    outputs.forEach(item => {
      const card = document.createElement('article')
      card.className = 'studio-reel-card'
      if (item.kind === 'video') {
        const video = document.createElement('video')
        video.src = item.url
        video.controls = true
        video.loop = true
        video.playsInline = true
        video.muted = true
        card.append(video)
      } else {
        const img = document.createElement('img')
        img.src = item.url
        img.alt = item.filename
        card.append(img)
      }
      const meta = document.createElement('div')
      meta.className = 'studio-reel-meta'
      const title = document.createElement('strong')
      title.textContent = item.filename
      const info = document.createElement('small')
      info.textContent = item.summary
      const actions = document.createElement('div')
      actions.className = 'studio-reel-actions'
      const dl = document.createElement('button')
      dl.type = 'button'
      dl.className = 'primary'
      dl.style.cssText = 'min-height:30px;padding:0 10px;font-size:12px'
      dl.innerHTML = '<i data-lucide="download"></i>下载'
      dl.onclick = () => downloadBlob(item.blob, item.filename)
      const rm = document.createElement('button')
      rm.type = 'button'
      rm.className = 'secondary'
      rm.style.cssText = 'min-height:30px;padding:0 10px;font-size:12px'
      rm.innerHTML = '<i data-lucide="trash-2"></i>移除'
      rm.onclick = () => {
        URL.revokeObjectURL(item.url)
        outputs = outputs.filter(o => o.id !== item.id)
        renderReel()
      }
      actions.append(dl, rm)
      meta.append(title, info, actions)
      card.append(meta)
      grid.append(card)
    })
    createIcons({ root: grid, icons: iconSet })
  }

  function addOutputEntry(entry) {
    outputs.unshift({ ...entry, id: `out-${Date.now().toString(36)}-${outputs.length}`, url: URL.createObjectURL(entry.blob) })
    renderReel()
  }

  async function renderStillAction() {
    if (!campus || !renderer || !webglCanvas || exporting) {
      setStatus(directorStatus, '场景尚未就绪或正在导出中。')
      return
    }
    const preset = activePreset()
    const prevOverlay = studioOverlay.visible
    const prevTime = currentTime
    const savedParent = webglCanvas.parentElement
    exporting = true
    try {
      studioOverlay.visible = false
      const aspect = preset.width / preset.height
      const blob = await exportStillPng({
        width: preset.width,
        height: preset.height,
        lookFilter: activeLook().filter,
        renderFrame: async () => {
          renderer.setPixelRatio(1)
          renderer.setSize(preset.width, preset.height, false)
          const sample = sampleCameraAtTime(keyframes, prevTime)
          applySampleToCamera(sample, studioCamera, aspect)
          campus.update(prevTime, studioCamera)
          renderer.render(campus.scene, studioCamera)
          return webglCanvas
        },
      })
      const filename = `openzgca-studio-${preset.width}x${preset.height}-${Date.now()}.png`
      addOutputEntry({
        kind: 'image',
        blob,
        filename,
        summary: `PNG 静帧 · ${preset.width}×${preset.height} · ${formatBytes(blob.size)}`,
      })
      setStatus(directorStatus, `静帧已生成 (${formatBytes(blob.size)})，可在「出片与 Blender 包」中查看或下载。`)
      setStatus(exportStatus, `静帧已导出：${filename} (${formatBytes(blob.size)})。`)
    } catch (err) {
      setStatus(directorStatus, `静帧导出失败：${err.message || err}`)
      setStatus(exportStatus, `静帧导出失败：${err.message || err}`)
    } finally {
      exporting = false
      studioOverlay.visible = prevOverlay
      if (savedParent && webglCanvas.parentElement !== savedParent) savedParent.prepend(webglCanvas)
      resizeViewport()
      renderOnce()
    }
  }

  async function startVideoExport() {
    if (exporting || !campus || !renderer || !webglCanvas) {
      setStatus(exportStatus, '场景尚未就绪，请稍候。')
      return
    }
    if (keyframes.length < 2) {
      setStatus(exportStatus, '至少需要 2 个关键帧才能导出视频。')
      return
    }
    pausePlayback()
    const preset = activePreset()
    const duration = Math.max(0.5, totalDur())
    const look = activeLook()
    exportAbort = new AbortController()
    exporting = true
    $('#studioStartExport').disabled = true
    $('#studioCancelExport').hidden = false
    $('#studioExportBar').style.width = '0%'
    exportMonitorHint.hidden = true
    const prevOverlay = studioOverlay.visible
    const exportStarted = performance.now()

    // Move the live WebGL canvas into the visible Export monitor so browsers never throttle hidden frames.
    exportMonitorWrap.prepend(webglCanvas)
    studioOverlay.visible = false
    renderer.setPixelRatio(1)
    renderer.setSize(preset.width, preset.height, false)

    try {
      const result = await exportStudioVideo({
        width: preset.width,
        height: preset.height,
        fps: preset.fps,
        bitrate: preset.bitrate,
        totalDuration: duration,
        preferFormat,
        lookFilter: look.filter,
        signal: exportAbort.signal,
        renderFrame: async timeSec => {
          const sample = sampleCameraAtTime(keyframes, timeSec)
          applySampleToCamera(sample, studioCamera, preset.width / preset.height)
          campus.update(timeSec, studioCamera)
          renderer.render(campus.scene, studioCamera)
          return webglCanvas
        },
        onProgress: ({ frame, totalFrames, phase }) => {
          const pct = Math.min(100, (frame / Math.max(1, totalFrames)) * 100)
          $('#studioExportBar').style.width = `${pct.toFixed(1)}%`
          if (phase === 'muxing') {
            setStatus(exportStatus, `正在封装 ${totalFrames} 帧视频容器…`)
          } else {
            const elapsedSec = (performance.now() - exportStarted) / 1000
            const rate = frame / Math.max(0.05, elapsedSec)
            const etaSec = Math.max(0, (totalFrames - frame) / Math.max(0.05, rate))
            setStatus(exportStatus, `正在渲染第 ${frame}/${totalFrames} 帧 (${pct.toFixed(0)}%) · 预计剩余 ${etaSec.toFixed(1)}s`)
          }
        },
      })
      const slug = (projectName || 'openzgca').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'openzgca'
      const filename = `${slug}-${result.width}x${result.height}-${result.fps}fps.${result.extension}`
      addOutputEntry({
        kind: 'video',
        blob: result.blob,
        filename,
        summary: `${result.encoderLabel} · ${result.width}×${result.height} · ${result.frameCount} 帧 · ${formatBytes(result.blob.size)} · 用时 ${(result.elapsedMs / 1000).toFixed(1)}s`,
      })
      $('#studioExportBar').style.width = '100%'
      setStatus(exportStatus, `导出完成：${filename} (${formatBytes(result.blob.size)}，${result.encoderLabel})`)
    } catch (err) {
      if (err?.name === 'AbortError') {
        setStatus(exportStatus, '已取消导出。')
      } else {
        setStatus(exportStatus, `导出失败：${err.message || err}`)
      }
      $('#studioExportBar').style.width = '0%'
    } finally {
      exporting = false
      exportAbort = null
      studioOverlay.visible = prevOverlay
      exportMonitorHint.hidden = false
      stageEl.prepend(webglCanvas)
      $('#studioStartExport').disabled = false
      $('#studioCancelExport').hidden = true
      const curSample = sampleCameraAtTime(keyframes, currentTime)
      applySampleToCamera(curSample, studioCamera, Math.max(0.2, stageEl.clientWidth) / Math.max(1, stageEl.clientHeight))
      resizeViewport()
    }
  }

  function refreshSavedProjects(selectedName = '') {
    const sel = $('#studioSavedSelect')
    const saved = readSavedProjects()
    sel.replaceChildren(new Option(saved.length ? '选择已保存工程' : '暂无已保存工程', ''))
    saved.forEach(item => sel.add(new Option(item.name, item.name)))
    if (selectedName && saved.some(s => s.name === selectedName)) sel.value = selectedName
  }

  function buildStaticSelects() {
    const easingSel = $('#studioKfEasing')
    EASING_MODES.forEach(m => easingSel.add(new Option(m.label, m.id)))

    const lookSel = $('#studioLookSelect')
    LOOK_PRESETS.forEach(l => lookSel.add(new Option(l.label, l.id)))

    const quickPresetSel = $('#studioQuickPreset')
    SEQUENCE_PRESETS.forEach(p => quickPresetSel.add(new Option(`${p.title} (${p.tag})`, p.id)))

    const landmarkSel = $('#studioLandmarkJump')
    landmarkSel.add(new Option('快速跳转地标…', ''))
    ALL_PLACES.forEach(p => landmarkSel.add(new Option(p.name, p.id)))

    const seqGrid = $('#studioSeqGrid')
    SEQUENCE_PRESETS.forEach(preset => {
      const card = document.createElement('button')
      card.type = 'button'
      card.className = 'studio-seq-card'
      card.innerHTML = `<small>${preset.tag}</small><strong>${preset.title}</strong><p>${preset.desc}</p>`
      card.onclick = () => {
        selectTab('director')
        loadSequencePreset(preset, true)
      }
      seqGrid.append(card)
    })

    const lmGrid = $('#studioLandmarkGrid')
    ALL_PLACES.forEach(place => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = place.name
      btn.onclick = () => {
        const pose = poseFromOrbit(place.target, place.orbit || [0.45, 0.55, 100])
        pausePlayback()
        selectTab('director')
        studioCamera.position.set(...pose.position)
        studioControls?.target.set(...pose.target)
        studioControls?.update()
        clampCameraAboveGround(studioCamera, studioControls?.target)
        renderOnce()
        setStatus(directorStatus, `已跳转至「${place.name}」，可点击「捕捉当前视角」加入序列。`)
      }
      lmGrid.append(btn)
    })
  }

  function stepKeyboardNudge(dt) {
    if (!studioControls || playing || exporting || activeTab !== 'director' || !pressedKeys.size) return
    const speed = (pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight') ? 68 : 26) * dt
    const forward = new T.Vector3()
    studioCamera.getWorldDirection(forward)
    forward.y = 0
    if (forward.lengthSq() > 1e-6) forward.normalize()
    const right = new T.Vector3().crossVectors(forward, studioCamera.up).normalize()
    const delta = new T.Vector3()
    if (pressedKeys.has('KeyW')) delta.addScaledVector(forward, speed)
    if (pressedKeys.has('KeyS')) delta.addScaledVector(forward, -speed)
    if (pressedKeys.has('KeyD')) delta.addScaledVector(right, speed)
    if (pressedKeys.has('KeyA')) delta.addScaledVector(right, -speed)
    if (pressedKeys.has('KeyE')) delta.y += speed * 0.7
    if (pressedKeys.has('KeyQ')) delta.y -= speed * 0.7
    if (delta.lengthSq() > 0) {
      studioCamera.position.add(delta)
      studioControls.target.add(delta)
      clampCameraAboveGround(studioCamera, studioControls.target)
      studioControls.update()
      renderOnce()
      updateHud(null)
    }
  }

  function animationLoop(now) {
    if (disposed) return
    rafId = requestAnimationFrame(animationLoop)
    const dt = Math.min(0.1, Math.max(0, (now - lastTick) / 1000))
    lastTick = now
    if (exporting || activeTab !== 'director' || !campus || !renderer) return

    if (playing) {
      const dur = totalDur()
      if (dur > 0) {
        currentTime += dt
        if (currentTime >= dur) {
          if (loopPlayback) {
            currentTime = currentTime % dur
          } else {
            currentTime = dur
            pausePlayback()
          }
        }
        const sample = sampleCameraAtTime(keyframes, currentTime)
        applySampleToCamera(sample, studioCamera, studioCamera.aspect)
        updateHud(sample)
        renderOnce()
      }
      return
    }
    stepKeyboardNudge(dt)
    if (studioControls?.update()) {
      clampCameraAboveGround(studioCamera, studioControls.target)
      renderOnce()
    }
  }

  const onKeyDown = event => {
    const tag = event.target?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return
    if (event.code === 'Space' && activeTab === 'director' && !exporting && tag !== 'BUTTON') {
      event.preventDefault()
      togglePlayback()
      return
    }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
      pressedKeys.add(event.code)
    }
  }
  const onKeyUp = event => pressedKeys.delete(event.code)
  const onWindowBlur = () => pressedKeys.clear()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onWindowBlur)

  // Wire UI events
  $('[data-studio-close]').onclick = () => closeFeaturePage()
  tabs.forEach(btn => { btn.onclick = () => selectTab(btn.dataset.studioTab) })
  root.querySelectorAll('[data-studio-goto]').forEach(btn => { btn.onclick = () => selectTab(btn.dataset.studioGoto) })

  $('#studioCaptureBtn').onclick = () => {
    pausePlayback()
    const kf = captureCurrentPose()
    keyframes.push(kf)
    selectedId = kf.id
    renderKeyframeList()
    setStatus(directorStatus, `已添加关键帧「${kf.name}」（共 ${keyframes.length} 帧）。`)
  }
  $('#studioOverwriteKf').onclick = () => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (!kf) return
    pausePlayback()
    const next = captureCurrentPose(kf.name)
    Object.assign(kf, { position: next.position, target: next.target, lens: next.lens })
    renderKeyframeList()
    setStatus(directorStatus, `已用当前视角覆盖「${kf.name}」。`)
  }
  root.querySelectorAll('[data-studio-move]').forEach(btn => {
    btn.onclick = () => {
      pausePlayback()
      const target = studioControls ? studioControls.target.toArray() : [12, 4, -30]
      const lens = Math.round(lensFromFov(studioCamera.fov, studioCamera.aspect))
      const generated = generatePresetMove(btn.dataset.studioMove, studioCamera.position.toArray(), target, lens)
      keyframes = generated
      selectedId = keyframes[0]?.id || ''
      currentTime = 0
      renderKeyframeList()
      startPlayback()
      setStatus(directorStatus, `已生成「${btn.textContent}」运镜序列（${generated.length} 帧）。`)
    }
  })
  $('#studioQuickPreset').onchange = event => {
    const found = SEQUENCE_PRESETS.find(p => p.id === event.target.value)
    if (found) loadSequencePreset(found, true)
  }
  $('#studioLandmarkJump').onchange = event => {
    const place = ALL_PLACES.find(p => p.id === event.target.value)
    event.target.value = ''
    if (!place) return
    pausePlayback()
    const pose = poseFromOrbit(place.target, place.orbit || [0.45, 0.55, 100])
    studioCamera.position.set(...pose.position)
    studioControls?.target.set(...pose.target)
    studioControls?.update()
    clampCameraAboveGround(studioCamera, studioControls?.target)
    renderOnce()
    updateHud(null)
  }
  $('#studioToggleOverlay').onclick = () => {
    showOverlay = !showOverlay
    $('#studioToggleOverlay').setAttribute('aria-pressed', String(showOverlay))
    studioOverlay.visible = showOverlay
    if (playheadMesh) playheadMesh.visible = showOverlay && keyframes.length >= 2
    renderOnce()
  }
  $('#studioToggleSafe').onclick = () => {
    showSafeFrame = !showSafeFrame
    updateSafeFrame()
  }

  // Inspector bindings
  $('#studioKfName').oninput = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (kf) { kf.name = e.target.value.slice(0, 60); renderKeyframeList() }
  }
  $('#studioKfLens').oninput = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (!kf) return
    kf.lens = Math.max(16, Math.min(120, Number(e.target.value) || 35))
    studioCamera.fov = fovFromLens(kf.lens, studioCamera.aspect)
    studioCamera.updateProjectionMatrix()
    renderKeyframeList()
    renderOnce()
  }
  $('#studioKfRoll').oninput = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (!kf) return
    kf.roll = Math.max(-30, Math.min(30, Number(e.target.value) || 0))
    renderKeyframeList()
  }
  $('#studioKfDuration').oninput = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (!kf) return
    kf.duration = Math.max(0.5, Math.min(60, Number(e.target.value) || 4))
    currentTime = Math.min(currentTime, totalDur())
    renderKeyframeList()
  }
  $('#studioKfHold').oninput = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (!kf) return
    kf.hold = Math.max(0, Math.min(30, Number(e.target.value) || 0))
    currentTime = Math.min(currentTime, totalDur())
    renderKeyframeList()
  }
  $('#studioKfEasing').onchange = e => {
    const kf = keyframes.find(item => item.id === selectedId)
    if (kf) { kf.easing = e.target.value; renderTimeline() }
  }

  root.querySelectorAll('[data-studio-time]').forEach(btn => {
    btn.onclick = () => setLighting(Number(btn.dataset.studioTime), lighting.season)
  })
  root.querySelectorAll('[data-studio-season]').forEach(btn => {
    btn.onclick = () => setLighting(lighting.time, Number(btn.dataset.studioSeason))
  })
  $('#studioLookSelect').onchange = e => {
    lookId = e.target.value
    const look = activeLook()
    exposure = look.exposure
    applyLookAndExposure()
  }
  $('#studioExposure').oninput = e => {
    exposure = Math.max(0.4, Math.min(2.2, Number(e.target.value) || 1.0))
    applyLookAndExposure()
  }

  // Timeline & transport
  $('#studioPlayBtn').onclick = togglePlayback
  $('#studioResetPlay').onclick = () => { pausePlayback(); jumpToTime(0) }
  $('#studioLoopBtn').onclick = () => {
    loopPlayback = !loopPlayback
    $('#studioLoopBtn').classList.toggle('active', loopPlayback)
    $('#studioLoopBtn').setAttribute('aria-pressed', String(loopPlayback))
  }
  $('#studioStillBtn').onclick = renderStillAction
  $('#studioExportStill2').onclick = renderStillAction

  const trackWrap = $('#studioTrackWrap')
  const scrubToEvent = ev => {
    const rect = trackWrap.getBoundingClientRect()
    const u = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)))
    pausePlayback()
    jumpToTime(u * totalDur())
  }
  trackWrap.onpointerdown = ev => {
    if (ev.target.closest('.studio-kf-diamond')) return
    scrubbing = true
    trackWrap.setPointerCapture?.(ev.pointerId)
    scrubToEvent(ev)
  }
  trackWrap.onpointermove = ev => { if (scrubbing) scrubToEvent(ev) }
  trackWrap.onpointerup = () => { scrubbing = false }
  trackWrap.onpointercancel = () => { scrubbing = false }

  // Export tab bindings
  $('#studioPreferFormat').onchange = e => { preferFormat = e.target.value }
  $('#studioStartExport').onclick = startVideoExport
  $('#studioCancelExport').onclick = () => exportAbort?.abort()
  $('#studioBlenderEngine').onchange = e => {
    blenderState.engine = e.target.value
    if (blenderState.engine === 'CYCLES' && blenderState.samples < 32) {
      blenderState.samples = 64
      $('#studioBlenderSamples').value = '64'
    }
  }
  $('#studioBlenderSamples').oninput = e => {
    blenderState.samples = Math.max(8, Math.min(1024, Number(e.target.value) || 16))
  }
  $('#studioBlenderFormat').onchange = e => { blenderState.format = e.target.value }
  $('#studioProjectName').value = projectName
  $('#studioProjectName').oninput = e => {
    projectName = e.target.value.slice(0, 80)
    $('#studioSaveName').value = projectName
  }
  $('#studioDownloadBlenderZip').onclick = () => {
    try {
      const preset = activePreset()
      const zipBytes = createBlenderZipBytes({
        projectName: projectName || 'OpenZGCA Studio Sequence',
        keyframes,
        lighting,
        look: lookId,
        exposure,
        render: {
          engine: blenderState.engine,
          width: preset.width,
          height: preset.height,
          fps: preset.fps,
          samples: blenderState.samples,
          format: blenderState.format,
        },
      })
      const slug = (projectName || 'openzgca').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'openzgca'
      const filename = `${slug}-blender-package.zip`
      downloadBlob(new Blob([zipBytes], { type: 'application/zip' }), filename)
      setStatus(blenderStatus, `已导出 ${filename} (${formatBytes(zipBytes.byteLength)})。解压后在你本机运行 render.bat 或 render.sh。`)
    } catch (err) {
      setStatus(blenderStatus, `工程包导出失败：${err.message || err}`)
    }
  }
  $('#studioExportPathJson').onclick = () => {
    const project = serializeProject({ name: projectName, lighting, look: lookId, exposure, presetId: exportPresetId, keyframes })
    downloadText('openzgca-studio-path.json', JSON.stringify(project, null, 2))
    setStatus(blenderStatus, '路径与工程 JSON 已导出。')
  }

  // Presets & Project management
  $('#studioSaveName').value = projectName
  $('#studioSaveProject').onclick = () => {
    const name = $('#studioSaveName').value.trim() || projectName || '未命名校园短片'
    projectName = name
    $('#studioProjectName').value = name
    const saved = readSavedProjects()
    const entry = serializeProject({ name, lighting, look: lookId, exposure, presetId: exportPresetId, keyframes })
    const idx = saved.findIndex(item => item.name === name)
    if (idx >= 0) saved[idx] = entry
    else saved.unshift(entry)
    if (writeSavedProjects(saved)) {
      refreshSavedProjects(name)
      setStatus(projectStatus, `已保存「${name}」到当前浏览器。`)
    } else {
      setStatus(projectStatus, '浏览器未允许本地保存，请改用「导出工程 JSON」。')
    }
  }
  $('#studioLoadProject').onclick = () => {
    const name = $('#studioSavedSelect').value
    const found = readSavedProjects().find(item => item.name === name)
    if (!found) return setStatus(projectStatus, '请先选择一个已保存工程。')
    try {
      const proj = parseProject(found)
      projectName = proj.name
      keyframes = proj.keyframes
      selectedId = keyframes[0]?.id || ''
      lookId = proj.look
      exposure = proj.exposure
      exportPresetId = EXPORT_PRESETS.some(p => p.id === proj.presetId) ? proj.presetId : exportPresetId
      setLighting(proj.lighting.time, proj.lighting.season)
      applyLookAndExposure()
      renderExportPresets()
      currentTime = 0
      renderKeyframeList()
      selectTab('director')
      jumpToTime(0)
      setStatus(projectStatus, `已载入「${proj.name}」。`)
    } catch (err) {
      setStatus(projectStatus, `工程载入失败：${err.message || err}`)
    }
  }
  $('#studioDeleteProject').onclick = () => {
    const name = $('#studioSavedSelect').value
    if (!name) return setStatus(projectStatus, '请先选择要删除的工程。')
    const next = readSavedProjects().filter(item => item.name !== name)
    if (writeSavedProjects(next)) {
      refreshSavedProjects()
      setStatus(projectStatus, `已删除「${name}」。`)
    }
  }
  $('#studioExportProject').onclick = () => {
    const project = serializeProject({ name: projectName, lighting, look: lookId, exposure, presetId: exportPresetId, keyframes })
    downloadText('openzgca-studio-project.json', JSON.stringify(project, null, 2))
    setStatus(projectStatus, '工程 JSON 已导出。')
  }
  $('#studioImportProject').onchange = async ev => {
    const file = ev.target.files?.[0]
    if (!file) return
    try {
      const proj = parseProject(await file.text())
      projectName = proj.name
      $('#studioProjectName').value = proj.name
      $('#studioSaveName').value = proj.name
      keyframes = proj.keyframes
      selectedId = keyframes[0]?.id || ''
      lookId = proj.look
      exposure = proj.exposure
      exportPresetId = EXPORT_PRESETS.some(p => p.id === proj.presetId) ? proj.presetId : exportPresetId
      setLighting(proj.lighting.time, proj.lighting.season)
      applyLookAndExposure()
      renderExportPresets()
      currentTime = 0
      renderKeyframeList()
      selectTab('director')
      jumpToTime(0)
      setStatus(projectStatus, `已导入「${proj.name}」（${keyframes.length} 帧）。`)
    } catch (err) {
      setStatus(projectStatus, `工程 JSON 无法解析：${err.message || err}`)
    } finally {
      ev.target.value = ''
    }
  }
  $('#studioOpenDesk').onclick = () => {
    closeFeaturePage()
    callbacks.openDesk?.()
  }
  $('#studioOpenExamples').onclick = () => {
    closeFeaturePage()
    location.hash = '#examples'
  }

  buildStaticSelects()
  renderExportPresets()
  renderKeyframeList()
  renderReel()
  syncLightingUI()
  refreshSavedProjects()
  selectTab(activeTab)

  const resizeObserver = new ResizeObserver(() => resizeViewport())
  resizeObserver.observe(stageEl)

  const cleanupStudio = () => {
    if (disposed) return
    disposed = true
    playing = false
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    exportAbort?.abort()
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onWindowBlur)
    resizeObserver.disconnect()
    if (webglCanvas && webglCanvas.parentElement !== stageEl) stageEl.prepend(webglCanvas)
    studioControls?.dispose()
    studioControls = null
    if (campus?.scene && studioOverlay.parent === campus.scene) {
      campus.scene.remove(studioOverlay)
    }
    for (const child of [...studioOverlay.children]) {
      studioOverlay.remove(child)
      disposeObject(child)
    }
    outputs.forEach(item => URL.revokeObjectURL(item.url))
    outputs = []
    canvasAbort.abort()
  }
  root.addEventListener('featurepage-dispose', cleanupStudio, { once: true })

  // Mount real 3D campus canvas
  useCampusForStudio(stageEl, canvasAbort.signal).then(acquired => {
    if (disposed) return
    campus = acquired.campus
    renderer = acquired.renderer
    webglCanvas = acquired.canvas
    studioCamera.far = campus.far || 6800
    studioControls = new OrbitControls(studioCamera, webglCanvas)
    studioControls.enableDamping = true
    studioControls.dampingFactor = 0.08
    studioControls.maxPolarAngle = Math.PI * 0.56
    studioControls.minDistance = 0.8
    studioControls.maxDistance = 4200
    studioControls.addEventListener('start', () => {
      pausePlayback()
      studioCamera.up.set(0, 1, 0)
    })
    studioControls.addEventListener('change', () => {
      if (!playing && !exporting) {
        clampCameraAboveGround(studioCamera, studioControls.target)
        updateHud(null)
        renderOnce()
      }
    })
    campus.scene.add(studioOverlay)
    campus.setLighting?.(lighting.time, lighting.season)
    applyLookAndExposure()
    loadingEl.hidden = true
    rebuildOverlay()
    jumpToTime(0)
    resizeViewport()
    lastTick = performance.now()
    rafId = requestAnimationFrame(animationLoop)
    void campus.ensureFullDistrict?.().then(() => {
      if (!disposed) renderOnce()
    })
  }).catch(err => {
    if (disposed || err?.name === 'AbortError') return
    loadingEl.hidden = false
    loadingEl.innerHTML = `<strong>三维校园载入失败</strong><small>${String(err?.message || err)}</small>`
  })
}

export { mountStudioWorkbench }
