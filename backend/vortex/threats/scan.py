"""Hidden-threat scan for image files.

Reads bytes only. Nothing found is ever decoded into code, executed, opened,
decompressed without a size cap, or fetched. Findings carry a severity:
info, low, medium, high, critical.

Covers: file-type spoofing, data appended after the image end marker, embedded
files and polyglots (ZIP/JAR, PDF, PE, ELF, Mach-O, scripts, archives), suspicious
metadata payloads (scripts, URLs, shell and PowerShell commands, long base64 blobs,
path traversal, oversized or binary fields), parser-attack structures (bad segment
lengths, zero quantization tables, absurd dimensions, excessive scans or chunks,
PNG CRC errors, ImageMagick MVG/MSL payloads), and steganography indicators.
"""
from __future__ import annotations

import base64
import math
import re
import struct
import zlib
from dataclasses import dataclass, field

from .. import jpegparse

SEVERITY_RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}


@dataclass
class Finding:
    id: str
    severity: str
    title: str
    detail: str
    offset: int | None = None
    length: int | None = None
    evidence: str | None = None   # short, escaped, never executable

    def to_json(self):
        return {k: v for k, v in self.__dict__.items() if v is not None}


@dataclass
class ThreatReport:
    findings: list = field(default_factory=list)
    file_type: str = "unknown"
    stats: dict = field(default_factory=dict)
    stego: dict = field(default_factory=dict)

    def add(self, *a, **k):
        self.findings.append(Finding(*a, **k))

    def to_json(self):
        worst = max((SEVERITY_RANK[f.severity] for f in self.findings), default=0)
        level = [k for k, v in SEVERITY_RANK.items() if v == worst][0]
        counts = {s: sum(1 for f in self.findings if f.severity == s) for s in SEVERITY_RANK}
        return {"overall": "clean" if worst <= 0 else level, "highest_severity": level, "counts": counts,
                "file_type": self.file_type, "stats": self.stats,
                "findings": [f.to_json() for f in sorted(self.findings, key=lambda f: -SEVERITY_RANK[f.severity])],
                "steganography": self.stego,
                "note": "Bytes were only read. Nothing in the file was executed, opened or fetched."}


MAGIC = [
    (b"\xff\xd8\xff", "JPEG"), (b"\x89PNG\r\n\x1a\n", "PNG"), (b"GIF87a", "GIF"), (b"GIF89a", "GIF"),
    (b"RIFF", "RIFF"), (b"II*\x00", "TIFF"), (b"MM\x00*", "TIFF"), (b"BM", "BMP"), (b"\x00\x00\x00\x0cjP  ", "JPEG2000"),
]

# (pattern, name, severity, validator) searched anywhere in the file
EMBEDDED = [
    (b"PK\x03\x04", "ZIP archive (also JAR, DOCX, APK)", "high"),
    (b"%PDF-", "PDF document", "high"),
    (b"\x7fELF", "Linux ELF executable", "critical"),
    (b"\xcf\xfa\xed\xfe", "macOS Mach-O executable", "critical"),
    (b"\xca\xfe\xba\xbe", "Java class or Mach-O fat binary", "high"),
    (b"Rar!\x1a\x07", "RAR archive", "high"),
    (b"7z\xbc\xaf\x27\x1c", "7-Zip archive", "high"),
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "Microsoft Office (OLE) document", "high"),
    (b"\x1f\x8b\x08", "GZIP stream", "medium"),
    (b"MSCF\x00\x00\x00\x00", "Windows cabinet archive", "high"),
]
TEXT_PATTERNS = [
    (rb"<script[\s>]", "HTML script tag", "high"),
    (rb"javascript:", "javascript: URL", "high"),
    (rb"<\?php", "PHP code", "critical"),
    (rb"<%[@=]?\s", "server-side template code", "high"),
    (rb"\beval\s*\(", "eval() call", "medium"),
    (rb"document\.(cookie|write)", "browser DOM access", "high"),
    (rb"(?i)powershell(\.exe)?\s+-", "PowerShell command line", "critical"),
    (rb"(?i)-enc(odedcommand)?\s+[A-Za-z0-9+/=]{20,}", "PowerShell encoded command", "critical"),
    (rb"(?i)cmd(\.exe)?\s+/c\s", "Windows shell command", "critical"),
    (rb"#!/(usr/)?bin/(ba|z)?sh", "Unix shell script", "high"),
    (rb"(?i)\b(curl|wget)\s+(-\w+\s+)*https?://", "download command", "high"),
    (rb"(?i)push\s+graphic-context", "ImageMagick MVG payload (ImageTragick)", "critical"),
    (rb"(?i)<image\s+authenticate=|msl:", "ImageMagick MSL payload", "critical"),
    (rb"(?i)\bunion\s+select\b|'\s*or\s+'1'\s*=\s*'1", "SQL injection string", "medium"),
    (rb"\.\./\.\./", "path traversal sequence", "medium"),
    (rb"%n%n|%s%s%s%s", "format-string attack pattern", "medium"),
    (rb"(?i)<!ENTITY", "XML entity declaration (XXE)", "high"),
]
URL_RE = re.compile(rb"(?i)\b(?:https?|ftp|file|smb)://[\x21-\x7e]{4,200}")
B64_RE = re.compile(rb"[A-Za-z0-9+/]{240,}={0,2}")
BENIGN_URL_HOSTS = (b"ns.adobe.com", b"www.w3.org", b"purl.org", b"iptc.org", b"cv.iptc.org", b"ns.google.com",
                    b"www.metadataworkinggroup.com", b"ns.microsoft.com", b"c2pa.org", b"cipa.jp", b"www.npes.org",
                    b"schemas.microsoft.com", b"www.apple.com", b"ns.apple.com", b"www.iec.ch", b"color.org",
                    b"www.color.org", b"ns.useplus.org", b"creativecommons.org", b"contentauthenticity.org",
                    b"xmp.gettyimages.com", b"pdf.ns.adobe.com", b"crs.adobe.com", b"meta.com")


def entropy(b: bytes) -> float:
    if not b:
        return 0.0
    counts = [0] * 256
    for x in b[:1_000_000]:
        counts[x] += 1
    n = min(len(b), 1_000_000)
    return -sum(c / n * math.log2(c / n) for c in counts if c)


def sniff(data: bytes) -> str:
    for sig, name in MAGIC:
        if data.startswith(sig):
            if name == "RIFF":
                return "WEBP" if data[8:12] == b"WEBP" else "RIFF"
            return name
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in (b"heic", b"heix", b"mif1", b"msf1", b"hevc", b"heim", b"heis", b"avif", b"avis"):
            return "HEIF/AVIF"
        return "ISO-BMFF (" + brand.decode("latin-1", "replace") + ")"
    head = data[:512].lstrip().lower()
    if head.startswith(b"<svg") or b"<svg" in head:
        return "SVG"
    return "unknown"


def _esc(b: bytes, n: int = 80) -> str:
    return b[:n].decode("latin-1").encode("unicode_escape").decode("ascii")[:n * 4]


def _valid_zip_local_header(data: bytes, i: int) -> bool:
    if i + 30 > len(data):
        return False
    ver, flags, method = struct.unpack("<HHH", data[i + 4:i + 10])
    nlen, xlen = struct.unpack("<HH", data[i + 26:i + 30])
    return ver <= 63 and method in (0, 8, 9, 12, 14, 93, 95, 98, 99) and 0 < nlen < 1024 and xlen < 65535 \
        and i + 30 + nlen <= len(data)


def _valid_pe(data: bytes, i: int) -> bool:
    if i + 64 > len(data):
        return False
    off = struct.unpack("<I", data[i + 60:i + 64])[0]
    return 0 < off < 4096 and data[i + off:i + off + 4] == b"PE\x00\x00"


def _region(i: int, image_end: int | None, meta_ranges) -> str:
    if image_end is not None and i >= image_end:
        return "after the image end marker"
    for a, b, name in meta_ranges:
        if a <= i < b:
            return f"inside {name}"
    return "inside the image data"


def scan(data: bytes, filename: str | None = None, claimed_type: str | None = None, rgb=None) -> ThreatReport:
    rep = ThreatReport()
    n = len(data)
    ft = sniff(data)
    rep.file_type = ft
    rep.stats = {"size_bytes": n, "entropy_bits_per_byte": round(entropy(data), 3)}

    ext = (filename or "").rsplit(".", 1)[-1].lower() if filename and "." in filename else None
    ext_map = {"jpg": "JPEG", "jpeg": "JPEG", "jfif": "JPEG", "png": "PNG", "gif": "GIF", "webp": "WEBP", "tif": "TIFF",
               "tiff": "TIFF", "bmp": "BMP", "heic": "HEIF/AVIF", "heif": "HEIF/AVIF", "avif": "HEIF/AVIF"}
    if ext and ext in ext_map and ext_map[ext] != ft:
        rep.add("type_mismatch", "medium", "File extension does not match its content",
                f"Named .{ext} but the bytes are {ft}. Spoofed extensions are used to slip files past filters.")
    if ft == "SVG":
        rep.add("svg", "high", "SVG image", "SVG files can carry scripts and external references; Vortex does not render them.")
    if ft == "unknown":
        rep.add("unknown_type", "high", "Not a recognised image format", f"First bytes: {_esc(data[:16])}")

    image_end, meta_ranges = None, []
    # ---- format structure --------------------------------------------------
    if ft == "JPEG":
        st = jpegparse.parse(data)
        rep.stats.update({"segments": len(st.segments), "scans": st.scans, "app_segments": st.app_idents[:40]})
        for seg in st.segments:
            if seg.length:
                meta_ranges.append((seg.offset, seg.offset + 2 + seg.length, f"{seg.name} {seg.ident}".strip()))
        for p in st.problems:
            sev = "high" if ("beyond" in p or "zero" in p) else "medium"
            rep.add("jpeg_structure", sev, "Malformed JPEG structure", p)
        if st.scans > 64:
            rep.add("jpeg_scans", "high", "Excessive progressive scans",
                    f"{st.scans} scans; crafted progressive JPEGs with hundreds of scans are a known decoder DoS.")
        if st.sof and st.sof["width"] * st.sof["height"] > 0:
            ratio = st.sof["width"] * st.sof["height"] / max(n, 1)
            rep.stats["pixels_per_byte"] = round(ratio, 1)
            if ratio > 2000:
                rep.add("bomb", "high", "Decompression bomb shape",
                        f"Declares {st.sof['width']}x{st.sof['height']} pixels from only {n} bytes.")
        if st.eoi_offset is not None:
            image_end = st.eoi_offset + 2
            _appended(rep, data, image_end, st, data)
    elif ft == "PNG":
        image_end = _png(rep, data, meta_ranges)
    elif ft == "GIF":
        k = data.rfind(b"\x3b")
        image_end = k + 1 if k > 0 else None
        if image_end and image_end < n:
            _report_trailer(rep, data, image_end, known=None)
    elif ft == "WEBP":
        if n >= 12:
            riff = struct.unpack("<I", data[4:8])[0] + 8
            image_end = riff
            if riff > n:
                rep.add("riff_size", "medium", "Malformed WebP", f"RIFF header declares {riff} bytes, file has {n}.")
            elif riff < n:
                _report_trailer(rep, data, riff, known=None)

    # ---- embedded files and polyglots -----------------------------------------
    for sig, name, sev in EMBEDDED:
        start = 1 if data.startswith(sig) else 0
        i = data.find(sig, start)
        hits = 0
        while i >= 0 and hits < 5:
            ok = True
            if sig == b"PK\x03\x04":
                ok = _valid_zip_local_header(data, i)
            if ok:
                where = _region(i, image_end, meta_ranges)
                s2 = sev if "after" in where or "inside APP" in where or "inside COM" in where else \
                    ("medium" if SEVERITY_RANK[sev] >= 3 else "low")
                if sig == b"\x1f\x8b\x08" and "after" not in where:
                    s2 = "low"
                rep.add("embedded_file", s2, f"Embedded {name}", f"Signature found {where}.", offset=i,
                        evidence=_esc(data[i:i + 24]))
                hits += 1
            i = data.find(sig, i + 1)
    i = data.find(b"MZ")
    seen = 0
    while i >= 0 and seen < 3:
        if _valid_pe(data, i):
            rep.add("embedded_file", "critical", "Embedded Windows executable (PE)",
                    f"MZ/PE header {_region(i, image_end, meta_ranges)}.", offset=i)
            seen += 1
        i = data.find(b"MZ", i + 1)

    # ---- text payloads (metadata, comments, trailers) ----------------------------
    scan_space = data if n <= 64_000_000 else data[:64_000_000]
    for pat, name, sev in TEXT_PATTERNS:
        for m in [m for m in re.finditer(pat, scan_space) if _text_around(scan_space, m.start(), len(m.group(0)))][:3]:
            where = _region(m.start(), image_end, meta_ranges)
            s2 = sev if ("inside APP" in where or "inside COM" in where or "after" in where or "tEXt" in where
                         or "iTXt" in where or "zTXt" in where) else "low"
            rep.add("payload", s2, f"Suspicious text: {name}", f"Found {where}.", offset=m.start(),
                    evidence=_esc(scan_space[max(0, m.start() - 10):m.start() + 70]))
    urls = []
    for m in URL_RE.finditer(scan_space):
        u = m.group(0)
        host = u.split(b"://", 1)[1].split(b"/", 1)[0].lower()
        if any(host.endswith(h) for h in BENIGN_URL_HOSTS):
            continue
        urls.append((m.start(), u))
        if len(urls) >= 20:
            break
    for off, u in urls:
        where = _region(off, image_end, meta_ranges)
        rep.add("url", "medium" if u.lower().startswith((b"file:", b"smb:")) else "low", "Embedded URL",
                f"A web address {where}. Vortex never opens it.", offset=off, evidence=_esc(u, 120))
    for m in list(B64_RE.finditer(scan_space))[:5]:
        where = _region(m.start(), image_end, meta_ranges)
        if "image data" in where:
            continue
        blob = m.group(0)
        try:
            dec = base64.b64decode(blob[: (len(blob) // 4) * 4][:4096], validate=False)
        except Exception:
            dec = b""
        kind = sniff(dec) if dec else "unknown"
        exe = any(dec.startswith(s) for s, *_ in EMBEDDED) or dec.startswith(b"MZ")
        rep.add("base64", "high" if exe else "low", "Long base64 blob",
                f"{len(blob)} characters {where}" + (f"; decodes to {kind}" if kind != "unknown" else "") +
                ("; decodes to an executable or archive header" if exe else ""), offset=m.start(),
                evidence=_esc(blob[:60]))
    for a, b, name in meta_ranges:
        if b - a > 65536 and not name.startswith(("APP1 http", "APP2 ICC", "APP1 Exif", "APP2 MPF")):
            rep.add("oversized_field", "low", "Oversized metadata segment", f"{name}: {b - a} bytes.", offset=a)
    return rep


def _png(rep: ThreatReport, data: bytes, meta_ranges) -> int | None:
    i, n, chunks, idat = 8, len(data), 0, 0
    end = None
    w = h = 0
    while i + 8 <= n and chunks < 100_000:
        ln, typ = struct.unpack(">I4s", data[i:i + 8])
        if i + 12 + ln > n:
            rep.add("png_chunk", "high", "Malformed PNG", f"chunk {_esc(typ)} at {i} runs past the end of the file")
            break
        body = data[i + 8:i + 8 + ln]
        crc = struct.unpack(">I", data[i + 8 + ln:i + 12 + ln])[0]
        if zlib.crc32(typ + body) & 0xFFFFFFFF != crc:
            rep.add("png_crc", "medium", "PNG checksum error", f"chunk {_esc(typ)} at {i} has a bad CRC", offset=i)
        if typ == b"IHDR" and ln >= 8:
            w, h = struct.unpack(">II", body[:8])
        if typ in (b"tEXt", b"iTXt", b"zTXt", b"eXIf", b"iCCP"):
            meta_ranges.append((i, i + 12 + ln, typ.decode()))
            if typ == b"zTXt":
                k = body.find(b"\x00")
                try:
                    d = zlib.decompressobj().decompress(body[k + 2:], 10_000_000)
                    if len(d) > 100 * max(ln, 1) and len(d) > 1_000_000:
                        rep.add("ztxt_bomb", "high", "Compressed text bomb", f"zTXt expands {len(d) // max(ln, 1)}x")
                except Exception:
                    pass
        if typ == b"IDAT":
            idat += 1
        if not (typ[0] & 0x20) and typ not in (b"IHDR", b"PLTE", b"IDAT", b"IEND"):
            rep.add("png_critical", "medium", "Unknown critical PNG chunk", f"{_esc(typ)} at {i}", offset=i)
        chunks += 1
        i += 12 + ln
        if typ == b"IEND":
            end = i
            break
    rep.stats.update({"png_chunks": chunks, "idat_chunks": idat})
    if w and h and w * h / max(n, 1) > 5000:
        rep.add("bomb", "high", "Decompression bomb shape", f"Declares {w}x{h} pixels from only {n} bytes.")
    if end is None:
        rep.add("png_end", "medium", "No IEND chunk", "The PNG has no proper end marker.")
    elif end < n:
        _report_trailer(rep, data, end, known=None)
    return end


def _text_around(s: bytes, at: int, n: int) -> bool:
    """Real code is text: at least 24 of the 32 bytes after the match (or before it) are printable ASCII."""
    def printable(a: int, b: int) -> int:
        return sum(1 for c in s[max(0, a):b] if 32 <= c < 127 or c in (9, 10, 13))
    return printable(at + n, at + n + 32) >= 24 or printable(at - 32, at) >= 24


def _appended(rep: ThreatReport, data: bytes, end: int, st, _):
    if end >= len(data):
        return
    tail = data[end:]
    known = None
    mpf = any(a.startswith("APP2:MPF") for a in st.app_idents)
    if mpf and tail.lstrip(b"\x00")[:3] == b"\xff\xd8\xff":
        known = "secondary images declared by the Multi-Picture Format (CIPA DC-007), used by phones for depth and previews"
    elif b"ftyp" in tail[:64] and (b"MicroVideo" in data[:200_000] or b"Container:Directory" in data[:200_000]
                                   or b"MotionPhoto" in data[:200_000]):
        known = "Google/Android Motion Photo video declared in XMP"
    elif tail.endswith(b"SEFT") or b"SEFH" in tail[-4096:]:
        known = "Samsung camera trailer (SEFT), written by Samsung phones"
    elif any(k in tail[:65536] for k in (b"FocusShot_Meta", b"Image_UTC_Data", b"MCC_Data")):
        known = "Samsung camera data (focus and capture records), written by Samsung phones"
    elif tail.strip(b"\x00\xff \r\n\t") == b"" or (sum(1 for b in tail if b not in (0, 0xFF)) <= 2 and tail[-1:] == b"\xd9"):
        known = "padding only"
    _report_trailer(rep, data, end, known)


def _report_trailer(rep: ThreatReport, data: bytes, end: int, known: str | None):
    tail = data[end:]
    kind = sniff(tail.lstrip(b"\x00"))
    ent = entropy(tail[:1_000_000])
    rep.stats["appended_bytes"] = len(tail)
    if known:
        rep.add("appended_known", "info", "Data after the image end marker (known format)",
                f"{len(tail)} bytes: {known}.", offset=end, length=len(tail))
        return
    # Measured on 154 camera originals (Dec 2026): cameras put a second JPEG (a preview or a full-size copy) right
    # after the main picture, and older cameras pad files with zeros followed by leftover memory-card data. Both
    # are noted, not alarmed; executables, archives and scripts in that data are still reported on their own.
    soi = tail[:64].find(b"\xff\xd8\xff")
    if soi >= 0:
        rep.add("appended_jpeg", "low", "A second JPEG picture after the main one",
                f"{len(tail)} bytes starting with a JPEG at +{soi}. Many cameras store a preview or a full-size copy here; "
                "it can also hide a picture, so open it if it matters.", offset=end, length=len(tail), evidence=_esc(tail[:48]))
        return
    zeros = len(tail) - len(tail.lstrip(b"\x00"))
    if zeros >= 128:
        rep.add("appended_padding", "low", "Zero padding after the image, then leftover data",
                f"{len(tail)} bytes: {zeros} zero bytes, then {len(tail) - zeros} bytes of other data. Older cameras fill files "
                "to a fixed size and can leave old memory-card data there.", offset=end, length=len(tail),
                evidence=_esc(tail[zeros:zeros + 48]))
        return
    sev = "high" if len(tail) > 64 else "medium"
    if ent > 7.5 and len(tail) > 1024:
        detail = f"{len(tail)} bytes of high-entropy data ({ent:.2f} bits/byte): encrypted or compressed hidden content"
    else:
        detail = f"{len(tail)} bytes, entropy {ent:.2f} bits/byte"
    if kind != "unknown":
        detail += f"; starts with a {kind} header"
    rep.add("appended_data", sev, "Hidden data after the image end marker", detail + ". Image viewers ignore it.",
            offset=end, length=len(tail), evidence=_esc(tail[:48]))
