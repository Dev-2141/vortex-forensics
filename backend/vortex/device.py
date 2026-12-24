"""Which processor the neural detectors run on: an NVIDIA GPU (CUDA) or the CPU.

VORTEX_DEVICE picks it:

  auto     (default) use the first NVIDIA GPU if PyTorch can drive it, else the CPU
  cuda     same as auto, but a missing GPU is logged as a warning
  cuda:N   a specific GPU
  cpu      always the CPU

The choice is made once, the first time a model needs it, and checked with a
tiny convolution on the card, so a broken driver or a CPU-only PyTorch build
falls back to the CPU instead of failing every analysis. If the GPU later runs
out of memory or reports a CUDA error during a check, the server switches to
the CPU for the rest of its run and repeats that check there.

Numbers stay comparable with the CPU: TF32 is turned off and every model runs in
full float32, the precision the error rates in docs/evaluation.md were measured
at. Tiny floating-point differences between processors remain possible.
"""
from __future__ import annotations

import logging
import os
import threading
from typing import Callable

log = logging.getLogger("uvicorn.error")

_lock = threading.Lock()
_info: dict | None = None
_device = None  # torch.device, set by select()


def requested() -> str:
    return (os.environ.get("VORTEX_DEVICE", "auto").strip().lower() or "auto")


def _smoke_test(torch, dev) -> None:
    x = torch.randn(1, 3, 32, 32, device=dev)
    w = torch.randn(4, 3, 3, 3, device=dev)
    y = torch.nn.functional.conv2d(x, w, padding=1)
    float(y.sum().cpu())
    torch.cuda.synchronize(dev)


def _cuda_reason(torch) -> str:
    if getattr(torch.version, "cuda", None) is None:
        return ("PyTorch was installed without CUDA (CPU-only build); install the CUDA build to use the GPU, "
                "see docs/run-on-windows.md")
    return "PyTorch has CUDA support but found no usable NVIDIA GPU (check the NVIDIA driver with nvidia-smi)"


def select() -> dict:
    """Choose the device once and return a description of it (also served by /api/v1/health)."""
    global _info, _device
    with _lock:
        if _info is not None:
            return _info
        req = requested()
        info: dict = {"requested": req, "device": "cpu", "type": "cpu", "name": "CPU", "fallback_reason": None}
        try:
            import torch
        except Exception as e:  # pragma: no cover - torch is a hard requirement
            info["fallback_reason"] = f"PyTorch could not be imported: {e}"
            _info = info
            return info
        info["torch"] = torch.__version__
        info["torch_cuda"] = getattr(torch.version, "cuda", None)
        dev = torch.device("cpu")
        if req != "cpu":
            if req not in ("auto", "cuda") and not req.startswith("cuda:"):
                info["fallback_reason"] = f"VORTEX_DEVICE={req!r} is not one of auto, cuda, cuda:N, cpu"
            elif not torch.cuda.is_available():
                info["fallback_reason"] = _cuda_reason(torch)
            else:
                try:
                    cand = torch.device("cuda" if req == "auto" else req)
                    if cand.index is None:
                        cand = torch.device("cuda", 0)
                    if cand.index >= torch.cuda.device_count():
                        raise RuntimeError(f"{cand} requested but only {torch.cuda.device_count()} GPU(s) found")
                    # Keep full float32 precision, as used when the error rates were measured.
                    torch.backends.cuda.matmul.allow_tf32 = False
                    torch.backends.cudnn.allow_tf32 = False
                    _smoke_test(torch, cand)
                    props = torch.cuda.get_device_properties(cand)
                    dev = cand
                    info.update({"device": str(cand), "type": "cuda", "name": torch.cuda.get_device_name(cand),
                                 "memory_mb": int(props.total_memory // (1024 * 1024)),
                                 "compute_capability": f"{props.major}.{props.minor}"})
                except Exception as e:
                    info["fallback_reason"] = f"GPU test failed, using the CPU: {type(e).__name__}: {e}"
        _device = dev
        _info = info
        _log(info)
        return info


def _log(info: dict) -> None:
    if info["type"] == "cuda":
        log.info("Vortex: neural detectors run on %s (%s, %s MB, CUDA %s, PyTorch %s)", info["device"],
                 info["name"], info.get("memory_mb"), info.get("torch_cuda"), info.get("torch"))
    else:
        msg = "Vortex: neural detectors run on the CPU"
        if info.get("fallback_reason"):
            msg += f" ({info['fallback_reason']})"
        if info["requested"].startswith("cuda"):
            log.warning(msg)
        else:
            log.info(msg)


def get():
    """The torch.device models and inputs should live on."""
    if _device is None:
        select()
    return _device


def info() -> dict:
    return dict(select())


def is_cuda() -> bool:
    return select()["type"] == "cuda"


def fallback_to_cpu(reason: str) -> None:
    """Switch to the CPU for the rest of this server's run (after a GPU failure)."""
    global _device, _info
    import torch
    with _lock:
        if _info is None or _info["type"] != "cuda":
            return
        try:
            torch.cuda.empty_cache()
        except Exception:
            pass
        _info = {**_info, "device": "cpu", "type": "cpu", "name": "CPU", "gpu_name": _info["name"],
                 "fallback_reason": f"switched to the CPU after a GPU error: {reason}"}
        _device = torch.device("cpu")
    log.warning("Vortex: %s", _info["fallback_reason"])


def is_gpu_error(e: BaseException) -> bool:
    try:
        import torch
        if isinstance(e, torch.cuda.OutOfMemoryError):
            return True
    except Exception:
        pass
    text = f"{type(e).__name__}: {e}"
    return any(k in text.lower() for k in ("cuda", "cudnn", "cublas", "out of memory"))


def with_cpu_fallback(fn: Callable, reset: Callable[[], None]) -> Callable:
    """Wrap a check so a GPU failure moves the server to the CPU and the check runs again there."""
    def run(ctx):
        try:
            return fn(ctx)
        except Exception as e:
            if not (is_cuda() and is_gpu_error(e)):
                raise
            fallback_to_cpu(f"{type(e).__name__}: {str(e)[:200]}")
            reset()
            return fn(ctx)
    run.__name__ = getattr(fn, "__name__", "check")
    return run


def reset_selection() -> None:
    """Forget the choice, so the next use picks again (tests and scripts/check_gpu.py)."""
    global _info, _device
    with _lock:
        _info = None
        _device = None
