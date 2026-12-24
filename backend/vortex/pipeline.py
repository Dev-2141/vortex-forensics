"""Run every check on one file and assemble the report."""
from __future__ import annotations

import hashlib
import json
import time
import uuid
from dataclasses import dataclass, field

import cv2
import numpy as np

from . import config, detectors, device, render
from .checks import ai_models, compression, frequency, metadata, pixel, properties, watermark
from .checks.base import ERROR, FLAG, NA, CheckResult, Context, run_check
from .custody import CustodyLog
from .fusion import Fusion
from .imageio_safe import DecodeError, decode, hashes, limit_side, unsupported_format
from .threats import scan as threat_scan
from .threats import stego

CHECKS = [
    (metadata.check, "metadata", "Metadata, camera and provenance", "provenance"),
    (watermark.check, "watermark", "Visible AI labels and watermarks", "provenance"),
    (properties.check, "properties", "Image properties (pixel level)", "info"),
    (compression.check, "compression", "JPEG compression history", "compression"),
    (pixel.ela_check, "ela", "Error level analysis", "pixel"),
    (pixel.noise_check, "noise", "Sensor noise consistency", "pixel"),
    (pixel.cfa_check, "cfa", "Camera demosaicing (CFA) traces", "pixel"),
    (frequency.frequency_check, "frequency", "Frequency spectrum", "pixel"),
    (frequency.copymove_check, "copymove", "Copy-move (cloned regions)", "pixel"),
    (ai_models.image_detector_check("npr"), "npr", "NPR detector", "ai_model"),
    (ai_models.image_detector_check("safe"), "safe", "SAFE detector", "ai_model"),
    (ai_models.pscc_check, "pscc", "PSCC-Net localizer", "ai_model"),
    (ai_models.tracenet_check, "tracenet", "Vortex TraceNet localizer", "ai_model"),
    (ai_models.detector_v3_check, "ai_detector", "AI image detector (Vortex detector v4)", "ai_model"),
]

if "mantranet" in config.EXTRA_MODELS:  # optional: ~18 s per image on one CPU core
    CHECKS.append((ai_models.mantranet_check, "mantranet", "ManTra-Net localizer", "ai_model"))
if "freqnet" in config.EXTRA_MODELS:  # optional: slow on CPU and added nothing on our test set
    CHECKS.insert(9, (ai_models.image_detector_check("freqnet"), "freqnet", "FreqNet detector", "ai_model"))

_fusion: Fusion | None = None
_rates: dict | None = None


def fusion() -> Fusion:
    global _fusion
    if _fusion is None:
        _fusion = Fusion()
    return _fusion


def _compute() -> dict:
    d = device.info()
    return {"device": d["device"], "name": d["name"]}


def error_rates() -> dict:
    global _rates
    if _rates is None:
        try:
            _rates = json.loads(config.ERROR_RATES_FILE.read_text())
        except Exception:
            _rates = {}
    return _rates


@dataclass
class Analysis:
    id: str
    report: dict
    maps: dict = field(default_factory=dict)        # name -> float map at work resolution
    results: dict = field(default_factory=dict)     # check id -> CheckResult
    region_prob: np.ndarray | None = None


def analyze(data: bytes, filename: str | None = None, content_type: str | None = None, deep: bool | None = None,
            only: set[str] | None = None, save_case: bool = True) -> Analysis:
    t0 = time.perf_counter()
    aid = uuid.uuid4().hex[:16]
    deep = (not config.DISABLE_DEEP) if deep is None else deep
    h = hashes(data)
    case = CustodyLog(config.CASES_DIR / aid / "custody.jsonl") if save_case else None
    if case:
        case.append("received", sha256=h["sha256"], md5=h["md5"], bytes=len(data), filename=filename,
                    claimed_type=content_type)

    threats = threat_scan.scan(data, filename, content_type)
    report: dict = {"id": aid, "version": config.VERSION, "file": {"name": filename, "claimed_type": content_type,
                                                                     "bytes": len(data), **h}}
    try:
        dec = decode(data)
    except DecodeError as e:
        missing = unsupported_format(data)
        if missing:
            # A normal photo in a format this server has no decoder for: not a sign of anything.
            threats.add("unsupported_format", "info", f"{missing} images cannot be decoded on this server",
                        "Only the threat scan ran. The app's own checks still read the picture.")
        elif threats.file_type not in ("unknown", None):
            # Looks like a known image type but does not decode: damaged or deliberately malformed.
            threats.add("undecodable", "medium", "The image looks like a known format but could not be decoded",
                        f"It may be damaged, cut short or built to break image readers: {e}")
        else:
            threats.add("undecodable", "high", "The image could not be decoded", str(e))
        report.update({"decodable": False, "verdict": {"label": "not_an_image", "headline": "This file could not be "
                       "decoded as an image, so only the threat scan ran."}, "threats": threats.to_json(), "checks": []})
        if case:
            case.append("analysed", report_sha256=_sha(report))
        return Analysis(aid, report)

    work, scale = limit_side(dec.rgb, config.ANALYSIS_MAX_SIDE)
    info = dict(dec.info)
    info["_mode"] = dec.mode
    ctx = Context(data=data, fmt=dec.fmt, rgb=dec.rgb, work=work, work_scale=scale, quantization=dec.quantization,
                  info=info, deep=deep)
    results: dict[str, CheckResult] = {}
    for fn, cid, name, cat in CHECKS:
        if only and cid not in only:
            continue
        if cat == "ai_model" and deep:
            fn = device.with_cpu_fallback(fn, reset=detectors.reset)
        results[cid] = run_check(fn, ctx, cid, name, cat)

    # steganography indicators
    q = results.get("compression")
    qd = (q.details.get("quantization") or {}) if q else {}
    try:
        threats.stego = stego.analyse(dec.rgb, dec.fmt, qd.get("luma_table"), qd.get("estimated_quality"))
        for ind in threats.stego.get("indicators", []):
            threats.add("stego", "medium", "Steganography indicator", ind)
    except Exception as e:
        threats.stego = {"error": str(e)[:200]}

    maps = {}
    for r in results.values():
        maps.update(r.maps)
    fz = fusion()
    rates = error_rates()
    fz.apply_check_calibration(results)
    for cid, r in results.items():
        r.measured = rates.get("checks", {}).get(cid)

    p = fz.image_probability(results)
    verdict = _verdict(results, p, fz, rates, ctx)
    region = _regions(maps, fz, work.shape[:2], scale, verdict, p)
    report.update({
        "decodable": True,
        "image": {"width": dec.width, "height": dec.height, "format": dec.fmt, "mode": dec.mode,
                  "frames": dec.frames, "exif_orientation": dec.exif_orientation,
                  "analysis_scale": round(scale, 4)},
        "verdict": verdict,
        "regions": region["summary"],
        "device": results.get("metadata").details.get("device") if results.get("metadata") else None,
        "checks": [r.to_json() for r in results.values()],
        "maps": sorted([k for k in maps]) + (["regions"] if region["prob"] is not None else []),
        "threats": threats.to_json(),
        "evaluation": rates.get("summary"),
        "runtime_ms": int((time.perf_counter() - t0) * 1000),
        "compute": _compute() if deep else None,
    })
    if case:
        mdir = config.CASES_DIR / aid / "maps"
        mdir.mkdir(parents=True, exist_ok=True)
        for k, m in maps.items():
            png = render.gray_png(m) if k.startswith("plot_") else render.heatmap_png(m)
            (mdir / f"{k}.png").write_bytes(png)
        if region["prob"] is not None:
            (mdir / "regions.png").write_bytes(render.region_png(region["labels"], region["prob"]))
            (mdir / "regions_prob.png").write_bytes(render.heatmap_png(region["prob"]))
        (config.CASES_DIR / aid / "report.json").write_text(json.dumps(report, indent=1))
        case.append("analysed", report_sha256=_sha(report), checks=len(results), maps=len(maps))
        report["custody"] = case.verify()
    return Analysis(aid, report, maps, results, region["prob"])


def _sha(obj) -> str:
    return hashlib.sha256(json.dumps(obj, sort_keys=True, default=str).encode()).hexdigest()


def _verdict(results, p, fz: Fusion, rates: dict, ctx: Context) -> dict:
    md = results.get("metadata")
    ai_labels = list(md.details.get("ai_indicators", [])) if md else []
    wm = results.get("watermark")
    if wm and wm.status == FLAG:
        ai_labels.append(wm.summary)
    flagged = [r.id for r in results.values() if r.status == FLAG and r.category != "info"]
    caveats = []
    comp = results.get("compression")
    qest = ((comp.details.get("quantization") or {}).get("estimated_quality") if comp else None)
    if qest and qest < 80:
        caveats.append(f"Heavy compression (about quality {qest}) hides many pixel traces; treat a clean result with care.")
    if max(ctx.rgb.shape[:2]) < 900:
        caveats.append("Small image: much of the evidence used by pixel checks is lost at this size.")
    vrates = rates.get("verdict")
    if ctx.fmt == "HEIF":
        caveats.append("HEIC photos are decoded with libheif. The AI checks were measured on JPEG photos only.")
    if ai_labels:
        return {"label": "ai_declared", "headline": "The file is labelled as made or edited with AI.",
                "confidence": 0.99, "probability_ai_or_edited": p, "reasons": ai_labels[:5], "flagged_checks": flagged,
                "caveats": caveats + ["Labels and metadata can be removed or forged; the pixel evidence below is independent."],
                "measured": vrates}
    if ctx.fmt == "HEIF":
        # The detector, the fusion and every threshold were fitted and measured on JPEG photos. A HEIC
        # photo is HEVC-compressed, which leaves different traces, so no measured error rate applies.
        det = results.get("ai_detector")
        return {"label": "inconclusive", "not_measured": "heif",
                "headline": "No AI verdict for HEIC photos yet: Vortex's AI checks have not been measured on them.",
                "confidence": None, "probability_ai_or_edited": None,
                "probability_not_measured": None if det is None else det.details.get("probability_not_measured"),
                "reasons": [results[c].summary for c in flagged if c in results][:5], "flagged_checks": flagged,
                "caveats": caveats + ["Metadata, camera details, the threat scan and the evidence maps still apply."],
                "measured": None, "decided_by": "not_measured"}
    det = results.get("ai_detector")
    source = "fusion"
    p_fusion = p
    if det is not None and det.details.get("probability") is not None:
        # The detector (v4) is measured on whole photos at native resolution (eval v4) and is the same model the
        # app runs in the browser, so it decides; the older fusion score is kept in the report for reference.
        p_fusion = p
        p = det.details["probability"]
        vrates = det.details.get("measured")
        source = "detector_v4"
        det_thresholds = det.details["thresholds"]["no_ai_below"], det.details["thresholds"]["ai_above"]
    if p is None:
        n = len(flagged)
        return {"label": "inconclusive", "headline": "No calibrated verdict available on this server.",
                "confidence": None, "probability_ai_or_edited": None, "flagged_checks": flagged,
                "caveats": caveats + ["Fusion weights are missing; run scripts/evaluate.py."], "measured": None,
                "reasons": [f"{n} check(s) flagged"]}
    t_low, t_high = det_thresholds if source == "detector_v4" else fz.thresholds()
    reasons = [results[c].summary for c in flagged if c in results][:5]
    if p >= t_high:
        label, head = "ai_or_edited", "Signs of AI generation or AI editing were found."
        conf = p
    elif p <= t_low:
        label, head = "no_ai_traces", "No traces of AI generation or editing were found."
        conf = 1 - p
    else:
        label, head = "inconclusive", "The evidence is mixed; this image needs a closer human look."
        conf = None
    out = {"label": label, "headline": head, "confidence": None if conf is None else round(conf, 4),
           "probability_ai_or_edited": round(p, 4), "thresholds": {"no_ai_below": t_low, "ai_above": t_high},
           "reasons": reasons, "flagged_checks": flagged, "caveats": caveats, "measured": vrates, "decided_by": source}
    if source == "detector_v4":
        out["fusion_probability"] = None if p_fusion is None else round(p_fusion, 4)
    return out


def _regions(maps, fz: Fusion, shape, scale, verdict, p) -> dict:
    prob = fz.region_probability(maps, shape)
    source = "fusion"
    if prob is None and maps.get("tracenet") is not None:
        # no fitted fusion on this server: fall back to the trained trace network alone
        m = maps["tracenet"]
        prob = m if m.shape == tuple(shape) else cv2.resize(m, (shape[1], shape[0]))
        t_orig, t_ai = 0.2, 0.5
        source = "tracenet only (fusion not fitted)"
    elif prob is None:
        return {"prob": None, "labels": None, "summary": None}
    else:
        t_orig, t_ai = fz.region_thresholds()
    labels = np.ones(shape, np.uint8)
    labels[prob >= t_ai] = 2
    labels[prob <= t_orig] = 0
    gated = verdict["label"] == "no_ai_traces"
    if gated:
        # the image-level evidence says original: do not paint isolated false regions
        labels[labels == 2] = 1
    # red is only painted when the overall verdict says AI; with a mixed verdict the same areas are
    # listed as "possible" and painted yellow, because on genuine test photos half of the mixed
    # verdicts still had some high-scoring area (docs/evaluation.md)
    possible = verdict["label"] == "inconclusive"
    not_measured = verdict.get("not_measured")
    if not_measured:
        # Region thresholds were fitted on JPEG photos only: show the probability map as evidence,
        # but paint no area red, green or "possible".
        labels[:] = 1
    n, cc, st, _ = cv2.connectedComponentsWithStats((labels == 2).astype(np.uint8), 8)
    comps = []
    for i in range(1, n):
        x, y, w, h, a = st[i]
        if a < 0.002 * shape[0] * shape[1]:
            labels[cc == i] = 1
            continue
        inv = 1 / scale
        comps.append({"bbox": [int(x * inv), int(y * inv), int(w * inv), int(h * inv)],
                      "area_fraction": round(float(a / labels.size), 4),
                      "mean_probability": round(float(prob[cc == i].mean()), 3),
                      "status": "possible" if possible else "ai_or_edited"})
    if possible:
        labels[labels == 2] = 1
    comps.sort(key=lambda c: -c["area_fraction"])
    return {"prob": prob, "labels": labels, "summary": {
        "ai_or_edited_fraction": round(float((labels == 2).mean()), 4),
        "original_fraction": round(float((labels == 0).mean()), 4),
        "uncertain_fraction": round(float((labels == 1).mean()), 4),
        "regions": comps[:20], "thresholds": {"original_below": t_orig, "ai_above": t_ai}, "source": source,
        "suppressed_because_image_looks_original": gated,
        "red_held_back_because_verdict_is_mixed": possible,
        **({"not_measured": not_measured} if not_measured else {}),
        "legend": {"red": "AI-made or edited", "green": "consistent with the original camera capture",
                   "yellow": "uncertain"}}}
