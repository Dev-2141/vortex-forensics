"""Combine checks into one verdict and one region map.

Weights are fitted by scripts/evaluate.py on the calibration half of the labelled
set and stored as plain JSON (no pickles). Error rates in error_rates.json are
measured on the other half, which the weights never saw."""
from __future__ import annotations

import json

import cv2
import numpy as np

from . import config

# Image-level features: (check id, detail key or None for the check score)
IMAGE_FEATURES = [
    ("tracenet", "p99"), ("tracenet", "area_over_0_8"), ("tracenet", "smooth_max"),
    ("tracenet", "blob_strength"), ("tracenet", "blob_area"),
    ("properties", "bits_per_pixel_stored"), ("derived", "log_bpp"), ("derived", "p99_x_log_bpp"),
    ("properties", "sharpness_laplacian_var"),
]
# Why so few: on the labelled test set only TraceNet separates AI-inpainted from genuine
# photos (the published whole-image detectors and the classic checks score near AUC 0.5,
# see docs/evaluation.md), and with about 150 calibration images every extra weak feature
# adds noise. Bits per pixel lets the model move its threshold with the JPEG quality,
# because heavy compression (WhatsApp) weakens TraceNet's evidence.
# The whole-image detectors (NPR, SAFE) are still run and shown, but they do not decide the
# verdict: on the labelled set they gave genuine camera photos scores up to 1.0 (3 of 130 genuine
# photos scored above 0.5 on both), so letting them override would add false alarms.
# Pixel-level maps used by the region fusion
MAP_FEATURES = ["npr_tiles", "safe_tiles", "pscc", "noise", "residual", "cfa", "ela",
                "double_jpeg", "jpeg_ghost", "spectral_tiles", "tracenet"]


# Checks whose status stays rule-based: they look for evidence (labels, metadata, clones)
# that the labelled test set does not contain, so a score threshold cannot be fitted.
RULE_CHECKS = {"metadata", "watermark", "properties", "copymove"}
MIN_CHECK_AUC = 0.6
FIT_GRID = 256  # grid the pixel fusion is fitted and run on


def calibrate_check(scores_real, scores_ai, target_fpr=0.05, target_fnr=0.10) -> dict | None:
    """Per-check status thresholds from calibration scores: flag only above the score
    that at most target_fpr of genuine photos reach; pass only below the score that at
    most target_fnr of AI-edited images fall under."""
    r = np.asarray([x for x in scores_real if x is not None], float)
    a = np.asarray([x for x in scores_ai if x is not None], float)
    if len(r) < 5 or len(a) < 5:
        return None
    from_auc = _auc(np.r_[np.zeros(len(r)), np.ones(len(a))], np.r_[r, a])
    flag_at = float(np.quantile(r, 1 - target_fpr))
    pass_below = float(np.quantile(a, target_fnr))
    if pass_below > flag_at:
        pass_below = flag_at
    return {"auc": round(from_auc, 4), "flag_at": round(flag_at, 4), "pass_below": round(pass_below, 4),
            "weak": bool(from_auc < MIN_CHECK_AUC), "n_real": int(len(r)), "n_ai": int(len(a)),
            "real_max": round(float(r.max()), 4)}


def calibrated_status(native: str, score, cal: dict | None) -> tuple[str, str | None]:
    """Return (status, note). Statuses other than flag/pass/inconclusive are kept."""
    if cal is None or score is None or native not in ("flag", "pass", "inconclusive"):
        return native, None
    if cal.get("weak"):
        if native == "flag":
            return "inconclusive", (f"Shown for reference: in testing this check barely separated AI-edited from "
                                    f"genuine photos (AUC {cal['auc']:.2f}), so it is not counted as a flag.")
        return native, None
    if score > cal["flag_at"]:
        return "flag", None
    if score < cal["pass_below"]:
        return "pass", None
    return "inconclusive", "Score between the calibrated pass and flag levels."


def _auc(y, s) -> float:
    y = np.asarray(y)
    s = np.asarray(s, float)
    order = np.argsort(s, kind="mergesort")
    ranks = np.empty(len(s))
    ranks[order] = np.arange(1, len(s) + 1)
    # average ranks for ties
    for v in np.unique(s):
        idx = s == v
        ranks[idx] = ranks[idx].mean()
    npos, nneg = (y == 1).sum(), (y == 0).sum()
    if npos == 0 or nneg == 0:
        return 0.5
    return float((ranks[y == 1].sum() - npos * (npos + 1) / 2) / (npos * nneg))


def _derived(results: dict, key: str):
    def det(cid, k):
        r = results.get(cid)
        if r is None or r.status in ("error", "not_applicable"):
            return None
        return r.details.get(k)
    bpp = det("properties", "bits_per_pixel_stored")
    if bpp is None:
        return None
    lb = float(np.log(bpp + 1e-3))
    if key == "log_bpp":
        return lb
    if key == "p99_x_log_bpp":
        p99 = det("tracenet", "p99")
        return None if p99 is None else float(p99) * lb
    return None


def image_vector(results: dict) -> np.ndarray:
    v = []
    for cid, key in IMAGE_FEATURES:
        if cid == "derived":
            x = _derived(results, key)
            v.append(np.nan if x is None else float(x))
            continue
        r = results.get(cid)
        x = None
        if r is not None and r.status not in ("error", "not_applicable"):
            x = r.score if key is None else r.details.get(key)
            if x is None and key is None:
                x = r.score
        v.append(np.nan if x is None else float(x))
    return np.array(v, dtype=np.float64)


def map_stack(maps: dict, shape) -> np.ndarray:
    h, w = shape
    out = np.full((len(MAP_FEATURES), h, w), np.nan, np.float32)
    for i, name in enumerate(MAP_FEATURES):
        m = maps.get(name)
        if m is not None:
            if m.shape != (h, w):
                shrink = m.shape[0] > h or m.shape[1] > w
                m = cv2.resize(m.astype(np.float32), (w, h),
                               interpolation=cv2.INTER_AREA if shrink else cv2.INTER_LINEAR)
            out[i] = m
    return out


def pixel_features(stack: np.ndarray) -> np.ndarray:
    """Per-pixel features: each map, plus a blurred copy for local context. (F, H, W)"""
    feats = []
    for m in stack:
        m = np.nan_to_num(m, nan=0.0)
        feats.append(m)
        feats.append(cv2.GaussianBlur(m, (0, 0), 6))
    return np.stack(feats)


class Fusion:
    def __init__(self, path=config.FUSION_FILE):
        self.ok = False
        try:
            self.cfg = json.loads(path.read_text())
            self.ok = True
        except Exception:
            self.cfg = {}
        # weights fitted for another feature set (a check was added or removed) must not be used
        want_img = [f"{a}.{b or 'score'}" for a, b in IMAGE_FEATURES]
        want_pix = [f"{n}{s}" for n in MAP_FEATURES for s in ("", "_blur6")]
        if self.ok and (self.cfg.get("image", {}).get("features") != want_img
                        or self.cfg.get("pixel", {}).get("features") != want_pix):
            self.ok = False
            self.stale = True
        else:
            self.stale = False

    # ------------------------------------------------------------ image level
    def image_probability(self, results: dict) -> float | None:
        if not self.ok:
            return None
        c = self.cfg["image"]
        x = image_vector(results)
        mean = np.array(c["mean"])
        x = np.where(np.isnan(x), mean, x)
        z = (x - mean) / np.array(c["scale"])
        logit = float(np.dot(z, c["coef"]) + c["intercept"])
        return float(1 / (1 + np.exp(-logit)))

    def apply_check_calibration(self, results: dict) -> None:
        """Re-set each learned/statistical check's status from thresholds fitted on the
        calibration split, so 'flag' means the same false-alarm rate for every check."""
        cals = self.cfg.get("checks", {}) if self.ok else {}
        for cid, r in results.items():
            if cid in RULE_CHECKS:
                continue
            cal = cals.get(cid)
            new, note = calibrated_status(r.status, r.score, cal)
            if cal is not None and r.status in ("flag", "pass", "inconclusive"):
                r.details["calibration"] = {"native_status": r.status, "flag_above": cal["flag_at"],
                                            "pass_below": cal["pass_below"], "calibration_auc": cal["auc"]}
                if note:
                    r.details["calibration"]["note"] = note
                r.status = new

    def thresholds(self):
        c = self.cfg.get("image", {})
        return c.get("t_low", 0.3), c.get("t_high", 0.7)

    # ------------------------------------------------------------ pixel level
    def region_probability(self, maps: dict, shape) -> np.ndarray | None:
        if not self.ok or "pixel" not in self.cfg:
            return None
        c = self.cfg["pixel"]
        # the pixel model was fitted on maps resampled to a 256x256 grid (scripts/evaluate.py GRID),
        # and its blurred features assume that scale, so it must run on the same grid
        small = (FIT_GRID, FIT_GRID)
        f = pixel_features(map_stack(maps, small))
        z = (f - np.array(c["mean"])[:, None, None]) / np.array(c["scale"])[:, None, None]
        logit = np.tensordot(np.array(c["coef"]), z, axes=1) + c["intercept"]
        p = 1 / (1 + np.exp(-logit))
        if small != shape:
            p = cv2.resize(p.astype(np.float32), (shape[1], shape[0]), interpolation=cv2.INTER_LINEAR)
        return p.astype(np.float32)

    def region_thresholds(self):
        c = self.cfg.get("pixel", {})
        return c.get("t_original", 0.2), c.get("t_ai", 0.5)
