import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'

export const LAB_EXPERIMENT_SCHEMA = 'openzgca.isaac-sim.experiment/v1'
export const LAB_RESULT_SCHEMA = 'openzgca.isaac-sim.result/v1'

export const USD_PIPELINE_COMMANDS = [
  {
    id: 'optimize',
    label: '全量导出与 4 轮优化 OpenUSD',
    desc: '生成 campus.usda（Z-up 米制、纯 UsdPreviewSurface、独立碰撞层与 Payload）。',
    command: 'python tools/usd/optimize_usd.py',
  },
  {
    id: 'validate',
    label: '严格校验 OpenUSD 导出包',
    desc: '检查 upAxis、地面 z=0、法线/UV、CollisionAPI 与 manifest SHA-256。',
    command: 'python tools/usd/validate_usd.py .local/usd-export/openzgca_usd',
  },
  {
    id: 'sync-dry',
    label: 'SSH 双向同步预演（推送至科研服务器）',
    desc: '先 dry-run 核对差异；默认保护远端 layers/sim_overrides.usda 不被覆盖。',
    command: 'python tools/usd/sync_usd_ssh.py --source .local/usd-export/openzgca_usd --target user@server:/path/to/openzgca_usd --direction push --dry-run',
  },
]

export const LAB_TEMPLATES = [
  {
    id: 'zgca-campus-usd',
    type: '环境',
    name: 'ZGCA Campus OpenUSD Scene',
    runtime: 'Isaac Sim 5.1 / OpenUSD Z-up',
    description: '由 tools/usd/optimize_usd.py 导出的大牛房校区户外场景，包含 Payload 可视层、独立物理碰撞层与 sim_overrides.usda 覆盖层。',
    usdEntry: '.local/usd-export/openzgca_usd/campus.usda',
    inputs: 'USD · CollisionAPI · PNG/JPG',
    metrics: '到达率 · SPL · 碰撞次数 · 最小障碍距',
    source: '仓库内置导出管线',
  },
  {
    id: 'zgca-c3-indoor-nav',
    type: '环境',
    name: 'C3 Reference Interior Template',
    runtime: 'Isaac Sim 5.1 / GLB → USD',
    description: '脱敏 C3 参考户型公开底模，适合室内避障、窄通道穿越与家庭服务机器人语义导航测试。',
    usdEntry: 'public/templates/c3-dorm-v1.zip',
    inputs: 'GLB / USD · RGB-D · 语义标签',
    metrics: '任务成功率 · 路径长度 · 擦碰次数',
    source: '脱敏公开模板',
  },
  {
    id: 'wheeled-amr-lidar',
    type: '机器人',
    name: 'Wheeled AMR + LiDAR Rig',
    runtime: 'Isaac Sim 5.1 / Isaac Lab 2.x',
    description: '差速或阿克曼移动底盘配 2D/3D 激光雷达与前视 RGB-D 传感器挂载协议，用于校园巡检与路径规划评估。',
    usdEntry: '（需在本地 Isaac Sim 绑定机器人资产 USD）',
    inputs: 'USD · 10 Hz LiDAR · Odometry',
    metrics: '覆盖率 · 定位漂移 · 控制延迟',
    source: '实验协议模板',
  },
  {
    id: 'quadruped-campus-locomotion',
    type: '任务',
    name: 'Quadruped Campus Locomotion',
    runtime: 'Isaac Lab 2.x / PhysX',
    description: '针对台阶、下沉广场坡道与砖石地面的四足机器人运动控制任务模板，支持摩擦与负载随机化。',
    usdEntry: '（需在本地 Isaac Lab 加载四足策略与场景）',
    inputs: 'USD · IMU · 关节本体感知',
    metrics: '存活时间 · 速度跟踪误差 · 能耗',
    source: '实验协议模板',
  },
  {
    id: 'manipulator-desk-pick',
    type: '任务',
    name: 'Desk Tabletop Manipulation',
    runtime: 'Isaac Sim 5.1 / Isaac Lab 2.x',
    description: '搭配工位模板桌面的抓取与摆放实验协议，记录目标位姿、随机种子与失败阶段标签。',
    usdEntry: 'public/templates/desk-single.zip',
    inputs: 'USD · RGB-D · 目标位姿',
    metrics: '抓取成功率 · 完成时间 · 碰撞次数',
    source: '公开工位模板',
  },
]

export function buildExperimentConfig(values = {}) {
  const metrics = Array.isArray(values.metrics)
    ? values.metrics.map(String).filter(Boolean)
    : ['success', 'time', 'collision']
  const templateId = String(values.templateId || LAB_TEMPLATES[0].id)
  const template = LAB_TEMPLATES.find(item => item.id === templateId) || LAB_TEMPLATES[0]
  return {
    schema: LAB_EXPERIMENT_SCHEMA,
    name: String(values.name || `${template.name} Experiment`).trim().slice(0, 80),
    templateId: template.id,
    templateName: template.name,
    sceneUsdPath: String(values.sceneUsdPath || '.local/usd-export/openzgca_usd/campus.usda').trim(),
    hypothesis: String(values.hypothesis || '').trim().slice(0, 800),
    seed: Math.max(0, Math.min(999999, Math.floor(Number(values.seed) || 42))),
    episodes: Math.max(1, Math.min(10000, Math.floor(Number(values.episodes) || 20))),
    physics: {
      dt: Math.max(0.001, Math.min(0.1, Number(values.dt) || 0.016)),
      upAxis: 'Z',
      metersPerUnit: 1.0,
    },
    randomization: String(values.randomization || '').trim().slice(0, 400),
    metrics: metrics.length ? metrics : ['success'],
    createdAt: new Date().toISOString(),
  }
}

export function buildExampleResultTemplate(experiment = null) {
  const cfg = experiment || buildExperimentConfig()
  return {
    schema: LAB_RESULT_SCHEMA,
    id: 'replace-with-real-run-id',
    name: `${cfg.name} (schema 示例，请勿当作真实实验)`,
    template: cfg.templateId,
    status: '完成',
    seed: cfg.seed,
    episodes: cfg.episodes,
    metrics: {
      success_rate: null,
      avg_time_sec: null,
      collision_count: null,
      spl: null,
    },
    notes: '由本地 Isaac Sim runner 填入真实数值后导入 Lab「运行与结果」。',
    failures: [],
    recordedAt: new Date().toISOString(),
  }
}

export function buildLabExperimentFiles(values = {}) {
  const config = values.schema === LAB_EXPERIMENT_SCHEMA ? values : buildExperimentConfig(values)
  const resultSchema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'OpenZGCA Isaac Sim Run Result',
    type: 'object',
    required: ['schema', 'id', 'name', 'template', 'seed', 'metrics'],
    properties: {
      schema: { const: LAB_RESULT_SCHEMA },
      id: { type: 'string' },
      name: { type: 'string' },
      template: { type: 'string' },
      status: { type: 'string' },
      seed: { type: 'integer' },
      episodes: { type: 'integer' },
      duration_sec: { type: 'number' },
      metrics: {
        type: 'object',
        additionalProperties: { type: ['number', 'string', 'null'] },
      },
      notes: { type: 'string' },
      failures: { type: 'array' },
      recordedAt: { type: 'string' },
    },
  }

  const runnerPy = `"""Template runner skeleton for executing OpenZGCA Lab experiments in Isaac Sim / Isaac Lab.

Replace the placeholder evaluation loop with your actual robot/controller/policy logic.
This script intentionally does NOT fabricate benchmark scores.
"""
from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="OpenZGCA Isaac Sim Experiment Runner Template")
    parser.add_argument("--config", default="experiment.json", help="Path to experiment.json exported from Lab")
    parser.add_argument("--output", default="result.json", help="Output path for result JSON")
    parser.add_argument("--headless", action="store_true", help="Run SimulationApp headless")
    return parser.parse_args()


def run_experiment(config: dict, headless: bool) -> dict:
    # TODO: Boot Isaac Sim SimulationApp({"headless": headless}) and open config["sceneUsdPath"].
    # from isaacsim import SimulationApp
    # app = SimulationApp({"headless": headless})
    started = time.time()
    metrics = {key: None for key in config.get("metrics", ["success"])}
    elapsed = round(time.time() - started, 3)
    return {
        "schema": "${LAB_RESULT_SCHEMA}",
        "id": f"run-{int(time.time())}",
        "name": config.get("name", "Isaac Sim Run"),
        "template": config.get("templateId", "unknown"),
        "status": "待填入实测指标",
        "seed": int(config.get("seed", 0)),
        "episodes": int(config.get("episodes", 1)),
        "duration_sec": elapsed,
        "metrics": metrics,
        "notes": "请接入你的 Isaac Sim SimulationApp 与策略评估逻辑后输出真实指标。",
        "failures": [],
        "recordedAt": datetime.now(timezone.utc).isoformat(),
    }


def main() -> None:
    args = parse_args()
    cfg = json.loads(Path(args.config).read_text(encoding="utf-8"))
    result = run_experiment(cfg, args.headless)
    out = Path(args.output)
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {out}")


if __name__ == "__main__":
    main()
`

  const readme = `# OpenZGCA Lab · Isaac Sim 实验包

实验名称：${config.name}
模板：${config.templateName} (${config.templateId})
场景 USD：${config.sceneUsdPath}
随机种子：${config.seed} · 回合数：${config.episodes} · 物理步长 dt：${config.physics.dt}s

## 在本机 / 科研服务器执行

1. 先生成或同步 OpenZGCA OpenUSD 场景：
   \`\`\`bash
   python tools/usd/optimize_usd.py
   python tools/usd/validate_usd.py .local/usd-export/openzgca_usd
   \`\`\`
2. 在已安装 Isaac Sim 5.1 / Isaac Lab 的 Python 环境中，补全 \`run_experiment_template.py\` 中的机器人、策略与评估循环。
3. 运行：
   \`\`\`bash
   python run_experiment_template.py --config experiment.json --output result.json --headless
   \`\`\`
4. 将生成的 \`result.json\` 拖入或导入网页 \`#lab/runs\`，即可查看指标、多条运行对比与导出报告。
`

  return {
    'experiment.json': JSON.stringify(config, null, 2),
    'run_experiment_template.py': runnerPy,
    'result_schema.json': JSON.stringify(resultSchema, null, 2),
    'README.md': readme,
  }
}

export function buildLabExperimentZipBytes(values = {}) {
  const files = buildLabExperimentFiles(values)
  const entries = {}
  for (const [name, content] of Object.entries(files)) {
    entries[name] = strToU8(content)
  }
  return zipSync(entries, { level: 6 })
}

export function parseLabRunResults(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw
  if (!data || typeof data !== 'object') throw new Error('结果 JSON 不是有效对象。')
  const items = Array.isArray(data.runs) ? data.runs : Array.isArray(data) ? data : [data]
  if (!items.length) throw new Error('JSON 中没有可导入的运行记录。')
  return items.map((run, index) => {
    if (!run || typeof run !== 'object') throw new Error(`第 ${index + 1} 条记录不是对象。`)
    const metricsObj = run.metrics && typeof run.metrics === 'object' ? { ...run.metrics } : {}
    if (run.success != null && metricsObj.success_rate == null) metricsObj.success_rate = run.success
    if (run.time != null && metricsObj.duration_sec == null) metricsObj.duration_sec = run.time
    return {
      id: String(run.id || `import-${Date.now().toString(36)}-${index}`),
      name: String(run.name || `Imported run ${index + 1}`).slice(0, 120),
      template: String(run.template || run.templateId || data.template || '未指定模板').slice(0, 80),
      status: String(run.status || '已导入').slice(0, 40),
      seed: Number.isFinite(Number(run.seed)) ? Number(run.seed) : 0,
      episodes: Number.isFinite(Number(run.episodes)) ? Number(run.episodes) : null,
      duration_sec: run.duration_sec ?? run.time ?? null,
      metrics: metricsObj,
      notes: String(run.notes || '').slice(0, 1000),
      failures: Array.isArray(run.failures) ? run.failures : [],
      recordedAt: String(run.recordedAt || new Date().toISOString()),
    }
  })
}

export function formatMetricValue(val) {
  if (val === null || val === undefined || val === '') return '—'
  if (typeof val === 'number') return Number.isInteger(val) ? String(val) : val.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  return String(val)
}

export function runsToMarkdownReport(runs = []) {
  const lines = [
    '# OpenZGCA Lab 实验运行报告',
    '',
    `导出时间：${new Date().toISOString()}`,
    `记录总数：${runs.length}`,
    '',
  ]
  if (!runs.length) {
    lines.push('暂无已导入的实验运行记录。')
    return lines.join('\n')
  }
  const metricKeys = [...new Set(runs.flatMap(r => Object.keys(r.metrics || {})))]
  const headers = ['运行名称', '模板', 'Seed', '状态', ...metricKeys]
  lines.push(`| ${headers.join(' | ')} |`)
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`)
  for (const run of runs) {
    const row = [
      run.name.replace(/\|/g, '/'),
      run.template.replace(/\|/g, '/'),
      String(run.seed),
      run.status.replace(/\|/g, '/'),
      ...metricKeys.map(k => formatMetricValue(run.metrics?.[k]).replace(/\|/g, '/')),
    ]
    lines.push(`| ${row.join(' | ')} |`)
  }
  return lines.join('\n')
}
