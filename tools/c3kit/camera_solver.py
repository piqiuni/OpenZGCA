"""Solve and validate shared-intrinsic camera poses from 2D-3D correspondences using OpenCV PnP."""
import argparse
import json
import math
from pathlib import Path


def libraries():
    try:
        import cv2
        import numpy as np
    except ImportError as error:
        raise SystemExit('Camera solver needs opencv-python and numpy. Ask before installing.') from error
    return cv2, np


def opencv_to_blender_pose(rvec, tvec):
    cv, np = libraries()
    R_cv, _ = cv.Rodrigues(rvec)
    # OpenCV camera coords: +X right, +Y down, +Z forward.
    # Blender camera coords: +X right, +Y up, -Z forward.
    flip = np.diag([1.0, -1.0, -1.0])
    # World point -> camera OpenCV: p_c = R_cv * p_w + t
    # World point -> camera Blender: p_b = flip * p_c
    # Camera-to-world in Blender: R_c2w = R_cv^T * flip, C = -R_cv^T * t
    cam_pos = (-R_cv.T @ tvec.reshape(3, 1)).reshape(3)
    R_c2w = R_cv.T @ flip
    sy = math.sqrt(R_c2w[0, 0] ** 2 + R_c2w[1, 0] ** 2)
    if sy > 1e-6:
        rx = math.atan2(R_c2w[2, 1], R_c2w[2, 2])
        ry = math.atan2(-R_c2w[2, 0], sy)
        rz = math.atan2(R_c2w[1, 0], R_c2w[0, 0])
    else:
        rx = math.atan2(-R_c2w[1, 2], R_c2w[1, 1])
        ry = math.atan2(-R_c2w[2, 0], sy)
        rz = 0.0
    return [round(float(v), 5) for v in cam_pos], [round(float(v), 6) for v in (rx, ry, rz)]


def solve_cameras(anchors_path, out_path):
    cv, np = libraries()
    spec = json.loads(Path(anchors_path).read_text(encoding='utf-8'))
    shared = spec.get('sharedIntrinsics') or {}
    width = int(shared.get('width', 1920))
    height = int(shared.get('height', 1080))
    sensor_w = float(shared.get('sensorWidthMm', 36.0))
    focal_mm = float(shared.get('focalMm', 26.0))
    fx = fy = focal_mm / sensor_w * width
    cx, cy = shared.get('cx', width / 2.0), shared.get('cy', height / 2.0)
    K = np.array([[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]], dtype=np.float64)
    dist_vals = shared.get('distCoeffs') or [0, 0, 0, 0, 0]
    dist = np.array(dist_vals, dtype=np.float64)

    views_out = []
    for view in spec.get('views', []):
        pts_2d = np.array(view.get('points2d', []), dtype=np.float64)
        pts_3d = np.array(view.get('points3d', []), dtype=np.float64)
        if pts_2d.shape[0] < 4 or pts_2d.shape[0] != pts_3d.shape[0]:
            raise SystemExit(f"View {view.get('viewId')} needs >=4 matching 2D/3D anchors.")
        if pts_2d.shape[0] >= 6:
            ok, rvec, tvec, _ = cv.solvePnPRansac(
                pts_3d, pts_2d, K, dist,
                flags=cv.SOLVEPNP_ITERATIVE, reprojectionError=8.0, iterationsCount=200,
            )
        else:
            ok, rvec, tvec = cv.solvePnP(pts_3d, pts_2d, K, dist, flags=cv.SOLVEPNP_EPNP)
        if not ok:
            raise SystemExit(f"PnP failed for view {view.get('viewId')}")
        rvec, tvec = cv.solvePnPRefineLM(pts_3d, pts_2d, K, dist, rvec, tvec)
        proj, _ = cv.projectPoints(pts_3d, rvec, tvec, K, dist)
        errs = np.linalg.norm(proj.reshape(-1, 2) - pts_2d, axis=1)
        loc, rot = opencv_to_blender_pose(rvec, tvec)
        views_out.append({
            'viewId': view['viewId'],
            'role': view.get('role', 'target'),
            'framePath': view.get('framePath'),
            'frameIndex': view.get('frameIndex'),
            'timestampSec': view.get('timestampSec'),
            'cameraName': f"OZ_CAM_{view['viewId']}",
            'location': loc,
            'rotationEuler': rot,
            'focalMm': round(focal_mm, 3),
            'sensorWidthMm': round(sensor_w, 3),
            'width': width,
            'height': height,
            'reprojectionErrorPx': round(float(errs.mean()), 3),
            'maxReprojectionErrorPx': round(float(errs.max()), 3),
            'targetIds': view.get('targetIds', []),
        })

    result = {
        'schemaVersion': 1,
        'videoSha256': spec.get('videoSha256'),
        'sharedIntrinsics': {
            'focalMm': round(focal_mm, 3),
            'sensorWidthMm': round(sensor_w, 3),
            'width': width,
            'height': height,
            'lensNote': shared.get('lensNote', ''),
        },
        'views': views_out,
    }
    Path(out_path).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'ok': True, 'views': len(views_out), 'out': str(out_path)}, ensure_ascii=False))


def check_cameras(cameras_path, max_error=6.0):
    data = json.loads(Path(cameras_path).read_text(encoding='utf-8'))
    views = data.get('views', [])
    if not views:
        raise SystemExit('No views in cameras.json')
    shared_focal = (data.get('sharedIntrinsics') or {}).get('focalMm')
    issues = []
    for view in views:
        f = view.get('focalMm')
        if shared_focal is not None and f is not None and abs(float(f) - float(shared_focal)) > 0.05:
            issues.append(f"{view['viewId']}: focal {f}mm drifts from shared {shared_focal}mm")
        err = view.get('reprojectionErrorPx')
        if err is not None and float(err) > max_error:
            issues.append(f"{view['viewId']}: reprojection error {err}px > {max_error}px")
    # Check abrupt camera jumps across sequential views.
    ordered = sorted([v for v in views if v.get('frameIndex') is not None], key=lambda v: v['frameIndex'])
    for a, b in zip(ordered, ordered[1:]):
        dist = sum((x - y) ** 2 for x, y in zip(a['location'], b['location'])) ** 0.5
        if dist > 45.0:
            issues.append(f"Jump {a['viewId']} -> {b['viewId']}: {dist:.1f}m")
    report = {'ok': len(issues) == 0, 'viewCount': len(views), 'sharedFocalMm': shared_focal, 'issues': issues}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if issues:
        raise SystemExit(1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='cmd', required=True)
    p_solve = sub.add_parser('solve')
    p_solve.add_argument('--anchors', type=Path, required=True)
    p_solve.add_argument('--out', type=Path, required=True)
    p_check = sub.add_parser('check')
    p_check.add_argument('--cameras', type=Path, required=True)
    p_check.add_argument('--max-error', type=float, default=6.0)
    args = parser.parse_args()
    if args.cmd == 'solve':
        solve_cameras(args.anchors, args.out)
    else:
        check_cameras(args.cameras, args.max_error)
