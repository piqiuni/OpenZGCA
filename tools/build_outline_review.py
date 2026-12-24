import json
import subprocess
import sys
from pathlib import Path

import cv2 as cv
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / ".local" / "registration" / "review"
C8_IMAGE_CORNERS = np.float32([[191, 1004], [205, 871], [270, 877], [256, 1011]])
# Freeze the original calibration so editing C8 cannot move the entire map.
C8_CONTROL = np.float32([[-89.4, -95.5], [-26.7, -103.2], [-23.0656, -73.6056], [-85.7656, -65.9056]])


def read_image(path):
    image = cv.imdecode(np.fromfile(path, np.uint8), cv.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"Cannot read image: {path}")
    return image


def spaces():
    result = subprocess.check_output(
        [
            "node",
            "--input-type=module",
            "-e",
            "import {seedSpaces} from './server/space-seed.js';"
            "console.log(JSON.stringify(seedSpaces.filter(s=>!s.indoor&&s.polygon)))",
        ],
        cwd=ROOT,
        text=True,
        encoding="utf-8",
    )
    return json.loads(result)


def align_d_to_c(image_d, image_c):
    sift = cv.SIFT_create()
    key_c, desc_c = sift.detectAndCompute(cv.cvtColor(image_c, cv.COLOR_BGR2GRAY), None)
    key_d, desc_d = sift.detectAndCompute(cv.cvtColor(image_d, cv.COLOR_BGR2GRAY), None)
    matches = [
        first
        for first, second in cv.BFMatcher().knnMatch(desc_d, desc_c, k=2)
        if first.distance < 0.76 * second.distance
    ]
    points_d = np.float32([key_d[match.queryIdx].pt for match in matches])
    points_c = np.float32([key_c[match.trainIdx].pt for match in matches])
    matrix, mask = cv.estimateAffinePartial2D(points_d, points_c, ransacReprojThreshold=2)
    if matrix is None or mask is None or int(mask.sum()) < 15:
        raise ValueError("C/D screenshots do not have enough common features to align.")
    errors = np.linalg.norm(points_d @ matrix[:, :2].T + matrix[:, 2] - points_c, axis=1)
    inliers = mask.ravel() > 0
    return matrix, {
        "matches": len(matches),
        "inliers": int(inliers.sum()),
        "median_inlier_error_px": round(float(np.median(errors[inliers])), 3),
    }


def affine3(matrix):
    return np.vstack([matrix, [0, 0, 1]])


def draw_outline(image, buildings, transform, output_path):
    colors = [
        (0, 220, 255),
        (255, 200, 0),
        (80, 230, 80),
        (0, 110, 255),
        (220, 40, 210),
        (255, 240, 0),
        (110, 170, 255),
        (210, 120, 50),
    ]
    for index, building in enumerate(buildings):
        points = np.float64(building["polygon"]) @ transform[:, :2].T + transform[:, 2]
        points = np.rint(points).astype(np.int32)
        color = colors[index % len(colors)]
        cv.polylines(image, [points], True, color, 2, cv.LINE_AA)
        center = np.float64(building.get("center", np.mean(building["polygon"], axis=0)))
        label = np.rint(center @ transform[:, :2].T + transform[:, 2]).astype(int)
        cv.circle(image, tuple(label), 11, (15, 22, 27), -1, cv.LINE_AA)
        cv.putText(image, building["id"].upper(), (label[0] - 10, label[1] + 4),
                   cv.FONT_HERSHEY_SIMPLEX, 0.37, (255, 255, 255), 1, cv.LINE_AA)
    encoded, data = cv.imencode(".png", image)
    if not encoded:
        raise OSError(f"Cannot encode image: {output_path}")
    data.tofile(output_path)


def main():
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python tools/build_outline_review.py "C screenshot.png" "D screenshot.png"')
    image_c, image_d = map(read_image, sys.argv[1:])
    all_spaces = spaces()
    by_id = {space["id"]: space for space in all_spaces}
    matrix_c, _ = cv.estimateAffinePartial2D(
        C8_CONTROL, C8_IMAGE_CORNERS, ransacReprojThreshold=1000
    )
    if matrix_c is None:
        raise ValueError("Cannot fit the C8 image control points.")
    c8_residuals = np.linalg.norm(
        np.float32(by_id["c8"]["polygon"]) @ matrix_c[:, :2].T + matrix_c[:, 2] - C8_IMAGE_CORNERS,
        axis=1,
    )
    matrix_d_to_c, sift_stats = align_d_to_c(image_d, image_c)
    matrix_world_to_d = np.linalg.inv(affine3(matrix_d_to_c)) @ affine3(matrix_c)

    c_buildings = [
        space for space in all_spaces
        if space["kind"] == "building" and space["parentId"] == "zone-c"
    ]
    d_buildings = [
        space for space in all_spaces
        if space["kind"] == "building" and space["parentId"] == "zone-d"
    ]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    draw_outline(image_c.copy(), c_buildings, matrix_c, OUTPUT / "C-outline.png")
    draw_outline(image_d.copy(), d_buildings, matrix_world_to_d[:2], OUTPUT / "D-outline.png")

    metadata = {
        "c8_control_residuals_px": np.round(c8_residuals, 2).tolist(),
        "d_to_c_sift": sift_stats,
        "c5_projected_image_trace_px": np.rint(
            np.float64(by_id["c5"]["polygon"]) @ matrix_c[:, :2].T + matrix_c[:, 2]
        ).astype(int).tolist(),
        "note": "Image-to-image alignment error is not building-boundary measurement accuracy.",
    }
    (OUTPUT / "registration.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    page = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>C/D 建筑轮廓核对</title>
<style>
body{margin:0;background:#eef2f1;color:#182525;font:16px system-ui,sans-serif}
main{max-width:1180px;margin:auto;padding:24px}h1{font-size:24px}
p{line-height:1.5}figure{margin:20px 0;background:#fff;border:1px solid #ccd6d4;padding:12px}
figcaption{font-weight:650;margin:0 0 10px}img{display:block;width:100%;height:auto}
a{color:#145f8e}
</style></head><body><main><h1>C/D 建筑轮廓核对</h1>
<p>彩色边线为校园局部坐标投影到原始卫星截图后的楼栋轮廓。点击图片可单独打开原尺寸文件。</p>
<figure><figcaption>C 区楼栋轮廓 · <a href="./C-outline.png" target="_blank">单独打开</a></figcaption>
<a href="./C-outline.png" target="_blank"><img src="./C-outline.png" alt="C 区建筑轮廓"></a></figure>
<figure><figcaption>D 区楼栋轮廓 · <a href="./D-outline.png" target="_blank">单独打开</a></figcaption>
<a href="./D-outline.png" target="_blank"><img src="./D-outline.png" alt="D 区建筑轮廓"></a></figure>
</main></body></html>
"""
    (OUTPUT / "index.html").write_text(page, encoding="utf-8")
    print(json.dumps({"output": str(OUTPUT), **metadata}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
