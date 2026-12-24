"""Visible AI labels and watermarks.

Many AI services stamp a visible label in a corner (for example "Meta AI", "Imagined
with AI", Gemini or Firefly marks). We read text in the corners and along the bottom
edge with RapidOCR (PP-OCR models, Apache-2.0, bundled in the PyPI wheel) and match it
against known AI labels. Anyone can add or crop such a label, so this is evidence about
the file's history, not proof about the pixels."""
from __future__ import annotations

import re
import threading

import cv2
import numpy as np

from .base import FLAG, NA, PASS, CheckResult, Context

# Phrases are matched on the squashed text (lower case, letters and digits only): the OCR often runs
# words together and reads a capital I as l or 1. Product names are matched as whole words on the text
# with its spaces, since they also turn up on signs and screens, and count as a weaker lead.
# frontend/src/lib/labels.ts keeps the same lists.
_I = "[il1|]"
PHRASES = [
    (f"metaa{_I}", "Meta AI"), (f"{_I}mag{_I}nedw{_I}th", "Meta AI (Imagined with AI)"), (f"madew{_I}tha{_I}", "Made with AI"),
    (f"a{_I}generated", "AI generated"), (f"generated(w{_I}th|by)a{_I}", "Generated with AI"), (f"ed{_I}tedw{_I}tha{_I}", "Edited with AI"),
    (f"created(w{_I}th|by)a{_I}", "Created with AI"), ("midjourney", "Midjourney"), (f"{_I}deogram", "Ideogram"),
    (f"leonardoa{_I}", "Leonardo AI"), ("stablediffusion", "Stable Diffusion"), (f"b{_I}ng{_I}magecreator", "Bing Image Creator"),
    (f"galaxya{_I}", "Samsung Galaxy AI"), ("pixverse", "PixVerse"), ("nightcafe", "NightCafe"), (f"playgrounda{_I}", "Playground AI"),
    ("dalle", "DALL-E"),
]
WORDS = [
    ("firefly", "Adobe Firefly"), ("gemini", "Google Gemini"), ("imagen", "Google Imagen"), ("grok", "xAI Grok"),
    ("copilot", "Microsoft Copilot"), ("sora", "OpenAI Sora"), ("openai", "OpenAI"), ("runway", "Runway"), ("runwayml", "Runway"),
    ("kling", "Kling"), ("hailuo", "Hailuo"), ("veo", "Google Veo"), ("canva", "Canva"),
]


def match_label(text: str):
    """(label, 'strong' | 'moderate') for a known AI label in the text, else None."""
    s = re.sub(r"[^a-z0-9|]", "", text.lower())
    for pat, label in PHRASES:
        if re.search(pat, s):
            return label, "strong"
    t = text.lower()
    for word, label in WORDS:
        if re.search(rf"(?<![a-z]){word}(?![a-z])", t):
            return label, "moderate"
    return None


_ocr = None
_lock = threading.Lock()


def _engine():
    global _ocr
    with _lock:
        if _ocr is None:
            from rapidocr_onnxruntime import RapidOCR
            _ocr = RapidOCR()
        return _ocr


def regions(h: int, w: int):
    ch, cw = max(64, int(h * 0.14)), max(160, int(w * 0.34))
    return {"bottom-right": (h - ch, w - cw, h, w), "bottom-left": (h - ch, 0, h, cw),
            "top-right": (0, w - cw, ch, w), "top-left": (0, 0, ch, cw),
            "bottom-centre": (h - ch, (w - cw) // 2, h, (w + cw) // 2)}


def check(ctx: Context) -> CheckResult:
    r = CheckResult(id="watermark", name="Visible AI labels and watermarks", category="provenance")
    try:
        ocr = _engine()
    except Exception as e:
        r.status, r.summary = NA, f"OCR engine unavailable: {e}"
        return r
    img = ctx.rgb
    h, w = img.shape[:2]
    if max(h, w) > 2400:
        f = 2400 / max(h, w)
        img = cv2.resize(img, (round(w * f), round(h * f)), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
    texts, hits = [], []
    m = np.zeros(ctx.work.shape[:2], np.float32)
    sy, sx = ctx.work.shape[0] / h, ctx.work.shape[1] / w
    for name, (y0, x0, y1, x1) in regions(h, w).items():
        crop = img[y0:y1, x0:x1]
        up = 2 if crop.shape[0] < 120 else 1
        if up > 1:
            crop = cv2.resize(crop, None, fx=up, fy=up, interpolation=cv2.INTER_CUBIC)
        res, _ = ocr(cv2.cvtColor(crop, cv2.COLOR_RGB2BGR))
        lines = []
        for box, text, conf in res or []:
            conf = float(conf)
            if conf < 0.5:
                continue
            b = np.array(box, np.float32) / up + [x0, y0]
            texts.append({"where": name, "text": text[:80], "confidence": round(conf, 3)})
            lines.append((b, text, conf))
        # each line alone, then the region's lines joined in reading order (a label split in two boxes)
        if lines:
            lh = max(8.0, float(np.median([np.ptp(t[0][:, 1]) for t in lines])))
            lines.sort(key=lambda t: (int(t[0][:, 1].min() // lh), t[0][:, 0].min()))
        cands = [(t[1], [t[0]], t[2]) for t in lines]
        if len(lines) > 1:
            cands.append((" ".join(t[1] for t in lines), [t[0] for t in lines], min(t[2] for t in lines)))
        for text, bs, conf in cands:
            m_ = match_label(text)
            if not m_:
                continue
            for b in bs:
                xs, ys = b[:, 0] * sx, b[:, 1] * sy
                cv2.rectangle(m, (int(xs.min()) - 4, int(ys.min()) - 4), (int(xs.max()) + 4, int(ys.max()) + 4), 1.0, -1)
            hits.append({"label": m_[0], "strength": m_[1], "text": text[:80], "where": name, "confidence": round(conf, 3)})
            break
    r.details = {"text_found": texts[:30], "ai_labels": hits, "engine": "RapidOCR (PP-OCRv4)"}
    if hits:
        hits.sort(key=lambda h: h["strength"] != "strong")
        r.maps["watermark"] = m
        r.status, r.score = FLAG, 0.95 if hits[0]["strength"] == "strong" else 0.6
        r.summary = f"Visible AI label '{hits[0]['text']}' ({hits[0]['label']}) at the {hits[0]['where'].replace('-', ' ')}."
        ctx.meta.setdefault("ai_labels", []).append(f"visible label '{hits[0]['text']}' ({hits[0]['label']})")
    else:
        r.status, r.score = PASS, None
        r.summary = "No visible AI label or watermark text in the corners."
    return r
