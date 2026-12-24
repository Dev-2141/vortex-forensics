"""Unit tests for per-check calibration and the TraceNet localizer shape contract."""
import numpy as np
import pytest

from vortex.fusion import _auc, calibrate_check, calibrated_status


def test_auc_matches_definition():
    y = np.array([0, 0, 1, 1])
    assert _auc(y, [0.1, 0.2, 0.8, 0.9]) == 1.0
    assert _auc(y, [0.9, 0.8, 0.2, 0.1]) == 0.0
    assert _auc(y, [0.5, 0.5, 0.5, 0.5]) == 0.5


def test_calibrate_check_thresholds():
    rng = np.random.default_rng(0)
    real = rng.normal(0.2, 0.05, 400)
    ai = rng.normal(0.8, 0.05, 400)
    cal = calibrate_check(real, ai)
    assert cal["auc"] > 0.99 and not cal["weak"]
    assert abs(np.mean(real > cal["flag_at"]) - 0.05) < 0.02
    assert cal["pass_below"] <= cal["flag_at"]


def test_weak_check_never_flags():
    rng = np.random.default_rng(1)
    s = rng.random(200)
    cal = calibrate_check(s[:100], s[100:])
    assert cal["weak"]
    status, note = calibrated_status("flag", 0.99, cal)
    assert status == "inconclusive" and note


def test_calibrated_status_bands():
    cal = {"auc": 0.9, "flag_at": 0.7, "pass_below": 0.3, "weak": False}
    assert calibrated_status("pass", 0.8, cal)[0] == "flag"
    assert calibrated_status("flag", 0.1, cal)[0] == "pass"
    assert calibrated_status("flag", 0.5, cal)[0] == "inconclusive"
    assert calibrated_status("error", 0.9, cal)[0] == "error"
    assert calibrate_check([0.1] * 3, [0.9] * 3) is None


def test_tracenet_dense_shape():
    torch = pytest.importorskip("torch")
    from vortex.detectors.tracenet import build
    m = build().eval()
    x = torch.rand(1, 3, 128, 96) * 255
    with torch.no_grad():
        logits = m.dense(x)
        patch = m(x[:, :, :64, :64])
    assert logits.shape[1:] in {(32, 24), (33, 25)}
    assert patch.shape == (1,)

