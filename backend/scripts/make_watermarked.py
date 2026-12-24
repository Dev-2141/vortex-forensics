"""Test pictures for the invisible-watermark reader (frontend/src/lib/watermark.ts).

Each camera photo is scaled to at most 1024 px (the size image generators output) and marked with the
open `invisible-watermark` library exactly as Stable Diffusion's scripts do: SD 1.x ("StableDiffusionV1",
BGR input) or SDXL (diffusers' 48-bit message, RGB passed as BGR). Each is saved as PNG, JPEG quality 92
and JPEG quality 75; the unmarked picture is saved the same three ways.
Usage: make_watermarked.py <list of photos> <out dir> [n]
"""
import sys, cv2, numpy as np
from PIL import Image, ImageOps
from imwatermark import WatermarkEncoder
src, out = sys.argv[1], sys.argv[2]
n = int(sys.argv[3]) if len(sys.argv) > 3 else 60
SDXL = [int(b) for b in bin(0b101100111110110010010000011110111011000110011110)[2:]]
files = [l.strip() for l in open(src) if l.strip()][:n]
for i, f in enumerate(files):
    im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    im.thumbnail((1024, 1024), Image.LANCZOS)
    rgb = np.array(im)
    kind = 'sd1' if i % 2 == 0 else 'sdxl'
    enc = WatermarkEncoder()
    if kind == 'sd1':
        enc.set_watermark('bytes', b'StableDiffusionV1')
        marked = Image.fromarray(enc.encode(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), 'dwtDct')[:, :, ::-1])
    else:
        enc.set_watermark('bits', SDXL)
        marked = Image.fromarray(enc.encode(rgb.copy(), 'dwtDct'))  # what diffusers does: RGB passed as BGR
    k = f.split('/')[-1].split('_')[0]
    for tag, img in (('marked_' + kind, marked), ('plain', im)):
        img.save(f'{out}/{k}_{tag}.png')
        img.save(f'{out}/{k}_{tag}_q92.jpg', quality=92)
        img.save(f'{out}/{k}_{tag}_q75.jpg', quality=75)
print(len(files))
