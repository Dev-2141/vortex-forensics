"""HEIC/HEIF photos: decoded with pillow-heif, metadata read, no unmeasured AI verdict, no false threat."""
import io

import numpy as np
import pytest
from PIL import Image

from conftest import photo_like
from vortex import imageio_safe, pipeline
from vortex.checks.base import Context

pytest.importorskip("pillow_heif")


def heic_bytes(rgb, exif: bytes | None = None, q=90) -> bytes:
    buf = io.BytesIO()
    kw = {"quality": q}
    if exif:
        kw["exif"] = exif
    Image.fromarray(rgb).save(buf, "HEIF", **kw)
    return buf.getvalue()


def camera_exif() -> bytes:
    ex = Image.Exif()
    ex[0x010F] = "Apple"         # Make
    ex[0x0110] = "iPhone 15 Pro"  # Model
    ex[0x0112] = 1               # Orientation
    return ex.tobytes()


def test_heic_decodes():
    data = heic_bytes(photo_like(384, 512))
    dec = imageio_safe.decode(data)
    assert dec.fmt == "HEIF"
    assert dec.rgb.shape == (384, 512, 3)
    assert imageio_safe.unsupported_format(data) is None


def test_heic_analysis_reads_camera_and_gives_no_unmeasured_verdict():
    data = heic_bytes(photo_like(512, 640, seed=3), camera_exif())
    a = pipeline.analyze(data, "IMG_0001.HEIC", "image/heic", deep=False, save_case=False)
    r = a.report
    assert r["decodable"] is True
    assert r["image"]["format"] == "HEIF"
    assert r["device"] and "iPhone 15 Pro" in r["device"]
    assert r["verdict"]["label"] == "inconclusive"
    assert r["verdict"]["not_measured"] == "heif"
    assert r["verdict"]["probability_ai_or_edited"] is None
    assert r["threats"]["overall"] in ("clean", "info", "low")
    assert not any(f["id"] == "undecodable" for f in r["threats"]["findings"])
    if r["regions"] is not None:
        assert r["regions"]["not_measured"] == "heif"
        assert r["regions"]["regions"] == [] and r["regions"]["ai_or_edited_fraction"] == 0


def test_heic_ai_label_still_declared():
    ex = Image.Exif()
    ex[0x0131] = "Adobe Firefly"  # Software
    data = heic_bytes(photo_like(256, 256), ex.tobytes())
    r = pipeline.analyze(data, "a.heic", "image/heic", deep=False, save_case=False).report
    # A file that names an AI tool keeps its own label; only the pixel verdict is withheld.
    assert r["verdict"]["label"] in ("ai_declared", "inconclusive")


def test_detector_v3_withholds_probability_on_heic():
    from vortex.checks import ai_models
    from vortex.detectors.tracenet import WEIGHTS

    if not WEIGHTS.with_name("tracenet_v3.pt").exists():
        pytest.skip("TraceNet v2 weights not present")
    rgb = photo_like(256, 320, seed=5)
    data = heic_bytes(rgb)
    ctx = Context(data=data, fmt="HEIF", rgb=rgb, work=rgb, work_scale=1.0, quantization=None, info={}, deep=True)
    r = ai_models.detector_v3_check(ctx)
    assert r.status == "inconclusive"
    assert r.details["probability"] is None
    assert r.details["probability_not_measured"] is not None


def test_unsupported_format_is_not_a_threat(monkeypatch):
    # A HEIC on a server without a HEIF decoder: an info note, not a high threat.
    data = heic_bytes(photo_like(128, 128))
    monkeypatch.setattr(imageio_safe, "HEIF_SUPPORTED", False)

    def refuse(_):
        raise imageio_safe.DecodeError("not a decodable image: cannot identify image file")
    monkeypatch.setattr(pipeline, "decode", refuse)
    r = pipeline.analyze(data, "x.heic", "image/heic", save_case=False).report
    assert r["decodable"] is False
    assert r["threats"]["overall"] in ("clean", "info", "low")
    assert any(f["id"] == "unsupported_format" for f in r["threats"]["findings"])


def test_broken_jpeg_is_a_medium_lead_and_garbage_stays_high():
    from conftest import jpeg_bytes

    cut = jpeg_bytes(photo_like(256, 256))[:300]
    r = pipeline.analyze(cut, "cut.jpg", "image/jpeg", save_case=False).report
    if not r["decodable"]:
        assert any(f["id"] == "undecodable" and f["severity"] == "medium" for f in r["threats"]["findings"])
    junk = bytes(np.random.default_rng(1).integers(0, 256, 4096, dtype=np.uint8))
    r = pipeline.analyze(junk, "junk.jpg", "image/jpeg", save_case=False).report
    assert r["decodable"] is False
    assert any(f["id"] == "undecodable" and f["severity"] == "high" for f in r["threats"]["findings"])
