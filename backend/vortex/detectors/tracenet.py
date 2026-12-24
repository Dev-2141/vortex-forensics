"""Vortex TraceNet: a small residual CNN that marks AI-inpainted pixels.

Design follows the local-trace family of forensic networks (Bayar and Stamm 2016;
the SRM residual stream of Zhou et al. 2018 and ManTra-Net; the noise stream of
TruFor): the image is first reduced to fixed high-pass SRM residuals, so the
network sees sensor noise, demosaicing and resampling traces rather than scene
content. A shallow trunk (stride 4) is trained on 64x64 patches labelled from the
true inpainting masks of Vortex's own training split; at inference the same
weights slide over the whole image as local pooling windows, giving a dense map.

Weights are Vortex's own (scripts/train_tracenet.py), stored as a plain
state_dict and loaded with torch.load(weights_only=True).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np

WEIGHTS = Path(__file__).resolve().parent.parent / "weights" / "tracenet.pt"
PATCH = 64
STRIDE = 4  # trunk downsampling
WIN = PATCH // STRIDE


def srm_kernels() -> np.ndarray:
    k1 = np.array([[0, 0, 0, 0, 0], [0, -1, 2, -1, 0], [0, 2, -4, 2, 0], [0, -1, 2, -1, 0], [0, 0, 0, 0, 0]], np.float32) / 4
    k2 = np.array([[-1, 2, -2, 2, -1], [2, -6, 8, -6, 2], [-2, 8, -12, 8, -2], [2, -6, 8, -6, 2], [-1, 2, -2, 2, -1]],
                  np.float32) / 12
    k3 = np.array([[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 1, -2, 1, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], np.float32) / 2
    return np.stack([k1, k2, k3])


def build(version: int = 2):
    import torch
    from torch import nn

    class TraceNet(nn.Module):
        def __init__(self):
            super().__init__()
            k = torch.from_numpy(srm_kernels())  # 3,5,5
            w = torch.zeros(9, 1, 5, 5)
            for c in range(3):
                for j in range(3):
                    w[c * 3 + j, 0] = k[j]
            self.register_buffer("srm", w)

            def block(i, o, s=1):
                return nn.Sequential(nn.Conv2d(i, o, 3, s, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
            if version == 1:
                self.trunk = nn.Sequential(block(9, 16), block(16, 16), block(16, 32, 2), block(32, 32),
                                           block(32, 32, 2), block(32, 32))
                width = 32
            else:
                # v2: about 5 times the parameters of v1, but only one layer at full resolution, so
                # it costs about twice v1 per pixel; the receptive field grows from 23 to 43 px.
                self.trunk = nn.Sequential(block(9, 24), block(24, 48, 2), block(48, 48), block(48, 64, 2),
                                           block(64, 64), block(64, 64), block(64, 64))
                width = 64
            self.head = nn.Linear(2 * width, 1)

        def residual(self, x):  # x: N,3,H,W in 0..255
            import torch.nn.functional as F
            r = F.conv2d(x, self.srm, padding=2, groups=3)
            return torch.clamp(r, -3, 3)

        def features(self, x):
            return self.trunk(self.residual(x))

        def forward(self, x):  # patch classifier, N,3,64,64 -> logits N
            f = self.features(x)
            mu = f.mean(dim=(2, 3))
            sd = f.std(dim=(2, 3))
            return self.head(torch.cat([mu, sd], 1)).squeeze(1)

        def dense(self, x):  # whole image -> logit map at 1/4 resolution
            import torch.nn.functional as F
            f = self.features(x)
            mu = F.avg_pool2d(f, WIN, 1, WIN // 2, count_include_pad=False)
            sq = F.avg_pool2d(f * f, WIN, 1, WIN // 2, count_include_pad=False)
            n = WIN * WIN
            sd = torch.sqrt(torch.clamp((sq - mu * mu) * n / (n - 1), min=0))
            z = torch.cat([mu, sd], 1).permute(0, 2, 3, 1)
            return self.head(z).squeeze(-1)

    return TraceNet()


class TraceNetDetector:
    def __init__(self, path: Path = WEIGHTS):
        import torch
        if not path.exists():
            from . import DetectorUnavailable
            raise DetectorUnavailable("TraceNet weights not trained yet (run scripts/train_tracenet.py)")
        sd = torch.load(path, map_location="cpu", weights_only=True)
        self.meta = sd.pop("_meta", None) if isinstance(sd, dict) else None
        self.net = build(int((self.meta or {}).get("version", 1)))
        self.net.load_state_dict(sd)
        from .. import device
        self.device = device.get()
        self.net.to(self.device)
        self.net.eval()

    def _dense(self, tile: np.ndarray) -> np.ndarray:
        import torch
        x = torch.from_numpy(np.ascontiguousarray(tile)).permute(2, 0, 1)[None].float().to(self.device)
        with torch.inference_mode():
            return self.net.dense(x)[0].cpu().numpy()

    def predict_q(self, img: np.ndarray, tile: int = 1024, margin: int = 64) -> np.ndarray:
        """Probability map at the network's 1/4 resolution, tiled exactly like predict_map
        (the app's browser copy of TraceNet uses the same tiles, so the numbers match)."""
        h, w = img.shape[:2]
        hs, ws = (h + STRIDE - 1) // STRIDE, (w + STRIDE - 1) // STRIDE
        out = np.zeros((hs, ws), np.float32)
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                ya, xa = max(0, y0 - margin), max(0, x0 - margin)
                yb, xb = min(h, y0 + tile + margin), min(w, x0 + tile + margin)
                lg = self._dense(img[ya:yb, xa:xb])
                oy, ox = (y0 - ya) // STRIDE, (x0 - xa) // STRIDE
                ty, tx = (min(y0 + tile, h) - y0 + STRIDE - 1) // STRIDE, (min(x0 + tile, w) - x0 + STRIDE - 1) // STRIDE
                blk = lg[oy:oy + ty, ox:ox + tx]
                out[y0 // STRIDE:y0 // STRIDE + blk.shape[0], x0 // STRIDE:x0 // STRIDE + blk.shape[1]] = blk
        return 1 / (1 + np.exp(-out))

    def predict_map(self, img: np.ndarray, tile: int = 1024, margin: int = 64) -> np.ndarray:
        """img: HxWx3 uint8 RGB at native resolution. Returns a probability map at the
        input resolution. Large images run in overlapping tiles (aligned to the 8x8
        JPEG grid) to bound memory."""
        import cv2
        h, w = img.shape[:2]
        hs, ws = (h + STRIDE - 1) // STRIDE, (w + STRIDE - 1) // STRIDE
        out = np.zeros((hs, ws), np.float32)
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                ya, xa = max(0, y0 - margin), max(0, x0 - margin)
                yb, xb = min(h, y0 + tile + margin), min(w, x0 + tile + margin)
                lg = self._dense(img[ya:yb, xa:xb])
                oy, ox = (y0 - ya) // STRIDE, (x0 - xa) // STRIDE
                ty, tx = (min(y0 + tile, h) - y0 + STRIDE - 1) // STRIDE, (min(x0 + tile, w) - x0 + STRIDE - 1) // STRIDE
                blk = lg[oy:oy + ty, ox:ox + tx]
                out[y0 // STRIDE:y0 // STRIDE + blk.shape[0], x0 // STRIDE:x0 // STRIDE + blk.shape[1]] = blk
        p = 1 / (1 + np.exp(-out))
        return cv2.resize(p, (w, h), interpolation=cv2.INTER_LINEAR)
