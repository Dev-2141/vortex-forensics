# Picture tour

One picture per feature, in the order an analyst meets them. Every screenshot was retaken on
17 December 2026 from the current build, and every photo in them is a real camera photo or an
edited copy of one. Each caption names the photo, and the table at the end links to the originals.

[Back to the README](../README.md)

## 1. Home

<img src="images/hero.jpg" alt="Home screen" width="100%">

The question Vortex answers, a drop zone that takes JPG, PNG, WEBP and HEIC, and counts of past
verdicts. SHA-256 and MD5 are recorded the moment a file lands.

## 2. Cases

<img src="images/cases.jpg" alt="Cases list" width="100%">

The five example cases, each a real photo with a known truth: a Pixel 2 original, a WhatsApp-style
copy of it, an iPhone 4S beach photo with an AI label, the same beach with a copied couple, and a
PNG export of an iPhone 5 photo. Cases are kept in the browser's IndexedDB.

## 3. Locking the evidence

<img src="images/intake-lock.jpg" alt="Locking the evidence" width="100%">

Step 2 of a new case with `capitol_ai_eraser.jpg`, the Pixel 2 photo with a car and a lamp post
removed by LaMa. The original is hashed and locked read-only, and the first custody entries are
written before any check runs.

## 4. The verdict

<img src="images/verdict-step.jpg" alt="Verdict step" width="100%">

The same AI-erased photo, which carries no AI label. Detector v4 in the browser gives it 96%, above
its AI threshold, so the answer is AI-generated or AI-edited, with the reasons and the measured error
rates listed (retaken 18 December 2026; detector v3 had cleared this photo at 12%).

## 5. AI labels and content credentials

<img src="images/case-ai-label.jpg" alt="Case with an AI label" width="100%">

`beach_ai_label.jpg`: people and a bottle removed from an iPhone 4S photo with LaMa, saved with the
IPTC label that AI editors write. The file's own label says AI-edited, so the case is marked
AI-generated or AI-edited with strong evidence, and the label is quoted. The answer key under the
verdict says what was really done to the photo.

## 6. Device card

<img src="images/device-card.jpg" alt="Device card for a Google Pixel 2 photo" width="100%">

Camera make and model, dates, software, exposure, flash and GPS, read from the untouched Google
Pixel 2 photo. When fields are missing, the card says which and the likely reason (for example, a
shared copy). HEIC photos from iPhones are read the same way.

## 7. Every metadata field

<img src="images/metadata.jpg" alt="Metadata tab" width="100%">

Every EXIF, GPS, XMP, IPTC and ICC field of the Pixel 2 photo, grouped and searchable.

## 8. File structure

<img src="images/file-structure.jpg" alt="File structure tab" width="100%">

Encoder, sampling, quality estimate and the quantisation tables that identify the last program
that saved the Pixel 2 photo, plus the JPEG segment map and a hex view.

## 9. Pixel forensics

<img src="images/pixel-checks.jpg" alt="Pixel checks" width="100%">

Error level analysis, JPEG ghosts, noise residual, frequency spectrum, copy-move and histogram on
the beach photo, each computed in the browser from the file's own pixels, with its maps and numbers.

## 10. Custody log and tamper demo

<img src="images/custody-tamper.jpg" alt="Custody log with a broken chain" width="100%">

Each entry carries the hash of the one before. On the Pixel 2 case, the tamper demo edits entry 2
in a copy and **Verify chain** shows exactly where the chain breaks. The stored log is not touched.

## 11. Signed report

<img src="images/report-signature.jpg" alt="Report custody table and signature block" width="100%">

The Pixel 2 case's report closes with the chain of custody and an ECDSA P-256 signature over the
report data; **Verify signature** re-checks it and **Download PDF** prints it. The key is made in
the browser, which suits a demo; a lab would sign with its own key.

## 12. AI region map

<img src="images/region-map.jpg" alt="Region map example" width="100%">

Vortex TraceNet running in the browser on the beach photo. The heat view (right) lights up the three
spots where people were removed. The overall score, 30.5%, stays below the AI threshold, so the left
view draws those spots yellow (uncertain) rather than red. Red appears only when the verdict says AI.

## 13. Region maps on random test images

<img src="images/region-maps-sample.jpg" alt="Random sample of region maps" width="100%">

A random sample from the held-out test split, so the misses are visible too: an MI-GAN and a MAT
edit left inconclusive, a LaMa edit with stray red, and a genuine photo called inconclusive. The
white line is the true edit.

## 14. Graphs

<img src="images/graphs.jpg" alt="Graphs tab" width="100%">

Every chart is drawn from measured numbers: where this photo (`capitol_pixel2.jpg`, 3.1%) falls among
1,133 held-out test images, the detector's ROC curve (AUC 0.90) and its measured error rates with 95%
intervals. Hover a bar or a point for its value. Retaken with detector v4 on 18 December 2026; see
[evaluation.md](evaluation.md).

## 15. Camera sensor fingerprint (PRNU)

<img src="images/sensor-fingerprint.jpg" alt="Sensor fingerprint result" width="100%">

The drone photo checked against a fingerprint built from two other photos from the same DJI Phantom
4. It scores PCE 89, above the match threshold of 60, and the block map shows where the pattern is
found.

## 16. Lighting and shadow consistency

<img src="images/lighting.jpg" alt="Lighting tool" width="100%">

Trace the edge of two objects in the drone photo and Vortex estimates where the light comes from for
each. Here the two directions differ by 109°, but one outline fits poorly, so the result is
Inconclusive rather than a claim of tampering.

## 17. Everything Vortex has or plans

<img src="images/all-features.jpg" alt="All page" width="100%">

Every feature in ten groups, each with the tools it is modelled on (Autopsy, Amped Authenticate,
FotoForensics, ExifTool and others) and an honest state: Working, Partial, Backend or Planned.

## 18. How it works

<img src="images/how-it-works.jpg" alt="How it works page" width="100%">

The four steps (lock the evidence, run every check, see the reasons, download the report) and a
table of every check: what it looks for, what it cannot tell you and where it runs.

## 19. On a phone

<img src="images/mobile.jpg" alt="Mobile view" width="320">

The same app on a 390 px wide screen.

## Photos in these screenshots

Every photo in the screenshots is a real camera photo, or an edited copy of one made for testing.
The originals come from the public [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images)
collection, whose README says the files are free to use however you wish. How each example copy was made,
and what Vortex should say about it, is in [../frontend/public/samples/CREDITS.md](../frontend/public/samples/CREDITS.md).

| Screenshot | Photo shown | Original photo |
|---|---|---|
| Cases, case pages, metadata, file structure, custody log, signed report | [`capitol_pixel2.jpg`](../frontend/public/samples/capitol_pixel2.jpg), untouched | [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg) |
| Locking the evidence, the verdict | [`capitol_ai_eraser.jpg`](../frontend/public/samples/capitol_ai_eraser.jpg): a car and a lamp post removed with LaMa | [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg) |
| AI labels, AI region map, pixel forensics | [`beach_ai_label.jpg`](../frontend/public/samples/beach_ai_label.jpg): people and a bottle removed with LaMa, AI label kept | [Apple iPhone 4S.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%204S.jpg) |
| Cases list (other rows) | [`beach_cloned.jpg`](../frontend/public/samples/beach_cloned.jpg), [`capitol_whatsapp.jpg`](../frontend/public/samples/capitol_whatsapp.jpg), [`flowers_export.png`](../frontend/public/samples/flowers_export.png) | [Apple iPhone 4S.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%204S.jpg), [Google Pixel 2.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Google%20Pixel%202.jpg), [Apple iPhone 5.jpg](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/Apple%20iPhone%205.jpg) |
| Graphs, sensor fingerprint, lighting | `DJI Phantom 4 (3).jpg` as evidence, (1) and (2) as reference photos | [DJI Phantom 4 (1)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(1).jpg), [(2)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(2).jpg), [(3)](https://github.com/drewnoakes/metadata-extractor-images/blob/a362926fac6c839136d64a78844ce454ef57ef01/jpg/DJI%20Phantom%204%20(3).jpg) |
| Region maps on random test images | held-out test photos and their LaMa, MAT and MI-GAN edits | the same collection, `jpg/` folder |
