import io
import os
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("VORTEX_CASES_DIR", str(Path(__file__).resolve().parent / ".cases"))


def photo_like(h=512, w=512, seed=0):
    """Smooth gradients plus texture and sensor-like noise, so pixel checks have something to measure."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[:h, :w]
    base = np.stack([128 + 60 * np.sin(xx / 37 + c) * np.cos(yy / 53 - c) for c in range(3)], -1)
    tex = rng.normal(0, 6, (h // 8, w // 8, 3)).repeat(8, 0).repeat(8, 1)
    img = base + tex + rng.normal(0, 2.5, (h, w, 3))
    return np.clip(img, 0, 255).astype(np.uint8)


def jpeg_bytes(rgb, q=90, **kw):
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, "JPEG", quality=q, **kw)
    return buf.getvalue()


def png_bytes(rgb, pnginfo=None):
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, "PNG", pnginfo=pnginfo)
    return buf.getvalue()


@pytest.fixture
def rgb():
    return photo_like()
