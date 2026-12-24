"""Train Vortex TraceNet on the train split of a labelled set.

  python -I scripts/train_tracenet.py --data DIR [--data DIR2] [--epochs 8] [--version 2]

Patches (64x64) are labelled from the true inpainting masks: positive if at least 75%
of the patch was inpainted, negative if none of it was. Negatives come both from genuine
photos and from the untouched parts of edited ones, so the network learns local
inconsistency, not scene type.

Augmentation: flips, 90-degree rotations, random re-saving as JPEG (quality 60 to 95),
and (new in v2) random shrinking: some patches are cut from a larger area and scaled
down to 64 px (factor 0.45 to 0.95, box, bilinear or Lanczos filter) and re-saved at
quality 60 to 89, because WhatsApp and most apps shrink a photo before they recompress
it, and v1, trained without this, lost most of its signal on such copies.

Training images come only from the train split (vortex/evalsplit.py). A tenth of the
training photos is held back for the validation numbers printed during training; the
calibration and test splits are never read here.

--holdout GEN trains without one generator and reports patch AUC on that unseen
generator (a generalisation check); those weights are written to a separate file.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from vortex.detectors.tracenet import PATCH, WEIGHTS, build  # noqa: E402
from vortex.evalsplit import split_of  # noqa: E402

FILTERS = [Image.BOX, Image.BILINEAR, Image.LANCZOS]


def load_records(data: Path):
    recs = [json.loads(line) for line in (data / "manifest.jsonl").read_text().splitlines() if line.strip()]
    for r in recs:
        r["split3"] = split_of(r["photo_id"])
        r["root"] = data
    return recs


def jpeg(p, q):
    buf = io.BytesIO()
    Image.fromarray(np.ascontiguousarray(p)).save(buf, "JPEG", quality=q)
    return np.asarray(Image.open(buf).convert("RGB"))


def sample_patches(rec, rng, n_pos=64, n_neg=48, scale_aug=True, scale_min=0.45, shrink_only=None):
    data = rec["root"]
    arr = np.asarray(Image.open(data / rec["file"]).convert("RGB"))
    h, w = arr.shape[:2]
    if rec["label"] and rec.get("mask"):
        m = np.asarray(Image.open(data / rec["mask"]).convert("L")) > 127
    else:
        m = np.zeros((h, w), bool)
    ii = np.cumsum(np.cumsum(np.pad(m, ((1, 0), (1, 0))).astype(np.int32), 0), 1)
    out = []
    scales = [1.0] + ([float(rng.uniform(scale_min, 0.95))] if scale_aug else [])
    if shrink_only:  # a model for shared copies only: every patch shrunk as a messaging app does
        scales = [float(rng.uniform(*shrink_only))]
    for s in scales:
        R = int(round(PATCH / s))
        if R > min(h, w):
            continue
        ys = np.arange(0, h - R + 1, 8)
        xs = np.arange(0, w - R + 1, 8)
        Y, X = np.meshgrid(ys, xs, indexing="ij")
        Y, X = Y.ravel(), X.ravel()
        cover = (ii[Y + R, X + R] - ii[Y, X + R] - ii[Y + R, X] + ii[Y, X]) / (R * R)
        pos = np.where(cover >= 0.75)[0]
        neg = np.where(cover == 0)[0]
        k_pos, k_neg = n_pos, (n_neg if rec["label"] else n_neg + 16)
        if s != 1.0 and not shrink_only:
            k_pos, k_neg = k_pos // 2, k_neg // 2
        for idx, lab, k in ((pos, 1, k_pos), (neg, 0, k_neg)):
            if len(idx) == 0:
                continue
            for j in rng.choice(idx, min(k, len(idx)), replace=False):
                p = arr[Y[j]:Y[j] + R, X[j]:X[j] + R]
                if R != PATCH:
                    p = np.asarray(Image.fromarray(p).resize((PATCH, PATCH), FILTERS[int(rng.integers(3))]))
                    # a shrunk picture is nearly always re-saved: do it here, at a messaging-app quality
                    p = jpeg(p, int(rng.integers(60, 90) if not shrink_only else rng.integers(65, 86)))
                out.append((p.copy(), lab, rec["generator"]))
    return out


def augment(p, rng):
    if rng.random() < 0.5:
        p = p[:, ::-1]
    p = np.rot90(p, rng.integers(4))
    if rng.random() < 0.35:
        p = jpeg(p, int(rng.integers(60, 96)))
    return np.ascontiguousarray(p)


def auc(y, s):
    from sklearn.metrics import roc_auc_score
    y = np.asarray(y)
    return float(roc_auc_score(y, s)) if 0 < y.sum() < len(y) else None


def is_val(rec, frac):
    return int(hashlib.sha256(("val" + rec["photo_id"]).encode()).hexdigest(), 16) % 1000 < frac * 1000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", action="append", required=True)
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--version", type=int, default=2)
    ap.add_argument("--holdout", default=None)
    ap.add_argument("--exclude", default="", help="comma-separated generators never used for training")
    ap.add_argument("--no-scale-aug", action="store_true")
    ap.add_argument("--val-frac", type=float, default=0.1)
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--out", default=None)
    ap.add_argument("--shrink-only", type=float, nargs=2, default=None, metavar=("LO", "HI"),
                    help="train only on patches shrunk by a factor in [LO, HI] and re-saved (a model for shared copies)")
    ap.add_argument("--init", default=None, help="start from these weights (fine-tuning) instead of from scratch")
    ap.add_argument("--scale-min", type=float, default=0.45,
                    help="smallest shrink factor in scale augmentation (0.4 is a 4000 px photo sent at 1600 px)")
    args = ap.parse_args()
    import torch
    torch.set_num_threads(args.threads)
    torch.manual_seed(0)
    rng = np.random.default_rng(0)
    recs = [r for d in args.data for r in load_records(Path(d))]
    # ldm_vae images were regenerated whole, so their "untouched" pixels are not genuine: leave them out
    skip = {args.holdout, "ldm_vae", *[g for g in args.exclude.split(",") if g]}
    pool = [r for r in recs if r["split3"] == "train" and r["generator"] not in skip]
    train = [r for r in pool if not is_val(r, args.val_frac)]
    val = [r for r in pool if is_val(r, args.val_frac)]
    if args.holdout:
        val = [r for r in recs if r["split3"] == "train" and is_val(r, args.val_frac) and
               r["generator"] in (args.holdout, "none")]
    t0 = time.time()
    P = [p for r in train for p in sample_patches(r, rng, scale_aug=not args.no_scale_aug, scale_min=args.scale_min,
                                                     shrink_only=args.shrink_only)]
    V = [p for r in val for p in sample_patches(r, np.random.default_rng(1), 24, 16, scale_aug=not args.no_scale_aug,
                                            scale_min=args.scale_min, shrink_only=args.shrink_only)]
    print(f"train patches {len(P)} (pos {sum(lab for _, lab, _ in P)}) from {len(train)} images; "
          f"val patches {len(V)} from {len(val)} images; {time.time() - t0:.0f}s", flush=True)
    net = build(args.version)
    if args.init:
        sd0 = torch.load(args.init, map_location="cpu", weights_only=False)
        sd0.pop("_meta", None)
        net.load_state_dict(sd0)
        print("started from", args.init, flush=True)
    print("parameters", sum(p.numel() for p in net.parameters()), flush=True)
    opt = torch.optim.AdamW(net.parameters(), lr=args.lr, weight_decay=1e-4)
    B = args.batch
    steps = args.epochs * (len(P) // B)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=max(steps, 1))
    ytr = np.array([lab for _, lab, _ in P])
    w_pos = (ytr == 0).sum() / max((ytr == 1).sum(), 1)
    lossf = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(float(w_pos)))

    def evaluate():
        net.eval()
        s = []
        with torch.inference_mode():
            for i in range(0, len(V), 256):
                x = torch.from_numpy(np.stack([p for p, _, _ in V[i:i + 256]])).permute(0, 3, 1, 2).float()
                s.append(torch.sigmoid(net(x)).numpy())
        net.train()
        s = np.concatenate(s) if s else np.array([])
        y = np.array([lab for _, lab, _ in V])
        g = np.array([gg for _, _, gg in V])
        res = {"all": auc(y, s)}
        for gen in sorted(set(g) - {"none"}):
            sel = (g == gen) | (y == 0)
            res[gen] = auc(y[sel], s[sel])
        return res

    for ep in range(args.epochs):
        order = rng.permutation(len(P))
        tl = 0.0
        for b in range(0, len(order) - B + 1, B):
            idx = order[b:b + B]
            x = torch.from_numpy(np.stack([augment(P[i][0], rng) for i in idx])).permute(0, 3, 1, 2).float()
            y = torch.tensor([float(P[i][1]) for i in idx])
            loss = lossf(net(x), y)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tl += float(loss.detach())
        r = evaluate()
        print(f"epoch {ep + 1}/{args.epochs} loss {tl / max(len(order) // B, 1):.4f} val AUC {r} "
              f"{time.time() - t0:.0f}s", flush=True)
    sd = net.state_dict()
    gens = sorted({r["generator"] for r in train} - {"none"})
    sd["_meta"] = {"version": str(args.version),
                   "trained_on": f"{len(train)} train-split images ({', '.join(gens)} edits and genuine photos), "
                                 f"{len(P)} patches",
                   "holdout": args.holdout or "", "excluded": args.exclude,
                   "scale_aug": str(not args.no_scale_aug), "scale_min": str(args.scale_min),
                   "shrink_only": json.dumps(args.shrink_only),
                   "init": Path(args.init).name if args.init else "", "val_auc": json.dumps(evaluate())}
    out = Path(args.out) if args.out else (WEIGHTS if not args.holdout else
                                            WEIGHTS.with_name(f"tracenet_without_{args.holdout}.pt"))
    out.parent.mkdir(parents=True, exist_ok=True)
    torch.save(sd, out)
    print("saved", out)


if __name__ == "__main__":
    main()
