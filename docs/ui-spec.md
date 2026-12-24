# Vortex UI spec

How every screen and element of the web dashboard behaves. The code lives in `frontend/`; the visual reference is the Canva file Vortex.pdf (pages 1 to 5).

## 1. Design tokens

| Token | Value | Use |
|---|---|---|
| Arc edge | `#5F1521` | outer colour of the background arcs, crimson glass tint |
| Arc mid | `#310A11` | arc gradient middle |
| Arc core | `#1A0507` | arc gradient centre |
| Red text | `#952134` | eyebrows, sub-headlines, dashed drop border |
| Page | `#000` | background |
| AI | `#d68cff` | verdict "AI-generated or AI-edited", AI labels |
| Manipulated | `#ff4d67` | verdict "Likely manipulated", strong flags |
| No signs | `#8fd3bd` | verdict "No signs of manipulation", "Passed" |
| Inconclusive | `#e9a85b` | verdict "Inconclusive", moderate flags |
| Display font | AC Steelfish, stand-in League Gothic | headings, nav, buttons, labels (always uppercase) |
| Body font | Inter | paragraphs, table cells |
| Mono font | JetBrains Mono | hashes, case ids |
| Easing | `cubic-bezier(0.22, 1, 0.36, 1)` | every timed transition |

## 2. Liquid glass and liquid metal

Every panel (`Glass`) and every button (`GlassButton`) is built from the same layers:

1. **Body**: translucent fill, `backdrop-filter: blur(22px) saturate(170%)`, so the crimson arcs show through, softened.
2. **Rim**: a 1.5 px metallic gradient border (light top-left, dark bottom-right), drawn with a mask so it never covers content.
3. **Sheen**: a radial highlight that follows the pointer. The element writes the pointer position into `--mx` / `--my` on `pointermove`; the highlight eases there in 200 ms and fades out on `pointerleave`.
4. **Lensing**: an SVG `feDisplacementMap` made for the element's exact size (rebuilt by a `ResizeObserver`). The map is flat in the middle and bends the backdrop near the edges, which gives the refracted edge of liquid glass. Chromium only; other browsers get layers 1 to 3.

Variants: `glass` (neutral), `glass--strong` (more opaque, for dense panels), `glass--crimson` (tinted with the arc colours, for active and primary items), `glass--flat` (no sheen, for nested items).

Buttons are "liquid metal": a brushed gradient fill with an inner top highlight.

| Variant | Look | Used for |
|---|---|---|
| primary | crimson metal with glow | the one main action on a screen |
| default | dark smoked metal | secondary actions |
| text | no fill, display font | "View all", "Check another" |
| danger | red rim | destructive or demo-only actions |
| icon | round | menu, close |

Button states, for every variant:

- **Hover**: lifts 1.5 px (spring, stiffness 520, damping 30), sheen brightens.
- **Press**: scales to 0.96 and settles back on release.
- **Focus (keyboard)**: 2 px rose focus ring outside the rim.
- **Loading**: label stays, a spinner replaces the icon, the button ignores clicks and hover.
- **Disabled**: 45% opacity, no motion.

## 3. Global motion

- **Intro, design page 1 to page 3** (first visit in a browser session):
  1. *Page 1*: "VORTEX" alone in the middle; letters rise and settle one by one (60 ms apart) over a soft crimson glow while the arcs sweep in from the corners.
  2. *Fly* (at 1.5 s): the wordmark measures where the nav logo sits and glides there in 0.95 s, shrinking as it goes (ease in-out).
  3. *Page 3 builds*: the real nav logo takes over in the same spot; the links drop in left to right (90 ms apart, out of a blur), GitHub follows, and **New case** springs in last. The page content rises underneath.
  Any click or key skips straight to the finished page. Not shown again until the tab is closed.
- **Background arcs**: the two arc groups slide in from opposite corners over 1.3 s on first load, then drift a few pixels against the pointer (spring parallax).
- **Page change**: the old page fades out, lifting 12 px with a light blur; the new page fades in from 18 px below and 8 px blur (0.5 s). Scroll resets to the top.
- **Section entry**: groups of items rise in one after another, 70 ms apart. Panels further down rise in as they scroll into view, once.
- **Numbers** count up from 0 when they first appear.
- **Reduce motion**: if the system asks for less motion, movement is removed and only fades stay.

## 4. Navigation bar

- Logo, Home, Cases, Reports, All, How it works, GitHub (opens the repository in a new tab), and "New case" (primary button).
- The current page has a crimson glass pill behind its name. When the page changes, the pill slides to the new link (spring).
- Hovering a link lifts its text 2 px.
- After 12 px of scroll the bar turns into a floating glass bar: tighter padding, smaller logo.
- Under 900 px wide the links fold into a round menu button; the menu drops down as a glass sheet and closes on a link tap or outside tap.

## 5. Screens

### Home (`#/`), design page 4
- Eyebrow, the headline "Is this image real?" on one line (wraps only on phones), two red lines of copy.
- **Upload an image**: opens the file picker (JPG, PNG, WEBP, HEIC). A valid file goes straight to New case. The picker also lists `.heic`, `.heif` and `.hif` by extension, because Windows often gives HEIC files no type.
- **Try a sample**: goes to New case and runs a generated sample photo.
- **Drop zone** (glass, dashed red border that slowly marches):
  - drag over: border turns solid, panel brightens, arrow lifts;
  - drop or click: same as Upload;
  - wrong type or over 25 MB: panel shakes, a red message shows for 4 s, nothing is uploaded;
  - keyboard: Tab to it, Enter or Space opens the picker.
- **Paste**: pasting an image anywhere on Home starts a case with it.
- **Stat cards**: cases checked, AI-generated or edited, likely manipulated, inconclusive. Count up on load; lift 4 px on hover.
- **Recent cases**: last 5 cases. While cases load, shimmering skeleton rows. A row opens its case on click or Enter.
- **How it works**: the four steps; each step slides 4 px right on hover. "Details" opens How it works.

### Cases (`#/cases`)
- Search box filters by case id, file name or hash as you type.
- Verdict filter (All, AI, Manipulated, No signs, Inconclusive) with counts; the glass thumb slides between options; arrow keys move it.
- Sort: Newest or Oldest.
- Rows show a thumbnail, id, file, verdict badge and time. Click or Enter opens the case.
- No match: empty state with a "Clear filters" button.

### New case (`#/new`), four steps shown in a stepper
1. **Drop**: large drop zone, same behaviour as Home.
2. **Lock**: the file is hashed in the browser. SHA-256 and MD5 type out as they are computed, a progress bar runs, and custody entries #1 to #3 appear (Evidence received, Hashed on intake, Original locked read-only).
3. **Check**: each check row moves from waiting, to a spinner, to its result badge (with strength, for example "moderate flag"), in order. Backend checks finish as "Not run". **Cancel** stops the run at once and returns to Drop; nothing is saved.
4. **Verdict**: large verdict word in its colour, the strength of evidence, counts of flagged, passed, inconclusive and not-run checks, the top reasons and the device from the metadata, then:
   - **Open case** goes to the case page;
   - **Sign report** signs a report (button shows loading), then opens it;
   - **Check another** returns to Drop.
- Errors (unreadable file): an error step with the reason and a "Choose another file" button.

### Case (`#/cases/:id`)
- **Header**: file name, verdict badge and strength of evidence.
- **Evidence view**, a segmented control with every map that was computed: Original, ELA, Noise, Ghost, Clones, Spectrum, Compare (original against ELA with a draggable divider; pointer or arrow keys, 5% steps). Maps cross-fade with a slight zoom; a line under the picture says how to read each one.
- **Why this verdict**: the reasons, the counts of flagged, passed, inconclusive and not-run checks, and a note that error rates are not measured yet.
- **Hashes**: SHA-256 and MD5 copy fields. Click copies; the icon turns to a green tick for 1.6 s and a toast confirms.
- **Device and capture**: the phone or camera from the metadata in large type, then camera make, camera model, lens, capture time with time zone, software, serial, exposure, colour profile, GPS with an OpenStreetMap link, and the XMP edit history. Make, model, capture time and location always have a row; when one is absent the row reads "Not recorded in this file" in faint italics. When any of make, model or capture date is missing, a panel names what is missing and lists the likely reasons, worked out from the file (AI label, PNG or WEBP format, a named editor, no metadata at all after a re-save), followed by how to keep the camera fields when copying from a phone to Windows. If the capture time comes from CreateDate because DateTimeOriginal is missing, the row says so.
- **HEIC files**: hashes, metadata and structure read the original bytes. The pictures are decoded in the browser with libheif (WebAssembly, loaded only when a HEIC arrives) for the pixel checks, and the custody log says so. JPEG ghosts do not run on HEIC (it is HEVC-coded) and say why; the File structure tab lists the HEIF boxes, brands, item list, tile grid and whether EXIF, XMP, thumbnail, depth and gain-map items exist.
- **Empty states**: every panel says why it is empty (no metadata at all, no thumbnail, a check that does not apply to this format) instead of showing nothing.
- **Tabs** (content cross-fades):
  - **Findings**: checks grouped as Provenance, File and metadata, Pixel-level, AI detection, Hidden threats, Camera and scene. Each card shows status with strength and a one-line finding; click to expand (height animates) for what it looks for, what it cannot tell you, the evidence lines, the method and paper, "Error rate: Not measured yet", where it runs and how long it took.
  - **Provenance & AI**: every AI label, IPTC source type and editor found, with where and the byte offset; C2PA manifests (claim generator, signer names, actions, ingredients, assertions); and the backend's AI result: label, fused probability on a bar with its thresholds, reasons, caveats, the region map over the photo (red AI-made, green original, yellow possible) with the TraceNet heat map, the regions table, each model's score and measured AUC, any visible AI watermark text and the measured error rates. When the backend is not reachable the two cards say "Not run" and why.
  - **Graphs**: charts drawn from this photo's measured values: where this photo's detector score falls among the genuine and AI-edited test photos, ROC and error rates on the test photos, which features pushed this photo's score, the TraceNet scores across the photo, the ELA block histogram, entropy across the file, and the PRNU and lighting results once those tools have run. Hover a bar or a point for its value.
  - **Metadata**: every field, grouped (EXIF, GPS, XMP, IPTC, ICC, MakerNote…), with a search box and the raw XMP packet.
  - **File structure**: format, frame, sampling, save quality, Huffman, scans; appended-data warning; both 8×8 quantisation tables as heat grids; the segment table with offsets; a hex view of the first 512 bytes; and the backend's hidden-threat scan: overall level, counts, each finding, the steganography note and its caveat (the indicator fires on about 8% of clean photos, so a medium level is a lead, not proof). "Not run" with the reason when the backend is not reachable.
  - **Media processing**: every pixel map with its status and evidence: ELA, JPEG ghost curve and map, noise residual, spectrum, clone map, RGB histogram, embedded thumbnail.
  - **Sensor fingerprint**: pick reference photos from the claimed camera (same resolution); Vortex builds the fingerprint, measures PCE on the evidence photo (log-scale bar with the 10 "trace" and 60 "match" lines), checks each reference against the others, and shows a 64 × 64 block map of where the pattern is found. The result is saved to the case and the custody log.
  - **Lighting**: click points along the outline of two or more objects lit by the same light; each outline is fitted to a light direction, shown on a dial with its fit (R²). Directions more than 30° apart are flagged; a poor fit makes the result inconclusive. Saved to the case and the custody log.
  - **Custody log**: every entry with time, actor, previous hash and own hash.
    - **Verify chain** recomputes every hash. Each entry's dot and link turn green (good) or red (broken), and a toast reports the result.
    - **Simulate tampering** edits entry #2 in a copy and verifies it at once, showing "Entry was edited after it was written" on #2 and "Follows a broken link" on every later entry. **Restore real log** puts the stored log back. The stored log is never changed.
- **Export JSON** downloads the full case (without the map pictures) and adds an "Evidence bundle exported" entry to the custody log.
- **Sign report** / **View report**: signs (if not yet signed) or opens the report.

### Reports (`#/reports`)
- Signed reports as glass cards (verdict, id, signed time, short digest). Hover lifts the card 6 px with a slight tilt; click opens it.
- Unsigned cases listed below with a **Sign** button each.

### Report (`#/reports/:id`), the document behind the signed PDF
- Summary (original and ELA side by side, verdict, strength of evidence, reasons), device and file, evidence hashes, findings table (status with strength, "Not measured yet" error rate, finding), chain of custody, signature block.
- **Verify signature** re-checks the ECDSA signature over the report data and shows a green or red banner.
- **Download PDF** opens the print dialog with a clean print layout (white page, no navigation), and logs "Report printed or saved as PDF" in custody.
- **Back to case** returns to the case.

### How it works (`#/how-it-works`)
- The four steps as a vertical timeline; each step rises in as it scrolls into view, and its number badge grows and tilts on hover.
- Table of all 15 checks: what each looks for, what it cannot tell you, and where it runs (this browser, the Vortex backend, or planned).

### All (`#/all`)
- Every feature Vortex has or plans, in ten groups (intake, provenance, device and metadata, file structure, pixel forensics, AI detection, hidden threats, search, case management and reporting, video).
- Each card names the tools it is modelled on (Autopsy, Amped Authenticate, FotoForensics, Forensically, InVID/WeVerify, JPEGsnoop, ExifTool, c2patool), where to find it in the app, and an honest state: Working, Partial, Runs on the Vortex backend, or Planned.
- Search box and a status filter with counts; groups rise in as they scroll into view.

### Not found
- Any unknown address shows a short message with "All cases" and "Home" buttons.

## 6. Feedback

- **Toasts**: slide in from the right, stack, close on the ×. Info and success last 3.2 s, errors 5 s.
- **Badges**: verdict badges (AI-generated or AI-edited, Likely manipulated, No signs of manipulation, Inconclusive) and check badges (strong, moderate or weak flag, Passed, Inconclusive, Not run) share the colours in section 1, with a soft glow dot.
- **Skeletons**: shimmering rows wherever data is still loading.

## 7. Data and honesty notes

- Nothing is simulated. Every check runs in the browser: AI labels and content credentials, camera metadata, file structure, embedded thumbnail, ELA, JPEG ghosts, noise residual, frequency spectrum, copy-move, histogram, the AI detector and region map (Vortex detector v2, ONNX in a worker pool), the hidden-threat scan, and, from their own tabs, the camera sensor fingerprint (PRNU) and lighting consistency. The Vortex backend is an optional cross-check, off by default.
- The AI detector shows the error rates measured on held-out test photos. If none are recorded in `src/lib/detector_v2.json`, it does not run and says it is being calibrated.
- The example cases are real photos (sources and licences in `public/samples/CREDITS.md`). One of them, `beach_cloned.jpg`, is a soft-edged copy-move edit; the v1 copy-move check missed it, copy-move v2 (Dec 17 2026) catches it.
- **Verdict rule**, in order: a strong AI label → AI-generated or AI-edited; a strong manipulation flag, or moderate flags from two different checks → Likely manipulated; intact camera metadata with nothing above a weak note → No signs of manipulation (and the reasons say AI editing is not ruled out); anything else → Inconclusive. There is no default "likely real".
- Checks other than the AI detector have no measured error rate, and the UI says "Not measured yet" rather than showing a number. PRNU and lighting show the small tests they were checked on.
- An image edited by an AI app is only called AI from the file alone when the app's label survives in the metadata. Once a file is screenshotted or re-shared, the labels are gone and the honest answer from the browser checks is Inconclusive; the AI detector covers that case.
- Cases are saved in the browser's IndexedDB (falling back to localStorage). Clearing site data removes them. The example cases ship pre-analysed in `public/seeds/cases.json` when that file is present (made with `scripts/build_seeds.mjs`); otherwise they are analysed for real on the first visit and cached.

## 8. Accessibility

- Every control works by keyboard, with a visible focus ring.
- Segmented controls use radio roles; arrow keys move between options.
- Colour is never the only signal: badges always carry a word.
- Text on glass keeps at least 4.5:1 contrast.
