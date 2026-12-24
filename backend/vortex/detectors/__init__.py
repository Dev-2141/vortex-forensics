"""Pretrained neural detectors.

Each detector wraps the authors' own model code and weights, fetched into
backend/third_party by scripts/fetch_models.py. Weights are always loaded
with torch.load(weights_only=True), which refuses pickled code.

Models run on the processor vortex.device picks (an NVIDIA GPU when PyTorch can
use one, else the CPU). Weights load onto the CPU first and are then moved.

Two kinds of detector:
  * Image-level AI-generation detectors (NPR, FreqNet, SAFE): probability that
    the content was produced by a generative model. Also run tile by tile to
    give a coarse map of where generated content sits.
  * Manipulation localizers (PSCC-Net, ManTra-Net): a per-pixel map of
    likely edited regions.
"""
from __future__ import annotations

import contextlib
import importlib
import os
import sys
import threading
import types
from pathlib import Path

import numpy as np

from .. import device as _device
from ..config import MODELS, THIRD_PARTY_DIR, TORCH_THREADS

_lock = threading.Lock()
_cache: dict[str, object] = {}


class DetectorUnavailable(RuntimeError):
    pass


def _torch():
    import torch

    torch.set_num_threads(TORCH_THREADS)
    return torch


def _dev():
    return _device.get()


def repo_dir(name: str) -> Path:
    d = THIRD_PARTY_DIR / MODELS[name]["dir"]
    if not d.exists():
        raise DetectorUnavailable(f"{name} not fetched; run scripts/fetch_models.py")
    return d


@contextlib.contextmanager
def _isolated_import(root: Path, purge: tuple[str, ...], stubs: dict[str, types.ModuleType] | None = None,
                     cwd: Path | None = None):
    """Import upstream code that uses top-level package names such as
    `models` or `networks` without letting repositories clash."""
    saved_path = list(sys.path)
    saved_mods = {k: sys.modules[k] for k in list(sys.modules) if k.split(".")[0] in purge}
    for k in saved_mods:
        del sys.modules[k]
    added_stubs = []
    for k, m in (stubs or {}).items():
        if k not in sys.modules:
            sys.modules[k] = m
            added_stubs.append(k)
    old_cwd = os.getcwd()
    sys.path.insert(0, str(root))
    try:
        if cwd:
            os.chdir(cwd)
        yield
    finally:
        os.chdir(old_cwd)
        sys.path[:] = saved_path
        for k in [k for k in list(sys.modules) if k.split(".")[0] in purge]:
            del sys.modules[k]
        sys.modules.update(saved_mods)
        for k in added_stubs:
            sys.modules.pop(k, None)


def _load(path: Path):
    torch = _torch()
    return torch.load(str(path), map_location="cpu", weights_only=True)


def _to_tensor(img: np.ndarray, normalize: bool):
    torch = _torch()
    x = torch.from_numpy(np.ascontiguousarray(img)).float().permute(2, 0, 1)[None] / 255.0
    if normalize:
        mean = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
        std = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
        x = (x - mean) / std
    return x


def _even(img: np.ndarray) -> np.ndarray:
    h, w = img.shape[:2]
    return img[: h - h % 2, : w - w % 2]


# ---------------------------------------------------------------- image level


class ImageDetector:
    name = ""
    normalize = True

    def __init__(self):
        self.device = _dev()
        self.model = self._build().to(self.device)
        self.model.eval()

    def _build(self):  # pragma: no cover - overridden
        raise NotImplementedError

    def _prob(self, x) -> np.ndarray:
        torch = _torch()
        with torch.no_grad():
            out = self.model(x.to(self.device))
            if out.shape[-1] == 2:
                p = torch.softmax(out, dim=-1)[:, 1]
            else:
                p = torch.sigmoid(out).flatten()
        return p.cpu().numpy()

    def prepare(self, img: np.ndarray) -> np.ndarray:
        return _even(img)

    def predict(self, img: np.ndarray) -> float:
        x = _to_tensor(self.prepare(img), self.normalize)
        return float(self._prob(x)[0])

    def predict_tiles(self, img: np.ndarray, tile: int = 256, stride: int = 128, batch: int = 16):
        """Run the detector on overlapping tiles; returns (map HxW in [0,1], tile scores)."""
        torch = _torch()
        h, w = img.shape[:2]
        if h < tile or w < tile:
            p = self.predict(img)
            return np.full((h, w), p, np.float32), [p]
        ys = list(range(0, h - tile + 1, stride)) or [0]
        xs = list(range(0, w - tile + 1, stride)) or [0]
        if ys[-1] != h - tile:
            ys.append(h - tile)
        if xs[-1] != w - tile:
            xs.append(w - tile)
        coords = [(y, x) for y in ys for x in xs]
        acc = np.zeros((h, w), np.float32)
        cnt = np.zeros((h, w), np.float32)
        scores = []
        for i in range(0, len(coords), batch):
            chunk = coords[i:i + batch]
            x = torch.cat([_to_tensor(img[y:y + tile, x0:x0 + tile], self.normalize) for y, x0 in chunk])
            p = self._prob(x)
            for (y, x0), s in zip(chunk, p):
                acc[y:y + tile, x0:x0 + tile] += s
                cnt[y:y + tile, x0:x0 + tile] += 1
                scores.append(float(s))
        return acc / np.maximum(cnt, 1), scores


class NPR(ImageDetector):
    name = "npr"

    def _build(self):
        root = repo_dir("npr")
        with _isolated_import(root, ("networks",)):
            mod = importlib.import_module("networks.resnet")
            model = mod.resnet50(num_classes=1)
        sd = {k.removeprefix("module."): v for k, v in _load(root / "NPR.pth")["model"].items()}
        model.load_state_dict(sd, strict=True)
        return model


class FreqNet(ImageDetector):
    name = "freqnet"

    def _build(self):
        torch = _torch()
        root = repo_dir("freqnet")
        orig_cuda = torch.Tensor.cuda
        torch.Tensor.cuda = lambda self, *a, **k: self  # upstream code hard-codes .cuda() in __init__
        try:
            with _isolated_import(root, ("networks",)):
                mod = importlib.import_module("networks.freqnet")
                model = mod.freqnet(num_classes=1)
        finally:
            torch.Tensor.cuda = orig_cuda
        sd = _load(root / "4-classes-freqnet-v2.pth")
        model.load_state_dict(sd, strict=True)
        return model


class SAFE(ImageDetector):
    """SAFE is trained on 256x256 crops of the original pixels (no resizing)."""

    name = "safe"
    normalize = False

    def _build(self):
        root = repo_dir("safe")
        with _isolated_import(root, ("models",)):
            mod = importlib.import_module("models.resnet")
            model = mod.resnet50(num_classes=2)
        sd = _load(root / "checkpoint" / "checkpoint-best.pth")["model"]
        model.load_state_dict(sd, strict=True)
        return model

    def predict(self, img: np.ndarray) -> float:
        # Average over up to five 256 crops (centre and four quadrants) for stability.
        h, w = img.shape[:2]
        t = 256
        if h < t or w < t:
            return super().predict(img)
        cs = [((h - t) // 2, (w - t) // 2), (h // 4 - t // 2, w // 4 - t // 2), (h // 4 - t // 2, 3 * w // 4 - t // 2),
              (3 * h // 4 - t // 2, w // 4 - t // 2), (3 * h // 4 - t // 2, 3 * w // 4 - t // 2)]
        torch = _torch()
        crops = []
        for y, x in cs:
            y = min(max(0, y), h - t)
            x = min(max(0, x), w - t)
            crops.append(_to_tensor(img[y:y + t, x:x + t], False))
        return float(np.mean(self._prob(torch.cat(crops))))


# ---------------------------------------------------------------- localizers


class PSCC:
    name = "pscc"

    def __init__(self):
        torch = _torch()
        root = repo_dir("pscc")
        np.int = int  # upstream HRNet code uses the alias removed in NumPy 1.24
        with _isolated_import(root, ("models", "utils")):
            seg = importlib.import_module("models.seg_hrnet")
            cfgm = importlib.import_module("models.seg_hrnet_config")
            nlc = importlib.import_module("models.NLCDetection")
            det = importlib.import_module("models.detection_head")
            self.fe = seg.get_seg_model(cfgm.get_hrnet_cfg())
            args = {"crop_size": [256, 256]}
            self.seg = nlc.NLCDetection(args)
            self.cls = det.DetectionHead(args)
        del np.int

        def load(net, rel):
            sd = _load(root / rel)
            sd = {k[7:] if k.startswith("module.") else k: v for k, v in sd.items()}
            net.load_state_dict(sd, strict=True)
            net.eval()

        load(self.fe, "checkpoint/HRNet_checkpoint/HRNet.pth")
        load(self.seg, "checkpoint/NLCDetection_checkpoint/NLCDetection.pth")
        load(self.cls, "checkpoint/DetectionHead_checkpoint/DetectionHead.pth")
        self.device = _dev()
        for net in (self.fe, self.seg, self.cls):
            net.to(self.device)
        self._torch = torch

    def predict_map(self, img: np.ndarray):
        torch = self._torch
        F = torch.nn.functional
        x = _to_tensor(img, False).to(self.device)
        with torch.no_grad():
            feat = self.fe(x)
            mask = self.seg(feat)[0]
            mask = F.interpolate(mask, size=img.shape[:2], mode="bilinear", align_corners=True)
            logit = self.cls(feat)
            p = torch.softmax(logit, dim=1)[0, 1].item()
        return float(p), mask[0, 0].clamp(0, 1).cpu().numpy().astype(np.float32)


class ManTraNet:
    name = "mantranet"

    def __init__(self):
        torch = _torch()
        root = repo_dir("mantranet")
        wdir = root / "MantraNet"
        pl = types.ModuleType("pytorch_lightning")
        pl.LightningModule = torch.nn.Module
        mpl = types.ModuleType("matplotlib")
        plt = types.ModuleType("matplotlib.pyplot")
        mpl.pyplot = plt
        with _isolated_import(wdir, ("mantranet",), stubs={"pytorch_lightning": pl, "matplotlib": mpl,
                                                           "matplotlib.pyplot": plt}, cwd=wdir):
            mod = importlib.import_module("mantranet")
            self.device = _dev()
            model = mod.MantraNet(device=str(self.device))
        model.load_state_dict(_load(wdir / "MantraNetv4.pt"), strict=True)
        model.to(self.device)
        model.eval()
        self.model = model
        self._torch = torch

    def predict_map(self, img: np.ndarray):
        torch = self._torch
        x = torch.from_numpy(np.ascontiguousarray(img)).float().permute(2, 0, 1)[None].to(self.device)
        with torch.no_grad():
            m = self.model(x)[0, 0].cpu().numpy().astype(np.float32)
        m = np.clip(m, 0, 1)
        return float(np.percentile(m, 99)), m


_CLASSES = {"npr": NPR, "freqnet": FreqNet, "safe": SAFE, "pscc": PSCC, "mantranet": ManTraNet}


def get(name: str):
    with _lock:
        if name not in _cache:
            if name == "tracenet":
                from .tracenet import TraceNetDetector
                _cache[name] = TraceNetDetector()
            else:
                _cache[name] = _CLASSES[name]()
        return _cache[name]


def reset() -> None:
    """Forget loaded models, so the next use builds them on the current device."""
    with _lock:
        _cache.clear()


def available() -> dict[str, bool]:
    out = {}
    for n in _CLASSES:
        try:
            repo_dir(n)
            out[n] = True
        except DetectorUnavailable:
            out[n] = False
    from .tracenet import WEIGHTS
    out["tracenet"] = WEIGHTS.exists()
    return out
