"""Safe decoding, hashing and resizing helpers."""
from __future__ import annotations

import hashlib
import io
import warnings
from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageOps

from .config import MAX_PIXELS

Image.MAX_IMAGE_PIXELS = MAX_PIXELS

# HEIC/HEIF (iPhone and many Android photos), decoded by libheif through pillow-heif. libheif applies
# the file's own rotation and mirroring (irot/imir) while decoding, as every viewer does.
try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    HEIF_SUPPORTED = True
    AVIF_SUPPORTED = any("av1" in str(v).lower() or "aom" in str(v).lower() or "dav1d" in str(v).lower()
                         for v in (pillow_heif.libheif_info().get("decoders") or {}).values())
except Exception:  # pragma: no cover - pillow-heif missing or broken
    HEIF_SUPPORTED = AVIF_SUPPORTED = False

_HEIF_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1"}
_AVIF_BRANDS = {b"avif", b"avis"}


def unsupported_format(data: bytes) -> str | None:
    """Name of a known image format this server cannot decode (so a failed decode is not suspicious)."""
    if len(data) >= 12 and data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in _AVIF_BRANDS and not AVIF_SUPPORTED:
            return "AVIF"
        if brand in _HEIF_BRANDS and not HEIF_SUPPORTED:
            return "HEIF/HEIC"
    return None


class DecodeError(ValueError):
    pass


@dataclass
class Decoded:
    rgb: np.ndarray                    # HxWx3 uint8, EXIF orientation NOT applied (pixel truth)
    fmt: str                           # PIL format name, e.g. JPEG, PNG
    mode: str                          # original PIL mode
    width: int
    height: int
    info: dict = field(default_factory=dict)
    quantization: dict | None = None   # JPEG quantization tables {id: [64 ints]} in natural order
    frames: int = 1
    has_alpha: bool = False
    icc: bytes | None = None
    exif_orientation: int | None = None


def hashes(data: bytes) -> dict:
    return {
        "sha256": hashlib.sha256(data).hexdigest(),
        "sha1": hashlib.sha1(data).hexdigest(),
        "md5": hashlib.md5(data).hexdigest(),
    }


def decode(data: bytes) -> Decoded:
    """Decode with Pillow under a pixel budget. Never applies EXIF rotation to the
    pixels used for forensics (rotation would resample and move the JPEG grid)."""
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        try:
            im = Image.open(io.BytesIO(data))
            im.verify()
        except Image.DecompressionBombWarning as e:
            raise DecodeError(f"image exceeds pixel budget: {e}")
        except Exception as e:
            raise DecodeError(f"not a decodable image: {e}")
        im = Image.open(io.BytesIO(data))
        fmt = im.format or "unknown"
        mode = im.mode
        frames = getattr(im, "n_frames", 1)
        q = None
        if fmt == "JPEG":
            try:
                q = {int(k): list(v) for k, v in im.quantization.items()}
            except Exception:
                q = None
        info = {k: v for k, v in im.info.items() if isinstance(v, (str, int, float, tuple, bytes))}
        icc = im.info.get("icc_profile")
        try:
            orientation = im.getexif().get(0x0112)
        except Exception:
            orientation = None
        has_alpha = mode in ("RGBA", "LA", "PA") or (mode == "P" and "transparency" in im.info)
        try:
            im.seek(0)
        except Exception:
            pass
        try:
            rgb = np.array(im.convert("RGB"))
        except Exception as e:
            raise DecodeError(f"decode failed: {e}")
    return Decoded(rgb=rgb, fmt=fmt, mode=mode, width=rgb.shape[1], height=rgb.shape[0], info=info,
                   quantization=_zigzag_to_natural(q) if q else None, frames=frames, has_alpha=has_alpha,
                   icc=icc, exif_orientation=orientation)


# Pillow returns quantization tables in zigzag order.
_ZIGZAG = np.array([
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
    28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
    54, 47, 55, 62, 63])


def _zigzag_to_natural(q: dict) -> dict:
    out = {}
    for k, v in q.items():
        nat = [0] * 64
        for i, val in enumerate(v[:64]):
            nat[_ZIGZAG[i]] = int(val)
        out[k] = nat
    return out


def oriented(rgb: np.ndarray, orientation: int | None) -> np.ndarray:
    """Apply EXIF orientation for display only."""
    if not orientation or orientation == 1:
        return rgb
    im = ImageOps.exif_transpose(_with_orientation(rgb, orientation))
    return np.array(im)


def _with_orientation(rgb, orientation):
    im = Image.fromarray(rgb)
    ex = im.getexif()
    ex[0x0112] = orientation
    buf = io.BytesIO()
    im.save(buf, "PNG", exif=ex.tobytes())
    return Image.open(buf)


def limit_side(rgb: np.ndarray, max_side: int) -> tuple[np.ndarray, float]:
    h, w = rgb.shape[:2]
    s = max(h, w)
    if s <= max_side:
        return rgb, 1.0
    f = max_side / s
    im = Image.fromarray(rgb).resize((max(1, round(w * f)), max(1, round(h * f))), Image.LANCZOS)
    return np.array(im), f


def gray(rgb: np.ndarray) -> np.ndarray:
    """ITU-R BT.601 luma as float64 (the Y channel JPEG compresses)."""
    r, g, b = rgb[..., 0].astype(np.float64), rgb[..., 1].astype(np.float64), rgb[..., 2].astype(np.float64)
    return 0.299 * r + 0.587 * g + 0.114 * b
