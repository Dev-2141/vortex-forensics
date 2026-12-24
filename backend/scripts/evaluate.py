"""Measure Vortex on a labelled set and fit the fusion.

  python scripts/evaluate.py extract --data DIR --cache DIR [--shard 0/4]
  python scripts/evaluate.py fit     --data DIR --cache DIR [--write]

`extract` runs the full pipeline on every image in DIR/manifest.jsonl (built by
build_eval_set.py) and caches check outputs and 256x256 maps. `fit` fits the image
and pixel fusion on the calibration split only, then measures everything on the test
split (photos never seen during fitting) and writes vortex/error_rates.json,
vortex/fusion_weights.json and docs/evaluation.md.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
GRID = 256


def load_manifest(data: Path) -> list[dict]:
    recs = [json.loads(x) for x in (data / "manifest.jsonl").read_text().splitlines() if x.strip()]
    seen, out = set(), []
    for r in recs:
        key = (r["id"], r["condition"])
        if key not in seen:
            seen.add(key)
            out.append(r)
    return out


# ---------------------------------------------------------------- extract
def extract(args):
    import cv2
    import torch
    torch.set_num_threads(int(os.environ.get("VORTEX_TORCH_THREADS", "1")))
    from vortex import pipeline
    from vortex.fusion import MAP_FEATURES
    data, cache = Path(args.data), Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)
    from vortex.evalsplit import split_of
    recs = [r for r in load_manifest(data) if split_of(r["photo_id"]) != "train"]  # train split: TraceNet only
    k, n = (int(x) for x in args.shard.split("/"))
    recs = [r for i, r in enumerate(recs) if i % n == k]
    skip = {x for x in os.environ.get("VORTEX_EVAL_SKIP", "").split(",") if x}  # e.g. tracenet before it is trained
    all_ids = {cid for _, cid, _, _ in pipeline.CHECKS} - skip
    for i, r in enumerate(recs):
        key = f"{r['id']}_{r['condition']}"
        if (cache / f"{key}.json").exists():
            old = json.loads((cache / f"{key}.json").read_text())
            missing = all_ids - set(old["checks"])
            if not missing:
                continue
            # a check was added since this image was cached: run only the new checks and merge
            t = time.time()
            a = pipeline.analyze((data / r["file"]).read_bytes(), filename=Path(r["file"]).name, save_case=False,
                                 only=missing)
            for c in a.report["checks"]:
                old["checks"][c["id"]] = _cache_check(c)
            z = dict(np.load(cache / f"{key}.npz"))
            for name in MAP_FEATURES:
                m = a.maps.get(name)
                if m is not None and name not in z:
                    z[name] = cv2.resize(m, (GRID, GRID), interpolation=cv2.INTER_AREA).astype(np.float16)
            np.savez_compressed(cache / f"{key}.npz", **z)
            old["runtime_s"] = round(old["runtime_s"] + time.time() - t, 2)
            (cache / f"{key}.json").write_text(json.dumps(old))
            print(f"[{k}] {i + 1}/{len(recs)} {key} +{sorted(missing)} {time.time() - t:.1f}s", flush=True)
            continue
        t = time.time()
        a = pipeline.analyze((data / r["file"]).read_bytes(), filename=Path(r["file"]).name, save_case=False,
                             only=all_ids)
        maps = {}
        for name in MAP_FEATURES:
            m = a.maps.get(name)
            if m is not None:
                maps[name] = cv2.resize(m, (GRID, GRID), interpolation=cv2.INTER_AREA).astype(np.float16)
        mask = np.zeros((GRID, GRID), np.float16)
        if r.get("mask"):
            mm = cv2.imread(str(data / r["mask"]), cv2.IMREAD_GRAYSCALE)
            mask = (cv2.resize(mm, (GRID, GRID), interpolation=cv2.INTER_AREA) / 255.0).astype(np.float16)
        np.savez_compressed(cache / f"{key}.npz", mask=mask, **maps)
        out = {"record": r, "checks": {c["id"]: _cache_check(c) for c in a.report["checks"]},
            "threats": {"overall": a.report["threats"]["overall"],
                        "findings": [f["id"] + ":" + f["severity"] for f in a.report["threats"]["findings"]],
                        "stego": a.report["threats"]["steganography"].get("indicators", [])},
            "runtime_s": round(time.time() - t, 2)}
        (cache / f"{key}.json").write_text(json.dumps(out))
        print(f"[{k}] {i + 1}/{len(recs)} {key} {out['runtime_s']}s", flush=True)


def _cache_check(c: dict) -> dict:
    det = {kk: vv for kk, vv in c["details"].items() if isinstance(vv, (int, float, bool)) or vv is None}
    cal = c["details"].get("calibration")
    status = cal["native_status"] if cal else c["status"]  # cache the uncalibrated status; fit re-calibrates
    return {"status": status, "score": c["score"], "ms": c["runtime_ms"], "details": det}


# ---------------------------------------------------------------- fit + measure
class Shim:
    def __init__(self, d):
        self.status, self.score, self.details = d["status"], d["score"], d["details"]


def load_cache(cache: Path):
    items = []
    for p in sorted(cache.glob("*.json")):
        j = json.loads(p.read_text())
        j["npz"] = p.with_suffix(".npz")
        items.append(j)
    return items


def auc(y, s):
    from sklearn.metrics import roc_auc_score
    y, s = np.asarray(y), np.asarray(s, dtype=float)
    ok = ~np.isnan(s)
    if len(set(y[ok])) < 2:
        return None
    return float(roc_auc_score(y[ok], s[ok]))


def rates(y, pred):
    y, pred = np.asarray(y, bool), np.asarray(pred, bool)
    tp, tn = int((y & pred).sum()), int((~y & ~pred).sum())
    fp, fn = int((~y & pred).sum()), int((y & ~pred).sum())
    return {"n": int(len(y)), "accuracy": round((tp + tn) / max(len(y), 1), 4),
            "false_positive_rate": round(fp / max(fp + tn, 1), 4), "false_negative_rate": round(fn / max(fn + tp, 1), 4),
            "tp": tp, "tn": tn, "fp": fp, "fn": fn}


def wilson(k, n, z=1.96):
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0, c - h), 4), round(min(1, c + h), 4)]


def fit(args):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score

    from vortex import config
    from vortex.fusion import (IMAGE_FEATURES, MAP_FEATURES, RULE_CHECKS, calibrate_check,
                               calibrated_status, image_vector, pixel_features)
    from vortex.evalsplit import split_of
    items = load_cache(Path(args.cache))
    for it in items:
        it["record"]["split"] = split_of(it["record"]["photo_id"])
    n_train = sum(it["record"]["split"] == "train" for it in items)
    items = [it for it in items if it["record"]["split"] != "train"]  # train split belongs to TraceNet only
    print(f"{len(items)} cached analyses used ({n_train} train-split images left out)")
    for it in items:
        it["vec"] = image_vector({k: Shim(v) for k, v in it["checks"].items()})
        it["y"] = int(it["record"]["label"])
    cal = [it for it in items if it["record"]["split"] == "calib"]
    test = [it for it in items if it["record"]["split"] == "test"]
    Xc = np.array([it["vec"] for it in cal])
    mean = np.nanmean(Xc, axis=0)
    mean = np.where(np.isnan(mean), 0, mean)
    Xc = np.where(np.isnan(Xc), mean, Xc)
    scale = Xc.std(axis=0) + 1e-6
    yc = np.array([it["y"] for it in cal])
    lr = LogisticRegression(C=0.5, max_iter=2000, class_weight="balanced").fit((Xc - mean) / scale, yc)

    def prob(it):
        x = np.where(np.isnan(it["vec"]), mean, it["vec"])
        return float(1 / (1 + np.exp(-(np.dot((x - mean) / scale, lr.coef_[0]) + lr.intercept_[0]))))
    pc = np.array([prob(it) for it in cal])
    # thresholds on calibration only: 'AI' only above the 95th percentile of real photos,
    # 'no AI traces' only below the 10th percentile of AI images
    t_high = float(np.quantile(pc[yc == 0], 1 - args.target_fpr)) if (yc == 0).any() else 0.7
    t_low = float(np.quantile(pc[yc == 1], args.target_fnr)) if (yc == 1).any() else 0.3
    if t_low > t_high:
        t_low = t_high = float((t_low + t_high) / 2)
    image_cfg = {"features": [f"{a}.{b or 'score'}" for a, b in IMAGE_FEATURES], "mean": mean.tolist(),
                 "scale": scale.tolist(), "coef": lr.coef_[0].tolist(), "intercept": float(lr.intercept_[0]),
                 "t_low": round(t_low, 4), "t_high": round(t_high, 4),
                 "fitted_on": f"{len(cal)} calibration images"}

    # pixel fusion: logistic regression over map features, sampled pixels from calibration images
    rng = np.random.default_rng(0)
    Xs, ys = [], []

    def feats(it):
        z = np.load(it["npz"])
        stack = np.full((len(MAP_FEATURES), GRID, GRID), np.nan, np.float32)
        for i, name in enumerate(MAP_FEATURES):
            if name in z.files:
                stack[i] = z[name].astype(np.float32)
        return pixel_features(stack), z["mask"].astype(np.float32)
    REGEN = {"ldm_vae"}  # whole image regenerated: only the edit is labelled, so pixel labels outside it are unreliable
    for it in cal:
        if it["record"]["generator"] in REGEN:
            continue
        f, m = feats(it)
        F = f.reshape(f.shape[0], -1).T
        lab = (m.ravel() > 0.5).astype(int)
        idx_pos = np.where(lab == 1)[0]
        idx_neg = np.where(lab == 0)[0]
        take = np.concatenate([rng.choice(idx_pos, min(len(idx_pos), 600), replace=False) if len(idx_pos) else [],
                               rng.choice(idx_neg, min(len(idx_neg), 600), replace=False)]).astype(int)
        Xs.append(F[take])
        ys.append(lab[take])
    Xp, yp = np.vstack(Xs), np.concatenate(ys)
    pm, ps = Xp.mean(axis=0), Xp.std(axis=0) + 1e-6
    plr = LogisticRegression(C=0.5, max_iter=3000, class_weight="balanced").fit((Xp - pm) / ps, yp)

    def pprob(f):
        z = (f - pm[:, None, None]) / ps[:, None, None]
        return 1 / (1 + np.exp(-(np.tensordot(plr.coef_[0], z, axes=1) + plr.intercept_[0])))
    # region thresholds on calibration fakes: maximise mean F1
    cal_fakes = [it for it in cal if it["y"] == 1 and it["record"]["generator"] not in REGEN]
    cand = np.linspace(0.2, 0.95, 31)
    f1s = np.zeros(len(cand))
    cal_maps = [(pprob(feats(it)[0]), feats(it)[1] > 0.5) for it in cal_fakes]
    for p_, m_ in cal_maps:
        for j, t in enumerate(cand):
            pr = p_ >= t
            tp = (pr & m_).sum()
            f1s[j] += 2 * tp / max(pr.sum() + m_.sum(), 1)
    t_ai = float(cand[int(np.argmax(f1s))])
    neg_vals = np.concatenate([p_[~m_].ravel() for p_, m_ in cal_maps] or [np.array([0.0])])
    t_orig = float(min(t_ai, np.quantile(neg_vals, 0.6)))
    pixel_cfg = {"features": [f"{n}{s}" for n in MAP_FEATURES for s in ("", "_blur6")], "mean": pm.tolist(),
                 "scale": ps.tolist(), "coef": plr.coef_[0].tolist(), "intercept": float(plr.intercept_[0]),
                 "t_ai": round(t_ai, 4), "t_original": round(t_orig, 4),
                 "fitted_on": f"{len(Xp)} pixels from {len(cal)} calibration images"}

    # per-check status thresholds, fitted on calibration only
    check_cal = {}
    for cid in sorted({k for it in cal for k in it["checks"]} - RULE_CHECKS):
        sr, sa = [], []
        for it in cal:
            c = it["checks"].get(cid)
            if c and c["status"] not in ("error", "not_applicable") and c["score"] is not None:
                (sa if it["y"] else sr).append(c["score"])
        cc = calibrate_check(sr, sa, args.target_fpr, args.target_fnr)
        if cc:
            check_cal[cid] = cc
    for it in test:
        for cid, c in it["checks"].items():
            if cid in check_cal:
                c["status"], _ = calibrated_status(c["status"], c["score"], check_cal[cid])
    # ------------------------------------------------------------ measure on test
    yt = np.array([it["y"] for it in test])
    pt = np.array([prob(it) for it in test])
    lab = np.where(pt >= t_high, "ai", np.where(pt <= t_low, "orig", "inc"))
    decided = lab != "inc"
    verdict = {
        "test_images": int(len(test)), "real": int((yt == 0).sum()), "ai_edited": int((yt == 1).sum()),
        "auc": round(auc(yt, pt), 4) if len(test) else None,
        "inconclusive_rate": round(float((~decided).mean()), 4),
        "false_positive_rate": round(float(((lab == "ai") & (yt == 0)).sum() / max((yt == 0).sum(), 1)), 4),
        "false_negative_rate": round(float(((lab == "orig") & (yt == 1)).sum() / max((yt == 1).sum(), 1)), 4),
        "accuracy_when_decided": round(float(((lab == "ai") == (yt == 1))[decided].mean()), 4) if decided.any() else None,
        "fpr_95ci": wilson(int(((lab == "ai") & (yt == 0)).sum()), int((yt == 0).sum())),
        "fnr_95ci": wilson(int(((lab == "orig") & (yt == 1)).sum()), int((yt == 1).sum())),
        "thresholds": {"no_ai_below": round(t_low, 4), "ai_above": round(t_high, 4)},
        "forced_binary_at_0_5": rates(yt, pt >= 0.5),
    }
    by = defaultdict(list)
    for it, p_, l_ in zip(test, pt, lab):
        r = it["record"]
        by[(r["generator"], r["condition"])].append((it["y"], p_, l_))
    breakdown = []
    for (g, c), v in sorted(by.items()):
        ys_, ps_, ls_ = zip(*v)
        ys_ = np.array(ys_)
        ls_ = np.array(ls_)
        breakdown.append({"generator": g, "condition": c, "n": len(v),
                          "flagged_ai": round(float((ls_ == "ai").mean()), 4),
                          "called_original": round(float((ls_ == "orig").mean()), 4),
                          "inconclusive": round(float((ls_ == "inc").mean()), 4),
                          "mean_probability": round(float(np.mean(ps_)), 4)})
    # per-check: AUC of its score and FPR/FNR of its own (calibrated) flag
    checks = {}
    ids = sorted({k for it in test for k in it["checks"]})
    for cid in ids:
        s, yy, st = [], [], []
        for it in test:
            c = it["checks"].get(cid)
            if not c or c["status"] in ("error", "not_applicable") or c["score"] is None:
                continue
            s.append(c["score"])
            yy.append(it["y"])
            st.append(c["status"])
        if not s:
            continue
        yy, st = np.array(yy), np.array(st)
        flag = st == "flag"
        clean = st == "pass"
        checks[cid] = {"n": int(len(s)), "auc": None if auc(yy, s) is None else round(auc(yy, s), 4),
                       "flag_rate_on_real": round(float(flag[yy == 0].mean()), 4) if (yy == 0).any() else None,
                       "flag_rate_on_ai": round(float(flag[yy == 1].mean()), 4) if (yy == 1).any() else None,
                       "pass_rate_on_ai": round(float(clean[yy == 1].mean()), 4) if (yy == 1).any() else None,
                       "inconclusive_share": round(float(((~flag) & (~clean)).mean()), 4),
                       "status_rule": "rule-based" if cid in RULE_CHECKS else
                       ("calibrated (weak, never counted as a flag)" if check_cal.get(cid, {}).get("weak")
                        else "calibrated")}
    # localization on test fakes
    loc = {"fused": defaultdict(list)}
    map_auc = defaultdict(list)
    per_gen = defaultdict(list)
    for it, l_ in zip(test, lab):
        f, m = feats(it)
        if it["y"] != 1:
            p_ = pprob(f)
            area = float((p_ >= t_ai).mean())
            loc["fused"]["real_false_area"].append(area)
            after = area if l_ == "ai" else 0.0  # the app paints red only when the verdict says AI
            loc["fused"]["real_false_area_after_gate"].append(after)
            loc["fused"]["real_any_red_after_gate"].append(float(after >= 0.002))
            continue
        mm = m > 0.5
        p_ = pprob(f)
        pr = p_ >= t_ai
        tp = (pr & mm).sum()
        f1 = 2 * tp / max(pr.sum() + mm.sum(), 1)
        iou = tp / max((pr | mm).sum(), 1)
        if it["record"]["generator"] in REGEN:  # reported per generator only
            per_gen[(it["record"]["generator"], it["record"]["condition"])].append((f1, iou))
            continue
        loc["fused"]["f1"].append(f1)
        loc["fused"]["iou"].append(iou)
        loc["fused"]["f1_after_gate"].append(f1 if l_ == "ai" else 0.0)
        loc["fused"]["found_after_gate"].append(float(l_ == "ai" and iou >= 0.25))
        if mm.any() and (~mm).any():
            loc["fused"]["pixel_auc"].append(roc_auc_score(mm.ravel(), p_.ravel()))
        per_gen[(it["record"]["generator"], it["record"]["condition"])].append((f1, iou))
        z = np.load(it["npz"])
        for name in MAP_FEATURES:
            if name in z.files and mm.any() and (~mm).any():
                map_auc[name].append(roc_auc_score(mm.ravel(), z[name].astype(np.float32).ravel()))
    localization = {
        "fused_mean_f1": round(float(np.mean(loc["fused"]["f1"])), 4) if loc["fused"]["f1"] else None,
        "fused_mean_iou": round(float(np.mean(loc["fused"]["iou"])), 4) if loc["fused"]["iou"] else None,
        "fused_mean_pixel_auc": round(float(np.mean(loc["fused"]["pixel_auc"])), 4) if loc["fused"]["pixel_auc"] else None,
        "real_images_mean_false_red_area": round(float(np.mean(loc["fused"]["real_false_area"])), 4)
        if loc["fused"]["real_false_area"] else None,
        "fused_mean_f1_after_gate": round(float(np.mean(loc["fused"]["f1_after_gate"])), 4)
        if loc["fused"]["f1_after_gate"] else None,
        "edits_painted_red_iou_0_25_after_gate": round(float(np.mean(loc["fused"]["found_after_gate"])), 4)
        if loc["fused"]["found_after_gate"] else None,
        "real_images_mean_false_red_area_after_gate": round(float(np.mean(loc["fused"]["real_false_area_after_gate"])), 4)
        if loc["fused"]["real_false_area_after_gate"] else None,
        "real_images_with_any_red_after_gate": round(float(np.mean(loc["fused"]["real_any_red_after_gate"])), 4)
        if loc["fused"]["real_any_red_after_gate"] else None,
        "per_map_pixel_auc": {k: round(float(np.mean(v)), 4) for k, v in sorted(map_auc.items())},
        "per_generator": [{"generator": g, "condition": c, "n": len(v), "f1": round(float(np.mean([a for a, _ in v])), 4),
                           "iou": round(float(np.mean([b for _, b in v])), 4)} for (g, c), v in sorted(per_gen.items())],
        "grid": f"{GRID}x{GRID}", "threshold": round(t_ai, 4),
    }
    stego_fp = [it for it in items if it["y"] == 0]
    threats_fp = {"clean_images": len(stego_fp),
                  "stego_indicator_rate": round(float(np.mean([bool(it["threats"]["stego"]) for it in stego_fp])), 4)
                  if stego_fp else None,
                  "any_medium_or_higher_threat_rate": round(float(np.mean(
                      [it["threats"]["overall"] in ("medium", "high", "critical") for it in stego_fp])), 4)
                  if stego_fp else None}
    runtime = float(np.median([it["runtime_s"] for it in items])) if items else None
    summary = {"dataset": "Vortex eval v1: camera JPEGs from the metadata-extractor-images corpus, AI-inpainted with "
                          "LaMa, MAT, MI-GAN and latent diffusion (IOPaint); latent-diffusion images also passed whole "
                          "through the model's autoencoder (ldm_vae, the 'regenerated' case); every image saved at "
                          "JPEG q92 and WhatsApp-style (75% size, q75)",
               "verdict": verdict, "localization": localization, "median_runtime_s_cpu": runtime,
               "threat_scan_on_clean_images": threats_fp}
    out = {"summary": summary, "verdict": verdict, "checks": checks, "breakdown": breakdown}
    print(json.dumps({"verdict": verdict, "localization": {k: v for k, v in localization.items()
                                                           if k != "per_generator"}, "threats": threats_fp}, indent=1))
    for cid, c in checks.items():
        print(f"  {cid:12s} {c}")
    for b in breakdown:
        print("  ", b)
    for b in localization["per_generator"]:
        print("  loc", b)
    if args.write:
        config.FUSION_FILE.write_text(json.dumps({"image": image_cfg, "pixel": pixel_cfg,
                                                       "checks": check_cal}, indent=1))
        config.ERROR_RATES_FILE.write_text(json.dumps(out, indent=1))
        (ROOT / "eval_results.json").write_text(json.dumps({**out, "image_fusion": image_cfg,
                                                            "pixel_fusion": {k: v for k, v in pixel_cfg.items()
                                                                             if k in ("features", "coef", "t_ai",
                                                                                      "t_original", "fitted_on")}},
                                                           indent=1))
        (ROOT.parent / "docs" / "evaluation.md").write_text(evaluation_markdown(out, check_cal, image_cfg, pixel_cfg))
        print("wrote", config.FUSION_FILE, config.ERROR_RATES_FILE, "and docs/evaluation.md")


def _pct(x):
    return "n/a" if x is None else f"{100 * x:.1f}%"


def evaluation_markdown(out, check_cal, image_cfg, pixel_cfg) -> str:
    v = out["verdict"]
    loc = out["summary"]["localization"]
    thr = out["summary"]["threat_scan_on_clean_images"]
    L = ["# Vortex measured error rates", "",
         "Generated by `backend/scripts/evaluate.py fit --write`. Every number here was measured on the **test split**",
         "(30% of source photos). Vortex TraceNet was trained on a separate 40% (training split), and the fusion",
         "weights and every threshold were fitted on the remaining 30% (calibration split). The splits are made by",
         "source photo, so no test image shares a scene with a training or calibration image.", "",
         f"Dataset: {out['summary']['dataset']}.", "",
         "## Overall verdict", "",
         f"Test images: {v['test_images']} ({v['real']} genuine, {v['ai_edited']} AI-edited).", "",
         "| Measure | Value | 95% interval |", "|---|---|---|",
         f"| Genuine photos wrongly called AI or edited (false positive rate) | {_pct(v['false_positive_rate'])} | "
         f"{_pct(v['fpr_95ci'][0])} to {_pct(v['fpr_95ci'][1])} |",
         f"| AI-edited images wrongly cleared (false negative rate) | {_pct(v['false_negative_rate'])} | "
         f"{_pct(v['fnr_95ci'][0])} to {_pct(v['fnr_95ci'][1])} |",
         f"| Reported as inconclusive | {_pct(v['inconclusive_rate'])} | |",
         f"| Accuracy on the images it did decide | {_pct(v['accuracy_when_decided'])} | |",
         f"| Ranking quality (ROC AUC) | {v['auc']} | |", "",
         "An inconclusive answer is not counted as right or wrong above; it is reported separately so the",
         "tool never hides uncertainty behind a forced yes or no. If forced to answer yes or no at probability",
         f"0.5 instead: {json.dumps(v['forced_binary_at_0_5'])}.", "",
         "### By generator and saving condition", "",
         "| Generator | Saved as | Images | Flagged AI | Called original | Inconclusive |", "|---|---|---|---|---|---|"]
    for b in out["breakdown"]:
        g = "none (genuine)" if b["generator"] == "none" else b["generator"]
        L.append(f"| {g} | {b['condition']} | {b['n']} | {_pct(b['flagged_ai'])} | {_pct(b['called_original'])} | "
                 f"{_pct(b['inconclusive'])} |")
    L += ["", "## Region map (which pixels are AI-made)", "",
          f"Measured on a {loc['grid']} grid against the true edit masks.", "",
          "| Measure | Value |", "|---|---|",
          f"| Mean F1 of the red area against the true edited area | {loc['fused_mean_f1']} |",
          f"| Mean IoU | {loc['fused_mean_iou']} |",
          f"| Mean pixel AUC | {loc['fused_mean_pixel_auc']} |",
          f"| Share of a genuine photo painted red, before the verdict gate | {_pct(loc['real_images_mean_false_red_area'])} |",
          f"| Mean F1 of the red area as the app shows it (no red unless the verdict says AI) | {loc['fused_mean_f1_after_gate']} |",
          f"| AI-edited images whose edit is painted red with IoU at least 0.25, as the app shows it | {_pct(loc['edits_painted_red_iou_0_25_after_gate'])} |",
          f"| Share of a genuine photo painted red, after the verdict gate | {_pct(loc['real_images_mean_false_red_area_after_gate'])} |",
          f"| Genuine photos that still show some red, after the verdict gate | {_pct(loc['real_images_with_any_red_after_gate'])} |",
          "", "The app paints red only when the overall verdict says AI or edited. With a mixed verdict the same",
          "areas are listed as \"possible\" and painted yellow; with \"no AI traces\" nothing is painted.", "",
          "| Generator | Saved as | Images | F1 | IoU |", "|---|---|---|---|---|"]
    for b in loc["per_generator"]:
        L.append(f"| {b['generator']} | {b['condition']} | {b['n']} | {b['f1']} | {b['iou']} |")
    L += ["", "Pixel AUC of each single map (0.5 = no better than chance):", "",
          "| Map | Pixel AUC |", "|---|---|"]
    for k, x in loc["per_map_pixel_auc"].items():
        L.append(f"| {k} | {x} |")
    L += ["", "## Each check on its own", "",
          "\"Flag\" and \"pass\" levels for learned and statistical checks were fitted on the calibration split so",
          "that at most about 5% of genuine photos are flagged. Checks marked weak barely separated edited from",
          "genuine images, so the app shows their evidence but never counts them as a flag.", "",
          "| Check | AUC | Flags genuine photos | Flags AI-edited | Passes AI-edited | Status rule |",
          "|---|---|---|---|---|---|"]
    for cid, c in out["checks"].items():
        L.append(f"| {cid} | {c['auc']} | {_pct(c['flag_rate_on_real'])} | {_pct(c['flag_rate_on_ai'])} | "
                 f"{_pct(c['pass_rate_on_ai'])} | {c.get('status_rule', '')} |")
    L += ["", "## Hidden-threat scan on clean photos", "",
          f"Clean images scanned: {thr['clean_images']}. Steganography indicator raised on "
          f"{_pct(thr['stego_indicator_rate'])}; any medium-or-higher threat on {_pct(thr['any_medium_or_higher_threat_rate'])}.",
          "", f"Median analysis time on one CPU core: {out['summary']['median_runtime_s_cpu']:.1f} s per image.", "",
          "## What these numbers do not cover", "",
          "- Only local inpainting by four open models (LaMa, MAT, MI-GAN, latent diffusion) was tested. Commercial",
          "  editors (Meta AI, Gemini, Photoshop Generative Fill, phone \"magic eraser\" tools) were not in the test set,",
          "  so rates on them are not measured.",
          "- Fully generated images (text-to-image with no camera photo underneath) were not in the test set; the",
          "  published detectors NPR and SAFE target that case, with the published numbers listed in research.md.",
          "  They are shown in the report but do not decide the verdict, because on this set they gave some genuine",
          "  camera photos scores up to 1.0 (3 of 130 genuine photos scored above 0.5 on both).",
          "- `ldm_vae` images went through the whole diffusion autoencoder, so every pixel was regenerated, but only",
          "  the edited object is labelled; their region scores are shown per generator and kept out of the averages.",
          "- Vortex TraceNet was trained on separate photos edited by LaMa, MAT and MI-GAN only. Latent diffusion",
          "  (`ldm`, `ldm_vae`) was never shown to it, so those rows show how it copes with an unseen generator.",
          "- The test photos carry no AI metadata, so the provenance and visible-label rules are not measured here.",
          "  They are rules: a label that is present is strong evidence, an absent one proves nothing.",
          "- Copy-move was not in the test set; that check keeps its rule-based status.",
          "- The intervals are wide where the counts are small. More labelled data narrows them; see research.md.", ""]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["extract", "fit"])
    ap.add_argument("--data", required=True)
    ap.add_argument("--cache", required=True)
    ap.add_argument("--shard", default="0/1")
    ap.add_argument("--target-fpr", type=float, default=0.05)
    ap.add_argument("--target-fnr", type=float, default=0.10)
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()
    extract(args) if args.stage == "extract" else fit(args)


if __name__ == "__main__":
    main()
