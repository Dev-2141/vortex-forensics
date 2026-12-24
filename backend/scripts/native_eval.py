#!/usr/bin/env python3
"""Vortex eval v2: whole phone and camera photos at native resolution.

The v1 set (build_eval_set.py) used 1024x1024 crops with large edits (3-20% of the crop).
Real cases look different: a whole photo of several megapixels where an AI eraser
removed one object (0.5-6% of the frame). This script builds that case and fits the
detector-v2 decision (TraceNet at native resolution + vortex/detectors/tracenet_features.py).

Per source photo (only photos outside TraceNet's training split, see vortex/evalsplit.py):
  real_orig  the camera file exactly as published
  real_q92   the same pixels re-saved at JPEG quality 92 with the EXIF kept (an edit with no AI)
  lama_q92   one object-sized region removed by LaMa at native resolution, saved like real_q92
  real_wa / lama_wa   WhatsApp-style copies of real_q92 / lama_q92 (1600 px long side, quality 75, no EXIF)

Steps (IOPaint environment, see build_eval_set.py):
  python scripts/native_eval.py build   --photos ../mei/jpg --out ../evalnative --n 90
  python scripts/native_eval.py extract --data ../evalnative
  python scripts/native_eval.py fit     --data ../evalnative --write
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from vortex.evalsplit import split_of  # noqa: E402

# photos used for the app's own example images are kept out so the examples are not test data
EXCLUDE = {"Google Pixel 2.jpg", "Apple iPhone 4S.jpg", "Apple iPhone 5.jpg"}
SKIP_WORDS = ("via", "after", "edited", "photoshop", "lightroom", "gimp", "picasa", "scan", "thumbnail", "flir",
              "panorama", "cardboard")


def object_mask(h: int, w: int, rng: random.Random) -> np.ndarray:
    """One object-like blob covering 0.5-6% of the frame."""
    import cv2
    m = np.zeros((h, w), np.uint8)
    target = rng.uniform(0.005, 0.06) * h * w
    cx, cy = rng.uniform(0.15, 0.85) * w, rng.uniform(0.15, 0.85) * h
    side = np.sqrt(target)
    while m.sum() / 255 < target:
        if rng.random() < 0.6:
            ax, ay = int(rng.uniform(0.25, 0.7) * side), int(rng.uniform(0.25, 0.7) * side)
            cv2.ellipse(m, (int(cx + rng.gauss(0, side * 0.3)), int(cy + rng.gauss(0, side * 0.3))), (ax, ay),
                        rng.uniform(0, 180), 0, 360, 255, -1)
        else:
            pts = [(int(cx + rng.gauss(0, side * 0.45)), int(cy + rng.gauss(0, side * 0.45))) for _ in range(rng.randint(4, 8))]
            cv2.fillPoly(m, [cv2.convexHull(np.array(pts, np.int32))], 255)
    return cv2.dilate(m, np.ones((9, 9), np.uint8))


def whatsapp(rgb: np.ndarray) -> Image.Image:
    im = Image.fromarray(rgb)
    im.thumbnail((1600, 1600), Image.LANCZOS)
    return im


def build(a):
    import cv2
    import torch
    from iopaint.model_manager import ModelManager
    from iopaint.schema import HDStrategy, InpaintRequest
    torch.set_num_threads(4)
    out = Path(a.out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    (out / "masks").mkdir(parents=True, exist_ok=True)
    photos = []
    for p in sorted(Path(a.photos).glob("*.jp*g")) + sorted(Path(a.photos).glob("*.JP*G")):
        low = p.name.lower()
        if p.name in EXCLUDE or any(w in low for w in SKIP_WORDS):
            continue
        pid = hashlib.sha1(p.name.encode()).hexdigest()[:10]
        if split_of(pid) == "train":
            continue
        try:
            with Image.open(p) as im:
                if im.mode != "RGB" or im.width * im.height < 1_500_000 or not im.getexif().get(271):
                    continue
        except Exception:
            continue
        photos.append((p, pid))
    rng = random.Random(7)
    rng.shuffle(photos)
    photos = photos[: a.n]
    print(f"{len(photos)} photos", flush=True)
    mm = ModelManager(name="lama", device="cpu")
    req = InpaintRequest(hd_strategy=HDStrategy.CROP, hd_strategy_crop_margin=196, hd_strategy_crop_trigger_size=800,
                         hd_strategy_resize_limit=2048)
    mf_path = out / "manifest.jsonl"
    done = {json.loads(l)["photo_id"] for l in mf_path.read_text().splitlines()} if mf_path.exists() else set()
    mf = open(mf_path, "a")
    for i, (p, pid) in enumerate(photos):
        if pid in done:
            continue
        im = Image.open(p)
        exif = im.getexif()
        rgb = np.array(im.convert("RGB"))
        h, w = rgb.shape[:2]
        mask = object_mask(h, w, random.Random(f"7-{pid}"))
        res = cv2.cvtColor(mm(rgb.copy(), mask.copy(), req).astype(np.uint8), cv2.COLOR_BGR2RGB)
        fake = np.where((mask > 127)[..., None], res, rgb).astype(np.uint8)
        split = split_of(pid)
        recs = []
        (out / "images" / f"{pid}_real_orig.jpg").write_bytes(p.read_bytes())
        recs.append(("real_orig", 0, None))
        Image.fromarray(rgb).save(out / "images" / f"{pid}_real_q92.jpg", quality=92, exif=exif.tobytes())
        recs.append(("real_q92", 0, None))
        Image.fromarray(fake).save(out / "images" / f"{pid}_lama_q92.jpg", quality=92, exif=exif.tobytes())
        cv2.imwrite(str(out / "masks" / f"{pid}_lama_q92.png"), mask)
        recs.append(("lama_q92", 1, f"masks/{pid}_lama_q92.png"))
        whatsapp(rgb).save(out / "images" / f"{pid}_real_wa.jpg", quality=75)
        recs.append(("real_wa", 0, None))
        wf = whatsapp(fake)
        wf.save(out / "images" / f"{pid}_lama_wa.jpg", quality=75)
        wm = cv2.resize(mask, wf.size, interpolation=cv2.INTER_NEAREST)
        cv2.imwrite(str(out / "masks" / f"{pid}_lama_wa.png"), wm)
        recs.append(("lama_wa", 1, f"masks/{pid}_lama_wa.png"))
        for kind, label, mpath in recs:
            mf.write(json.dumps({"photo": p.name, "photo_id": pid, "split": split, "kind": kind, "label": label,
                                 "file": f"images/{pid}_{kind}.jpg", "mask": mpath,
                                 "mask_fraction": float((mask > 127).mean()) if label else None,
                                 "size": [w, h]}) + "\n")
        mf.flush()
        print(f"[{i + 1}/{len(photos)}] {p.name} {w}x{h} mask {(mask > 127).mean():.3f} ({split})", flush=True)


class OnnxTraceNet:
    """predict_q with the exported ONNX model (scripts/export_onnx.py): the same tiles and the same
    numbers as TraceNetDetector.predict_q (checked to 1e-6), about five times faster on a CPU."""

    def __init__(self, path: str):
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads = int(__import__("os").environ.get("THREADS", "4"))
        self.s = ort.InferenceSession(path, o, providers=["CPUExecutionProvider"])

    def predict_q(self, img: np.ndarray, tile: int = 1024, margin: int = 64) -> np.ndarray:
        S = 4
        h, w = img.shape[:2]
        out = np.zeros(((h + S - 1) // S, (w + S - 1) // S), np.float32)
        for y0 in range(0, h, tile):
            for x0 in range(0, w, tile):
                ya, xa = max(0, y0 - margin), max(0, x0 - margin)
                yb, xb = min(h, y0 + tile + margin), min(w, x0 + tile + margin)
                x = np.ascontiguousarray(img[ya:yb, xa:xb].transpose(2, 0, 1)[None], dtype=np.float32)
                p = self.s.run(None, {"image": x})[0][0]
                oy, ox = (y0 - ya) // S, (x0 - xa) // S
                ty, tx = (min(y0 + tile, h) - y0 + S - 1) // S, (min(x0 + tile, w) - x0 + S - 1) // S
                blk = p[oy:oy + ty, ox:ox + tx]
                out[y0 // S:y0 // S + blk.shape[0], x0 // S:x0 // S + blk.shape[1]] = blk
        return out


def extract(a):
    import torch
    from vortex.detectors.tracenet import TraceNetDetector
    from vortex.detectors.tracenet_features import blur, image_features
    torch.set_num_threads(4)
    data = Path(a.data)
    det = OnnxTraceNet(a.onnx) if a.onnx else (TraceNetDetector(Path(a.weights)) if a.weights else TraceNetDetector())
    cache = data / a.cache
    done = {json.loads(l)["file"] for l in cache.read_text().splitlines()} if cache.exists() else set()
    out = open(cache, "a")
    recs = [json.loads(l) for l in (data / "manifest.jsonl").read_text().splitlines()]
    for i, r in enumerate(recs):
        if r["file"] in done or (a.only_shared and not r["kind"].endswith("_wa")) or r["split"] not in a.splits.split(","):
            continue
        b = (data / r["file"]).read_bytes()
        rgb = np.array(Image.open(data / r["file"]).convert("RGB"))
        q = det.predict_q(rgb)
        f = image_features(q, rgb, len(b))
        loc = None
        if r["mask"]:
            m = np.array(Image.open(data / r["mask"])) > 127
            hs, ws = q.shape
            mq = np.array(Image.fromarray(m.astype(np.uint8) * 255).resize((ws, hs), Image.NEAREST)) > 127
            s2 = blur(q, 2.0) >= 0.6
            tp = float((s2 & mq).sum())
            f1 = 2 * tp / max(1.0, float(s2.sum() + mq.sum()))
            loc = {"in_mean": float(q[mq].mean()), "out_mean": float(q[~mq].mean()),
                   "out_p99": float(np.percentile(q[~mq], 99)), "f1_s2_0_6": f1,
                   "iou_s2_0_6": tp / max(1.0, float((s2 | mq).sum()))}
        out.write(json.dumps({**r, "features": f, "loc": loc}) + "\n")
        out.flush()
        print(f"[{i + 1}/{len(recs)}] {r['file']} p99={f['p99']:.3f} blob={f['blob_strength']:.3f}", flush=True)


def fit(a):
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    from vortex.detectors.tracenet_features import FEATURES, vector
    data = Path(a.data)
    items = list({it["file"]: it for it in (json.loads(l) for l in (data / a.cache).read_text().splitlines())}.values())
    cal = [it for it in items if it["split"] == "calib"]
    test = [it for it in items if it["split"] == "test"]
    # Two groups, each with its own model and thresholds: camera files (camera make in EXIF) and shared
    # copies with no camera metadata (in this set: the WhatsApp-style copies). One shared model let a quarter
    # of genuine WhatsApp copies be called AI, because recompression looks like the traces TraceNet reads.
    def group(it):
        return "shared" if it["kind"].endswith("_wa") else "camera"
    groups = ["camera", "shared"] if a.by_group else ["all"]
    if not a.by_group:
        group = lambda it: "all"  # noqa: E731
    models = {}
    for g in groups:
        gc = [it for it in cal if group(it) == g]
        Xc = np.array([vector(it["features"]) for it in gc])
        yc = np.array([it["label"] for it in gc])
        G = np.array([it.get("group", it["photo_id"]) for it in gc])
        bpp = np.array([it["features"]["bits_per_pixel"] for it in gc])
        m = _fit_group(Xc, yc, G, a.target_fpr, a.target_fnr, bpp, a.model)
        pc = m["oof"]
        lab_c = np.where(pc >= m["t_high"], "ai", np.where(pc <= m["t_low"], "orig", "inc"))
        print(f"[calibration, out-of-fold] group {g}: FPR {(lab_c[yc == 0] == 'ai').mean():.3f} "
              f"FNR {(lab_c[yc == 1] == 'orig').mean():.3f} inconclusive {(lab_c == 'inc').mean():.3f}", file=sys.stderr)
        m["bpp_range"] = [round(float(bpp.min()), 4), round(float(bpp.max()), 4)]
        m["n_cal"] = len(gc)
        models[g] = m

    def prob(it):
        return float(_prob(models[group(it)], np.array([vector(it["features"])]))[0])
    pt = np.array([prob(it) for it in test])
    yt = np.array([it["label"] for it in test])
    th = np.array([models[group(it)]["t_high"] for it in test])
    tl = np.array([models[group(it)]["t_low"] for it in test])
    lab = np.where(pt >= th, "ai", np.where(pt <= tl, "orig", "inc"))
    outside = np.array([not (models[group(it)]["bpp_range"][0] <= it["features"]["bits_per_pixel"] <=
                             models[group(it)]["bpp_range"][1]) for it in test])
    lab[outside] = "inc"  # the app gives no verdict outside the calibrated range either
    print(f"test images outside the calibrated compression range: {int(outside.sum())}", file=sys.stderr)
    t_low, t_high = models[groups[0]]["t_low"], models[groups[0]]["t_high"]
    rng = np.random.default_rng(0)

    def rates(sel):
        y, l = yt[sel], lab[sel]
        real, ai = y == 0, y == 1
        return {"n": int(sel.sum()), "n_real": int(real.sum()), "n_ai": int(ai.sum()),
                "false_positive_rate": round(float((l[real] == "ai").mean()), 4) if real.any() else None,
                "false_negative_rate": round(float((l[ai] == "orig").mean()), 4) if ai.any() else None,
                "inconclusive_rate": round(float((l == "inc").mean()), 4),
                "ai_flagged_rate": round(float((l[ai] == "ai").mean()), 4) if ai.any() else None,
                "real_cleared_rate": round(float((l[real] == "orig").mean()), 4) if real.any() else None}

    def ci(stat, sel_real):
        idx = np.where(sel_real)[0]
        vals = []
        for _ in range(2000):
            s = rng.choice(idx, len(idx))
            vals.append(stat(s))
        return [round(float(np.quantile(vals, 0.025)), 4), round(float(np.quantile(vals, 0.975)), 4)]
    allsel = np.ones(len(yt), bool)
    summary = rates(allsel)
    summary["auc"] = round(float(roc_auc_score(yt, pt)), 4)
    summary["fpr_95ci"] = ci(lambda s: (lab[s] == "ai").mean(), yt == 0)
    summary["fnr_95ci"] = ci(lambda s: (lab[s] == "orig").mean(), yt == 1)
    summary["thresholds"] = {"no_ai_below": round(t_low, 4), "ai_above": round(t_high, 4)}
    if a.by_group:
        summary["thresholds_by_group"] = {g: {"no_ai_below": round(m["t_low"], 4), "ai_above": round(m["t_high"], 4)}
                                          for g, m in models.items()}
        summary["by_group"] = {g: rates(np.array([group(it) == g for it in test])) for g in groups}
    kinds = sorted({it["kind"] for it in test})
    by_kind = {k: rates(np.array([it["kind"] == k for it in test])) for k in kinds}
    for k in kinds:
        sel = np.array([it["kind"] == k for it in test])
        by_kind[k]["mean_probability"] = round(float(pt[sel].mean()), 4)
    # distributions for the app's graphs (test split only)
    bins = np.linspace(0, 1, 21)
    hist = {"bins": bins.round(2).tolist(),
            "real": np.histogram(pt[yt == 0], bins)[0].tolist(), "ai_edited": np.histogram(pt[yt == 1], bins)[0].tolist()}
    order = np.argsort(-pt)
    tp = np.cumsum(yt[order] == 1) / max(1, (yt == 1).sum())
    fp = np.cumsum(yt[order] == 0) / max(1, (yt == 0).sum())
    roc = [[0.0, 0.0]] + [[round(float(x), 4), round(float(y), 4)] for x, y in zip(fp, tp)]
    loc = [it["loc"] for it in test if it["loc"]]
    localization = {"edits": len(loc),
                    "mean_inside_edit": round(float(np.mean([l["in_mean"] for l in loc])), 4),
                    "mean_outside_edit": round(float(np.mean([l["out_mean"] for l in loc])), 4),
                    "edits_inside_above_outside_p99": round(float(np.mean([l["in_mean"] > l["out_p99"] for l in loc])), 4),
                    "mean_f1_red_area_vs_true_edit": round(float(np.mean([l["f1_s2_0_6"] for l in loc])), 4),
                    "mean_iou_red_area_vs_true_edit": round(float(np.mean([l["iou_s2_0_6"] for l in loc])), 4)}
    photos_test = len({it["photo_id"] for it in test})
    gens = sorted({it.get("generator", "lama") for it in items if it["label"]})
    unseen = sorted({it.get("generator") for it in items if it.get("unseen_generator")})
    sources = sorted({it.get("source", "mei") for it in items})
    corpora = {"mei": "metadata-extractor-images", "digicam": "digicam_corpus (CC0)"}
    result = {
        "name": a.name,
        "dataset": (f"{a.dataset}: {len({it['photo_id'] for it in items})} whole camera and phone photos from "
                    f"{' and '.join(corpora.get(x, x) for x in sources)} (none used to train TraceNet); per photo the "
                    f"original file, a quality-92 re-save, one object-sized region (0.5-6% of the frame) removed by "
                    f"one AI inpainting model ({', '.join(gens)}) at native resolution, and WhatsApp-style copies "
                    f"(1600 px, quality 75) of both."
                    + (f" {', '.join(unseen)} were never shown to TraceNet in training." if unseen else "")),
        "fitted_on": f"{len(cal)} calibration images from {len({it['photo_id'] for it in cal})} photos",
        "measured_on": f"{len(test)} test images from {photos_test} other photos",
        "verdict": summary, "by_kind": by_kind, "histogram": hist, "roc": roc, "localization": localization,
        "not_measured": ["Edits by commercial apps (Google Magic Eraser, Samsung Object Eraser, Meta AI, Gemini, "
                         "Photoshop Generative Fill): no such files were available. Pairs of your own original and "
                         "AI-edited photos would allow measuring them.",
                         "Pictures generated from a text prompt (Midjourney, DALL-E, Imagen, Flux, Meta AI): no such "
                         "model or dataset could be downloaded where Vortex was built.",
                         "Photos from cameras that are not in the two collections."],
    }
    def wjson(m):
        body = ({"model": "trees", **m["trees"]} if m["kind"] == "trees" else
                {"model": "logistic", "coef": m["coef"].tolist(), "intercept": m["intercept"]})
        return {"mean": m["mean"].tolist(), "scale": m["scale"].tolist(), **body,
                "t_low": round(m["t_low"], 4), "t_high": round(m["t_high"], 4),
                # files whose compression lies outside what calibration saw (PNG, TIFF, very heavy JPEG) get no verdict
                "bpp_range": m["bpp_range"]}
    first = models[groups[0]]
    weights = {"features": FEATURES, **wjson(first), "fitted_on": result["fitted_on"], "tile": 1024, "margin": 64}
    if a.by_group:
        weights["groups"] = {g: {**wjson(m), "fitted_on": f"{m['n_cal']} calibration images"} for g, m in models.items()}
        weights["group_rule"] = ("camera: the file has a camera make in its EXIF; shared: it has none (messaging-app "
                                 "and social-media copies, screenshots, exports). In the test set the shared group is the "
                                 "WhatsApp-style copies.")
    print(json.dumps({"verdict": summary, "by_kind": by_kind, "localization": localization}, indent=1))
    if a.write:
        root = Path(__file__).resolve().parent.parent
        (root / "vortex" / a.out).write_text(json.dumps({"weights": weights, "measured": result}, indent=1))
        print("wrote vortex/" + a.out)


def apply(a):
    """Apply an already fitted detector file, unchanged, to a feature cache (a before-and-after check). A grouped
    detector (v3 on) uses each file's group and gives no verdict outside its calibrated compression range,
    exactly as the app does."""
    from sklearn.metrics import roc_auc_score
    from vortex.detectors.tracenet_features import vector
    W = json.loads(Path(a.detector).read_text())["weights"]
    items = list({it["file"]: it for it in (json.loads(l) for l in (Path(a.data) / a.cache).read_text().splitlines())}.values())
    items = [it for it in items if it["split"] in a.splits.split(",")]

    def model(it):
        if "groups" in W:
            return W["groups"]["shared" if it["kind"].endswith("_wa") else "camera"]
        return W
    p, lab = [], []
    for it in items:
        m = model(it)
        z = (vector(it["features"]) - np.array(m["mean"])) / np.array(m["scale"])
        pr = float(1 / (1 + np.exp(-(z @ np.array(m["coef"]) + m["intercept"]))))
        l = "ai" if pr >= m["t_high"] else "orig" if pr <= m["t_low"] else "inc"
        r = m.get("bpp_range")
        if r and not (r[0] <= it["features"]["bits_per_pixel"] <= r[1]):
            l = "inc"
        p.append(pr)
        lab.append(l)
    p, lab = np.array(p), np.array(lab)
    y = np.array([it["label"] for it in items])

    def row(sel):
        real, ai = sel & (y == 0), sel & (y == 1)
        return {"n": int(sel.sum()),
                "fpr": round(float((lab[real] == "ai").mean()), 4) if real.any() else None,
                "fnr": round(float((lab[ai] == "orig").mean()), 4) if ai.any() else None,
                "inconclusive": round(float((lab[sel] == "inc").mean()), 4),
                "ai_flagged": round(float((lab[ai] == "ai").mean()), 4) if ai.any() else None}
    grp = np.array(["shared" if it["kind"].endswith("_wa") else "camera" for it in items])
    gen = np.array([it.get("generator", "none") for it in items])
    res = {"all": {**row(np.ones(len(y), bool)), "auc": round(float(roc_auc_score(y, p)), 4)},
           "by_group": {g: {**row((grp == g)), "auc": round(float(roc_auc_score(y[grp == g], p[grp == g])), 4)}
                        for g in ("camera", "shared")},
           "by_generator": {g: row(gen == g) for g in sorted(set(gen) - {"none"})},
           "soft_edge_edits": row(np.array([bool(it.get("soft_edge")) for it in items])),
           "by_kind": {k: row(np.array([it["kind"] == k for it in items])) for k in sorted({it["kind"] for it in items})}}
    print(json.dumps(res, indent=1))
    if a.save:
        Path(a.save).write_text(json.dumps(res, indent=1))


def _make(kind):
    from sklearn.ensemble import HistGradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression
    if kind == "trees":
        return HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=150, l2_regularization=1.0,
                                              min_samples_leaf=20, random_state=0)
    return LogisticRegression(C=0.5, max_iter=3000, class_weight="balanced")


def _trees_json(m):
    """A fitted HistGradientBoostingClassifier as plain arrays, so the app and the backend score it with a few
    lines of code: p = sigmoid(base + sum of one leaf value per tree)."""
    out = []
    for (pred,) in m._predictors:
        n = pred.nodes
        # e: for a leaf its value; for an inner node the sample-weighted mean of the leaves below it. The changes
        # of e along a photo's path, summed per feature, split its score among the features exactly (they add
        # up to the score), which is what the app's "what pushed the score" list shows.
        e = np.array(n["value"], dtype=np.float64)

        def fill(i):
            if n["is_leaf"][i]:
                return e[i], float(n["count"][i])
            (vl, cl), (vr, cr) = fill(n["left"][i]), fill(n["right"][i])
            e[i] = (vl * cl + vr * cr) / max(cl + cr, 1.0)
            return e[i], cl + cr
        fill(0)
        out.append({"f": n["feature_idx"].astype(int).tolist(), "t": [float(x) for x in n["num_threshold"]],
                    "l": n["left"].astype(int).tolist(), "r": n["right"].astype(int).tolist(),
                    "leaf": n["is_leaf"].astype(int).tolist(), "e": [float(x) for x in e]})
    return {"base": float(np.ravel(m._baseline_prediction)[0]), "trees": out}


def trees_prob(spec, z):
    """Score one standardised feature vector with exported trees (as backend/vortex/checks/ai_models.py and
    frontend/src/lib/tracenet.ts do)."""
    s = spec["base"]
    for t in spec["trees"]:
        i = 0
        while not t["leaf"][i]:
            i = t["l"][i] if z[t["f"][i]] <= t["t"][i] else t["r"][i]
        s += t["e"][i]
    return 1 / (1 + np.exp(-s))


def _fit_group(X, y, groups, target_fpr, target_fnr, bpp, kind="lr"):
    """One group's model, with thresholds from out-of-fold probabilities (5 folds by camera group, so no camera
    model sits on both sides)."""
    from sklearn.model_selection import GroupKFold
    mean, scale = X.mean(0), X.std(0) + 1e-6
    m = _make(kind).fit((X - mean) / scale, y)
    pc = np.zeros(len(y))
    for tr, va in GroupKFold(n_splits=5).split(X, y, groups):
        mu, sc = X[tr].mean(0), X[tr].std(0) + 1e-6
        pc[va] = _make(kind).fit((X[tr] - mu) / sc, y[tr]).predict_proba((X[va] - mu) / sc)[:, 1]
    t_high = float(np.quantile(pc[y == 0], 1 - target_fpr))
    t_low = float(np.quantile(pc[y == 1], target_fnr))
    if t_low > t_high:
        t_low = t_high = (t_low + t_high) / 2
    out = {"mean": mean, "scale": scale, "t_low": t_low, "t_high": t_high, "kind": kind, "sk": m,
           "bpp_range": [float(bpp.min()), float(bpp.max())], "oof": pc}
    if kind == "trees":
        out["trees"] = _trees_json(m)
    else:
        out["coef"], out["intercept"] = m.coef_[0], float(m.intercept_[0])
    return out


def _prob(m, X):
    return m["sk"].predict_proba((X - m["mean"]) / m["scale"])[:, 1]


def cv(a):
    """Grouped cross-validation over the calibration AND test splits together: each image is judged by a
    model (and thresholds) fitted without any photo of its camera group. Twice the photos of the fixed test
    split, so the error rates are steadier; the fixed split (fit) stays the before-and-after comparison."""
    from sklearn.metrics import roc_auc_score
    from sklearn.model_selection import GroupKFold
    from vortex.detectors.tracenet_features import vector
    data = Path(a.data)
    items = list({it["file"]: it for it in (json.loads(l) for l in (data / a.cache).read_text().splitlines())}.values())
    items = [it for it in items if it["split"] in ("calib", "test")]
    grp = np.array(["shared" if it["kind"].endswith("_wa") else "camera" for it in items])
    X = np.array([vector(it["features"]) for it in items])
    y = np.array([it["label"] for it in items])
    G = np.array([it.get("group", it["photo_id"]) for it in items])
    bpp = np.array([it["features"]["bits_per_pixel"] for it in items])
    p = np.zeros(len(y))
    lab = np.array(["inc"] * len(y), dtype=object)
    for tr, te in GroupKFold(n_splits=5).split(X, y, G):
        for g in ("camera", "shared"):
            t1, t2 = tr[grp[tr] == g], te[grp[te] == g]
            m = _fit_group(X[t1], y[t1], G[t1], a.target_fpr, a.target_fnr, bpp[t1], a.model)
            p[t2] = _prob(m, X[t2])
            l = np.where(p[t2] >= m["t_high"], "ai", np.where(p[t2] <= m["t_low"], "orig", "inc"))
            out = (bpp[t2] < m["bpp_range"][0]) | (bpp[t2] > m["bpp_range"][1])
            l[out] = "inc"
            lab[t2] = l

    def row(sel):
        real, ai = sel & (y == 0), sel & (y == 1)
        return {"n": int(sel.sum()), "n_photos": len({items[i]["photo_id"] for i in np.where(sel)[0]}),
                "false_positive_rate": round(float((lab[real] == "ai").mean()), 4) if real.any() else None,
                "false_negative_rate": round(float((lab[ai] == "orig").mean()), 4) if ai.any() else None,
                "inconclusive_rate": round(float((lab[sel] == "inc").mean()), 4),
                "ai_flagged_rate": round(float((lab[ai] == "ai").mean()), 4) if ai.any() else None,
                "real_cleared_rate": round(float((lab[real] == "orig").mean()), 4) if real.any() else None}
    gen = np.array([it.get("generator", "none") for it in items])
    # 95% intervals by resampling whole photos (the images of one photo are not independent)
    pid = np.array([it["photo_id"] for it in items])
    photos_ = np.unique(pid)
    idx_of = {u: np.where(pid == u)[0] for u in photos_}
    rng = np.random.default_rng(0)
    boot = {"fpr": [], "fnr": [], "inc": []}
    for _ in range(1000):
        ii = np.concatenate([idx_of[u] for u in rng.choice(photos_, len(photos_))])
        yy, ll = y[ii], lab[ii]
        boot["fpr"].append((ll[yy == 0] == "ai").mean())
        boot["fnr"].append((ll[yy == 1] == "orig").mean())
        boot["inc"].append((ll == "inc").mean())
    ci = {k + "_95ci": [round(float(np.quantile(v, 0.025)), 4), round(float(np.quantile(v, 0.975)), 4)]
          for k, v in boot.items()}
    res = {"all": {**row(np.ones(len(y), bool)), "auc": round(float(roc_auc_score(y, p)), 4), **ci},
           "by_group": {g: row(grp == g) for g in ("camera", "shared")},
           "by_generator": {g: row(gen == g) for g in sorted(set(gen) - {"none"})},
           "soft_edge_edits": row(np.array([bool(it.get("soft_edge")) for it in items]))}
    print(json.dumps(res, indent=1))
    if a.save:
        Path(a.save).write_text(json.dumps(res, indent=1))
    if a.write:
        ship(a, items, X, y, G, grp, bpp, p, lab, res, row)


def ship(a, items, X, y, G, grp, bpp, p, lab, res, row):
    """Fit the detector the app uses on ALL calibration and test photos, and attach the cross-validated error
    rates (every image judged by models fitted without its camera group) as its measured results."""
    from vortex.detectors.tracenet_features import FEATURES
    models = {}
    for g in ("camera", "shared"):
        s_ = grp == g
        m = _fit_group(X[s_], y[s_], G[s_], a.target_fpr, a.target_fnr, bpp[s_], a.model)
        m["bpp_range"] = [round(float(bpp[s_].min()), 4), round(float(bpp[s_].max()), 4)]
        m["n_cal"] = int(s_.sum())
        models[g] = m
        # the exported arrays must give the same probabilities as scikit-learn
        if a.model == "trees":
            zz = (X[s_][:50] - m["mean"]) / m["scale"]
            d = max(abs(trees_prob(m["trees"], z) - q) for z, q in zip(zz, _prob(m, X[s_][:50])))
            assert d < 1e-6, d
    n_photos = len({it["photo_id"] for it in items})
    verdict = {**{k: v for k, v in res["all"].items() if k != "n_photos"},
               "n_real": int((y == 0).sum()), "n_ai": int((y == 1).sum()),
               "thresholds": {"no_ai_below": round(models["camera"]["t_low"], 4), "ai_above": round(models["camera"]["t_high"], 4)},
               "thresholds_by_group": {g: {"no_ai_below": round(m["t_low"], 4), "ai_above": round(m["t_high"], 4)}
                                       for g, m in models.items()},
               "by_group": {g: {**row(grp == g), "n_real": int(((grp == g) & (y == 0)).sum()),
                                "n_ai": int(((grp == g) & (y == 1)).sum())} for g in ("camera", "shared")}}
    kinds = sorted({it["kind"] for it in items})
    kind_arr = np.array([it["kind"] for it in items])
    by_kind = {k: {**row(kind_arr == k), "n_real": int(((kind_arr == k) & (y == 0)).sum()),
                   "n_ai": int(((kind_arr == k) & (y == 1)).sum()),
                   "mean_probability": round(float(p[kind_arr == k].mean()), 4)} for k in kinds}
    bins = np.linspace(0, 1, 21)
    hist = {"bins": bins.round(2).tolist(), "real": np.histogram(p[y == 0], bins)[0].tolist(),
            "ai_edited": np.histogram(p[y == 1], bins)[0].tolist()}
    order = np.argsort(-p)
    tp = np.cumsum(y[order] == 1) / max(1, (y == 1).sum())
    fp = np.cumsum(y[order] == 0) / max(1, (y == 0).sum())
    roc = [[0.0, 0.0]] + [[round(float(u), 4), round(float(v), 4)] for u, v in zip(fp, tp)][:: max(1, len(fp) // 400)] + [[1.0, 1.0]]
    loc = [it["loc"] for it in items if it.get("loc")]
    localization = {"edits": len(loc),
                    "mean_inside_edit": round(float(np.mean([l["in_mean"] for l in loc])), 4),
                    "mean_outside_edit": round(float(np.mean([l["out_mean"] for l in loc])), 4),
                    "edits_inside_above_outside_p99": round(float(np.mean([l["in_mean"] > l["out_p99"] for l in loc])), 4),
                    "mean_f1_red_area_vs_true_edit": round(float(np.mean([l["f1_s2_0_6"] for l in loc])), 4),
                    "mean_iou_red_area_vs_true_edit": round(float(np.mean([l["iou_s2_0_6"] for l in loc])), 4)}
    gens = sorted({it.get("generator") for it in items if it["label"]})
    measured = {
        "name": a.name,
        "dataset": (f"{a.dataset}: {n_photos} whole camera and phone photos from metadata-extractor-images and "
                    f"digicam_corpus (CC0), none used to train TraceNet; per photo the original file, a quality-92 "
                    f"re-save and two object-sized regions (0.5-6% of the frame) removed by AI inpainting models "
                    f"({', '.join(gens)}), half of the second ones pasted back with a soft edge, plus WhatsApp-style "
                    f"copies (1600 px, quality 75) of each. ZITS was never shown to TraceNet in training."),
        "protocol": ("5-fold cross-validation grouped by camera: every image was judged by a model and thresholds "
                     "fitted without any photo from its camera model, so the rates are for cameras the detector has "
                     "not seen. The detector the app uses is then fitted on all of these photos. The model type "
                     "(gradient-boosted trees) was chosen among three standard ones on this same cross-validation, "
                     "so the rates may be slightly optimistic."),
        "fitted_on": f"{len(items)} images from {n_photos} photos (all calibration and test photos)",
        "measured_on": f"{len(items)} images from {n_photos} photos, by cross-validation grouped by camera",
        "verdict": verdict, "by_kind": by_kind, "histogram": hist, "roc": roc, "localization": localization,
        "by_generator": res["by_generator"], "soft_edge_edits": res["soft_edge_edits"],
        "not_measured": ["Edits by commercial apps (Google Magic Eraser, Samsung Object Eraser, Meta AI, Gemini, "
                         "Photoshop Generative Fill): no such files were available. Pairs of your own original and "
                         "AI-edited photos would allow measuring them.",
                         "Pictures generated from a text prompt (Midjourney, DALL-E, Imagen, Flux, Meta AI): no such "
                         "model or dataset could be downloaded where Vortex was built.",
                         "Photos from cameras that are not in the two collections."],
    }

    def wjson(m):
        body = ({"model": "trees", **m["trees"]} if m["kind"] == "trees" else
                {"model": "logistic", "coef": m["coef"].tolist(), "intercept": m["intercept"]})
        return {"mean": m["mean"].tolist(), "scale": m["scale"].tolist(), **body,
                "t_low": round(m["t_low"], 4), "t_high": round(m["t_high"], 4), "bpp_range": m["bpp_range"],
                "fitted_on": f"{m['n_cal']} images"}
    weights = {"features": FEATURES, **wjson(models["camera"]), "fitted_on": measured["fitted_on"],
               "tile": 1024, "margin": 64, "tracenet": a.tracenet,
               "groups": {g: wjson(m) for g, m in models.items()},
               "group_rule": ("camera: the file has a camera make in its EXIF; shared: it has none (messaging-app and "
                              "social-media copies, screenshots, exports). In the test set the shared group is the "
                              "WhatsApp-style copies.")}
    root = Path(__file__).resolve().parent.parent
    (root / "vortex" / a.write).write_text(json.dumps({"weights": weights, "measured": measured}, indent=1))
    print("wrote vortex/" + a.write, file=sys.stderr)


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build")
    b.add_argument("--photos", required=True)
    b.add_argument("--out", required=True)
    b.add_argument("--n", type=int, default=90)
    e = sub.add_parser("extract")
    e.add_argument("--data", required=True)
    e.add_argument("--weights", default=None, help="TraceNet weights file (default: vortex/weights/tracenet.pt)")
    e.add_argument("--cache", default="features.jsonl")
    e.add_argument("--onnx", default=None, help="run the exported ONNX model instead of PyTorch (faster)")
    e.add_argument("--only-shared", action="store_true", help="only the WhatsApp-style copies")
    e.add_argument("--splits", default="calib,test,train")
    f = sub.add_parser("fit")
    f.add_argument("--data", required=True)
    f.add_argument("--write", action="store_true")
    f.add_argument("--target-fpr", type=float, default=0.05)
    f.add_argument("--target-fnr", type=float, default=0.10)
    f.add_argument("--name", default="Vortex detector v2 (TraceNet at native resolution)")
    f.add_argument("--dataset", default="Vortex eval v2")
    f.add_argument("--out", default="detector_v2.json")
    f.add_argument("--cache", default="features.jsonl")
    f.add_argument("--model", choices=["lr", "trees"], default="lr")
    f.add_argument("--by-group", action="store_true", help="separate model and thresholds for files with no camera EXIF")
    c = sub.add_parser("cv")
    c.add_argument("--data", required=True)
    c.add_argument("--cache", default="features.jsonl")
    c.add_argument("--target-fpr", type=float, default=0.05)
    c.add_argument("--target-fnr", type=float, default=0.10)
    c.add_argument("--save", default=None)
    c.add_argument("--model", choices=["lr", "trees"], default="lr")
    c.add_argument("--write", default=None, help="also fit on all photos and write vortex/<this file>")
    c.add_argument("--name", default="Vortex detector v4")
    c.add_argument("--dataset", default="Vortex eval v4")
    c.add_argument("--tracenet", default="tracenet_v3.pt", help="weights file the detector reads its map with")
    ap_ = sub.add_parser("apply")
    ap_.add_argument("--data", required=True)
    ap_.add_argument("--detector", required=True)
    ap_.add_argument("--cache", default="features.jsonl")
    ap_.add_argument("--splits", default="test")
    ap_.add_argument("--save", default=None)
    a = ap.parse_args()
    {"build": build, "extract": extract, "fit": fit, "apply": apply, "cv": cv}[a.cmd](a)


if __name__ == "__main__":
    main()
