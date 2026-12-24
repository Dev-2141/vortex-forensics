"""Steganalysis indicators.

Lossless images (PNG, BMP, TIFF, lossless WebP):
- Chi-square attack, Westfeld & Pfitzmann, "Attacks on Steganographic Systems", IH 1999.
- RS analysis, Fridrich, Goljan & Du, "Reliable detection of LSB steganography in color
  and grayscale images", ACM MM&Sec 2001: estimates the share of pixels whose LSB was replaced.
- LSB-plane content: the first bytes read from the least significant bits are checked for
  file headers and text, which simple tools (and CTF-style hiding) leave in the clear.
JPEG:
- Chi-square on DCT coefficient pairs (JSteg-style LSB replacement in coefficients).
- Calibrated F5 shrinkage estimate, Fridrich, Goljan & Hogea, "Steganalysis of JPEG images:
  breaking the F5 algorithm", IH 2002.

These are indicators. Modern adaptive embedding (e.g. HUGO, WOW, J-UNIWARD) is designed to
evade them; a clean result is not proof that nothing is hidden.
"""
from __future__ import annotations

import io

import numpy as np
from PIL import Image
from scipy import stats

from .scan import EMBEDDED, sniff


def chi_square_lsb(values: np.ndarray, steps: int = 10) -> dict:
    v = values.ravel().astype(np.int64)
    out = []
    for k in range(1, steps + 1):
        part = v[: max(256, len(v) * k // steps)]
        h = np.bincount(part, minlength=256).astype(np.float64)
        even, odd = h[0::2], h[1::2]
        exp = (even + odd) / 2
        ok = exp > 4
        if ok.sum() < 3:
            out.append(None)
            continue
        chi = float(((even[ok] - exp[ok]) ** 2 / exp[ok]).sum())
        out.append(float(1 - stats.chi2.cdf(chi, ok.sum() - 1)))
    first = next((p for p in out if p is not None), 0.0)
    est = sum(1 for p in out if p is not None and p > 0.95) / steps
    return {"p_values": [None if p is None else round(p, 4) for p in out], "p_first_10pct": round(first, 4),
            "estimated_prefix_embedded": est}


def _flip(x, mask):
    # F1: 0<->1, 2<->3 ... ; F-1: -1<->0, 1<->2 ...
    pos = mask == 1
    neg = mask == -1
    y = x.copy()
    y[..., pos] = x[..., pos] ^ 1
    y[..., neg] = ((x[..., neg] + 1) ^ 1) - 1
    return y


def _smooth(g):
    return np.abs(np.diff(g.astype(np.int64), axis=-1)).sum(axis=-1)


def rs_analysis(ch: np.ndarray) -> float | None:
    h, w = ch.shape
    w4 = w // 4 * 4
    g = ch[:, :w4].reshape(-1, 4).astype(np.int64)
    if len(g) < 1000:
        return None
    m = np.array([0, 1, 1, 0])

    def rs(groups, mask):
        f0 = _smooth(groups)
        f1 = _smooth(_flip(groups, mask))
        return float(np.mean(f1 > f0)), float(np.mean(f1 < f0))

    def counts(gr):
        rm, sm = rs(gr, m)
        rmn, smn = rs(gr, -m)
        return rm, sm, rmn, smn
    r0, s0, rn0, sn0 = counts(g)
    r1, s1, rn1, sn1 = counts(g ^ 1)
    d0, d1 = r0 - s0, r1 - s1
    dn0, dn1 = rn0 - sn0, rn1 - sn1
    a = 2 * (d1 + d0)
    b = dn0 - dn1 - d1 - 3 * d0
    c = d0 - dn0
    if abs(a) < 1e-9:
        return None
    disc = b * b - 4 * a * c
    if disc < 0:
        return None
    roots = [(-b + s * np.sqrt(disc)) / (2 * a) for s in (1, -1)]
    z = min(roots, key=abs)
    p = z / (z - 0.5)
    return float(np.clip(p, 0, 1))


def lsb_stream(rgb: np.ndarray, n_bytes: int = 4096) -> bytes:
    bits = (rgb.reshape(-1)[: n_bytes * 8] & 1).astype(np.uint8)
    bits = bits[: len(bits) // 8 * 8]
    return np.packbits(bits).tobytes()


def _stream_findings(stream: bytes) -> list[str]:
    out = []
    for sig, name, _ in EMBEDDED:
        if stream.startswith(sig) or stream[4:].startswith(sig):
            out.append(f"least-significant bits begin with a {name} header")
    kind = sniff(stream)
    if kind != "unknown":
        out.append(f"least-significant bits begin with a {kind} image header")
    head = stream[:256]
    printable = sum(32 <= c < 127 or c in (9, 10, 13) for c in head) / max(len(head), 1)
    if printable > 0.9:
        out.append("least-significant bits begin with readable text: " +
                   head[:60].decode("latin-1").encode("unicode_escape").decode()[:120])
    return out


def analyse_lossless(rgb: np.ndarray) -> dict:
    res = {"method": "lossless pixel LSB tests", "channels": {}}
    flags = []
    for i, name in enumerate("RGB"):
        ch = rgb[..., i]
        cs = chi_square_lsb(ch)
        rs = rs_analysis(ch)
        res["channels"][name] = {"chi_square": cs, "rs_embedding_rate": None if rs is None else round(rs, 4)}
        pv = [p for p in cs["p_values"] if p is not None]
        # Westfeld's signature: pairs equalised at the start of the scan, then not (partial sequential
        # embedding), or equalised throughout and confirmed by RS. Noisy photos alone can equalise pairs.
        partial = bool(pv) and pv[0] > 0.99 and min(pv) < 0.2
        full = bool(pv) and min(pv) > 0.99 and rs is not None and rs > 0.3
        cs["sequential_embedding_signature"] = partial or full
        if partial or full:
            flags.append(f"{name}: chi-square attack indicates sequential LSB embedding "
                         f"(about {cs['estimated_prefix_embedded']:.0%} of the pixels)")
    rates = [c["rs_embedding_rate"] for c in res["channels"].values() if c["rs_embedding_rate"] is not None]
    if len(rates) == 3 and float(np.median(rates)) > 0.25:
        # LSB tools spread the message over all three channels; one noisy channel alone is not enough
        flags.append(f"RS analysis estimates about {np.median(rates):.0%} of pixel LSBs were replaced in all channels")
    flags += _stream_findings(lsb_stream(rgb))
    res["indicators"] = flags
    return res


def _dct_coeffs(rgb: np.ndarray):
    from ..checks.compression import block_dct, luma
    return block_dct(luma(rgb))


def analyse_jpeg(rgb: np.ndarray, luma_q_nat: list[int] | None, quality: int | None) -> dict:
    res = {"method": "JPEG DCT-domain tests"}
    flags = []
    if not luma_q_nat:
        res["indicators"] = []
        return res
    q = np.array(luma_q_nat, np.float64).reshape(8, 8)
    coef = np.rint(_dct_coeffs(rgb) / q).astype(np.int64)
    ac = coef.reshape(-1, 64)[:, 1:].ravel()
    ac = ac[(ac != 0) & (ac != 1)]
    ac = np.clip(ac, -128, 127) + 128
    cs = chi_square_lsb(ac.astype(np.int64))
    res["coefficient_chi_square"] = cs
    if cs["p_first_10pct"] > 0.95:
        flags.append("DCT coefficient pairs are equalised (JSteg-style embedding)")
    # F5 calibration: crop 4 px, recompress with the same quality, compare low-frequency histograms
    if quality:
        crop = rgb[4:, 4:]
        buf = io.BytesIO()
        Image.fromarray(crop).save(buf, "JPEG", quality=int(quality))
        cal = np.rint(_dct_coeffs(np.array(Image.open(buf).convert("RGB"))) / q).astype(np.int64)
        betas = []
        for (u, v) in ((0, 1), (1, 0), (1, 1)):
            ho = np.bincount(np.abs(coef[:, :, u, v]).ravel(), minlength=3)[:3].astype(np.float64)
            hc = np.bincount(np.abs(cal[:, :, u, v]).ravel(), minlength=3)[:3].astype(np.float64)
            hc *= ho.sum() / max(hc.sum(), 1)
            num = hc[1] * (ho[0] - hc[0]) + (ho[1] - hc[1]) * (hc[2] - hc[1])
            den = hc[1] ** 2 + (hc[2] - hc[1]) ** 2
            if den > 0:
                betas.append(num / den)
        if betas:
            beta = float(np.clip(np.mean(betas), -1, 1))
            res["f5_shrinkage_estimate"] = round(beta, 4)
            if beta > 0.15:
                flags.append(f"calibrated histogram shows F5-style coefficient shrinkage (estimate {beta:.2f})")
    res["indicators"] = flags
    return res


def analyse(rgb: np.ndarray, fmt: str, luma_q_nat=None, quality=None) -> dict:
    if max(rgb.shape[:2]) > 4096:
        rgb = rgb[:4096, :4096]
    out = analyse_jpeg(rgb, luma_q_nat, quality) if fmt == "JPEG" else analyse_lossless(rgb)
    out["verdict"] = "indicators found" if out.get("indicators") else "no indicators"
    out["caveat"] = ("Classic tests catch simple LSB, JSteg-style and F5-style hiding. Adaptive modern embedding "
                     "can evade them, so no indicators is not proof that nothing is hidden.")
    return out
