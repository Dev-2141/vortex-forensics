"""Builds the encoder signature database (frontend/src/lib/encoders.json) from camera JPEGs.

For every JPEG with a camera make in its EXIF, the quantisation tables (luminance and chrominance,
in the zig-zag order they are stored in) are hashed the way frontend/src/lib/encoders.ts hashes them,
and the hash is listed with the camera make, model and software that wrote them. Tables that equal
the IJG standard tables at some quality are left out: libjpeg-style encoders in almost every app write
those, so they say nothing about the camera.
Usage: build_encoder_db.py <out.json> <folder> [<folder> ...]
"""
import sys, os, json, struct
from collections import defaultdict

def dqt_tables(b):
    o, out = 2, {}
    while o < len(b) - 4:
        if b[o] != 0xFF: o += 1; continue
        m = b[o + 1]
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7: o += 2; continue
        L = struct.unpack('>H', b[o + 2:o + 4])[0]
        if m == 0xDB:
            p, end = o + 4, o + 2 + L
            while p < end:
                pq, tq = b[p] >> 4, b[p] & 15; p += 1
                vals = [struct.unpack('>H', b[p + 2 * i:p + 2 * i + 2])[0] for i in range(64)] if pq else list(b[p:p + 64])
                p += 128 if pq else 64
                out.setdefault(tq, vals)
        if m == 0xDA: break
        o += 2 + L
    return out

def fnv(s, seed):
    h = seed
    for ch in s.encode():
        h ^= ch; h = (h * 0x01000193) & 0xFFFFFFFF
    return h

def key(tabs):
    s = '|'.join(','.join(map(str, tabs[i])) for i in sorted(tabs) if i < 2)
    return f'{fnv(s, 0x811C9DC5):08x}{fnv(s, 0x01000193 ^ 0x5BD1E995):08x}'

STD_L = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]
def ijg(q):
    s = 5000 // q if q < 50 else 200 - 2 * q
    return [min(255, max(1, (STD_L[ZZ[i]] * s + 50) // 100)) for i in range(64)]
IJG_L = {tuple(ijg(q)) for q in range(1, 101)}

from PIL import Image
out, dirs = sys.argv[1], sys.argv[2:]
db = defaultdict(lambda: defaultdict(int))
files = 0
for d in dirs:
    for dp, _, fn in os.walk(d):
        for f in fn:
            if not f.lower().endswith(('.jpg', '.jpeg')): continue
            path = os.path.join(dp, f)
            try:
                b = open(path, 'rb').read()
                ex = Image.open(path).getexif()
            except Exception:
                continue
            make = str(ex.get(271, '')).strip().strip('\x00')
            model = str(ex.get(272, '')).strip().strip('\x00')
            sw = str(ex.get(305, '')).strip().strip('\x00')
            if not make: continue
            t = dqt_tables(b)
            if 0 not in t or tuple(t[0]) in IJG_L: continue
            files += 1
            db[key(t)][(make, model, sw[:40])] += 1
entries = {k: [[mk, md, sw, n] for (mk, md, sw), n in sorted(v.items(), key=lambda x: -x[1])] for k, v in db.items()}
json.dump({'built': 'build_encoder_db.py', 'files': files, 'tables': len(entries), 'entries': entries}, open(out, 'w'), separators=(',', ':'))
print(files, 'files,', len(entries), 'table sets')
