# Run Vortex on Windows

Steps for Windows 10 or 11 in PowerShell. You need two PowerShell windows: one for the backend, one for the app.

## 1. Install the tools (once)

```powershell
winget install --id Git.Git -e
winget install --id Python.Python.3.12 -e
winget install --id OpenJS.NodeJS.LTS -e
```

Close PowerShell and open a new window so the new commands are found. The backend supports Python 3.11 to 3.13. The app needs Node 20.19 or newer, which the LTS package gives.

## 2. Get the code

```powershell
cd $HOME
git clone https://github.com/Dev-2141/vortex-forensics.git vortex
cd vortex
```

## 3. Set up the backend (once)

### 3a. Check the NVIDIA driver (skip on a PC without an NVIDIA card)

```powershell
nvidia-smi
```

The top right of the table shows `CUDA Version`. That is the newest CUDA your driver supports, not something you need to install. You do not need the CUDA Toolkit: PyTorch brings its own CUDA files.

- `CUDA Version` is **13.2 or higher**: use the GPU line in 3b.
- It is lower: update the driver (NVIDIA app, or Lenovo Vantage on a Legion), restart, and run `nvidia-smi` again.
- Current PyTorch supports RTX 20, 30, 40 and 50 series and GTX 16 series cards. For a GTX 10-series or older card, use the older build in 3b instead.
- `nvidia-smi` is not found: the NVIDIA driver is not installed. Install it, or use the CPU line in 3b.

### 3b. Install

```powershell
cd $HOME\vortex\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install --upgrade pip
```

Then **one** of these lines. PyTorch and torchvision must come before `requirements.txt`, or pip installs the CPU-only build:

```powershell
# NVIDIA GPU (a download of a few gigabytes)
.\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu132

# Only for a GTX 10-series or older card: the last PyTorch that supports it
.\.venv\Scripts\python -m pip install torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu126

# No NVIDIA GPU (much smaller)
.\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

Then the rest:

```powershell
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python scripts\fetch_models.py
```

The commands call the virtual environment's Python directly, so you never need `Activate.ps1` or a change to PowerShell's execution policy.

`fetch_models.py` clones the five published detectors (NPR, FreqNet, SAFE, PSCC-Net, ManTra-Net) from their authors' GitHub repositories into `backend\third_party` and checks every weight file against a pinned SHA-256. It should end with `All models ready`. Vortex TraceNet's weights are already in the repository.

Already set up the backend earlier with the CPU build? Keep your `.venv` and swap PyTorch for the GPU build:

```powershell
cd $HOME\vortex\backend
.\.venv\Scripts\python -m pip install --force-reinstall torch torchvision --index-url https://download.pytorch.org/whl/cu132
.\.venv\Scripts\python -m pip install -r requirements.txt
```

### 3c. Check that PyTorch sees the GPU

```powershell
.\.venv\Scripts\python scripts\check_gpu.py --compare
```

On the GPU it prints a line like `Using  cuda:0  NVIDIA GeForce RTX ...`, then how long Vortex TraceNet takes per photo on the GPU and on the CPU. If it says `Using  cpu`, the line `Why the CPU` says what to fix (see "If something goes wrong" below). Keep the laptop plugged in when you time it: on battery the GPU runs slower.

The backend picks the GPU by itself and falls back to the CPU when the GPU can't be used, so the same install also works on a PC without one. Every model runs in full 32-bit precision on both, the precision the error rates in `docs/evaluation.md` were measured at.

## 4. Start the backend

```powershell
cd $HOME\vortex\backend
.\.venv\Scripts\python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

Leave this window open. Cases are saved in `backend\cases`.

Among the first lines it prints is one that says where the AI detectors run, for example:

```
INFO:     Vortex: neural detectors run on cuda:0 (NVIDIA GeForce RTX 4060 Laptop GPU, 8188 MB, CUDA 13.2, PyTorch 2.16.0+cu132)
```

or `Vortex: neural detectors run on the CPU (...reason...)`.

## 5. Start the app

In a second PowerShell window:

```powershell
cd $HOME\vortex\frontend
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Edge.

The app looks for the backend at `http://127.0.0.1:8000`. You can change the address with the pencil next to it on the New case screen. The backend accepts requests from the app's ports 5173 and 4173; for any other origin, set `VORTEX_CORS_ORIGINS` before starting it.

## 6. Check that it works

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
```

You should see `status : ok`, `version : 0.2.0`, every model in `deep_models` set to `True` and `fusion_fitted : True`. `compute` shows `type=cuda` and your card's name when the GPU is in use, or `type=cpu` with a `fallback_reason`.

To see the `compute` part in full:

```powershell
(Invoke-RestMethod http://127.0.0.1:8000/api/v1/health).compute
```

In the app, open New case and press **Add a backend cross-check** (it is off until you turn it on). The line should read `Backend cross-check on · version 0.2.0`. Drop in a photo. The browser checks finish in seconds, and the backend's AI detector, region map and threat scan take about 15 to 40 seconds on a CPU and far less on the GPU (on an RTX 5070 Ti Laptop GPU, TraceNet took 0.03 s per photo against 0.41 s on the CPU). `check_gpu.py --compare` above shows it for yours. The first photo after starting the backend takes longer while the models load.

## Next time

Two windows, one command each:

```powershell
cd $HOME\vortex\backend
.\.venv\Scripts\python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

```powershell
cd $HOME\vortex\frontend
npm run dev
```

## If something goes wrong

- `py` is not found: reopen PowerShell after installing Python, or use the full path that `winget` printed.
- `fetch_models.py` prints `MISSING` or `HASH MISMATCH`: run it again; if it repeats, keep the output and do not use that model.
- The app says `Backend cross-check: not reachable`: check that the backend window is still running and that `Invoke-RestMethod` above works.
- `check_gpu.py` or the startup line says `PyTorch was installed without CUDA`: the CPU build got installed (usually because `requirements.txt` went first). Replace it with the GPU build:
  `.\.venv\Scripts\python -m pip install --force-reinstall torch torchvision --index-url https://download.pytorch.org/whl/cu132`
- It says `found no usable NVIDIA GPU`: update the NVIDIA driver and check that `nvidia-smi` lists the card.
- It says `GPU test failed` with `no kernel image is available`: this PyTorch build does not support your card. For a GTX 10-series or older card, reinstall with `--force-reinstall torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu126`.
- The backend window shows `switched to the CPU after a GPU error` (for example `out of memory`): the photo still finished, on the CPU, and the backend stays on the CPU until you restart it. Close games or other programs using the GPU, then restart the backend.
- The SAFE detector shows `check failed: ModuleNotFoundError: No module named 'torchvision'`: torchvision is missing. Run the install line from 3b for your setup (GPU or CPU); it installs both.
- To force the CPU even with a GPU: `$env:VORTEX_DEVICE = "cpu"` before starting the backend.
- To run without the deep models (faster, but the measured error rates were taken with the models on, so they no longer apply): `$env:VORTEX_DISABLE_DEEP = "1"` before starting the backend.
