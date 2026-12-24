"""A defensive JPEG marker walker. Reads structure only; never decodes entropy data
and never follows offsets outside the buffer. Used by the compression check and the
threat scan."""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

SOF_NAMES = {0xC0: "baseline", 0xC1: "extended sequential", 0xC2: "progressive", 0xC3: "lossless",
             0xC5: "differential sequential", 0xC6: "differential progressive", 0xC7: "differential lossless",
             0xC9: "arithmetic sequential", 0xCA: "arithmetic progressive", 0xCB: "arithmetic lossless"}
MARKER_NAMES = {0xD8: "SOI", 0xD9: "EOI", 0xDA: "SOS", 0xDB: "DQT", 0xC4: "DHT", 0xDD: "DRI", 0xFE: "COM",
                0xCC: "DAC", 0xDC: "DNL", 0xDE: "DHP", 0xDF: "EXP"}


@dataclass
class Segment:
    marker: int
    name: str
    offset: int
    length: int            # payload length including the 2 length bytes (0 for standalone markers)
    ident: str = ""        # APPn identifier string


@dataclass
class JpegStructure:
    valid: bool = False
    segments: list = field(default_factory=list)
    sof: dict | None = None
    dqt: dict = field(default_factory=dict)       # table id -> {"precision": 8|16, "values": [64] zigzag order}
    dht_count: int = 0
    scans: int = 0
    restart_interval: int = 0
    comments: list = field(default_factory=list)
    eoi_offset: int | None = None
    trailing_bytes: int = 0
    problems: list = field(default_factory=list)
    app_idents: list = field(default_factory=list)
    embedded_soi: list = field(default_factory=list)   # SOI markers found inside APP segments (thumbnails, MPF)


def _ident(payload: bytes) -> str:
    end = payload.find(b"\x00")
    if 0 < end <= 40:
        return payload[:end].decode("latin-1", "replace")
    return payload[:12].decode("latin-1", "replace")


def parse(data: bytes, max_segments: int = 4000) -> JpegStructure:
    s = JpegStructure()
    n = len(data)
    if n < 4 or data[:2] != b"\xff\xd8":
        s.problems.append("does not start with a JPEG SOI marker")
        return s
    s.segments.append(Segment(0xD8, "SOI", 0, 0))
    i = 2
    while i < n and len(s.segments) < max_segments:
        if data[i] != 0xFF:
            s.problems.append(f"expected a marker at offset {i}, found 0x{data[i]:02x}")
            break
        while i < n and data[i] == 0xFF:       # fill bytes
            i += 1
        if i >= n:
            break
        m = data[i]
        mo = i - 1
        i += 1
        if m == 0xD9:
            s.segments.append(Segment(m, "EOI", mo, 0))
            s.eoi_offset = mo
            break
        if 0xD0 <= m <= 0xD7 or m == 0x01:
            s.segments.append(Segment(m, f"RST{m - 0xD0}" if m != 1 else "TEM", mo, 0))
            continue
        if i + 2 > n:
            s.problems.append("truncated segment length")
            break
        ln = struct.unpack(">H", data[i:i + 2])[0]
        if ln < 2 or i + ln > n:
            s.problems.append(f"segment 0x{m:02x} at {mo} declares length {ln} beyond the end of the file")
            break
        payload = data[i + 2:i + ln]
        name = MARKER_NAMES.get(m) or (f"APP{m - 0xE0}" if 0xE0 <= m <= 0xEF else
                                       f"SOF{m - 0xC0}" if m in SOF_NAMES else f"0x{m:02X}")
        seg = Segment(m, name, mo, ln)
        if 0xE0 <= m <= 0xEF:
            seg.ident = _ident(payload)
            s.app_idents.append(f"{name}:{seg.ident}")
            k = payload.find(b"\xff\xd8\xff")
            if k >= 0:
                s.embedded_soi.append({"segment": name, "offset": mo + 4 + k})
        elif m in SOF_NAMES:
            if len(payload) >= 6:
                prec, h, w, nc = payload[0], *struct.unpack(">HH", payload[1:5]), payload[5]
                comps = []
                for c in range(min(nc, 4)):
                    b = payload[6 + 3 * c: 9 + 3 * c]
                    if len(b) == 3:
                        comps.append({"id": b[0], "h": b[1] >> 4, "v": b[1] & 15, "qt": b[2]})
                s.sof = {"type": SOF_NAMES[m], "marker": f"SOF{m - 0xC0}", "precision": prec, "width": w, "height": h,
                         "components": comps}
                if w == 0 or h == 0:
                    s.problems.append("frame header declares a zero dimension")
            else:
                s.problems.append("frame header too short")
        elif m == 0xDB:
            p = 0
            while p < len(payload):
                pq, tq = payload[p] >> 4, payload[p] & 15
                size = 128 if pq else 64
                vals = payload[p + 1:p + 1 + size]
                if len(vals) < size:
                    s.problems.append("truncated quantization table")
                    break
                if pq:
                    tab = list(struct.unpack(">64H", vals))
                else:
                    tab = list(vals)
                if 0 in tab:
                    s.problems.append(f"quantization table {tq} contains a zero (invalid; can crash decoders)")
                s.dqt[tq] = {"precision": 16 if pq else 8, "values": tab}
                p += 1 + size
        elif m == 0xC4:
            s.dht_count += 1
        elif m == 0xDD and len(payload) >= 2:
            s.restart_interval = struct.unpack(">H", payload[:2])[0]
        elif m == 0xFE:
            s.comments.append(payload[:2000].decode("utf-8", "replace"))
        s.segments.append(seg)
        i += ln
        if m == 0xDA:
            s.scans += 1
            # skip entropy-coded data: advance to the next marker that is not a stuffed byte or RST
            while i < n - 1:
                if data[i] == 0xFF and data[i + 1] not in (0x00,) and not (0xD0 <= data[i + 1] <= 0xD7) \
                        and data[i + 1] != 0xFF:
                    break
                i += 1
            if i >= n - 1:
                s.problems.append("entropy-coded data runs to the end of the file with no EOI marker")
                break
    if s.eoi_offset is not None:
        s.trailing_bytes = n - (s.eoi_offset + 2)
    else:
        s.problems.append("no EOI end marker")
    s.valid = s.sof is not None and s.scans > 0
    return s


# Standard IJG (Annex K) tables in natural order
STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29,
            51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121,
            120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
STD_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99,
              99, 99, 99, 99] + [99] * 32
ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
          28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
          54, 47, 55, 62, 63]


def zigzag_to_natural(z: list[int]) -> list[int]:
    nat = [0] * 64
    for i, v in enumerate(z[:64]):
        nat[ZIGZAG[i]] = v
    return nat


def ijg_table(q: int, base: list[int]) -> list[int]:
    q = max(1, min(100, q))
    scale = 5000 / q if q < 50 else 200 - 2 * q
    return [max(1, min(255, int((b * scale + 50) // 100))) for b in base]


def estimate_quality(luma_nat: list[int]) -> dict:
    """Closest IJG quality for a natural-order luminance table, and whether it is an exact
    standard table (software encoders) or custom (most camera firmware)."""
    best_q, best_err = None, 1e18
    for q in range(1, 101):
        t = ijg_table(q, STD_LUMA)
        err = sum((a - b) ** 2 for a, b in zip(t, luma_nat))
        if err < best_err:
            best_q, best_err = q, err
    exact = best_err == 0
    return {"estimated_quality": best_q, "standard_ijg_table": exact,
            "table_rmse_vs_ijg": round((best_err / 64) ** 0.5, 3), "mean_step": round(sum(luma_nat) / 64, 2)}
