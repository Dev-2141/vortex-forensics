# Frontend

Web dashboard for Vortex, built from the Canva designs (Vortex.pdf). React 19, Vite, TypeScript and Framer Motion.

## Run it

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/, works from any folder (relative paths, hash routes)
npm run preview    # serve the build on http://localhost:4173
```

Everything runs in the browser; the backend is an optional cross-check. To use it, run it next to the app and switch it on under New case ("Add a backend cross-check"):

```bash
cd backend
uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

The app looks for it at `http://127.0.0.1:8000`. Change the address on the New case screen, or build with `VITE_VORTEX_API=http://host:port`. The backend allows the app's ports 5173 and 4173; set `VORTEX_CORS_ORIGINS` for any other.

### Example photos and pre-built example cases

`public/samples/` holds six real photos (camera originals and edited copies of them). Where each comes from, its licence and what was done to it are in `public/samples/CREDITS.md`; `scripts/build_samples.py` makes them. On first load the app analyses them in the browser (about two minutes) unless `public/seeds/cases.json` exists. To pre-build that file against a running preview:

```bash
npm run build && npx vite preview --port 4173 &
CHROME=/path/to/chrome node scripts/build_seeds.mjs   # set BASE=http://host:port/ for another address
```

Open the app with `?rebuild-seeds` to ignore the pre-built file and analyse the examples again.

## What runs

Nothing is simulated, and everything below runs in the browser:
- SHA-256 (Web Crypto) and MD5 (spark-md5), read in chunks with progress, and a hash-chained custody log with verify and a tamper demo.
- **AI labels and content credentials**: IPTC digital source type, AI tool names (Meta AI, Midjourney, DALL-E, Firefly, Gemini, Galaxy AI and more) with byte offsets, C2PA manifests read from JUMBF (signatures not yet validated), Stable Diffusion and ComfyUI PNG records. `src/lib/provenance.ts`, `src/lib/c2pa.ts`.
- **Formats**: JPG, PNG, WEBP and HEIC/HEIF. HEIC pictures are decoded with libheif-js (LGPL-3.0, WebAssembly, lazy-loaded chunk). `src/lib/heif.ts`.
- **Metadata**: every EXIF, GPS, XMP, IPTC and ICC field through exifr, a device card that names any missing camera field and why, and consistency checks. `src/lib/metadata.ts`.
- **File structure**: JPEG segment map, HEIF box and item list, quantisation tables with quality estimate, Huffman and sampling, appended data, hex view. `src/lib/container.ts`.
- **Pixel checks**: ELA, JPEG ghosts, noise residual, FFT spectrum, copy-move, histogram and EXIF thumbnail comparison. `src/lib/pixels.ts`. Copy-move (`src/lib/copymove.ts`) proposes offsets by block matching on a 1536 px copy and proves a clone by correlating the fine grain of the two areas; repeating objects are filtered out by testing twice and half the offset.
- **AI detector and region map** (Vortex detector v4): the TraceNet v3 model (`src/assets/tracenet.onnx`, inlined into the worker) runs with onnxruntime-web in a pool of workers over 1024 px tiles, and 14 features go into one of two sets of gradient-boosted trees (`src/lib/detector_v4.json`): one for files with a camera make in EXIF, one for shared copies without. Files compressed outside the calibrated range (PNG, TIFF) get no verdict. The region map is red (AI-made), green (original) and yellow (possible); red only when the verdict is AI. If `detector_v4.json` has no measured error rates, the detector does not run and says it is being calibrated.
- **Hidden-threat scan**: appended data, embedded files, script and URL strings, entropy across the file, LSB chi-square, RS analysis, DCT chi-square and an F5 indicator. `src/lib/threats.ts`.
- **Camera sensor fingerprint (PRNU)**, on its own tab: a db4 wavelet noise residual (4 levels, Wiener shrinkage), a fingerprint from the reference photos, and peak-to-correlation energy at zero shift. Above 60 is a match (Goljan, Fridrich & Filler 2009); below 10 is no trace. `src/lib/prnu.ts`.
- **Lighting and shadow consistency**, on its own tab: the analyst traces object outlines and each is fitted to a light direction (Johnson & Farid 2005, with attached-shadow samples dropped and the fit repeated). Directions more than 30° apart are flagged. `src/lib/lighting.ts`.
- **Graphs** tab: every chart is drawn from this photo's measured values or from the detector's results on its test photos.
- **Verdict rule** in `src/lib/checks.ts`: a check that did not run never counts, and there is no default "likely real".
- Report signing with ECDSA P-256. The key is made once per browser, which is a demo only; a lab deployment would sign with the lab's own key.

Cases are stored in IndexedDB (localStorage as a fallback).

## Design notes

- Colours come from page 2 of the design: arc edge `#5F1521`, mid `#310A11`, core `#1A0507`, red text `#952134`.
- Font: the design asks for AC Steelfish. It is a commercial font, so the build ships League Gothic (open licence) as a close stand-in. If Steelfish is installed on the machine, or its web font files are added, the CSS uses it first (`'AC Steelfish', 'Steelfish', 'League Gothic'`).
- Liquid glass: `backdrop-filter` blur and saturation, a metallic gradient rim and a specular sheen that follows the pointer. The lensing (edge refraction) is an SVG displacement filter made per element size. Only Chromium browsers apply SVG filters inside `backdrop-filter`, so Safari and Firefox get the same glass without the bend.
- Motion respects the system "reduce motion" setting.

The behaviour of every screen and element is written up in [../docs/ui-spec.md](../docs/ui-spec.md).
