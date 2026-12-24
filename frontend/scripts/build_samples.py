#!/usr/bin/env python3
"""Build the real example photos the app ships in public/samples/.

Every file starts from a real phone photo in the metadata-extractor-images
collection (github.com/drewnoakes/metadata-extractor-images, whose README says
"You are free to use these media files however you wish"). The edits are made
here, so the truth about each file is known:

  capitol_pixel2.jpg      untouched camera original (Google Pixel 2), bytes as published
  capitol_ai_eraser.jpg   same photo, car and lamp post removed by LaMa (AI inpainting), full resolution
  capitol_whatsapp.jpg    same photo resized to 1600 px and re-saved at quality 70, metadata stripped
  beach_ai_label.jpg      iPhone 4S photo, people and a bottle removed by LaMa, saved with the IPTC
                          "composite with trained algorithmic media" label that AI editors write
  beach_cloned.jpg        same iPhone 4S photo, one couple copied further along the shore (copy-move, soft-edged clone stamp)
  flowers_export.png      1280x960 crop of an iPhone 5 photo exported to PNG (no metadata)
  masks/*.png             where each edit is (white = changed)

LaMa (Suvorov et al., WACV 2022) runs through IOPaint (Apache-2.0), the same tool the
backend test set uses. IOPaint pins old packages, so run this from its own environment:
  python3.11 -m venv venv-gen && venv-gen/bin/pip install iopaint && venv-gen/bin/iopaint download --model lama
  venv-gen/bin/python scripts/build_samples.py --photos PATH/metadata-extractor-images/jpg --out public/samples
"""
from __future__ import annotations

import argparse
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

XMP_AI = (
    '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>'
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
    'xmlns:xmp="http://ns.adobe.com/xap/1.0/" '
    'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia" '
    'xmp:CreatorTool="LaMa inpainting via IOPaint (Vortex sample)"/></rdf:RDF></x:xmpmeta>'
    '<?xpacket end="w"?>'
)


def upright(path: Path, scale: float) -> tuple[np.ndarray, Image.Exif]:
    im = Image.open(path)
    exif = im.getexif()
    im = ImageOps.exif_transpose(im).convert("RGB")
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    exif[0x0112] = 1  # pixels are now upright
    return np.array(im), exif


def mask(shape, boxes, display_w=675) -> np.ndarray:
    """Ellipses around objects; boxes are given in a 675 px wide view of the photo."""
    s = shape[1] / display_w
    m = np.zeros(shape[:2], np.uint8)
    for x0, y0, x1, y1 in boxes:
        cv2.ellipse(m, (int((x0 + x1) / 2 * s), int((y0 + y1) / 2 * s)),
                    (int((x1 - x0) / 2 * s) + 6, int((y1 - y0) / 2 * s) + 6), 0, 0, 360, 255, -1)
    return cv2.dilate(m, np.ones((9, 9), np.uint8))


def lama(rgb: np.ndarray, m: np.ndarray) -> np.ndarray:
    from iopaint.model_manager import ModelManager
    from iopaint.schema import HDStrategy, InpaintRequest
    global _mm
    if "_mm" not in globals():
        _mm = ModelManager(name="lama", device="cpu")
    req = InpaintRequest(hd_strategy=HDStrategy.CROP, hd_strategy_crop_margin=196,
                         hd_strategy_crop_trigger_size=800, hd_strategy_resize_limit=2048)
    out = _mm(rgb.copy(), m, req)  # BGR
    return cv2.cvtColor(out.astype(np.uint8), cv2.COLOR_BGR2RGB)


def save_jpeg(rgb: np.ndarray, path: Path, q: int, exif: Image.Exif | None = None, xmp: str | None = None):
    kw = {"quality": q}
    if exif is not None:
        kw["exif"] = exif.tobytes()
    Image.fromarray(rgb).save(path, "JPEG", **kw)
    if xmp is not None:  # XMP goes in its own APP1 segment after the EXIF one
        data = path.read_bytes()
        body = b"http://ns.adobe.com/xap/1.0/\x00" + xmp.encode("utf-8")
        seg = b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body
        i = 2
        while data[i] == 0xFF and data[i + 1] in (0xE0, 0xE1):
            i += 2 + int.from_bytes(data[i + 2:i + 4], "big")
        path.write_bytes(data[:i] + seg + data[i:])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--photos", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    out = a.out
    (out / "masks").mkdir(parents=True, exist_ok=True)
    pixel = a.photos / "Google Pixel 2.jpg"
    beach = a.photos / "Apple iPhone 4S.jpg"
    flowers = a.photos / "Apple iPhone 5.jpg"

    # 1. Camera original, unchanged bytes.
    shutil.copyfile(pixel, out / "capitol_pixel2.jpg")

    # 2. AI eraser on the same photo, camera EXIF kept, no AI label (as when a label is stripped).
    rgb, exif = upright(pixel, 1.0)
    m = mask(rgb.shape, [(560, 712, 622, 748), (598, 612, 632, 784)])
    save_jpeg(lama(rgb, m), out / "capitol_ai_eraser.jpg", 92, exif)
    Image.fromarray(m).save(out / "masks" / "capitol_ai_eraser.png", optimize=True)

    # 3. WhatsApp-style forward: 1600 px long side, quality 70, metadata stripped.
    im = ImageOps.exif_transpose(Image.open(pixel)).convert("RGB")
    im.thumbnail((1600, 1600), Image.LANCZOS)
    im.save(out / "capitol_whatsapp.jpg", "JPEG", quality=70)

    # 4. AI edit with the label AI editors write.
    rgb, exif = upright(beach, 1.0)
    m = mask(rgb.shape, [(150, 118, 250, 176), (336, 132, 404, 176), (258, 290, 288, 338)])
    save_jpeg(lama(rgb, m), out / "beach_ai_label.jpg", 92, exif, XMP_AI)
    Image.fromarray(m).save(out / "masks" / "beach_ai_label.png", optimize=True)

    # 5. Copy-move: the left couple copied further along the shore with a soft-edged
    #    clone stamp (pixels copied as they are, edge feathered over a few pixels).
    s = rgb.shape[1] / 675
    src_c = (int(200 * s), int(150 * s))
    dst_c = (int(530 * s), int(156 * s))
    cm = np.zeros(rgb.shape[:2], np.uint8)
    cv2.ellipse(cm, src_c, (int(56 * s), int(34 * s)), 0, 0, 360, 255, -1)
    dx, dy = dst_c[0] - src_c[0], dst_c[1] - src_c[1]
    shift = np.float32([[1, 0, dx], [0, 1, dy]])
    h, w = cm.shape
    moved = cv2.warpAffine(rgb, shift, (w, h))
    alpha = cv2.GaussianBlur(cv2.warpAffine(cm, shift, (w, h)), (0, 0), 3 * s)[..., None] / 255.0
    cl = (rgb * (1 - alpha) + moved * alpha).round().clip(0, 255).astype(np.uint8)
    save_jpeg(cl, out / "beach_cloned.jpg", 90, exif)
    dm = np.zeros_like(cm)
    cv2.ellipse(dm, dst_c, (int(56 * s), int(34 * s)), 0, 0, 360, 255, -1)
    Image.fromarray(dm).save(out / "masks" / "beach_cloned.png", optimize=True)

    # 6. PNG export, no metadata.
    #    A 1280x960 crop at full resolution, so the pixels are not resampled.
    im = ImageOps.exif_transpose(Image.open(flowers)).convert("RGB")
    left, top = (im.width - 1280) // 2 // 8 * 8, (im.height - 960) // 2 // 8 * 8
    im.crop((left, top, left + 1280, top + 960)).save(out / "flowers_export.png", optimize=True)

    for f in sorted(out.rglob("*")):
        if f.is_file():
            print(f"{f.relative_to(out)}  {f.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
