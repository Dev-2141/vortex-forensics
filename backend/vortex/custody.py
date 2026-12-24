"""Hash-chained chain-of-custody log. Each entry's hash covers the previous entry's
hash, so any later edit, deletion or reordering breaks verification."""
from __future__ import annotations

import hashlib
import json
import threading
from datetime import datetime, timezone
from pathlib import Path

GENESIS = "0" * 64
_lock = threading.Lock()


def _digest(entry: dict) -> str:
    body = {k: entry[k] for k in sorted(entry) if k != "hash"}
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


class CustodyLog:
    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)

    def entries(self) -> list[dict]:
        if not self.path.exists():
            return []
        return [json.loads(x) for x in self.path.read_text().splitlines() if x.strip()]

    def append(self, action: str, **fields) -> dict:
        with _lock:
            ents = self.entries()
            prev = ents[-1]["hash"] if ents else GENESIS
            e = {"seq": len(ents), "time": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
                 "action": action, "prev": prev, **fields}
            e["hash"] = _digest(e)
            with open(self.path, "a") as f:
                f.write(json.dumps(e, sort_keys=True) + "\n")
            return e

    def verify(self) -> dict:
        prev = GENESIS
        for i, e in enumerate(self.entries()):
            if e.get("seq") != i or e.get("prev") != prev or _digest(e) != e.get("hash"):
                return {"valid": False, "broken_at": i}
            prev = e["hash"]
        return {"valid": True, "entries": len(self.entries()), "head": prev}
