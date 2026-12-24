#!/usr/bin/env python3
"""Made-up splices for measuring the classic pixel checks (ELA, JPEG ghosts, noise) on the kind of edit
they are built for: a patch from another photo pasted in.

Each target photo gets an elliptical patch (2 to 8% of the frame) cut from a different photo. The donor is
first saved at JPEG quality 60 to 80 (as a picture taken from the web would be) and its noise differs from
the target's; the edge is feathered by 1 to 6 px. The composite is saved at quality 92 with the target's
EXIF kept, plus a WhatsApp-style copy (1600 px, quality 75, metadata stripped).

  VX_PHOTOS=dir1:dir2 python -I scripts/make_splices.py OUT_DIR N
"""
import glob, hashlib, io, json, os, random, sys
import numpy as np, cv2
from PIL import Image, ImageOps

out, n = sys.argv[1], int(sys.argv[2])
fs = []
for d in os.environ['VX_PHOTOS'].split(os.pathsep):
    fs += sorted(glob.glob(f'{d}/*.jpg')) + sorted(glob.glob(f'{d}/**/*.JPG', recursive=True))
rng = random.Random(41); rng.shuffle(fs)
ok = []
for f in fs:
    try:
        im = Image.open(f); im.load()
        if im.width * im.height >= 1.5e6 and im.getexif().get(271): ok.append(f)
    except Exception:
        pass
truth = {}; made = 0
for i, f in enumerate(ok):
    if made >= n: break
    donor = ok[(i + 7) % len(ok)]
    r = random.Random(f + 'splice')
    t = Image.open(f); exif = t.info.get('exif'); t = ImageOps.exif_transpose(t).convert('RGB')
    dimg = ImageOps.exif_transpose(Image.open(donor)).convert('RGB')
    buf = io.BytesIO(); dimg.save(buf, 'JPEG', quality=r.randint(60, 80)); dimg = Image.open(buf).convert('RGB')
    W, H = t.size
    dimg = dimg.resize((W, H), Image.LANCZOS) if dimg.size != (W, H) else dimg
    a = np.array(t); b = np.array(dimg)
    area = r.uniform(0.02, 0.08) * W * H
    ax = int(np.sqrt(area / np.pi) * r.uniform(0.7, 1.4)); ay = int(area / np.pi / ax)
    cx, cy = r.randint(ax + 10, W - ax - 10), r.randint(ay + 10, H - ay - 10)
    sx, sy = r.randint(ax + 10, W - ax - 10), r.randint(ay + 10, H - ay - 10)
    M = np.float32([[1, 0, cx - sx], [0, 1, cy - sy]])
    moved = cv2.warpAffine(b, M, (W, H), borderMode=cv2.BORDER_REFLECT)
    m = np.zeros((H, W), np.uint8); cv2.ellipse(m, (cx, cy), (ax, ay), r.uniform(0, 180), 0, 360, 255, -1)
    alpha = cv2.GaussianBlur(m, (0, 0), r.uniform(1, 6))[..., None] / 255.0
    comp = (a * (1 - alpha) + moved * alpha).round().clip(0, 255).astype(np.uint8)
    k = hashlib.sha1(f.encode()).hexdigest()[:8]
    img = Image.fromarray(comp)
    img.save(f'{out}/{k}_splice_q92.jpg', quality=92, **({'exif': exif} if exif else {}))
    wa = img.copy(); wa.thumbnail((1600, 1600), Image.LANCZOS); wa.save(f'{out}/{k}_splice_wa.jpg', quality=75)
    cv2.imwrite(f'{out}/{k}_mask.png', m)
    truth[k] = dict(target=f, donor=donor, fraction=float((m > 0).mean()))
    made += 1
json.dump(truth, open(f'{out}/truth.json', 'w'), indent=0)
print(made)
