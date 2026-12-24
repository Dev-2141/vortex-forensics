"""Published deep-learning detectors, run on the CPU with their authors' weights.

Image-level AI detectors (trained to tell generated images from camera photos) are
applied tile by tile at native resolution, because resizing destroys the upsampling
traces they rely on, and because a partly AI-edited photo is only AI in some tiles.
Manipulation localizers (PSCC-Net, ManTra-Net) produce pixel maps directly."""
from __future__ import annotations

import math
import os

import cv2
import numpy as np

from .. import config, detectors
from .base import FLAG, INCONCLUSIVE, NA, PASS, CheckResult, Context, upsample

MAX_TILES = int(os.environ.get("VORTEX_MAX_TILES", "36"))
TILE = 256

INFO = {
    "npr": ("NPR detector (CVPR 2024)", "Neighbouring Pixel Relationships: traces of the upsampling every generator uses"),
    "freqnet": ("FreqNet detector (AAAI 2024)", "learns high-frequency artifacts of generated images"),
    "safe": ("SAFE detector (KDD 2025)", "trained on diffusion images with crop-and-artifact preserving augmentation"),
}


def _grid(n: int, tile: int, k: int) -> list[int]:
    if n <= tile:
        return [0]
    if k <= 1:
        return [(n - tile) // 2]
    return [round(i * (n - tile) / (k - 1)) for i in range(k)]


def tile_scores(det, img: np.ndarray):
    h, w = img.shape[:2]
    if min(h, w) < TILE:
        p = det.predict(img)
        return np.full((1, 1), p, np.float32), [p]
    ny, nx = math.ceil(h / TILE), math.ceil(w / TILE)
    if ny * nx > MAX_TILES:
        f = math.sqrt(MAX_TILES / (ny * nx))
        ny, nx = max(1, int(ny * f)), max(1, int(nx * f))
    ys, xs = _grid(h, TILE, ny), _grid(w, TILE, nx)
    import torch
    from ..detectors import _to_tensor
    coords = [(y, x) for y in ys for x in xs]
    grid = np.zeros((len(ys), len(xs)), np.float32)
    scores = []
    for i in range(0, len(coords), 16):
        chunk = coords[i:i + 16]
        x = torch.cat([_to_tensor(img[y:y + TILE, xx:xx + TILE], det.normalize) for y, xx in chunk])
        p = det._prob(x)
        for (y, xx), s in zip(chunk, p):
            grid[ys.index(y), xs.index(xx)] = s
            scores.append(float(s))
    return grid, scores


def _grid_to_map(grid: np.ndarray, shape) -> np.ndarray:
    if grid.size == 1:
        return np.full(shape, float(grid.ravel()[0]), np.float32)
    return cv2.resize(grid, (shape[1], shape[0]), interpolation=cv2.INTER_CUBIC).clip(0, 1).astype(np.float32)


def image_detector_check(name: str):
    title, what = INFO[name]

    def run(ctx: Context) -> CheckResult:
        r = CheckResult(id=name, name=title, category="ai_model")
        if not ctx.deep:
            r.status, r.summary = NA, "Deep models disabled on this server."
            return r
        try:
            det = detectors.get(name)
        except detectors.DetectorUnavailable as e:
            r.status, r.summary = NA, f"Model weights not installed ({e}). Run scripts/fetch_models.py."
            return r
        img = ctx.rgb
        if max(img.shape[:2]) > 4096:
            img, _ = _limit(img, 4096)
        grid, scores = tile_scores(det, img)
        r.maps[f"{name}_tiles"] = _grid_to_map(grid, ctx.work.shape[:2])
        s = np.array(scores)
        mean, p90, mx = float(s.mean()), float(np.percentile(s, 90)), float(s.max())
        r.details = {"method": what, "tiles": len(scores), "tile_size": TILE, "mean": round(mean, 4),
                     "p90": round(p90, 4), "max": round(mx, 4), "share_of_tiles_over_0_5": round(float((s > .5).mean()), 4),
                     "license": config.MODELS[name]["license"], "paper": config.MODELS[name]["paper"]}
        r.score = p90
        if p90 > 0.5:
            r.status = FLAG
            r.summary = f"{(s > .5).mean():.0%} of image tiles look AI-generated to this model (top score {mx:.2f})."
        elif mx < 0.2:
            r.status, r.summary = PASS, "No tile looks AI-generated to this model."
        else:
            r.status, r.summary = INCONCLUSIVE, f"Mixed: highest tile score {mx:.2f}."
        return r
    return run


def _limit(img, side):
    from ..imageio_safe import limit_side
    return limit_side(img, side)


def pscc_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="pscc", name="PSCC-Net manipulation localizer (TCSVT 2022)", category="ai_model")
    if not ctx.deep:
        r.status, r.summary = NA, "Deep models disabled on this server."
        return r
    try:
        det = detectors.get("pscc")
    except detectors.DetectorUnavailable as e:
        r.status, r.summary = NA, f"Model weights not installed ({e})."
        return r
    img, _ = _limit(ctx.work, 512)
    img = img[: img.shape[0] // 4 * 4, : img.shape[1] // 4 * 4]
    p, m = det.predict_map(img)
    r.maps["pscc"] = upsample(m, ctx.work.shape[:2])
    area = float((m > 0.5).mean())
    r.details = {"manipulated_probability": round(p, 4), "flagged_area": round(area, 4), "input_side": max(img.shape[:2]),
                 "license": config.MODELS["pscc"]["license"], "paper": config.MODELS["pscc"]["paper"]}
    r.score = p
    if p > 0.5:
        r.status, r.summary = FLAG, f"Detects manipulation (probability {p:.2f}); {area:.1%} of pixels marked."
    else:
        r.status, r.summary = PASS, f"No manipulation detected (probability {p:.2f})."
    return r


def tracenet_shape_features(m: np.ndarray, grid: int = 256) -> dict:
    """Image-level features from the TraceNet map, computed on a fixed 256x256 grid so they
    mean the same at any image size: an AI edit shows as one compact, strong blob, while
    false alarms on genuine photos tend to be scattered texture."""
    import cv2
    g = cv2.resize(m.astype(np.float32), (grid, grid), interpolation=cv2.INTER_AREA)
    b = cv2.morphologyEx((g > 0.7).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(b)
    if n > 1:
        k = 1 + int(np.argmax(st[1:, 4]))
        a = float(st[k, 4]) / g.size
        strength = float(g[lab == k].mean()) * float(np.sqrt(a))
    else:
        a = strength = 0.0
    return {"blob_area": round(a, 4), "blob_strength": round(strength, 4),
            "smooth_max": round(float(cv2.GaussianBlur(g, (0, 0), 6).max()), 4)}


def tracenet_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="tracenet", name="Vortex TraceNet pixel-trace localizer", category="ai_model")
    if not ctx.deep:
        r.status, r.summary = NA, "Deep models disabled on this server."
        return r
    try:
        det = detectors.get("tracenet")
    except detectors.DetectorUnavailable as e:
        r.status, r.summary = NA, str(e)
        return r
    img = ctx.rgb if max(ctx.rgb.shape[:2]) <= config.ANALYSIS_MAX_SIDE else ctx.work
    m = det.predict_map(img)
    r.maps["tracenet"] = upsample(m, ctx.work.shape[:2]) if m.shape != ctx.work.shape[:2] else m
    p99 = float(np.percentile(m, 99))
    area = float((m > 0.5).mean())
    shape_feats = tracenet_shape_features(m)
    r.details = {"p99": round(p99, 4), "mean": round(float(m.mean()), 4), "flagged_area": round(area, 4),
                 "area_over_0_8": round(float((m > 0.8).mean()), 4), **shape_feats,
                 "native_resolution": img is ctx.rgb,
                 "method": "SRM residual CNN trained by Vortex on a separate training split of camera photos "
                           "inpainted by LaMa, MAT and MI-GAN (latent diffusion kept unseen); see docs/research.md",
                 "trained_on": (det.meta or {}).get("trained_on")}
    r.score = p99
    if p99 > 0.5:
        r.status, r.summary = FLAG, f"Marks {area:.1%} of pixels as AI-inpainted (peak {p99:.2f})."
    else:
        r.status, r.summary = PASS, f"No pixels look AI-inpainted to this model (peak {p99:.2f})."
    return r


def mantranet_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="mantranet", name="ManTra-Net anomaly localizer (CVPR 2019)", category="ai_model")
    if not ctx.deep:
        r.status, r.summary = NA, "Deep models disabled on this server."
        return r
    try:
        det = detectors.get("mantranet")
    except detectors.DetectorUnavailable as e:
        r.status, r.summary = NA, f"Model weights not installed ({e})."
        return r
    side = int(os.environ.get("VORTEX_MANTRA_SIDE", "384"))
    img, _ = _limit(ctx.work, side)
    p99, m = det.predict_map(img)
    r.maps["mantranet"] = upsample(m, ctx.work.shape[:2])
    area = float((m > 0.5).mean())
    r.details = {"p99": round(p99, 4), "flagged_area": round(area, 4), "input_side": max(img.shape[:2]),
                 "license": config.MODELS["mantranet"]["license"], "paper": config.MODELS["mantranet"]["paper"]}
    r.score = float(np.clip(area * 4, 0, 1))
    if area > 0.03:
        r.status, r.summary = FLAG, f"{area:.1%} of pixels look like local manipulation traces."
    else:
        r.status, r.summary = INCONCLUSIVE, "Few anomalous pixels."
    return r


DETECTOR_FILE = config.BACKEND_DIR / "vortex" / "detector_v4.json"
_detector_v3 = None  # (spec, TraceNetDetector); the name is kept from v3 for the tests that reset it


def detector_probability(W: dict, z: np.ndarray) -> float:
    """One group's probability from a standardised feature vector: gradient-boosted trees (detector v4) or a
    logistic regression (detector v3). frontend/src/lib/tracenet.ts does exactly the same."""
    if W.get("model") == "trees":
        s = W["base"]
        for t in W["trees"]:
            i = 0
            while not t["leaf"][i]:
                i = t["l"][i] if z[t["f"][i]] <= t["t"][i] else t["r"][i]
            s += t["e"][i]
        return float(1 / (1 + np.exp(-s)))
    return float(1 / (1 + np.exp(-(z @ np.array(W["coef"]) + W["intercept"]))))


def _load_detector_v3():
    """Vortex detector v4: TraceNet (weights file named in the detector file, tracenet_v3.pt) at native
    resolution, summarised by the 14 features of detectors/tracenet_features.py and turned into one
    probability by gradient-boosted trees, one model per group (camera files, shared copies), fitted on all
    calibration and test photos of Vortex eval v4. The app runs the same model in the browser
    (frontend/src/lib/tracenet.ts), so both give the same verdict on the same file."""
    global _detector_v3
    from .. import device
    if _detector_v3 is not None and _detector_v3[1].device != device.get():
        _detector_v3 = None  # the server moved to the CPU after a GPU error: rebuild there
    if _detector_v3 is None:
        import json
        from ..detectors.tracenet import WEIGHTS, TraceNetDetector
        spec = json.loads(DETECTOR_FILE.read_text())
        _detector_v3 = (spec, TraceNetDetector(WEIGHTS.with_name(spec["weights"].get("tracenet", "tracenet_v2.pt"))))
    return _detector_v3


def detector_v3_check(ctx: Context) -> CheckResult:
    from ..detectors.tracenet_features import image_features, vector
    r = CheckResult(id="ai_detector", name="AI image detector (Vortex detector v4)", category="ai_model")
    if not ctx.deep:
        r.status, r.summary = NA, "Deep models disabled on this server."
        return r
    try:
        spec, det = _load_detector_v3()
    except (OSError, ValueError, detectors.DetectorUnavailable) as e:
        r.status, r.summary = NA, f"Detector v4 not installed ({e})."
        return r
    group = "shared"
    try:
        import io
        from PIL import Image
        with Image.open(io.BytesIO(ctx.data)) as im:
            if str(im.getexif().get(271) or "").strip():
                group = "camera"
    except Exception:  # noqa: BLE001 - an unreadable EXIF block counts as no camera metadata
        pass
    W = {**spec["weights"], **spec["weights"].get("groups", {}).get(group, {})}
    q = det.predict_q(ctx.rgb)
    f = image_features(q, ctx.rgb, len(ctx.data))
    z = (vector(f) - np.array(W["mean"])) / np.array(W["scale"])
    p = detector_probability(W, z)
    r.score = p
    r.details = {"probability": round(p, 4), "thresholds": {"no_ai_below": W["t_low"], "ai_above": W["t_high"]},
                 "features": {k: round(float(v), 4) for k, v in f.items()}, "measured": spec["measured"]["verdict"],
                 "group": group, "measured_for_group": spec["measured"]["verdict"].get("by_group", {}).get(group),
                 "trained_on": (det.meta or {}).get("trained_on")}
    if ctx.fmt == "HEIF":
        r.status = INCONCLUSIVE
        r.summary = "No verdict: the detector was measured on JPEG photos, not on HEIC (HEVC-compressed) photos."
        r.details["probability_not_measured"] = r.details["probability"]
        r.details["probability"] = None
        r.details["not_measured"] = "heif"
        r.score = None
        return r
    lo, hi = W.get("bpp_range", [0, float("inf")])
    if not lo <= f["bits_per_pixel"] <= hi:
        r.status = INCONCLUSIVE
        r.summary = (f"No verdict: this file's compression ({f['bits_per_pixel']:.2f} bits per pixel) is outside the "
                     f"range the detector was measured on ({lo:.2f} to {hi:.2f}), for example a PNG or TIFF.")
        r.details["outside_calibrated_range"] = True
        r.details["probability"] = None
        return r
    if p >= W["t_high"]:
        r.status, r.summary = FLAG, f"AI editing likely ({p:.0%} probability, above the {W['t_high']:.2f} threshold)."
    elif p <= W["t_low"]:
        r.status, r.summary = PASS, f"No AI editing found ({p:.0%} probability, below the {W['t_low']:.2f} threshold)."
    else:
        r.status, r.summary = INCONCLUSIVE, f"Mixed evidence ({p:.0%} probability, between the two thresholds)."
    return r
