#!/usr/bin/env python3
"""Measure copy-move v2 (frontend/src/lib/copymove.ts) on genuine photos and made-up clones.

This is a line-for-line Python copy of the browser check, used only for measuring it. It shrinks
the photo with PIL's area filter; the browser's canvas filter differs slightly, which can move vote
counts a little (beach_cloned: 74 vs 33 here, 65 vs 35 in Chrome; both above 1.7x).

  python -I scripts/eval_copymove.py clones --photos ../mei/jpg ../digicam --out ../clones --n 60
  python -I scripts/eval_copymove.py score FILE [FILE ...] > scores.tsv

Each output line: score per 10 000 pixels, patch size, offset, block votes for the offset,
votes for the next offset, textured blocks, patch size at twice or half the offset, file.
The app calls it a clone when score >= 20, size >= 2000, repeat < 0.1 * size and votes >= 1.7 x next;
a possible clone when the first three hold but the votes do not.
"""
import sys, numpy as np, cv2
from PIL import Image, ImageOps
MAX=1536
def luma(path):
    im = Image.open(path); im.draft('RGB', (MAX*2, MAX*2)); im = ImageOps.exif_transpose(im).convert('RGB')
    s = min(1.0, MAX/max(im.size))
    if s < 1: im = im.resize((round(im.width*s), round(im.height*s)), Image.BOX)
    a = np.asarray(im, np.float32)
    return 0.299*a[...,0]+0.587*a[...,1]+0.114*a[...,2]
def boxa(x, k): return cv2.boxFilter(x, -1, (k,k), normalize=True, anchor=(0,0), borderType=cv2.BORDER_CONSTANT)
def ncc(a, b, W):
    k=(W,W); ma, mb = cv2.blur(a,k), cv2.blur(b,k)
    va=cv2.blur(a*a,k)-ma*ma; vb=cv2.blur(b*b,k)-mb*mb; c=cv2.blur(a*b,k)-ma*mb
    return c/np.sqrt(np.maximum(va*vb,1e-6)), np.minimum(va, vb)
def run(path, B=16, S=3, K=6):
    y = luma(path); h, w = y.shape; L = max(h, w); MINS = max(64, 0.06*L)
    sub = boxa(y, 4); m = boxa(y, B); m2 = boxa(y*y, B); sd = np.sqrt(np.maximum(m2-m*m, 0))
    g = np.abs(np.diff(y, axis=1, append=y[:, -1:])) + np.abs(np.diff(y, axis=0, append=y[-1:]))
    hf = boxa(g, B)/2
    ys, xs = np.mgrid[0:h-B+1:S, 0:w-B+1:S]; ys, xs = ys.ravel(), xs.ravel()
    keep = (sd[ys, xs] >= 6) & (hf[ys, xs] >= 2.0); ys, xs = ys[keep], xs[keep]
    F = np.stack([sub[ys+4*j, xs+4*i] for j in range(4) for i in range(4)], 1)
    F = (F - m[ys, xs][:, None]) / (sd[ys, xs][:, None] + 1e-3)
    order = np.lexsort(np.round(F*2).T[::-1]); F, ys, xs = F[order], ys[order], xs[order]
    buckets = {}
    for k in range(1, K+1):
        ok = np.where(np.abs(F[k:] - F[:-k]).mean(1) < 0.12)[0]
        ax, ay, bx, by = xs[ok], ys[ok], xs[ok+k], ys[ok+k]
        flip = (bx < ax) | ((bx == ax) & (by < ay))
        ax, bx = np.where(flip, bx, ax), np.where(flip, ax, bx); ay, by = np.where(flip, by, ay), np.where(flip, ay, by)
        dx, dy = bx-ax, by-ay; far = np.hypot(dx, dy) >= MINS
        for t in zip(ax[far], ay[far], dx[far], dy[far]):
            buckets.setdefault((t[2]//4, t[3]//4), []).append(t)
    ranked = sorted(buckets.values(), key=len, reverse=True)
    second = len(ranked[1]) if len(ranked) > 1 else 0
    res = (0, None, 0, second, len(F))
    r = y - cv2.blur(y, (3,3))
    for lst in ranked[:4]:
        if len(lst) < 12: break
        a = np.array(lst); dx0, dy0 = int(np.median(a[:,2])), int(np.median(a[:,3]))
        x0, y0 = max(0, a[:,0].min()-32), max(0, a[:,1].min()-32); x1, y1 = min(w, a[:,0].max()+B+32), min(h, a[:,1].max()+B+32)
        for ddx in (-1, 0, 1):
            for ddy in (-1, 0, 1):
                dx, dy = dx0+ddx, dy0+ddy
                X0, Y0 = max(x0, -dx), max(y0, -dy); X1, Y1 = min(x1, w-dx), min(y1, h-dy)
                if X1-X0 < 32 or Y1-Y0 < 32: continue
                A, Bb = y[Y0:Y1, X0:X1], y[Y0+dy:Y1+dy, X0+dx:X1+dx]
                Ar, Br = r[Y0:Y1, X0:X1], r[Y0+dy:Y1+dy, X0+dx:X1+dx]
                ni, vi = ncc(A, Bb, 24); nr, vr = ncc(Ar, Br, 24)
                good = ((nr >= 0.6) & (ni >= 0.95) & (vi >= 64) & (vr > 1)).astype(np.uint8)
                nl, _, st, _ = cv2.connectedComponentsWithStats(good, 8)
                big = int(st[1:, cv2.CC_STAT_AREA].max()) if nl > 1 else 0
                if big > res[0]: res = (big, (dx, dy), len(lst), second, len(F))
    if res[1] is not None:
        def comp(d):
            dx, dy = d
            X0, Y0, X1, Y1 = max(0, -dx), max(0, -dy), min(w, w-dx), min(h, h-dy)
            if X1-X0 < 32 or Y1-Y0 < 32: return 0
            A, Bb = y[Y0:Y1, X0:X1], y[Y0+dy:Y1+dy, X0+dx:X1+dx]
            Ar, Br = r[Y0:Y1, X0:X1], r[Y0+dy:Y1+dy, X0+dx:X1+dx]
            ni, vi = ncc(A, Bb, 24); nr, vr = ncc(Ar, Br, 24)
            good = ((nr >= 0.6) & (ni >= 0.95) & (vi >= 64) & (vr > 1)).astype(np.uint8)
            nl, _, st, _ = cv2.connectedComponentsWithStats(good, 8)
            return int(st[1:, cv2.CC_STAT_AREA].max()) if nl > 1 else 0
        dx, dy = res[1]
        per = max([comp((ex, ey)) for ex in (2*dx, dx//2, dx-(dx//2)) for ey in (2*dy, dy//2, dy-(dy//2)) if (ex, ey) != (dx, dy) and abs(ex)+abs(ey) > 8] + [0])
        res = res + (per,)
    else:
        res = res + (0,)
    return res, y.size


def make_clones(photo_dirs, out, n):
    """Soft-edged clones: an elliptical patch (1-5% of the frame) moved 15-60% of the frame,
    edge feathered with a Gaussian of 1 px up to 1.2% of the long side, saved at quality 90,
    plus a WhatsApp-style copy (1600 px, quality 75)."""
    import glob
    import hashlib
    import random
    from pathlib import Path
    Path(out).mkdir(parents=True, exist_ok=True)
    fs = []
    for d in photo_dirs:
        fs += sorted(glob.glob(f"{d}/**/*.JPG", recursive=True)) + sorted(glob.glob(f"{d}/*.jpg"))
    rng = random.Random(3)
    rng.shuffle(fs)
    made = 0
    for f in fs:
        if made >= n:
            break
        try:
            im = Image.open(f)
            im.load()
            if im.width * im.height < 1.5e6 or not im.getexif().get(271):
                continue
            rgb = np.array(ImageOps.exif_transpose(im).convert("RGB"))
        except Exception:
            continue
        h, w = rgb.shape[:2]
        r = random.Random(f)
        area = r.uniform(0.01, 0.05) * h * w
        ax = int(np.sqrt(area / np.pi) * r.uniform(0.7, 1.4))
        ay = int(area / np.pi / ax)
        sx, sy = r.randint(ax + 10, w - ax - 10), r.randint(ay + 10, h - ay - 10)
        for _ in range(100):
            dx, dy = int(r.uniform(-0.6, 0.6) * w), int(r.uniform(-0.3, 0.3) * h)
            tx, ty = sx + dx, sy + dy
            if ax + 5 < tx < w - ax - 5 and ay + 5 < ty < h - ay - 5 and np.hypot(dx, dy) > 0.15 * max(h, w):
                break
        else:
            continue
        cm = np.zeros((h, w), np.uint8)
        cv2.ellipse(cm, (sx, sy), (ax, ay), r.uniform(0, 180), 0, 360, 255, -1)
        M = np.float32([[1, 0, dx], [0, 1, dy]])
        moved = cv2.warpAffine(rgb, M, (w, h))
        alpha = cv2.GaussianBlur(cv2.warpAffine(cm, M, (w, h)), (0, 0), r.uniform(1, 0.012 * max(h, w)))[..., None] / 255.0
        cl = (rgb * (1 - alpha) + moved * alpha).round().clip(0, 255).astype(np.uint8)
        k = hashlib.sha1(f.encode()).hexdigest()[:8]
        Image.fromarray(cl).save(f"{out}/{k}_clone_q90.jpg", quality=90)
        wa = Image.fromarray(cl)
        wa.thumbnail((1600, 1600), Image.LANCZOS)
        wa.save(f"{out}/{k}_clone_wa.jpg", quality=75)
        made += 1
    print(made, "clones")


if __name__ == "__main__":
    if sys.argv[1] == "clones":
        import argparse
        ap = argparse.ArgumentParser()
        ap.add_argument("mode")
        ap.add_argument("--photos", nargs="+", required=True)
        ap.add_argument("--out", required=True)
        ap.add_argument("--n", type=int, default=60)
        a = ap.parse_args()
        make_clones(a.photos, a.out, a.n)
    else:
        for p in sys.argv[2:]:
            try:
                (big, d, cnt, sec, n, per), area = run(p)
                print(f"{big / area * 1e4:.2f}\t{big}\t{d}\t{cnt}\t{sec}\t{n}\t{per}\t{p}", flush=True)
            except Exception as e:  # noqa: BLE001
                print(f"ERR\t{e}\t{p}", flush=True)
