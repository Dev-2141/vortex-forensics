"""GPU selection and CPU fallback. These run on any machine: the GPU cases fake CUDA."""
import pytest
import torch

from vortex import device


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    device.reset_selection()
    yield
    device.reset_selection()


def test_cpu_when_asked(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    info = device.select()
    assert info["device"] == "cpu" and info["fallback_reason"] is None
    assert device.get() == torch.device("cpu")


def test_auto_without_gpu_falls_back(monkeypatch):
    monkeypatch.delenv("VORTEX_DEVICE", raising=False)
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    info = device.select()
    assert info["requested"] == "auto"
    assert info["type"] == "cpu"
    assert info["fallback_reason"]


def test_explicit_cuda_without_gpu_falls_back(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "cuda")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: False)
    assert device.select()["type"] == "cpu"


def test_bad_value_falls_back(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "tpu")
    info = device.select()
    assert info["type"] == "cpu" and "not one of" in info["fallback_reason"]


def test_broken_gpu_falls_back(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "auto")
    monkeypatch.setattr(torch.cuda, "is_available", lambda: True)
    monkeypatch.setattr(torch.cuda, "device_count", lambda: 1)

    def boom(*a, **k):
        raise RuntimeError("CUDA error: no kernel image is available for execution on the device")
    monkeypatch.setattr(device, "_smoke_test", boom)
    info = device.select()
    assert info["type"] == "cpu"
    assert "no kernel image" in info["fallback_reason"]


def _fake_cuda(monkeypatch):
    """Pretend a GPU was chosen, without touching real CUDA."""
    device.select()  # CPU
    device._info = {**device._info, "device": "cuda:0", "type": "cuda", "name": "Fake GPU"}
    monkeypatch.setattr(torch.cuda, "empty_cache", lambda: None)


def test_gpu_error_during_check_retries_on_cpu(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    _fake_cuda(monkeypatch)
    calls, resets = [], []

    def check(ctx):
        calls.append(device.info()["type"])
        if len(calls) == 1:
            raise torch.cuda.OutOfMemoryError("CUDA out of memory. Tried to allocate 2.00 GiB")
        return "ok"

    run = device.with_cpu_fallback(check, reset=lambda: resets.append(1))
    assert run(None) == "ok"
    assert calls == ["cuda", "cpu"]
    assert resets == [1]
    info = device.info()
    assert info["type"] == "cpu" and info["gpu_name"] == "Fake GPU"
    assert "out of memory" in info["fallback_reason"]


def test_other_errors_are_not_swallowed(monkeypatch):
    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    _fake_cuda(monkeypatch)

    def check(ctx):
        raise ValueError("bad image")

    with pytest.raises(ValueError):
        device.with_cpu_fallback(check, reset=lambda: None)(None)
    assert device.info()["type"] == "cuda"


def test_health_reports_device(monkeypatch):
    from fastapi.testclient import TestClient

    from vortex.app import app

    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    with TestClient(app) as c:
        comp = c.get("/api/v1/health").json()["compute"]
    assert comp["device"] == "cpu" and comp["requested"] == "cpu"


def test_tracenet_runs_on_selected_device(monkeypatch):
    import numpy as np

    from vortex.detectors.tracenet import WEIGHTS, TraceNetDetector

    if not WEIGHTS.exists():
        pytest.skip("TraceNet weights not present")
    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    det = TraceNetDetector()
    assert next(det.net.parameters()).device == torch.device("cpu")
    m = det.predict_map(np.zeros((128, 160, 3), np.uint8))
    assert m.shape == (128, 160)


def test_detector_v3_rebuilds_after_fallback(monkeypatch):
    from vortex.checks import ai_models
    from vortex.detectors.tracenet import WEIGHTS

    if not WEIGHTS.with_name("tracenet_v3.pt").exists():
        pytest.skip("TraceNet v2 weights not present")
    monkeypatch.setenv("VORTEX_DEVICE", "cpu")
    monkeypatch.setattr(ai_models, "_detector_v3", None)
    first = ai_models._load_detector_v3()[1]
    assert first.device == torch.device("cpu")
    first.device = torch.device("meta")  # pretend it was built on another device
    second = ai_models._load_detector_v3()[1]
    assert second is not first and second.device == torch.device("cpu")
