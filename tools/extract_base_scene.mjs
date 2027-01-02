#!/usr/bin/env node
/**
 * Extract a real, textured local base scene (Original + Context) and spatial manifest
 * directly from the procedural OpenZGCA campus geometry, preserving full buildings,
 * continuous streets/ground layers, UV coordinates, vertex colors, procedural/surface
 * textures (foliage cutouts, lawns, roads, paving, decals, railings, flags), and
 * semantic IDs.
 *
 * Usage:
 *   node tools/extract_base_scene.mjs --x 0 --z 5 --edit-radius 35 --context-radius 100 [--blend-margin 12] [--space-id zone-c] --out <dir>
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import * as T from 'three'

const ROOT = resolve(import.meta.dirname, '..')
const MODEL_SRC = join(ROOT, 'src', 'maps', 'zgca', 'model', 'src')

const REPEAT_TEX_KEYS = new Set([
  'pave', 'road', 'lawn', 'roof', 'planks', 'rubber', 'comb', 'pickets', 'fieldFence', 'goalNet',
])
const DOUBLE_SIDED_KINDS = new Set([
  'leaf', 'willow', 'pickets', 'fieldFence', 'goalNet', 'rail', 'glass', 'loungeGlass', 'flag',
])
const BLEND_KINDS = new Set(['shade', 'glass', 'rail', 'loungeGlass', 'poolWater'])

function parseArgs(argv) {
  const opts = { x: 0, z: 0, editRadius: 35, contextRadius: 100, blendMargin: 12, spaceId: '', out: '' }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = argv[i + 1]
    if (k === '--x') { opts.x = Number(v); i++ }
    else if (k === '--z') { opts.z = Number(v); i++ }
    else if (k === '--edit-radius') { opts.editRadius = Number(v); i++ }
    else if (k === '--context-radius') { opts.contextRadius = Number(v); i++ }
    else if (k === '--blend-margin') { opts.blendMargin = Number(v); i++ }
    else if (k === '--space-id') { opts.spaceId = String(v || ''); i++ }
    else if (k === '--out') { opts.out = resolve(String(v || '')); i++ }
  }
  if (!opts.out) throw new Error('Missing --out <dir>')
  if (![opts.x, opts.z, opts.editRadius, opts.contextRadius, opts.blendMargin].every(Number.isFinite)) {
    throw new Error('Invalid numeric coordinates or radii')
  }
  if (opts.editRadius < 2 || opts.contextRadius < opts.editRadius) {
    throw new Error('Require 2 <= editRadius <= contextRadius')
  }
  if (opts.blendMargin < 0 || opts.blendMargin > 40) {
    throw new Error('Require 0 <= blendMargin <= 40')
  }
  return opts
}

function serializeArg(val) {
  if (val === null || val === undefined) return null
  const t = typeof val
  if (t === 'number' || t === 'string' || t === 'boolean') return val
  if (Array.isArray(val)) return val.map(serializeArg)
  if (t === 'object') {
    if (typeof val.__grad === 'number') return { __grad: val.__grad }
    if (typeof val.__mark === 'string') return { __mark: val.__mark, width: val.width, height: val.height }
    if (ArrayBuffer.isView(val)) return Array.from(val)
    return null
  }
  return null
}

const CANVAS_SET_PROPS = new Set([
  'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin',
  'font', 'textAlign', 'textBaseline', 'globalAlpha',
  'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
])
const CANVAS_CALL_METHODS = new Set([
  'save', 'restore', 'beginPath', 'closePath', 'clip',
  'translate', 'scale', 'rotate', 'setTransform', 'transform',
  'rect', 'fillRect', 'clearRect', 'strokeRect', 'roundRect',
  'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'arc', 'ellipse',
  'fill', 'stroke', 'fillText', 'strokeText', 'setLineDash', 'drawImage',
])

function makeShimCanvas() {
  const ops = []
  const grads = []
  const canvasObj = { width: 1024, height: 1024, _ops: ops, _grads: grads }
  const ctx = new Proxy({}, {
    get(_, prop) {
      if (prop === 'canvas') return canvasObj
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return (...coords) => {
          const g = { id: grads.length, type: prop === 'createLinearGradient' ? 'linear' : 'radial', coords: coords.map(Number), stops: [] }
          grads.push(g)
          return {
            __grad: g.id,
            addColorStop(offset, color) {
              g.stops.push([Number(offset), String(color)])
            },
          }
        }
      }
      if (prop === 'getImageData') {
        return (x, y, w, h) => ({
          data: new Uint8ClampedArray(Math.max(1, Math.round(w || 1) * Math.round(h || 1) * 4)),
        })
      }
      if (prop === 'createImageData') {
        return (w, h) => ({
          data: new Uint8ClampedArray(Math.max(1, Math.round(w || 1) * Math.round(h || 1) * 4)),
        })
      }
      if (prop === 'putImageData' || prop === 'createPattern') return () => null
      if (prop === 'measureText') return s => ({ width: String(s || '').length * 10 })
      if (CANVAS_CALL_METHODS.has(String(prop))) {
        return (...args) => {
          if (ops.length < 40000) ops.push(['call', String(prop), ...args.map(serializeArg)])
        }
      }
      return () => {}
    },
    set(_, prop, value) {
      if (CANVAS_SET_PROPS.has(String(prop)) && ops.length < 40000) {
        ops.push(['set', String(prop), serializeArg(value)])
      }
      return true
    },
  })
  canvasObj.getContext = () => ctx
  return canvasObj
}

const PY_BAKER = String.raw`
import base64, io, json, math, re, sys
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

payload = json.loads(sys.stdin.read())
src = Path(payload['srcDir'])
kinds = set(payload.get('kinds') or [])
flag_indices = list(payload.get('flagIndices') or [])
decals = list(payload.get('decals') or [])

def make_lcg(seed=20260917):
    state = [seed & 0xFFFFFFFF]
    def rnd():
        state[0] = (state[0] * 1664525 + 1013904223) & 0xFFFFFFFF
        return state[0] / 4294967296.0
    return rnd

def encode_png(rgba_or_img):
    if isinstance(rgba_or_img, np.ndarray):
        img = Image.fromarray(rgba_or_img, mode='RGBA')
    else:
        img = rgba_or_img
    buf = io.BytesIO()
    img.save(buf, format='PNG', optimize=True)
    return {'mime': 'image/png', 'b64': base64.b64encode(buf.getvalue()).decode('ascii')}

def encode_jpeg(rgb_or_img, quality=88):
    if isinstance(rgb_or_img, np.ndarray):
        img = Image.fromarray(rgb_or_img, mode='RGB')
    else:
        img = rgb_or_img.convert('RGB')
    buf = io.BytesIO()
    img.save(buf, format='JPEG', quality=quality, optimize=True)
    return {'mime': 'image/jpeg', 'b64': base64.b64encode(buf.getvalue()).decode('ascii')}

def bleed_alpha_rgb(rgba, iters=6):
    arr = rgba.copy()
    rgb = arr[:, :, :3].astype(np.float32)
    alpha = arr[:, :, 3]
    valid = alpha > 8
    for _ in range(iters):
        if valid.all():
            break
        sum_rgb = np.zeros_like(rgb)
        cnt = np.zeros(valid.shape, dtype=np.float32)
        for dy, dx in ((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)):
            s_v = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            s_r = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            if dy == 1: s_v[0, :] = False
            elif dy == -1: s_v[-1, :] = False
            if dx == 1: s_v[:, 0] = False
            elif dx == -1: s_v[:, -1] = False
            m = s_v.astype(np.float32)
            sum_rgb += s_r * m[:, :, None]
            cnt += m
        fill = (~valid) & (cnt > 0)
        if not fill.any():
            break
        rgb[fill] = sum_rgb[fill] / cnt[fill, None]
        valid = valid | fill
    arr[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    arr[:, :, 3] = alpha
    return arr

def downsample_premult_rgba(rgba_hi, out_w, out_h):
    f = rgba_hi.astype(np.float32)
    a = f[:, :, 3:4] / 255.0
    pm = np.concatenate([f[:, :, :3] * a, f[:, :, 3:4]], axis=2)
    small = cv2.resize(pm, (out_w, out_h), interpolation=cv2.INTER_AREA)
    out = np.zeros((out_h, out_w, 4), dtype=np.uint8)
    sa = small[:, :, 3:4]
    nz = sa[:, :, 0] > 0.5
    rgb = np.zeros((out_h, out_w, 3), dtype=np.float32)
    rgb[nz] = small[:, :, :3][nz] / (sa[nz] / 255.0)
    out[:, :, :3] = np.clip(rgb, 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(sa[:, :, 0], 0, 255).astype(np.uint8)
    return bleed_alpha_rgb(out, iters=6)

def blend_roi_rgba(canvas, mask_u8, x0, y0, color_rgba):
    h, w = canvas.shape[:2]
    mh, mw = mask_u8.shape[:2]
    cx0, cy0 = max(0, x0), max(0, y0)
    cx1, cy1 = min(w, x0 + mw), min(h, y0 + mh)
    if cx1 <= cx0 or cy1 <= cy0:
        return
    m = (mask_u8[cy0-y0:cy1-y0, cx0-x0:cx1-x0].astype(np.float32) / 255.0) * (color_rgba[3] / 255.0)
    if m.max() <= 0:
        return
    dst = canvas[cy0:cy1, cx0:cx1]
    dst_a = dst[:, :, 3]
    out_a = m + dst_a * (1.0 - m)
    safe_a = np.where(out_a > 1e-5, out_a, 1.0)
    src_rgb = np.array(color_rgba[:3], dtype=np.float32)
    dst[:, :, :3] = (src_rgb[None, None, :] * m[:, :, None] + dst[:, :, :3] * dst_a[:, :, None] * (1.0 - m[:, :, None])) / safe_a[:, :, None]
    dst[:, :, 3] = out_a

def draw_ellipse_roi(canvas, cx, cy, rx, ry, angle_rad, color_rgba, start_deg=0, end_deg=360, scale=2.0):
    scx, scy = cx * scale, cy * scale
    srx, sry = max(1.0, rx * scale), max(1.0, ry * scale)
    pad = int(math.ceil(max(srx, sry))) + 4
    x0, y0 = int(math.floor(scx)) - pad, int(math.floor(scy)) - pad
    sz = pad * 2 + 1
    mask = np.zeros((sz, sz), dtype=np.uint8)
    cv2.ellipse(
        mask,
        (int(round(scx - x0)), int(round(scy - y0))),
        (int(round(srx)), int(round(sry))),
        math.degrees(angle_rad),
        start_deg, end_deg,
        255, -1, cv2.LINE_AA,
    )
    blend_roi_rgba(canvas, mask, x0, y0, color_rgba)

def draw_quad_curve(canvas, p0, p1, p2, color_rgba, thickness=1.57, scale=2.0):
    pts = []
    steps = 18
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = mt*mt*p0[0] + 2*mt*t*p1[0] + t*t*p2[0]
        y = mt*mt*p0[1] + 2*mt*t*p1[1] + t*t*p2[1]
        pts.append([int(round(x * scale)), int(round(y * scale))])
    arr = np.array(pts, dtype=np.int32)
    x0, y0 = max(0, int(arr[:, 0].min()) - 8), max(0, int(arr[:, 1].min()) - 8)
    x1, y1 = min(canvas.shape[1], int(arr[:, 0].max()) + 9), min(canvas.shape[0], int(arr[:, 1].max()) + 9)
    if x1 <= x0 or y1 <= y0:
        return
    mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
    shifted = arr - np.array([x0, y0], dtype=np.int32)
    cv2.polylines(mask, [shifted], False, 255, max(1, int(round(thickness * scale))), cv2.LINE_AA)
    blend_roi_rgba(canvas, mask, x0, y0, color_rgba)

NAMED_COLORS = {
    'white': (255, 255, 255, 255),
    'black': (0, 0, 0, 255),
    'transparent': (0, 0, 0, 0),
    'red': (255, 0, 0, 255),
    'blue': (0, 0, 255, 255),
    'green': (0, 128, 0, 255),
    'yellow': (255, 255, 0, 255),
    'gray': (128, 128, 128, 255),
    'grey': (128, 128, 128, 255),
}

def parse_color(val):
    if not isinstance(val, str):
        return (255, 255, 255, 255)
    s = val.strip().lower()
    if s in NAMED_COLORS:
        return NAMED_COLORS[s]
    if s.startswith('#'):
        hx = s[1:]
        if len(hx) == 3:
            return (int(hx[0]*2, 16), int(hx[1]*2, 16), int(hx[2]*2, 16), 255)
        if len(hx) == 4:
            return (int(hx[0]*2, 16), int(hx[1]*2, 16), int(hx[2]*2, 16), int(hx[3]*2, 16))
        if len(hx) == 6:
            return (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16), 255)
        if len(hx) == 8:
            return (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16), int(hx[6:8], 16))
    m = re.match(r'rgba?\(([^)]+)\)', s)
    if m:
        parts = [p.strip() for p in m.group(1).split(',')]
        if len(parts) >= 3:
            r = int(round(max(0, min(255, float(parts[0])))))
            g = int(round(max(0, min(255, float(parts[1])))))
            b = int(round(max(0, min(255, float(parts[2])))))
            a = int(round(max(0, min(1, float(parts[3]))) * 255)) if len(parts) >= 4 else 255
            return (r, g, b, a)
    return (255, 255, 255, 255)

def load_font(size_px, bold=False, serif=False):
    candidates = []
    if serif:
        candidates.extend(['C:/Windows/Fonts/simkai.ttf', 'C:/Windows/Fonts/STKAITI.TTF'])
    if bold:
        candidates.extend(['C:/Windows/Fonts/msyhbd.ttc', 'C:/Windows/Fonts/simhei.ttf'])
    candidates.extend([
        'C:/Windows/Fonts/msyh.ttc',
        'C:/Windows/Fonts/msyhbd.ttc',
        'C:/Windows/Fonts/arial.ttf',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
        '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    ])
    sz = max(6, int(round(size_px)))
    for fp in candidates:
        if Path(fp).is_file():
            try:
                return ImageFont.truetype(fp, sz)
            except Exception:
                continue
    return ImageFont.load_default()

def load_mark(name):
    p = src / name
    if not p.is_file():
        return None
    return Image.open(p).convert('RGBA')

mark_cache = {}
def get_mark(name):
    if name not in mark_cache:
        mark_cache[name] = load_mark(name)
    return mark_cache[name]

def bake_leaf():
    rnd = make_lcg(20260917)
    size = 512
    scale = 2.0
    hi = int(size * scale)
    canvas = np.zeros((hi, hi, 4), dtype=np.float32)
    branches = 25
    per_branch = 106
    for i in range(branches):
        t = i * 2.4
        r = math.sqrt(i / (branches + 1)) * (148.0 + 11.0 * math.sin(i * 3.75))
        x = 256.0 + r * math.cos(t)
        y = 252.0 + r * math.sin(t)
        draw_quad_curve(canvas, (256.0, 356.0), (241.0 + (x - 241.0) * 0.33, y + 34.0), (x, y), (0x69, 0x5e, 0x4f, 255), 1.57, scale)
        for j in range(per_branch):
            a = rnd() * math.tau
            b = math.sqrt(rnd()) * 82.0
            X = x + b * math.cos(a)
            Y = y + b * math.sin(a)
            v = int(math.floor(98.0 + 88.0 * rnd() + (460.0 - Y) * 0.116 + b * 0.22))
            vc = max(0, min(255, v))
            w = 1.4 + rnd() * 3.4
            l = 4.0 + rnd() * 7.0
            angle = a + rnd() - 0.45
            c_main = (max(0, min(255, vc - 3)), vc, max(0, min(255, vc - 18)), 255)
            draw_ellipse_roi(canvas, X, Y, w, l, angle, c_main, 0, 360, scale)
            c_hil = (0xff, 0xfa, 0xd4, 0x41) if (j % 4) else (0x29, 0x1e, 0x28, 0x26)
            draw_ellipse_roi(canvas, X, Y, w, l, angle, c_hil, 180, 360, scale)
            if j % 2:
                c_sub = (max(0, min(255, vc - 16)), max(0, min(255, vc - 19)), max(0, min(255, vc - 25)), 255)
                draw_ellipse_roi(canvas, X - l * 0.6, Y + l * 0.65, w * 0.75, l * 0.92, angle + 1.41, c_sub, 0, 360, scale)
    rgba_hi = np.clip(np.dstack([canvas[:, :, :3], canvas[:, :, 3] * 255.0]), 0, 255).astype(np.uint8)
    return encode_png(downsample_premult_rgba(rgba_hi, size, size))

def bake_willow():
    sample = make_lcg(20260917)
    W, H = 256, 768
    scale = 2.0
    canvas = np.zeros((int(H * scale), int(W * scale), 4), dtype=np.float32)
    for s in range(5):
        dx = 38.0 * (s - 2)
        ln = H * (0.615 + 0.33 * sample())
        tilt = sample() * 19.0 - 9.0
        pts = []
        for i in range(62):
            t = i / 61.0
            u = 1.0 - math.exp(-6.0 * t)
            X = W / 2.0 + u * dx + tilt * math.sin(t * 6.73)
            Y = ln * t
            pts.append((X, Y, t))
            a = (-1 if i % 2 else 1) * (0.20 + 0.74 * sample())
            size = (13.0 + sample() * 15.0) * (1.0 - 0.25 * t)
            v = 157 + int(math.floor(84.0 * sample()))
            c_leaf = (max(0, min(255, v)), max(0, min(255, v + 7)), max(0, min(255, v - 19)), 255)
            draw_ellipse_roi(canvas, X - size * math.sin(a), Y + size * math.cos(a), 2.4 + 2.06 * sample(), size, a, c_leaf, 0, 360, scale)
        for i in range(len(pts) - 1):
            p0, p1 = pts[i], pts[i + 1]
            arr = np.array([[int(round(p0[0]*scale)), int(round(p0[1]*scale))], [int(round(p1[0]*scale)), int(round(p1[1]*scale))]], dtype=np.int32)
            x0, y0 = max(0, int(arr[:, 0].min()) - 6), max(0, int(arr[:, 1].min()) - 6)
            x1, y1 = min(canvas.shape[1], int(arr[:, 0].max()) + 7), min(canvas.shape[0], int(arr[:, 1].max()) + 7)
            if x1 > x0 and y1 > y0:
                mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
                cv2.polylines(mask, [arr - np.array([x0, y0], dtype=np.int32)], False, 255, max(1, int(round((2.25 - 0.98 * p1[2]) * scale))), cv2.LINE_AA)
                blend_roi_rgba(canvas, mask, x0, y0, (0x90, 0x84, 0x53, 255))
    rgba_hi = np.clip(np.dstack([canvas[:, :, :3], canvas[:, :, 3] * 255.0]), 0, 255).astype(np.uint8)
    return encode_png(downsample_premult_rgba(rgba_hi, W, H))

def bake_shade():
    sz = 128
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    r = np.hypot(xx - 64.0, yy - 64.0) / 64.0
    c0 = np.array([21, 25, 36, 160], dtype=np.float32)
    c1 = np.array([32, 36, 51, 83], dtype=np.float32)
    c2 = np.array([32, 38, 51, 0], dtype=np.float32)
    out = np.zeros((sz, sz, 4), dtype=np.float32)
    t1 = np.clip(r / 0.57, 0.0, 1.0)[:, :, None]
    t2 = np.clip((r - 0.57) / 0.43, 0.0, 1.0)[:, :, None]
    m1 = r <= 0.57
    out[m1] = (c0 * (1.0 - t1) + c1 * t1)[m1]
    out[~m1] = (c1 * (1.0 - t2) + c2 * t2)[~m1]
    return encode_png(bleed_alpha_rgb(np.clip(out, 0, 255).astype(np.uint8), iters=6))

def bake_stone(mode):
    base_hex = {'pave': (0x88, 0x8a, 0x8b), 'road': (0x66, 0x65, 0x73), 'lawn': (0x81, 0x90, 0x55), 'roof': (0x94, 0x93, 0x8f)}[mode]
    rnd = make_lcg(20260917 + {'pave': 11, 'road': 23, 'lawn': 37, 'roof': 53}[mode])
    W = H = 1024
    img = Image.new('RGB', (W, H), base_hex)
    photo_path = src / f'{mode}.webp'
    has_photo = photo_path.is_file() and mode in ('road', 'lawn')
    if has_photo:
        photo = Image.open(photo_path).convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
        img.paste(photo, (0, 0))
    if mode in ('pave', 'roof'):
        d = ImageDraw.Draw(img)
        pave_gs = [197, 201, 204, 205, 211, 215, 217, 193, 192]
        for y in range(16):
            cols = 17 if mode == 'roof' else 9
            sz = 64 if mode == 'roof' else 128
            for x in range(cols):
                g = (149 if mode == 'roof' else pave_gs[int(rnd() * len(pave_gs))]) + int(rnd() * 6)
                X = int(sz * x - (y % 2) * sz * 0.5)
                Y = y * 64
                d.rectangle([X + 1, Y + 1, X + sz - 1, Y + 63], fill=(g, g + 1, g + 3))
                d.rectangle([X + 1, Y + 1, X + sz - 2, Y + 2], fill=(min(255, g + 18), min(255, g + 19), min(255, g + 21)))
    arr = np.array(img, dtype=np.float32)
    rng = np.random.default_rng(20260917 + len(mode))
    grain = {'pave': 23.0, 'lawn': 21.0 if has_photo else 64.0, 'road': 8.0 if has_photo else 37.0, 'roof': 16.0}[mode]
    b = (rng.random((H, W), dtype=np.float32) + rng.random((H, W), dtype=np.float32) - 1.0) * grain
    if has_photo and mode == 'lawn':
        dry = arr[:, :, 0] - arr[:, :, 1] - 14.0
        arr[:, :, 0] += 16.0 + 0.47 * dry + b
        arr[:, :, 1] += 47.0 - 0.67 * dry + b
        arr[:, :, 2] += 27.0 + b
    elif has_photo and mode == 'road':
        arr[:, :, 0] += b + 8.0
        arr[:, :, 1] += b + 5.0
        arr[:, :, 2] += b + 6.0
    else:
        arr += b[:, :, None]
    out = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode='RGB')
    if mode == 'lawn':
        overlay = np.array(out, dtype=np.float32)
        blade_colors = [(0xd3, 0xd6, 0x59, 0.60), (0xff, 0xff, 0xaa, 0.63), (0x45, 0x5b, 0x39, 0.56), (0x20, 0x4b, 0x46, 0.50)]
        for r, g, bl, al in blade_colors:
            xs = rng.integers(0, W - 2, size=5000)
            ys = rng.integers(0, H - 5, size=5000)
            col = np.array([r, g, bl], dtype=np.float32)
            for dy in range(5):
                py = ys + dy
                overlay[py, xs] = overlay[py, xs] * (1.0 - al) + col * al
        out = Image.fromarray(np.clip(overlay, 0, 255).astype(np.uint8), mode='RGB')
    return encode_jpeg(out.resize((512, 512), Image.Resampling.LANCZOS), quality=88)

def bake_planks():
    rng = np.random.default_rng(31825)
    W, H = 512, 512
    arr = np.zeros((H, W, 3), dtype=np.float32)
    for j in range(32):
        y0 = j * 16
        a = int(114 + rng.random() * 17)
        arr[y0:y0+16, :, :] = [a, a - 31, a - 38]
        arr[y0, :, :] = [0x37, 0x26, 0x2a]
        arr[y0+1, :, :] = arr[y0+1, :, :] * 0.77 + 255.0 * 0.23
        for i in range(4):
            gy = min(H - 1, y0 + 3 + i * 3)
            arr[gy, :, :] = arr[gy, :, :] * 0.86 + np.array([0x42, 0x22, 0x1e]) * 0.14
    n = (rng.random((H, W)) + rng.random((H, W)) + rng.random((H, W)) - 1.5) * 18.0
    arr += n[:, :, None]
    return encode_jpeg(np.clip(arr, 0, 255).astype(np.uint8), quality=88)

def bake_rubber():
    rng = np.random.default_rng(31826)
    W, H = 512, 256
    arr = np.full((H, W, 3), [0xe1, 0x8b, 0x46], dtype=np.float32)
    for y0 in (0, 125, 250):
        arr[y0:min(H, y0+5), :, :] = [0xff, 0xf9, 0xe5]
    n = (rng.random((H, W)) + rng.random((H, W)) + rng.random((H, W)) - 1.5) * 20.0
    arr += n[:, :, None]
    return encode_jpeg(np.clip(arr, 0, 255).astype(np.uint8), quality=88)

def bake_comb():
    W, H = 512, 128
    arr = np.full((H, W, 3), [0x2e, 0x32, 0x39], dtype=np.uint8)
    for k in range(128):
        x = k * 4
        arr[:, x:x+2] = [0x73, 0x79, 0x81]
        arr[:, x:x+1] = [0x99, 0x9f, 0xa4]
    arr[0:5, :] = [0xef, 0xc7, 0x4f]
    arr[:, 1:6] = [0xef, 0xc7, 0x4f]
    arr[:, W-6:W-1] = [0xef, 0xc7, 0x4f]
    return encode_jpeg(arr, quality=88)

def bake_pickets():
    W, H = 1024, 512
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k in range(9):
        m = 57.0 + (1024.0 / 9.0) * k
        pts = [(m - 47, 0), (m - 21, 479)]
        for i in range(1, 16):
            t = i / 16.0
            mt = 1.0 - t
            bx = mt**3*(m-21) + 3*mt*mt*t*(m-19) + 3*mt*t*t*(m+19) + t**3*(m+21)
            by = mt**3*479 + 3*mt*mt*t*509 + 3*mt*t*t*509 + t**3*479
            pts.append((bx, by))
        pts.append((m + 47, 0))
        d.line(pts, fill=(0xa3, 0x5d, 0x35, 255), width=10, joint='curve')
        hi_pts = [(x - 3, y) for x, y in pts]
        d.line(hi_pts, fill=(0xe4, 0xa6, 0x75, 255), width=3, joint='curve')
    rgba = np.array(img, dtype=np.uint8)
    return encode_png(downsample_premult_rgba(rgba, 512, 256))

def bake_net(diamond=False):
    W = H = 256
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lw = 2
    for j in range(-8, 17):
        y = j * 32
        if diamond:
            d.line([(0, y), (256, y + 256)], fill=(255, 255, 255, 255), width=lw)
            d.line([(0, y), (256, y - 256)], fill=(255, 255, 255, 255), width=lw)
        else:
            d.line([(0, y), (256, y)], fill=(255, 255, 255, 255), width=lw)
            d.line([(y, 0), (y, 256)], fill=(255, 255, 255, 255), width=lw)
    return encode_png(bleed_alpha_rgb(np.array(img, dtype=np.uint8), iters=4))

def bake_flag(idx):
    w, h = 768, 512
    img = Image.new('RGBA', (w, h), (223, 29, 32, 255) if idx == 1 else (15, 30, 155, 255))
    d = ImageDraw.Draw(img)
    if idx == 1:
        for gx, gy, gr in [(5,5,3),(10,2,1),(12,4,1),(12,7,1),(10,9,1)]:
            ang = -math.pi/2 if gr == 3 else math.atan2(5-gy, 5-gx)
            pts = []
            for n in range(10):
                a = ang + n * math.pi / 5
                r = (w * gr / 30.0) * ((3 - math.sqrt(5)) / 2 if n % 2 else 1)
                pts.append((w * gx / 30.0 + math.cos(a) * r, h * gy / 20.0 + math.sin(a) * r))
            d.polygon(pts, fill=(255, 220, 52, 255))
    else:
        emblem = get_mark('mark-i.webp' if idx == 2 else 'mark-a.webp')
        if emblem is not None:
            em = emblem.resize((310, 310), Image.Resampling.LANCZOS)
            img.alpha_composite(em, (229, 62))
        label = '中关村人工智能研究院' if idx == 2 else '北京中关村学院'
        font = load_font(38, bold=True, serif=True)
        bbox = d.textbbox((0, 0), label, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        if tw > 590:
            font = load_font(int(38 * 590 / tw), bold=True, serif=True)
            bbox = d.textbbox((0, 0), label, font=font)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        d.text(((w - tw) / 2.0 - bbox[0], 421 - th / 2.0 - bbox[1]), label, font=font, fill=(255, 255, 255, 255))
    d.rectangle([0, 0, 12, h], fill=(244, 243, 233, 255))
    d.rectangle([9, 0, 12, h], fill=(175, 170, 160, 110))
    d.rectangle([4, 4, w - 4, h - 4], outline=(23, 9, 22, 55), width=6)
    d.rectangle([8, 8, w - 8, h - 8], outline=(255, 255, 255, 95), width=1)
    # Subtle woven texture
    arr = np.array(img, dtype=np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    weave = (np.sin(xx * 0.9) * 1.4 + np.sin(yy * 0.9) * 1.4)
    arr[:, :, :3] = np.clip(arr[:, :, :3] + weave[:, :, None], 0, 255)
    return encode_png(arr.astype(np.uint8))

# --- 2D Canvas command replayer for decalAtlas* ---
def mat_mul(a, b):
    return [
        [a[0][0]*b[0][0]+a[0][1]*b[1][0], a[0][0]*b[0][1]+a[0][1]*b[1][1], a[0][0]*b[0][2]+a[0][1]*b[1][2]+a[0][2]],
        [a[1][0]*b[0][0]+a[1][1]*b[1][0], a[1][0]*b[0][1]+a[1][1]*b[1][1], a[1][0]*b[0][2]+a[1][1]*b[1][2]+a[1][2]],
        [0.0, 0.0, 1.0],
    ]

def mat_inv(m):
    det = m[0][0]*m[1][1] - m[0][1]*m[1][0]
    if abs(det) < 1e-12:
        return [[1.0,0.0,0.0],[0.0,1.0,0.0],[0.0,0.0,1.0]]
    id_ = 1.0 / det
    a, b, c = m[0]
    d, e, f = m[1]
    return [
        [e*id_, -b*id_, (b*f - c*e)*id_],
        [-d*id_, a*id_, (c*d - a*f)*id_],
        [0.0, 0.0, 1.0],
    ]

def xform(m, x, y):
    return (m[0][0]*x + m[0][1]*y + m[0][2], m[1][0]*x + m[1][1]*y + m[1][2])

def eval_grad_image(grad, inv_m, bx0, by0, bx1, by1):
    w, h = max(1, bx1 - bx0), max(1, by1 - by0)
    stops = sorted(grad.get('stops') or [], key=lambda s: s[0])
    if not stops:
        return None
    yy, xx = np.mgrid[by0:by1, bx0:bx1].astype(np.float32)
    lx = inv_m[0][0]*xx + inv_m[0][1]*yy + inv_m[0][2]
    ly = inv_m[1][0]*xx + inv_m[1][1]*yy + inv_m[1][2]
    coords = grad['coords']
    if grad['type'] == 'linear' and len(coords) >= 4:
        x0, y0, x1, y1 = coords[:4]
        dx, dy = x1 - x0, y1 - y0
        den = dx*dx + dy*dy
        t = np.clip(((lx - x0)*dx + (ly - y0)*dy) / (den if den > 1e-9 else 1.0), 0.0, 1.0)
    elif grad['type'] == 'radial' and len(coords) >= 6:
        x0, y0, r0, x1, y1, r1 = coords[:6]
        dist = np.hypot(lx - x1, ly - y1)
        den = r1 - r0
        t = np.clip((dist - r0) / (den if abs(den) > 1e-9 else 1.0), 0.0, 1.0)
    else:
        t = np.zeros((h, w), dtype=np.float32)
    out = np.zeros((h, w, 4), dtype=np.float32)
    c_prev = np.array(parse_color(stops[0][1]), dtype=np.float32)
    p_prev = stops[0][0]
    out[t <= p_prev] = c_prev
    for pos, col_s in stops[1:]:
        c_cur = np.array(parse_color(col_s), dtype=np.float32)
        seg = (t > p_prev) & (t <= pos)
        span = max(1e-6, pos - p_prev)
        frac = ((t - p_prev) / span)[:, :, None]
        out[seg] = (c_prev * (1.0 - frac) + c_cur * frac)[seg]
        c_prev, p_prev = c_cur, pos
    out[t > p_prev] = c_prev
    return np.clip(out, 0, 255).astype(np.uint8)

def parse_font_spec(font_str):
    s = str(font_str or '24px Arial')
    m = re.search(r'(\d+(?:\.\d+)?)px', s)
    size = float(m.group(1)) if m else 24.0
    bold = bool(re.search(r'\b(bold|[6-9]00)\b', s, re.I))
    serif = bool(re.search(r'kaiti|serif', s, re.I))
    return size, bold, serif

def replay_decal(spec):
    src_w = int(spec.get('width') or 2048)
    src_h = int(spec.get('height') or 2048)
    out_sz = 1024 if src_w >= 1024 else src_w
    sx = out_sz / float(src_w)
    sy = out_sz / float(src_h)
    canvas = Image.new('RGBA', (out_sz, out_sz), (0, 0, 0, 0))
    grads = {g['id']: g for g in (spec.get('grads') or [])}
    state = {
        'm': [[sx, 0.0, 0.0], [0.0, sy, 0.0], [0.0, 0.0, 1.0]],
        'clip': (0, 0, out_sz, out_sz),
        'fill': '#ffffff',
        'stroke': '#000000',
        'lw': 1.0,
        'font': '24px Arial',
        'align': 'start',
        'baseline': 'alphabetic',
        'alpha': 1.0,
    }
    stack = []
    subpaths = []
    cur_path = []

    def copy_state(st):
        return {
            'm': [row[:] for row in st['m']],
            'clip': st['clip'],
            'fill': st['fill'],
            'stroke': st['stroke'],
            'lw': st['lw'],
            'font': st['font'],
            'align': st['align'],
            'baseline': st['baseline'],
            'alpha': st['alpha'],
        }

    def close_sub():
        if cur_path:
            subpaths.append(list(cur_path))
            cur_path.clear()

    def apply_fill_polys(polys):
        if not polys:
            return
        cx0, cy0, cx1, cy1 = state['clip']
        if cx1 <= cx0 or cy1 <= cy0:
            return
        mask = Image.new('L', (cx1 - cx0, cy1 - cy0), 0)
        md = ImageDraw.Draw(mask)
        for pts in polys:
            if len(pts) >= 3:
                md.polygon([(x - cx0, y - cy0) for x, y in pts], fill=255)
        m_np = np.array(mask, dtype=np.float32) * float(state['alpha'])
        if m_np.max() <= 0:
            return
        fill_v = state['fill']
        if isinstance(fill_v, dict) and '__grad' in fill_v and fill_v['__grad'] in grads:
            src_rgba = eval_grad_image(grads[fill_v['__grad']], mat_inv(state['m']), cx0, cy0, cx1, cy1)
            if src_rgba is None:
                return
            src_rgba = src_rgba.copy()
            src_rgba[:, :, 3] = np.clip(src_rgba[:, :, 3].astype(np.float32) * (m_np / 255.0), 0, 255).astype(np.uint8)
            layer = Image.fromarray(src_rgba, mode='RGBA')
        else:
            r, g, b, a = parse_color(fill_v)
            la = np.clip((m_np / 255.0) * a, 0, 255).astype(np.uint8)
            src_rgba = np.zeros((cy1 - cy0, cx1 - cx0, 4), dtype=np.uint8)
            src_rgba[:, :, 0] = r; src_rgba[:, :, 1] = g; src_rgba[:, :, 2] = b; src_rgba[:, :, 3] = la
            layer = Image.fromarray(src_rgba, mode='RGBA')
        canvas.alpha_composite(layer, (cx0, cy0))

    def apply_stroke_polys(polys):
        if not polys:
            return
        cx0, cy0, cx1, cy1 = state['clip']
        if cx1 <= cx0 or cy1 <= cy0:
            return
        det = abs(state['m'][0][0]*state['m'][1][1] - state['m'][0][1]*state['m'][1][0])
        lw = max(1, int(round(state['lw'] * math.sqrt(max(det, 1e-6)))))
        mask = Image.new('L', (cx1 - cx0, cy1 - cy0), 0)
        md = ImageDraw.Draw(mask)
        for pts in polys:
            if len(pts) >= 2:
                md.line([(x - cx0, y - cy0) for x, y in pts], fill=255, width=lw, joint='curve')
        m_np = np.array(mask, dtype=np.float32) * float(state['alpha'])
        if m_np.max() <= 0:
            return
        r, g, b, a = parse_color(state['stroke'])
        src_rgba = np.zeros((cy1 - cy0, cx1 - cx0, 4), dtype=np.uint8)
        src_rgba[:, :, 0] = r; src_rgba[:, :, 1] = g; src_rgba[:, :, 2] = b
        src_rgba[:, :, 3] = np.clip((m_np / 255.0) * a, 0, 255).astype(np.uint8)
        canvas.alpha_composite(Image.fromarray(src_rgba, mode='RGBA'), (cx0, cy0))

    def rect_poly(x, y, w, h):
        m = state['m']
        return [xform(m, x, y), xform(m, x + w, y), xform(m, x + w, y + h), xform(m, x, y + h)]

    for op in spec.get('ops') or []:
        if not op:
            continue
        kind = op[0]
        if kind == 'set':
            _, prop, val = op
            if prop == 'fillStyle': state['fill'] = val
            elif prop == 'strokeStyle': state['stroke'] = val
            elif prop == 'lineWidth': state['lw'] = float(val or 1.0)
            elif prop == 'font': state['font'] = str(val or '24px Arial')
            elif prop == 'textAlign': state['align'] = str(val or 'start')
            elif prop == 'textBaseline': state['baseline'] = str(val or 'alphabetic')
            elif prop == 'globalAlpha': state['alpha'] = max(0.0, min(1.0, float(val if val is not None else 1.0)))
            continue
        name = op[1]
        args = op[2:]
        if name == 'save':
            stack.append(copy_state(state))
        elif name == 'restore':
            if stack:
                state = stack.pop()
        elif name == 'translate' and len(args) >= 2:
            tx, ty = float(args[0]), float(args[1])
            state['m'] = mat_mul(state['m'], [[1,0,tx],[0,1,ty],[0,0,1]])
        elif name == 'scale' and len(args) >= 2:
            scx, scy = float(args[0]), float(args[1])
            state['m'] = mat_mul(state['m'], [[scx,0,0],[0,scy,0],[0,0,1]])
        elif name == 'rotate' and len(args) >= 1:
            ang = float(args[0])
            cs, sn = math.cos(ang), math.sin(ang)
            state['m'] = mat_mul(state['m'], [[cs,-sn,0],[sn,cs,0],[0,0,1]])
        elif name == 'setTransform' and len(args) >= 6:
            a, b, c, d_, e, f = [float(v) for v in args[:6]]
            state['m'] = mat_mul([[sx,0,0],[0,sy,0],[0,0,1]], [[a,c,e],[b,d_,f],[0,0,1]])
        elif name == 'beginPath':
            subpaths.clear(); cur_path.clear()
        elif name == 'moveTo' and len(args) >= 2:
            close_sub()
            cur_path.append(xform(state['m'], float(args[0]), float(args[1])))
        elif name == 'lineTo' and len(args) >= 2:
            cur_path.append(xform(state['m'], float(args[0]), float(args[1])))
        elif name == 'quadraticCurveTo' and len(args) >= 4:
            if cur_path:
                inv = mat_inv(state['m'])
                lx0, ly0 = xform(inv, cur_path[-1][0], cur_path[-1][1])
                cpx, cpy, x, y = [float(v) for v in args[:4]]
                for k in range(1, 13):
                    t = k / 12.0; mt = 1.0 - t
                    cur_path.append(xform(state['m'], mt*mt*lx0 + 2*mt*t*cpx + t*t*x, mt*mt*ly0 + 2*mt*t*cpy + t*t*y))
        elif name == 'bezierCurveTo' and len(args) >= 6:
            if cur_path:
                inv = mat_inv(state['m'])
                lx0, ly0 = xform(inv, cur_path[-1][0], cur_path[-1][1])
                c1x, c1y, c2x, c2y, x, y = [float(v) for v in args[:6]]
                for k in range(1, 15):
                    t = k / 14.0; mt = 1.0 - t
                    px = mt**3*lx0 + 3*mt*mt*t*c1x + 3*mt*t*t*c2x + t**3*x
                    py = mt**3*ly0 + 3*mt*mt*t*c1y + 3*mt*t*t*c2y + t**3*y
                    cur_path.append(xform(state['m'], px, py))
        elif name == 'arc' and len(args) >= 5:
            ax, ay, ar, a0, a1 = [float(v) for v in args[:5]]
            ccw = bool(args[5]) if len(args) >= 6 else False
            if ccw and a1 > a0: a1 -= math.tau
            elif not ccw and a1 < a0: a1 += math.tau
            steps = max(8, int(abs(a1 - a0) * 10))
            for k in range(steps + 1):
                t = a0 + (a1 - a0) * k / steps
                cur_path.append(xform(state['m'], ax + math.cos(t)*ar, ay + math.sin(t)*ar))
        elif name == 'ellipse' and len(args) >= 7:
            ex, ey, rx, ry, rot, a0, a1 = [float(v) for v in args[:7]]
            cr, sr = math.cos(rot), math.sin(rot)
            if a1 < a0: a1 += math.tau
            steps = max(10, int(abs(a1 - a0) * 10))
            for k in range(steps + 1):
                t = a0 + (a1 - a0) * k / steps
                px, py = math.cos(t)*rx, math.sin(t)*ry
                cur_path.append(xform(state['m'], ex + cr*px - sr*py, ey + sr*px + cr*py))
        elif name == 'rect' and len(args) >= 4:
            close_sub()
            x, y, w, h = [float(v) for v in args[:4]]
            subpaths.append(rect_poly(x, y, w, h))
        elif name == 'roundRect' and len(args) >= 4:
            close_sub()
            x, y, w, h = [float(v) for v in args[:4]]
            subpaths.append(rect_poly(x, y, w, h))
        elif name == 'closePath':
            if len(cur_path) >= 2:
                cur_path.append(cur_path[0])
            close_sub()
        elif name == 'clip':
            close_sub()
            pts = [p for sp in subpaths for p in sp]
            if pts:
                bx0 = max(0, int(math.floor(min(p[0] for p in pts))))
                by0 = max(0, int(math.floor(min(p[1] for p in pts))))
                bx1 = min(out_sz, int(math.ceil(max(p[0] for p in pts))))
                by1 = min(out_sz, int(math.ceil(max(p[1] for p in pts))))
                cx0, cy0, cx1, cy1 = state['clip']
                state['clip'] = (max(cx0, bx0), max(cy0, by0), min(cx1, bx1), min(cy1, by1))
            subpaths.clear()
        elif name == 'fill':
            close_sub()
            apply_fill_polys(subpaths)
        elif name == 'stroke':
            close_sub()
            apply_stroke_polys(subpaths)
        elif name == 'fillRect' and len(args) >= 4:
            x, y, w, h = [float(v) for v in args[:4]]
            apply_fill_polys([rect_poly(x, y, w, h)])
        elif name == 'strokeRect' and len(args) >= 4:
            x, y, w, h = [float(v) for v in args[:4]]
            p = rect_poly(x, y, w, h)
            apply_stroke_polys([p + [p[0]]])
        elif name == 'clearRect' and len(args) >= 4:
            x, y, w, h = [float(v) for v in args[:4]]
            p = rect_poly(x, y, w, h)
            bx0 = max(state['clip'][0], int(math.floor(min(pt[0] for pt in p))))
            by0 = max(state['clip'][1], int(math.floor(min(pt[1] for pt in p))))
            bx1 = min(state['clip'][2], int(math.ceil(max(pt[0] for pt in p))))
            by1 = min(state['clip'][3], int(math.ceil(max(pt[1] for pt in p))))
            if bx1 > bx0 and by1 > by0:
                canvas.paste((0, 0, 0, 0), (bx0, by0, bx1, by1))
        elif name == 'drawImage' and len(args) >= 3 and isinstance(args[0], dict) and '__mark' in args[0]:
            mark = get_mark(args[0]['__mark'])
            if mark is None:
                continue
            if len(args) >= 9:
                sx0, sy0, sw0, sh0, dx, dy, dw, dh = [float(v) for v in args[1:9]]
                sub = mark.crop((int(sx0), int(sy0), int(sx0 + sw0), int(sy0 + sh0)))
            elif len(args) >= 5:
                dx, dy, dw, dh = [float(v) for v in args[1:5]]
                sub = mark
            else:
                dx, dy = [float(v) for v in args[1:3]]
                dw, dh = float(mark.width), float(mark.height)
                sub = mark
            p0, p1, p2, p3 = rect_poly(dx, dy, dw, dh)
            bx0 = max(state['clip'][0], int(math.floor(min(p0[0], p1[0], p2[0], p3[0]))))
            by0 = max(state['clip'][1], int(math.floor(min(p0[1], p1[1], p2[1], p3[1]))))
            bx1 = min(state['clip'][2], int(math.ceil(max(p0[0], p1[0], p2[0], p3[0]))))
            by1 = min(state['clip'][3], int(math.ceil(max(p0[1], p1[1], p2[1], p3[1]))))
            if bx1 <= bx0 or by1 <= by0:
                continue
            tw, th = max(1, bx1 - bx0), max(1, by1 - by0)
            flip_x = (p1[0] < p0[0])
            if flip_x:
                sub = sub.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            resized = sub.resize((tw, th), Image.Resampling.LANCZOS)
            canvas.alpha_composite(resized, (bx0, by0))
        elif name == 'fillText' and len(args) >= 3:
            text_s = str(args[0] or '')
            if not text_s:
                continue
            tx, ty = float(args[1]), float(args[2])
            max_w = float(args[3]) if len(args) >= 4 and args[3] is not None else None
            f_sz, bold, serif = parse_font_spec(state['font'])
            m = state['m']
            sc_x = math.hypot(m[0][0], m[1][0])
            sc_y = math.hypot(m[0][1], m[1][1])
            if sc_y < 0.05 or sc_x < 0.05:
                continue
            px_sz = max(6, int(round(f_sz * sc_y * 2.0)))
            font = load_font(px_sz, bold=bold, serif=serif)
            probe = ImageDraw.Draw(Image.new('L', (8, 8), 0))
            bb = probe.textbbox((0, 0), text_s, font=font)
            tw, th = max(1, bb[2] - bb[0]), max(1, bb[3] - bb[1])
            pad = 4
            txt_img = Image.new('RGBA', (tw + pad*2, th + pad*2), (0, 0, 0, 0))
            td = ImageDraw.Draw(txt_img)
            col = parse_color(state['fill']) if isinstance(state['fill'], str) else (255, 255, 255, 255)
            col_a = (col[0], col[1], col[2], int(round(col[3] * state['alpha'])))
            td.text((pad - bb[0], pad - bb[1]), text_s, font=font, fill=col_a)
            render_w = (tw + pad*2) * 0.5 * (sc_x / sc_y)
            render_h = (th + pad*2) * 0.5
            if max_w is not None and max_w > 0 and render_w > max_w * sc_x:
                render_w = max_w * sc_x
            rw, rh = max(1, int(round(render_w))), max(1, int(round(render_h)))
            txt_img = txt_img.resize((rw, rh), Image.Resampling.LANCZOS)
            if m[0][0] < 0:
                txt_img = txt_img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            ax, ay = xform(m, tx, ty)
            if state['align'] == 'center': dx = ax - rw * 0.5
            elif state['align'] == 'right': dx = ax - rw
            else: dx = ax
            if state['baseline'] == 'middle': dy = ay - rh * 0.5
            elif state['baseline'] in ('bottom', 'alphabetic'): dy = ay - rh
            else: dy = ay
            cx0, cy0, cx1, cy1 = state['clip']
            ix0, iy0 = int(round(dx)), int(round(dy))
            ox0, oy0 = max(cx0, ix0), max(cy0, iy0)
            ox1, oy1 = min(cx1, ix0 + rw), min(cy1, iy0 + rh)
            if ox1 > ox0 and oy1 > oy0:
                crop = txt_img.crop((ox0 - ix0, oy0 - iy0, ox1 - ix0, oy1 - iy0))
                canvas.alpha_composite(crop, (ox0, oy0))

    return encode_png(bleed_alpha_rgb(np.array(canvas, dtype=np.uint8), iters=4))

out = {}
if 'leaf' in kinds: out['leaf'] = bake_leaf()
if 'willow' in kinds: out['willow'] = bake_willow()
if 'shade' in kinds: out['shade'] = bake_shade()
for m in ('pave', 'road', 'lawn', 'roof'):
    if m in kinds: out[m] = bake_stone(m)
if 'planks' in kinds: out['planks'] = bake_planks()
if 'rubber' in kinds: out['rubber'] = bake_rubber()
if 'comb' in kinds or any(k.endswith('beltFlat') or k.endswith('beltSlope') for k in kinds):
    out['comb'] = bake_comb()
if 'pickets' in kinds: out['pickets'] = bake_pickets()
if 'fieldFence' in kinds: out['fieldFence'] = bake_net(True)
if 'goalNet' in kinds: out['goalNet'] = bake_net(False)
if 'regionGround' in kinds and (src / 'region-color.webp').is_file():
    out['regionGround'] = encode_jpeg(Image.open(src / 'region-color.webp').convert('RGB').resize((512, 512), Image.Resampling.LANCZOS), quality=86)
for idx in flag_indices:
    out[f'flag_{idx}'] = bake_flag(int(idx))
for dspec in decals:
    out[dspec['key']] = replay_decal(dspec)

print(json.dumps(out))
`

function bakeSceneTextures(payload) {
  const tmp = mkdtempSync(join(tmpdir(), 'oz-bake-'))
  const pyPath = join(tmp, 'bake.py')
  writeFileSync(pyPath, PY_BAKER, 'utf8')
  try {
    const configured = process.env.OPENZGCA_PYTHON
    const runPython = bin => spawnSync(bin, [pyPath], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    let res = runPython(configured || 'python')
    if (!configured && res.error?.code === 'ENOENT') res = runPython('python3')
    if (res.error || res.status !== 0) {
      const detail = res.error?.message || (res.stderr || res.stdout || '').trim().slice(0, 1200)
      throw new Error(`Texture baker failed (exit ${res.status}): ${detail}`)
    }
    const parsed = JSON.parse(res.stdout)
    return Object.fromEntries(
      Object.entries(parsed).map(([k, v]) => [k, { mime: v.mime, buf: Buffer.from(v.b64, 'base64') }]),
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

function textureKeyForKind(kind) {
  if (['leaf', 'willow', 'pave', 'road', 'lawn', 'roof', 'shade', 'pickets', 'planks', 'rubber', 'comb', 'fieldFence', 'goalNet', 'regionGround'].includes(kind)) {
    return kind
  }
  if (/belt(Flat|Slope)$/.test(kind)) return 'comb'
  if (/^decalAtlas\d+$/.test(kind)) return kind
  return null
}

function roughnessForKind(kind) {
  if (kind === 'glass') return 0.12
  if (kind === 'rail' || kind === 'loungeGlass') return 0.16
  if (kind === 'poolWater') return 0.08
  if (kind === 'road') return 0.88
  if (kind === 'lawn') return 0.90
  if (kind === 'leaf' || kind === 'willow') return 0.76
  if (kind === 'pickets') return 0.45
  if (kind === 'comb' || /belt(Flat|Slope)$/.test(kind)) return 0.48
  return 0.74
}

function metallicForKind(kind) {
  if (kind === 'pickets') return 0.35
  if (kind === 'comb' || /belt(Flat|Slope)$/.test(kind)) return 0.45
  if (kind === 'rail') return 0.15
  if (kind === 'glass') return 0.08
  return 0.0
}

function aabbIntersects(a, b) {
  return a[0] <= b[3] && a[3] >= b[0] &&
    a[1] <= b[4] && a[4] >= b[1] &&
    a[2] <= b[5] && a[5] >= b[2]
}

function round4(n) {
  return Math.round(n * 10000) / 10000
}

function computeBounds(pos, idx, start, count) {
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let j = start; j < start + count; j++) {
    const k = idx[j] * 3
    const x = pos[k], y = pos[k + 1], z = pos[k + 2]
    if (x < minX) minX = x; if (x > maxX) maxX = x
    if (y < minY) minY = y; if (y > maxY) maxY = y
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
  }
  return minX <= maxX ? [round4(minX), round4(minY), round4(minZ), round4(maxX), round4(maxY), round4(maxZ)] : null
}

function layerFor(partName, kind) {
  if (/road|line|street/i.test(partName) || kind === 'road' || kind === 'line') return 'Streets'
  if (/paving|ground|edges|region/i.test(partName) || ['pave', 'lawn', 'outerGround'].includes(kind)) return 'Ground'
  if (/flag/i.test(partName)) return 'Flags'
  if (/decal/i.test(kind)) return 'Decals'
  if (/leaf|willow|bark|garden/i.test(partName) || ['leaf', 'willow', 'bark', 'shade'].includes(kind)) return 'Landscape'
  return 'Buildings'
}

function unionBounds(a, b) {
  if (!a) return [...b]
  if (!b) return [...a]
  return [
    Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
    Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5]),
  ]
}

function classifyConnectionRole(obj) {
  const text = `${obj.semanticId} ${obj.part}`
  if (/curb|sidewalk|footway|pave/i.test(text)) return 'sidewalk-curb'
  if (obj.kind === 'road' || /road|crossing|circle/i.test(text)) return 'road'
  if (/stair|apron|skywalk/i.test(text)) return 'stair-apron'
  if (/roof|pergola|beam/i.test(text)) return 'roof-structure'
  if (/gate|bollard|pillar|plaque|flag/i.test(text)) return 'gate-entrance'
  if (obj.layer === 'Landscape' || /bed|planter/i.test(text)) return 'landscape'
  return 'structure'
}

function extractSeamSamples(pos, subIdx, editBounds, blendBounds) {
  const [ex0, , ez0, ex1, , ez1] = editBounds
  const [bx0, , bz0, bx1, , bz1] = blendBounds
  const samples = []
  const margin = 2.0
  const stride = Math.max(1, Math.floor(subIdx.length / 3 / 600)) * 3
  for (let t = 0; t + 2 < subIdx.length; t += stride) {
    const a = subIdx[t] * 3, b = subIdx[t + 1] * 3, c = subIdx[t + 2] * 3
    const cx = (pos[a] + pos[b] + pos[c]) / 3
    const cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3
    const cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3
    if (cx < bx0 || cx > bx1 || cz < bz0 || cz > bz1) continue
    const nearEdit = (Math.abs(cx - ex0) <= margin || Math.abs(cx - ex1) <= margin) && cz >= ez0 - margin && cz <= ez1 + margin ||
      (Math.abs(cz - ez0) <= margin || Math.abs(cz - ez1) <= margin) && cx >= ex0 - margin && cx <= ex1 + margin
    const nearBlend = (Math.abs(cx - bx0) <= margin || Math.abs(cx - bx1) <= margin) && cz >= bz0 && cz <= bz1 ||
      (Math.abs(cz - bz0) <= margin || Math.abs(cz - bz1) <= margin) && cx >= bx0 && cx <= bx1
    if (nearEdit || nearBlend) {
      samples.push([round4(cx), round4(cy), round4(cz)])
      if (samples.length >= 16) break
    }
  }
  return samples
}

function extractBoundaryConnectors(pos, idx, partName, kind, editBounds) {
  if (!['road', 'pave', 'walk'].includes(kind)) return []
  const connectors = []
  const [ex0, , ez0, ex1, , ez1] = editBounds
  const margin = 1.6
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3
    const cx = (pos[a] + pos[b] + pos[c]) / 3
    const cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3
    const cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3
    const nearX = Math.abs(cx - ex0) <= margin || Math.abs(cx - ex1) <= margin
    const nearZ = Math.abs(cz - ez0) <= margin || Math.abs(cz - ez1) <= margin
    if ((nearX && cz >= ez0 && cz <= ez1) || (nearZ && cx >= ex0 && cx <= ex1)) {
      connectors.push({ kind, part: partName, point: [round4(cx), round4(cy), round4(cz)] })
      if (connectors.length >= 24) break
    }
  }
  return connectors
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  mkdirSync(opts.out, { recursive: true })
  globalThis.document = { createElement: () => makeShimCanvas() }

  const { marks } = await import('../src/maps/zgca/model/src/marks.js')
  const geometry = await import('../src/maps/zgca/model/src/geometry.js')
  const { campus } = await import('../src/maps/zgca/model/src/site.js')
  const { district } = await import('../src/maps/zgca/model/src/context.js')
  const { basement } = await import('../src/maps/zgca/model/src/courtPlan.js')

  marks.plaque = { __mark: 'mark-plaque.webp', width: 2304, height: 212 }
  marks.academy = { __mark: 'mark-academy.webp', width: 640, height: 167 }
  marks.a = { __mark: 'mark-a.webp', width: 360, height: 358 }
  marks.i = { __mark: 'mark-i.webp', width: 360, height: 358 }

  geometry.resetGeometryState()
  // Pre-seed mats.leaf so lowerCourt.js emits distinct 'willow' batches instead of falling back to 'leaf'.
  geometry.mats.leaf = new T.MeshLambertMaterial()
  campus()
  district(false)
  const rawBatches = [...geometry.batches.values()].filter(b => b._ic > 0)

  const editBounds = [
    opts.x - opts.editRadius, -25, opts.z - opts.editRadius,
    opts.x + opts.editRadius, 80, opts.z + opts.editRadius,
  ]
  const contextBounds = [
    opts.x - opts.contextRadius, -35, opts.z - opts.contextRadius,
    opts.x + opts.contextRadius, 120, opts.z + opts.contextRadius,
  ]
  const blendBounds = [
    Math.max(contextBounds[0], editBounds[0] - opts.blendMargin), editBounds[1],
    Math.max(contextBounds[2], editBounds[2] - opts.blendMargin),
    Math.min(contextBounds[3], editBounds[3] + opts.blendMargin), editBounds[4],
    Math.min(contextBounds[5], editBounds[5] + opts.blendMargin),
  ]

  // Build semantic pieces from raw batches without merging across objects or clipping crossing geometry.
  const pieces = []
  const zones = { road: [], pave: [], lawn: [], walk: [] }
  const boundaryConnectors = []
  const parentMap = new Map()
  const spanPartMap = new Map()

  for (const b of rawBatches) {
    if (b.part === 'Outer tree belt' || b.part === 'West · distant meadows' || /-interior$/i.test(b.k) ||
        b.k === 'outerContext' || b.k === 'outerGround' || b.k === 'hill' || b.k === 'far' ||
        b.part === 'Outer roads' || b.part === 'Detail district' || b.part === 'East · apartments') continue
    const pos = b.p
    const norm = b.n
    const col = b.c
    const uv = b.u
    const idx = b.i
    const catchAllId = `${b.part}|${b.k}`
    const allSpans = [...(b._spans || [])]
    if (!allSpans.some(sp => sp.id === catchAllId && sp.iStart === 0 && sp.iCount === b._ic)) {
      allSpans.push({ id: catchAllId, part: b.part, kind: b.k, iStart: 0, iCount: b._ic, parentId: null })
    }
    for (const sp of allSpans) {
      if (sp.parentId && !parentMap.has(sp.id)) parentMap.set(sp.id, sp.parentId)
      else if (!parentMap.has(sp.id)) parentMap.set(sp.id, sp.parentId || null)
      if (!spanPartMap.has(sp.id)) spanPartMap.set(sp.id, sp.part)
    }
    const isContinuousSiteLayer = /^(District streets|Detail roads|Paving|Edges|Region · )/i.test(b.part)
    const isOuterSpread = /^(Outer |Detail district|East ·|North ·|West ·|Joy City|Palace )/i.test(b.part)
    const softContext = [
      opts.x - (opts.contextRadius + 30), -35, opts.z - (opts.contextRadius + 30),
      opts.x + (opts.contextRadius + 30), 120, opts.z + (opts.contextRadius + 30),
    ]

    // Deduplicate nested subparts: narrower child spans claim triangles before outer parent/catch-all spans.
    const orderedSpans = allSpans.slice().sort((a, b2) => a.iCount - b2.iCount)
    const claimed = new Uint8Array(Math.floor(idx.length / 3))
    const groupedSpans = new Map()
    for (const sp of orderedSpans) {
      const tStart = Math.floor(sp.iStart / 3)
      const tEnd = Math.min(claimed.length, Math.floor((sp.iStart + sp.iCount) / 3))
      const ownTris = []
      let minX = Infinity, minY = Infinity, minZ = Infinity
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
      for (let t = tStart; t < tEnd; t++) {
        if (claimed[t]) continue
        const k = t * 3
        const i0 = idx[k], i1 = idx[k + 1], i2 = idx[k + 2]
        const cx = (pos[i0 * 3] + pos[i1 * 3] + pos[i2 * 3]) / 3
        const cz = (pos[i0 * 3 + 2] + pos[i1 * 3 + 2] + pos[i2 * 3 + 2]) / 3
        if (isContinuousSiteLayer && (cx < softContext[0] || cx > softContext[3] || cz < softContext[2] || cz > softContext[5])) {
          claimed[t] = 1
          continue
        }
        if (isOuterSpread && (cx < contextBounds[0] || cx > contextBounds[3] || cz < contextBounds[2] || cz > contextBounds[5])) {
          claimed[t] = 1
          continue
        }
        claimed[t] = 1
        ownTris.push(i0, i1, i2)
        for (const vi of [i0, i1, i2]) {
          const v3 = vi * 3
          const px = pos[v3], py = pos[v3 + 1], pz = pos[v3 + 2]
          if (px < minX) minX = px; if (px > maxX) maxX = px
          if (py < minY) minY = py; if (py > maxY) maxY = py
          if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz
        }
      }
      if (!ownTris.length || minX > maxX) continue
      const bounds = [round4(minX), round4(minY), round4(minZ), round4(maxX), round4(maxY), round4(maxZ)]
      const inEdit = aabbIntersects(bounds, editBounds)
      const inContext = inEdit || aabbIntersects(bounds, contextBounds)
      if (!inContext) continue
      const gKey = `${inEdit ? 'Original' : 'Context'}|${sp.id}`
      let entry = groupedSpans.get(gKey)
      if (!entry) {
        entry = { id: sp.id, parentId: sp.parentId || null, part: sp.part, kind: sp.kind, inEdit, bounds: [...bounds], tris: [] }
        groupedSpans.set(gKey, entry)
      } else {
        entry.bounds = unionBounds(entry.bounds, bounds)
      }
      for (let j = 0; j < ownTris.length; j++) entry.tris.push(ownTris[j])
    }

    if (Object.hasOwn(zones, b.k) && zones[b.k].length < 4000) {
      for (let t = 0; t + 2 < idx.length && zones[b.k].length < 4000; t += 3) {
        const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3
        const p0 = [pos[i0], pos[i0 + 2]], p1 = [pos[i1], pos[i1 + 2]], p2 = [pos[i2], pos[i2 + 2]]
        const triBox = [
          Math.min(p0[0], p1[0], p2[0]), -5, Math.min(p0[1], p1[1], p2[1]),
          Math.max(p0[0], p1[0], p2[0]), 5, Math.max(p0[1], p1[1], p2[1]),
        ]
        if (!aabbIntersects(triBox, contextBounds)) continue
        zones[b.k].push([
          round4(p0[0]), round4(p0[1]),
          round4(p1[0]), round4(p1[1]),
          round4(p2[0]), round4(p2[1]),
          round4((pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3),
        ])
      }
    }

    if (boundaryConnectors.length < 180) {
      boundaryConnectors.push(...extractBoundaryConnectors(pos, idx, b.part, b.k, editBounds).slice(0, 12))
    }

    for (const entry of groupedSpans.values()) {
      if (!entry.tris.length) continue
      const subIdx = entry.tris
      pieces.push({
        id: entry.id,
        parentId: entry.parentId || parentMap.get(entry.id) || null,
        part: entry.part,
        kind: entry.kind,
        layer: layerFor(entry.part, entry.kind),
        group: entry.inEdit ? 'Original' : 'Context',
        editable: entry.inEdit,
        editableForBlending: aabbIntersects(entry.bounds, blendBounds),
        bounds: entry.bounds,
        pos, norm, col, uv, subIdx,
      })
    }
  }

  // Filter entrance flag meshes before baking textures so only visible flags are baked.
  const flagMeshes = geometry.model.children.filter(o => o.isMesh && /^Flag \d+$/.test(o.name))
  const flagEntries = []
  for (const flagMesh of flagMeshes) {
    flagMesh.updateMatrixWorld(true)
    const idxNum = Number(flagMesh.name.split(' ')[1]) - 1
    const g = flagMesh.geometry
    const posAttr = g.getAttribute('position')
    const normAttr = g.getAttribute('normal')
    const uvAttr = g.getAttribute('uv')
    const idxAttr = g.getIndex()
    const vCount = posAttr.count
    const worldPos = new Float32Array(vCount * 3)
    const worldNorm = new Float32Array(vCount * 3)
    const worldUv = new Float32Array(vCount * 2)
    const tmp = new T.Vector3()
    for (let i = 0; i < vCount; i++) {
      tmp.fromBufferAttribute(posAttr, i).applyMatrix4(flagMesh.matrixWorld)
      worldPos[i * 3] = tmp.x; worldPos[i * 3 + 1] = tmp.y; worldPos[i * 3 + 2] = tmp.z
      worldNorm[i * 3] = normAttr.getX(i); worldNorm[i * 3 + 1] = normAttr.getY(i); worldNorm[i * 3 + 2] = normAttr.getZ(i)
      // Flip V for glTF 2.0 (flipY=false) so upright images render correctly in Blender and glTF viewers.
      worldUv[i * 2] = uvAttr.getX(i); worldUv[i * 2 + 1] = 1.0 - uvAttr.getY(i)
    }
    const idxArr = idxAttr ? Array.from(idxAttr.array) : Array.from({ length: vCount }, (_, i) => i)
    const bounds = computeBounds(worldPos, idxArr, 0, idxArr.length)
    if (!bounds || !aabbIntersects(bounds, contextBounds)) continue
    flagEntries.push({ flagMesh, idxNum, worldPos, worldNorm, worldUv, idxArr, bounds, inEdit: aabbIntersects(bounds, editBounds) })
  }

  const usedKinds = new Set(pieces.map(p => p.kind))
  const decalSpecs = []
  for (const kind of usedKinds) {
    if (!/^decalAtlas\d+$/.test(kind)) continue
    const im = geometry.mats[kind]?.map?.image
    if (im && Array.isArray(im._ops)) {
      decalSpecs.push({ key: kind, width: im.width, height: im.height, ops: im._ops, grads: im._grads || [] })
    }
  }
  const bakedTextures = bakeSceneTextures({
    srcDir: MODEL_SRC,
    kinds: [...usedKinds],
    flagIndices: flagEntries.map(f => f.idxNum),
    decals: decalSpecs,
  })

  const doc = new Document()
  const buf = doc.createBuffer()
  const scene = doc.createScene('OpenZGCA Base Scene')
  const originalRoot = doc.createNode('Original')
  const contextRoot = doc.createNode('Context')
  scene.addChild(originalRoot)
  scene.addChild(contextRoot)
  const layerNodes = new Map()
  function getLayerNode(groupName, layerName) {
    const key = `${groupName}/${layerName}`
    if (layerNodes.has(key)) return layerNodes.get(key)
    const node = doc.createNode(`${groupName}_${layerName}`)
    ;(groupName === 'Original' ? originalRoot : contextRoot).addChild(node)
    layerNodes.set(key, node)
    return node
  }

  const texCache = new Map()
  function getTexture(texKey) {
    if (!texKey || !bakedTextures[texKey]) return null
    if (texCache.has(texKey)) return texCache.get(texKey)
    const entry = bakedTextures[texKey]
    const tex = doc.createTexture(`OZ_PUBLIC_BASE_${texKey}`)
      .setImage(entry.buf)
      .setMimeType(entry.mime)
    texCache.set(texKey, tex)
    return tex
  }

  const matCache = new Map()
  const materialMeta = []
  function materialFor(kind, explicitTexKey = null) {
    const texKey = explicitTexKey || textureKeyForKind(kind)
    const cacheKey = `${kind}|${texKey || ''}`
    if (matCache.has(cacheKey)) return matCache.get(cacheKey)
    const name = explicitTexKey ? `Mat_${explicitTexKey}` : `Mat_${kind}`
    let baseFactor = [1, 1, 1, 1]
    if (kind === 'glass') baseFactor = [1, 1, 1, 0.48]
    else if (kind === 'rail') baseFactor = [1, 1, 1, 0.34]
    else if (kind === 'loungeGlass') baseFactor = [1, 1, 1, 0.71]
    else if (kind === 'poolWater') baseFactor = [0.12, 0.42, 0.52, 0.90]

    let alphaMode = 'OPAQUE'
    let alphaCutoff = null
    if (kind === 'leaf' || kind === 'willow') {
      alphaMode = 'MASK'; alphaCutoff = 0.22
    } else if (/^decalAtlas\d+$/.test(kind)) {
      alphaMode = 'MASK'; alphaCutoff = 0.12
    } else if (kind === 'pickets' || kind === 'fieldFence' || kind === 'goalNet') {
      alphaMode = 'MASK'; alphaCutoff = 0.05
    } else if (BLEND_KINDS.has(kind)) {
      alphaMode = 'BLEND'
    }

    const isDecal = /^decalAtlas\d+$/.test(kind)
    const doubleSided = DOUBLE_SIDED_KINDS.has(kind) || isDecal
    const mat = doc.createMaterial(name)
      .setBaseColorFactor(baseFactor)
      .setRoughnessFactor(roughnessForKind(kind))
      .setMetallicFactor(metallicForKind(kind))
      .setDoubleSided(doubleSided)
      .setAlphaMode(alphaMode)
    if (alphaCutoff !== null) mat.setAlphaCutoff(alphaCutoff)
    if (kind === 'lit') mat.setEmissiveFactor([0.85, 0.78, 0.62])

    const tex = getTexture(texKey)
    if (tex) {
      mat.setBaseColorTexture(tex)
      const info = mat.getBaseColorTextureInfo()
      if (info) {
        const wrap = REPEAT_TEX_KEYS.has(texKey) ? 10497 : 33071
        info.setWrapS(wrap).setWrapT(wrap)
      }
    }
    matCache.set(cacheKey, mat)
    materialMeta.push({
      name,
      kind,
      textured: Boolean(tex),
      textureName: tex ? `OZ_PUBLIC_BASE_${texKey}` : null,
      alphaMode,
      ...(alphaCutoff !== null ? { alphaCutoff } : {}),
      doubleSided,
    })
    return mat
  }

  const manifestObjects = []
  const layersPresent = new Set()
  const connectionZones = []

  // Compact each span's referenced vertices into its own glTF primitive to keep base-scene.glb tight.
  for (const piece of pieces) {
    const remap = new Map()
    const outPos = [], outNorm = [], outCol = [], outUv = [], outIdx = []
    const hasUv = Boolean(piece.uv && piece.uv.length)
    for (let j = 0; j < piece.subIdx.length; j++) {
      const src = piece.subIdx[j]
      let dst = remap.get(src)
      if (dst === undefined) {
        dst = outPos.length / 3
        remap.set(src, dst)
        const s3 = src * 3
        outPos.push(piece.pos[s3], piece.pos[s3 + 1], piece.pos[s3 + 2])
        outNorm.push(
          Math.round(Math.max(-1, Math.min(1, piece.norm[s3])) * 127),
          Math.round(Math.max(-1, Math.min(1, piece.norm[s3 + 1])) * 127),
          Math.round(Math.max(-1, Math.min(1, piece.norm[s3 + 2])) * 127),
        )
        outCol.push(
          Math.round(Math.max(0, Math.min(1, piece.col[s3])) * 255),
          Math.round(Math.max(0, Math.min(1, piece.col[s3 + 1])) * 255),
          Math.round(Math.max(0, Math.min(1, piece.col[s3 + 2])) * 255),
        )
        if (hasUv) {
          const s2 = src * 2
          outUv.push(piece.uv[s2], 1.0 - piece.uv[s2 + 1])
        } else {
          outUv.push(piece.pos[s3] * 0.1, 1.0 - piece.pos[s3 + 2] * 0.1)
        }
      }
      outIdx.push(dst)
    }
    if (!outIdx.length) continue
    const texKey = textureKeyForKind(piece.kind)
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(outPos)).setBuffer(buf))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setNormalized(true).setArray(new Int8Array(outNorm)).setBuffer(buf))
      .setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setNormalized(true).setArray(new Uint8Array(outCol)).setBuffer(buf))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(outUv)).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(
        outPos.length / 3 > 65535 ? new Uint32Array(outIdx) : new Uint16Array(outIdx),
      ).setBuffer(buf))
      .setMaterial(materialFor(piece.kind))
    const mesh = doc.createMesh(piece.id).addPrimitive(prim)
    const nodeName = `${piece.group}__${piece.id}`.replace(/[^\w.-]+/g, '_')
    const node = doc.createNode(nodeName).setMesh(mesh)
    node.setExtras({
      semanticId: piece.id,
      parentId: piece.parentId,
      nodeName,
      part: piece.part,
      kind: piece.kind,
      layer: piece.layer,
      editable: piece.editable,
      editableForBlending: piece.editableForBlending,
    })
    getLayerNode(piece.group, piece.layer).addChild(node)
    layersPresent.add(piece.layer)
    const objRecord = {
      semanticId: piece.id,
      parentId: piece.parentId,
      nodeName,
      part: piece.part,
      kind: piece.kind,
      layer: piece.layer,
      group: piece.group,
      editable: piece.editable,
      editableForBlending: piece.editableForBlending,
      bounds: piece.bounds,
      triangles: outIdx.length / 3,
      hasUV: true,
      textured: Boolean(texKey && bakedTextures[texKey]),
    }
    manifestObjects.push(objRecord)
    if (piece.editableForBlending && ['Streets', 'Ground', 'Buildings', 'Landscape'].includes(piece.layer)) {
      const role = classifyConnectionRole(objRecord)
      const crossesEdit = piece.bounds[0] < editBounds[0] || piece.bounds[3] > editBounds[3] ||
        piece.bounds[2] < editBounds[2] || piece.bounds[5] > editBounds[5]
      const isKeyConnector = crossesEdit || !piece.editable ||
        ['sidewalk-curb', 'road', 'stair-apron', 'roof-structure', 'gate-entrance'].includes(role)
      if (isKeyConnector) {
        const seamSamples = extractSeamSamples(piece.pos, piece.subIdx, editBounds, blendBounds)
        let ySum = 0, yCnt = 0
        for (let j = 0; j < piece.subIdx.length; j += Math.max(1, Math.floor(piece.subIdx.length / 120))) {
          ySum += piece.pos[piece.subIdx[j] * 3 + 1]
          yCnt++
        }
        connectionZones.push({
          semanticId: objRecord.semanticId,
          nodeName: objRecord.nodeName,
          part: objRecord.part,
          kind: objRecord.kind,
          layer: objRecord.layer,
          role,
          editable: objRecord.editable,
          editableForBlending: true,
          bounds: objRecord.bounds,
          elevation: {
            minY: objRecord.bounds[1],
            maxY: objRecord.bounds[4],
            medianY: round4(yCnt ? ySum / yCnt : (objRecord.bounds[1] + objRecord.bounds[4]) / 2),
          },
          seamSamples,
        })
      }
    }
  }

  for (const entry of flagEntries) {
    const { flagMesh, idxNum, worldPos, worldNorm, worldUv, idxArr, bounds, inEdit } = entry
    const texKey = bakedTextures[`flag_${idxNum}`] ? `flag_${idxNum}` : null
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(worldPos).setBuffer(buf))
      .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(worldNorm).setBuffer(buf))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(worldUv).setBuffer(buf))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idxArr)).setBuffer(buf))
      .setMaterial(materialFor('flag', texKey))
    const groupName = inEdit ? 'Original' : 'Context'
    const nodeName = `${groupName}__entrance_flag_cloth_${idxNum}`
    const editableForBlending = aabbIntersects(bounds, blendBounds)
    const mesh = doc.createMesh(`entrance_flag_cloth_${idxNum}`).addPrimitive(prim)
    const node = doc.createNode(nodeName).setMesh(mesh)
    node.setExtras({
      semanticId: `entrance_flag_${idxNum}`,
      parentId: 'entrance_garden_bed',
      nodeName,
      part: flagMesh.name,
      kind: 'flag',
      layer: 'Flags',
      editable: inEdit,
      editableForBlending,
    })
    getLayerNode(groupName, 'Flags').addChild(node)
    layersPresent.add('Flags')
    manifestObjects.push({
      semanticId: `entrance_flag_${idxNum}`,
      parentId: 'entrance_garden_bed',
      nodeName,
      part: flagMesh.name,
      kind: 'flag',
      layer: 'Flags',
      group: groupName,
      editable: inEdit,
      editableForBlending,
      bounds,
      triangles: idxArr.length / 3,
      hasUV: true,
      textured: Boolean(texKey),
    })
  }

  // Aggregate hierarchical semanticGroups from exported leaf pieces and parentMap.
  const groupAcc = new Map()
  function ensureGroup(id, fallbackPart = '') {
    let g = groupAcc.get(id)
    if (!g) {
      g = {
        semanticId: id,
        parentId: parentMap.get(id) || null,
        part: spanPartMap.get(id) || fallbackPart,
        children: new Set(),
        leafIds: new Set(),
        nodeNames: new Set(),
        bounds: null,
        triangles: 0,
        anyEditable: false,
        allEditable: true,
        anyBlend: false,
      }
      groupAcc.set(id, g)
    }
    return g
  }
  for (const obj of manifestObjects) {
    const visited = new Set([obj.semanticId])
    let childId = obj.semanticId
    let pId = obj.parentId || parentMap.get(obj.semanticId) || null
    if (parentMap.has(obj.semanticId)) {
      const self = ensureGroup(obj.semanticId, obj.part)
      self.leafIds.add(obj.semanticId)
      self.nodeNames.add(obj.nodeName)
      self.bounds = unionBounds(self.bounds, obj.bounds)
      self.triangles += obj.triangles
      if (obj.editable) self.anyEditable = true
      else self.allEditable = false
      if (obj.editableForBlending) self.anyBlend = true
    }
    while (pId && !visited.has(pId)) {
      visited.add(pId)
      const g = ensureGroup(pId, obj.part)
      g.children.add(childId)
      g.leafIds.add(obj.semanticId)
      g.nodeNames.add(obj.nodeName)
      g.bounds = unionBounds(g.bounds, obj.bounds)
      g.triangles += obj.triangles
      if (obj.editable) g.anyEditable = true
      else g.allEditable = false
      if (obj.editableForBlending) g.anyBlend = true
      childId = pId
      pId = parentMap.get(pId) || null
    }
  }
  const semanticGroups = [...groupAcc.values()]
    .filter(g => g.leafIds.size > 0 && (g.children.size > 0 || g.leafIds.size > 1))
    .map(g => ({
      semanticId: g.semanticId,
      parentId: g.parentId,
      part: g.part,
      children: [...g.children].sort(),
      leafIds: [...g.leafIds].sort(),
      nodeNames: [...g.nodeNames].sort(),
      bounds: g.bounds ? g.bounds.map(round4) : null,
      triangles: g.triangles,
      group: g.anyEditable ? (g.allEditable ? 'Original' : 'Mixed') : 'Context',
      editable: g.anyEditable,
      editableForBlending: g.anyBlend,
    }))
    .sort((a, b) => a.semanticId.localeCompare(b.semanticId))

  const io = new NodeIO()
  const glbBytes = await io.writeBinary(doc)
  const glbPath = join(opts.out, 'base-scene.glb')
  writeFileSync(glbPath, glbBytes)
  const glbHash = createHash('sha256').update(glbBytes).digest('hex')

  const coordinateSystem = {
    name: 'OpenZGCA Campus World',
    units: 'meters',
    glbUpAxis: '+Y',
    blenderUpAxis: '+Z',
    worldOrigin: [0, 0, 0],
    threeToBlender: '(x, y, z) -> (x, -z, y)',
    blenderToThree: '(x, y, z) -> (x, z, -y)',
    recommendedUploadCoordinateSpace: 'world',
  }

  const manifest = {
    schemaVersion: 1,
    baseVersion: glbHash.slice(0, 12),
    glbSha256: glbHash,
    glbBytes: glbBytes.byteLength,
    spaceId: opts.spaceId || null,
    coordinateSystem,
    center: [opts.x, opts.z],
    editRadius: opts.editRadius,
    contextRadius: opts.contextRadius,
    blendMargin: opts.blendMargin,
    editBounds,
    blendBounds,
    contextBounds,
    layers: [...layersPresent].sort(),
    texturedCount: manifestObjects.filter(o => o.textured).length,
    materials: materialMeta.sort((a, b) => a.name.localeCompare(b.name)),
    objectCount: manifestObjects.length,
    originalCount: manifestObjects.filter(o => o.group === 'Original').length,
    contextCount: manifestObjects.filter(o => o.group === 'Context').length,
    semanticGroupCount: semanticGroups.length,
    connectionZoneCount: connectionZones.length,
    basementVoid: basement,
    zones,
    boundaryConnectors,
    semanticGroups,
    connectionZones,
    objects: manifestObjects,
    generatedAt: new Date().toISOString(),
  }
  const manifestPath = join(opts.out, 'base-manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
  console.log(JSON.stringify({
    ok: true,
    baseVersion: manifest.baseVersion,
    glbBytes: manifest.glbBytes,
    objectCount: manifest.objectCount,
    semanticGroupCount: manifest.semanticGroupCount,
    connectionZoneCount: manifest.connectionZoneCount,
    layers: manifest.layers,
    texturedCount: manifest.texturedCount,
    texturedMaterials: materialMeta.filter(m => m.textured).map(m => m.name),
    coordinateSystem: manifest.coordinateSystem,
    glbPath,
    manifestPath,
  }))
}

main().catch(error => {
  console.error(error?.stack || String(error))
  process.exit(1)
})
