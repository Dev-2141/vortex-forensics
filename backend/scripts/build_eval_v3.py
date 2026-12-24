#!/usr/bin/env python3
"""Vortex eval v3: more photos, six AI inpainting models, and whole AI-made pictures.

Eval v2 (native_eval.py) had 90 photos and one generator (LaMa). This set adds:

  * a second public camera corpus, drewnoakes/digicam_corpus (CC0 licence), next to
    metadata-extractor-images, so about 420 camera photos from about 150 camera models;
  * six AI inpainting models run through IOPaint (Apache-2.0): LaMa, MAT and MI-GAN, which Vortex
    TraceNet v2 is trained on, and latent diffusion (ldm), FCF and ZITS, which it never sees in
    training, so the test shows how it copes with an unknown editor;
  * whole pictures redrawn by AI (mode "full"): real photos passed whole through an AI
    autoencoder (the latent diffusion autoencoder, and the tiny autoencoders TAESD that mimic
    the Stable Diffusion 1.5, SDXL, SD3 and FLUX decoders), which is what a generative editor
    does when it returns a fully redrawn picture instead of pasting its edit back. Text-to-image
    pictures made from nothing are NOT in this set: no modern text-to-image model or dataset
    could be downloaded in the build environment (Hugging Face is blocked there), and the
    scenes the two inpainting models drew into an empty frame looked nothing like real
    AI pictures, so they were left out rather than reported as if they were.

Splits are by source photo (vortex/evalsplit.py). Photos of the digicam corpus are grouped by
camera model, so one camera's pictures never sit in two splits.

Modes (run with the IOPaint environment, see build_eval_set.py):
  train  1024 x 1024 crops of train-split photos with an object-sized edit, for train_tracenet.py
  eval   whole calibration- and test-split photos at native resolution, one generator per photo:
         real_orig, real_q92, <gen>_q92, real_wa, <gen>_wa (WhatsApp-style: 1600 px, quality 75)
  full   whole pictures redrawn by an AI autoencoder, and real photos of the same size and saving
  eval2  another edit on every photo of an eval set (--edit 2: another model, half soft-edged;
         --edit 3 --cycle ldm: latent diffusion), for eval v4

  python -I scripts/build_eval_v3.py eval --mei ../mei/jpg --digicam ../digicam --out ../evalv3
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from vortex.evalsplit import split_of  # noqa: E402

# LaMa twice as often as MAT and MI-GAN; latent diffusion is too slow on a CPU to train on, so it is
# kept unseen like FCF and ZITS
TRAIN_CYCLE = ["lama", "mat", "migan", "lama"]
TRAIN_GENS = ["lama", "mat", "migan"]
EVAL_GENS = ["lama", "mat", "migan", "ldm", "fcf", "zits"]
UNSEEN = {"ldm", "fcf", "zits"}
# photos used for the app's own example images are kept out so the examples are not test data
EXCLUDE = {"Google Pixel 2.jpg", "Apple iPhone 4S.jpg", "Apple iPhone 5.jpg"}
SKIP_WORDS = ("via", "after", "edited", "photoshop", "lightroom", "gimp", "picasa", "scan", "thumbnail", "flir",
              "panorama", "cardboard", "depth")


def photos(mei: Path | None, digicam: Path | None):
    out = []
    if mei:
        for p in sorted(mei.glob("*.jp*g")) + sorted(mei.glob("*.JP*G")):
            if p.name in EXCLUDE or any(w in p.name.lower() for w in SKIP_WORDS):
                continue
            out.append((p, "mei", hashlib.sha1(p.name.encode()).hexdigest()[:10]))
    if digicam:
        for p in sorted(digicam.glob("*/*/**/*.JPG")) + sorted(digicam.glob("*/*/**/*.jpg")):
            model = "/".join(p.relative_to(digicam).parts[:2])
            out.append((p, "digicam", hashlib.sha1(f"digicam/{model}".encode()).hexdigest()[:10]))
    keep = []
    for p, src, group in out:
        try:
            with Image.open(p) as im:
                if im.mode != "RGB" or im.format != "JPEG" or im.width * im.height < 1_500_000 or not im.getexif().get(271):
                    continue
        except Exception:
            continue
        keep.append((p, src, group))
    return keep


def object_mask(h: int, w: int, rng: random.Random, lo: float, hi: float) -> np.ndarray:
    """Object-like blob covering lo..hi of the frame."""
    import cv2
    m = np.zeros((h, w), np.uint8)
    target = rng.uniform(lo, hi) * h * w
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


def feather_paste(orig: np.ndarray, res: np.ndarray, mask: np.ndarray, rng: random.Random) -> np.ndarray:
    """Paste the inpainted result back with a soft edge, as phone and desktop editors do, instead of a hard
    cut. The soft edge lies inside the mask, so pixels outside it stay the original's and the mask stays a
    true label."""
    import cv2
    r = rng.choice([3, 5, 8, 12])
    inner = cv2.erode(mask, np.ones((2 * r + 1, 2 * r + 1), np.uint8))
    a = cv2.GaussianBlur(inner.astype(np.float32) / 255.0, (0, 0), r / 2 + 0.5)
    a = np.where(mask > 127, np.maximum(a, (inner > 127).astype(np.float32)), 0.0)[..., None]
    return (a * res.astype(np.float32) + (1 - a) * orig.astype(np.float32)).round().clip(0, 255).astype(np.uint8)


class Gens:
    """IOPaint models, loaded one at a time to keep memory low."""

    def __init__(self, ldm_limit: int = 768, ldm_steps: int = 15):
        self.name, self.mm = None, None
        self.ldm_limit, self.ldm_steps = ldm_limit, ldm_steps

    def load(self, name: str):
        from iopaint.model_manager import ModelManager
        if self.name != name:
            self.mm = None
            self.mm = ModelManager(name=name, device="cpu")
            self.name = name
        return self.mm

    def __call__(self, name: str, rgb: np.ndarray, mask: np.ndarray, whole: bool = False) -> np.ndarray:
        import cv2
        from iopaint.schema import HDStrategy, InpaintRequest
        self.load(name)
        req = InpaintRequest(hd_strategy=HDStrategy.ORIGINAL, ldm_steps=self.ldm_steps)
        if whole:
            return cv2.cvtColor(self.mm(rgb.copy(), mask.copy(), req).astype(np.uint8), cv2.COLOR_BGR2RGB)
        # Crop around the edit with a margin, and shrink a large crop before inpainting, as
        # phone and web editors do. MAT, FCF, ZITS and latent diffusion work at 512 px and run out of memory on
        # large crops, so they get a smaller limit. The result is pasted back inside the mask only.
        limit = self.ldm_limit if name == "ldm" else 768 if name in ("mat", "fcf", "zits") else 1280
        ys, xs = np.where(mask > 127)
        h, w = mask.shape
        y0, y1 = max(0, ys.min() - 196), min(h, ys.max() + 197)
        x0, x1 = max(0, xs.min() - 196), min(w, xs.max() + 197)
        crop, cm = rgb[y0:y1, x0:x1], mask[y0:y1, x0:x1]
        ch, cw = crop.shape[:2]
        s = min(1.0, limit / max(ch, cw))
        if s < 1:
            small = cv2.resize(crop, (round(cw * s), round(ch * s)), interpolation=cv2.INTER_AREA)
            sm = cv2.resize(cm, (round(cw * s), round(ch * s)), interpolation=cv2.INTER_NEAREST)
        else:
            small, sm = crop, cm
        res = cv2.cvtColor(self.mm(np.ascontiguousarray(small), np.ascontiguousarray(sm), req).astype(np.uint8),
                           cv2.COLOR_BGR2RGB)
        if s < 1:
            res = cv2.resize(res, (cw, ch), interpolation=cv2.INTER_CUBIC)
        out = rgb.copy()
        out[y0:y1, x0:x1] = res
        return out


def load(p: Path):
    im = Image.open(p)
    im.load()  # raises on a truncated file, which is then skipped
    exif = im.getexif()
    return np.array(im.convert("RGB")), exif


def open_manifest(out: Path):
    mf_path = out / "manifest.jsonl"
    done = {json.loads(line)["photo_id"] for line in mf_path.read_text().splitlines()} if mf_path.exists() else set()
    return open(mf_path, "a"), done


def build_eval(a, gens: Gens):
    import cv2
    out = Path(a.out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    (out / "masks").mkdir(parents=True, exist_ok=True)
    plist = [x for x in photos(a.mei, a.digicam) if split_of(x[2]) != "train"]
    rng = random.Random(11)
    rng.shuffle(plist)
    plist = plist[: a.n]
    # one generator per photo, cycled, then sorted by generator so each model loads once
    jobs = [(p, src, group, EVAL_GENS[i % len(EVAL_GENS)]) for i, (p, src, group) in enumerate(plist)]
    jobs.sort(key=lambda j: EVAL_GENS.index(j[3]))
    if a.ldm_cap is not None:  # latent diffusion takes minutes per photo on a CPU
        kept, n_ldm = [], 0
        for j in jobs:
            if j[3] == "ldm":
                n_ldm += 1
                if n_ldm > a.ldm_cap:
                    continue
            kept.append(j)
        jobs = kept
    mf, done = open_manifest(out)
    print(f"{len(jobs)} photos", flush=True)
    for i, (p, src, group, gen) in enumerate(jobs):
        pid = hashlib.sha1(str(p).encode()).hexdigest()[:10]
        if pid in done:
            continue
        t0 = time.time()
        try:
            rgb, exif = load(p)
        except OSError as e:
            print(f"skip {p.name}: {e}", flush=True)
            continue
        h, w = rgb.shape[:2]
        mask = object_mask(h, w, random.Random(f"v3-{pid}"), 0.005, 0.06)
        print(f"start {gen} {p} {w}x{h}", flush=True)
        try:
            res = gens(gen, rgb, mask)
        except Exception as e:  # noqa: BLE001
            print(f"skip {p.name}: {gen} failed: {e}", flush=True)
            continue
        fake = np.where((mask > 127)[..., None], res, rgb).astype(np.uint8)
        recs = []
        (out / "images" / f"{pid}_real_orig.jpg").write_bytes(p.read_bytes())
        recs.append(("real_orig", 0, None))
        Image.fromarray(rgb).save(out / "images" / f"{pid}_real_q92.jpg", quality=92, exif=exif.tobytes())
        recs.append(("real_q92", 0, None))
        Image.fromarray(fake).save(out / "images" / f"{pid}_{gen}_q92.jpg", quality=92, exif=exif.tobytes())
        cv2.imwrite(str(out / "masks" / f"{pid}_{gen}_q92.png"), mask)
        recs.append((f"{gen}_q92", 1, f"masks/{pid}_{gen}_q92.png"))
        whatsapp(rgb).save(out / "images" / f"{pid}_real_wa.jpg", quality=75)
        recs.append(("real_wa", 0, None))
        wf = whatsapp(fake)
        wf.save(out / "images" / f"{pid}_{gen}_wa.jpg", quality=75)
        cv2.imwrite(str(out / "masks" / f"{pid}_{gen}_wa.png"), cv2.resize(mask, wf.size, interpolation=cv2.INTER_NEAREST))
        recs.append((f"{gen}_wa", 1, f"masks/{pid}_{gen}_wa.png"))
        for kind, label, mpath in recs:
            mf.write(json.dumps({"photo": str(p.name), "source": src, "group": group, "photo_id": pid, "split": split_of(group),
                                 "generator": gen if label else "none", "unseen_generator": bool(label and gen in UNSEEN),
                                 "kind": kind, "label": label, "file": f"images/{pid}_{kind}.jpg", "mask": mpath,
                                 "mask_fraction": float((mask > 127).mean()) if label else None, "size": [w, h]}) + "\n")
        mf.flush()
        print(f"[{i + 1}/{len(jobs)}] {gen} {p.name} {w}x{h} mask {(mask > 127).mean():.3f} {time.time() - t0:.0f}s",
              flush=True)


def build_train(a, gens: Gens):
    import cv2
    out = Path(a.out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    (out / "masks").mkdir(parents=True, exist_ok=True)
    plist = [x for x in photos(a.mei, a.digicam) if split_of(x[2]) == "train"]
    rng = random.Random(5)
    rng.shuffle(plist)
    plist = plist[: a.n]
    cycle = a.cycle.split(",") if a.cycle else TRAIN_CYCLE
    order = list(dict.fromkeys(cycle))
    jobs = []
    for i, (p, src, group) in enumerate(plist):
        for k in range(a.k_offset, a.k_offset + a.per_photo):
            gen = cycle[(i * a.per_photo + k) % len(cycle)]
            jobs.append((p, src, group, k, gen))
    jobs.sort(key=lambda j: order.index(j[4]))
    mf, _ = open_manifest(out)
    have = {json.loads(line)["file"] for line in (out / "manifest.jsonl").read_text().splitlines()}
    print(f"{len(jobs)} crops", flush=True)
    for i, (p, src, group, k, gen) in enumerate(jobs):
        pid = hashlib.sha1(str(p).encode()).hexdigest()[:10]
        name = f"{pid}_{k}_{gen}"
        if f"images/{name}.jpg" in have:
            continue
        r = random.Random(f"train-{pid}-{k}")
        try:
            rgb, exif = load(p)
        except OSError as e:
            print(f"skip {p.name}: {e}", flush=True)
            continue
        h, w = rgb.shape[:2]
        C = min(1024, h, w)
        y0, x0 = r.randrange(0, (h - C) // 8 + 1) * 8, r.randrange(0, (w - C) // 8 + 1) * 8
        crop = np.ascontiguousarray(rgb[y0:y0 + C, x0:x0 + C])
        mask = object_mask(C, C, r, 0.02, 0.20)
        res = gens(gen, crop, mask)
        soft = r.random() < a.feather
        fake = feather_paste(crop, res, mask, r) if soft else np.where((mask > 127)[..., None], res, crop).astype(np.uint8)
        q = r.choice([85, 90, 92, 95])
        Image.fromarray(fake).save(out / "images" / f"{name}.jpg", quality=q)
        cv2.imwrite(str(out / "masks" / f"{name}.png"), mask)
        Image.fromarray(crop).save(out / "images" / f"{pid}_{k}_real.jpg", quality=q)
        for f, label, m in ((f"images/{name}.jpg", 1, f"masks/{name}.png"), (f"images/{pid}_{k}_real.jpg", 0, None)):
            mf.write(json.dumps({"photo": p.name, "source": src, "photo_id": group, "split": split_of(group),
                                 "generator": gen if label else "none", "label": label, "file": f, "mask": m,
                                 "quality": q, "soft_edge": bool(soft and label)}) + "\n")
        mf.flush()
        print(f"[{i + 1}/{len(jobs)}] {gen} {name}", flush=True)


def taesd_roundtrip(rgb: np.ndarray, kind: str, taesd_dir: Path) -> np.ndarray:
    import torch
    sys.path.insert(0, str(taesd_dir))
    from taesd import TAESD
    m = TAESD(encoder_path=str(taesd_dir / f"{kind}_encoder.pth"), decoder_path=str(taesd_dir / f"{kind}_decoder.pth"))
    x = torch.from_numpy(rgb.astype(np.float32) / 255).permute(2, 0, 1)[None]
    with torch.no_grad():
        y = m.decoder(m.encoder(x)).clamp(0, 1)
    return (y[0].permute(1, 2, 0).numpy() * 255).round().astype(np.uint8)


def build_full(a, gens: Gens):
    """Whole AI-made pictures plus real crops of the same size and saving."""
    import torch
    out = Path(a.out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    plist = [x for x in photos(a.mei, a.digicam) if split_of(x[2]) != "train"]
    rng = random.Random(23)
    rng.shuffle(plist)
    plist = plist[: a.n]
    mf, _ = open_manifest(out)
    have = {json.loads(line)["file"] for line in (out / "manifest.jsonl").read_text().splitlines()}
    kinds = ["ldm_vae", "taesd", "taesdxl", "taesd3", "taef1"]
    S = 512
    for i, (p, src, group) in enumerate(plist):
        pid = hashlib.sha1(str(p).encode()).hexdigest()[:10]
        kind = kinds[i % len(kinds)]
        r = random.Random(f"full-{pid}")
        try:
            rgb, _ = load(p)
        except OSError as e:
            print(f"skip {p.name}: {e}", flush=True)
            continue
        h, w = rgb.shape[:2]
        # a real 512 x 512 picture: the whole photo shrunk (as most AI pictures are seen) for odd i,
        # a native-resolution crop for even i, so neither size nor resampling gives the answer away
        if i % 2:
            im = ImageOps.fit(Image.fromarray(rgb), (S, S), Image.LANCZOS)
            real = np.array(im)
        else:
            y0, x0 = r.randrange(0, h - S + 1), r.randrange(0, w - S + 1)
            real = np.ascontiguousarray(rgb[y0:y0 + S, x0:x0 + S])
        if kind == "ldm_vae":
            gens.load("ldm")
            x = torch.from_numpy(real.astype(np.float32) / 127.5 - 1).permute(2, 0, 1)[None]
            with torch.no_grad():
                y = gens.mm.model.cond_stage_model_decode(gens.mm.model.cond_stage_model_encode(x))
            fake = ((y[0].permute(1, 2, 0).numpy() + 1) * 127.5).clip(0, 255).astype(np.uint8)
        else:
            fake = taesd_roundtrip(real, kind, Path(a.taesd))
        for q, tag in ((95, "q95"), (75, "q75")):
            for lab, arr, name in ((0, real, f"{pid}_real_{tag}"), (1, fake, f"{pid}_{kind}_{tag}")):
                f = f"images/{name}.jpg"
                if f in have:
                    continue
                Image.fromarray(arr).save(out / f, quality=q)
                mf.write(json.dumps({"photo": p.name, "source": src, "photo_id": group, "split": split_of(group),
                                     "generator": kind if lab else "none", "kind": f"{kind if lab else 'real'}_{tag}",
                                     "real_style": "shrunk" if i % 2 else "crop", "label": lab, "file": f}) + "\n")
        mf.flush()
        print(f"[{i + 1}/{len(plist)}] {kind} {p.name}", flush=True)


def build_eval2(a, gens: Gens):
    """A second edit on every photo already in an eval set (mode eval): another model, another place, and a
    soft-edged paste for half of them. This doubles the edited examples for fitting and measuring without
    adding photos (the two collections hold no more that pass the filters)."""
    import cv2
    out = Path(a.out)
    recs = [json.loads(line) for line in (out / "manifest.jsonl").read_text().splitlines()]
    first = {r["photo_id"]: r["generator"] for r in recs if r["label"] == 1 and not r.get("edit")}
    have = {r["photo_id"] for r in recs if r.get("edit") == a.edit}
    by_pid = {hashlib.sha1(str(p).encode()).hexdigest()[:10]: (p, src, group) for p, src, group in photos(a.mei, a.digicam)}
    cycle = a.cycle.split(",") if a.cycle else ["migan", "fcf", "lama", "zits", "mat"]
    jobs = []
    for i, pid in enumerate(sorted(first)):
        if pid in have or pid not in by_pid:
            continue
        opts = [g for g in cycle if g != first[pid]]
        if not opts:
            continue
        jobs.append((pid, opts[i % len(opts)]))
    jobs.sort(key=lambda j: cycle.index(j[1]))
    if a.n < len(jobs):  # an even spread over the calibration and test splits
        rng = random.Random(a.edit)
        rng.shuffle(jobs)
        jobs = jobs[: a.n]
    mf = open(out / "manifest.jsonl", "a")
    print(f"{len(jobs)} second edits", flush=True)
    for i, (pid, gen) in enumerate(jobs):
        p, src, group = by_pid[pid]
        t0 = time.time()
        try:
            rgb, exif = load(p)
        except OSError as e:
            print(f"skip {p.name}: {e}", flush=True)
            continue
        h, w = rgb.shape[:2]
        r = random.Random(f"v4-{pid}" if a.edit == 2 else f"v4-{pid}-{a.edit}")
        mask = object_mask(h, w, r, 0.005, 0.06)
        try:
            res = gens(gen, rgb, mask)
        except Exception as e:  # noqa: BLE001
            print(f"skip {p.name}: {gen} failed: {e}", flush=True)
            continue
        soft = r.random() < 0.5
        fake = feather_paste(rgb, res, mask, r) if soft else np.where((mask > 127)[..., None], res, rgb).astype(np.uint8)
        stem = f"{pid}_{gen}_e{a.edit}"
        Image.fromarray(fake).save(out / "images" / f"{stem}_q92.jpg", quality=92, exif=exif.tobytes())
        cv2.imwrite(str(out / "masks" / f"{stem}_q92.png"), mask)
        wf = whatsapp(fake)
        wf.save(out / "images" / f"{stem}_wa.jpg", quality=75)
        cv2.imwrite(str(out / "masks" / f"{stem}_wa.png"), cv2.resize(mask, wf.size, interpolation=cv2.INTER_NEAREST))
        for kind, sfx in ((f"{gen}_q92", "q92"), (f"{gen}_wa", "wa")):
            mf.write(json.dumps({"photo": str(p.name), "source": src, "group": group, "photo_id": pid,
                                 "split": split_of(group), "generator": gen, "unseen_generator": gen in UNSEEN,
                                 "kind": kind, "label": 1, "file": f"images/{stem}_{sfx}.jpg",
                                 "mask": f"masks/{stem}_{sfx}.png", "mask_fraction": float((mask > 127).mean()),
                                 "size": [w, h], "edit": a.edit, "soft_edge": soft}) + "\n")
        mf.flush()
        print(f"[{i + 1}/{len(jobs)}] {gen} {p.name} soft={soft} {time.time() - t0:.0f}s", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["eval", "eval2", "train", "full"])
    ap.add_argument("--mei", type=Path)
    ap.add_argument("--digicam", type=Path)
    ap.add_argument("--taesd", default="../taesd")
    ap.add_argument("--out", required=True)
    ap.add_argument("--n", type=int, default=10000)
    ap.add_argument("--per-photo", type=int, default=3)
    ap.add_argument("--ldm-cap", type=int, default=None, help="at most this many latent diffusion photos (eval)")
    ap.add_argument("--cycle", help="comma list of models to cycle through (train, eval2)")
    ap.add_argument("--k-offset", type=int, default=0, help="first crop index per photo (train), to add crops to a set")
    ap.add_argument("--feather", type=float, default=0.0, help="share of training edits pasted with a soft edge")
    ap.add_argument("--edit", type=int, default=2, help="which extra edit this is (eval2)")
    ap.add_argument("--ldm-limit", type=int, default=768)
    ap.add_argument("--ldm-steps", type=int, default=15)
    a = ap.parse_args()
    import torch
    torch.set_num_threads(int(__import__("os").environ.get("THREADS", "4")))
    gens = Gens(a.ldm_limit, a.ldm_steps)
    {"eval": build_eval, "eval2": build_eval2, "train": build_train, "full": build_full}[a.mode](a, gens)


if __name__ == "__main__":
    main()
