"""Select local reference frames and create a private side-by-side review image."""
import argparse
from pathlib import Path


def libraries():
    try:
        import cv2
        import numpy as np
    except ImportError as error:
        raise SystemExit('Reference processing needs opencv-python and numpy. Ask before installing.') from error
    return cv2, np


def photo(path):
    cv, np = libraries()
    image = cv.imdecode(np.fromfile(path, dtype=np.uint8), cv.IMREAD_COLOR)
    if image is None:
        raise SystemExit(f'Cannot decode the selected image: {path.name}')
    return image


def save(path, image):
    cv, _ = libraries()
    ok, data = cv.imencode(path.suffix, image)
    if not ok:
        raise SystemExit(f'Could not encode {path.name}')
    data.tofile(path)


def tile(image, width, height, label):
    cv, np = libraries()
    canvas = np.full((height+36, width, 3), 29, dtype=np.uint8)
    h, w = image.shape[:2]
    scale = min(width/w, height/h)
    w, h = max(1, round(w*scale)), max(1, round(h*scale))
    x, y = (width-w)//2, (height-h)//2
    canvas[y:y+h,x:x+w] = cv.resize(image, (w,h), interpolation=cv.INTER_AREA if scale<1 else cv.INTER_LINEAR)
    cv.putText(canvas, label, (12, height+24), cv.FONT_HERSHEY_SIMPLEX, .59, (235,235,235), 1, cv.LINE_AA)
    return canvas


def compare(path, hero, target):
    _, np = libraries()
    a, b = photo(path), photo(hero)
    height = 1050 if a.shape[0] > a.shape[1] else 675
    save(target, np.hstack([tile(a, 960, height, 'REFERENCE  /  LOCAL ONLY'),
                             tile(b, 960, height, 'RENDER  /  MODEL.BLEND')]))


def frames(path, count):
    cv, np = libraries()
    if path.suffix.lower() in {'.jpg','.jpeg','.webp','.png','.bmp','.tif','.tiff'}:
        yield photo(path), 'photo'
        return
    video = cv.VideoCapture(str(path))
    try:
        total = int(video.get(cv.CAP_PROP_FRAME_COUNT))
        fps = video.get(cv.CAP_PROP_FPS)
        if not video.isOpened() or total < 1:
            raise SystemExit('Cannot determine video length. Convert this clip locally or select still images.')
        # Choose a sharp frame in each time window, downweighting repeated views.
        previous = None
        for window in np.array_split(np.linspace(0,total-1,min(total,count*5),dtype=int), min(total,count)):
            best = None
            for index in window:
                video.set(cv.CAP_PROP_POS_FRAMES, int(index))
                ok, frame = video.read()
                if not ok:
                    continue
                grey = cv.cvtColor(cv.resize(frame, (320,180), interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY)
                change = 1 if previous is None else min(1, float(cv.absdiff(grey,previous).mean())/24)
                score = (1+cv.Laplacian(grey,cv.CV_32F).var())**.5 * (.35+.65*change)
                if best is None or score > best[0]:
                    best = (score, grey, frame, index)
            if best:
                _, previous, image, index = best
                yield image, f'{index/fps:.2f}s' if fps>0 else f'#{index}'
    finally:
        video.release()


def extract(path, folder, count=9):
    _, np = libraries()
    path = path.resolve(strict=True)
    if not path.is_file():
        raise SystemExit('Select one local video or image.')
    if folder.exists() and any(folder.iterdir()):
        raise SystemExit('Frame directory already contains files. Use --out with a new directory.')
    folder.mkdir(parents=True, exist_ok=True)
    tiles = []
    for i,(image,stamp) in enumerate(frames(path,count),1):
        save(folder/f'frame-{i:02d}.jpg',image)
        tiles.append(tile(image, 360, 240, f'{i:02d}   {stamp}'))
    if not tiles:
        raise SystemExit('No frames could be decoded.')
    columns = min(len(tiles), 3)
    while len(tiles)%columns:
        tiles.append(np.zeros_like(tiles[0]))
    save(folder/'contact.jpg', np.vstack([np.hstack(tiles[i:i+columns]) for i in range(0,len(tiles),columns)]))
    print('Local only:', folder/'contact.jpg')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parent/'reference'/'frames')
    parser.add_argument('--count', type=int, choices=range(1,25), default=9)
    args = parser.parse_args()
    extract(args.source, args.out, args.count)
