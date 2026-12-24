"""Vortex HTTP API.

  uvicorn vortex.app:app --host 127.0.0.1 --port 8000

See docs/api.md for the full contract."""
from __future__ import annotations

import asyncio
import json
import os
import re
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from . import config, detectors, device, pipeline
from .custody import CustodyLog

@asynccontextmanager
async def _lifespan(_app):
    # Choose the GPU or CPU at startup, so the log says which one is used before the first photo arrives.
    if not config.DISABLE_DEEP:
        device.select()
    yield


app = FastAPI(lifespan=_lifespan, title="Vortex image forensics API", version=config.VERSION,
              description="AI-generation and AI-edit detection, pixel-level region maps, forensic evidence and "
                          "hidden-threat scanning for images.")
origins = [o.strip() for o in os.environ.get("VORTEX_CORS_ORIGINS",
                                             "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"], allow_headers=["*"])
_slots = asyncio.Semaphore(int(os.environ.get("VORTEX_CONCURRENCY", "1")))
ID_RE = re.compile(r"^[0-9a-f]{16}$")
NAME_RE = re.compile(r"^[a-z0-9_]{1,40}$")

CHECK_INFO = {
    "metadata": ("provenance", "EXIF camera make and model, lens, capture settings, dates, GPS, XMP, IPTC, PNG text, "
                 "C2PA Content Credentials, AI labels (IPTC DigitalSourceType), editing software, EXIF thumbnail "
                 "versus image."),
    "watermark": ("provenance", "Reads text in the corners and bottom edge for visible AI labels such as 'Meta AI'."),
    "properties": ("info", "Dimensions, storage cost, channel statistics, histogram, entropy, clipping, sharpness."),
    "compression": ("compression", "JPEG structure, quantization tables and quality, encoder type, aligned double "
                    "JPEG localization (Lin et al. 2009) and JPEG ghosts (Farid 2009)."),
    "ela": ("pixel", "Error level analysis normalised by local texture."),
    "noise": ("pixel", "Blockwise sensor noise level (wavelet MAD) and SRM high-pass residual energy."),
    "cfa": ("pixel", "Bayer demosaicing traces; synthesized pixels lose the periodic lattice pattern."),
    "frequency": ("pixel", "Periodic peaks in the noise spectrum left by generator upsampling layers."),
    "copymove": ("pixel", "SIFT self-matching with g2NN and RANSAC (Amerini et al. 2011)."),
    "npr": ("ai_model", "NPR, CVPR 2024: detector of AI-generated images, run tile by tile."),
    "safe": ("ai_model", "SAFE, KDD 2025: detector of AI-generated images, run tile by tile."),
    "pscc": ("ai_model", "PSCC-Net, TCSVT 2022: manipulation detection and localization."),
    "tracenet": ("ai_model", "Vortex TraceNet: SRM-residual CNN trained on Vortex's own inpainting training split; "
                 "marks AI-inpainted pixels."),
    "freqnet": ("ai_model", "FreqNet, AAAI 2024 (optional, VORTEX_EXTRA_MODELS=freqnet)."),
    "mantranet": ("ai_model", "ManTra-Net, CVPR 2019 (optional, VORTEX_EXTRA_MODELS=mantranet)."),
}


@app.get("/api/v1/health")
def health():
    f = pipeline.fusion()
    return {"status": "ok", "version": config.VERSION, "deep_models": detectors.available(),
            "deep_enabled": not config.DISABLE_DEEP, "fusion_fitted": f.ok,
            "compute": device.info() if not config.DISABLE_DEEP else None,
            "evaluation": pipeline.error_rates().get("summary"), "max_upload_bytes": config.MAX_UPLOAD_BYTES}


@app.get("/api/v1/checks")
def checks():
    rates = pipeline.error_rates().get("checks", {})
    return {"checks": [{"id": cid, "name": name, "category": cat, "description": CHECK_INFO.get(cid, ("", ""))[1],
                        "measured": rates.get(cid)} for _, cid, name, cat in pipeline.CHECKS],
            "verdict_measured": pipeline.error_rates().get("verdict"),
            "breakdown": pipeline.error_rates().get("breakdown")}


@app.post("/api/v1/analyze")
async def analyze(request: Request, file: UploadFile = File(...), deep: bool = Query(True)):
    data = bytearray()
    while True:
        chunk = await file.read(1 << 20)
        if not chunk:
            break
        data.extend(chunk)
        if len(data) > config.MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"File larger than {config.MAX_UPLOAD_BYTES} bytes")
    if not data:
        raise HTTPException(400, "Empty file")
    async with _slots:
        result = await run_in_threadpool(pipeline.analyze, bytes(data), file.filename, file.content_type,
                                         deep and not config.DISABLE_DEEP)
    rep = result.report
    base = str(request.base_url).rstrip("/")
    rep["map_urls"] = {m: f"{base}/api/v1/analyses/{rep['id']}/maps/{m}.png" for m in rep.get("maps", [])}
    return JSONResponse(rep)


def _case(aid: str):
    if not ID_RE.match(aid):
        raise HTTPException(404, "Unknown analysis")
    d = config.CASES_DIR / aid
    if not d.is_dir():
        raise HTTPException(404, "Unknown analysis")
    return d


@app.get("/api/v1/analyses/{aid}")
def get_analysis(aid: str):
    return JSONResponse(json.loads((_case(aid) / "report.json").read_text()))


@app.get("/api/v1/analyses/{aid}/maps/{name}.png")
def get_map(aid: str, name: str):
    if not NAME_RE.match(name):
        raise HTTPException(404, "Unknown map")
    p = _case(aid) / "maps" / f"{name}.png"
    if not p.is_file():
        raise HTTPException(404, "Unknown map")
    return FileResponse(p, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/v1/analyses/{aid}/custody")
def get_custody(aid: str):
    log = CustodyLog(_case(aid) / "custody.jsonl")
    return {"entries": log.entries(), "verification": log.verify()}
