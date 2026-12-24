# How to run Vortex after a fresh pull

This guide takes you from an empty laptop to Vortex running in your browser: the tools to install,
getting the code, installing the backend and app requirements, downloading the models, starting both
parts and checking that everything works. It ends with how to update after a later `git pull` and
fixes for the errors people usually hit.

The main path is **Windows 10 or 11 with an NVIDIA GPU**, in PowerShell. Steps for a PC without an
NVIDIA card, for Linux and for macOS are given next to it.

## What you end up with

Vortex has two parts that run on your own machine. Nothing is sent to a server you do not control.

| Part | Folder | What it is | Address |
|---|---|---|---|
| App | `frontend/` | React app in the browser. Hashing, metadata, pixel checks and the AI detector all run here. | http://localhost:5173 |
| Backend | `backend/` | Python (FastAPI) service with the neural detectors, the AI region map and the hidden-threat scan. Uses the NVIDIA GPU when there is one, the CPU otherwise. | http://127.0.0.1:8000 |

The app works on its own. The backend is an optional cross-check that adds more detectors. To get
everything, run both, each in its own terminal window.

Only want to try the app? Do steps 1, 2, 3 and 5, and skip the backend.

<p align="center"><img src="docs/images/run/setup-flow.svg" alt="Setup flow: install tools, clone, set up the backend and the app once, then start both and open the browser" width="100%"></p>

## Contents

1. [What you need](#1-what-you-need)
2. [Install the tools](#2-install-the-tools)
3. [Get the code](#3-get-the-code)
4. [Set up the backend](#4-set-up-the-backend)
5. [Set up and start the app](#5-set-up-and-start-the-app)
6. [Start the backend](#6-start-the-backend)
7. [Check that everything works](#7-check-that-everything-works)
8. [Every day after that](#8-every-day-after-that)
9. [After a later git pull](#9-after-a-later-git-pull)
10. [Settings you can change](#10-settings-you-can-change)
11. [If something goes wrong](#11-if-something-goes-wrong)
12. [What this guide was tested on](#12-what-this-guide-was-tested-on)

---

## 1. What you need

| Need | Version | Why |
|---|---|---|
| Git | any recent | To get the code. The model download script also uses it. |
| Python | **3.11, 3.12 or 3.13**, 64-bit (3.12 recommended) | Backend. 3.14 is not supported yet. |
| Node.js | **20.19 or newer** (or 22.12+; the current LTS is fine) | App. Vite 7 refuses older versions. |
| NVIDIA driver | one that reports `CUDA Version 13.2` or higher in `nvidia-smi` | Only for the GPU. You do **not** need the CUDA Toolkit. |
| Free disk | about 8 to 10 GB | PyTorch with CUDA is several GB; the CPU-only build is much smaller. Models about 200 MB, app packages about 300 MB. |
| Internet | for the first setup | Downloads Python and Node packages, and the five published detectors from GitHub. After that Vortex runs offline. |

A browser: Chrome or Edge gives the full look (the liquid-glass lensing only works in Chromium
browsers). Firefox and Safari work too.

## 2. Install the tools

Do this once per machine.

**Windows** (PowerShell):

```powershell
winget install --id Git.Git -e
winget install --id Python.Python.3.12 -e
winget install --id OpenJS.NodeJS.LTS -e
```

Then **close PowerShell and open a new window**, so the new commands are found. Check:

```powershell
git --version
py -3.12 --version
node --version      # must be v20.19 or newer
```

**macOS** (with [Homebrew](https://brew.sh)):

```bash
brew install git python@3.12 node
```

**Linux** (Ubuntu 24.04 or Debian, which ship Python 3.12):

```bash
sudo apt update
sudo apt install git python3 python3-venv python3-pip
```

The Node.js in many Linux distributions is too old. Install the current LTS from
[nodejs.org](https://nodejs.org) or with `nvm install --lts`, then check that `node --version` is
v20.19 or newer.

## 3. Get the code

**Windows:**

```powershell
cd $HOME
git clone https://github.com/Dev-2141/vortex-forensics.git vortex
cd vortex
```

**macOS / Linux:**

```bash
cd ~
git clone https://github.com/Dev-2141/vortex-forensics.git vortex
cd vortex
```

The rest of this guide assumes the code is in `$HOME\vortex` (Windows) or `~/vortex` (macOS, Linux).

## 4. Set up the backend

Skip this whole step if you only want the app.

### 4a. Check the NVIDIA driver (Windows and Linux with an NVIDIA card)

```powershell
nvidia-smi
```

The top right of the table shows `CUDA Version`. That is the newest CUDA your driver supports.
PyTorch brings its own CUDA files, so you do not install CUDA yourself.

- `CUDA Version` is **13.2 or higher**: use the GPU install in 4c.
- It is lower: update the driver (NVIDIA app, GeForce Experience, or Lenovo Vantage on a Legion),
  restart, and run `nvidia-smi` again.
- `nvidia-smi` is not found: no NVIDIA driver is installed. Install it, or use the CPU install.
- Current PyTorch supports RTX 20, 30, 40 and 50 series and GTX 16 series. For a GTX 10-series or
  older card, use the older-card line in 4c.

### 4b. Make a virtual environment

The backend's packages go in their own folder, `backend/.venv`, so they never clash with anything else
on the machine.

**Windows:**

```powershell
cd $HOME\vortex\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install --upgrade pip
```

Every command below calls `.\.venv\Scripts\python` directly, so you never need to activate the
environment or change PowerShell's execution policy.

**macOS / Linux:**

```bash
cd ~/vortex/backend
python3.12 -m venv .venv          # or python3 -m venv .venv if python3 is 3.11 to 3.13
.venv/bin/python -m pip install --upgrade pip
```

### 4c. Install PyTorch (this must come before requirements.txt)

Install PyTorch and torchvision **first**, from the line that fits your machine. If `requirements.txt`
goes first, pip picks a build on its own, which on Windows is the CPU-only one.

**Windows with an NVIDIA GPU** (a download of a few GB):

```powershell
.\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu132
```

**Windows with a GTX 10-series or older card** (the last PyTorch that supports it):

```powershell
.\.venv\Scripts\python -m pip install torch==2.14.1 torchvision==0.29.1 --index-url https://download.pytorch.org/whl/cu126
```

**Windows without an NVIDIA GPU** (much smaller):

```powershell
.\.venv\Scripts\python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

**Linux with an NVIDIA GPU.** On a normal 64-bit Intel or AMD PC, the standard PyTorch package already
includes CUDA 13.2:

```bash
.venv/bin/python -m pip install torch torchvision
```

**Linux without an NVIDIA GPU** (saves several GB):

```bash
.venv/bin/python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

**macOS** (Apple silicon or Intel). Vortex runs its models on the CPU on a Mac; it does not use the
Apple GPU.

```bash
.venv/bin/python -m pip install torch torchvision
```

Always install torch and torchvision together, from the same place. The SAFE detector needs
torchvision.

### 4d. Install the rest of the backend requirements

**Windows:**

```powershell
.\.venv\Scripts\python -m pip install -r requirements.txt
```

**macOS / Linux:**

```bash
.venv/bin/python -m pip install -r requirements.txt
```

pip keeps the PyTorch build you installed in 4c. This adds FastAPI, OpenCV, scikit-image, the
metadata and C2PA readers, pillow-heif for iPhone HEIC photos, the OCR model that reads visible AI
labels, and the libraries the published detectors need.

### 4e. Download the detector models

**Windows:**

```powershell
.\.venv\Scripts\python scripts\fetch_models.py
```

**macOS / Linux:**

```bash
.venv/bin/python scripts/fetch_models.py
```

This clones the five published detectors (NPR, FreqNet, SAFE, PSCC-Net and ManTra-Net) from their
authors' GitHub repositories into `backend/third_party`, pins each to a fixed commit and checks every
weight file against a fixed SHA-256 fingerprint. A changed or tampered file is refused. It must end with:

```
All models ready in ...\backend\third_party
```

<p align="center"><img src="docs/images/run/fetch-models.png" alt="fetch_models.py cloning the five detectors and checking each weight file" width="100%"></p>

<p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>).</sub></p>

Vortex's own model, TraceNet, is already in the repository (`backend/vortex/weights`), so it needs no
download. `third_party` is not committed to Git, so every new clone runs this once.

### 4f. Check that PyTorch sees the GPU

**Windows:**

```powershell
.\.venv\Scripts\python scripts\check_gpu.py --compare
```

**macOS / Linux:**

```bash
.venv/bin/python scripts/check_gpu.py --compare
```

With the GPU working it prints `Using  cuda:0  NVIDIA GeForce RTX ...` and the time TraceNet takes per
photo on the GPU and on the CPU. On the RTX 5070 Ti Laptop GPU this was 0.03 s on the GPU against
0.41 s on the CPU. If it says `Using  cpu`, the `Why the CPU` line says what to fix (see section 11).
Keep a laptop plugged in when timing: on battery the GPU runs slower.

On a machine without an NVIDIA GPU, `Using  cpu` is expected and fine. This is what that looks like:

<p align="center"><img src="docs/images/run/check-gpu-cpu.png" alt="check_gpu.py on a machine without an NVIDIA GPU, showing Using cpu and the reason" width="100%"></p>

<p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>). On a working GPU the <code>Using</code> line shows <code>cuda:0</code> and your card's name instead.</sub></p>

### 4g. Run the tests (optional)

**Windows:** `.\.venv\Scripts\python -m pytest -q`

**macOS / Linux:** `.venv/bin/python -m pytest -q`

All 41 tests should pass (they need no GPU; the picture below was taken when there were 39).

<p align="center"><img src="docs/images/run/tests.png" alt="pytest: 39 passed" width="70%"></p>

<p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>).</sub></p>

## 5. Set up and start the app

Open a **new** terminal window and leave it for the app.

**Windows:**

```powershell
cd $HOME\vortex\frontend
npm install
npm run dev
```

**macOS / Linux:**

```bash
cd ~/vortex/frontend
npm install
npm run dev
```

`npm install` is only needed the first time and after a pull that changes `package.json` (see
section 9). When Vite prints `Local: http://localhost:5173/`, open that address in Chrome or Edge.

<p align="center"><img src="docs/images/run/app-start.png" alt="npm run dev printing the local address http://localhost:5173/" width="70%"></p>

<p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>).</sub></p>

The home page you should see:

<p align="center"><img src="docs/images/hero.jpg" alt="Vortex home page: Is this image real?" width="100%"></p>

<p align="center"><sub>The app's home page, from the build of 17 December 2026.</sub></p>

The six example photos and their example cases load at once, because the pre-built cases are in the
repository. Cases you make are kept in the browser's own storage on that machine.

Leave this window open while you use the app. `Ctrl+C` stops it.

## 6. Start the backend

In another terminal window:

**Windows:**

```powershell
cd $HOME\vortex\backend
.\.venv\Scripts\python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

**macOS / Linux:**

```bash
cd ~/vortex/backend
.venv/bin/python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

Leave it open. Among its first lines is one that says where the models run:

```
INFO:     Vortex: neural detectors run on cuda:0 (NVIDIA GeForce RTX 5070 Ti Laptop GPU, ...)
```

or `Vortex: neural detectors run on the CPU (...reason...)`. Then `Application startup complete.`

<p align="center"><img src="docs/images/run/backend-start.png" alt="The backend starting with uvicorn on port 8000" width="100%"></p>

<p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>). On your GPU the third line names <code>cuda:0</code> and the card.</sub></p>
The backend only listens on your own machine (`127.0.0.1`). It saves its analyses and custody logs in
`backend/cases`.

## 7. Check that everything works

1. **Backend health.** With the backend running, open http://127.0.0.1:8000/api/v1/health in the
   browser, or in PowerShell:

   ```powershell
   Invoke-RestMethod http://127.0.0.1:8000/api/v1/health
   ```

   (macOS / Linux: `curl http://127.0.0.1:8000/api/v1/health`)

   You should see `status` `ok`, `version` `0.2.0`, every entry in `deep_models` `true` and
   `fusion_fitted` `true`. Under `compute`, `type` is `cuda` with your card's name, or `cpu` with a
   `fallback_reason`. To see just that part in PowerShell:
   `(Invoke-RestMethod http://127.0.0.1:8000/api/v1/health).compute`

   <p align="center"><img src="docs/images/run/health.png" alt="The health answer: status ok, version 0.2.0, every model true" width="100%"></p>

   <p align="center"><sub>Real output from the test run on a fresh Linux clone without a GPU, 18 December 2026 (paths shortened to <code>~/vortex</code>). Only the first part of the answer is shown.</sub></p>

2. **App to backend.** The app's backend cross-check is off until you turn it on. In the app, open
   **New case** and press **Add a backend cross-check**. The line should then read
   `Backend cross-check on · version 0.2.0`, with the address `http://127.0.0.1:8000` next to it.
   It stays on in that browser until you press **Turn off**.

3. **A real photo.** Drop in a photo, or one of the samples from `frontend/public/samples`. The browser
   checks finish in seconds. The backend's AI detector, region map and threat scan take about 15 to 40
   seconds on a CPU and far less on the GPU. The first photo after starting the backend is the slowest,
   while the models load.

   <p align="center"><img src="docs/images/intake-lock.jpg" alt="New case: the photo is hashed and locked read-only before any check runs" width="100%"></p>

   <p align="center"><sub>A new case right after a photo is dropped in: hashes and the first custody entries. From the build of 17 December 2026.</sub></p>

If all three work, Vortex is fully running.

## 8. Every day after that

Two windows, one command each. Start the backend:

```powershell
cd $HOME\vortex\backend
.\.venv\Scripts\python -m uvicorn vortex.app:app --host 127.0.0.1 --port 8000
```

and the app:

```powershell
cd $HOME\vortex\frontend
npm run dev
```

Then open http://localhost:5173. (On macOS and Linux use `~/vortex/...` and `.venv/bin/python`.)

## 9. After a later git pull

Stop both windows with `Ctrl+C` first. Then:

```powershell
cd $HOME\vortex
git pull

# backend: add anything new in requirements.txt and check the models
cd backend
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python scripts\fetch_models.py

# app: add anything new in package.json
cd ..\frontend
npm install
```

macOS / Linux: the same with `cd ~/vortex`, `cd backend`, `.venv/bin/python ...` and `cd ../frontend`.

- `pip install -r requirements.txt` keeps your GPU build of PyTorch. Only reinstall PyTorch (4c) when
  the notes for that update say so, or if `check_gpu.py` suddenly says `PyTorch was installed without
  CUDA`.
- `fetch_models.py` only downloads what changed, and checks the rest.
- `git pull` refuses to run if you changed tracked files yourself. Keep your changes with `git stash`,
  pull, then `git stash pop`; or throw them away with `git restore .` (this cannot be undone).
- Your own cases are not touched: the app keeps them in the browser, and `backend/cases` is ignored by Git.

Then start both parts again (section 8) and check `/api/v1/health` (section 7).

## 10. Settings you can change

Set these before starting the backend. In PowerShell `$env:NAME = "value"` (for that window only);
in bash `export NAME=value`.

| Setting | What it does |
|---|---|
| `VORTEX_DEVICE` | `auto` (default: GPU if usable, else CPU), `cuda`, `cuda:1` for a second GPU, or `cpu` to force the CPU |
| `VORTEX_CORS_ORIGINS` | Which app addresses may call the backend. Default: ports 5173 and 4173 on `localhost` and `127.0.0.1`. Comma-separated. |
| `VORTEX_DISABLE_DEEP` | `1` skips the neural detectors: faster, but the measured error rates no longer apply |

The app looks for the backend at `http://127.0.0.1:8000`. To use another address or port, press the
pencil next to the address on the New case screen.

Other app commands, in `frontend/`:

```powershell
npm run build      # static build in frontend\dist
npm run preview    # serves that build at http://localhost:4173
```

## 11. If something goes wrong

**Installing**

- **`py` or `python3.12` is not found.** Open a new terminal after installing Python. On Windows,
  `py --list` shows the versions installed.
- **`No suitable Python runtime found` or pip says `No matching distribution found for torch`.**
  Use 64-bit Python 3.11, 3.12 or 3.13. Python 3.14 and 32-bit Python have no PyTorch builds here.
  Delete `backend\.venv` and make it again with `py -3.12` (4b).
- **`npm.ps1 cannot be loaded because running scripts is disabled on this system`** (Windows).
  Use `npm.cmd install` and `npm.cmd run dev` instead of `npm`, or run them in Command Prompt.
  No policy change is needed.
- **`npm install` warns `EBADENGINE`, or `npm run dev` fails, on an old Node.js.** Vite needs Node
  20.19+ or 22.12+. Update Node to the current LTS (step 2), open a
  new terminal, then `npm install` again.
- **`git clone` says `Repository not found`.** Check the address: it is
  `https://github.com/Dev-2141/vortex-forensics.git`.
- **pip fails with network or SSL errors.** Check your internet connection or proxy, then run the same
  command again.

**Models**

- **`fetch_models.py` prints `MISSING` or `HASH MISMATCH`.** Run it again. If it repeats, delete that
  model's folder in `backend\third_party` and run it once more. If it still fails, keep the output and do
  not use that model.
- **`fetch_models.py` fails with `git` not found.** Git must be installed and on the PATH (step 2).
- **The SAFE detector shows `No module named 'torchvision'`.** torchvision is missing. Run the line from
  4c for your machine; it installs torch and torchvision together.

**GPU**

- **`PyTorch was installed without CUDA`.** The CPU build got installed, usually because
  `requirements.txt` went first. Replace it:
  `.\.venv\Scripts\python -m pip install --force-reinstall torch torchvision --index-url https://download.pytorch.org/whl/cu132`
  then `.\.venv\Scripts\python -m pip install -r requirements.txt` again.
- **`found no usable NVIDIA GPU`.** Update the NVIDIA driver and check that `nvidia-smi` lists the card.
  On a laptop, make sure it is not in a power mode that turns the NVIDIA GPU off.
- **`GPU test failed` with `no kernel image is available`.** This PyTorch build does not support your
  card. For a GTX 10-series or older card, use the older-card line in 4c with `--force-reinstall`.
- **The backend window shows `switched to the CPU after a GPU error`** (for example `out of memory`).
  That photo still finished, on the CPU, and the backend stays on the CPU until restarted. Close games
  or other programs using the GPU, then restart the backend.

**Running**

- **The app says `Backend cross-check: not reachable`.** Check that the backend window is still
  running and that `/api/v1/health` opens (section 7), then press the round arrow next to the address
  to check again.
- **The backend says the port is in use** (`[WinError 10048]` or `address already in use`). Another copy
  is already running: close it, or start this one with `--port 8001` and change the address with the pencil
  on the New case screen.
- **Vite says `Port 5173 is in use, trying another one` and opens on 5174.** The backend only accepts
  the app on 5173 and 4173, so the app says `not reachable`. Close the other copy of the app, or start
  the backend after `$env:VORTEX_CORS_ORIGINS = "http://localhost:5174,http://127.0.0.1:5174"`.
- **A HEIC photo gets an inconclusive verdict.** That is expected: the AI checks were measured on JPEG
  only, so Vortex gives no AI verdict for HEIC yet. The metadata, file and threat checks still run.
- **Everything is slow.** Without a GPU, 15 to 40 seconds per photo in the backend is normal. Run
  `check_gpu.py --compare` to see whether the GPU is used. To skip the neural detectors for a quick
  look, set `VORTEX_DISABLE_DEEP=1` (the measured error rates then no longer apply).

## 12. What this guide was tested on

- **Linux, CPU only, fresh clone (18 December 2026).** Python 3.13 and Node 22: `pip install` of
  PyTorch and `requirements.txt`, `fetch_models.py` (all five detectors ready, hashes checked),
  `check_gpu.py` (CPU with the reason shown), 39 of 39 tests passed, the backend started, `/api/v1/health`
  returned every model `true`, a sample photo was analysed in 31 seconds on the CPU, and the app installed,
  started at http://localhost:5173 and built. The backend accepted requests from the app's address.
- **Windows with an RTX 5070 Ti Laptop GPU (18 December 2026).** The Windows GPU steps were followed on
  the author's laptop: PyTorch 2.16.0+cu132 found `cuda:0` and both parts ran.
- **Not tested yet:** macOS, Linux with an NVIDIA GPU, a GTX 10-series card, and the PyTorch download
  server from the test machine (PyTorch came from the standard package index there). The app's screens
  were not opened in a real browser on the Linux test.

**About the pictures.** The terminal pictures are the real output of the Linux test run above, with
paths shortened to `~/vortex`. On Windows the same commands print the same lines, with Windows paths and,
on a GPU, `cuda:0` and the card's name. The app pictures are from the build of 17 December 2026. There is
no picture of the `Backend cross-check on` line yet, because the test machine had no browser.

More detail on the Windows GPU setup is in [docs/run-on-windows.md](docs/run-on-windows.md); the backend
API is in [docs/api.md](docs/api.md).
