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
  const seedValue = values.seed == null || values.seed === '' ? 42 : Number(values.seed)
  return {
    schema: LAB_EXPERIMENT_SCHEMA,
    name: String(values.name || `${template.name} Experiment`).trim().slice(0, 80),
    templateId: template.id,
    templateName: template.name,
    sceneUsdPath: String(values.sceneUsdPath || '.local/usd-export/openzgca_usd/campus.usda').trim(),
    hypothesis: String(values.hypothesis || '').trim().slice(0, 800),
    seed: Math.max(0, Math.min(999999, Math.floor(Number.isFinite(seedValue) ? seedValue : 42))),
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
      steps_per_episode: { type: 'integer' },
      duration_sec: { type: 'number' },
      config: { type: 'object' },
      metrics: {
        type: 'object',
        additionalProperties: { type: ['number', 'string', 'null'] },
      },
      notes: { type: 'string' },
      failures: { type: 'array' },
      recordedAt: { type: 'string' },
    },
  }

  const runnerPy = `"""Run a reproducible OpenZGCA stage smoke experiment in Isaac Sim.

The runner loads the configured USD stage, advances a fixed number of physics steps
for each episode, and records only metrics that it can measure itself. Task-specific
metrics (success rate, SPL, collisions, and so on) remain null until an evaluator
for the selected robot/task is supplied.
"""
from __future__ import annotations

import argparse
import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="OpenZGCA Isaac Sim Experiment Runner")
    parser.add_argument("--config", default="experiment.json", help="Path to experiment.json exported from Lab")
    parser.add_argument("--output", default="result.json", help="Output path for result JSON")
    parser.add_argument("--headless", action="store_true", help="Run SimulationApp headless")
    parser.add_argument(
        "--steps-per-episode",
        type=int,
        default=None,
        help="Override physics steps per episode (default: one simulated second)",
    )
    return parser.parse_args()


def _scene_path(config: dict) -> Path:
    raw = str(config.get("sceneUsdPath", "")).strip()
    if not raw or raw.startswith("（") or raw.startswith("("):
        raise ValueError("experiment.json 缺少可加载的 sceneUsdPath")
    candidate = Path(raw).expanduser()
    if candidate.is_absolute() and candidate.is_file():
        return candidate.resolve()
    config_dir = Path(str(config.get("_configDir", Path.cwd()))).expanduser()
    candidates = [
        Path.cwd() / candidate,
        config_dir / candidate,
    ]
    for item in candidates:
        if item.is_file():
            return item.resolve()
    tried = ", ".join(str(item.resolve()) for item in candidates)
    raise FileNotFoundError(f"找不到 sceneUsdPath: {raw}；已检查 {tried}")


def _requested_metrics(config: dict) -> list[str]:
    values = config.get("metrics", [])
    if not isinstance(values, list):
        return []
    return [str(value).strip() for value in values if str(value).strip()]


def _public_config(config: dict) -> dict:
    return {key: value for key, value in config.items() if not key.startswith("_")}


def _runtime_metrics(
    requested: list[str],
    *,
    completed_episodes: int,
    total_steps: int,
    physics_dt: float,
    wall_time: float,
    simulated_time: float | None = None,
) -> dict:
    sim_time = round(
        total_steps * physics_dt if simulated_time is None else simulated_time,
        6,
    )
    elapsed = round(wall_time, 6)
    measured = {
        "episodes_completed": completed_episodes,
        "steps": total_steps,
        "sim_time_sec": sim_time,
        "wall_time_sec": elapsed,
        "duration_sec": elapsed,
        "real_time_factor": round(sim_time / elapsed, 6) if elapsed > 0 else None,
        "time": elapsed,
    }
    metrics = {key: measured.get(key) for key in requested}
    for key, value in measured.items():
        metrics.setdefault(key, value)
    return metrics


def run_experiment(config: dict, headless: bool, steps_per_episode: int | None = None) -> dict:
    """Run a stage-only smoke test; task evaluators can add domain metrics later."""
    started = time.perf_counter()
    app = None
    world = None
    completed_episodes = 0
    total_steps = 0
    simulated_time = 0.0
    step_count = None
    physics_dt = float(config.get("physics", {}).get("dt", 0.016))
    episodes = int(config.get("episodes", 1))
    seed = int(config.get("seed", 0))
    requested = _requested_metrics(config)
    try:
        if not 0.0001 <= physics_dt <= 1:
            raise ValueError("physics.dt 必须在 0.0001 到 1 秒之间")
        if episodes < 1:
            raise ValueError("episodes 必须是正整数")
        random.seed(seed)
        scene_path = _scene_path(config)

        # Isaac Sim must be bootstrapped before importing its core API modules.
        try:
            from isaacsim import SimulationApp
        except ImportError as exc:
            raise RuntimeError(
                "当前 Python 环境没有 Isaac Sim。请在 Isaac Sim 5.1/Isaac Lab 环境中运行此 runner。"
            ) from exc
        app = SimulationApp({"headless": bool(headless)})
        try:
            from isaacsim.core.api import World
        except ImportError:
            from omni.isaac.core import World
        try:
            from isaacsim.core.utils.stage import is_stage_loading, open_stage
        except ImportError:
            from omni.isaac.core.utils.stage import is_stage_loading, open_stage

        if open_stage(str(scene_path)) is False:
            raise RuntimeError(f"Isaac Sim 无法打开 USD 场景: {scene_path}")
        while is_stage_loading():
            app.update()

        try:
            world = World(
                stage_units_in_meters=float(config.get("physics", {}).get("metersPerUnit", 1.0)),
                physics_dt=physics_dt,
                rendering_dt=physics_dt,
            )
        except TypeError:
            world = World(physics_dt=physics_dt, rendering_dt=physics_dt)
        world.reset()

        step_count = steps_per_episode
        if step_count is None:
            step_count = max(1, min(10000, round(1 / physics_dt)))
        if step_count < 1:
            raise ValueError("steps-per-episode 必须是正整数")
        for _ in range(episodes):
            world.reset()
            for _ in range(step_count):
                before_index = getattr(world, "current_time_step_index", None)
                before_time = getattr(world, "current_time", None)
                try:
                    world.step(render=not headless)
                except TypeError:
                    world.step()
                after_index = getattr(world, "current_time_step_index", None)
                after_time = getattr(world, "current_time", None)
                if (
                    isinstance(before_index, int)
                    and isinstance(after_index, int)
                    and after_index <= before_index
                ):
                    raise RuntimeError("physics clock did not advance after world.step()")
                if (
                    isinstance(before_time, (int, float))
                    and isinstance(after_time, (int, float))
                    and after_time < before_time
                ):
                    raise RuntimeError("physics time moved backwards after world.step()")
                if isinstance(before_time, (int, float)) and isinstance(after_time, (int, float)):
                    simulated_time += max(0.0, float(after_time) - float(before_time))
                else:
                    simulated_time += physics_dt
                total_steps += 1
            completed_episodes += 1

        elapsed = time.perf_counter() - started
        metrics = _runtime_metrics(
            requested,
            completed_episodes=completed_episodes,
            total_steps=total_steps,
            physics_dt=physics_dt,
            wall_time=elapsed,
            simulated_time=simulated_time,
        )
        return {
            "schema": "${LAB_RESULT_SCHEMA}",
            "id": f"run-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')}",
            "name": str(config.get("name", "Isaac Sim Run")),
            "template": str(config.get("templateId", "unknown")),
            "status": "completed",
            "seed": seed,
            "episodes": episodes,
            "steps_per_episode": step_count,
            "duration_sec": round(elapsed, 6),
            "config": _public_config(config),
            "metrics": metrics,
            "notes": (
                "Isaac Sim stage smoke completed. Task-specific metrics remain null "
                "until a robot/task evaluator is configured."
            ),
            "failures": [],
            "recordedAt": datetime.now(timezone.utc).isoformat(),
        }
    except Exception as exc:
        elapsed = time.perf_counter() - started
        return {
            "schema": "${LAB_RESULT_SCHEMA}",
            "id": f"run-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')}",
            "name": str(config.get("name", "Isaac Sim Run")),
            "template": str(config.get("templateId", "unknown")),
            "status": "failed",
            "seed": seed,
            "episodes": episodes,
            "steps_per_episode": step_count,
            "duration_sec": round(elapsed, 6),
            "config": _public_config(config),
            "metrics": _runtime_metrics(
                requested,
                completed_episodes=completed_episodes,
                total_steps=total_steps,
                physics_dt=physics_dt,
                wall_time=elapsed,
                simulated_time=simulated_time,
            ),
            "notes": "Isaac Sim runner failed before completing the configured experiment.",
            "failures": [f"{type(exc).__name__}: {exc}"],
            "recordedAt": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        if world is not None:
            try:
                world.clear_instance()
            except Exception:
                pass
        if app is not None:
            try:
                app.close()
            except Exception:
                pass


def main() -> int:
    args = parse_args()
    config_path = Path(args.config).expanduser().resolve()
    output_path = Path(args.output).expanduser()
    cfg = json.loads(config_path.read_text(encoding="utf-8"))
    if not isinstance(cfg, dict):
        raise ValueError("experiment.json 必须是 JSON 对象")
    cfg["_configDir"] = str(config_path.parent)
    result = run_experiment(cfg, args.headless, args.steps_per_episode)
    output_path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {output_path}")
    return 0 if result["status"] == "completed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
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
2. 在已安装 Isaac Sim 5.1 / Isaac Lab 的 Python 环境中运行 \`run_experiment_template.py\`。该 runner 会加载 USD、执行 stage smoke，并记录真实的步数、仿真时间、墙钟时间和实时倍率；成功率、SPL、碰撞次数等任务指标须由你的机器人/策略 evaluator 提供。
3. 运行：
   \`\`\`bash
   python run_experiment_template.py --config experiment.json --output result.json --headless
   \`\`\`
4. 检查 \`result.json\` 的 \`status\`。Isaac Sim 不可用、USD 路径错误或仿真失败时 runner 返回非零退出码并写入 \`status: "failed"\`，不会伪造成功结果。
5. 将生成的 \`result.json\` 拖入或导入网页 \`#lab/runs\`，即可查看指标、多条运行对比与导出报告。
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
