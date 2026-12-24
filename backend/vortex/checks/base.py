"""Common types for forensic checks."""
from __future__ import annotations

import time
import traceback
from dataclasses import dataclass, field
from typing import Callable

import numpy as np

FLAG, PASS, INCONCLUSIVE, NA, ERROR = "flag", "pass", "inconclusive", "not_applicable", "error"


@dataclass
class Context:
    """Everything a check may read. Built once per analysis."""
    data: bytes                    # the original file bytes (never modified, never executed)
    fmt: str
    rgb: np.ndarray                # full-resolution pixels (EXIF orientation not applied)
    work: np.ndarray               # pixels limited to ANALYSIS_MAX_SIDE for pixel checks
    work_scale: float
    quantization: dict | None
    info: dict
    meta: dict = field(default_factory=dict)   # filled by the metadata check, read by others
    deep: bool = True


@dataclass
class CheckResult:
    id: str
    name: str
    category: str                  # provenance | compression | pixel | ai_model | threat
    status: str = INCONCLUSIVE
    score: float | None = None     # 0 = looks original, 1 = looks AI-made or edited; None if not computed
    summary: str = ""
    details: dict = field(default_factory=dict)
    maps: dict = field(default_factory=dict)   # name -> HxW float32 in [0, 1], 1 = suspicious
    runtime_ms: int = 0
    measured: dict | None = None   # error rates from our evaluation, filled in by the pipeline

    def to_json(self) -> dict:
        return {
            "id": self.id, "name": self.name, "category": self.category, "status": self.status,
            "score": None if self.score is None else round(float(self.score), 4),
            "summary": self.summary, "details": _jsonable(self.details),
            "maps": sorted(self.maps.keys()), "runtime_ms": self.runtime_ms, "measured": self.measured,
        }


def _jsonable(x):
    if isinstance(x, dict):
        return {str(k): _jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_jsonable(v) for v in x]
    if isinstance(x, (np.floating,)):
        return round(float(x), 6)
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, np.ndarray):
        return _jsonable(x.tolist())
    if isinstance(x, bytes):
        return x[:64].hex() + ("…" if len(x) > 64 else "")
    if isinstance(x, float):
        return round(x, 6)
    return x


def run_check(fn: Callable[[Context], CheckResult], ctx: Context, cid: str, name: str, category: str) -> CheckResult:
    t = time.perf_counter()
    try:
        r = fn(ctx)
    except Exception as e:  # a failing check must never take down the analysis
        r = CheckResult(id=cid, name=name, category=category, status=ERROR,
                        summary=f"check failed: {type(e).__name__}: {e}",
                        details={"trace": traceback.format_exc(limit=3)})
    r.runtime_ms = int((time.perf_counter() - t) * 1000)
    return r


def norm01(m: np.ndarray, lo_pct=1.0, hi_pct=99.0) -> np.ndarray:
    m = np.asarray(m, dtype=np.float32)
    lo, hi = np.percentile(m, lo_pct), np.percentile(m, hi_pct)
    if hi - lo < 1e-9:
        return np.zeros_like(m, dtype=np.float32)
    return np.clip((m - lo) / (hi - lo), 0, 1).astype(np.float32)


def block_reduce(a: np.ndarray, b: int, fn=np.mean) -> np.ndarray:
    h, w = a.shape[:2]
    h2, w2 = h // b, w // b
    a = a[:h2 * b, :w2 * b]
    return fn(fn(a.reshape(h2, b, w2, b), axis=3), axis=1)


def upsample(m: np.ndarray, shape: tuple[int, int]) -> np.ndarray:
    import cv2
    return cv2.resize(m.astype(np.float32), (shape[1], shape[0]), interpolation=cv2.INTER_LINEAR)


def robust_outlier_score(values: np.ndarray) -> tuple[np.ndarray, float]:
    """Per-element robust z (median/MAD) and a global inconsistency score in [0,1]:
    the share of the image that is a strong outlier, squashed."""
    v = values.astype(np.float64)
    med = np.median(v)
    mad = np.median(np.abs(v - med)) * 1.4826 + 1e-9
    z = (v - med) / mad
    frac = float(np.mean(np.abs(z) > 3.5))
    return z, float(1 - np.exp(-frac * 12))
