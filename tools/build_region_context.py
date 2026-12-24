"""Generate stylized painted ground (region-color.webp) and low-poly outer massing
(region-massing.json) from the Tiandiwang 2610 reference imagery inside reference-images/.

Run from repo root:
    python tools/build_region_context.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import cv2 as cv
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
REF_DIR = ROOT / 'reference-images'
OUT_DIR = ROOT / 'src/maps/zgca/model/src'
PREVIEW_DIR = Path(
    r'C:\Users\admin\.gemini\antigravity-cli\brain\e819e0c5-6fcd-4985-99fc-9c1c4282c3f4\scratch\tiandiwang_analysis'
)

# Verified SIFT similarity transforms (median err 0.63px on 07, 1.02px on 08)
M_CAMPUS_TO_TDCLEAN = np.array([
    [0.07203757388769808, 0.31370290355844316, 465.2123494647625],
    [-0.31370290355844316, 0.07203757388769808, 513.0245379048379],
    [0.0, 0.0, 1.0],
], dtype=np.float64)
M_TDCLEAN_TO_CAMPUS = np.array([
    [0.6953506009358892, -3.0280517614981424, 1229.9791689313952],
    [3.0280517614981424, 0.6953506009358892, -1765.4189949944493],
    [0.0, 0.0, 1.0],
], dtype=np.float64)
M_TDDET_TO_CAMPUS = np.array([
    [0.23378964832564064, -1.0140816420740257, 518.0060540550818],
    [1.014081642074026, 0.23378964832564064, -474.37605862954064],
    [0.0, 0.0, 1.0],
], dtype=np.float64)
M_TDDET_TO_TDCLEAN = M_CAMPUS_TO_TDCLEAN @ M_TDDET_TO_CAMPUS

# Campus boundary polygon from region-plan.js (GM01 pixel coordinates)
A_GM, B_GM = 0.142222157769694, 0.6191187223264325
K_GM = A_GM * A_GM + B_GM * B_GM
BOUNDARY_GM = [
    [186, 12], [320, 8], [480, 10], [650, 12], [749, 36], [797, 77], [800, 150], [790, 256],
    [808, 280], [801, 480], [807, 635], [795, 825], [810, 1018], [800, 1178], [814, 1320],
    [785, 1389], [665, 1431], [510, 1474], [340, 1505], [165, 1515], [13, 1504], [2, 1464],
    [20, 1372], [70, 1250], [118, 1138], [161, 1022], [186, 900], [191, 740], [190, 582],
    [190, 430], [196, 275], [186, 120],
]
BOUNDARY_CAMPUS = [
    [(A_GM * (u - 408.55001797893806) - B_GM * (v - 908.4326094906137)) / K_GM,
     (B_GM * (u - 408.55001797893806) + A_GM * (v - 908.4326094906137)) / K_GM]
    for u, v in BOUNDARY_GM
]

PALETTE = ['dad6ce', 'c9c4ba', 'b9bdc0', '7e8588', 'b47c67', 'aebac2']
PALETTE_BGR = np.array([
    [int(h[4:6], 16), int(h[2:4], 16), int(h[0:2], 16)] for h in PALETTE
], dtype=np.float32)

SCALE_M_PER_PX = float(np.linalg.norm(M_TDCLEAN_TO_CAMPUS[:2, 0]))  # ~3.1069 m/px


def read_img(path: Path) -> np.ndarray:
    buf = np.fromfile(str(path), dtype=np.uint8)
    img = cv.imdecode(buf, cv.IMREAD_COLOR)
    if img is None:
        raise FileNotFoundError(f'Failed to decode image: {path}')
    return img


def write_webp(path: Path, img: np.ndarray, quality: int = 84) -> None:
    ok, buf = cv.imencode('.webp', img, [int(cv.IMWRITE_WEBP_QUALITY), quality])
    if not ok:
        raise RuntimeError(f'Failed to encode WebP: {path}')
    buf.tofile(str(path))


def write_png(path: Path, img: np.ndarray) -> None:
    ok, buf = cv.imencode('.png', img)
    if not ok:
        raise RuntimeError(f'Failed to encode PNG: {path}')
    buf.tofile(str(path))


def project(pts, mat: np.ndarray) -> np.ndarray:
    arr = np.asarray(pts, dtype=np.float64)
    hom = np.c_[arr, np.ones(len(arr))]
    return (hom @ mat.T)[:, :2]


def build_painted_ground(img07: np.ndarray, img08: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Composite 08 detail into 07, stylize with bilateral smoothing, harmonize colors."""
    h, w = img07.shape[:2]
    # 1. Warp 08 onto 07 grid with smooth 24px border feather
    warped = cv.warpAffine(
        img08, M_TDDET_TO_TDCLEAN[:2], (w, h),
        flags=cv.INTER_LINEAR, borderMode=cv.BORDER_CONSTANT, borderValue=(0, 0, 0),
    )
    det_mask = np.full((img08.shape[0], img08.shape[1]), 255, dtype=np.uint8)
    warped_mask = cv.warpAffine(
        det_mask, M_TDDET_TO_TDCLEAN[:2], (w, h),
        flags=cv.INTER_LINEAR, borderMode=cv.BORDER_CONSTANT, borderValue=0,
    )
    eroded = cv.erode(warped_mask, cv.getStructuringElement(cv.MORPH_ELLIPSE, (9, 9)))
    dist_in = cv.distanceTransform(eroded, cv.DIST_L2, 5)
    alpha = np.clip(dist_in / 24.0, 0.0, 1.0)[..., None]

    # Match 08 overall brightness/contrast gently to 07 along overlap so seam is invisible
    ov = warped_mask > 200
    base_f = img07.astype(np.float32)
    warp_f = warped.astype(np.float32)
    for c in range(3):
        b_med = np.median(base_f[:, :, c][ov])
        w_med = np.median(warp_f[:, :, c][ov])
        warp_f[:, :, c] = np.clip((warp_f[:, :, c] - w_med) * 0.96 + b_med * 0.45 + w_med * 0.55, 0, 255)
    comp = (warp_f * alpha + base_f * (1.0 - alpha)).astype(np.uint8)

    # 2. Multi-pass edge-preserving bilateral filtering for clean flat-painted architectural aesthetic
    smooth = comp.copy()
    for d, sc, ss in ((7, 32, 32), (9, 28, 38)):
        smooth = cv.bilateralFilter(smooth, d, sc, ss)

    # 3. Color harmonization toward OpenZGCA daylight palette
    f = smooth.astype(np.float32)
    b, g, r = f[:, :, 0], f[:, :, 1], f[:, :, 2]
    # Lift extreme dark baked roof shadows without washing out contrast
    lum = 0.114 * b + 0.587 * g + 0.299 * r
    lift = np.clip((105.0 - lum) / 105.0, 0.0, 1.0) * 28.0
    f[:, :, 0] = np.clip(b + lift * 0.96, 0, 255)
    f[:, :, 1] = np.clip(g + lift * 0.99, 0, 255)
    f[:, :, 2] = np.clip(r + lift * 0.94, 0, 255)

    # Warm-sage harmonization matching OpenZGCA (#9eb084 / #87a86e)
    hsv = cv.cvtColor(f.astype(np.uint8), cv.COLOR_BGR2HSV).astype(np.float32)
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]
    hue = hsv[:, :, 0]
    # Gently enrich muted greenery and lower hazy brightness
    veg = ((hue >= 26) & (hue <= 90) & (sat >= 16)).astype(np.float32)
    sat_adj = np.clip(sat * (1.0 + 0.16 * veg) - 4.0 * (1.0 - veg), 0, 255)
    val_adj = np.clip(val * 0.92 + 8.0, 0, 255)
    hsv[:, :, 1] = sat_adj
    hsv[:, :, 2] = val_adj
    painted = cv.cvtColor(hsv.astype(np.uint8), cv.COLOR_HSV2BGR).astype(np.float32)

    # Slightly cool-shift vegetation greens toward OpenZGCA sage grass (#9eb084 -> B=132, G=176, R=158)
    sage_mask = cv.GaussianBlur(veg, (5, 5), 0)[..., None]
    sage_target = np.array([124.0, 162.0, 134.0], dtype=np.float32)
    painted = painted * (1.0 - 0.16 * sage_mask) + sage_target * (0.16 * sage_mask)

    # 4. Water segmentation constrained to known basins/corridors: lift muddy olive -> clean #629eae
    raw_hsv = cv.cvtColor(comp, cv.COLOR_BGR2HSV)
    raw_b, raw_g, raw_r = comp[:, :, 0].astype(np.float32), comp[:, :, 1].astype(np.float32), comp[:, :, 2].astype(np.float32)
    exg = 2.0 * raw_g - raw_r - raw_b  # green excess
    water_zone = np.zeros((h, w), dtype=np.uint8)
    # Nansha river along top
    cv.fillPoly(water_zone, [np.array([[220, 0], [720, 0], [660, 128], [460, 146], [300, 118], [220, 60]], np.int32)], 255)
    # East great lake park basin
    cv.ellipse(water_zone, (812, 162), (105, 88), -12, 0, 360, 255, -1)
    # Hongfeng drainage canal corridor (SW to north-west of campus)
    cv.polylines(water_zone, [np.array([[505, 1190], [435, 920], [362, 690], [335, 530], [352, 345]], np.int32)], False, 255, 16)
    # Wetland pond south of Palace North
    cv.fillPoly(water_zone, [np.array([[425, 285], [515, 252], [548, 258], [520, 290], [452, 305]], np.int32)], 255)

    # Select smooth low-variance greenish/teal water pixels inside corridors (avoiding forest/trees/roads)
    gray = cv.cvtColor(smooth, cv.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv.Sobel(gray, cv.CV_32F, 1, 0, ksize=3)
    gy = cv.Sobel(gray, cv.CV_32F, 0, 1, ksize=3)
    grad_mag = np.sqrt(gx * gx + gy * gy)
    smooth_grad = cv.GaussianBlur(grad_mag, (7, 7), 0)
    h_raw, s_raw, v_raw = raw_hsv[:, :, 0], raw_hsv[:, :, 1], raw_hsv[:, :, 2]

    # Nansha river + east lake water are cooler olive-green (H=46..98, exg up to ~74) with low gradient
    is_water = (
        (water_zone > 0)
        & (h_raw >= 45) & (h_raw <= 105)
        & (s_raw >= 24) & (s_raw <= 125)
        & (v_raw >= 85) & (v_raw <= 178)
        & (smooth_grad < 18.0)
        & (exg < 76.0)
    ).astype(np.uint8) * 255
    is_water = cv.morphologyEx(is_water, cv.MORPH_OPEN, cv.getStructuringElement(cv.MORPH_ELLIPSE, (3, 3)))
    is_water = cv.morphologyEx(is_water, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_ELLIPSE, (7, 7)))
    # Restrict lake/river blobs to remove tiny isolated tree gaps
    num_lbl, lbls, stats, _ = cv.connectedComponentsWithStats(is_water)
    clean_water = np.zeros_like(is_water)
    for i in range(1, num_lbl):
        if stats[i, cv.CC_STAT_AREA] >= 240:
            clean_water[lbls == i] = 255

    water_alpha = cv.GaussianBlur(clean_water.astype(np.float32) / 255.0, (7, 7), 0)[..., None]
    water_bgr = np.array([174.0, 158.0, 98.0], dtype=np.float32)  # #629eae
    # Keep subtle depth shading from original luminance
    w_shade = np.clip((lum[..., None] - 110.0) / 80.0, -0.14, 0.14)
    water_col = np.clip(water_bgr * (1.0 + w_shade), 0, 255)
    painted = painted * (1.0 - 0.88 * water_alpha) + water_col * (0.88 * water_alpha)

    # 5. Gentle outer 24px fade toward #9eb084 (B=132, G=176, R=158) so zero seam vs outerGround
    yy, xx = np.mgrid[0:h, 0:w]
    edge_d = np.minimum.reduce([xx, yy, w - 1 - xx, h - 1 - yy]).astype(np.float32)
    edge_fade = np.clip(edge_d / 24.0, 0.0, 1.0)[..., None]
    edge_col = np.array([132.0, 176.0, 158.0], dtype=np.float32)  # #9eb084
    painted = painted * edge_fade + edge_col * (1.0 - edge_fade)

    return np.clip(painted, 0, 255).astype(np.uint8), clean_water, comp


def district_height(u: float, v: float, area_m2: float, dark: bool) -> float:
    """Assign plausible low-poly architectural heights by district on 07."""
    # Southern Yongfeng / Zhongguancun Science Park office blocks
    if v >= 760 and u >= 420:
        return min(34.0, max(16.0, 18.0 + (area_m2 / 2200.0) * 8.0))
    # East Zhonghai / Konyuwan / Xiyuhe outer residential estates
    if u >= 700 and v >= 270:
        return 24.0 if area_m2 < 2400 and not dark else 19.0
    # Upper-west Shangzhuang Jiayuan / Qingzeyuan estates
    if u < 360 and v < 360:
        return 18.0 if area_m2 > 1400 else 15.0
    # Schools / institutional campus west of boundary (Renda HS / PKU Resource)
    if u < 340 and 330 <= v <= 560:
        return 13.0 if area_m2 < 2500 else 16.0
    # North bank of Nansha river
    if v < 90:
        return 11.0
    # Default suburban massing
    return 14.0 if area_m2 < 1800 else 20.0


def pick_color_idx(bgr: np.ndarray, u: float, v: float) -> tuple[int, bool]:
    b, g, r = float(bgr[0]), float(bgr[1]), float(bgr[2])
    lum = 0.114 * b + 0.587 * g + 0.299 * r
    # Terracotta / red roof check
    if r - b > 18 and r - g > 12:
        return 4, False
    # Tech blue-grey check (southern office zone or cool tint)
    if b - r > 10 and lum > 110:
        return 5, False
    # Dark slate roof check
    if lum < 126:
        return 3, True
    # Cool grey vs warm cream vs off-white
    if lum > 176:
        return 0, False
    if r - b > 6:
        return 1, False
    return 2, False


def rect_to_campus_block(rect, img_ref: np.ndarray) -> list | None:
    box = cv.boxPoints(rect)
    # Transform all 4 corners to campus XZ
    wpts = project(box, M_TDCLEAN_TO_CAMPUS)
    e0 = wpts[1] - wpts[0]
    e1 = wpts[2] - wpts[1]
    len0 = float(np.linalg.norm(e0))
    len1 = float(np.linalg.norm(e1))
    if len0 < 7.0 or len1 < 7.0:
        return None
    center = wpts.mean(axis=0)
    ang_deg = math.degrees(math.atan2(float(e0[1]), float(e0[0])))
    # Normalize orientation so w >= d
    if len1 > len0:
        len0, len1 = len1, len0
        ang_deg = math.degrees(math.atan2(float(e1[1]), float(e1[0])))

    # Sample local median roof color inside pixel rectangle
    mask = np.zeros(img_ref.shape[:2], dtype=np.uint8)
    cv.fillConvexPoly(mask, np.rint(box).astype(np.int32), 255)
    pts_rgb = img_ref[mask > 0]
    if len(pts_rgb) == 0:
        return None
    med_bgr = np.median(pts_rgb, axis=0)
    cu, cv_ = rect[0]
    return [float(center[0]), float(center[1]), len0, len1, ang_deg, med_bgr, cu, cv_]


def subdivide_large_block(cx, cz, w, d, ang_deg, med_bgr, cu, cv_) -> list:
    """Split huge merged contours (>95m x 65m) into 2-4 crisp aligned slabs with gaps."""
    out = []
    if w > 95.0 and d > 62.0:
        cols = min(3, max(2, int(round(w / 52.0))))
        rows = min(2, max(1, int(round(d / 44.0))))
    elif w > 110.0:
        cols, rows = min(3, int(round(w / 50.0))), 1
    else:
        return [[cx, cz, w, d, ang_deg, med_bgr, cu, cv_]]

    rad = math.radians(ang_deg)
    ux, uz = math.cos(rad), math.sin(rad)
    vx, vz = -uz, ux
    gap_w = 6.0 if cols > 1 else 0.0
    gap_d = 6.0 if rows > 1 else 0.0
    sw = (w - gap_w * (cols - 1)) / cols
    sd = (d - gap_d * (rows - 1)) / rows
    if sw < 10.0 or sd < 10.0:
        return [[cx, cz, w, d, ang_deg, med_bgr, cu, cv_]]
    for i in range(cols):
        for j in range(rows):
            ou = (i - (cols - 1) / 2.0) * (sw + gap_w)
            ov = (j - (rows - 1) / 2.0) * (sd + gap_d)
            out.append([cx + ux * ou + vx * ov, cz + uz * ou + vz * ov, sw, sd, ang_deg, med_bgr, cu, cv_])
    return out


def build_massing(img07: np.ndarray, comp: np.ndarray, clean_water: np.ndarray) -> dict:
    h, w = img07.shape[:2]
    # 1. Build exclusion mask for core modeled areas, water, farms, major parks, and border
    excl = np.zeros((h, w), dtype=np.uint8)
    # 14px outer border margin
    excl[:14, :] = 255
    excl[-14:, :] = 255
    excl[:, :14] = 255
    excl[:, -14:] = 255
    # Existing campus red-line boundary (padded slightly)
    b_px = np.rint(project(BOUNDARY_CAMPUS, M_CAMPUS_TO_TDCLEAN)).astype(np.int32)
    cv.fillPoly(excl, [b_px], 255)
    # Detail district (08) footprint projected into 07
    det_corners = [[0, 0], [1527, 0], [1527, 1149], [0, 1149]]
    det_px = np.rint(project(det_corners, M_TDDET_TO_TDCLEAN)).astype(np.int32)
    cv.fillPoly(excl, [det_px], 255)
    # North Palace zone
    cv.rectangle(excl, (345, 90), (665, 265), 255, -1)
    # Dilate core exclusions slightly so low-poly blocks never clip detailed edges
    excl = cv.dilate(excl, cv.getStructuringElement(cv.MORPH_ELLIPSE, (11, 11)))
    # Exclude water basins
    excl = cv.bitwise_or(excl, cv.dilate(clean_water, cv.getStructuringElement(cv.MORPH_ELLIPSE, (7, 7))))
    # Exclude western farmland & south-west green corridor
    cv.fillPoly(excl, [np.array([[0, 460], [295, 460], [320, 760], [340, 1020], [250, 1200], [0, 1200]], np.int32)], 255)
    # Exclude NE lake park & woodland
    cv.fillPoly(excl, [np.array([[655, 0], [1200, 0], [1200, 105], [960, 265], [665, 290]], np.int32)], 255)
    # Exclude bare field immediately west of boundary (u=295..355, v=350..465)
    cv.rectangle(excl, (290, 345), (360, 470), 255, -1)

    # 2. Segment built-up bright/structure rooftops cleanly vs vegetation & smooth roads
    gray = cv.cvtColor(comp, cv.COLOR_BGR2GRAY)
    blur = cv.GaussianBlur(gray, (3, 3), 0)
    b, g, r = comp[:, :, 0].astype(np.float32), comp[:, :, 1].astype(np.float32), comp[:, :, 2].astype(np.float32)
    exg = 2.0 * g - r - b
    sat = cv.cvtColor(comp, cv.COLOR_BGR2HSV)[:, :, 1]

    # Top-hat enhances compact rectangular roofs over uniform asphalt/grass
    k_th = cv.getStructuringElement(cv.MORPH_RECT, (25, 25))
    tophat = cv.morphologyEx(blur, cv.MORPH_TOPHAT, k_th)
    blackhat = cv.morphologyEx(blur, cv.MORPH_BLACKHAT, cv.getStructuringElement(cv.MORPH_RECT, (19, 19)))

    # Non-vegetation pixels: low green excess
    non_veg = (exg < 18.0) & (sat < 85)
    # Bright rooftops (white/cream/grey concrete roofs) OR distinct compact dark residential roofs
    # Note: image 07 carries a mild greenish satellite haze, so dark-slate roofs in residential zones
    # use local black-hat contrast rather than strict zero-greenness.
    res_zone = np.zeros((h, w), dtype=bool)
    res_zone[15:320, 120:360] = True      # 上庄家园
    res_zone[250:660, 700:1190] = True    # 中海富华里/坤玉湾/西玉河外围
    res_zone[560:860, 380:660] = True     # 南侧住宅片区
    bright_roof = non_veg & ((tophat > 20) | (gray > 176)) & (gray > 128)
    dark_roof = res_zone & (blackhat > 18) & (gray < 142) & (gray > 62) & (sat < 72) & (exg < 52.0)

    raw_mask = ((bright_roof | dark_roof) & (excl == 0)).astype(np.uint8) * 255
    # Break thin road links and fill small roof interior holes
    raw_mask = cv.morphologyEx(raw_mask, cv.MORPH_OPEN, cv.getStructuringElement(cv.MORPH_RECT, (3, 3)))
    raw_mask = cv.morphologyEx(raw_mask, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_RECT, (3, 3)))

    # Suppress very long thin linear road fragments (aspect > 7.5 and width < 14m)
    contours, _ = cv.findContours(raw_mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    candidates = []
    px_area_to_m2 = SCALE_M_PER_PX * SCALE_M_PER_PX
    for cnt in contours:
        area_px = cv.contourArea(cnt)
        area_m2 = area_px * px_area_to_m2
        if area_m2 < 240.0 or area_m2 > 22000.0:
            continue
        rect = cv.minAreaRect(cnt)
        rw, rh = rect[1]
        if min(rw, rh) < 2.2:
            continue
        aspect = max(rw, rh) / max(1e-3, min(rw, rh))
        if aspect > 7.2 and min(rw, rh) * SCALE_M_PER_PX < 15.0:
            continue
        fill = area_px / max(1.0, rw * rh)
        if fill < 0.36:
            continue
        entry = rect_to_campus_block(rect, comp)
        if entry is None:
            continue
        cu, cv_ = rect[0]
        # Give residential dark slabs & NW/NE districts fair priority against huge southern plazas
        score = area_m2 * (1.85 if res_zone[int(np.clip(cv_, 0, h - 1)), int(np.clip(cu, 0, w - 1))] else 1.0)
        candidates.append((score, area_m2, entry))

    # Keep strongest urban/suburban footprints up to ~640 neat slabs (balanced across all districts)
    candidates.sort(key=lambda item: item[0], reverse=True)
    blocks = []
    for _score, area_m2, entry in candidates:
        pieces = subdivide_large_block(*entry)
        for cx, cz, bw, bd, ang_deg, med_bgr, cu, cv_ in pieces:
            # Cap oversized outer blobs so they read as clean architectural blocks
            bw = min(bw, 76.0)
            bd = min(bd, 46.0)
            c_idx, is_dark = pick_color_idx(med_bgr, cu, cv_)
            if res_zone[int(np.clip(cv_, 0, h - 1)), int(np.clip(cu, 0, w - 1))] and (med_bgr[0] * 0.114 + med_bgr[1] * 0.587 + med_bgr[2] * 0.299) < 142:
                c_idx, is_dark = 3, True
            bh = district_height(cu, cv_, area_m2 / len(pieces), is_dark)
            blocks.append([
                round(cx, 1), round(cz, 1),
                round(bw, 1), round(bd, 1),
                round(bh, 1), round(ang_deg, 1),
                int(c_idx),
            ])
            if len(blocks) >= 640:
                break
        if len(blocks) >= 640:
            break

    # 3. Deterministic park/riverbank tree clusters outside core modeled areas
    rng = np.random.default_rng(202610)
    trees = []
    # Core veg mask strictly inside green areas & outside exclusion/water
    tree_excl = np.zeros((h, w), dtype=np.uint8)
    cv.fillPoly(tree_excl, [b_px], 255)
    cv.fillPoly(tree_excl, [det_px], 255)
    cv.rectangle(tree_excl, (345, 90), (665, 265), 255, -1)
    tree_excl = cv.dilate(tree_excl, cv.getStructuringElement(cv.MORPH_ELLIPSE, (11, 11)))
    tree_excl = cv.bitwise_or(tree_excl, cv.dilate(clean_water, cv.getStructuringElement(cv.MORPH_ELLIPSE, (5, 5))))

    green_canopy = (exg > 20.0) & (gray < 142) & (tree_excl == 0)
    # Jittered grid sampling preferring woodland parks, lake edges, riverbanks & green belts
    for gy in range(28, h - 28, 34):
        for gx in range(28, w - 28, 34):
            u = int(np.clip(gx + rng.integers(-12, 13), 16, w - 17))
            v = int(np.clip(gy + rng.integers(-12, 13), 16, h - 17))
            if not green_canopy[v, u]:
                continue
            # Higher probability around NE lake park, Nansha riverbank & green corridors
            is_park = (u > 660 and v < 300) or (v < 145) or (u < 340 and v > 650)
            if not is_park and rng.random() > 0.36:
                continue
            wx, wz = project([[u, v]], M_TDCLEAN_TO_CAMPUS)[0]
            th = float(rng.uniform(8.5, 16.5))
            trees.append([round(float(wx), 1), round(float(wz), 1), round(th, 1)])
            if len(trees) >= 310:
                break
        if len(trees) >= 310:
            break

    return {'palette': PALETTE, 'blocks': blocks, 'trees': trees}


def save_preview(painted: np.ndarray, massing: dict) -> None:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    vis = painted.copy()
    det_corners = [[0, 0], [1527, 0], [1527, 1149], [0, 1149]]
    det_px = np.rint(project(det_corners, M_TDDET_TO_TDCLEAN)).astype(np.int32)
    b_px = np.rint(project(BOUNDARY_CAMPUS, M_CAMPUS_TO_TDCLEAN)).astype(np.int32)
    cv.polylines(vis, [det_px], True, (255, 220, 0), 2, cv.LINE_AA)
    cv.polylines(vis, [b_px], True, (0, 0, 255), 2, cv.LINE_AA)
    for cx, cz, bw, bd, _bh, ang_deg, c_idx in massing['blocks']:
        rad = math.radians(ang_deg)
        c, s = math.cos(rad), math.sin(rad)
        hw, hd = bw / 2.0, bd / 2.0
        pts = [
            [cx + c * u - s * v, cz + s * u + c * v]
            for u, v in [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
        ]
        px = np.rint(project(pts, M_CAMPUS_TO_TDCLEAN)).astype(np.int32)
        col = tuple(int(v) for v in PALETTE_BGR[c_idx])
        cv.fillConvexPoly(vis, px, col)
        cv.polylines(vis, [px], True, (40, 40, 40), 1, cv.LINE_AA)
    for tx, tz, _th in massing['trees']:
        px, py = np.rint(project([[tx, tz]], M_CAMPUS_TO_TDCLEAN)[0]).astype(np.int32)
        cv.circle(vis, (int(px), int(py)), 3, (50, 115, 55), -1)
    write_png(PREVIEW_DIR / 'preview_massing_and_color.png', vis)


def main() -> None:
    img07 = read_img(REF_DIR / '07-tiandiwang-2610-overview-clean.jpg')
    img08 = read_img(REF_DIR / '08-tiandiwang-2610-campus-detail.jpg')
    painted, clean_water, comp = build_painted_ground(img07, img08)
    webp_path = OUT_DIR / 'region-color.webp'
    write_webp(webp_path, painted, quality=78)

    massing = build_massing(img07, comp, clean_water)
    json_path = OUT_DIR / 'region-massing.json'
    json_text = json.dumps(massing, separators=(',', ':'))
    json_path.write_text(json_text, encoding='utf-8')
    save_preview(painted, massing)

    det_corners_07 = np.round(project([[0, 0], [1527, 0], [1527, 1149], [0, 1149]], M_TDDET_TO_TDCLEAN), 1).tolist()
    print(f'08 corners on 07: {det_corners_07}')
    print(f'Wrote {webp_path} ({webp_path.stat().st_size / 1024:.1f} KiB)')
    print(f'Wrote {json_path} ({json_path.stat().st_size / 1024:.1f} KiB, {len(massing["blocks"])} blocks, {len(massing["trees"])} trees)')
    print(f'Preview: {PREVIEW_DIR / "preview_massing_and_color.png"}')


if __name__ == '__main__':
    main()
