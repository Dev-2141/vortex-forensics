# Vortex measured error rates

Every number on this page was measured on images that played no part in training or fitting.
Where a number is weak, it is shown anyway. The newest measurements (eval v5, 18 to 19 December
2026) come first; the earlier ones follow for the record.

## Eval v6 (24 December 2026): the features that completed the All menu

These were measured with the app's own modules (`dq.ts`, `watermark.ts`, `faces.ts`, `phash.ts`,
`encoders.ts`) run in Node 22 on pictures decoded by libvips, and spot-checked in headless Chrome, where
the same files gave the same numbers (for example the ADQ patch of a test splice: 3.85% of the frame in
both). Thresholds were set on one part of each set and the rates below are on pictures they were not set on.

### Double JPEG grid (ADQ, BAG)

The eval v5 splices resize the donor photo, which wipes its 8 × 8 grid, so a new set keeps the pasted
patch's own JPEG history (`backend/scripts/make_grid_splices.py`): 80 camera originals, each with a patch
(2 to 8% of the frame, feathered) cut from another photo saved at quality 60 to 80, pasted off the grid.
A: the target is the camera original. B: the target was first saved at quality 70 to 80, as a shared
copy is. Both saved at 92, with the untouched counterparts saved the same way.

| Set (held out) | Flagged moderate (ADQ) | Weak note (BAG) | Either |
|---|---|---|---|
| B splices (target shared before), 40 | 30 | 2 | 31 |
| A splices (target a camera original), 40 | 6 | 2 | 8 |
| B genuine, 40 | 1 | 0 | 1 |
| A genuine, 80 | 0 | 0 | 0 |
| 345 camera originals, quality-92 and WhatsApp copies | 0 | 7 | 7 |

So ADQ finds most patches pasted into a picture that had been shared before, and few in camera
originals (it needs an earlier, coarser save). BAG adds little and stays a weak note. Not covered: real
Photoshop splices, patches that were resized or blurred, and pictures saved at a high quality first.

### Encoder signature database

171 table sets from 420 camera JPEGs (both collections; IJG standard tables left out). Leaving each file
out and looking it up among the others: 282 matched tables from the same make, 24 matched only other
makes, 114 matched nothing. Because makers share tables, a mismatch with the EXIF make is a note only.

### Invisible watermark (Stable Diffusion)

60 camera photos scaled to 1,024 px and marked with the `invisible-watermark` library exactly as
Stable Diffusion's scripts do (30 with SD 1.x's message, 30 with SDXL's), against the same 60 unmarked
(`backend/scripts/make_watermarked.py`):

| Saved as | Marked found | Unmarked flagged |
|---|---|---|
| PNG | 50 of 60 (26 SD 1.x, 24 SDXL) | 0 of 60 |
| JPEG quality 92 | 0 of 60 | 0 of 60 |
| JPEG quality 75 | 0 of 60 | 0 of 60 |

On the 465 genuine camera photos and their copies of eval v5, the reader found no watermark. The mark does not survive a JPEG save (the library's own decoder fails on these too), so it is only
found on files saved straight from the generator.

### Face check

The face finder is OpenCV's frontal-face cascade evaluated in the browser; on 12 photos with faces it
found the same faces as OpenCV. No face-swap model or test set could be obtained here, so swaps were
emulated (`backend/scripts/make_face_swaps.py`): the largest face in 23 photos replaced by a face from
another photo passed through 128 × 128 px, colour-matched and pasted with a feathered oval, as
face-swap tools paste their low-resolution output. With the WhatsApp copies, 46 swapped pictures and 46 genuine.

| | Result |
|---|---|
| Swapped faces found by the face finder | 41 of 46 |
| Swapped faces marked softer than their surroundings (below 0.4) | 9 of 41 |
| Genuine faces marked | 2 of 158 |
| 465 genuine camera photos and copies with the weak note | 10 (2.2%); the face finder also reports faces in textures, which is part of this |

Too few pictures, and not real deepfakes, so the check is a weak lead and never decides the verdict.

### Similar pictures (perceptual hash)

The 155 camera originals against their own copies and edits, and against each other. A match is at most
10 of 63 bits apart, compared across the four quarter turns.

| Pairs | Matched |
|---|---|
| Original and its quality-92 copy | 155 of 155 |
| Original and its WhatsApp-style copy | 155 of 155 |
| Original and its AI-edited copies (quality 92 and WhatsApp) | 666 of 668 |
| Different scenes (9,009 pairs) | 0 |
| Colour-chart photos from different cameras (2,926 pairs) | 261 (the same subject) |

### Video

Checked on the C2PA project's sample videos and Big Buck Bunny (MP4, H.264): metadata, tracks, sync-frame
counts and content credentials read; keyframes taken at scene changes (7 of 8 at cuts for Big Buck
Bunny). Not measured: a picture check's error rates on video frames, so a video case decides only on
labels and content credentials.

## Eval v5 (18 to 19 December 2026): the classic checks, credentials, labels, signing, speed

### How the classic checks were measured

Every browser check was run with the app's own code in headless Chrome (`frontend/measure.html`,
driven by a small Puppeteer script that calls `intake`, `runChecks` and `finalize` exactly as a new
case does; the AI detector was switched off for this run because it is measured separately above).

| Set | Images |
|---|---|
| Genuine | 155 camera originals from 155 camera models (`metadata-extractor-images` and the digicam collection), the same saved again at quality 92, and a WhatsApp-style copy (1600 px, quality 75, metadata removed): 463 |
| AI-edited | the eval v3 inpainting set (LaMa, MAT, MI-GAN, FcF, ZITS, latent diffusion) at quality 92 and WhatsApp-style: 668 |
| Spliced | 60 photos with an elliptical patch (2 to 8% of the frame) pasted from another photo first saved at quality 60 to 80, edge feathered 1 to 6 px, saved at 92 with EXIF kept, plus WhatsApp copies (`backend/scripts/make_splices.py`): 120 |
| Cloned | the copy-move v2 set: 26 real scenes and 34 colour charts, quality 90 and WhatsApp: 120 |

"Flagged" means a moderate or strong finding, the kind that can move the verdict.

| Check | Genuine flagged | AI-edited flagged | Spliced flagged | Cloned flagged |
|---|---|---|---|---|
| AI labels and credentials | 0 of 463 | 0 of 668 (none carried a label) | 0 | 0 |
| Camera metadata | 0 (weak notes on 20) | 0 (weak notes on 16) | 0 | 0 |
| File structure | 1 of 463 | 0 | 0 | 0 |
| Embedded thumbnail | 2 of 155 originals (after the fix below) | not testable (no thumbnails) | 0 | 0 |
| Error level analysis | 71 of 463 (15%) | 113 of 668 (17%) | 29 of 120 (24%) | 2 of 52 scenes |
| JPEG ghosts | 24 of 463 (5%) | 42 of 668 (6%) | 10 of 120 (8%) | 0 |
| Noise residual | weak leads only: 38% of genuine, 39% of AI edits, 52% of splices | | | |
| Frequency spectrum | 0 (weak notes on 8) | 0 (weak notes on 10) | 0 | 0 |
| Copy-move | 1 of 463 | 5 of 668 | 0 | 32 of 52 real scenes (17 of 26 at quality 90, 15 of 26 WhatsApp); 0 of 68 colour charts |
| Histogram | 0 | 0 | 0 | 0 |
| Threat scan | 4 of 155 originals (after the fix below; 3 hold real Windows program code in leftover memory-card data) | 0 | 0 | 0 |

What changed because of these numbers:

- **ELA and JPEG ghosts no longer decide the verdict.** They flagged genuine photos about as often as
  edited ones, so their flags are now shown as weak leads with their maps. Re-scoring the same
  results with the verdict rule: genuine photos called "Likely manipulated" fall from 14 of 463 to 3;
  splices called "Likely manipulated" fall from 5 of 120 to 0 (none was caught by any other check).
- **Camera trailers are noted, not alarmed** (threat scan, in the browser and the backend, and the
  structure check). A second JPEG right after the picture (camera previews), zero padding followed by
  leftover memory-card data, Samsung focus records and zeros ending in an end marker are what cameras
  themselves write. Code-like text inside binary data is ignored. Strong threat alerts on the 155
  originals: 14 before, 4 after. Planted ZIP, PE, PHP and appended data are still caught, also behind
  zero padding; random data hidden behind 128 or more zero bytes is now only a low note.
- **Night shots no longer fail the thumbnail check.** The dark sky looked like a black letterbox bar;
  the thumbnail is now also compared whole. "Different picture" on genuine originals: 3 before, 0 after.

Not covered: real-world splices made in Photoshop or similar, edits by commercial AI apps, and
photos from phones newer than those in the two collections.

### Content credentials (C2PA)

The signature and the hash binding are now checked in the browser with the official C2PA SDK
(`@contentauth/c2pa-web` 0.17.5, MIT, loaded only for files that carry credentials). On the C2PA
project's own test files: `CA.jpg` and `C.jpg` verify; `E-sig-CA.jpg` (signature altered) is
reported as not verifying; `XCA.jpg` (picture changed after signing) is reported as broken
credentials and the case reads "Likely manipulated". The signer is shown but not checked against a
C2PA trust list.

### Visible AI labels in the browser

The label reader now runs in the browser with the backend's own PP-OCRv4 models (15.6 MB, Apache-2.0,
fetched the first time a picture is checked). Matching tolerates words run together and a capital I
read as l, in both places. Measured with `backend/scripts/eval_labels.py`, a line-for-line copy of
the browser reader, on synthetic labels (20 label texts, five fonts, random corner, size, colour and
opacity):

| Set | Result |
|---|---|
| 60 held-out photos with a label, quality 90 | 54 found (39 as explicit AI wording, 15 as a product name) |
| The same after a WhatsApp-style save | 49 found |
| 691 genuine photos | 0 flagged |

The 60 photos used while writing the matching rules (58 found) are not counted above. Logo-only
marks (the Gemini sparkle, the DALL-E squares) are not read.

### Copy-move

A wider candidate search (12 offsets, each with its own repeat test) found two more clones but
called 28 of 666 genuine photos a possible clone (v2: 2), so copy-move v2 stays. 34 of the 60 test
clones turned out to be colour charts, whose flat squares carry no texture to match.

### Signed reports

Reports now carry the public key and the exact signed text, download as a signed file and verify in
any browser (Reports > Verify a report) or with `node frontend/scripts/verify-report.mjs`. Tested in
headless Chrome: an untouched report verifies; a changed verdict fails; a wrong evidence picture is
caught; a report signed before importing a new key still verifies with its own key.

### Speed

| | Before | After |
|---|---|---|
| Full analysis, three test photos | 4.9 s, 14.3 s, 20.9 s | 4.4 s, 4.9 s, 7.3 s (same results) |
| Copy-move alone, slowest test photo | 18.4 s | 7.0 s (bit-identical box filter, shared window statistics, earlier stop of the repeat test) |
| JavaScript for the first page | 1,063 KB (341 KB compressed) | 468 KB (154 KB compressed) |

Copy-move and the label reader now run in web workers from the start of the analysis. Measured in
headless Chrome on a 4-core cloud machine; a laptop will differ.

## Eval v4 (18 December 2026): detector v4

### What changed

- **More and harder training edits.** 508 more 1024 px training crops from the same 127 train-split photos
  (LaMa, MAT, MI-GAN and FCF), half of them pasted back with a soft edge (a 3 to 12 px feather inside the
  mask, as phone and desktop editors blend), and 48 latent-diffusion crops (IOPaint ldm at 512 px, 10 steps).
  929 edited crops in all, was 378. The two photo collections hold no more photos that pass the filters
  (366 in all), so the new crops come from new places in the same photos.
- **Vortex TraceNet v3**: TraceNet v2 fine-tuned for 6 rounds on the larger set (214 040 patches, was
  87 120), with shrinking down to 30% (was 45%), which is what WhatsApp does to a 4000 px photo.
  Same architecture and size, so the app's speed is unchanged. `backend/vortex/weights/tracenet_v3.pt`,
  `frontend/src/assets/tracenet.onnx`. On the same check patches it scores 0.898 AUC against 0.891 for v2:
  on its own a small gain.
- **Detector v4**: gradient-boosted trees (150 trees of depth 3, scikit-learn HistGradientBoosting)
  replace the logistic regression, one model per group as before. The trees are exported as plain arrays
  in `detector_v4.json` and scored by a dozen lines in the backend (`ai_models.detector_probability`) and
  the app (`tracenet.ts`); both give the same probability to 1e-15 on 200 test images.
- **A second edit on every eval photo** (another model, another place, half soft-edged) and latent
  diffusion on 24 more, so the eval set has 668 edits (was 330) on the same 155 photos.
- **Measured by cross-validation grouped by camera** (`native_eval.py cv`): 5 folds over all 155
  calibration and test photos, every image judged by a model and thresholds fitted without any photo of its
  camera model. The fixed test split of eval v3 has only 71 photos, and the cross-validation showed it is
  harder than average for both detectors, so its rates move a lot from one model to the next. The detector
  the app ships is fitted on all 155 photos.
- Calibration folds are now grouped by camera too (they were by photo, which let photos of one camera
  model sit on both sides).

### Detector v3 against detector v4, same protocol

Cross-validation over 155 photos, 1 133 images (465 genuine, 668 AI-edited). Both recipes refitted in
every fold. 95% intervals resample whole photos. Raw numbers: [eval-v4.json](eval-v4.json).

| | Detector v3 (TraceNet v2, logistic) | **Detector v4 (TraceNet v3, trees)** |
|---|---|---|
| Genuine wrongly called AI | 5.6% (3.2 to 8.2%) | **3.9%** (1.7 to 6.5%) |
| AI edits wrongly cleared | 9.3% (6.8 to 12.1%) | **9.1%** (6.9 to 11.6%) |
| Inconclusive | 39.1% (35.3 to 42.6%) | **31.7%** (28.5 to 34.8%) |
| AI edits caught | 44.9% | **56.3%** |
| Genuine cleared | 65.0% | **68.6%** |
| AUC | 0.875 | **0.904** |

| By group | v3 false alarms / cleared / inconclusive | v4 false alarms / cleared / inconclusive |
|---|---|---|
| Camera files (644 images) | 6.1% / 9.0% / 16.0% | 4.5% / 9.9% / 8.1% |
| Shared copies (489 images) | 4.5% / 9.6% / 69.5% | 2.6% / 8.4% / 62.8% |

| Edits by model | v3 cleared / caught | v4 cleared / caught |
|---|---|---|
| LaMa | 6.9% / 51.7% | 5.2% / 61.2% |
| MAT | 9.8% / 42.0% | 9.8% / 53.6% |
| MI-GAN | 11.5% / 45.9% | 4.9% / 62.3% |
| FCF | 7.0% / 48.4% | 7.0% / 60.2% |
| Latent diffusion (58) | 17.2% / 29.3% | **20.7%** / 41.4% |
| ZITS, never trained on | 7.6% / 43.9% | **12.9%** / 51.5% |
| Soft-edged pastes | 10.8% / 46.9% | 9.3% / 58.3% |

Separating the two changes (same cross-validation, AUC): logistic on TraceNet v2 0.875, logistic on
TraceNet v3 0.875, trees on TraceNet v2 0.895, trees on TraceNet v3 0.904. Most of the gain is the trees.

### Where v4 is worse

- **Fixed test split.** Fitted on the 84 calibration photos only and measured on the 71 test photos
  (517 images), v4 has 8.0% false alarms (4.7 to 11.7%) against 4.7% for v3 as shipped, while it clears
  14.8% of edits against 23.7%, leaves 30.0% inconclusive against 31.5% and has AUC 0.860 against 0.848.
  With half the photos to fit on, the trees set a single camera threshold (no inconclusive band) and
  false alarms rose. The shipped v4 is fitted on all 155 photos, which the cross-validation measures, but
  this result is why the false-alarm rate deserves watching on real cases.
- **Latent diffusion and ZITS** are cleared more often than with v3 (see the table), although more of
  them are caught. 58 latent-diffusion edits is a small sample.
- **Model choice.** The trees were chosen over logistic regression and a random forest on this same
  cross-validation, so v4's rates may be slightly optimistic.
- **Things that did not help.** A second TraceNet trained only on shrunk patches, for shared copies,
  scored worse alone (0.699 AUC on shared copies) and added little in combination (0.743 against 0.729);
  running two networks would double the app's time, so it is not used.

### Example photos

| File | Truth | v3 | v4 |
|---|---|---|---|
| `capitol_pixel2.jpg` | genuine | no AI (0.1%) | no AI (3.1%) |
| `capitol_ai_eraser.jpg` | LaMa edit | no AI (11.8%), **missed** | **AI (95.9%)** |
| `capitol_whatsapp.jpg` | genuine, shared copy | no AI (18.8%) | inconclusive (56.8%) |
| `beach_ai_label.jpg` | AI-labelled | inconclusive (67.3%) | AI (94.8%) |
| `beach_cloned.jpg` | copy-move, not AI | no AI (0.3%) | no AI (40.2%); copy-move check flags it |
| `flowers_export.png` | genuine PNG | no verdict (outside range) | no verdict (outside range) |

The Pixel 2 photo behind the capitol examples is kept out of training and evaluation.

### Not measured

Commercial editors (Meta AI, Gemini, Photoshop Generative Fill, phone erasers), pictures generated from a
text prompt, and photos from cameras outside the two collections. Hugging Face, Google Drive, zenodo, the
authors' sites for TruFor, and the CLIP weights UnivFD needs are all unreachable where Vortex is built, so
no stronger published detector could be added.

### Reproduce

```
# training crops added for v4 (IOPaint environment, see backend/README.md)
python -I scripts/build_eval_v3.py train --mei ../mei/jpg --digicam ../digicam --out ../v3train \
    --per-photo 4 --k-offset 3 --cycle lama,mat,migan,fcf --feather 0.5
python -I scripts/build_eval_v3.py train ... --n 48 --per-photo 1 --k-offset 7 --cycle ldm --feather 0.5 \
    --ldm-limit 512 --ldm-steps 10
# second and third edits on the eval photos
python -I scripts/build_eval_v3.py eval2 --mei ../mei/jpg --digicam ../digicam --out ../v3eval
python -I scripts/build_eval_v3.py eval2 ... --edit 3 --n 24 --cycle ldm --ldm-limit 512 --ldm-steps 10
# TraceNet v3
python -I scripts/train_tracenet.py --data ../v3train --init vortex/weights/tracenet_v2.pt --epochs 6 \
    --lr 1e-3 --scale-min 0.3 --threads 4 --out vortex/weights/tracenet_v3.pt
python -I scripts/export_onnx.py --weights vortex/weights/tracenet_v3.pt --out ../frontend/src/assets/tracenet.onnx
# features, cross-validation, and the shipped detector
python -I scripts/native_eval.py extract --data ../v3eval --onnx tracenet_v3.onnx --cache features_v4.jsonl
python -I scripts/native_eval.py cv --data ../v3eval --cache features_v4.jsonl --model trees --write detector_v4.json
cp vortex/detector_v4.json ../frontend/src/lib/detector_v4.json
```

## Eval v3 (17 December 2026): detector v3, copy-move v2, whole redrawn pictures

### What changed

- **Vortex TraceNet v2**: about 5 times the parameters of v1 (172 000), one layer at full resolution
  so it costs about twice v1 per pixel, and trained with shrink-and-recompress augmentation (half
  the training patches cut from a larger area, scaled down by 0.45 to 0.95 and re-saved at quality
  60 to 89), because WhatsApp and most apps shrink a photo before they recompress it.
  `backend/scripts/train_tracenet.py`, weights `backend/vortex/weights/tracenet_v2.pt`.
- **Detector v3**: the same 14 map features as detector v2, but two separately fitted models, one
  for files that carry a camera make in their EXIF and one for shared copies with none (messaging
  apps, screenshots, exports). With one model, a quarter to a third of genuine WhatsApp copies were
  called AI. Thresholds are set on out-of-fold probabilities of the calibration split (5 folds by
  source photo), so they are not tuned on the same scores they judge. A file whose compression lies
  outside what calibration saw (PNG, TIFF, very heavy JPEG) gets no verdict: the genuine PNG example
  scored 100% before this guard was added. `backend/scripts/native_eval.py fit --by-group`.
- **The backend now decides with detector v3** (`ai_detector` check), the same model the app runs
  in the browser, so both give the same verdict on the same file. The older fusion is still run
  and reported as `fusion_probability`, and still draws the backend's region map.
- **Copy-move v2**, see below.

### Data

| | |
|---|---|
| Photos | 155 whole camera and phone photos from two public collections: [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images) ("free to use however you wish") and [digicam_corpus](https://github.com/drewnoakes/digicam_corpus) (CC0). Photos of the same camera model in digicam_corpus stay in one split. |
| Edits | One object-sized region (0.5 to 6% of the frame) removed per photo at native resolution by one of six open inpainting models run through IOPaint: LaMa, MAT and MI-GAN, which TraceNet v2 was trained on, and latent diffusion, FCF and ZITS, which it never saw. Large crops were shrunk to at most 1280 px (768 px for MAT, FCF, ZITS and latent diffusion) before inpainting, as phone editors do. |
| Kinds per photo | the camera original, a quality-92 re-save with EXIF kept, the edit saved the same way, and WhatsApp-style copies (1600 px, quality 75, no metadata) of both |
| Training | 378 crops of 127 other photos (train split), edited by LaMa, MAT and MI-GAN |
| Calibration | 420 images from 84 photos |
| Test | 355 images from 71 photos (213 genuine, 142 AI-edited) |

Latent diffusion needed about 7 minutes per photo on the build machine's CPU, so only 5 test photos
have it; its rows are anecdotes, not rates.

### Overall, before and after

"Before" is the detector the app shipped until now (TraceNet v1 with the detector v2 weights,
unchanged), run on exactly the same 355 test images.

| Measure | Before (detector v2) | After (detector v3) |
|---|---|---|
| Genuine photos wrongly called AI (false positive rate) | 13.1% | **4.7%** (95% interval 1.9% to 7.5%) |
| AI edits wrongly cleared (false negative rate) | 9.9% | **23.2%** (16.9% to 30.3%) |
| Left inconclusive | 60.3% | **29.9%** |
| AI edits flagged | 23.9% | 36.6% |
| Genuine photos cleared | n/a | 72.3% |
| Ranking quality (ROC AUC) | 0.68 | **0.86** |

The inconclusive share halved and false alarms fell by about two thirds, but more AI edits are now
cleared outright: the old detector mostly avoided misses by saying "inconclusive". A cleared result
is therefore weaker evidence than a flag, and the app says so ("This is not proof the image is original").

| Group | Images | False positives | Edits cleared | Inconclusive |
|---|---|---|---|---|
| Files with camera EXIF (originals and re-saves) | 213 | 0.7% | 35.2% | 8.9% |
| Shared copies with no camera EXIF (WhatsApp-style) | 142 | 12.7% | 11.3% | 61.3% |

Thresholds: camera files AI above 0.784, no AI below 0.574; shared copies AI above 0.738, no AI
below 0.309. Out-of-fold calibration targeted 5% false positives and 10% misses in each group; on
the test photos the camera group missed more (35%) and the shared group alarmed more (13%) than that,
which is what a 84-photo calibration set allows. 14 test images fell outside the calibrated
compression range and were left inconclusive.

### By kind of image

"Before" gives the old detector's flagged (edits) or false-positive (genuine) share, then its inconclusive share.

| Edited with | Saved as | Images | Flagged AI | Cleared | Inconclusive | Before: flagged or FP / inconclusive |
|---|---|---|---|---|---|---|
| LaMa | JPEG q92, EXIF kept | 12 | 83% | 17% | 0% | 0% / 83% |
| LaMa | WhatsApp-style | 12 | 0% | 17% | 83% | 33% / 67% |
| MAT | JPEG q92, EXIF kept | 16 | 44% | 44% | 12% | 12% / 75% |
| MAT | WhatsApp-style | 16 | 6% | 19% | 75% | 44% / 44% |
| MI-GAN | JPEG q92, EXIF kept | 12 | 67% | 25% | 8% | 8% / 83% |
| MI-GAN | WhatsApp-style | 12 | 25% | 8% | 67% | 58% / 33% |
| FCF (unseen) | JPEG q92, EXIF kept | 16 | 56% | 31% | 12% | 6% / 69% |
| FCF (unseen) | WhatsApp-style | 16 | 31% | 6% | 62% | 44% / 56% |
| ZITS (unseen) | JPEG q92, EXIF kept | 10 | 50% | 30% | 20% | 0% / 80% |
| ZITS (unseen) | WhatsApp-style | 10 | 40% | 10% | 50% | 10% / 90% |
| Latent diffusion (unseen) | JPEG q92, EXIF kept | 5 | 0% | 100% | 0% | 20% / 80% |
| Latent diffusion (unseen) | WhatsApp-style | 5 | 0% | 0% | 100% | 60% / 40% |

| Genuine | Saved as | Images | Wrongly flagged | Cleared | Inconclusive | Before: FP / inconclusive |
|---|---|---|---|---|---|---|
| Genuine | camera original | 71 | 0% | 85% | 15% | 0% / 39% |
| Genuine | JPEG q92, EXIF kept | 71 | 1% | 97% | 1% | 1% / 73% |
| Genuine | WhatsApp-style | 71 | 13% | 35% | 52% | 38% / 56% |

All five latent-diffusion edits in camera files were cleared: TraceNet v2 never saw a diffusion
edit in training, and on these files it does not recognise one. The `capitol_ai_eraser.jpg`
example (LaMa, 1.1% of a 12 MP Pixel 2 photo) is also still cleared (12% probability), although
the TraceNet v2 map marks the edit clearly (mean 0.63 inside the edit, 0.01 outside): the image-level
features underweight a small, clean blob. Both are open problems.

### Region map

On the 142 test edits, the TraceNet v2 map averaged 0.72 inside the edit and 0.28 outside; the area
it would paint red (smoothed map at 0.6 or more) overlapped the true edit with mean F1 0.37 and IoU
0.27, before the rule that paints red only when the verdict says AI. Only 32% of edits score higher
inside than the 99th percentile outside, so stray marks elsewhere in the photo are common.

### Whole pictures redrawn by an AI autoencoder: not caught

956 pictures of 512 x 512 from 237 photos (calibration and test photos only): real crops or
shrunk copies, and the same pictures passed whole through an AI autoencoder (the latent diffusion
autoencoder, and TAESD, the small autoencoders that mimic the Stable Diffusion 1.5, SDXL, SD3 and
FLUX decoders), each saved at quality 95 and 75. This is what a generative editor does when it
returns a fully redrawn picture. `backend/scripts/eval_whole.py`, results in
[eval-v3-whole-picture.json](eval-v3-whole-picture.json).

| Score | ROC AUC on 432 test pictures |
|---|---|
| NPR (published, CVPR 2024), tile mean / 90th percentile | 0.47 / 0.47 |
| SAFE (published, KDD 2025), tile mean / 90th percentile | 0.46 / 0.46 |
| TraceNet v2 map mean / median / 90th percentile | 0.60 / 0.59 / 0.62 |
| Logistic combination of all seven, fitted on calibration | 0.62 (68% left inconclusive, 11.6% false positives) |

None of these separates redrawn pictures from real ones usefully, so no whole-picture verdict was
added to the app. TAESD only approximates the real decoders, so these are stand-ins, not the real
Stable Diffusion or FLUX outputs.

### Copy-move v2

The v1 check matched blocks on a 640 px copy and missed `beach_cloned.jpg`. v2
(`frontend/src/lib/copymove.ts`; Python copy for measuring in `backend/scripts/eval_copymove.py`)
proposes offsets by block matching on a copy up to 1536 px, then proves a clone by correlating both
the pixels and the fine grain (3 x 3 high-pass residual) of the two areas in 24 px windows, and
drops matches that also appear at twice or half the offset (repeating objects). It is a "clone"
when block votes for the offset are at least 1.7 times those of the next offset, and a "possible
clone" otherwise.

| Test | Result |
|---|---|
| `beach_cloned.jpg` (soft-edged clone, about 11 px feather) | Found: offset (563, 10) on the 1536 px copy; the example now reads "Manipulated" |
| 656 genuine JPEGs from both collections (every decodable file; 92 broken test files skipped) | 0 called a clone; 2 a possible clone (a printed repeating pattern, a strip of sky) |
| 60 made-up clones (an ellipse of 1 to 5% of the frame moved 15 to 60% of the frame, feather 1 px to 1.2% of the long side), saved at quality 90 | 14 found (8 clone, 6 possible) |
| The same 60 after a WhatsApp-style save | 5 found (2 clone, 3 possible) |

Clones of smooth areas carry no texture to match and are missed by design; clones that were
rotated, scaled or blurred are not searched for. The rule's 1.7 vote ratio was chosen after seeing
these results (Chrome's resize gave the beach example 65 votes against 35, PIL's 74 against 33),
so the counts above are not a clean held-out measurement.

### What eval v3 does not cover

- **Commercial editors** (Meta AI, Gemini, Photoshop Generative Fill, Samsung and Google erasers):
  no such files could be obtained here. Pairs of the same photo before and after editing in those
  apps would let Vortex measure them directly; none have been supplied yet.
- **Pictures generated from a text prompt** (Midjourney, DALL-E, Imagen, Flux, Meta AI): no model or
  dataset could be downloaded where Vortex was built (Hugging Face, Google Drive and the authors'
  sites for TruFor, B-Free, UnivFD and the GenImage and Synthbuster sets are blocked there). Scenes
  drawn by the inpainting models into an empty frame looked nothing like real AI pictures, so they
  were left out rather than reported.
- **Real WhatsApp, Instagram or Facebook copies**: the "WhatsApp-style" copies are simulated
  (1600 px, quality 75).
- The test set is small (71 photos), so the intervals are wide.

## Earlier measurements (eval v1 and v2, 15 and 16 December 2026)

The fusion and detector v2 numbers below describe those models as they were; the backend's fusion is
unchanged and still reported, and the app's detector v2 has been replaced by detector v3 above. The
PRNU and lighting checks at the end are unchanged and their tests still apply.

Generated by `backend/scripts/evaluate.py fit --write`. Every number here was measured on the **test split**
(30% of source photos). Vortex TraceNet was trained on a separate 40% (training split), and the fusion
weights and every threshold were fitted on the remaining 30% (calibration split). The splits are made by
source photo, so no test image shares a scene with a training or calibration image.

Dataset: Vortex eval v1: camera JPEGs from the metadata-extractor-images corpus, AI-inpainted with LaMa, MAT, MI-GAN and latent diffusion (IOPaint); latent-diffusion images also passed whole through the model's autoencoder (ldm_vae, the 'regenerated' case); every image saved at JPEG q92 and WhatsApp-style (75% size, q75).

## Overall verdict

Test images: 332 (74 genuine, 258 AI-edited).

| Measure | Value | 95% interval |
|---|---|---|
| Genuine photos wrongly called AI or edited (false positive rate) | 12.2% | 6.5% to 21.5% |
| AI-edited images wrongly cleared (false negative rate) | 17.1% | 13.0% to 22.1% |
| Reported as inconclusive | 39.2% | |
| Accuracy on the images it did decide | 73.8% | |
| Ranking quality (ROC AUC) | 0.7745 | |

An inconclusive answer is not counted as right or wrong above; it is reported separately so the
tool never hides uncertainty behind a forced yes or no. If forced to answer yes or no at probability
0.5 instead: {"n": 332, "accuracy": 0.7108, "false_positive_rate": 0.3243, "false_negative_rate": 0.2791, "tp": 186, "tn": 50, "fp": 24, "fn": 72}.

### By generator and saving condition

| Generator | Saved as | Images | Flagged AI | Called original | Inconclusive |
|---|---|---|---|---|---|
| lama | q92 | 37 | 64.9% | 16.2% | 18.9% |
| lama | whatsapp | 37 | 18.9% | 29.7% | 51.3% |
| ldm | q92 | 9 | 22.2% | 0.0% | 77.8% |
| ldm | whatsapp | 9 | 11.1% | 22.2% | 66.7% |
| ldm_vae | q92 | 9 | 44.4% | 0.0% | 55.6% |
| ldm_vae | whatsapp | 9 | 11.1% | 22.2% | 66.7% |
| mat | q92 | 37 | 62.2% | 16.2% | 21.6% |
| mat | whatsapp | 37 | 16.2% | 29.7% | 54.0% |
| migan | q92 | 37 | 83.8% | 10.8% | 5.4% |
| migan | whatsapp | 37 | 35.1% | 5.4% | 59.5% |
| none (genuine) | q92 | 37 | 8.1% | 56.8% | 35.1% |
| none (genuine) | whatsapp | 37 | 16.2% | 43.2% | 40.5% |

## Region map (which pixels are AI-made)

Measured on a 256x256 grid against the true edit masks.

| Measure | Value |
|---|---|
| Mean F1 of the red area against the true edited area | 0.4863 |
| Mean IoU | 0.366 |
| Mean pixel AUC | 0.8252 |
| Share of a genuine photo painted red, before the verdict gate | 23.5% |
| Mean F1 of the red area as the app shows it (no red unless the verdict says AI) | 0.2953 |
| AI-edited images whose edit is painted red with IoU at least 0.25, as the app shows it | 36.7% |
| Share of a genuine photo painted red, after the verdict gate | 5.6% |
| Genuine photos that still show some red, after the verdict gate | 12.2% |

The app paints red only when the overall verdict says AI or edited. With a mixed verdict the same
areas are listed as "possible" and painted yellow; with "no AI traces" nothing is painted.

| Generator | Saved as | Images | F1 | IoU |
|---|---|---|---|---|
| lama | q92 | 37 | 0.5788 | 0.4617 |
| lama | whatsapp | 37 | 0.3768 | 0.2429 |
| ldm | q92 | 9 | 0.5307 | 0.4073 |
| ldm | whatsapp | 9 | 0.3426 | 0.2139 |
| ldm_vae | q92 | 9 | 0.4411 | 0.3315 |
| ldm_vae | whatsapp | 9 | 0.353 | 0.2282 |
| mat | q92 | 37 | 0.6342 | 0.5169 |
| mat | whatsapp | 37 | 0.2768 | 0.1725 |
| migan | q92 | 37 | 0.6659 | 0.5514 |
| migan | whatsapp | 37 | 0.4097 | 0.2775 |

Pixel AUC of each single map (0.5 = no better than chance):

| Map | Pixel AUC |
|---|---|
| cfa | 0.753 |
| double_jpeg | 0.473 |
| ela | 0.4444 |
| jpeg_ghost | 0.5581 |
| noise | 0.6001 |
| npr_tiles | 0.4856 |
| pscc | 0.444 |
| residual | 0.66 |
| safe_tiles | 0.5109 |
| spectral_tiles | 0.4968 |
| tracenet | 0.7807 |

## Each check on its own

"Flag" and "pass" levels for learned and statistical checks were fitted on the calibration split so
that at most about 5% of genuine photos are flagged. Checks marked weak barely separated edited from
genuine images, so the app shows their evidence but never counts them as a flag.

| Check | AUC | Flags genuine photos | Flags AI-edited | Passes AI-edited | Status rule |
|---|---|---|---|---|---|
| cfa | 0.5191 | 0.0% | 0.0% | 0.0% | calibrated (weak, never counted as a flag) |
| compression | 0.5332 | 0.0% | 0.0% | 3.5% | calibrated (weak, never counted as a flag) |
| copymove | 0.4971 | 1.4% | 0.8% | 99.2% | rule-based |
| ela | 0.5197 | 0.0% | 0.0% | 0.0% | calibrated (weak, never counted as a flag) |
| frequency | 0.4904 | 0.0% | 0.0% | 99.2% | calibrated (weak, never counted as a flag) |
| mantranet | 0.75 | 0.0% | 0.0% | 0.0% | calibrated |
| metadata | 0.5 | 0.0% | 0.0% | 0.0% | rule-based |
| noise | 0.5196 | 0.0% | 0.0% | 86.4% | calibrated (weak, never counted as a flag) |
| npr | 0.4929 | 0.0% | 0.0% | 93.4% | calibrated (weak, never counted as a flag) |
| pscc | 0.5091 | 0.0% | 0.0% | 75.2% | calibrated (weak, never counted as a flag) |
| safe | 0.4982 | 0.0% | 0.0% | 79.8% | calibrated (weak, never counted as a flag) |
| tracenet | 0.7293 | 14.9% | 46.9% | 9.7% | calibrated |

## Hidden-threat scan on clean photos

Clean images scanned: 120. Steganography indicator raised on 8.3%; any medium-or-higher threat on 8.3%.

Median analysis time on one CPU core: 18.4 s per image.

## What these numbers do not cover

- Only local inpainting by four open models (LaMa, MAT, MI-GAN, latent diffusion) was tested. Commercial
  editors (Meta AI, Gemini, Photoshop Generative Fill, phone "magic eraser" tools) were not in the test set,
  so rates on them are not measured.
- Fully generated images (text-to-image with no camera photo underneath) were not in the test set; the
  published detectors NPR and SAFE target that case, with the published numbers listed in research.md.
  They are shown in the report but do not decide the verdict, because on this set they gave some genuine
  camera photos scores up to 1.0 (3 of 130 genuine photos scored above 0.5 on both).
- `ldm_vae` images went through the whole diffusion autoencoder, so every pixel was regenerated, but only
  the edited object is labelled; their region scores are shown per generator and kept out of the averages.
- Vortex TraceNet was trained on separate photos edited by LaMa, MAT and MI-GAN only. Latent diffusion
  (`ldm`, `ldm_vae`) was never shown to it, so those rows show how it copes with an unseen generator.
- The test photos carry no AI metadata, so the provenance and visible-label rules are not measured here.
  They are rules: a label that is present is strong evidence, an absent one proves nothing.
- Copy-move was not in the test set; that check keeps its rule-based status.
- The intervals are wide where the counts are small. More labelled data narrows them; see research.md.

## Camera sensor fingerprint (PRNU) in the app: a small test

Run with the app's own code (`frontend/src/lib/prnu.ts`) on photos from the metadata-extractor-images
collection, centre 2048 × 2048 pixels, db4 wavelet residual, fingerprint from two reference photos.

| Evidence photo | References | PCE |
|---|---|---|
| DJI Phantom 4 (3) | DJI Phantom 4 (1), (2) | 89.1 |
| DJI Phantom 4 (2) | DJI Phantom 4 (1), (3) | 53.1 |
| DJI Phantom 4 (1) | DJI Phantom 4 (2), (3) | 55.9 |
| Four photos from other cameras | DJI Phantom 4 (1), (2) | −2.6 to −0.1 |

The app calls PCE above 60 a match (the threshold used by Goljan, Fridrich & Filler 2009) and below 10
"no trace"; between them it reports a lean towards the camera and asks for more references. With only
two references, two of the three same-camera photos fall in that middle band. This is one camera and
seven photos, so it shows the method separates the cases; it is not an error rate.

## Lighting consistency in the app: a check on drawn spheres

Matte spheres rendered with a known light direction, outlines traced as the analyst would, fitted with
`frontend/src/lib/lighting.ts` (Johnson & Farid 2005 contour fit, attached-shadow samples dropped and
the fit repeated up to three times).

| True directions (degrees) | Fitted | Result |
|---|---|---|
| 30 and 30 | 30 and 30 | consistent |
| 120 and 120 | 120 and 120 | consistent |
| 45 and 60 | 45 and 60 | consistent (15° apart, under the 30° line) |
| 30 and 150 | 30 and 153 | flagged as inconsistent |

The 30° line is a rule of thumb, not a measured cut-off, and real photos have texture, shadows and
inter-reflections that drawn spheres do not. A poor fit (R² under 0.3) makes the result inconclusive.
