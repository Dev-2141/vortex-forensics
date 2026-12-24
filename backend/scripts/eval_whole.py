#!/usr/bin/env python3
"""Measure Vortex on whole pictures redrawn by an AI autoencoder (Vortex eval v3, mode "full").

Every picture here was passed whole through the decoder side of an image generator: the
latent diffusion autoencoder, or TAESD, the small autoencoders that mimic the Stable
Diffusion 1.5, SDXL, SD3 and FLUX decoders. That is what a generative editor does when it
returns a fully redrawn picture instead of pasting its edit back, and it leaves no camera
pixel. Real pictures in the set are the same photos, cropped or shrunk to the same size and
saved the same way, so neither size nor saving gives the answer away.

  python -I scripts/eval_whole.py extract --data ../evalv3full
  python -I scripts/eval_whole.py fit     --data ../evalv3full [--write]

Scores per picture: NPR and SAFE (published whole-image detectors, tile mean and 90th
percentile over 256 px tiles) and Vortex TraceNet (mean and percentiles of its map; a whole
redrawn picture lights up everywhere, not in one blob). A logistic regression on these is fitted
on the calibration split and its two thresholds are set there; every rate is from the test split.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

FEATS = ["npr_mean", "npr_p90", "safe_mean", "safe_p90", "tn_mean", "tn_p50", "tn_p90"]


def extract(a):
    from vortex import detectors
    from vortex.checks.ai_models import tile_scores
    from vortex.detectors.tracenet import TraceNetDetector
    data = Path(a.data)
    out_p = data / "whole_features.jsonl"
    done = {json.loads(line)["file"] for line in out_p.read_text().splitlines()} if out_p.exists() else set()
    out = open(out_p, "a")
    npr, safe = detectors.get("npr"), detectors.get("safe")
    tn = TraceNetDetector(Path(__file__).resolve().parent.parent / "vortex" / "weights" / "tracenet_v2.pt")
    for i, line in enumerate((data / "manifest.jsonl").read_text().splitlines()):
        r = json.loads(line)
        if r["file"] in done:
            continue
        rgb = np.array(Image.open(data / r["file"]).convert("RGB"))
        f = {}
        for name, det in (("npr", npr), ("safe", safe)):
            _, s = tile_scores(det, rgb)
            f[f"{name}_mean"], f[f"{name}_p90"] = float(np.mean(s)), float(np.percentile(s, 90))
        q = tn.predict_q(rgb)
        f["tn_mean"], f["tn_p50"], f["tn_p90"] = float(q.mean()), float(np.percentile(q, 50)), float(np.percentile(q, 90))
        out.write(json.dumps({**r, "features": f}) + "\n")
        out.flush()
        print(i, r["file"], {k: round(v, 3) for k, v in f.items()}, flush=True)


def fit(a):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    data = Path(a.data)
    items = list({it["file"]: it for it in (json.loads(line) for line in (data / "whole_features.jsonl").read_text().splitlines())}.values())
    cal = [it for it in items if it["split"] == "calib"]
    test = [it for it in items if it["split"] == "test"]
    X = lambda its: np.array([[it["features"][k] for k in FEATS] for it in its])  # noqa: E731
    Xc, yc, Xt, yt = X(cal), np.array([it["label"] for it in cal]), X(test), np.array([it["label"] for it in test])
    mean, scale = Xc.mean(0), Xc.std(0) + 1e-6
    lr = LogisticRegression(C=0.5, max_iter=3000, class_weight="balanced").fit((Xc - mean) / scale, yc)
    pc = lr.predict_proba((Xc - mean) / scale)[:, 1]
    pt = lr.predict_proba((Xt - mean) / scale)[:, 1]
    t_high = float(np.quantile(pc[yc == 0], 1 - a.target_fpr))
    t_low = float(np.quantile(pc[yc == 1], a.target_fnr))
    if t_low > t_high:
        t_low = t_high = (t_low + t_high) / 2
    lab = np.where(pt >= t_high, "ai", np.where(pt <= t_low, "orig", "inc"))

    def rates(sel):
        y, l = yt[sel], lab[sel]
        real, ai = y == 0, y == 1
        return {"n": int(sel.sum()),
                "false_positive_rate": round(float((l[real] == "ai").mean()), 4) if real.any() else None,
                "false_negative_rate": round(float((l[ai] == "orig").mean()), 4) if ai.any() else None,
                "inconclusive_rate": round(float((l == "inc").mean()), 4),
                "ai_flagged_rate": round(float((l[ai] == "ai").mean()), 4) if ai.any() else None}
    single = {k: round(float(roc_auc_score(yt, Xt[:, j])), 4) for j, k in enumerate(FEATS)}
    gens = sorted({it["generator"] for it in test} - {"none"})
    by_gen = {}
    for g in gens:
        sel = np.array([it["generator"] in (g, "none") for it in test])
        by_gen[g] = {**rates(np.array([it["generator"] == g for it in test])),
                     "auc_vs_all_real": round(float(roc_auc_score(yt[sel], pt[sel])), 4)}
    by_save = {k: rates(np.array([it["kind"].endswith(k) for it in test])) for k in ("q95", "q75")}
    res = {"name": "Vortex whole-picture check (NPR + SAFE + TraceNet map statistics)",
           "dataset": f"Vortex eval v3 full: {len(items)} pictures of 512 x 512 from {len({it['photo'] for it in items})} "
                      "photos; AI ones redrawn whole by an AI autoencoder (" + ", ".join(gens) + ")",
           "fitted_on": f"{len(cal)} calibration pictures", "measured_on": f"{len(test)} test pictures",
           "verdict": {**rates(np.ones(len(yt), bool)), "auc": round(float(roc_auc_score(yt, pt)), 4),
                       "thresholds": {"no_ai_below": round(t_low, 4), "ai_above": round(t_high, 4)}},
           "single_score_auc": single, "by_generator": by_gen, "by_saving": by_save,
           "weights": {"features": FEATS, "mean": mean.tolist(), "scale": scale.tolist(),
                       "coef": lr.coef_[0].tolist(), "intercept": float(lr.intercept_[0])}}
    print(json.dumps({k: v for k, v in res.items() if k != "weights"}, indent=1))
    if a.write:
        p = Path(__file__).resolve().parents[2] / "docs" / "eval-v3-whole-picture.json"
        p.write_text(json.dumps(res, indent=1))
        print("wrote", p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["extract", "fit"])
    ap.add_argument("--data", required=True)
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--target-fpr", type=float, default=0.05)
    ap.add_argument("--target-fnr", type=float, default=0.10)
    a = ap.parse_args()
    import torch
    torch.set_num_threads(int(__import__("os").environ.get("THREADS", "2")))
    {"extract": extract, "fit": fit}[a.cmd](a)


if __name__ == "__main__":
    main()
