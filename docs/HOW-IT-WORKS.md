# How it works

Flowcharts for the parts of Vortex that decide what an analyst sees. Each one matches the code
it names.

[Back to the README](../README.md)

## From photo to report

```mermaid
flowchart TD
    A[Photo dropped in] --> B[SHA-256 and MD5<br/>original locked read-only]
    B --> C[Custody: evidence received, hashed, locked]
    C --> D[Browser checks<br/>labels, metadata, structure, thumbnail, six pixel checks]
    C --> E{Backend reachable?}
    E -- yes --> F[POST /api/v1/analyze<br/>detectors, TraceNet, fusion, region map, threat scan]
    E -- no --> G[AI detector, region map and threat scan<br/>shown as Not run, never counted]
    F --> H{Backend SHA-256 equals intake hash?}
    H -- yes --> I[Verdict rule]
    H -- no --> X[Backend result rejected]
    D --> I
    G --> I
    I --> J[Case: verdict, reasons, every check, maps]
    J --> K[Sign report: ECDSA P-256 over the report data]
    K --> L[Verify signature, print to PDF<br/>each step logged in custody]
```

Code: `frontend/src/lib/pipeline.ts`, `frontend/src/lib/backend.ts`.

## The verdict rule in the app

Checked in order; the first match wins. A check that did not run never counts.

```mermaid
flowchart TD
    S[All checks that ran] --> A{A strong AI flag, such as an AI label<br/>in the file, or the backend AI detector<br/>flags AI?}
    A -- yes --> AI[AI-generated or AI-edited]
    A -- no --> A2{A moderate AI flag plus<br/>another moderate flag?}
    A2 -- yes --> AI
    A2 -- no --> M{A strong manipulation flag,<br/>or moderate flags from<br/>two different checks?}
    M -- yes --> LM[Likely manipulated]
    M -- no --> C{Camera metadata intact, no moderate flag,<br/>and the AI detector ran and passed?}
    C -- yes --> N[No signs of manipulation]
    C -- no --> I[Inconclusive]
```

A hidden-threat finding is a security warning, not a sign of editing, so it is added on top of
whichever verdict the image gets.

Code: `frontend/src/lib/checks.ts`. There is no default "likely real".

## The backend's three-way verdict

```mermaid
flowchart TD
    P[Image] --> L{Visible AI watermark or<br/>AI label in the metadata?}
    L -- yes --> D[Labelled as AI]
    L -- no --> F[Fused probability from<br/>TraceNet and the calibrated checks]
    F --> T1{Above the AI line?<br/>set so about 5% of genuine<br/>calibration photos cross it}
    T1 -- yes --> AI[AI or edited<br/>region map painted red]
    T1 -- no --> T2{Below the clear line?<br/>set so about 10% of edited<br/>calibration images fall under it}
    T2 -- yes --> OK[No AI traces<br/>nothing painted]
    T2 -- no --> IN[Inconclusive<br/>possible areas in yellow]
```

Code: `backend/vortex/fusion.py`, `backend/vortex/fusion_weights.json`. Details in
[research.md](research.md).

## The custody chain

```mermaid
flowchart LR
    G[Genesis] --> E1[#1 Evidence received<br/>hash h1]
    E1 --> E2[#2 Hashed on intake<br/>prev h1, hash h2]
    E2 --> E3[#3 Original locked<br/>prev h2, hash h3]
    E3 --> E4[... every later action]
```

Each entry's hash is SHA-256 over its number, time, actor, action, detail and the previous hash.
**Verify chain** recomputes every hash and checks every link, so changing any old entry breaks
the chain from that point. Code: `frontend/src/lib/custody.ts`, `backend/vortex/custody.py`.

## How the error rates were measured

```mermaid
flowchart TD
    P[Camera photos] --> E[Random regions inpainted by<br/>LaMa, MAT, MI-GAN, latent diffusion]
    E --> S[Each saved at JPEG q92<br/>and WhatsApp-style 75% size, q75]
    S --> SP{Split by source photo}
    SP -- 40% --> TR[Train TraceNet]
    SP -- 30% --> CA[Fit fusion and every threshold]
    SP -- 30% --> TE[Measure only]
    TE --> R[docs/evaluation.md<br/>backend/vortex/error_rates.json]
```

Code: `backend/scripts/build_eval_set.py`, `train_tracenet.py`, `evaluate.py`. Results:
[evaluation.md](evaluation.md).

Since 18 December 2026 the verdict comes from detector v4 (detector v3 from 17 December):

```mermaid
flowchart TD
    P[Whole camera photos from two public collections] --> E[Two objects removed at native resolution by<br/>LaMa, MAT, MI-GAN, FCF, latent diffusion or unseen ZITS,<br/>half pasted back with a soft edge]
    E --> S[Camera original, q92 re-save with EXIF,<br/>WhatsApp-style copy]
    S --> SP{Split by source photo}
    SP -- 40% --> TR[Train TraceNet v3<br/>with shrink-and-recompress augmentation]
    SP -- 60% --> CV[5-fold cross-validation grouped by camera:<br/>trees for camera files and for shared copies,<br/>thresholds on inner out-of-fold scores]
    CV --> R[Error rates in docs/evaluation.md]
    CV --> F[Final trees fitted on all 60%:<br/>backend/vortex/detector_v4.json]
```

Code: `backend/scripts/build_eval_v3.py`, `train_tracenet.py`, `native_eval.py`.
