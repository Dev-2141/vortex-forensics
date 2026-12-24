"""Image-level features from a native-resolution Vortex TraceNet map (detector v2).

Everything here is written with plain numpy so the app can compute exactly the same
numbers in the browser (frontend/src/lib/tracenet.ts mirrors this file line by line):
no OpenCV resizing, the map is used at the network's own 1/4 resolution.

Why v2: the v1 fusion looked at the map on a 256x256 grid, where a typical object
removal (1-5% of a phone photo) shrinks to a few cells and disappears, and v1 ran the
network on photos downscaled to 2048 px, which erases the camera traces the network
reads. v2 runs at native resolution and adds features for small, compact regions.
"""
from __future__ import annotations

import numpy as np

FEATURES = [
    "p99", "p999", "area_over_0_8", "mean",
    "smooth_max_s2", "smooth_max_s6",
    "blob_strength", "blob_area", "blob_mean", "n_blobs",
    "bits_per_pixel", "log_bpp", "p99_x_log_bpp", "sharpness",
]


def percentile(a: np.ndarray, q: float) -> float:
    """numpy's default (linear) percentile, written out so the browser can match it."""
    s = np.sort(a.ravel())
    pos = (len(s) - 1) * q / 100.0
    lo = int(np.floor(pos))
    hi = min(lo + 1, len(s) - 1)
    return float(s[lo] + (s[hi] - s[lo]) * (pos - lo))


def gauss_kernel(sigma: float) -> np.ndarray:
    r = int(np.ceil(3 * sigma))
    x = np.arange(-r, r + 1, dtype=np.float64)
    k = np.exp(-(x * x) / (2 * sigma * sigma))
    return k / k.sum()


def blur(a: np.ndarray, sigma: float) -> np.ndarray:
    """Separable Gaussian with mirrored edges (numpy 'reflect' padding)."""
    k = gauss_kernel(sigma)
    r = len(k) // 2
    out = a.astype(np.float64)
    for axis in (0, 1):
        n = out.shape[axis]
        rr = min(r, n - 1)
        pad = [(0, 0), (0, 0)]
        pad[axis] = (rr, rr)
        p = np.pad(out, pad, mode="reflect") if rr > 0 else out
        acc = np.zeros_like(out)
        for i, w in enumerate(k):
            off = i - r
            if abs(off) > rr:
                # kernel wider than the image: clamp to the edge sample
                idx = np.clip(np.arange(n) + off, 0, n - 1)
                acc += w * np.take(out, idx, axis=axis)
                continue
            sl = [slice(None), slice(None)]
            sl[axis] = slice(rr + off, rr + off + n)
            acc += w * p[tuple(sl)]
        out = acc
    return out


def components(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """8-connected labelling (two-pass union-find), labels in scan order."""
    h, w = mask.shape
    lab = np.zeros((h, w), np.int32)
    parent = [0]

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    nxt = 1
    for y in range(h):
        row = mask[y]
        for x in range(w):
            if not row[x]:
                continue
            ns = []
            for dy, dx in ((-1, -1), (-1, 0), (-1, 1), (0, -1)):
                yy, xx = y + dy, x + dx
                if 0 <= yy and 0 <= xx < w and lab[yy, xx]:
                    ns.append(lab[yy, xx])
            if not ns:
                parent.append(nxt)
                lab[y, x] = nxt
                nxt += 1
            else:
                m = min(find(v) for v in ns)
                lab[y, x] = m
                for v in ns:
                    rv = find(v)
                    if rv != m:
                        parent[max(rv, m)] = min(rv, m)
    roots = {}
    for y in range(h):
        for x in range(w):
            if lab[y, x]:
                r = find(lab[y, x])
                if r not in roots:
                    roots[r] = len(roots) + 1
                lab[y, x] = roots[r]
    return lab, len(roots)


def map_features(q: np.ndarray) -> dict:
    """q: TraceNet probability map at 1/4 resolution (float)."""
    q = q.astype(np.float64)
    s2 = blur(q, 2.0)
    s6 = blur(q, 6.0)
    try:  # same components, much faster
        from scipy import ndimage
        lab, n = ndimage.label(s2 > 0.6, structure=np.ones((3, 3), int))
    except ImportError:
        lab, n = components(s2 > 0.6)
    best = (0.0, 0.0, 0.0)
    count = 0
    if n:
        flat = lab.ravel()
        area = np.bincount(flat, minlength=n + 1)[1:] / q.size
        means = np.bincount(flat, weights=q.ravel(), minlength=n + 1)[1:] / np.maximum(1, np.bincount(flat, minlength=n + 1)[1:])
        strength = means * np.sqrt(area)
        k = int(np.argmax(strength))
        best = (float(strength[k]), float(area[k]), float(means[k]))
        count = int((area >= 0.0005).sum())
    return {
        "p99": percentile(q, 99), "p999": percentile(q, 99.9), "area_over_0_8": float((q > 0.8).mean()),
        "mean": float(q.mean()), "smooth_max_s2": float(s2.max()), "smooth_max_s6": float(s6.max()),
        "blob_strength": best[0], "blob_area": best[1], "blob_mean": best[2], "n_blobs": float(count),
    }


def sharpness(rgb: np.ndarray) -> float:
    """Variance of the 4-neighbour Laplacian of the BT.601 luma (OpenCV's integer
    RGB-to-gray rounding, mirrored edges without repeating the edge pixel)."""
    r, g, b = (rgb[..., i].astype(np.int64) for i in range(3))
    y = ((r * 4899 + g * 9617 + b * 1868 + 8192) >> 14).astype(np.float64)
    p = np.pad(y, 1, mode="reflect")
    lap = p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:] - 4 * y
    return float(lap.var())


def image_features(q: np.ndarray, rgb: np.ndarray, file_bytes: int) -> dict:
    f = map_features(q)
    h, w = rgb.shape[:2]
    bpp = file_bytes * 8 / (w * h)
    lb = float(np.log(bpp + 1e-3))
    f.update({"bits_per_pixel": bpp, "log_bpp": lb, "p99_x_log_bpp": f["p99"] * lb, "sharpness": sharpness(rgb)})
    return f


def vector(f: dict) -> np.ndarray:
    return np.array([f[k] for k in FEATURES], np.float64)
