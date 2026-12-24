#!/usr/bin/env python3
"""Fetch the pretrained detectors Vortex uses from their authors' GitHub repositories.

Weights are not redistributed in the Vortex repository, because some of the
upstream repositories carry no license. This script clones each upstream
repository at a pinned commit into backend/third_party/<name> and checks
every weight file against a pinned SHA-256, so a changed or tampered file is
refused.

Usage:  python scripts/fetch_models.py [--only npr,safe]
"""
from __future__ import annotations

import argparse
import hashlib
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from vortex.config import MODELS, THIRD_PARTY_DIR  # noqa: E402


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(name: str, spec: dict) -> bool:
    dest = THIRD_PARTY_DIR / spec["dir"]
    if not (dest / ".git").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        print(f"[{name}] cloning {spec['repo']}")
        subprocess.run(["git", "clone", "--quiet", "--filter=blob:none", spec["repo"], str(dest)], check=True,
                       env={"GIT_LFS_SKIP_SMUDGE": "1", **__import__("os").environ})
    subprocess.run(["git", "-C", str(dest), "fetch", "--quiet", "--depth", "1", "origin", spec["commit"]], check=False)
    subprocess.run(["git", "-C", str(dest), "checkout", "--quiet", spec["commit"]], check=True)
    ok = True
    for rel, expected in spec["weights"].items():
        p = dest / rel
        if not p.exists():
            print(f"[{name}] MISSING {rel}")
            ok = False
            continue
        got = sha256(p)
        if got != expected:
            print(f"[{name}] HASH MISMATCH {rel}: {got}")
            ok = False
        else:
            print(f"[{name}] ok {rel}")
    return ok


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    names = [n for n in args.only.split(",") if n] or list(MODELS)
    results = {n: fetch(n, MODELS[n]) for n in names}
    bad = [n for n, ok in results.items() if not ok]
    if bad:
        print("Failed:", ", ".join(bad))
        return 1
    print("All models ready in", THIRD_PARTY_DIR)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
