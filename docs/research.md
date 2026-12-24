# Vortex detection research notes

This file records which published methods Vortex uses, which it does not use yet,
and why. Numbers marked **published** are the authors' own figures, copied from
the paper and its tables. They were measured on the authors' benchmarks, not on
Vortex's test set. Vortex's own measured numbers are in
[evaluation.md](evaluation.md).

Last reviewed: 17 December 2026.

**17 December 2026 update.** Another attempt to add stronger published models failed for the same
reason as before: Hugging Face, Google Drive, zenodo and grip.unina.it are all blocked in the build
environment, so TruFor, B-Free, UnivFD (CLIP ViT-L/14), Community Forensics and the GenImage,
Synthbuster and DiffusionDB datasets could not be downloaded, and no Stable Diffusion weights could be
fetched to generate text-to-image pictures. What could be reached (GitHub and PyPI) was used instead:
a second public photo collection (digicam_corpus, CC0), six IOPaint inpainting models (LaMa, MAT,
MI-GAN, latent diffusion, FCF, ZITS) and the TAESD autoencoders. On that data Vortex trained
TraceNet v2 and fitted detector v3, and measured that NPR and SAFE do not separate whole pictures
redrawn by an autoencoder from real ones (AUC 0.47 for NPR, 0.46 for SAFE). Results: [evaluation.md](evaluation.md).
The models listed in section 3 remain the best next step; each can be added by downloading its
weights by hand on a machine that can reach the authors' hosts.

## 1. The problem has two halves

Research splits AI image forensics into two families, and the 2024 TGIF benchmark
showed clearly that neither family covers the other:

| Family | Question it answers | Good at | Fails on |
|---|---|---|---|
| **Synthetic image detection (SID)** | "Was this whole picture generated?" | Fully generated or fully regenerated images | Local edits: a small inpainted object inside a real photo |
| **Image forgery detection and localization (IFDL)** | "Which pixels were changed?" | Splicing, copy-move, removal, local inpainting pasted back into the original | Fully regenerated images, where every pixel went through the generator |

TGIF (Mareen et al., 2024) inpainted COCO images with Stable Diffusion 2, SDXL and
Adobe Firefly. **Published:** on *spliced* inpainting, CAT-Net reached localization
F1 0.87 (SD2) and TruFor 0.83, but on *fully regenerated* inpainting the best F1
was about 0.19 (TruFor). SID methods such as PatchCraft and DIMD reached AUC
0.94 to 1.00 on the regenerated images but cannot say *where* the edit is. Both
families lost a lot under JPEG, and more under WebP: TruFor's SD2 splice F1 fell
from 0.83 to roughly 0.2 to 0.3. Phone apps and WhatsApp recompress every image,
so this matters for Vortex.

**Design consequence for Vortex:** run both families plus classic camera-trace
checks, fuse them with a model fitted on labelled data, report a three-way verdict
(AI or edited / no AI traces found / inconclusive) instead of a forced yes or no,
and treat explicit provenance (C2PA, IPTC digital source type, visible AI labels)
as the strongest evidence when present.

## 2. Methods used inside Vortex

All learned weights are downloaded from the authors' GitHub repositories at a
pinned commit and checked against a SHA-256 hash (`backend/vortex/config.py`,
`backend/scripts/fetch_models.py`). Weights are loaded with
`torch.load(weights_only=True)`, which refuses pickled code.

### 2.1 Learned detectors

| Method | Family | What it looks at | Published result | Licence | Used as |
|---|---|---|---|---|---|
| **NPR**, Tan et al., CVPR 2024 | SID | Neighbouring Pixel Relationships: the local correlation left by the up-sampling layers every generator uses | **Published:** 92.2% mean accuracy over 28 generators, trained on ProGAN only (Table 10); 95.2% on the Ojha diffusion set | No licence file upstream, research use | Tile scores (256 px tiles at native resolution), map `npr_tiles` |
| **SAFE**, Li et al., KDD 2025 | SID | Crop-based (no resize) training, colour and patch augmentations, DWT high-frequency input | **Published:** 96.7% mean accuracy and 99.3% mean AP over 33 test subsets from 26 generators, +4.5% accuracy over the previous best; 99.4% on Flux/PixArt/SD3 | Apache-2.0 | Tile scores, map `safe_tiles` |
| **FreqNet**, Tan et al., AAAI 2024 | SID | Learned high-frequency representation in the FFT domain, 1.9 M parameters | **Published:** 92.8% mean accuracy over 17 GANs | No licence file upstream | Optional (`VORTEX_EXTRA_MODELS=freqnet`) |
| **PSCC-Net**, Liu et al., IEEE TCSVT 2022 | IFDL | Progressive multi-scale masks with spatio-channel correlation | Authors report outperforming prior IFDL methods and 1080p at 50+ FPS on GPU | MIT | Image score + pixel map `pscc` |
| **ManTra-Net**, Wu et al., CVPR 2019 | IFDL | Learns 385 manipulation-trace types, then local anomaly detection | Widely used IFDL baseline | PyTorch port, no licence file | Optional (`VORTEX_EXTRA_MODELS=mantranet`), map `mantranet` |

What Vortex's own tests found about these (details in evaluation.md):

- NPR and FreqNet were trained to separate *whole* ProGAN images from real ones.
  On real photos where only a region was inpainted (LaMa, MAT, MI-GAN, LDM) they
  score close to 0, so they add little for local edits. They are kept because
  fully generated images are a separate threat.
- PSCC-Net's map often marks large parts of genuine, recompressed photos. Vortex
  does not trust its map alone; the fusion model learns how much weight to give it.
- ManTra-Net takes about 17 seconds per image on one CPU core at 384 px, so it is
  off by default.

### 2.2 Classic forensic checks (no learned weights)

| Check | Reference | What it finds | Vortex output |
|---|---|---|---|
| Double JPEG compression | Lin et al., *Fast, automatic and fine-grained tampered JPEG image detection via DCT coefficient analysis*, Pattern Recognition 2009 | Regions that were compressed once while the rest was compressed twice (pasted or regenerated areas) | map `double_jpeg` |
| JPEG ghosts | Farid, *Exposing digital forgeries from JPEG ghosts*, IEEE TIFS 2009 | Areas saved at a different quality from the rest | map `jpeg_ghost` |
| Quantisation tables | Kornblum, *Using JPEG quantization tables to identify imagery processed by software*, DFRWS 2008 | Encoder and quality; software re-save versus camera | details |
| Error level analysis | Krawetz, *A picture's worth*, Black Hat 2007 | Areas that respond differently to a fresh save | map `ela` |
| Noise level | Mahdian and Saic, *Using noise inconsistencies for blind image forensics*, IVC 2009 | Patches much cleaner or noisier than the photo (AI fills are usually too clean) | map `noise` |
| Rich-model residual | Fridrich and Kodovsky, *Rich models for steganalysis of digital images*, IEEE TIFS 2012 | High-pass residual that hides content and shows processing traces | map `residual` |
| Colour filter array | Popescu and Farid, *Exposing digital forgeries in color filter array interpolated images*, IEEE TSP 2005; Dirik and Memon, ICIP 2009 | Whether the Bayer demosaicing pattern of a real camera is present everywhere | map `cfa` |
| Spectral peaks | Zhang et al., *Detecting and simulating artifacts in GAN fake images*, WIFS 2019; Corvi et al., *On the detection of synthetic images generated by diffusion models*, ICASSP 2023 | Periodic up-sampling artifacts in the noise spectrum | maps `spectral_tiles`, `plot_spectrum` |
| Copy-move | Amerini et al., *A SIFT-based forensic method for copy-move attack detection*, IEEE TIFS 2011 | Cloned regions inside the same image | map `copymove` |
| EXIF thumbnail | Standard practice in Autopsy, ExifTool, FotoForensics | Embedded thumbnail that no longer matches the image | map `thumbnail_diff` |

### 2.3 Provenance and labels

| Source | Standard | Notes |
|---|---|---|
| C2PA Content Credentials | C2PA 2.x, read with the official `c2pa-python` library, remote manifest fetching off | Signed history; Meta, Google, OpenAI, Adobe and others write it on AI output |
| IPTC Digital Source Type | IPTC NewsCodes `trainedAlgorithmicMedia`, `compositeWithTrainedAlgorithmicMedia`, `algorithmicMedia` and others | Written in XMP by many AI tools |
| Software and creator fields | EXIF Software, XMP CreatorTool, PNG text chunks (`parameters`, `prompt`, `workflow`) | Stable Diffusion front ends put the whole prompt in PNG text |
| Visible labels | OCR (RapidOCR, PP-OCRv3 models, Apache-2.0) of corners and bottom edge | Finds marks such as "Meta AI", "Imagined with AI", "Made with Gemini" |

These are rules, not learned scores: a present label is strong evidence of AI
involvement, but an **absent** label proves nothing, because metadata is removed by
almost every messaging app, including WhatsApp.

### 2.4 Hidden-threat scan

| Area | Reference |
|---|---|
| Appended data, polyglots, embedded archives and executables | File-signature practice from `file`/libmagic, Binwalk; Albertini, *Abusing file formats*, 2014 |
| Malformed JPEG and PNG structures, decompression bombs | ISO/IEC 10918-1, PNG specification (CRC, chunk rules), CVE history of image parsers |
| Script, shell, SQL, XXE and ImageMagick payloads in metadata | ImageTragick (CVE-2016-3714) and OWASP payload classes |
| LSB steganography in lossless images | Westfeld and Pfitzmann, *Attacks on steganographic systems*, 1999 (chi-square); Fridrich, Goljan and Du, *Reliable detection of LSB steganography*, 2001 (RS analysis) |
| JPEG-domain steganography | Westfeld, *F5*, 2001; Fridrich, Goljan and Hogea, *Steganalysis of JPEG images: breaking the F5 algorithm*, 2002 |

The scanner only reads bytes. It never decompresses archives it finds, never runs
anything, and caps every decompression.

## 3. Methods evaluated but not used yet

| Method | Why it is strong | Why it is not in Vortex today | How to add it |
|---|---|---|---|
| **TruFor**, Guillaro et al., CVPR 2023 | Combines RGB with the learned Noiseprint++ camera fingerprint; outputs a localization map, an integrity score **and a reliability map**. Among the best spliced-inpainting localizers in TGIF (F1 0.83) | Licence: "informational and nonprofit purposes" only. Weights are hosted on grip.unina.it, which this build environment cannot reach | Vortex is free and non-profit, so the licence fits. The weights can be downloaded by hand and a loader added to `backend/vortex/detectors` |
| **B-Free**, Guillaro et al., CVPR 2025 | DINOv2 ViT trained on self-conditioned Stable Diffusion reconstructions of COCO plus inpainted objects, so it does not learn format or content shortcuts. **Published:** 96.3% mean balanced accuracy in the state-of-the-art comparison; 90.4% on GenImage (unbiased), FakeInversion and SynthWildX | Same host and licence family as TruFor | Same as TruFor |
| **UnivFD**, Ojha et al., CVPR 2023 | Frozen CLIP ViT-L/14 plus a linear probe. **Published:** 93.38 mAP over all generators, about +19.5 mAP over a trained network on unseen diffusion models | Needs the CLIP ViT-L/14 weights (about 900 MB) from Hugging Face or OpenAI hosts that this build cannot reach | `pip install open_clip_torch`, download weights, add the 768-to-1 linear layer |
| **CAT-Net**, Kwon et al., IJCV 2022 | Uses DCT coefficients directly; best spliced-inpainting localizer in TGIF (F1 0.87) | Licence restricts to non-commercial research; weights on Google Drive | Feasible with the same licence caveat |
| **MVSS-Net**, Dong et al., TPAMI 2022 | Edge and noise branches, trained to keep false alarms low on real images | Weights on Google Drive and Baidu | Feasible |
| **HiFi-Net**, Guo et al., CVPR 2023 | Hierarchical attribution: tells *which* family of generator made an edit | Weights on Google Drive | Feasible |
| **DIRE**, Wang et al., ICCV 2023 | Reconstruction error through a diffusion model | One full diffusion pass per image: minutes on CPU | Only with a GPU |

### Datasets for a larger test set (not used because of access or terms)

| Dataset | Content | Licence | Access |
|---|---|---|---|
| MagicBrush (Zhang et al., NeurIPS 2023) | Real COCO photos with instruction-based edits and masks | CC BY 4.0 | Hugging Face (blocked here) |
| Semi-Truths (NeurIPS 2024 Datasets) | 1.5 M images with localised AI edits of many sizes and masks | CC BY-NC-SA 4.0 | Hugging Face (blocked here) |
| TGIF (2024) | SD2, SDXL, Firefly inpainting, spliced and regenerated, with masks | Research | Zenodo |
| COCO-Inpaint (2025) | Six inpainting models, masks | Research | Hugging Face |
| GenImage (NeurIPS 2023) | 1.3 M fully generated images from 8 generators | Research | Google Drive / Baidu |

## 4. What Vortex built from this

1. **Generated test set inside the build** (because the public sets above could
   not be downloaded): real photos from the
   `drewnoakes/metadata-extractor-images` collection (camera files from many phone
   and camera makers; its README lets anyone use them), with random regions
   inpainted by four open models through IOPaint: LaMa (Suvorov et al., WACV 2022),
   MAT (Li et al., CVPR 2022), MI-GAN (Sargsyan et al., ICCV 2023) and Latent
   Diffusion inpainting (Rombach et al., CVPR 2022). Each image is saved at
   JPEG quality 92 and again in a WhatsApp-style form (resized to 75%, quality 75).
   The ground-truth mask of every edit is kept.
2. **"Whole image regenerated" set:** a fifth group passes each Latent
   Diffusion edit through the diffusion model's own autoencoder, so every pixel
   is touched by AI while the picture looks unchanged (about 37 dB PSNR). TGIF
   (Mareen et al., 2024) showed this "fully regenerated" case defeats nearly
   every localizer, so it is measured separately and kept out of the region
   threshold fit.
3. **Vortex TraceNet, a small localizer trained here:** fixed SRM high-pass
   filters (Fridrich and Kodovsky, 2012; the noise stream of RGB-N, Zhou et al.,
   CVPR 2018 and of TruFor) feed a 6-block CNN that scores every 64 px patch and
   runs densely to give a map at a quarter of the image resolution. It is
   trained with JPEG re-compression augmentation so it holds up on WhatsApp-style
   copies. Weights are about 0.16 MB and load with `weights_only=True`.
4. **Three-way split by source photo:** 40% of photos train TraceNet only, 30%
   fit the fusion and every threshold, and 30% are used only for measurement.
   No test image shares a scene with a training or calibration image.
5. **Each check is calibrated:** a check's "flag" line is set at the score that
   only about 5% of genuine calibration photos reach, and its "pass" line at the
   score that about 90% of edited calibration images exceed. A check that cannot
   separate the two groups on calibration data (AUC below 0.6) is shown as weak
   evidence and never counted as a flag.
6. **Three-way verdict:** the "AI or edited" threshold is set so at most about 5%
   of genuine calibration photos are flagged; the "no AI traces" threshold so at
   most about 10% of edited calibration images are cleared; everything in between
   is reported as inconclusive rather than guessed. A visible AI watermark or an
   AI label in the metadata (C2PA, IPTC digital source type, generator names)
   overrides this and reports the image as AI-declared.
7. **Every number shown in the app is measured** on the held-out test photos,
   with 95% Wilson confidence intervals, and stored in
   `backend/vortex/error_rates.json`. Results are in `docs/evaluation.md`.

## 5. Sources

- TGIF: https://arxiv.org/abs/2407.11566
- NPR: https://arxiv.org/abs/2312.10461 and https://github.com/chuangchuangtan/NPR-DeepfakeDetection
- SAFE: https://arxiv.org/abs/2408.06741 and https://github.com/Ouxiang-Li/SAFE
- FreqNet: https://arxiv.org/abs/2403.07240 and https://github.com/chuangchuangtan/FreqNet-DeepfakeDetection
- PSCC-Net: https://arxiv.org/abs/2103.10596 and https://github.com/proteus1991/PSCC-Net
- ManTra-Net PyTorch port: https://github.com/RonyAbecidan/ManTraNet-pytorch
- TruFor: https://arxiv.org/abs/2212.10957 and https://github.com/grip-unina/TruFor
- B-Free: https://arxiv.org/abs/2412.17671 and https://grip-unina.github.io/B-Free
- UnivFD: https://arxiv.org/abs/2302.10174
- IOPaint: https://github.com/Sanster/IOPaint
- C2PA: https://c2pa.org/specifications/
- IPTC Digital Source Type: https://cv.iptc.org/newscodes/digitalsourcetype/
- Test photos: https://github.com/drewnoakes/metadata-extractor-images
