"""Emulated face swaps for the face check (frontend/src/lib/faces.ts).

Face-swap tools (inswapper, SimSwap and others) generate the new face at a low resolution and paste it back.
This emulates that step without a face-swap model: the largest frontal face in a photo is replaced by the
face from another photo, passed through 128 x 128 px, colour-matched to the face it replaces and pasted
with a feathered oval mask. Each swap and its untouched photo are saved at quality 92 and WhatsApp-style
(1600 px, quality 75). Not a real deepfake tool: a model's output can be sharper or softer than this.
Usage: make_face_swaps.py <facephotos.json> <out dir>
"""
import sys, json, cv2, numpy as np, hashlib
from PIL import Image, ImageOps
items, out = json.load(open(sys.argv[1])), sys.argv[2]
casc = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml') if hasattr(cv2, 'data') and hasattr(cv2.data, 'haarcascades') else None
casc = casc if casc is not None and not casc.empty() else cv2.CascadeClassifier(sys.argv[3])
def load(f):
    return cv2.cvtColor(np.array(ImageOps.exif_transpose(Image.open(f)).convert('RGB')), cv2.COLOR_RGB2BGR)
def biggest(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY); s = 1000 / max(g.shape)
    sm = cv2.resize(g, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else g
    r = casc.detectMultiScale(sm, 1.1, 5, minSize=(48, 48)); s = min(1, s)
    if not len(r): return None
    x, y, w, h = max(r, key=lambda b: b[2]); return int(x / s), int(y / s), int(w / s), int(h / s)
faces = []
for it in items:
    img = load(it['f']); b = biggest(img)
    if b and b[2] >= 90: faces.append((it['f'], img, b))
truth = {}
for i, (f, img, (x, y, w, h)) in enumerate(faces):
    df, dimg, (dx, dy, dw, dh) = faces[(i + 5) % len(faces)]
    src = cv2.resize(dimg[dy:dy + dh, dx:dx + dw], (128, 128), interpolation=cv2.INTER_AREA)
    src = cv2.resize(src, (w, h), interpolation=cv2.INTER_LINEAR)
    dst = img[y:y + h, x:x + w]
    a, bb = cv2.cvtColor(src, cv2.COLOR_BGR2LAB).astype(np.float32), cv2.cvtColor(dst, cv2.COLOR_BGR2LAB).astype(np.float32)
    a = (a - a.mean((0, 1))) / (a.std((0, 1)) + 1e-6) * bb.std((0, 1)) + bb.mean((0, 1))
    src = cv2.cvtColor(a.clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)
    m = np.zeros((h, w), np.uint8); cv2.ellipse(m, (w // 2, int(h * 0.55)), (int(w * 0.38), int(h * 0.46)), 0, 0, 360, 255, -1)
    al = (cv2.GaussianBlur(m, (0, 0), max(2, w / 40)) / 255.0)[..., None]
    sw = img.copy(); sw[y:y + h, x:x + w] = (dst * (1 - al) + src * al).round().clip(0, 255).astype(np.uint8)
    k = hashlib.sha1(f.encode()).hexdigest()[:8]
    for tag, im in (('swap', sw), ('genuine', img)):
        pil = Image.fromarray(cv2.cvtColor(im, cv2.COLOR_BGR2RGB))
        pil.save(f'{out}/{k}_{tag}_q92.jpg', quality=92)
        wa = pil.copy(); wa.thumbnail((1600, 1600), Image.LANCZOS); wa.save(f'{out}/{k}_{tag}_wa.jpg', quality=75)
    truth[k] = {'photo': f, 'box': [x, y, w, h], 'size': [img.shape[1], img.shape[0]]}
json.dump(truth, open(f'{out}/truth.json', 'w'))
print(len(truth), 'swaps')
