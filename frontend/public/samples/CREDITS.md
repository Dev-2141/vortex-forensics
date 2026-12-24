# Example photos: sources, licence and what each file really is

Every example case in Vortex starts from a real photo taken on a real phone. Nothing here is drawn.
`frontend/scripts/build_samples.py` makes all of them, so each edit can be rebuilt and checked.

## Source photos

From the metadata-extractor-images collection, https://github.com/drewnoakes/metadata-extractor-images
(commit a362926, folder `jpg/`). Its README says: "You are free to use these media files however you wish."

| Source file | Camera (from its EXIF) |
|---|---|
| `Google Pixel 2.jpg` | Google Pixel 2 |
| `Apple iPhone 4S.jpg` | Apple iPhone 4S |
| `Apple iPhone 5.jpg` | Apple iPhone 5 |

## The files and the truth about each

| File | What it is | What Vortex should say |
|---|---|---|
| `capitol_pixel2.jpg` | The Pixel 2 photo, byte for byte as published. | Genuine camera original |
| `capitol_ai_eraser.jpg` | The same photo with a car and a lamp post removed by LaMa (AI inpainting), saved at full resolution with the camera's EXIF kept. Mask: `masks/capitol_ai_eraser.png`. | AI-edited, with no label saying so |
| `capitol_whatsapp.jpg` | The same photo resized to 1600 px and saved at JPEG quality 70 with the metadata stripped, as WhatsApp does. | Re-compressed copy; the original cannot be vouched for |
| `beach_ai_label.jpg` | The iPhone 4S photo with people and a bottle removed by LaMa, saved with the IPTC label `compositeWithTrainedAlgorithmicMedia` that AI editors write. Mask: `masks/beach_ai_label.png`. | AI-edited, and labelled as such |
| `beach_cloned.jpg` | The same iPhone 4S photo with one couple copied further along the shore (copy-move with a soft-edged clone stamp: pixels copied as they are, edge feathered with a Gaussian of about 11 px). Mask: `masks/beach_cloned.png`. | Manipulated (copy-move). Caught by copy-move v2 since Dec 17 2026, see below |
| `flowers_export.png` | A 1280 × 960 crop of the iPhone 5 photo exported to PNG, which drops all metadata. | Real picture with no camera record |

## Tools used for the edits

- LaMa, Suvorov et al., "Resolution-robust Large Mask Inpainting with Fourier Convolutions", WACV 2022, run through IOPaint (Apache-2.0).
- OpenCV `seamlessClone` (Apache-2.0) for the copied couple.

## Former miss, fixed

Until Dec 17 2026 the copy-move check compared blocks on a 640 px copy of the photo and missed
`beach_cloned.jpg`: shrinking a 3264 px photo moves the copied pixels by a fraction of a pixel, so the
two copies no longer matched block for block. Copy-move v2 (`frontend/src/lib/copymove.ts`) works on a
1536 px copy, uses block matching only to propose offsets, and then proves a clone by correlating the
fine grain (high-pass residual) of the two areas, which a clone carries with it and a look-alike does
not. It finds this copy at offset (563, 10) on the 1536 px copy. Its measured rates are in
`docs/evaluation.md`.
