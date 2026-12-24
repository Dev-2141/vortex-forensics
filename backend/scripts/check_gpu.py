"""Show which processor Vortex's neural detectors will use, and time TraceNet on it.

  python scripts/check_gpu.py            # what VORTEX_DEVICE (default auto) picks
  python scripts/check_gpu.py --compare  # also time the same work on the CPU

Uses a synthetic 2048 x 1536 image, so no photo is needed. The first run on a GPU
includes one-time CUDA start-up, so the script runs a warm-up pass before timing.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def _time_tracenet(img, runs: int) -> float:
    from vortex.detectors.tracenet import TraceNetDetector

    det = TraceNetDetector()
    det.predict_map(img)  # warm-up (model upload, CUDA kernels)
    t = time.perf_counter()
    for _ in range(runs):
        det.predict_map(img)
    return (time.perf_counter() - t) / runs


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--compare", action="store_true", help="also time the CPU for comparison")
    ap.add_argument("--runs", type=int, default=3)
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    import numpy as np

    from vortex import device

    info = device.select()
    print()
    print(f"PyTorch        {info.get('torch')}  (built for CUDA {info.get('torch_cuda') or 'none: CPU-only build'})")
    print(f"VORTEX_DEVICE  {info['requested']}")
    print(f"Using          {info['device']}  {info['name']}")
    if info.get("memory_mb"):
        print(f"GPU memory     {info['memory_mb']} MB, compute capability {info.get('compute_capability')}")
    if info.get("fallback_reason"):
        print(f"Why the CPU    {info['fallback_reason']}")

    from vortex.detectors.tracenet import WEIGHTS
    if not WEIGHTS.exists():
        print("TraceNet weights missing, so no timing was run.")
        return 0
    rng = np.random.default_rng(0)
    img = rng.integers(0, 256, (1536, 2048, 3), dtype=np.uint8)
    secs = _time_tracenet(img, args.runs)
    print(f"TraceNet       {secs:.2f} s per 2048x1536 image on {info['device']}")

    if args.compare and info["type"] == "cuda":
        device.reset_selection()
        os.environ["VORTEX_DEVICE"] = "cpu"
        logging.getLogger("uvicorn.error").setLevel(logging.WARNING)
        cpu = _time_tracenet(img, args.runs)
        print(f"TraceNet       {cpu:.2f} s per image on the CPU ({cpu / max(secs, 1e-9):.1f}x slower)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
