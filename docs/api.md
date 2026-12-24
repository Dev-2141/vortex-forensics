# Vortex backend API (v1)

Base URL in development: `http://127.0.0.1:8000`. Start it with:

```
cd backend
pip install -r requirements.txt
python scripts/fetch_models.py      # downloads the published model code and weights, checks SHA-256
uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

CORS allows `http://localhost:5173` and `http://127.0.0.1:5173` (the Vite dev server) and ports 4173 (`vite preview`) by default; set
`VORTEX_CORS_ORIGINS` (comma separated) to change it. Interactive docs: `/docs`.

All responses are JSON unless noted. Errors use FastAPI's `{"detail": "..."}` with status 400 (empty file),
404 (unknown id or map), 413 (file over the size limit, 60 MB by default).

## POST /api/v1/analyze

Multipart form upload, field name `file`. Optional query `deep=false` skips the neural models (seconds
instead of tens of seconds, no AI region map).

Accepted images: JPEG, PNG, WEBP, TIFF, BMP, GIF and HEIC/HEIF (through pillow-heif). For HEIC/HEIF the
AI checks were never measured, so the verdict is `inconclusive` with `"not_measured": "heif"` and
`probability_ai_or_edited: null` (the uncalibrated value is in `probability_not_measured`), and `regions`
carries `"not_measured": "heif"` with no area marked. A label written into the file (for example an AI tool
in its metadata) still gives `ai_declared`. If the server has no decoder for a known format (AVIF, or HEIC
without pillow-heif), the threat scan adds an `info` note `unsupported_format` instead of a threat; a file
that looks like a known format but fails to decode gets a `medium` `undecodable` finding, and anything else
that fails to decode a `high` one.

```js
const form = new FormData();
form.append("file", file);                         // a File from <input type="file">
const res = await fetch(`${API}/api/v1/analyze`, { method: "POST", body: form });
const report = await res.json();
```

One analysis takes about 15 to 40 seconds on a laptop CPU. Requests are queued one at a time by default
(`VORTEX_CONCURRENCY`). Show a progress state; there is no streaming.

### Report

```jsonc
{
  "id": "3f9c0a1b2c3d4e5f",            // 16 hex chars; use it in the other endpoints
  "version": "0.2.0",
  "file": { "name": "photo.jpg", "claimed_type": "image/jpeg", "bytes": 587878,
            "sha256": "...", "sha1": "...", "md5": "..." },
  "decodable": true,                    // false: only the threat scan ran; verdict.label = "not_an_image"
  "image": { "width": 1206, "height": 2144, "format": "JPEG", "mode": "RGB", "frames": 1,
             "exif_orientation": 1, "analysis_scale": 0.9552 },

  "verdict": {
    "label": "ai_or_edited",            // ai_declared | ai_or_edited | no_ai_traces | inconclusive | not_an_image
    "headline": "Signs of AI generation or AI editing were found.",
    "confidence": 0.91,                 // null when inconclusive
    "probability_ai_or_edited": 0.91,   // detector v4 probability (the fusion's when detector v4 is not installed)
    "thresholds": { "no_ai_below": 0.57, "ai_above": 0.78 },  // of the group that judged the file
    "decided_by": "detector_v4",        // "detector_v4" (same model as the app) or "fusion"; "detector_v3" before 18 Dec 2026
    "fusion_probability": 0.74,         // the older fusion's probability, for reference (with detector_v4 only)
    "reasons": ["..."],                 // summaries of the checks that flagged
    "flagged_checks": ["tracenet", "noise"],
    "caveats": ["Heavy compression (about quality 72) hides many pixel traces; ..."],
    "measured": { ... }                 // the measured error rates of this verdict, see below
  },
  // The "ai_detector" check (detector v4) reports details.group: "camera" when the file has a camera
  // make in its EXIF, "shared" when it has none; each group has its own fitted model, thresholds and
  // measured rates (details.measured_for_group). A file whose compression lies outside the calibrated
  // range gets status "inconclusive" with details.outside_calibrated_range = true.

  "regions": {                          // null when no map could be made
    "ai_or_edited_fraction": 0.083,     // share of pixels painted red
    "original_fraction": 0.71,          // green
    "uncertain_fraction": 0.207,        // yellow
    "regions": [ { "bbox": [x, y, w, h], "area_fraction": 0.05, "mean_probability": 0.81,
                   "status": "ai_or_edited" } ],  // original pixel coords; status "possible" when the verdict is mixed
    "thresholds": { "original_below": 0.31, "ai_above": 0.58 },
    "source": "fusion",
    "suppressed_because_image_looks_original": false,   // verdict "no_ai_traces": nothing painted, regions []
    "red_held_back_because_verdict_is_mixed": false,    // verdict "inconclusive": areas painted yellow, listed as "possible"
    "legend": { "red": "AI-made or edited", "green": "consistent with the original camera capture",
                "yellow": "uncertain" }
  },

  "device": "Google Pixel 8 Pro",       // from EXIF/XMP when present, else null

  "checks": [ /* Check objects, in display order, see below */ ],
  "maps": ["regions", "tracenet", "noise", "ela", ...],     // names of the PNG maps that exist
  "map_urls": { "regions": "http://.../api/v1/analyses/<id>/maps/regions.png", ... },

  "threats": { /* Threat report, see below */ },
  "evaluation": { /* summary of the measured test (dataset, verdict rates, localization, runtime) */ },
  "runtime_ms": 23411,
  "compute": { "device": "cuda:0", "name": "NVIDIA GeForce RTX 4060 Laptop GPU" },  // or "cpu"; null if deep models are off
  "custody": { "valid": true, "entries": 2, "head": "..." }
}
```

How to present the verdict:

| label | Show as | Notes |
|---|---|---|
| `ai_declared` | "Labelled as AI" | The file itself says AI made or edited it (C2PA, IPTC DigitalSourceType, generator software tag, PNG prompt, or a visible label such as "Meta AI" read by OCR). `reasons` lists them. |
| `ai_or_edited` | "AI generation or editing detected" | Fused probability above the calibrated `ai_above` threshold. |
| `no_ai_traces` | "No AI traces found" | Never word this as "real" or "authentic": absence of traces is not proof. |
| `inconclusive` | "Needs a closer look" | The probability sits between the two thresholds. Show the region map and flagged checks. |

### Check object

```jsonc
{
  "id": "noise",
  "name": "Sensor noise consistency",
  "category": "pixel",                  // provenance | info | compression | pixel | ai_model
  "status": "flag",                     // flag | pass | inconclusive | not_applicable | error
  "score": 0.73,                        // 0..1, higher = more suspicious; null for info checks
  "summary": "One sentence for the card.",
  "details": { ... },                   // check-specific, safe to render as a key/value table
  "maps": ["noise", "residual"],        // map names this check produced
  "runtime_ms": 102,
  "measured": {                         // this check's own error rates on the test set, or null
    "n": 240, "auc": 0.78,
    "flag_rate_on_real": 0.05,          // false-positive rate of its flag
    "flag_rate_on_ai": 0.41,            // detection rate of its flag
    "pass_rate_on_ai": 0.02,            // false-negative rate of its pass
    "inconclusive_share": 0.53,
    "status_rule": "calibrated"         // calibrated | calibrated (weak, never counted as a flag) | rule-based
  }
}
```

For learned and statistical checks, `details.calibration` holds the fitted levels:
`{ "native_status", "flag_above", "pass_below", "calibration_auc", "note"? }`. A check whose
`status_rule` is weak can show its evidence but is never counted as a flag; its `note` says why.

Check ids, in order:

| id | category | What the UI should show |
|---|---|---|
| `metadata` | provenance | `details.device` (phone or camera), `details.exif` (key fields: make, model, lens, exposure, ISO, dates, software, serials), `details.exif_all` (every tag), `details.gps`, `details.xmp`, `details.iptc`, `details.c2pa`, `details.text_chunks` (PNG text, e.g. generation prompts), `details.icc_profile`, `details.thumbnail`, `details.ai_indicators`, `details.edit_indicators`, `details.notes`; map `thumbnail_diff` |
| `watermark` | provenance | `details.text_found`, `details.ai_labels`; map `watermark` |
| `properties` | info | Pixel-level table: dimensions, megapixels, bits per pixel, channel stats, histogram, entropy, clipping, dynamic range, saturation, sharpness, colour count |
| `compression` | compression | `details.quantization` (luma and chroma tables, estimated quality), `details.encoding`, `details.scans`, `details.huffman_tables`, `details.app_segments`, `details.comments`, `details.structure_problems`, `details.double_jpeg`; maps `double_jpeg`, `jpeg_ghost` |
| `ela` | pixel | map `ela` |
| `noise` | pixel | maps `noise`, `residual` |
| `cfa` | pixel | map `cfa` |
| `frequency` | pixel | maps `plot_spectrum` (a grey picture of the spectrum, not an overlay) and `spectral_tiles` |
| `copymove` | pixel | map `copymove`, `details.clusters` |
| `npr`, `safe` | ai_model | maps `npr_tiles`, `safe_tiles`; details mean, p90, max, licence, paper |
| `pscc` | ai_model | map `pscc` |
| `tracenet` | ai_model | map `tracenet`: Vortex's own trained pixel-trace localizer |
| `freqnet`, `mantranet` | ai_model | only when the server enables them |

### Maps

`GET /api/v1/analyses/{id}/maps/{name}.png`

- `regions.png`: the answer to "which parts are AI". RGBA overlay at up to 1024 px on the long side,
  same aspect ratio as the image: red with a white outline = AI-made or edited, faint green = consistent
  with the camera original, yellow = uncertain. Draw it over the image with CSS
  `position:absolute; inset:0; width:100%; height:100%`.
- `regions_prob.png`: the underlying probability as a heat overlay.
- Every other map is an RGBA heat overlay (transparent = 0, bright inferno colours = 1), except
  `plot_spectrum.png`, which is a standalone grey image.

### Threat report

```jsonc
{
  "overall": "clean",                  // clean | low | medium | high | critical
  "highest_severity": "info",
  "counts": { "info": 0, "low": 0, "medium": 0, "high": 0, "critical": 0 },
  "file_type": "JPEG",
  "stats": { "size_bytes": 207694, "entropy_bits_per_byte": 7.96, "segments": 11, "scans": 1,
             "app_segments": ["APP0:JFIF"], "pixels_per_byte": 5.0 },
  "findings": [
    { "id": "appended_zip", "severity": "high", "title": "ZIP archive appended after the image",
      "detail": "...", "offset": 204811, "length": 2883 }
  ],
  "steganography": { "method": "...", "indicators": [], "caveat": "...", ... },
  "note": "Nothing found in the file was executed or unpacked."
}
```

## GET /api/v1/analyses/{id}

The saved report (same shape as above, without `map_urls`).

## GET /api/v1/analyses/{id}/custody

```jsonc
{ "entries": [ { "seq": 0, "time": "2026-12-15T15:20:01Z", "action": "received", "sha256": "...",
                 "prev": "000...", "hash": "..." }, ... ],
  "verification": { "valid": true, "entries": 2, "head": "..." } }
```

Each entry's `hash` covers its content and the previous entry's hash, so any edit breaks `valid`.

## GET /api/v1/checks

Lists every check with id, name, category, description and its measured error rates, plus
`verdict_measured` and `breakdown` (rates per generator and saving condition). Use it for the
"All" menu and an "accuracy" panel.

## GET /api/v1/health

`{ "status": "ok", "version", "deep_models": {"npr": true, ...}, "deep_enabled", "fusion_fitted",
"compute", "evaluation", "max_upload_bytes" }`. If `fusion_fitted` is false the verdict is always
`inconclusive` and the region map comes from TraceNet alone.

`compute` says where the neural detectors run (`null` when they are disabled):

```json
{ "requested": "auto", "device": "cuda:0", "type": "cuda", "name": "NVIDIA GeForce RTX 4060 Laptop GPU",
  "memory_mb": 8188, "compute_capability": "8.9", "torch": "2.16.0+cu132", "torch_cuda": "13.2",
  "fallback_reason": null }
```

On the CPU, `type` is `"cpu"` and `fallback_reason` says why the GPU was not used (CPU-only PyTorch, no
GPU found, failed GPU test, or a GPU error during an earlier analysis, in which case `gpu_name` keeps the
card's name). Each report also carries `compute: {"device", "name"}` for the analysis it describes.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `VORTEX_CASES_DIR` | `backend/cases` | Where reports, maps and custody logs are kept |
| `VORTEX_CORS_ORIGINS` | Vite dev URLs | Allowed browser origins |
| `VORTEX_CONCURRENCY` | 1 | Analyses run at the same time |
| `VORTEX_TORCH_THREADS` | CPU count | PyTorch threads per analysis |
| `VORTEX_DEVICE` | `auto` | `auto` (NVIDIA GPU if usable, else CPU), `cuda`, `cuda:N` or `cpu` |
| `VORTEX_DISABLE_DEEP` | unset | `1` turns all neural models off |
| `VORTEX_EXTRA_MODELS` | unset | `freqnet,mantranet` adds the slow optional models |
| `VORTEX_MAX_TILES` | 36 | Tiles per image for NPR and SAFE |
