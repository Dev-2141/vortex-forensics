# Vortex backend

Python service that examines one image and answers four questions, with the evidence for each:

1. **Was it made or edited with AI?** A calibrated three-way verdict (AI or edited / no AI traces /
   inconclusive), or "labelled as AI" when the file says so itself.
2. **Which pixels?** A region map: red = AI-made or edited, green = consistent with the camera original,
   yellow = uncertain.
3. **What does the file say about itself?** (JPEG, PNG, WEBP and HEIC/HEIF; HEIC is read with pillow-heif,
   and gets no AI verdict until Vortex has been measured on HEIC photos) Camera or phone make and model, every EXIF tag, XMP, IPTC,
   C2PA Content Credentials, PNG text, ICC profile, thumbnail, JPEG quantization tables and quality,
   encoder, compression history, pixel statistics.
4. **Is anything hidden in it?** Appended data, embedded archives or executables, script and parser
   payloads, malformed structures, decompression bombs and steganography indicators. Nothing found is
   ever run or unpacked.

How the methods were chosen: [docs/research.md](../docs/research.md). Measured error rates:
[docs/evaluation.md](../docs/evaluation.md). HTTP contract for the UI: [docs/api.md](../docs/api.md).

## Run it

```
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python scripts/fetch_models.py          # published detector code and weights from GitHub, SHA-256 checked
uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

`pytest` runs the tests (no model weights needed). The analysis runs on a CPU; a GPU is not required.

**NVIDIA GPU.** Install the CUDA build of PyTorch before `requirements.txt`
(`pip install torch torchvision --index-url https://download.pytorch.org/whl/cu132`). The neural detectors then run on
the GPU, and the server falls back to the CPU by itself if the GPU is missing, the driver is too old, or the
card runs out of memory mid-analysis. The startup log and `GET /api/v1/health` (`compute`) say which one is
in use; `python scripts/check_gpu.py --compare` times both. Set `VORTEX_DEVICE=cpu` to force the CPU.
Models run in full float32 on both, as when the error rates were measured. Windows steps:
[docs/run-on-windows.md](../docs/run-on-windows.md).

## Layout

| Path | What it is |
|---|---|
| `vortex/app.py` | FastAPI endpoints |
| `vortex/pipeline.py` | Runs every check, fuses them, writes the report, maps and custody log |
| `vortex/checks/` | Metadata and provenance, visible AI labels, properties, compression, pixel checks, AI models |
| `vortex/device.py` | Picks the NVIDIA GPU or the CPU for the neural detectors, with automatic CPU fallback |
| `vortex/detectors/` | Loaders for NPR, SAFE, FreqNet, PSCC-Net, ManTra-Net (authors' code and weights) and Vortex TraceNet |
| `vortex/weights/tracenet.pt` | Vortex TraceNet v1 weights (used by the fusion), trained by `scripts/train_tracenet.py --version 1` |
| `vortex/weights/tracenet_v3.pt`, `vortex/detector_v4.json` | TraceNet v3 and detector v4, which decide the verdict (same files as the app's); `tracenet_v2.pt` and `detector_v3.json` are kept for before-and-after checks |
| `vortex/threats/` | Hidden-threat scan and steganography indicators |
| `vortex/fusion.py`, `fusion_weights.json` | Fitted image-level and pixel-level fusion, per-check thresholds |
| `vortex/error_rates.json` | Error rates measured on the held-out test split, served with every report |
| `vortex/custody.py` | Hash-chained chain-of-custody log |
| `scripts/build_eval_set.py` | Builds the labelled set (needs IOPaint in its own Python 3.11 environment) |
| `scripts/train_tracenet.py` | Trains TraceNet on the train split |
| `scripts/evaluate.py` | `extract` runs the pipeline on the labelled set; `fit` fits fusion on the calibration split and measures on the test split |
| `scripts/build_eval_v3.py`, `native_eval.py`, `export_onnx.py` | Eval v3: builds the sets, scores whole photos (`extract --onnx`), fits detector v3 (`fit --by-group`) and detector v4 (`cv --model trees --write`), exports the app's ONNX model |
| `scripts/eval_whole.py`, `eval_copymove.py` | Measures whole AI-redrawn pictures and copy-move v2 |

## Reproduce the numbers

```
python3.11 -m venv ../venv-gen && ../venv-gen/bin/pip install iopaint
git clone --depth 1 https://github.com/drewnoakes/metadata-extractor-images ../mei
../venv-gen/bin/python scripts/build_eval_set.py --photos ../mei/jpg --out ../evaldata --n 100 --generators lama,mat,migan
../venv-gen/bin/python scripts/build_eval_set.py --photos ../mei/jpg --out ../evaldata --n 100 --generators ldm,ldm_vae
python scripts/train_tracenet.py --data ../evaldata --epochs 20
python scripts/evaluate.py extract --data ../evaldata --cache ../evalcache
python scripts/evaluate.py fit --data ../evaldata --cache ../evalcache --write
```

Detector v3 (eval v3):

```
git clone --depth 1 https://github.com/drewnoakes/digicam_corpus ../digicam
git clone --depth 1 https://github.com/madebyollin/taesd ../taesd
../venv-gen/bin/python scripts/build_eval_v3.py train --mei ../mei/jpg --digicam ../digicam --out ../v3train --per-photo 3
../venv-gen/bin/python scripts/build_eval_v3.py eval  --mei ../mei/jpg --digicam ../digicam --out ../v3eval --n 180 --ldm-cap 5
../venv-gen/bin/python scripts/build_eval_v3.py full  --mei ../mei/jpg --digicam ../digicam --taesd ../taesd --out ../v3full --n 250
python scripts/train_tracenet.py --data ../v3train --epochs 8 --version 2 --out vortex/weights/tracenet_v2.pt
python scripts/export_onnx.py --weights vortex/weights/tracenet_v2.pt --out ../frontend/src/assets/tracenet.onnx
python scripts/native_eval.py extract --data ../v3eval --onnx ../frontend/src/assets/tracenet.onnx --cache features_v3.jsonl
python scripts/native_eval.py fit --data ../v3eval --cache features_v3.jsonl --by-group --write --out detector_v3.json
cp vortex/detector_v3.json ../frontend/src/lib/
```

Detector v4 (eval v4) adds crops and edits to the same sets, fine-tunes TraceNet v3 from v2 and fits
gradient-boosted trees by camera-grouped cross-validation. The exact commands are under "Reproduce" in
[docs/evaluation.md](../docs/evaluation.md).

IOPaint needs torch older than 2.6 (it loads TorchScript models): `../venv-gen/bin/pip install "torch==2.5.1" "torchvision==0.20.1"`.

The split is by source photo: 40% trains TraceNet, 30% fits the fusion and every threshold, 30% is
only used to measure. No photo appears in more than one part.

## Licences of the models

| Model | Licence |
|---|---|
| SAFE | Apache-2.0 |
| PSCC-Net | MIT |
| NPR, FreqNet, ManTra-Net port | No licence file upstream; research use |
| RapidOCR PP-OCRv3 models | Apache-2.0 |
| Vortex TraceNet | Trained by this project; same licence as Vortex |
