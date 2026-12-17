"""Automatically mosaic detected faces only in uploaded images/videos.

Usage:
    python server/redact_media.py <input_path> <output_path> <image|video> <ext>

Images are re-encoded via Pillow to strip EXIF/GPS metadata.
Videos are processed frame-by-frame via OpenCV (which also strips audio).
Outputs a single JSON object to stdout.
"""

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps


IMAGE_FORMATS = {
    '.jpg': 'JPEG',
    '.jpeg': 'JPEG',
    '.png': 'PNG',
    '.webp': 'WEBP',
    '.bmp': 'BMP',
}


def load_detectors():
    base = cv2.data.haarcascades
    front = cv2.CascadeClassifier(os.path.join(base, 'haarcascade_frontalface_default.xml'))
    front_alt = cv2.CascadeClassifier(os.path.join(base, 'haarcascade_frontalface_alt2.xml'))
    profile = cv2.CascadeClassifier(os.path.join(base, 'haarcascade_profileface.xml'))
    if any(c.empty() for c in (front, front_alt, profile)):
        raise RuntimeError('Face detector unavailable')
    return front, front_alt, profile


def merge_boxes(boxes, width, height):
    if not boxes:
        return []
    clipped = []
    for x1, y1, x2, y2 in boxes:
        x1 = max(0, min(width - 1, int(round(x1))))
        y1 = max(0, min(height - 1, int(round(y1))))
        x2 = max(x1 + 1, min(width, int(round(x2))))
        y2 = max(y1 + 1, min(height, int(round(y2))))
        if x2 - x1 >= 8 and y2 - y1 >= 8:
            clipped.append([x1, y1, x2, y2])
    merged = []
    for box in clipped:
        bx1, by1, bx2, by2 = box
        joined = False
        for m in merged:
            ix1, iy1 = max(bx1, m[0]), max(by1, m[1])
            ix2, iy2 = min(bx2, m[2]), min(by2, m[3])
            if ix2 > ix1 and iy2 > iy1:
                inter = (ix2 - ix1) * (iy2 - iy1)
                area_b = (bx2 - bx1) * (by2 - by1)
                area_m = (m[2] - m[0]) * (m[3] - m[1])
                if inter / max(1, min(area_b, area_m)) > 0.25:
                    m[0] = min(m[0], bx1)
                    m[1] = min(m[1], by1)
                    m[2] = max(m[2], bx2)
                    m[3] = max(m[3], by2)
                    joined = True
                    break
        if not joined:
            merged.append(box)
    return merged


def detect_faces_bgr(bgr, detectors, max_edge=1280):
    front, front_alt, profile = detectors
    h, w = bgr.shape[:2]
    scale = 1.0
    work = bgr
    if max(h, w) > max_edge:
        scale = max_edge / float(max(h, w))
        work = cv2.resize(bgr, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)

    wh, ww = work.shape[:2]
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    gray = cv2.equalizeHist(gray)
    inv = 1.0 / scale
    boxes = []

    def add_face_rects(rects, flipped=False):
        for (x, y, rw, rh) in rects:
            if flipped:
                x = ww - x - rw
            pad_x = rw * 0.06
            pad_y = rh * 0.06
            boxes.append((
                (x - pad_x) * inv,
                (y - pad_y) * inv,
                (x + rw + pad_x) * inv,
                (y + rh + pad_y) * inv,
            ))

    min_face = (28, 28)
    if not front.empty():
        add_face_rects(front.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=min_face))
    if not front_alt.empty():
        add_face_rects(front_alt.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=min_face))
    if not profile.empty():
        add_face_rects(profile.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=min_face))
        flipped = cv2.flip(gray, 1)
        add_face_rects(profile.detectMultiScale(flipped, scaleFactor=1.1, minNeighbors=5, minSize=min_face), flipped=True)

    return merge_boxes(boxes, w, h)


def apply_mosaic(bgr, boxes):
    if not boxes:
        return bgr
    out = bgr.copy()
    for x1, y1, x2, y2 in boxes:
        roi = out[y1:y2, x1:x2]
        rh, rw = roi.shape[:2]
        if rh < 4 or rw < 4:
            continue
        blocks_w = max(4, min(14, rw // 14))
        blocks_h = max(4, min(14, rh // 14))
        small = cv2.resize(roi, (blocks_w, blocks_h), interpolation=cv2.INTER_LINEAR)
        pixelated = cv2.resize(small, (rw, rh), interpolation=cv2.INTER_NEAREST)
        k = max(3, (min(rw, rh) // 12) | 1)
        out[y1:y2, x1:x2] = cv2.GaussianBlur(pixelated, (k, k), 0)
    return out


def redact_image(input_path, output_path, ext, detectors):
    fmt = IMAGE_FORMATS.get(ext.lower())
    if not fmt:
        return {
            'media': 'image',
            'redacted': False,
            'regions': 0,
            'exifStripped': False,
            'note': f'暂不支持自动处理 {ext or "未知"} 图片格式，请人工复核脱敏',
        }

    with Image.open(input_path) as raw:
        img = ImageOps.exif_transpose(raw)
        has_alpha = img.mode in ('RGBA', 'LA') or (img.mode == 'P' and 'transparency' in img.info)
        alpha = None
        if has_alpha and fmt in ('PNG', 'WEBP'):
            rgba = img.convert('RGBA')
            alpha = rgba.getchannel('A')
            rgb = np.array(rgba.convert('RGB'))
        else:
            rgb = np.array(img.convert('RGB'))

    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    boxes = detect_faces_bgr(bgr, detectors)
    redacted_bgr = apply_mosaic(bgr, boxes)
    out_rgb = cv2.cvtColor(redacted_bgr, cv2.COLOR_BGR2RGB)
    out_img = Image.fromarray(out_rgb, mode='RGB')
    if alpha is not None:
        out_img = out_img.convert('RGBA')
        out_img.putalpha(alpha)

    save_kwargs = {}
    if fmt == 'JPEG':
        save_kwargs = {'quality': 92, 'optimize': True}
    elif fmt == 'WEBP':
        save_kwargs = {'quality': 92}
    elif fmt == 'PNG':
        save_kwargs = {'optimize': True}

    out_img.save(output_path, format=fmt, **save_kwargs)
    return {
        'media': 'image',
        'redacted': True,
        'regions': len(boxes),
        'exifStripped': True,
        'size': Path(output_path).stat().st_size,
    }


def redact_video(input_path, output_path, ext, detectors, web=False):
    suffix = ext.lower() if ext.startswith('.') else f'.{ext.lower()}'
    if suffix not in {'.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'}:
        return {
            'media': 'video',
            'redacted': False,
            'regions': 0,
            'audioStripped': False,
            'note': f'暂不支持自动处理 {ext or "未知"} 视频格式，请人工复核脱敏',
        }

    # OpenCV VideoCapture/VideoWriter can fail on Unicode Windows paths; stage in ASCII temp dir.
    with tempfile.TemporaryDirectory(prefix='oz-redact-') as tmp:
        tmp_in = os.path.join(tmp, 'in' + suffix)
        shutil.copyfile(input_path, tmp_in)
        cap = cv2.VideoCapture(tmp_in)
        if not cap.isOpened():
            return {
                'media': 'video',
                'redacted': False,
                'regions': 0,
                'audioStripped': False,
                'note': '视频解码失败，请人工脱敏后重新上传',
            }
        try:
            fps = cap.get(cv2.CAP_PROP_FPS)
            if not fps or fps <= 0 or fps > 120:
                fps = 24.0
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            if width <= 0 or height <= 0:
                return {
                    'media': 'video',
                    'redacted': False,
                    'regions': 0,
                    'audioStripped': False,
                    'note': '无法读取视频尺寸，请人工脱敏后重新上传',
                }

            out_suffix = '.webm' if web or suffix == '.webm' else '.mp4'
            codecs = ['VP80'] if out_suffix == '.webm' else ['mp4v', 'avc1']
            writer = None
            tmp_out = None
            for code in codecs:
                candidate = os.path.join(tmp, f'out_{code}{out_suffix}')
                w = cv2.VideoWriter(candidate, cv2.VideoWriter_fourcc(*code), fps, (width, height))
                if w.isOpened():
                    writer = w
                    tmp_out = candidate
                    break
                w.release()

            if writer is None:
                return {
                    'media': 'video',
                    'redacted': False,
                    'regions': 0,
                    'audioStripped': False,
                    'note': '视频编码器不可用，请人工脱敏后重新上传',
                }

            frame_index = 0
            total_regions = 0

            try:
                while True:
                    ok, frame = cap.read()
                    if not ok:
                        break
                    # Do not carry masks across cuts or cover a previous face position.
                    faces = detect_faces_bgr(frame, detectors, max_edge=960)
                    total_regions += len(faces)
                    writer.write(apply_mosaic(frame, faces))
                    frame_index += 1
            finally:
                writer.release()

            if frame_index == 0 or not Path(tmp_out).is_file() or Path(tmp_out).stat().st_size == 0:
                return {
                    'media': 'video',
                    'redacted': False,
                    'regions': 0,
                    'audioStripped': False,
                    'note': '视频写入为空，请人工脱敏后重新上传',
                }

            shutil.copyfile(tmp_out, output_path)
            return {
                'media': 'video',
                'redacted': True,
                'regions': total_regions,
                'frames': frame_index,
                'audioStripped': True,
                'size': Path(output_path).stat().st_size,
            }
        finally:
            cap.release()


def main():
    if len(sys.argv) < 5:
        print(json.dumps({'redacted': False, 'note': '参数不足'}, ensure_ascii=False))
        sys.exit(2)
    input_path, output_path, kind, ext = sys.argv[1:5]
    detectors = load_detectors()
    if kind == 'image':
        result = redact_image(input_path, output_path, ext, detectors)
    elif kind == 'video':
        result = redact_video(input_path, output_path, ext, detectors, '--web' in sys.argv[5:])
    else:
        result = {'redacted': False, 'note': '非图片/视频文件'}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
