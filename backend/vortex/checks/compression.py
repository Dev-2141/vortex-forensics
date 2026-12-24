"""JPEG compression forensics.

- Structure: markers, encoder type, chroma subsampling, quantization tables and an
  estimated quality (camera firmware usually writes custom tables; editors and
  apps usually write standard IJG tables).
- Aligned double JPEG localization after Lin et al., "Fast, automatic and fine-grained
  tampered JPEG image detection via DCT coefficient analysis", Pattern Recognition 2009:
  regions pasted or regenerated after the first compression lose the periodic
  double-quantization pattern of their DCT histograms.
- JPEG ghosts after Farid, "Exposing digital forgeries from JPEG ghosts", IEEE TIFS 2009.
"""
from __future__ import annotations

import io

import cv2
import numpy as np
from PIL import Image

from .. import jpegparse
from .base import FLAG, INCONCLUSIVE, NA, PASS, CheckResult, Context, block_reduce, norm01, upsample

_C = np.array([[np.sqrt((1 if u == 0 else 2) / 8) * np.cos((2 * x + 1) * u * np.pi / 16) for x in range(8)]
               for u in range(8)])
ZZ = jpegparse.ZIGZAG


def block_dct(y: np.ndarray) -> np.ndarray:
    """Orthonormal 8x8 DCT-II per block (identical to the JPEG FDCT). Returns (by, bx, 8, 8)."""
    h, w = (y.shape[0] // 8) * 8, (y.shape[1] // 8) * 8
    b = (y[:h, :w] - 128.0).reshape(h // 8, 8, w // 8, 8).transpose(0, 2, 1, 3)
    return np.einsum("ux,abxy,vy->abuv", _C, b, _C, optimize=True)


def luma(rgb: np.ndarray) -> np.ndarray:
    r, g, b = (rgb[..., i].astype(np.float64) for i in range(3))
    return 0.299 * r + 0.587 * g + 0.114 * b


def double_jpeg_map(rgb: np.ndarray, q_nat: list[int], n_freq: int = 20):
    coef = block_dct(luma(rgb))
    q = np.array(q_nat, dtype=np.float64).reshape(8, 8)
    k_all = np.rint(coef / q).astype(np.int32)
    by, bx = k_all.shape[:2]
    llr = np.zeros((by, bx))
    used = []
    K = 60
    for zi in range(1, n_freq + 1):
        u, v = divmod(ZZ[zi], 8)
        k = k_all[:, :, u, v]
        kc = np.clip(k, -K, K)
        h = np.bincount((kc + K).ravel(), minlength=2 * K + 1).astype(np.float64)
        nz = h.copy()
        nz[K] = 0.5 * (nz[K - 1] + nz[K + 1])  # the zero bin carries no periodic information
        if nz.sum() < 200:
            continue
        spec = np.abs(np.fft.rfft(nz - nz.mean(), n=1024))
        freqs = np.fft.rfftfreq(1024)
        band = (freqs > 1 / 20) & (freqs <= 0.5)
        peak = int(np.argmax(np.where(band, spec, 0)))
        strength = spec[peak] / (np.median(spec[band]) + 1e-9)
        if strength < 6:
            continue
        period = int(round(1 / freqs[peak]))
        if period < 2:
            continue
        # likelihood ratio  P(value | doubly compressed) / P(value | singly compressed)
        win = np.convolve(h, np.ones(period), mode="same") + 1e-9
        lr = np.clip(period * h / win, 0.05, 20)
        lr[K] = 1.0
        llr += np.log(lr[kc + K]) * (k != 0)
        used.append({"freq": zi, "period": period, "strength": round(float(strength), 1)})
    if len(used) < 3:
        return None, used
    sm = cv2.blur(llr.astype(np.float32), (3, 3))
    p_single = 1 / (1 + np.exp(np.clip(sm, -30, 30)))   # high = lost the double-compression pattern
    return p_single.astype(np.float32), used


def jpeg_ghost(rgb: np.ndarray, qualities=range(50, 100, 5), win: int = 16):
    y = luma(rgb)
    diffs = []
    for q in qualities:
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, "JPEG", quality=q)
        yq = luma(np.array(Image.open(buf).convert("RGB")))
        d = block_reduce((y - yq) ** 2, win)
        diffs.append((d - d.min()) / (d.max() - d.min() + 1e-9))
    stack = np.stack(diffs)
    argmin = np.argmin(stack, axis=0)
    mode = np.bincount(argmin.ravel()).argmax()
    dev = np.abs(argmin - mode).astype(np.float32) / max(1, len(diffs) - 1)
    curve = stack.reshape(len(diffs), -1).mean(axis=1)
    return dev, list(qualities)[int(mode)], [round(float(c), 4) for c in curve]


def check(ctx: Context) -> CheckResult:
    r = CheckResult(id="compression", name="JPEG compression history", category="compression")
    if ctx.fmt != "JPEG":
        r.status, r.summary = NA, f"Not a JPEG ({ctx.fmt}); JPEG history checks do not apply."
        lossless = ctx.fmt in ("PNG", "TIFF", "BMP")
        r.details = {"format": ctx.fmt, "lossless_container": lossless}
        return r
    st = jpegparse.parse(ctx.data)
    d = {"encoding": st.sof["type"] if st.sof else None, "scans": st.scans, "restart_interval": st.restart_interval,
         "app_segments": st.app_idents[:30], "comments": st.comments[:5], "huffman_tables": st.dht_count,
         "structure_problems": st.problems[:10]}
    if st.sof:
        comps = st.sof["components"]
        if len(comps) == 3:
            y, cb = comps[0], comps[1]
            d["chroma_subsampling"] = {(2, 2): "4:2:0", (2, 1): "4:2:2", (1, 1): "4:4:4", (1, 2): "4:4:0",
                                       (4, 1): "4:1:1"}.get((y["h"] // max(cb["h"], 1), y["v"] // max(cb["v"], 1)),
                                                             f"{y['h']}x{y['v']}/{cb['h']}x{cb['v']}")
        else:
            d["chroma_subsampling"] = "grayscale" if len(comps) == 1 else f"{len(comps)} components"
    luma_nat = None
    if 0 in st.dqt:
        luma_nat = jpegparse.zigzag_to_natural(st.dqt[0]["values"])
        d["quantization"] = jpegparse.estimate_quality(luma_nat)
        d["quantization"]["luma_table"] = luma_nat
        if 1 in st.dqt:
            d["quantization"]["chroma_table"] = jpegparse.zigzag_to_natural(st.dqt[1]["values"])
    d["tables"] = len(st.dqt)

    findings, score = [], 0.3
    full = ctx.rgb
    if luma_nat and max(full.shape[:2]) <= 6000:
        pmap, used = double_jpeg_map(full, luma_nat)
        d["double_jpeg"] = {"detected": pmap is not None, "frequencies_with_periodic_histograms": len(used),
                            "detail": used[:12]}
        if pmap is not None:
            m = upsample(pmap, ctx.work.shape[:2])
            r.maps["double_jpeg"] = m
            blk = cv2.blur(pmap, (5, 5))
            top = float(np.percentile(blk, 97))
            med = float(np.median(blk))
            frac = float(np.mean(blk > 0.7))
            d["double_jpeg"].update({"area_without_double_compression": round(frac, 4), "contrast": round(top - med, 3)})
            if top - med > 0.35 and 0.005 < frac < 0.6:
                findings.append(f"{frac:.1%} of the image lost the double-compression pattern the rest has "
                                "(typical of regions pasted in or regenerated after the first save)")
                score = max(score, min(0.95, 0.55 + (top - med) * 0.5))
            else:
                score = min(score, 0.25)
    dev, mode_q, curve = jpeg_ghost(ctx.work)
    d["jpeg_ghost"] = {"dominant_previous_quality": mode_q, "difference_curve": curve,
                       "inconsistent_area": round(float(np.mean(dev > 0.3)), 4)}
    r.maps["jpeg_ghost"] = upsample(dev, ctx.work.shape[:2])
    if d["jpeg_ghost"]["inconsistent_area"] > 0.08:
        findings.append(f"JPEG ghost: {d['jpeg_ghost']['inconsistent_area']:.0%} of the image was last compressed at a "
                        "different quality than the rest")
        score = max(score, 0.6)
    q = d.get("quantization", {})
    if q.get("standard_ijg_table"):
        d["encoder_hint"] = "standard IJG/libjpeg table: re-saved by software, an app or a social network"
    elif q:
        d["encoder_hint"] = "custom table: typical of camera or phone firmware"
    r.details = d
    r.score = float(score)
    if findings:
        r.status, r.summary = FLAG, findings[0]
    elif "double_jpeg" in d and d["double_jpeg"]["detected"]:
        r.status, r.summary = PASS, "The double-compression pattern is consistent across the whole image."
    else:
        r.status = INCONCLUSIVE
        r.summary = (f"Last saved at about quality {q.get('estimated_quality')}; no measurable earlier compression to "
                     "compare regions against.")
    return r
