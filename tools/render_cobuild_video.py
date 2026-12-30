"""Render the 58-second (1740 frames @ 30fps, 1280x720) OpenZGCA co-building tutorial MP4.

Uses an isolated sandbox community server seeded with AS-51796306 (read-only copy),
captures real WebGL + UI frames via Playwright Chrome, composites sleek Pillow HUD
overlays, subtitles, chapter progress bar, and animated cursor/click ripples, then
encodes to standards-compliant H.264 MP4 via Chrome WebCodecs + src/studio-muxer.js.
"""

from __future__ import annotations

import base64
import hashlib
import http.server
import io
import json
import math
import os
import pathlib
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from typing import Callable

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
BRAIN_DIR = pathlib.Path(r"C:\Users\admin\.gemini\antigravity-cli\brain\0e531e36-1e8f-4c51-9cab-cb8f3245aaba")
OUT_PUBLIC = REPO_ROOT / "public" / "tutorial" / "co-building-tutorial.mp4"
OUT_DOCS = REPO_ROOT / "docs" / "co-building-tutorial.mp4"

WIDTH = 1280
HEIGHT = 720
FPS = 30
TOTAL_FRAMES = 1740  # 58s * 30fps

AS_TASK_ID = "d0848cde-cfdd-4edb-8d9e-870f4cd70339"
CALIBRATION_TOKEN = "a" * 64

# Must match src/cobuild-tutorial.js chapters timestamps EXACTLY:
# [0, '01', ...], [9, '02', ...], [19, '03', ...], [28, '04', ...], [41, '05', ...], [50, '06', ...]
CHAPTERS = [
    (0, 270, "01", "校园三维全景与发起共建"),
    (270, 570, "02", "共建地图选点与认领"),
    (570, 840, "03", "AI 提示词、底模与上传"),
    (840, 1230, "04", "3D 位置校准与原始/改进/叠加对比"),
    (1230, 1500, "05", "审核上线与道闸互动漫游"),
    (1500, 1740, "06", "教程中心与完整文档"),
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = (
        [r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf"]
        if bold
        else [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf"]
    )
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


FONT_BADGE = load_font(20, bold=True)
FONT_TAG = load_font(16, bold=False)
FONT_SUB = load_font(22, bold=False)
FONT_CARD_TITLE = load_font(24, bold=True)
FONT_CARD_SUB = load_font(17, bold=False)
FONT_MONO = ImageFont.truetype(r"C:\Windows\Fonts\consola.ttf", 13) if os.path.exists(r"C:\Windows\Fonts\consola.ttf") else load_font(13)
FONT_HERO = load_font(44, bold=True)
FONT_HERO_SUB = load_font(22, bold=False)


def ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def chapter_for_frame(idx: int) -> tuple[int, int, str, str]:
    for ch in CHAPTERS:
        if ch[0] <= idx < ch[1]:
            return ch
    return CHAPTERS[-1]


class SandboxServer:
    """Isolated community server running against a temp root dir with read-only dist junction."""

    def __init__(self) -> None:
        self.tmp_root = pathlib.Path(tempfile.mkdtemp(prefix="zgca_video_"))
        self.proc: subprocess.Popen[str] | None = None
        self.port: int = 0

    def start(self) -> str:
        dist_link = self.tmp_root / "dist"
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(dist_link), str(REPO_ROOT / "dist")],
            check=True,
            capture_output=True,
        )

        src_comm = REPO_ROOT / ".local" / "community"
        dst_comm = self.tmp_root / ".local" / "community"
        dst_comm.mkdir(parents=True, exist_ok=True)

        for name in ("accounts.json", "claims.json", "desks.json", "spaces.json"):
            src_f = src_comm / name
            if src_f.exists():
                shutil.copy2(src_f, dst_comm / name)

        # Copy AS-51796306 files read-only into sandbox
        src_files = src_comm / "files" / AS_TASK_ID
        dst_files = dst_comm / "files" / AS_TASK_ID
        if src_files.exists():
            shutil.copytree(src_files, dst_files)

        # Seed tasks.json with AS-51796306 in calibrate status + pending calibration token
        raw_tasks = json.loads((src_comm / "tasks.json").read_text(encoding="utf-8"))
        tasks_list = raw_tasks.get("tasks", raw_tasks) if isinstance(raw_tasks, dict) else raw_tasks
        token_hash = hashlib.sha256(f"calibration:{CALIBRATION_TOKEN}".encode("utf-8")).hexdigest()
        now_ms = int(time.time() * 1000)
        created_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now_ms / 1000))
        expires_iso = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(now_ms / 1000 + 86400))

        for t in tasks_list:
            if isinstance(t, dict) and t.get("id") == AS_TASK_ID:
                t["status"] = "calibrate"
                versions = t.get("versions") or []
                if versions:
                    versions[-1]["calibration"] = {
                        "status": "pending",
                        "tokenHash": token_hash,
                        "createdAt": created_iso,
                        "expiresAt": expires_iso,
                    }
                break

        (dst_comm / "tasks.json").write_text(
            json.dumps(raw_tasks, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        script = (
            "import { buildCommunityServer } from './server/guest.js';"
            "const s = await buildCommunityServer(process.argv[1]);"
            "s.listen(0, '127.0.0.1', () => console.log('READY ' + s.address().port));"
        )
        self.proc = subprocess.Popen(
            ["node", "--input-type=module", "-e", script, str(self.tmp_root)],
            cwd=str(REPO_ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert self.proc.stdout is not None
        deadline = time.time() + 15
        while time.time() < deadline:
            line = self.proc.stdout.readline().strip()
            if line.startswith("READY "):
                self.port = int(line.split()[1])
                return f"http://127.0.0.1:{self.port}"
            if self.proc.poll() is not None:
                err = self.proc.stderr.read() if self.proc.stderr else ""
                raise RuntimeError(f"Sandbox server exited early: {err}")
        raise TimeoutError("Timed out waiting for sandbox community server")

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        if self.tmp_root.exists():
            # Remove junction safely before rmtree
            dist_link = self.tmp_root / "dist"
            if dist_link.exists():
                subprocess.run(["cmd", "/c", "rmdir", str(dist_link)], capture_output=True)
            shutil.rmtree(self.tmp_root, ignore_errors=True)


def draw_cursor(draw: ImageDraw.ImageDraw, x: float, y: float, ripple: float = 0.0) -> None:
    """Draw a crisp pointer cursor and optional emerald click ripple (ripple in 0..1)."""
    if ripple > 0.0:
        r = 8 + ripple * 28
        alpha = int(220 * (1.0 - ripple))
        draw.ellipse([x - r, y - r, x + r, y + r], outline=(16, 185, 129, alpha), width=3)
        r2 = 4 + ripple * 16
        draw.ellipse([x - r2, y - r2, x + r2, y + r2], outline=(255, 255, 255, int(alpha * 0.7)), width=2)

    pts = [
        (x, y),
        (x, y + 22),
        (x + 6, y + 17),
        (x + 11, y + 26),
        (x + 14, y + 24),
        (x + 9, y + 15),
        (x + 16, y + 15),
    ]
    draw.polygon([(px + 1, py + 2) for px, py in pts], fill=(0, 0, 0, 140))
    draw.polygon(pts, fill=(255, 255, 255, 248), outline=(15, 23, 42, 240))


def draw_codex_overlay(img: Image.Image, progress: float) -> Image.Image:
    """Render crisp Codex / AI 共建提示词 + verified commands + AS-51796306 card for Ch3."""
    overlay = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)

    # Dimmed backdrop
    d.rectangle([0, 0, WIDTH, HEIGHT], fill=(6, 12, 16, 145))

    # Main glass card
    cx0, cy0, cx1, cy1 = 110, 88, 1170, 598
    d.rounded_rectangle([cx0, cy0, cx1, cy1], radius=18, fill=(11, 20, 26, 238), outline=(16, 185, 129, 170), width=2)

    # Header
    d.text((cx0 + 32, cy0 + 24), "Codex / AI 共建提示词 · 增量修订与可动构件工作流", font=FONT_CARD_TITLE, fill=(240, 253, 250, 255))
    d.text(
        (cx0 + 32, cy0 + 58),
        '世界坐标原点 [0, 0, 0]（coordinateSpace: "world"） ·  目标空间: zone-c  ·  投稿案例: 设施 · AS-51796306',
        font=FONT_CARD_SUB,
        fill=(110, 231, 183, 240),
    )

    cmds = [
        ("1. 提取线上真实底模", [
            "python contribute.py extract-base --x 18.13 --z 36.12 --space-id zone-c --edit-radius 35"
        ]),
        ("2. 查询官方语义 ID 与连接区", [
            "python contribute.py list-ids --connections"
        ]),
        ("3. 校验几何、Scene Patch 与道闸", [
            "python contribute.py validate --blend work.blend --glb output/model.glb \\",
            "  --patch patch.json --interaction interaction.json"
        ]),
        ("4. 渲染 3 图对照与接缝特写", [
            "python contribute.py verify-views --stage review --cameras cameras.json \\",
            "  --patch patch.json --out output/verify-review"
        ]),
        ("5. 本人确认后分片上传", [
            "python contribute.py upload --approved-version v1"
        ]),
    ]

    active_idx = min(len(cmds) - 1, int(progress * len(cmds)))
    y = cy0 + 96
    for i, (label, lines) in enumerate(cmds):
        is_active = i <= active_idx
        box_h = 56 if len(lines) == 1 else 74
        bg = (16, 46, 38, 220) if i == active_idx else (17, 28, 36, 200)
        border = (16, 185, 129, 220) if i == active_idx else (51, 65, 85, 160)
        d.rounded_rectangle([cx0 + 32, y, cx1 - 32, y + box_h], radius=10, fill=bg, outline=border, width=1)
        d.text((cx0 + 48, y + 7), label, font=FONT_CARD_SUB, fill=(167, 243, 208, 255) if is_active else (148, 163, 184, 220))
        ly = y + 31
        for line in lines:
            d.text((cx0 + 48, ly), line, font=FONT_MONO, fill=(248, 250, 252, 255) if is_active else (148, 163, 184, 200))
            ly += 19
        y += box_h + 10

    # Bottom pills highlighting uploaded artifacts
    pills = [
        "scenePatch: 9 项 REPLACE / 13 处融合",
        "interaction.json: Boom_C9 / Boom_C5 (-83°~0°)",
        "reviewCameras: 2 组审核机位",
    ]
    px = cx0 + 32
    for pill in pills:
        tw = d.textlength(pill, font=FONT_TAG)
        d.rounded_rectangle([px, cy1 - 48, px + tw + 26, cy1 - 18], radius=14, fill=(6, 78, 59, 210), outline=(16, 185, 129, 180), width=1)
        d.text((px + 13, cy1 - 43), pill, font=FONT_TAG, fill=(236, 253, 245, 255))
        px += tw + 40

    return Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")


def draw_closing_card(img: Image.Image, alpha: float) -> Image.Image:
    """Blend crisp closing title card at the end of Ch6."""
    card = Image.new("RGBA", (WIDTH, HEIGHT), (7, 17, 22, int(245 * alpha)))
    d = ImageDraw.Draw(card)
    a = int(255 * alpha)
    title = "OpenZGCA · 校园三维共建"
    sub1 = "openzgca.resha.top"
    sub2 = "完整文档与排查表: docs/co-building-tutorial.md"
    tw = d.textlength(title, font=FONT_HERO)
    s1w = d.textlength(sub1, font=FONT_HERO_SUB)
    s2w = d.textlength(sub2, font=FONT_CARD_SUB)
    d.rounded_rectangle([WIDTH // 2 - 320, HEIGHT // 2 - 115, WIDTH // 2 + 320, HEIGHT // 2 + 115], radius=22, fill=(11, 28, 30, int(225 * alpha)), outline=(16, 185, 129, int(200 * alpha)), width=2)
    d.text(((WIDTH - tw) / 2, HEIGHT // 2 - 72), title, font=FONT_HERO, fill=(240, 253, 250, a))
    d.text(((WIDTH - s1w) / 2, HEIGHT // 2 + 2), sub1, font=FONT_HERO_SUB, fill=(52, 211, 153, a))
    d.text(((WIDTH - s2w) / 2, HEIGHT // 2 + 48), sub2, font=FONT_CARD_SUB, fill=(203, 213, 225, a))
    return Image.alpha_composite(img.convert("RGBA"), card).convert("RGB")


def apply_hud(
    img: Image.Image,
    frame_idx: int,
    subtitle: str,
    cursor: tuple[float, float, float] | None = None,
) -> Image.Image:
    """Composite top-left chapter badge, top-right tag, bottom subtitle bar, progress bar & cursor."""
    _, _, ch_num, ch_title = chapter_for_frame(frame_idx)
    rgba = img.convert("RGBA")
    hud = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    d = ImageDraw.Draw(hud)

    # Bottom-left emerald glass chapter badge (above subtitle bar, leaving 56px top navbar unobstructed)
    badge_text = f"{ch_num} · {ch_title}"
    bw = d.textlength(badge_text, font=FONT_BADGE) + 46
    d.rounded_rectangle([24, 602, 24 + bw, 642], radius=20, fill=(6, 26, 20, 218), outline=(16, 185, 129, 200), width=2)
    d.ellipse([38, 616, 50, 628], fill=(16, 185, 129, 255))
    d.text((58, 610), badge_text, font=FONT_BADGE, fill=(240, 253, 250, 255))

    # Compact watermark pill below the 56px top navbar (clear of + 参与共建 and bottom-right HUD)
    tag_text = "OpenZGCA · 共建教程"
    tw = d.textlength(tag_text, font=FONT_TAG) + 28
    d.rounded_rectangle([WIDTH - 24 - tw, 66, WIDTH - 24, 98], radius=16, fill=(10, 18, 24, 195), outline=(148, 163, 184, 120), width=1)
    d.text((WIDTH - 24 - tw + 14, 73), tag_text, font=FONT_TAG, fill=(226, 232, 240, 245))

    # Bottom subtitle bar
    sub_w = min(WIDTH - 80, d.textlength(subtitle, font=FONT_SUB) + 48)
    sx0 = (WIDTH - sub_w) / 2
    d.rounded_rectangle([sx0, HEIGHT - 66, sx0 + sub_w, HEIGHT - 20], radius=12, fill=(7, 13, 18, 215), outline=(16, 185, 129, 120), width=1)
    st_w = d.textlength(subtitle, font=FONT_SUB)
    d.text(((WIDTH - st_w) / 2, HEIGHT - 56), subtitle, font=FONT_SUB, fill=(248, 250, 252, 255))

    # Bottom progress bar + chapter ticks
    bar_y0, bar_y1 = HEIGHT - 6, HEIGHT
    d.rectangle([0, bar_y0, WIDTH, bar_y1], fill=(15, 23, 42, 220))
    fill_w = int(WIDTH * (frame_idx + 1) / TOTAL_FRAMES)
    d.rectangle([0, bar_y0, fill_w, bar_y1], fill=(16, 185, 129, 255))
    for start, _, _, _ in CHAPTERS[1:]:
        tx = int(WIDTH * start / TOTAL_FRAMES)
        d.rectangle([tx - 1, bar_y0 - 2, tx + 1, bar_y1], fill=(255, 255, 255, 230))

    if cursor is not None:
        draw_cursor(d, cursor[0], cursor[1], cursor[2])

    out = Image.alpha_composite(rgba, hud).convert("RGB")

    # Gentle intro/outro fade
    if frame_idx < 10:
        black = Image.new("RGB", (WIDTH, HEIGHT), (0, 0, 0))
        out = Image.blend(black, out, (frame_idx + 1) / 10.0)
    elif frame_idx >= TOTAL_FRAMES - 12:
        black = Image.new("RGB", (WIDTH, HEIGHT), (0, 0, 0))
        out = Image.blend(out, black, (frame_idx - (TOTAL_FRAMES - 12)) / 12.0)

    return out


def encode_frames_via_webcodecs(frames_dir: pathlib.Path, out_mp4: pathlib.Path) -> dict:
    """Serve frames + src/studio-muxer.js to headless Chrome WebCodecs VideoEncoder and write MP4."""
    muxer_code = (REPO_ROOT / "src" / "studio-muxer.js").read_text(encoding="utf-8")
    result_holder: dict = {}

    encode_html = f"""<!doctype html>
<html><body><script type="module">
import {{ muxMp4 }} from '/muxer.js';
window.runEncode = async (totalFrames, fps, width, height) => {{
  const codecs = ['avc1.640028', 'avc1.4d002a', 'avc1.42E01F'];
  let chosen = null;
  for (const c of codecs) {{
    const sup = await VideoEncoder.isConfigSupported({{
      codec: c, width, height, bitrate: 2_800_000, framerate: fps
    }});
    if (sup.supported) {{ chosen = c; break; }}
  }}
  if (!chosen) throw new Error('No H.264 WebCodecs codec supported');

  let description = null;
  const samples = [];
  let encError = null;
  const encoder = new VideoEncoder({{
    output: (chunk, meta) => {{
      if (meta?.decoderConfig?.description && !description) {{
        description = new Uint8Array(meta.decoderConfig.description);
      }}
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      samples.push({{
        data: buf,
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration,
      }});
    }},
    error: e => {{ encError = e; }}
  }});

  encoder.configure({{
    codec: chosen,
    width,
    height,
    bitrate: 2_800_000,
    framerate: fps,
    latencyMode: 'quality',
    avc: {{ format: 'avc' }},
  }});

  const durUs = Math.round(1_000_000 / fps);
  for (let i = 0; i < totalFrames; i++) {{
    const resp = await fetch(`/frame/${{i}}.jpg`);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const ts = Math.round(i * 1_000_000 / fps);
    const vf = new VideoFrame(bmp, {{ timestamp: ts, duration: durUs }});
    encoder.encode(vf, {{ keyFrame: i % 60 === 0 }});
    vf.close();
    bmp.close();
    if (encoder.encodeQueueSize > 12) {{
      await encoder.flush();
    }}
  }}
  await encoder.flush();
  encoder.close();
  if (encError) throw encError;

  const mp4 = muxMp4({{ width, height, fps, description, samples }});
  const up = await fetch('/upload_mp4', {{ method: 'POST', body: mp4 }});
  if (!up.ok) throw new Error('upload_mp4 failed');
  return {{ codec: chosen, samples: samples.length, bytes: mp4.byteLength }};
}};
</script></body></html>"""

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            if self.path == "/encode.html":
                body = encode_html.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/muxer.js":
                body = muxer_code.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path.startswith("/frame/"):
                name = self.path.split("/")[-1]
                f = frames_dir / name
                if not f.exists():
                    self.send_response(404)
                    self.end_headers()
                    return
                body = f.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(404)
                self.end_headers()

        def do_POST(self) -> None:
            if self.path == "/upload_mp4":
                length = int(self.headers.get("Content-Length", "0"))
                data = self.rfile.read(length)
                out_mp4.parent.mkdir(parents=True, exist_ok=True)
                out_mp4.write_bytes(data)
                result_holder["bytes"] = len(data)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"OK")
            else:
                self.send_response(404)
                self.end_headers()

        def log_message(self, *args) -> None:
            pass

    class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
        daemon_threads = True

    srv = ThreadedHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel="chrome",
                headless=True,
                args=["--headless=new", "--enable-webgl", "--ignore-gpu-blocklist"],
            )
            page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
            page.goto(f"http://127.0.0.1:{srv.server_address[1]}/encode.html")
            stats = page.evaluate(f"window.runEncode({TOTAL_FRAMES}, {FPS}, {WIDTH}, {HEIGHT})")
            browser.close()
        return stats
    finally:
        srv.shutdown()


def inspect_mp4_boxes(path: pathlib.Path) -> list[str]:
    data = path.read_bytes()
    boxes = []
    pos = 0
    while pos + 8 <= len(data):
        size = int.from_bytes(data[pos : pos + 4], "big")
        btype = data[pos + 4 : pos + 8].decode("latin1", errors="replace")
        boxes.append(btype)
        if size == 1 and pos + 16 <= len(data):
            size = int.from_bytes(data[pos + 8 : pos + 16], "big")
        if size <= 0:
            break
        pos += size
    return boxes


def capture_shot(cdp) -> Image.Image:
    res = cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 93})
    raw = base64.b64decode(res["data"])
    return Image.open(io.BytesIO(raw)).convert("RGB")


def main() -> int:
    BRAIN_DIR.mkdir(parents=True, exist_ok=True)
    sandbox = SandboxServer()
    base_url = sandbox.start()
    print(f"[sandbox] listening at {base_url}", flush=True)

    frames_dir = sandbox.tmp_root / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    raw_frames: list[Image.Image] = []
    subtitles: list[str] = []
    cursors: list[tuple[float, float, float] | None] = []

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel="chrome",
                headless=True,
                args=[
                    "--headless=new",
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )
            context = browser.new_context(viewport={"width": WIDTH, "height": HEIGHT})
            page = context.new_page()
            cdp = context.new_cdp_session(page)

            # ------------------------------------------------------------------
            # CHAPTER 1 (0..269, 270 frames): 校园三维全景与发起共建
            # ------------------------------------------------------------------
            print("[ch1] 00:00-00:09 校园三维全景与发起共建", flush=True)
            page.goto(f"{base_url}/", wait_until="domcontentloaded")
            page.wait_for_selector("canvas", timeout=15000)
            page.wait_for_timeout(3200)

            add_btn = page.locator("#add")
            add_box = add_btn.bounding_box() or {"x": 1160, "y": 32, "width": 90, "height": 34}
            tx = add_box["x"] + add_box["width"] / 2
            ty = add_box["y"] + add_box["height"] / 2

            # Smoothly orbit campus while moving cursor to "+ 参与共建"
            page.mouse.move(640, 360)
            for i in range(270):
                if 20 <= i < 160:
                    page.mouse.down()
                    page.mouse.move(640 + (i - 20) * 1.4, 360 - (i - 20) * 0.25)
                    if i == 159:
                        page.mouse.up()
                elif i == 165:
                    page.mouse.up()
                # Capture every 3rd frame during orbit and reuse smoothly
                if i % 3 == 0 or i >= 240 and i % 4 == 0:
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]

                cur = None
                if 180 <= i < 240:
                    t = ease_in_out((i - 180) / 60.0)
                    cur = (640 + (tx - 640) * t, 420 + (ty - 420) * t, 0.0)
                elif 240 <= i < 270:
                    cur = (tx, ty, (i - 240) / 30.0)
                    if i == 242:
                        add_btn.click()

                sub = (
                    "在「校园探索」自由浏览三维校园全景，查看建筑与室外空间分布。"
                    if i < 175
                    else "点击右上角「+ 参与共建」按钮，进入共建地图选择贡献位置。"
                )
                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(cur)

            # ------------------------------------------------------------------
            # CHAPTER 2 (270..569, 300 frames): 共建地图选点与认领
            # ------------------------------------------------------------------
            print("[ch2] 00:09-00:19 共建地图选点与认领", flush=True)
            page.goto(f"{base_url}/#spaces/zone-c", wait_until="domcontentloaded")
            page.wait_for_timeout(2000)

            # Highlight AI 建模 / 上传 GLB wizard & outdoor selection
            ai_btn = page.locator('[data-wz-mode="ai"]').first
            ai_box = ai_btn.bounding_box() if ai_btn.count() else None
            for i in range(300):
                if i == 70 and ai_btn.count():
                    ai_btn.click()
                    page.wait_for_timeout(200)
                elif i == 150:
                    # Scroll atlas panel gently to show wizard & modes
                    page.evaluate("""() => {
                        const el = document.querySelector('#atlas .at-panel, #atlas');
                        if (el) el.scrollBy({ top: 180, behavior: 'instant' });
                    }""")
                elif i == 220:
                    page.evaluate("""() => {
                        const el = document.querySelector('#atlas .at-panel, #atlas');
                        if (el) el.scrollBy({ top: 180, behavior: 'instant' });
                    }""")

                if i % 10 == 0 or i in (71, 151, 221):
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]

                cur = None
                if ai_box:
                    ax = ai_box["x"] + ai_box["width"] / 2
                    ay = ai_box["y"] + ai_box["height"] / 2
                    if 30 <= i < 70:
                        t = ease_in_out((i - 30) / 40.0)
                        cur = (500 + (ax - 500) * t, 300 + (ay - 300) * t, 0.0)
                    elif 70 <= i < 100:
                        cur = (ax, ay, (i - 70) / 30.0)

                sub = (
                    "在 #spaces 共建地图切换至「zone-c（C 区）」，定位学院入口室外区域。"
                    if i < 140
                    else "选择共建模式（独立新建 / 增量修订 / 真实场景纠错）并认领任务获取投稿授权。"
                )
                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(cur)

            # ------------------------------------------------------------------
            # CHAPTER 3 (570..839, 270 frames): AI 提示词、底模与上传
            # ------------------------------------------------------------------
            print("[ch3] 00:19-00:28 AI 提示词、底模与上传", flush=True)
            bg_img = capture_shot(cdp)
            for i in range(270):
                img = draw_codex_overlay(bg_img, i / 270.0)
                sub = (
                    "复制 AI 共建提示词，用 extract-base 与 list-ids 获取线上真实底模与语义 ID。"
                    if i < 135
                    else "按世界坐标 [0,0,0] 建模后，执行 validate、verify-views 与分片 upload 上传。"
                )
                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(None)

            # ------------------------------------------------------------------
            # CHAPTER 4 (840..1229, 390 frames): 3D 位置校准与原始/改进/叠加对比
            # ------------------------------------------------------------------
            print("[ch4] 00:28-00:41 3D 位置校准与原始/改进/叠加对比", flush=True)
            page.goto(f"{base_url}/#calibrate/{CALIBRATION_TOKEN}", wait_until="domcontentloaded")
            page.wait_for_selector("#calibrationForm", timeout=15000)
            # Wait for calibration model ready
            page.wait_for_function(
                """() => {
                    const btn = document.querySelector('[data-compare-mode="original"]');
                    return btn && !btn.disabled;
                }""",
                timeout=30000,
            )
            page.wait_for_timeout(1200)
            # Pull camera back cleanly so full C-zone building, orange wireframe box, gizmo & HUD are framed
            page.mouse.move(860, 360)
            for _ in range(7):
                page.mouse.wheel(0, 260)
                page.wait_for_timeout(80)
            page.wait_for_timeout(400)

            btn_orig = page.locator('[data-compare-mode="original"]')
            btn_overlay = page.locator('[data-compare-mode="overlay"]')
            btn_impr = page.locator('[data-compare-mode="improved"]')
            chk_guides = page.locator("#calibrationGuidesToggle")

            b_orig = btn_orig.bounding_box() or {"x": 180, "y": 320, "width": 80, "height": 32}
            b_over = btn_overlay.bounding_box() or {"x": 270, "y": 320, "width": 80, "height": 32}
            b_impr = btn_impr.bounding_box() or {"x": 90, "y": 320, "width": 80, "height": 32}
            b_guid = chk_guides.bounding_box() or {"x": 200, "y": 360, "width": 16, "height": 16}

            for i in range(390):
                # Toggle compare modes & guides
                if i == 90:
                    btn_orig.click()
                elif i == 175:
                    btn_overlay.click()
                elif i == 260:
                    btn_impr.click()
                elif i == 310:
                    chk_guides.click()

                # Gentle 3D orbit on right half of screen
                if 20 <= i < 80 or 110 <= i < 165 or 195 <= i < 250 or 325 <= i < 380:
                    page.mouse.move(820 + (i % 60) * 1.2, 360)
                    page.mouse.down()
                    page.mouse.move(822 + (i % 60) * 1.2, 359)
                    page.mouse.up()

                if i % 3 == 0 or i in (91, 176, 261, 311):
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]

                cur = None
                if 70 <= i < 90:
                    t = ease_in_out((i - 70) / 20.0)
                    cur = (640 + (b_orig["x"] + 30 - 640) * t, 360 + (b_orig["y"] + 16 - 360) * t, 0.0)
                elif 90 <= i < 110:
                    cur = (b_orig["x"] + 30, b_orig["y"] + 16, (i - 90) / 20.0)
                elif 155 <= i < 175:
                    t = ease_in_out((i - 155) / 20.0)
                    cur = (b_orig["x"] + 30 + (b_over["x"] - b_orig["x"]) * t, b_orig["y"] + 16, 0.0)
                elif 175 <= i < 195:
                    cur = (b_over["x"] + 30, b_over["y"] + 16, (i - 175) / 20.0)
                elif 240 <= i < 260:
                    t = ease_in_out((i - 240) / 20.0)
                    cur = (b_over["x"] + 30 + (b_impr["x"] - b_over["x"]) * t, b_over["y"] + 16, 0.0)
                elif 260 <= i < 280:
                    cur = (b_impr["x"] + 30, b_impr["y"] + 16, (i - 260) / 20.0)
                elif 290 <= i < 310:
                    t = ease_in_out((i - 290) / 20.0)
                    cur = (b_impr["x"] + 30 + (b_guid["x"] + 8 - (b_impr["x"] + 30)) * t, b_impr["y"] + 16 + (b_guid["y"] + 8 - (b_impr["y"] + 16)) * t, 0.0)
                elif 310 <= i < 330:
                    cur = (b_guid["x"] + 8, b_guid["y"] + 8, (i - 310) / 20.0)

                if i < 90:
                    sub = "打开 #calibrate/<token>，可见橙色边框、中心三轴手柄与右下角 HUD 球体。"
                elif i < 175:
                    sub = "切换至「原始场景」对比修订前的校园底模。"
                elif i < 260:
                    sub = "切换至「叠加对比」，核对原始底模与半透明改进模型的贴合度。"
                elif i < 310:
                    sub = "切回「改进后」，确认整体效果与 Scene Patch 融合。"
                else:
                    sub = "取消勾选「显示边框与三轴」，纯净检查地面与路缘接缝细节。"

                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(cur)

            # Live confirm calibration -> review -> approve -> done on sandbox server!
            page.evaluate(
                f"""async () => {{
                    await fetch('/api/calibration/confirm', {{
                        method: 'POST',
                        headers: {{ 'Content-Type': 'application/json' }},
                        body: JSON.stringify({{ token: '{CALIBRATION_TOKEN}' }})
                    }});
                    const fd = new FormData();
                    await fetch('/api/community/tasks/{AS_TASK_ID}/approve', {{
                        method: 'POST',
                        body: fd
                    }});
                }}"""
            )

            # ------------------------------------------------------------------
            # CHAPTER 5 (1230..1499, 270 frames): 审核上线与道闸互动漫游
            # ------------------------------------------------------------------
            print("[ch5] 00:41-00:50 审核上线与道闸互动漫游", flush=True)
            # First briefly show approved done task & click "在 3D 校园查看"
            page.goto(f"{base_url}/#tasks", wait_until="domcontentloaded")
            page.wait_for_timeout(1500)
            task_card = page.locator(f'[data-id="{AS_TASK_ID}"]').first
            if task_card.count():
                task_card.click()
                page.wait_for_timeout(700)

            for i in range(45):
                if i == 0 or i == 30:
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]
                raw_frames.append(img)
                subtitles.append("审核通过后状态变为「已上线」，点击「在 3D 校园查看」直达学院入口。")
                cursors.append(None)

            # Fly to 学院入口 (#campus/gate) & enter 第一人称步行
            page.goto(f"{base_url}/#campus/gate?walk=1", wait_until="domcontentloaded")
            page.wait_for_selector("#campusWalkHud:not([hidden])", timeout=20000)
            page.wait_for_timeout(2500)

            # Walk forward / toward Boom_C9 until cw-action appears (or max ~3s)
            action_el = page.locator("#campusWalkHud .cw-action")
            if action_el.is_hidden():
                page.keyboard.down("KeyW")
                for _ in range(30):
                    page.wait_for_timeout(100)
                    if not action_el.is_hidden():
                        break
                page.keyboard.up("KeyW")

            gate_triggered = False
            for i in range(45, 270):
                if i == 110 and not gate_triggered:
                    if not action_el.is_hidden():
                        page.keyboard.press("KeyE")
                    else:
                        # Fallback: click action button if visible or press KeyE anyway
                        page.keyboard.press("KeyE")
                    gate_triggered = True

                # Capture every 2nd frame during gate raise (110..210) for smooth spring animation
                if (105 <= i <= 215 and i % 2 == 0) or i % 4 == 0:
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]

                sub = (
                    "进入「第一人称步行」，Walk 状态栏实时显示位置与朝向，靠近学院入口道闸。"
                    if i < 110
                    else "按 E 键触发可动构件交互，Boom_C9 铰链道闸平滑抬起（0° → -83°）！"
                )
                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(None)

            # ------------------------------------------------------------------
            # CHAPTER 6 (1500..1739, 240 frames): 教程中心与完整文档
            # ------------------------------------------------------------------
            print("[ch6] 00:50-00:58 教程中心与完整文档", flush=True)
            page.goto(f"{base_url}/#tutorial", wait_until="domcontentloaded")
            page.wait_for_selector(".ct-shell", timeout=15000)
            page.wait_for_timeout(1000)

            for i in range(240):
                if i < 170:
                    # Smoothly scroll #tutorial page
                    scroll_y = int(ease_in_out(i / 165.0) * 1150)
                    page.evaluate(f"() => {{ const p = document.querySelector('#featurePage'); if (p) p.scrollTop = {scroll_y}; }}")
                if i % 4 == 0 and i < 175:
                    img = capture_shot(cdp)
                else:
                    img = raw_frames[-1]

                if i >= 175:
                    alpha = ease_in_out((i - 175) / 30.0)
                    img = draw_closing_card(img, alpha)

                sub = (
                    "访问 #tutorial 教程中心，一键跳转视频章节、复制命令并查看 6 步流程。"
                    if i < 175
                    else "完整图文、参数说明与报错排查表见 docs/co-building-tutorial.md。"
                )
                raw_frames.append(img)
                subtitles.append(sub)
                cursors.append(None)

            browser.close()

        assert len(raw_frames) == TOTAL_FRAMES, f"Expected {TOTAL_FRAMES} frames, got {len(raw_frames)}"

        # Apply 8-frame crossfades at chapter boundaries
        crossfade_starts = [ch[0] for ch in CHAPTERS[1:]]
        blended_frames = list(raw_frames)
        for boundary in crossfade_starts:
            for k in range(8):
                idx = boundary + k
                if idx < TOTAL_FRAMES and boundary - 1 >= 0:
                    alpha = (k + 1) / 8.0
                    blended_frames[idx] = Image.blend(raw_frames[boundary - 1], raw_frames[idx], alpha)

        # Composite HUD & save JPEG frames for WebCodecs encoder
        print("[compose] compositing Pillow HUD & saving frames...", flush=True)
        keyframe_indices = {
            "ch1": 120,
            "ch2": 360,
            "ch3": 700,
            "ch4": 1020,
            "ch5": 1380,
            "ch6": 1590,
        }
        idx_to_keyname = {v: k for k, v in keyframe_indices.items()}

        for idx in range(TOTAL_FRAMES):
            final_img = apply_hud(blended_frames[idx], idx, subtitles[idx], cursors[idx])
            final_img.save(frames_dir / f"{idx}.jpg", format="JPEG", quality=94)
            if idx in idx_to_keyname:
                kpath = BRAIN_DIR / f"{idx_to_keyname[idx]}.png"
                final_img.save(kpath, format="PNG")
                print(f"[keyframe] saved {kpath}", flush=True)

        print("[encode] encoding H.264 MP4 via Chrome WebCodecs + src/studio-muxer.js...", flush=True)
        stats = encode_frames_via_webcodecs(frames_dir, OUT_PUBLIC)
        if "--no-audio" not in sys.argv[1:]:
            print("[audio] synthesizing and muxing Chinese voiceover...", flush=True)
            sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
            import add_tutorial_voiceover

            add_tutorial_voiceover.mux_voiceover(OUT_PUBLIC, OUT_PUBLIC, copy_docs=OUT_DOCS)
        else:
            OUT_DOCS.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(OUT_PUBLIC, OUT_DOCS)

        boxes = inspect_mp4_boxes(OUT_PUBLIC)
        size_bytes = OUT_PUBLIC.stat().st_size
        print(
            f"[done] path={OUT_PUBLIC} bytes={size_bytes} ({size_bytes / 1024 / 1024:.2f} MB) "
            f"res={WIDTH}x{HEIGHT} fps={FPS} frames={stats['samples']} duration={TOTAL_FRAMES / FPS:.2f}s "
            f"codec={stats['codec']} boxes={boxes}"
        )
        return 0
    finally:
        sandbox.stop()


if __name__ == "__main__":
    raise SystemExit(main())
