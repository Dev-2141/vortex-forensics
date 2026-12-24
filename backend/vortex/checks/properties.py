"""Pixel-level multimedia properties: what the image is made of, before any judgement."""
from __future__ import annotations

import cv2
import numpy as np

from .base import PASS, CheckResult, Context


def check(ctx: Context) -> CheckResult:
    r = CheckResult(id="properties", name="Image properties (pixel level)", category="info", status=PASS)
    rgb = ctx.rgb
    h, w = rgb.shape[:2]
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    hist = {c: np.bincount(rgb[..., i].ravel(), minlength=256) for i, c in enumerate("RGB")}
    hg = np.bincount(g.ravel(), minlength=256).astype(np.float64)
    pg = hg / hg.sum()
    ent = float(-(pg[pg > 0] * np.log2(pg[pg > 0])).sum())
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    sub = rgb[:: max(1, h // 512), :: max(1, w // 512)].reshape(-1, 3)
    uniq = len(np.unique(sub[:, 0].astype(np.int64) << 16 | sub[:, 1].astype(np.int64) << 8 | sub[:, 2]))
    lap = cv2.Laplacian(g, cv2.CV_64F)
    gray_like = bool(np.max(np.abs(rgb[..., 0].astype(int) - rgb[..., 1])) < 3 and
                     np.max(np.abs(rgb[..., 1].astype(int) - rgb[..., 2])) < 3)
    d = {
        "width": w, "height": h, "megapixels": round(w * h / 1e6, 2), "aspect_ratio": f"{w / np.gcd(w, h):.0f}:{h / np.gcd(w, h):.0f}",
        "format": ctx.fmt, "file_bytes": len(ctx.data), "bits_per_pixel_stored": round(len(ctx.data) * 8 / (w * h), 3),
        "mode": ctx.info.get("_mode"),
        "channel_mean": {c: round(float(rgb[..., i].mean()), 2) for i, c in enumerate("RGB")},
        "channel_std": {c: round(float(rgb[..., i].std()), 2) for i, c in enumerate("RGB")},
        "luma_entropy_bits": round(ent, 3),
        "clipped_shadows": round(float((g <= 2).mean()), 4), "clipped_highlights": round(float((g >= 253).mean()), 4),
        "dynamic_range": [int(np.percentile(g, 0.5)), int(np.percentile(g, 99.5))],
        "mean_saturation": round(float(hsv[..., 1].mean() / 255), 3),
        "sharpness_laplacian_var": round(float(lap.var()), 1),
        "distinct_colours_sampled": uniq,
        "effectively_grayscale": gray_like,
        "histogram": {c: v.tolist() for c, v in hist.items()},
        "dimensions_multiple_of_8": w % 8 == 0 and h % 8 == 0, "dimensions_multiple_of_64": w % 64 == 0 and h % 64 == 0,
    }
    notes = []
    if w % 64 == 0 and h % 64 == 0 and (w, h) in {(512, 512), (768, 768), (1024, 1024), (1024, 1536), (1536, 1024),
                                                  (1024, 1792), (1792, 1024), (832, 1216), (1216, 832), (896, 1152),
                                                  (1152, 896), (2048, 2048), (1344, 768), (768, 1344)}:
        notes.append(f"{w}x{h} is a standard output size of image generators (not proof on its own)")
    d["notes"] = notes
    r.details = d
    r.summary = f"{w}x{h} {ctx.fmt}, {d['megapixels']} MP, {d['bits_per_pixel_stored']} bits per pixel stored."
    return r
