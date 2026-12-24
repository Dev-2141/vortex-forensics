"""Paths, limits and model manifest for the Vortex backend."""
from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
THIRD_PARTY_DIR = Path(os.environ.get("VORTEX_THIRD_PARTY", BACKEND_DIR / "third_party"))
CASES_DIR = Path(os.environ.get("VORTEX_CASES_DIR", BACKEND_DIR / "cases"))
ERROR_RATES_FILE = Path(os.environ.get("VORTEX_ERROR_RATES", BACKEND_DIR / "vortex" / "error_rates.json"))
FUSION_FILE = Path(os.environ.get("VORTEX_FUSION", BACKEND_DIR / "vortex" / "fusion_weights.json"))

# Upload and decoding limits. Anything larger is refused before decoding,
# so a hostile file cannot exhaust memory.
MAX_UPLOAD_BYTES = int(os.environ.get("VORTEX_MAX_UPLOAD_BYTES", 60 * 1024 * 1024))
MAX_PIXELS = int(os.environ.get("VORTEX_MAX_PIXELS", 80_000_000))

# Analysis resolution. Classic pixel checks run at up to ANALYSIS_MAX_SIDE,
# the neural networks at up to DEEP_MAX_SIDE (CPU friendly).
ANALYSIS_MAX_SIDE = int(os.environ.get("VORTEX_ANALYSIS_MAX_SIDE", 2048))
DEEP_MAX_SIDE = int(os.environ.get("VORTEX_DEEP_MAX_SIDE", 1024))

# Turn the neural detectors off (for example on a tiny machine) with VORTEX_DISABLE_DEEP=1.
DISABLE_DEEP = os.environ.get("VORTEX_DISABLE_DEEP", "0") == "1"
TORCH_THREADS = int(os.environ.get("VORTEX_TORCH_THREADS", max(1, (os.cpu_count() or 2))))

# Pretrained models Vortex uses. Weights are fetched from the authors' own
# GitHub repositories by scripts/fetch_models.py and checked against these hashes.
MODELS = {
    "npr": {
        "repo": "https://github.com/chuangchuangtan/NPR-DeepfakeDetection",
        "commit": "781ced3f7ca2cdc69ec9dd4ef27e8d0b3c07752a",
        "dir": "npr",
        "weights": {"NPR.pth": "3939297e9399e0b992f87211610769d87d899de50d56da0204d6cbda2d483a53"},
        "license": "No license file in the upstream repository (all rights reserved by the authors); research use",
        "paper": "Tan et al., Rethinking the Up-Sampling Operations in CNN-based Generative Network for Generalizable Deepfake Detection, CVPR 2024",
    },
    "freqnet": {
        "repo": "https://github.com/chuangchuangtan/FreqNet-DeepfakeDetection",
        "commit": "2c6bd020cda1c0001e7a7d30ebd2dd5c55b5a8b6",
        "dir": "freqnet",
        "weights": {"4-classes-freqnet-v2.pth": "606e9855637ab84db68279c44d34aa32b0ab0a5bb9af8d32fe5b398893900902"},
        "license": "No license file in the upstream repository (all rights reserved by the authors); research use",
        "paper": "Tan et al., Frequency-Aware Deepfake Detection, AAAI 2024",
    },
    "safe": {
        "repo": "https://github.com/Ouxiang-Li/SAFE",
        "commit": "4e998724651b227def64f5be0cd60c0aa1552c35",
        "dir": "safe",
        "weights": {"checkpoint/checkpoint-best.pth": "b3f5ecfb46a154ed553aaaf4bf3ba59182310726ddb0cbb1fe42bd0e22d2f20e"},
        "license": "Apache-2.0",
        "paper": "Li et al., Improving Synthetic Image Detection Towards Generalization: An Image Transformation Perspective, KDD 2025",
    },
    "pscc": {
        "repo": "https://github.com/proteus1991/PSCC-Net",
        "commit": "53e5ff77d8dc5feddda060cd085f9b765761f816",
        "dir": "pscc",
        "weights": {
            "checkpoint/HRNet_checkpoint/HRNet.pth": "d3b21edc4930187a6801cc818bd7b999fb5d8078d8f2e2193572e91ea5160096",
            "checkpoint/NLCDetection_checkpoint/NLCDetection.pth": "11ea3461253cf059b299ad4b6b89008485f94a2d2b2da83ec28c2282a095b00b",
            "checkpoint/DetectionHead_checkpoint/DetectionHead.pth": "a17581e8a3489a360257a266ca9b2db1b7c9b43337fbcc4aeb8d751f593f66f5",
        },
        "license": "MIT",
        "paper": "Liu et al., PSCC-Net: Progressive Spatio-Channel Correlation Network for Image Manipulation Detection and Localization, IEEE TCSVT 2022",
    },
    "mantranet": {
        "repo": "https://github.com/RonyAbecidan/ManTraNet-pytorch",
        "commit": "1af95cd4cfade7d22251be7abf0bebc0f9c199b0",
        "dir": "mantranet",
        "weights": {
            "MantraNet/MantraNetv4.pt": "365a6dcfadd03845dae236f3cd8ba32b302413846a134ee68309e5048294dd97",
            "MantraNet/IMTFEv4.pt": "1b780a25ee130748debe1e8fbbee74babe234eae114cfc7e8649779f99ec6702",
        },
        "license": "PyTorch port without a license file; original ManTra-Net weights by Wu et al.; research use",
        "paper": "Wu et al., ManTra-Net: Manipulation Tracing Network for Detection and Localization of Image Forgeries with Anomalous Features, CVPR 2019",
    },
}

VERSION = "0.2.0"
EXTRA_MODELS = {m.strip() for m in os.environ.get("VORTEX_EXTRA_MODELS", "").split(",") if m.strip()}
