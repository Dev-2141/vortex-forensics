"""Turn maps into PNGs the UI can overlay on the photo."""
from __future__ import annotations

import io

import cv2
import numpy as np
from PIL import Image


def _png(arr: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, "PNG", optimize=True)
    return buf.getvalue()


def heatmap_png(m: np.ndarray, max_side: int = 1024) -> bytes:
    """RGBA overlay: transparent where 0, opaque inferno colours where 1."""
    m = np.nan_to_num(np.clip(m, 0, 1)).astype(np.float32)
    h, w = m.shape
    f = min(1.0, max_side / max(h, w))
    if f < 1:
        m = cv2.resize(m, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    col = cv2.applyColorMap((m * 255).astype(np.uint8), cv2.COLORMAP_INFERNO)[..., ::-1]
    a = (np.clip(m * 1.3, 0, 1) * 220).astype(np.uint8)
    return _png(np.dstack([col, a]))


def gray_png(m: np.ndarray) -> bytes:
    return _png((np.clip(np.nan_to_num(m), 0, 1) * 255).astype(np.uint8))


def region_png(labels: np.ndarray, prob: np.ndarray, max_side: int = 1024) -> bytes:
    """labels: 2 = AI / edited, 1 = uncertain, 0 = original. Red for AI, faint green for original."""
    h, w = labels.shape
    f = min(1.0, max_side / max(h, w))
    if f < 1:
        labels = cv2.resize(labels.astype(np.uint8), (round(w * f), round(h * f)), interpolation=cv2.INTER_NEAREST)
        prob = cv2.resize(prob.astype(np.float32), (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
    out = np.zeros(labels.shape + (4,), np.uint8)
    ai = labels == 2
    out[ai] = [230, 30, 50, 0]
    out[..., 3][ai] = (110 + 120 * np.clip(prob[ai], 0, 1)).astype(np.uint8)
    orig = labels == 0
    out[orig] = [40, 200, 120, 45]
    unc = labels == 1
    out[unc] = [250, 200, 60, 60]
    # outline AI regions so they stay visible on busy photos
    edge = cv2.morphologyEx(ai.astype(np.uint8), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8)) > 0
    out[edge] = [255, 255, 255, 255]
    return _png(out)
