<p align="center"><img src="docs/images/banner.svg" alt="Vortex: is this image real? Get evidence you can defend." width="100%"></p>

<p align="center">
  <a href="HOW_TO_RUN_AFTER_PULL.md"><b>How to run after pull</b></a> ·
  <a href="docs/run-on-windows.md"><b>Run on Windows</b></a> ·
  <a href="docs/TOUR.md"><b>Picture tour</b></a> ·
  <a href="docs/HOW-IT-WORKS.md"><b>How it works (flowcharts)</b></a> ·
  <a href="docs/evaluation.md"><b>Measured error rates</b></a> ·
  <a href="docs/api.md"><b>Backend API</b></a> ·
  <a href="docs/CASE-STUDY.md"><b>Case study</b></a>
</p>

# Vortex

An image forensics workstation that checks whether a photo was made or changed with AI, and
produces evidence an analyst can defend in front of a manager, a newsroom or a court.

You drop in a photo. Vortex hashes it and locks the original, runs every check it has, shows
each result on its own with its reason, marks the pixels it thinks AI changed, and writes a
signed report with a tamper-evident chain of custody. When the evidence is weak it says
**Inconclusive** instead of guessing.

<p align="center"><img src="docs/images/hero.jpg" alt="The Vortex home screen: 'Is this image real? Get evidence you can defend.', a drop zone and verdict counts" width="100%"></p>

## Contents

- [Why it exists](#why-it-exists) and [who it is for](#who-it-is-for)
- [See it](#see-it) and [a case from start to finish](#a-case-from-start-to-finish)
- [What it checks](#what-it-checks), [check by check](#check-by-check) and [how the verdict is decided](#how-the-verdict-is-decided)
- [Chain of custody and the signed report](#chain-of-custody-and-the-signed-report) and [the hidden-threat scan](#the-hidden-threat-scan)
- [How it fits together](#how-it-fits-together) and [the backend API](#the-backend-api)
- [How accurate is it](#how-accurate-is-it) and [how it was measured](#how-it-was-measured)
- [Run it](#run-it), [built with](#built-with), [design decisions](#design-decisions), [privacy and safety](#privacy-and-safety)
- [Repository layout](#repository-layout), [roadmap](#roadmap), [status](#status) and the [case study](docs/CASE-STUDY.md)

## Why it exists

Detecting a fake is only half the job. The other half is proving how you know, which is what
an investigator or a journalist actually has to hand over. The tools that do both today are paid
and closed. The free tools give useful clues, but no hashes, no custody log, no case files and no
signed report, and they rarely say how often they are wrong.

Vortex puts the whole workflow in one place:

- **Evidence first.** SHA-256 and MD5 on intake, a read-only original, and a hash-chained custody log where editing any old entry breaks the chain.
- **Many separate checks, not one mystery score.** Content credentials, metadata, file structure, classic pixel forensics, AI detectors and a hidden-threat scan, each with its own finding.
- **Honest numbers.** Every error rate in the app was measured on held-out photos, and the gaps are listed (see [How accurate is it](#how-accurate-is-it)).
- **Built for how images travel in India.** The test set includes WhatsApp-style copies (resized, re-saved at quality 75), because that is how most suspicious images arrive.

### Who it is for

- **Investigators and cyber cells** who receive a photo as evidence and need to show it was not changed after intake.
- **Journalists and fact-checkers** who need to explain why they called an image fake or real, with the checks behind it.
- **Trust and safety teams** sorting reported images, where an honest "Inconclusive" is better than a confident mistake.
- **Students and researchers** who want a free, readable reference for how image forensics fits together.

## See it

Every screenshot below shows a real photo; the sources are listed under [Photos in these screenshots](#photos-in-these-screenshots).

| | |
|---|---|
| <img src="docs/images/case-ai-label.jpg" alt="A beach photo flagged AI-edited from its IPTC label"> **AI labels and credentials**: reads IPTC source type, C2PA and AI tool names, and explains the verdict | <img src="docs/images/region-map.jpg" alt="AI analysis of the pixels on the beach photo, with the edited spots highlighted"> **AI region map**: Vortex TraceNet runs in the browser and maps where it suspects AI changed the pixels |
| <img src="docs/images/intake-lock.jpg" alt="Locking the evidence: hashes and first custody entries for a real photo"> **Evidence lock**: hashes the file and starts the custody log before any check runs | <img src="docs/images/custody-tamper.jpg" alt="Custody log with a broken chain after a tamper demo"> **Custody log**: every action chained by hash; the tamper demo shows the break |
| <img src="docs/images/device-card.jpg" alt="Device card for a Google Pixel 2 photo"> **Device and metadata**: camera, lens, dates and GPS from JPG and HEIC, and what is missing and why | <img src="docs/images/pixel-checks.jpg" alt="Pixel forensics: ELA, JPEG ghosts, noise residual"> **Pixel forensics**: ELA, JPEG ghosts, noise, spectrum, copy-move and histogram, all in the browser |
| <img src="docs/images/verdict-step.jpg" alt="New case verdict step showing AI-generated or AI-edited at 96%"> **Measured verdicts**: an AI-erased photo with no label comes out AI-edited (96%), with the error rates behind it | <img src="docs/images/graphs.jpg" alt="Graphs drawn from measured data"> **Graphs**: every chart is drawn from the photo's own measurements or the measured test results |
| <img src="docs/images/sensor-fingerprint.jpg" alt="Camera sensor fingerprint result, PCE 89"> **Camera sensor fingerprint (PRNU)**: matches a photo to its camera from a few reference photos | <img src="docs/images/lighting.jpg" alt="Lighting direction per traced object"> **Lighting and shadow**: estimates where the light comes from for each object you trace |
| <img src="docs/images/all-features.jpg" alt="The All page listing every feature and its state"> **Everything in one list**: each feature marked Working, Partial, Backend or Planned | |

There are 19 pictures, one per feature, in the [picture tour](docs/TOUR.md).

### Photos in these screenshots

Every photo in the screenshots is a real camera photo, or an edited copy of one made for testing.
The originals come from the public [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images)
collection, whose README says the files are free to use however you wish. How each example copy was made,
and what Vortex should say about it, is in [frontend/public/samples/CREDITS.md](frontend/public/samples/CREDITS.md).

| Screenshot | Photo shown | Original photo |
|---|---|---|
| Cases, case pages, metadata, file structure, custody log, signed report | [`capitol_pixel2.jpg`](frontend/public/samples/capitol_pixel2.jpg), untouched | [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg) |
| Locking the evidence, the verdict | [`capitol_ai_eraser.jpg`](frontend/public/samples/capitol_ai_eraser.jpg): a car and a lamp post removed with LaMa | [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg) |
| AI labels, AI region map, pixel forensics | [`beach_ai_label.jpg`](frontend/public/samples/beach_ai_label.jpg): people and a bottle removed with LaMa, AI label kept | [Apple iPhone 4S.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%204S.jpg) |
| Cases list (other rows) | [`beach_cloned.jpg`](frontend/public/samples/beach_cloned.jpg), [`capitol_whatsapp.jpg`](frontend/public/samples/capitol_whatsapp.jpg), [`flowers_export.png`](frontend/public/samples/flowers_export.png) | [Apple iPhone 4S.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%204S.jpg), [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg), [Apple iPhone 5.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%205.jpg) |
| Graphs, sensor fingerprint, lighting | `DJI Phantom 4 (3).jpg` as evidence, (1) and (2) as reference photos | [DJI Phantom 4 (1)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(1).jpg), [(2)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(2).jpg), [(3)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(3).jpg) |
| Region maps on random test images | held-out test photos and their LaMa, MAT and MI-GAN edits | the same collection, `jpg/` folder |

## A case from start to finish

1. **Open a case.** The Cases page lists every past case with its verdict, file name and date. Cases are kept in the browser (IndexedDB), so nothing leaves the machine unless the backend is used.
2. **Drop the photo.** JPG, PNG, WEBP and HEIC are accepted. Before any check runs, Vortex records SHA-256 and MD5, keeps the original bytes read-only and writes the first custody entry.
3. **Read the file.** Metadata, the device card, the file structure and the embedded thumbnail come out first, each with what it found and what it cannot tell you.
4. **Look at the pixels.** Error level analysis, JPEG ghosts, noise, spectrum, copy-move and histogram each produce a map you can open full size.
5. **Ask the backend.** If the backend is running, the photo is sent to it once. Its answer is only used if the SHA-256 it reports matches the intake hash.
6. **Read the verdict.** One of four answers, with every reason listed. Checks that did not run are shown as "Not run" and never count.
7. **Sign the report.** The report lists the hashes, every check and its error rate, the custody log and an ECDSA signature, and prints to PDF.

| | |
|---|---|
| <img src="docs/images/cases.jpg" alt="Cases list with verdicts"> **Cases**: every case with its verdict and date | <img src="docs/images/metadata.jpg" alt="Metadata check with findings"> **Metadata**: fields that disagree, and why missing metadata is normal |
| <img src="docs/images/file-structure.jpg" alt="File structure check"> **File structure**: which encoder last saved the file, and bytes hidden after the image | <img src="docs/images/report-signature.jpg" alt="Signed report with key fingerprint and signature"> **Signed report**: digest, key fingerprint, signature, a Verify button and a signed file anyone can check |
| <img src="docs/images/how-it-works.jpg" alt="How it works page inside the app"> **How it works**: the app explains its own method in plain words | <img src="docs/images/mobile.jpg" alt="Vortex on a phone-sized screen"> **Phone layout**: the same app on a narrow screen |

## What it checks

| Family | Check | Runs in |
|---|---|---|
| Evidence | SHA-256, MD5 and SHA-1 on intake, read-only original, hash-chained custody log, lookup in your own known-file lists (NSRL or others) | Browser |
| Provenance | IPTC digital source type, C2PA manifests, AI tool names (Meta AI, Gemini, Firefly, Midjourney and more), Stable Diffusion and ComfyUI records, the open invisible watermark Stable Diffusion writes | Browser, including C2PA signature checks and a reader for visible AI labels printed on the picture |
| File | Camera metadata consistency, file structure and quantisation tables with an encoder signature database, embedded thumbnail | Browser |
| Pixels | Error level analysis, JPEG ghosts, double JPEG grid (ADQ and BAG), noise residual, frequency spectrum, copy-move, histogram, magnifier and level sweep | Browser |
| AI | Vortex detector v4 (TraceNet plus gradient-boosted trees), with a region map; face check (faces much softer than their surroundings, a weak lead) | Browser; the optional backend adds a cross-check with NPR, SAFE and PSCC-Net |
| Video | MP4, MOV and WebM metadata (dates, device, software, location, codecs, keyframe counts, C2PA, hidden data), keyframes at scene changes, each one checkable as a picture | Browser |
| Threats | Appended data, embedded archives and executables, script payloads, malformed structures, steganography indicators. Nothing found is ever run | Browser and backend |
| Pixels | Camera sensor fingerprint (PRNU), lighting and shadow consistency | Browser (analyst tools) |
| Case work | Similar pictures across cases (perceptual hash), reverse image search hand-off, analyst names and notes, case files with chain checks, one timeline of every case | Browser |

### Check by check

Each check reports what it found and what it cannot tell you. This is the same text the app shows.

| Check | What it looks for | What it cannot tell you |
|---|---|---|
| AI labels and content credentials | IPTC digital source type, C2PA actions, and AI tool names written by Meta AI, Google, OpenAI, Adobe, Midjourney and others | Labels vanish when an image is screenshotted or re-saved. A missing label says nothing. A C2PA signer is not checked against a trust list, and logo-only marks are not read |
| Camera metadata consistency | Device, dates, size and software fields that disagree with each other | Metadata is easy to edit and is stripped by WhatsApp and most messengers, so missing metadata is normal |
| File structure and compression | Which encoder last saved the file (quantisation and Huffman tables, quality) and bytes hidden after the image ends | Shows how the file was last saved, not what happened before that |
| Embedded thumbnail | A preview inside EXIF that shows a different or uncropped picture | Only works when the camera thumbnail survived, which is rare for shared images |
| Error level analysis | A region saved a different number of times from the rest | Measured: flags 15% of genuine photos, about as often as edited ones, so it is shown as a lead and never decides the verdict. Not an AI detector |
| Double compression (JPEG ghosts) | An earlier save at another quality, and patches with a different compression history | Measured: flags 5% of genuine photos and 6 to 8% of edited ones, so it is shown as a lead and never decides the verdict |
| Noise residual | Regions with smoother or rougher fine-grain noise, as left by pasting, inpainting or AI fill | Portrait blur, beauty filters and noise reduction look the same, so it is a pointer, not a finding |
| Frequency spectrum | Periodic peaks from up-sampling, left by many generators and resizers | JPEG blocks and ordinary resizing also make peaks |
| Copy-move | A patch copied from one place in the picture to another, matched in picture and fine grain | Misses clones of smooth areas and clones that were rotated, scaled or blurred; in the app it found 32 of 52 test clones in real scenes and called 1 of 463 genuine photos a clone |
| Histogram and contrast | Gaps and spikes from levels, curves or contrast edits | Most phones adjust tones anyway, so this is not proof of manipulation |
| AI image detector | AI generation or editing anywhere in the picture, plus AI labels and visible watermarks | Measured on six open inpainting models (one unseen in training); clears about 1 in 5 latent-diffusion edits and misses whole AI-redrawn pictures; commercial editors and text-to-image pictures are not measured |
| AI region map | Which parts of a real photo were changed by AI, pixel by pixel | Red is painted only under an AI verdict, and the map is much less exact on WhatsApp copies |
| Hidden threat scan | Appended archives and executables, scripts, malformed segments aimed at parsers, steganography (LSB, JSteg and F5-style tests) | Modern adaptive steganography can evade these tests, so a clean result does not prove nothing is hidden |
| Camera sensor fingerprint (PRNU) | Whether the photo carries the claimed camera's sensor pattern | Needs reference photos from the same phone at the same size; the PCE 60 threshold is from the literature |
| Lighting and shadow consistency | Light directions that disagree across the scene, from outlines the analyst traces | Needs matte, curved objects under one main light |
| Double JPEG grid (ADQ, BAG) | A patch from another JPEG: a shifted 8 × 8 grid, or no double-save pattern where the rest has one | ADQ only applies to pictures saved at a lower quality before (shared copies); a resized or blurred patch carries no grid. On held-out made-up splices: 31 of 40 into shared photos and 8 of 40 into camera originals found; 1 of 465 genuine pictures flagged at moderate |
| Encoder signature database | The cameras seen with this file's exact quantisation tables | Makers share tables, so a mismatch with the EXIF make is a note only |
| Invisible watermark | The open watermark Stable Diffusion's own scripts write | Lost on a JPEG save, resize or crop; closed watermarks (SynthID and others) can only be read by their makers |
| Face check | Frontal faces much softer than the hair and background around them, as pasted low-resolution faces are | Not a trained deepfake detector; measured only on 23 emulated swaps (9 of 41 swapped faces, 2 of 158 genuine faces), so a weak lead |
| Video metadata and keyframes | Device, dates, software, codecs, C2PA and hidden data in MP4, MOV and WebM; keyframes at scene changes | The picture checks are measured on photos, not video frames; codecs the browser cannot decode give no keyframes |

Each check names its source in the app, for example Krawetz 2007 for error level analysis, Farid 2009 for JPEG ghosts and Fridrich, Soukal and Lukas 2003 for copy-move.

## How the verdict is decided

There are two layers, and both are written down so they can be checked.

**The backend's answer.** If the file carries an AI label or a visible AI watermark, the backend says the AI use was declared. Otherwise detector v4, the same model the app runs, turns the Vortex TraceNet v3 map and two file properties (bits per pixel and sharpness) into a probability with gradient-boosted trees, one model for files that carry camera EXIF and one for shared copies that do not. Camera files: AI at or above 0.777, no AI traces at or below 0.584. Shared copies: AI at or above 0.883, no AI traces at or below 0.470. In between, or when the file's compression is outside the tested range (a PNG, for example), the answer is inconclusive. The thresholds were set on out-of-fold scores, so on photos the model had not been fitted on.

**The app's answer.** The app combines every check that actually ran:

- A strong AI flag, or an AI flag from the backend detector, gives **AI-generated or AI-edited**.
- A moderate AI flag backed by at least two other moderate flags also gives **AI-generated or AI-edited**.
- Any other strong flag, or moderate flags from at least two different checks, gives **Likely manipulated**.
- **No signs of manipulation** needs intact camera evidence, no moderate flags and an AI detector that ran and passed. If the detector could not run, the answer is Inconclusive, because AI editors often keep the camera metadata.
- Everything else is **Inconclusive**.

Weak checks (ELA, noise, spectrum, CFA, and NPR, SAFE and PSCC-Net on this data) are shown as evidence but never count as a flag, because on calibration data they could not separate edited from genuine images. Threats found by the scan are added as warnings on top of the verdict. The flowcharts are in [How it works](docs/HOW-IT-WORKS.md).


## Chain of custody and the signed report

Every step on a case becomes a custody entry: evidence received, hashed on intake, original locked read-only, checks run, backend analysis, verdict recorded and report signed. Each entry stores its number, time, actor, action and detail, plus the hash of the entry before it, and its own SHA-256 covers all of that. Change any old entry and **Verify chain** shows exactly which entry broke and why: either it was edited after it was written, or its previous-hash no longer matches. The backend keeps its own custody log per analysis with the same rule.

The report includes:

- the evidence hashes (SHA-256 and MD5) and the device and file details;
- a summary of the verdict and every finding, with the result, the measured error rate or "Not measured yet", and the caveat for each check;
- the backend's AI probability, region map and hidden-threat results when the backend ran;
- the full chain of custody with each entry hash;
- an ECDSA P-256 signature over the report text, with its SHA-256 digest, the public key and its fingerprint, a **Verify signature** button, a signed file that anyone can check on the Reports page or with `node frontend/scripts/verify-report.mjs`, and print to PDF. You can import your own signing key on the Reports page.

In this build the signing key is made once per browser and kept in local storage, which is fine for demos but not for real casework. A lab-owned key is on the roadmap.

## The hidden-threat scan

Images are a common way to smuggle files and attack parsers, so the backend reads the file structure without ever running anything it finds. It reports:

- data after the image's end marker, and whether it is a known format such as a ZIP or an executable;
- embedded files, script payloads and URLs inside metadata or chunks;
- malformed JPEG, PNG and RIFF structures, bad PNG checksums and oversized fields aimed at image parsers;
- decompression bombs, where a tiny file declares an enormous image;
- a file whose content does not match its extension;
- steganography indicators from LSB, JSteg-style and F5-style tests.

In testing through the app's code, a photo with a ZIP appended was caught.

## How it fits together

<p align="center"><img src="docs/images/architecture.svg" alt="Architecture: image into the browser app (hashing, custody, ten checks, verdict, signing), file sent to the FastAPI backend (detectors, TraceNet, fusion, threat scan), report and maps back" width="100%"></p>

What happens when you drop in a photo:

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant A as Browser app
    participant B as Vortex backend
    You->>A: drop photo.jpg
    A->>A: SHA-256 + MD5, lock original, custody entry
    par in the browser
        A->>A: labels, metadata, file structure, pixel checks
    and on the backend
        A->>B: POST /api/v1/analyze
        B->>B: detectors + TraceNet, fusion, region map, threat scan
        B-->>A: verdict, maps, threats, measured error rates, SHA-256
    end
    A->>A: compare backend SHA-256 with intake hash
    A->>A: verdict rule, custody entries
    A-->>You: verdict with reasons, every check, region map
    You->>A: Sign report
    A-->>You: ECDSA-signed report, print to PDF
```

If the backend is not running, its three checks show "Not run" with the reason and the verdict
is built from the browser checks alone. Step-by-step flowcharts for the verdict rule, the custody
chain and how the error rates were measured are in [How it works](docs/HOW-IT-WORKS.md).


## The backend API

| Endpoint | What it returns |
|---|---|
| `POST /api/v1/analyze` | Upload a photo; returns the verdict, probability, every check, map URLs, threats, measured error rates and the SHA-256 |
| `GET /api/v1/analyses/{id}` | The saved report |
| `GET /api/v1/analyses/{id}/maps/{name}.png` | A map image, such as the region map |
| `GET /api/v1/analyses/{id}/custody` | The custody entries and whether the chain is valid |
| `GET /api/v1/checks` | Every check with its measured error rates, per generator and saving condition |
| `GET /api/v1/health` | Which models loaded and whether the fusion is fitted |

The full contract, with example responses and environment variables, is in [docs/api.md](docs/api.md).

## How accurate is it

Detector v4 (18 December 2026) against detector v3 (17 December), both measured the same way, each refitted in every fold:
5-fold cross-validation over 155 held-out camera and phone photos (1,133 images: 465 genuine,
668 AI-edited), grouped by camera so every image was judged by a model fitted without any photo
from its camera model. None of these photos trained TraceNet. Full tables are in
[docs/evaluation.md](docs/evaluation.md).

| Measure | Detector v3 | **Detector v4** |
|---|---|---|
| Genuine photos wrongly called AI | 5.6% (3.2 to 8.2%) | **3.9%** (1.7 to 6.5%) |
| AI edits wrongly cleared | 9.3% (6.8 to 12.1%) | **9.1%** (6.9 to 11.6%) |
| Left inconclusive | 39.1% | **31.7%** |
| AI edits caught | 44.9% | **56.3%** |
| Ranking quality (ROC AUC) | 0.875 | **0.904** |

| Kind of file (v4) | False alarms | Edits cleared | Inconclusive |
|---|---|---|---|
| With camera EXIF (originals and re-saves) | 4.5% | 9.9% | 8.1% |
| Shared copies with no camera EXIF (WhatsApp-style) | 2.6% | 8.4% | 62.8% |

What changed: TraceNet was retrained on 2.5 times as many edited crops (929, was 378) from five
inpainting models, now including latent diffusion and FCF, half of the new edits pasted back with a
soft edge as phone editors do, and on stronger shrinking (to 30%) like a WhatsApp copy. Gradient-boosted
trees replaced the straight-line model that turns the map into a probability. Most of the gain comes from
the trees. The `capitol_ai_eraser.jpg` example, which v3 cleared at 12%, is now called AI at 96%.

Where v4 is **not** better, said plainly:

- **On the fixed test split** used for v3 (71 photos, fitted on the calibration photos only), v4 raised
  false alarms to 8.0% (4.7 to 11.7%), from 4.7%, while edits cleared fell to 14.8% from 23.7%. That split
  is small and harder than average; the cross-validation above uses twice the photos and is the better
  estimate, but the difference is real enough to report.
- **Latent-diffusion edits** are cleared more often (20.7% of 58, was 17.2%), though more are caught (41%, was 29%).
- **ZITS**, the one model never seen in training, is cleared more often (12.9%, was 7.6%).
- The model type was chosen on the same cross-validation (three standard choices), so the v4 rates may be slightly optimistic.

What these numbers do **not** cover:

- **Commercial editors** (Meta AI, Gemini, Photoshop Generative Fill, phone erasers) and **pictures
  generated from a text prompt** were not tested: no such files or models could be downloaded where
  Vortex was built. Pairs of your own photos before and after editing in those apps would let Vortex
  measure them.
- **Whole pictures redrawn by an AI autoencoder** are not caught: NPR, SAFE and TraceNet all scored
  close to chance (AUC 0.46 to 0.62) on 432 test pictures.
- WhatsApp-style copies are simulated (1600 px, quality 75), and almost two thirds of them are still left
  inconclusive.

Copy-move v2 catches the `beach_cloned.jpg` example. Run in the app on 1,373 labelled photos (eval v5),
it found 32 of 52 clones in real scenes and flagged 1 of 463 genuine photos; every other classic check's
measured rate is in [the evaluation](docs/evaluation.md#eval-v5-18-to-19-december-2026-the-classic-checks-credentials-labels-signing-speed).

### How it was measured

- **Photos.** Camera JPEGs from two public collections, metadata-extractor-images and digicam_corpus (CC0).
- **Edits.** Two object-sized regions (0.5 to 6% of the frame) per photo, each removed by a different AI inpainting model at native resolution through IOPaint, half of the second ones pasted back with a soft edge; latent diffusion on 24 more photos.
- **Saving.** Each photo as the camera original, a quality-92 re-save with EXIF kept, and a WhatsApp-style copy; each edit as the last two.
- **Splits.** 40% of the source photos trained TraceNet; the other 60% were used for the cross-validation above, grouped by camera.
- **Intervals.** 95% bootstrap intervals, resampling whole photos.

The backend's older fusion (12.2% false alarms, 39.2% inconclusive on eval v1 crops) is still
computed and reported, but the verdict comes from detector v4 in both the app and the backend.

## Run it

Vortex runs on one machine: the backend in one terminal, the app in another. The backend needs
Python 3.11 to 3.13 and uses an NVIDIA GPU when there is one, the CPU otherwise; the app needs Node 20.19
or newer. **Step-by-step from a fresh clone, with GPU setup, updating after a pull and fixes for common
errors: [HOW_TO_RUN_AFTER_PULL.md](HOW_TO_RUN_AFTER_PULL.md).**

Quick version for Windows (use the `cu132` index instead of `cpu` for an NVIDIA GPU):

```powershell
# backend (first time)
cd vortex\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python scripts\fetch_models.py
.\.venv\Scripts\python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

```powershell
# app, in a second window
cd vortex\frontend
npm install
npm run dev        # then open http://localhost:5173
```

Linux and macOS steps are in [HOW_TO_RUN_AFTER_PULL.md](HOW_TO_RUN_AFTER_PULL.md), and the Windows
GPU details in [docs/run-on-windows.md](docs/run-on-windows.md). `pytest` in `backend/` runs 41 tests
that need no GPU.

## Built with

| Part | Tools |
|---|---|
| App | React 19, TypeScript, Vite, Framer Motion, Web Crypto, exifr, libheif-js (WebAssembly), IndexedDB |
| Backend | Python, FastAPI, PyTorch (NVIDIA GPU or CPU), OpenCV, scikit-image, scikit-learn, c2pa-python, RapidOCR |
| Models | NPR, SAFE, FreqNet, PSCC-Net, ManTra-Net (authors' code and weights, SHA-256 pinned) and Vortex TraceNet (trained for this project) |
| Design | Built from the author's own Canva design: crimson arcs, liquid-glass panels with SVG lensing, League Gothic |

## Design decisions

- **A workflow, not just a detector.** Detectors keep getting beaten. A hashed, logged, signed case file stays useful whatever the detector says.
- **Three answers, not two.** Thresholds were fitted so at most about 5% of genuine calibration photos are flagged and about 10% of edits cleared; everything between is Inconclusive rather than a forced guess.
- **Own localizer when the published ones failed.** On local inpainting the published detectors scored near chance (AUC 0.49 to 0.51 for NPR, SAFE and PSCC-Net), so Vortex trains its own: TraceNet, a small noise-residual CNN (about 0.16 MB), on a separate training split. It reached 0.73 AUC as a check and 0.78 per pixel.
- **Published detectors shown, not trusted blindly.** NPR and SAFE target fully generated images and gave some genuine camera photos scores up to 1.0, so they appear in the report but do not decide the verdict.
- **Split by source photo.** 40% trains TraceNet, 30% fits the fusion and every threshold, 30% is only used to measure.
- **Weak checks shown, never counted.** A check that could not separate edited from genuine images on calibration data is displayed as evidence but cannot push the verdict.
- **Red only when the verdict says AI.** This cut the share of a genuine photo painted red from 23.5% to 5.6%.
- **Browser first.** Hashing, metadata and pixel checks run locally, so a sensitive image is checked before it goes anywhere.
- **Trust the hash, not the network.** The app ignores a backend answer whose SHA-256 does not match the intake hash.
- **Honest screens.** A check that is not connected or not measured says so; there are no placeholder results and no default "likely real".

## Privacy and safety

- The app runs in the browser and keeps cases in the browser's own storage. Nothing is uploaded unless the backend is used.
- The backend is meant to run on the analyst's own machine (`127.0.0.1:8000` by default), so images do not go to a third party.
- The threat scan parses files and never executes or extracts what it finds.
- Model weights are downloaded from their authors' releases and checked against pinned SHA-256 hashes before use.

## Repository layout

```
backend/
  vortex/app.py          FastAPI routes
  vortex/pipeline.py     runs every check, fuses scores, decides the verdict
  vortex/checks/         metadata, compression, pixel, frequency, watermark and AI model checks
  vortex/detectors/      Vortex TraceNet
  vortex/threats/        hidden-threat scan and steganography tests
  vortex/custody.py      hash-chained custody log
  vortex/fusion.py       fitted image and pixel fusion
  scripts/               model download, training and evaluation
  tests/                 21 tests that need no model weights
frontend/
  src/pages/             Home, New case, Cases, Case detail, Report, All, How it works
  src/lib/               hashing, custody, checks, verdict rule, signing, backend client, HEIC decoding
docs/
  api.md  evaluation.md  research.md  HOW-IT-WORKS.md  TOUR.md  CASE-STUDY.md  run-on-windows.md  ui-spec.md
```

## Roadmap

- [x] Evidence intake with SHA-256, MD5 and a read-only original
- [x] Hash-chained custody log with verify and tamper demo
- [x] Browser forensics: provenance, metadata, file structure, six pixel checks, HEIC support
- [x] Backend AI detector, region map and hidden-threat scan
- [x] Measured error rates on held-out photos
- [x] Signed report (ECDSA P-256) with print to PDF
- [x] PRNU and lighting checks, and result charts
- [x] Larger labelled set (two photo collections, six inpainting models) and detector v3
- [x] Detector v4: retrained TraceNet and gradient-boosted trees, measured by camera-grouped cross-validation
- [ ] Test on real edits from Meta AI, Gemini and Photoshop, and on fully generated images
- [ ] Stronger published models (TruFor, B-Free), whose weights could not be downloaded in the build environment
- [ ] Catch whole pictures redrawn by AI, and latent-diffusion edits
- [x] Error rates for the browser checks (eval v5)
- [x] C2PA signature validation, reports anyone can verify, and your own signing key
- [x] GPU support (CUDA with CPU fallback)
- [x] Video: metadata, content credentials and keyframes
- [x] Double JPEG grid, encoder database, invisible watermark, face check, magnifier, reverse search, similar pictures, known-file lists, case files and timeline
- [ ] A trained face-swap detector (no face-swap model or test set could be obtained in the build environment)
- [ ] A demo video with a sample report

## Status

Working prototype. The app and backend were both merged to `main` on 16 December 2026, and the
real example photos and in-browser checks on 17 December. The screenshots were retaken on 17 December
from that build, using real photos only. The Windows GPU steps were followed on a laptop with an RTX 5070 Ti Laptop GPU on 18 December 2026, and the CPU steps on a fresh Linux clone the same day. Every feature in the app's All menu works in the browser since 24 December 2026 (video, double JPEG grid, encoder database, invisible watermark, face check, magnifier, reverse search, similar pictures, known-file lists and case sharing); their measured rates are in docs/evaluation.md, Eval v6.

## Licence

Vortex's own code, including Vortex TraceNet, is released under the [MIT licence](LICENSE).
Third-party parts keep their own licences:

- **libheif-js**, used to open HEIC photos in the browser, is LGPL.
- **The example photos** come from the metadata-extractor-images collection; their sources, terms and edits are listed in [frontend/public/samples/CREDITS.md](frontend/public/samples/CREDITS.md).
- **The published models** fetched by `scripts/fetch_models.py` keep their authors' licences, and some have none upstream and are for research use; see [backend/README.md](backend/README.md#licences-of-the-models).

The story behind the project, the decisions and what was learned are in the [case study](docs/CASE-STUDY.md).

Built by Devapriyan G S.
