"""Splices that keep the pasted patch's own JPEG history, for the double-JPEG grid checks (BAG, ADQ).

make_splices.py resizes the donor photo to the target's size, which wipes the donor's 8 x 8 grid. Here
the patch is cut from the donor at its own size after the donor was saved at quality 60 to 80, and pasted
at a random offset, as a copy-paste between two JPEGs in an editor does. Two scenarios:
  A  target = camera original;              composite saved at quality 92
  B  target first saved at quality 70 to 80 (a shared copy); composite saved at quality 92
For each, the same target without a patch is written too (the genuine counterpart).
Usage: make_grid_splices.py <list of camera originals> <out dir> [n]
"""
import sys, io, random, hashlib
import numpy as np
import cv2
from PIL import Image, ImageOps

src, out = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 60
files = [l.strip() for l in open(src) if l.strip()]
ok = []
for f in files:
    try:
        im = Image.open(f)
        if im.width * im.height >= 1.5e6: ok.append(f)
    except Exception:
        pass
made = 0
for i, f in enumerate(ok):
    if made >= n: break
    donor = ok[(i + 11) % len(ok)]
    r = random.Random(f + 'gridsplice')
    t = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    d = ImageOps.exif_transpose(Image.open(donor)).convert('RGB')
    buf = io.BytesIO(); d.save(buf, 'JPEG', quality=r.randint(60, 80)); d = np.array(Image.open(buf).convert('RGB'))
    W, H = t.size
    area = r.uniform(0.02, 0.08) * W * H
    ax = int(np.sqrt(area / np.pi) * r.uniform(0.7, 1.4)); ay = int(area / np.pi / ax)
    if 2 * ax + 20 >= min(W, d.shape[1]) or 2 * ay + 20 >= min(H, d.shape[0]): continue
    cx, cy = r.randint(ax + 10, W - ax - 10), r.randint(ay + 10, H - ay - 10)
    sx, sy = r.randint(ax + 10, d.shape[1] - ax - 10), r.randint(ay + 10, d.shape[0] - ay - 10)
    # keep the paste off the 8 x 8 grid in at least one direction, as a free-hand paste nearly always is
    if (cx - sx) % 8 == 0 and (cy - sy) % 8 == 0: cx += 3
    m = np.zeros((H, W), np.uint8); cv2.ellipse(m, (cx, cy), (ax, ay), r.uniform(0, 180), 0, 360, 255, -1)
    alpha = (cv2.GaussianBlur(m, (0, 0), r.uniform(0.6, 3)) / 255.0)[..., None]
    patch = np.zeros((H, W, 3), np.uint8)
    y0, y1, x0, x1 = cy - ay - 10, cy + ay + 10, cx - ax - 10, cx + ax + 10
    patch[y0:y1, x0:x1] = d[sy - ay - 10:sy + ay + 10, sx - ax - 10:sx + ax + 10]
    k = hashlib.sha1(f.encode()).hexdigest()[:8]
    for scen in 'AB':
        base = Image.fromarray(np.array(t))
        if scen == 'B':
            b2 = io.BytesIO(); base.save(b2, 'JPEG', quality=r.randint(70, 80)); base = Image.open(b2).convert('RGB')
        a = np.array(base)
        base.save(f'{out}/{k}_{scen}_genuine.jpg', quality=92)
        comp = (a * (1 - alpha) + patch * alpha).round().clip(0, 255).astype(np.uint8)
        Image.fromarray(comp).save(f'{out}/{k}_{scen}_splice.jpg', quality=92)
    cv2.imwrite(f'{out}/{k}_mask.png', m)
    made += 1
print(made)
