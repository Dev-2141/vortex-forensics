"""Pixel-level camera-trace checks.

- ELA (error level analysis), Krawetz 2007: recompress and look at local error levels.
- Local noise level: blockwise noise sigma from the finest wavelet band (Donoho MAD),
  as used in noise-inconsistency forgery detection (Mahdian & Saic 2009, Lyu et al. 2014).
  AI-generated or inpainted regions rarely carry the sensor noise of the surrounding photo.
- High-pass residual energy with an SRM-style 3rd-order filter (Fridrich & Kodovsky 2012).
- CFA demosaicing traces, after Popescu & Farid 2005 and Dirik & Memon 2009: camera
  pixels on the interpolated Bayer lattice are predictable from their neighbours;
  synthesized pixels lose that periodic structure.
"""
from __future__ import annotations

import io

import cv2
import numpy as np
from PIL import Image

from .base import FLAG, INCONCLUSIVE, PASS, CheckResult, Context, block_reduce, norm01, robust_outlier_score, upsample


def _gray(rgb):
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)


# ---------------------------------------------------------------- ELA
def ela_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="ela", name="Error level analysis", category="pixel")
    rgb = ctx.work
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, "JPEG", quality=90)
    re = np.array(Image.open(buf).convert("RGB")).astype(np.float32)
    diff = np.abs(rgb.astype(np.float32) - re).max(axis=2)
    blk = block_reduce(diff, 8)
    # normalize by local texture: ELA is naturally high on edges, which causes most false alarms
    tex = block_reduce(np.abs(cv2.Laplacian(_gray(rgb), cv2.CV_32F)), 8) + 1.0
    rel = blk / np.sqrt(tex)
    z, inc = robust_outlier_score(np.log1p(rel))
    r.maps["ela"] = upsample(norm01(cv2.blur(rel.astype(np.float32), (3, 3))), rgb.shape[:2])
    r.details = {"mean_error": round(float(diff.mean()), 3), "p99_error": round(float(np.percentile(diff, 99)), 2),
                 "outlier_area": round(float(np.mean(z > 3.5)), 4), "resave_quality": 90}
    r.score = float(0.2 + 0.6 * inc)
    if inc > 0.5:
        r.status, r.summary = FLAG, f"{np.mean(z > 3.5):.1%} of the image has unusually high error levels for its texture."
    else:
        r.status, r.summary = INCONCLUSIVE, "Error levels are even across the image. ELA alone is weak evidence either way."
    return r


# ---------------------------------------------------------------- noise
def _noise_sigma_map(g: np.ndarray, b: int = 32) -> np.ndarray:
    import pywt
    _, (_, _, hh) = pywt.dwt2(g, "db8", mode="periodization")
    bb = b // 2
    h2, w2 = hh.shape[0] // bb, hh.shape[1] // bb
    a = np.abs(hh[: h2 * bb, : w2 * bb]).reshape(h2, bb, w2, bb).transpose(0, 2, 1, 3).reshape(h2, w2, -1)
    return np.median(a, axis=2) / 0.6745


SRM3 = np.array([[-1, 2, -2, 2, -1], [2, -6, 8, -6, 2], [-2, 8, -12, 8, -2], [2, -6, 8, -6, 2],
                 [-1, 2, -2, 2, -1]], dtype=np.float32) / 12.0


def noise_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="noise", name="Sensor noise consistency", category="pixel")
    g = _gray(ctx.work)
    sig = _noise_sigma_map(g, 32)
    # flat or saturated blocks have unreliable noise estimates
    mean_blk = block_reduce(g, 32)[: sig.shape[0], : sig.shape[1]]
    valid = (mean_blk > 15) & (mean_blk < 240)
    vals = sig[valid] if valid.sum() > 20 else sig.ravel()
    med = float(np.median(vals))
    mad = float(np.median(np.abs(vals - med)) * 1.4826 + 1e-6)
    z = (sig - med) / mad
    low = np.clip(-z / 6, 0, 1)    # much cleaner than the rest: synthetic or smoothed
    high = np.clip(z / 6, 0, 1)    # much noisier: pasted from another source
    m = np.maximum(low, high * 0.7) * valid
    r.maps["noise"] = upsample(cv2.blur(m.astype(np.float32), (3, 3)), ctx.work.shape[:2])
    res = cv2.filter2D(g, cv2.CV_32F, SRM3)
    e = block_reduce(np.abs(res), 16)
    r.maps["residual"] = upsample(norm01(-np.log1p(e)), ctx.work.shape[:2])  # low residual energy = suspicious
    frac_low = float(np.mean((z < -3.5) & valid))
    frac_high = float(np.mean((z > 3.5) & valid))
    r.details = {"median_noise_sigma": round(med, 3), "noise_spread": round(mad, 3),
                 "area_much_cleaner": round(frac_low, 4), "area_much_noisier": round(frac_high, 4),
                 "block_size": 32}
    inc = 1 - np.exp(-(frac_low + 0.6 * frac_high) * 10)
    r.score = float(0.2 + 0.7 * inc)
    if inc > 0.45:
        r.status = FLAG
        r.summary = (f"Noise is inconsistent: {frac_low:.1%} of the image is far cleaner and {frac_high:.1%} far "
                     "noisier than the rest of the photo.")
    else:
        r.status, r.summary = PASS, "Sensor noise level is consistent across the image."
    return r


# ---------------------------------------------------------------- CFA
def cfa_check(ctx: Context) -> CheckResult:
    r = CheckResult(id="cfa", name="Camera demosaicing (CFA) traces", category="pixel")
    gch = ctx.rgb[..., 1].astype(np.float32)
    if max(gch.shape) > 3000:
        # resampling would destroy the lattice; analyse a centred full-resolution window instead
        h, w = gch.shape
        y0, x0 = max(0, h // 2 - 1500) // 2 * 2, max(0, w // 2 - 1500) // 2 * 2
        gch = gch[y0:y0 + 3000, x0:x0 + 3000]
        r.details["window"] = [int(x0), int(y0), 3000, 3000]
    k = np.array([[0, 1, 0], [1, 0, 1], [0, 1, 0]], np.float32) / 4
    err = (gch - cv2.filter2D(gch, -1, k)) ** 2
    yy, xx = np.mgrid[: err.shape[0], : err.shape[1]]
    lat = ((yy + xx) % 2 == 0)
    B = 32
    h2, w2 = err.shape[0] // B, err.shape[1] // B
    e0 = block_reduce(np.where(lat, err, 0), B) * 2
    e1 = block_reduce(np.where(~lat, err, 0), B) * 2
    ratio = np.log((e0 + 1e-3) / (e1 + 1e-3))  # far from 0 => strong demosaicing periodicity
    strength = np.abs(ratio)
    global_strength = float(np.median(strength))
    r.details.update({"median_lattice_contrast": round(global_strength, 4), "block_size": B})
    if global_strength < 0.08:
        r.status, r.score = INCONCLUSIVE, 0.5
        r.summary = ("No demosaicing pattern measurable (removed by resizing or compression, or never there, as in "
                     "fully AI-generated images).")
        r.details["pattern_present"] = False
        return r
    sign = np.sign(np.median(ratio))
    aligned = np.clip(ratio * sign / (global_strength + 1e-6), -1, 2)
    m = np.clip(1 - aligned, 0, 1)  # 1 where the lattice pattern disappears or flips
    mfull = np.zeros(ctx.rgb.shape[:2], np.float32)
    big = cv2.resize(m.astype(np.float32), (w2 * B, h2 * B), interpolation=cv2.INTER_NEAREST)
    if "window" in r.details:
        x0, y0 = r.details["window"][:2]
        mfull[y0:y0 + big.shape[0], x0:x0 + big.shape[1]] = big
    else:
        mfull[: big.shape[0], : big.shape[1]] = big
    r.maps["cfa"] = upsample(mfull, ctx.work.shape[:2])
    frac = float(np.mean(m > 0.8))
    r.details.update({"pattern_present": True, "area_without_pattern": round(frac, 4)})
    r.score = float(0.2 + 0.7 * (1 - np.exp(-frac * 8)))
    if frac > 0.05:
        r.status = FLAG
        r.summary = f"{frac:.1%} of the image lacks the camera demosaicing pattern present in the rest."
    else:
        r.status, r.summary = PASS, "Camera demosaicing pattern is present throughout."
    return r
