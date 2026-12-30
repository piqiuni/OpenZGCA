"""Select local reference frames, decode sequentially, record hashes/lens, and crop ROIs."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess


IMAGE_EXTS = {'.jpg', '.jpeg', '.webp', '.png', '.bmp', '.tif', '.tiff'}


def libraries():
    try:
        import cv2
        import numpy as np
    except ImportError as error:
        raise SystemExit('Reference processing needs opencv-python and numpy. Ask before installing.') from error
    return cv2, np


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(2 * 1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def photo(path):
    cv, np = libraries()
    image = cv.imdecode(np.fromfile(path, dtype=np.uint8), cv.IMREAD_COLOR)
    if image is None:
        raise SystemExit(f'Cannot decode the selected image: {path.name}')
    return image


def save(path, image, quality=95):
    cv, _ = libraries()
    suffix = path.suffix.lower()
    params = []
    if suffix in ('.jpg', '.jpeg'):
        params = [cv.IMWRITE_JPEG_QUALITY, int(quality)]
    elif suffix == '.webp':
        params = [cv.IMWRITE_WEBP_QUALITY, int(quality)]
    ok, data = cv.imencode(suffix, image, params)
    if not ok:
        raise SystemExit(f'Could not encode {path.name}')
    data.tofile(path)


def tile(image, width, height, label):
    cv, np = libraries()
    canvas = np.full((height + 36, width, 3), 29, dtype=np.uint8)
    h, w = image.shape[:2]
    scale = min(width / w, height / h)
    tw, th = max(1, round(w * scale)), max(1, round(h * scale))
    x, y = (width - tw) // 2, (height - th) // 2
    canvas[y:y + th, x:x + tw] = cv.resize(image, (tw, th), interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_LINEAR)
    cv.putText(canvas, label[:90], (12, height + 24), cv.FONT_HERSHEY_SIMPLEX, .54, (235, 235, 235), 1, cv.LINE_AA)
    return canvas


def compare(path, hero, target):
    _, np = libraries()
    a, b = photo(path), photo(hero)
    height = 1050 if a.shape[0] > a.shape[1] else 675
    save(target, np.hstack([
        tile(a, 960, height, 'REFERENCE  /  LOCAL ONLY'),
        tile(b, 960, height, 'RENDER  /  MODEL.BLEND'),
    ]))


def probe_image_exif(path):
    try:
        from PIL import Image, ExifTags
    except ImportError:
        return dict(lensStatus='unknown_ask_user', source='none')
    try:
        with Image.open(path) as img:
            exif = img.getexif()
            if not exif:
                return dict(lensStatus='unknown_ask_user', source='none')
            mapped = {ExifTags.TAGS.get(k, str(k)): v for k, v in exif.items()}
            info = {}
            for key in ('Make', 'Model'):
                if mapped.get(key):
                    info[key.lower()] = str(mapped[key]).strip()
            focal = mapped.get('FocalLength')
            eq35 = mapped.get('FocalLengthIn35mmFilm')
            if focal is not None:
                info['focalMm'] = float(focal)
            if eq35 is not None:
                info['focal35mm'] = float(eq35)
            info['lensStatus'] = 'parsed' if info else 'unknown_ask_user'
            info['source'] = 'exif'
            return info
    except Exception:
        return dict(lensStatus='unknown_ask_user', source='none')


def probe_video_ffprobe(path):
    exe = shutil.which('ffprobe')
    if not exe:
        return None
    try:
        out = subprocess.check_output(
            [exe, '-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', str(path)],
            timeout=15,
        )
        return json.loads(out.decode('utf-8', errors='replace'))
    except Exception:
        return None


def rotate_frame(cv, frame, degrees):
    deg = int(round(degrees)) % 360
    if deg == 90:
        return cv.rotate(frame, cv.ROTATE_90_CLOCKWISE)
    if deg == 180:
        return cv.rotate(frame, cv.ROTATE_180)
    if deg == 270:
        return cv.rotate(frame, cv.ROTATE_90_COUNTERCLOCKWISE)
    return frame


def extract_sequential(path, count):
    cv, np = libraries()
    source_hash = sha256_file(path)
    meta = {
        'schemaVersion': 1,
        'sourcePath': str(path),
        'sourceName': path.name,
        'sourceSha256': source_hash,
        'decodeMode': 'image' if path.suffix.lower() in IMAGE_EXTS else 'sequential',
    }
    if path.suffix.lower() in IMAGE_EXTS:
        image = photo(path)
        h, w = image.shape[:2]
        exif = probe_image_exif(path)
        meta.update(width=w, height=h, fps=None, durationSec=None, totalFrames=1, rotation=0, cameraMeta=exif)
        return meta, [(image, 0, 0.0, 'photo', 'calibration')]

    video = cv.VideoCapture(str(path))
    if not video.isOpened():
        raise SystemExit(f'Cannot open video: {path.name}')
    try:
        fps = float(video.get(cv.CAP_PROP_FPS) or 0.0)
        est_total = int(video.get(cv.CAP_PROP_FRAME_COUNT) or 0)
        orientation = float(video.get(cv.CAP_PROP_ORIENTATION_META) or 0.0) if hasattr(cv, 'CAP_PROP_ORIENTATION_META') else 0.0
        probe = probe_video_ffprobe(path)
        camera_meta = {'lensStatus': 'unknown_ask_user', 'source': 'none'}
        if probe:
            tags = {**(probe.get('format', {}).get('tags') or {})}
            for stream in probe.get('streams', []):
                if stream.get('codec_type') == 'video':
                    tags.update(stream.get('tags') or {})
                    if not orientation and str(stream.get('tags', {}).get('rotate', '')).isdigit():
                        orientation = float(stream['tags']['rotate'])
            for k in ('com.apple.quicktime.make', 'com.apple.quicktime.model', 'model', 'make'):
                if tags.get(k):
                    camera_meta[k.split('.')[-1]] = str(tags[k]).strip()
                    camera_meta['source'] = 'ffprobe'
            if camera_meta.get('source') == 'ffprobe':
                camera_meta['lensStatus'] = 'partial_confirm_zoom'

        # Single-pass sequential decode avoids unreliable random CAP_PROP_POS_FRAMES seeks.
        # Keep the sharpest, most distinct frame in each temporal bucket.
        bucket_count = max(1, count)
        buckets = [None] * bucket_count
        idx = 0
        last_ts = 0.0
        width = height = 0
        prev_grey = None
        while True:
            ok, frame = video.read()
            if not ok:
                break
            if orientation:
                frame = rotate_frame(cv, frame, orientation)
            if idx == 0:
                height, width = frame.shape[:2]
            pos_msec = float(video.get(cv.CAP_PROP_POS_MSEC) or 0.0)
            ts = pos_msec / 1000.0 if pos_msec > 0 else (idx / fps if fps > 0 else 0.0)
            last_ts = max(last_ts, ts)
            if est_total > 0:
                bucket = min(bucket_count - 1, int(idx * bucket_count / est_total))
            else:
                bucket = idx % bucket_count
            grey = cv.cvtColor(cv.resize(frame, (320, 180), interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY)
            sharp = float(cv.Laplacian(grey, cv.CV_32F).var())
            change = 1.0 if prev_grey is None else min(1.0, float(cv.absdiff(grey, prev_grey).mean()) / 24.0)
            score = ((1.0 + sharp) ** 0.5) * (0.4 + 0.6 * change)
            if buckets[bucket] is None or score > buckets[bucket][0]:
                buckets[bucket] = (score, idx, ts, frame.copy(), grey)
            prev_grey = grey
            idx += 1

        meta.update(
            width=width,
            height=height,
            fps=round(fps, 4) if fps > 0 else None,
            durationSec=round(last_ts, 4) if last_ts > 0 else None,
            totalFrames=idx,
            estimatedFrames=est_total,
            rotation=int(round(orientation)) % 360,
            cameraMeta=camera_meta,
        )
        selected = []
        picked = [item for item in buckets if item is not None]
        holdout_step = max(3, round(1 / 0.2)) if len(picked) >= 5 else 0
        for order, (_, frame_index, ts, image, _) in enumerate(picked):
            role = 'holdout' if (holdout_step and (order + 1) % holdout_step == 0 and order > 0) else 'calibration'
            stamp = f'{ts:.2f}s (#{frame_index})' if fps > 0 else f'#{frame_index}'
            selected.append((image, frame_index, round(ts, 4), stamp, role))
        return meta, selected
    finally:
        video.release()


def extract(path, folder, count=9, lossless=False):
    _, np = libraries()
    path = path.resolve(strict=True)
    if not path.is_file():
        raise SystemExit('Select one local video or image.')
    if folder.exists() and any(folder.iterdir()):
        raise SystemExit('Frame directory already contains files. Use --out with a new directory.')
    folder.mkdir(parents=True, exist_ok=True)
    meta, selected = extract_sequential(path, count)
    if not selected:
        raise SystemExit('No frames could be decoded.')
    ext = '.png' if lossless else '.jpg'
    tiles = []
    manifest_frames = []
    for i, (image, frame_index, ts, stamp, role) in enumerate(selected, 1):
        out_file = folder / f'frame-{i:02d}{ext}'
        save(out_file, image, quality=96)
        manifest_frames.append({
            'id': f'frame-{i:02d}',
            'file': out_file.name,
            'sha256': sha256_file(out_file),
            'frameIndex': frame_index,
            'timestampSec': ts,
            'width': int(image.shape[1]),
            'height': int(image.shape[0]),
            'role': role,
            'sourceKind': 'raw_frame',
        })
        tiles.append(tile(image, 360, 240, f'{i:02d} {stamp} [{role[0].upper()}]'))
    columns = min(len(tiles), 3)
    while len(tiles) % columns:
        tiles.append(np.zeros_like(tiles[0]))
    save(folder / 'contact.jpg', np.vstack([np.hstack(tiles[i:i + columns]) for i in range(0, len(tiles), columns)]))
    meta['frames'] = manifest_frames
    meta['crops'] = []
    (folder / 'evidence-manifest.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Local only:', folder / 'contact.jpg')
    if meta.get('cameraMeta', {}).get('lensStatus') != 'parsed':
        print('Lens info missing/partial. Ask user for device model and zoom ratio (e.g. 0.6x ultra-wide).')


def crop_roi(source, box_str, label, folder):
    cv, _ = libraries()
    source = source.resolve(strict=True)
    parts = [int(v.strip()) for v in box_str.split(',')]
    if len(parts) != 4 or parts[2] <= 0 or parts[3] <= 0:
        raise SystemExit('--box must be x,y,w,h with positive w and h.')
    x, y, w, h = parts
    img = photo(source)
    ih, iw = img.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(iw, x + w), min(ih, y + h)
    if x1 <= x0 or y1 <= y0:
        raise SystemExit('Crop box lies outside the image bounds.')
    roi = img[y0:y1, x0:x1]
    folder.mkdir(parents=True, exist_ok=True)
    safe = ''.join(ch if ch.isalnum() or ch in ('-', '_') else '_' for ch in label.strip()) or 'crop'
    out_file = folder / f'crop-{safe}.png'
    save(out_file, roi)
    manifest_path = source.parent / 'evidence-manifest.json'
    record = {
        'label': label,
        'file': str(out_file),
        'sourceFile': source.name,
        'sourceSha256': sha256_file(source),
        'cropSha256': sha256_file(out_file),
        'box': [x0, y0, x1 - x0, y1 - y0],
        'sourceKind': 'crop_roi',
    }
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
        manifest.setdefault('crops', []).append(record)
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Saved crop:', out_file)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, nargs='?')
    parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parent / 'reference' / 'frames')
    parser.add_argument('--count', type=int, choices=range(1, 25), default=9)
    parser.add_argument('--png', action='store_true', help='Save full-resolution frames as lossless PNG')
    parser.add_argument('--crop', type=Path, help='Crop and enlarge a detail ROI from an extracted frame')
    parser.add_argument('--box', help='Crop rectangle x,y,w,h in pixels')
    parser.add_argument('--label', default='detail', help='Label for cropped ROI')
    args = parser.parse_args()
    if args.crop:
        if not args.box:
            raise SystemExit('--box x,y,w,h is required with --crop.')
        crop_roi(args.crop, args.box, args.label, args.out)
    else:
        if not args.source:
            raise SystemExit('Provide a source photo or video path.')
        extract(args.source, args.out, args.count, args.png)
