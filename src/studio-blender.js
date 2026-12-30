import { strToU8, zipSync } from 'three/addons/libs/fflate.module.js'
import {
  SENSOR_WIDTH_MM,
  buildTimeline,
  normalizeKeyframe,
  sampleCameraAtTime,
  threeToBlenderPosition,
} from './studio-camera.js'

// Matches src/maps/zgca/model/src/light.js `times` array.
const SUN_TIMES = [
  { key: 'day', label: '白昼', directionThree: [-0.85, 0.94, 0.74], intensity: 3.42, color: '#fff4e7' },
  { key: 'dusk', label: '黄昏', directionThree: [-0.64, 0.43, -0.69], intensity: 2.73, color: '#ffb46e' },
  { key: 'night', label: '夜晚', directionThree: [0.24, 0.61, -0.74], intensity: 0.35, color: '#b3ccff' },
]

const SEASONS = [
  { key: 'regular', label: '常规' },
  { key: 'autumn', label: '秋季' },
  { key: 'snow', label: '雪景' },
]

function round4(v) {
  return Math.round(Number(v) * 10000) / 10000
}

function roundVec3(v) {
  return [round4(v[0]), round4(v[1]), round4(v[2])]
}

function normalizeVector([x, y, z]) {
  const len = Math.hypot(x, y, z) || 1
  return [x / len, y / len, z / len]
}

export function buildBlenderPackageFiles({
  projectName = 'OpenZGCA Studio Sequence',
  keyframes = [],
  lighting = { time: 0, season: 0 },
  look = 'natural',
  exposure = 1.0,
  render = {},
} = {}) {
  const list = keyframes.length
    ? keyframes.map((kf, i) => normalizeKeyframe(kf, i))
    : [normalizeKeyframe({ name: '默认镜头', position: [12, 40, 120], target: [12, 4, -30], lens: 35 }, 0)]

  const fps = Math.max(12, Math.min(60, Math.round(Number(render.fps) || 24)))
  const width = Math.max(320, Math.round(Number(render.width) || 1920) & ~1)
  const height = Math.max(180, Math.round(Number(render.height) || 1080) & ~1)
  const engine = render.engine === 'CYCLES' ? 'CYCLES' : 'EEVEE'
  const samples = Math.max(8, Math.min(1024, Math.round(Number(render.samples) || (engine === 'CYCLES' ? 64 : 16))))
  const format = render.format === 'PNG_SEQUENCE' ? 'PNG_SEQUENCE' : 'MP4'

  const { totalDuration } = buildTimeline(list)
  const frameCount = Math.max(1, Math.ceil(Math.max(1 / fps, totalDuration) * fps))
  const bakedFrames = []
  for (let i = 0; i < frameCount; i++) {
    const t = i / fps
    const sample = sampleCameraAtTime(list, t)
    bakedFrames.push({
      frame: i + 1,
      time_sec: round4(t),
      position_blender: roundVec3(threeToBlenderPosition(sample.position)),
      target_blender: roundVec3(threeToBlenderPosition(sample.target)),
      position_three: roundVec3(sample.position),
      target_three: roundVec3(sample.target),
      lens_mm: round4(sample.lens),
      roll_deg: round4(sample.roll),
    })
  }

  const timeInfo = SUN_TIMES[Math.max(0, Math.min(2, Number(lighting.time) || 0))]
  const seasonInfo = SEASONS[Math.max(0, Math.min(2, Number(lighting.season) || 0))]
  const sunDirThree = normalizeVector(timeInfo.directionThree)
  const sunDirBlender = normalizeVector(threeToBlenderPosition(sunDirThree))

  const cameraJson = {
    schema: 'openzgca.studio.camera/v1',
    project: projectName,
    coordinate_system: {
      source: 'threejs_y_up_meters',
      blender: 'blender_z_up_meters',
      transform: '(x, y, z)_three -> (x, -z, y)_blender',
    },
    sensor_width_mm: SENSOR_WIDTH_MM,
    sensor_fit: 'AUTO',
    fps,
    duration_sec: round4(totalDuration),
    frame_count: frameCount,
    keyframes: list.map(kf => ({
      ...kf,
      position_blender: roundVec3(threeToBlenderPosition(kf.position)),
      target_blender: roundVec3(threeToBlenderPosition(kf.target)),
    })),
    frames: bakedFrames,
  }

  const lightingJson = {
    schema: 'openzgca.studio.lighting/v1',
    time: timeInfo.key,
    time_label: timeInfo.label,
    season: seasonInfo.key,
    season_label: seasonInfo.label,
    sun_direction_three: roundVec3(sunDirThree),
    sun_direction_blender: roundVec3(sunDirBlender),
    sun_color_hex: timeInfo.color,
    sun_intensity: timeInfo.intensity,
    exposure: round4(Number(exposure) || 1.0),
    look_preset: String(look || 'natural'),
  }

  const renderJson = {
    schema: 'openzgca.studio.render/v1',
    engine,
    width,
    height,
    fps,
    samples,
    format,
    output_dir: 'renders',
    output_name: 'openzgca_studio',
  }

  const buildScenePy = `"""Build an OpenZGCA Studio Blender 4.x scene from exported camera and lighting JSON.

Runs locally on the user's machine (never on the website server).
Examples:
  blender --background --python build_scene.py -- --scene path/to/campus.usda --out-blend scene.blend
  blender --background --python build_scene.py -- --scene path/to/campus.glb --out-blend scene.blend
  blender --python build_scene.py
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector


HERE = Path(__file__).resolve().parent


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="Build OpenZGCA Studio scene in Blender 4.x")
    parser.add_argument("--scene", default="", help="Optional path to .usda/.usdc/.usd/.glb/.gltf/.blend")
    parser.add_argument("--out-blend", default="", help="Optional output .blend file path")
    parser.add_argument("--camera-json", default=str(HERE / "camera.json"))
    parser.add_argument("--lighting-json", default=str(HERE / "lighting.json"))
    parser.add_argument("--render-json", default=str(HERE / "render.json"))
    return parser.parse_args(argv)


def clear_default_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_stage_scene(scene_path: str) -> None:
    if not scene_path:
        clear_default_scene()
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=20, y_subdivisions=20, size=200.0, location=(0.0, 0.0, 0.0))
        grid = bpy.context.active_object
        grid.name = "ReferenceGrid"
        return
    p = Path(scene_path).expanduser().resolve()
    if not p.exists():
        raise FileNotFoundError(f"Scene file not found: {p}")
    ext = p.suffix.lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(p))
    elif ext in {".usd", ".usda", ".usdc"}:
        clear_default_scene()
        bpy.ops.wm.usd_import(filepath=str(p))
    elif ext in {".glb", ".gltf"}:
        clear_default_scene()
        bpy.ops.import_scene.gltf(filepath=str(p))
    else:
        raise ValueError(f"Unsupported scene format: {ext}")


def hex_to_rgb(hex_str: str) -> tuple[float, float, float]:
    s = hex_str.lstrip("#")
    if len(s) != 6:
        return (1.0, 0.96, 0.9)
    return tuple(int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def look_quat(pos: Vector, target: Vector, roll_deg: float) -> Quaternion:
    direction = target - pos
    if direction.length < 1e-6:
        direction = Vector((0.0, 1.0, 0.0))
    quat = direction.to_track_quat("-Z", "Y")
    if abs(roll_deg) > 1e-4:
        roll_q = Quaternion((0.0, 0.0, 1.0), math.radians(roll_deg))
        quat = quat @ roll_q
    return quat


def configure_camera(camera_data: dict) -> bpy.types.Object:
    scene = bpy.context.scene
    cam_obj = bpy.data.objects.get("StudioCamera")
    if cam_obj is None:
        cam_block = bpy.data.cameras.new("StudioCamera")
        cam_obj = bpy.data.objects.new("StudioCamera", cam_block)
        scene.collection.objects.link(cam_obj)
    cam = cam_obj.data
    cam.sensor_width = float(camera_data.get("sensor_width_mm", 36.0))
    cam.sensor_fit = "AUTO"
    cam.clip_start = 0.1
    cam.clip_end = 8000.0
    cam_obj.rotation_mode = "QUATERNION"
    scene.camera = cam_obj

    frames = camera_data.get("frames", [])
    if not frames:
        raise RuntimeError("camera.json contains no baked frames.")

    scene.render.fps = int(camera_data.get("fps", 24))
    scene.frame_start = int(frames[0]["frame"])
    scene.frame_end = int(frames[-1]["frame"])

    prev_q = None
    for item in frames:
        frame = int(item["frame"])
        pos = Vector(item["position_blender"])
        tgt = Vector(item["target_blender"])
        q = look_quat(pos, tgt, float(item.get("roll_deg", 0.0)))
        if prev_q is not None and prev_q.dot(q) < 0.0:
            q = -q
        prev_q = q
        cam_obj.location = pos
        cam_obj.rotation_quaternion = q
        cam.lens = float(item.get("lens_mm", 35.0))
        cam_obj.keyframe_insert(data_path="location", frame=frame)
        cam_obj.keyframe_insert(data_path="rotation_quaternion", frame=frame)
        cam.keyframe_insert(data_path="lens", frame=frame)

    return cam_obj


def configure_lighting(lighting_data: dict) -> None:
    scene = bpy.context.scene
    sun_dir = Vector(lighting_data.get("sun_direction_blender", [-0.6, -0.5, 0.65])).normalized()
    sun_obj = bpy.data.objects.get("StudioSun")
    if sun_obj is None:
        sun_light = bpy.data.lights.new(name="StudioSun", type="SUN")
        sun_obj = bpy.data.objects.new(name="StudioSun", object_data=sun_light)
        scene.collection.objects.link(sun_obj)
    sun_obj.data.color = hex_to_rgb(lighting_data.get("sun_color_hex", "#fff4e7"))
    sun_obj.data.energy = float(lighting_data.get("sun_intensity", 3.4))
    sun_obj.rotation_mode = "QUATERNION"
    sun_obj.rotation_quaternion = (-sun_dir).to_track_quat("-Z", "Y")

    if scene.world is None:
        scene.world = bpy.data.worlds.new("StudioWorld")
    world = scene.world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "NISHITA"
    sky.sun_disc = True
    sky.sun_elevation = math.asin(max(-0.99, min(0.99, sun_dir.z)))
    sky.sun_rotation = math.atan2(sun_dir.x, sun_dir.y)
    time_key = lighting_data.get("time", "day")
    bg.inputs["Strength"].default_value = 0.08 if time_key == "night" else (0.38 if time_key == "dusk" else 0.75)
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def configure_render(render_data: dict, lighting_data: dict) -> None:
    scene = bpy.context.scene
    engine_pref = str(render_data.get("engine", "EEVEE")).upper()
    if engine_pref == "CYCLES":
        scene.render.engine = "CYCLES"
        scene.cycles.samples = int(render_data.get("samples", 64))
        scene.cycles.use_denoising = True
    else:
        bl_ver = bpy.app.version
        scene.render.engine = "BLENDER_EEVEE_NEXT" if bl_ver >= (4, 2, 0) else "BLENDER_EEVEE"
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = int(render_data.get("samples", 16))

    scene.render.resolution_x = int(render_data.get("width", 1920))
    scene.render.resolution_y = int(render_data.get("height", 1080))
    scene.render.resolution_percentage = 100
    scene.render.fps = int(render_data.get("fps", 24))

    exposure_linear = max(0.1, float(lighting_data.get("exposure", 1.0)))
    try:
        scene.view_settings.view_transform = "AgX"
    except Exception:
        scene.view_settings.view_transform = "Filmic"
    scene.view_settings.exposure = math.log2(exposure_linear)

    out_dir = HERE / str(render_data.get("output_dir", "renders"))
    out_dir.mkdir(parents=True, exist_ok=True)
    name = str(render_data.get("output_name", "openzgca_studio"))
    if render_data.get("format") == "PNG_SEQUENCE":
        scene.render.image_settings.file_format = "PNG"
        scene.render.filepath = str(out_dir / f"{name}_####")
    else:
        scene.render.image_settings.file_format = "FFMPEG"
        scene.render.ffmpeg.format = "MPEG4"
        scene.render.ffmpeg.codec = "H264"
        scene.render.ffmpeg.constant_rate_factor = "HIGH"
        scene.render.filepath = str(out_dir / f"{name}.mp4")


def build(args: argparse.Namespace) -> None:
    camera_data = json.loads(Path(args.camera_json).read_text(encoding="utf-8"))
    lighting_data = json.loads(Path(args.lighting_json).read_text(encoding="utf-8"))
    render_data = json.loads(Path(args.render_json).read_text(encoding="utf-8"))
    import_stage_scene(args.scene)
    configure_camera(camera_data)
    configure_lighting(lighting_data)
    configure_render(render_data, lighting_data)
    if args.out_blend:
        out_path = Path(args.out_blend).expanduser().resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(out_path))
        print(f"Saved Blender scene: {out_path}")


if __name__ == "__main__":
    build(parse_args())
`

  const renderPy = `"""Build and render an OpenZGCA Studio sequence locally with Blender 4.x."""
from __future__ import annotations

import sys
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import build_scene


def main() -> None:
    args = build_scene.parse_args()
    build_scene.build(args)
    bpy.ops.render.render(animation=True)
    print("Render complete:", bpy.context.scene.render.filepath)


if __name__ == "__main__":
    main()
`

  const renderBat = `@echo off
setlocal
set SCENE_ARG=
if not "%~1"=="" set SCENE_ARG=--scene "%~1"
blender --background --python "%~dp0render.py" -- %SCENE_ARG%
`

  const renderSh = `#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [[ $# -ge 1 ]]; then
  blender --background --python "$SCRIPT_DIR/render.py" -- --scene "$1"
else
  blender --background --python "$SCRIPT_DIR/render.py"
fi
`

  const readme = `# OpenZGCA Studio · Blender 4.x 渲染工程包

项目名称：${projectName}
分辨率与帧率：${width} × ${height} @ ${fps} fps（共 ${frameCount} 帧，${round4(totalDuration)} 秒）
渲染引擎：${engine === 'CYCLES' ? `Cycles (${samples} samples)` : `EEVEE (${samples} samples)`}
光照预设：${timeInfo.label} / ${seasonInfo.label}

## 在本机渲染（不占用网站服务器）

1. 先准备校园场景文件（任选其一）：
   - 推荐：在 OpenZGCA 仓库根目录运行 \`python tools/usd/optimize_usd.py\` 生成 \`.local/usd-export/openzgca_usd/campus.usda\`（OpenUSD Z-up 米制，与本工程包坐标完全一致）。
   - 或使用自己的 \`.glb\` / \`.gltf\` / \`.blend\` 场景文件。
2. 在本机终端执行：
   - Windows：\`render.bat C:\\path\\to\\campus.usda\`
   - macOS / Linux：\`./render.sh /path/to/campus.usda\`
   - 仅生成 \`.blend\` 工程文件以便手动精修灯光与材质：
     \`blender --background --python build_scene.py -- --scene /path/to/campus.usda --out-blend scene.blend\`
3. 成片输出到 \`renders/\` 目录。

## 文件说明

- \`camera.json\`：Three.js Y-up 与 Blender Z-up 双坐标系关键帧及逐帧烘焙数据（\`sensor_width_mm = 36.0\`，\`sensor_fit = AUTO\`）
- \`lighting.json\`：太阳方向、色温、强度与曝光配置
- \`render.json\`：引擎、分辨率、帧率、采样与输出格式配置
- \`build_scene.py\`：自动导入场景、搭建 \`StudioCamera\`、\`StudioSun\` 与天空环境
- \`render.py\`：调用 \`build_scene.py\` 并执行整段动画渲染
- \`render.bat\` / \`render.sh\`：本机快速启动脚本

## 坐标约定

Three.js Y-up → Blender / OpenUSD Z-up：\`(x, y, z)_three -> (x, -z, y)_blender\`（与 \`tools/usd/export_usd.py\` 一致）。
`

  return {
    'camera.json': JSON.stringify(cameraJson, null, 2),
    'lighting.json': JSON.stringify(lightingJson, null, 2),
    'render.json': JSON.stringify(renderJson, null, 2),
    'build_scene.py': buildScenePy,
    'render.py': renderPy,
    'render.bat': renderBat,
    'render.sh': renderSh,
    'README.md': readme,
  }
}

export function createBlenderZipBytes(options = {}) {
  const files = buildBlenderPackageFiles(options)
  const entries = {}
  for (const [name, content] of Object.entries(files)) {
    entries[name] = strToU8(content)
  }
  return zipSync(entries, { level: 6 })
}
