#!/usr/bin/env python3
"""Export Vortex TraceNet's dense map to ONNX for the app (frontend/src/assets/tracenet.onnx).

  python -I scripts/export_onnx.py --weights vortex/weights/tracenet_v2.pt --out ../frontend/src/assets/tracenet.onnx

Input "image": float32 [1, 3, h, w], RGB in 0..255. Output "prob": float32 [1, ceil(h/4), ceil(w/4)],
the probability map the backend's predict_q returns for the same tile. BatchNorm is folded into the
convolutions by the exporter. The script checks the exported model against PyTorch on a random tile.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    import torch
    from vortex.detectors.tracenet import TraceNetDetector
    det = TraceNetDetector(Path(a.weights))
    net = det.net.eval()

    class Dense(torch.nn.Module):
        def __init__(self, n):
            super().__init__()
            self.n = n

        def forward(self, image):
            return torch.sigmoid(self.n.dense(image))

    m = Dense(net).eval()
    x = torch.rand(1, 3, 256, 320) * 255
    torch.onnx.export(m, (x,), a.out, input_names=["image"], output_names=["prob"], opset_version=17,
                      dynamic_axes={"image": {2: "h", 3: "w"}, "prob": {1: "hs", 2: "ws"}}, dynamo=False)
    import onnxruntime as ort
    s = ort.InferenceSession(a.out, providers=["CPUExecutionProvider"])
    t = (np.random.default_rng(0).random((1, 3, 300, 412)) * 255).astype(np.float32)
    got = s.run(None, {"image": t})[0]
    with torch.inference_mode():
        ref = m(torch.from_numpy(t)).numpy()
    print("shape", got.shape, "max abs diff vs PyTorch", float(np.abs(got - ref).max()), "size", Path(a.out).stat().st_size)


if __name__ == "__main__":
    main()
