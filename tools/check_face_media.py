"""Deterministic face-only masking and real image/video codec checks."""
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
import redact_media as media


class Detector:
    def __init__(self,boxes):
        self.boxes=boxes

    def empty(self):
        return False

    def detectMultiScale(self,*args,**kwargs):
        return self.boxes


with tempfile.TemporaryDirectory() as root:
    base=Path(root)
    a=np.random.default_rng(42).integers(0,256,(240,320,3),dtype=np.uint8)
    Image.fromarray(a).save(base/'in.png')
    detectors=(Detector([(100,40,40,40)]),Detector([]),Detector([]))
    media.redact_image(base/'in.png',base/'out.png','.png',detectors)
    b=np.asarray(Image.open(base/'out.png'))
    assert np.array_equal(a[85:],b[85:]) and np.array_equal(a[:,:94],b[:,:94])
    assert not np.array_equal(a[40:80,100:140],b[40:80,100:140])
    video=cv2.VideoWriter(str(base/'source.mp4'),cv2.VideoWriter_fourcc(*'mp4v'),12,(320,240))
    for i in range(6):
        video.write(a)
    video.release()
    with patch.object(media,'detect_faces_bgr',side_effect=[[(100,40,140,80)]]+[[]]*5) as detect:
        result=media.redact_video(base/'source.mp4',base/'out.webm','.mp4',detectors,web=True)
    assert result['frames']==detect.call_count==6 and result['regions']==1 and result['audioStripped']
    assert (base/'out.webm').read_bytes()[:4]==bytes.fromhex('1a45dfa3')
    print('Face-only mask, unmodified surroundings, per-frame detection and WebM export OK')
